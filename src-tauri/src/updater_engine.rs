use crate::env_manager::{shutdown_ollama_daemon, AppState};
#[cfg(target_os = "windows")]
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
#[cfg(target_os = "windows")]
use base64::Engine;
use futures_util::future::join_all;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const GITHUB_REPO: &str = "Fauzannet/AIShort";
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_title: String,
    pub release_notes: String,
    pub published_at: String,
    pub release_url: String,
    pub installer_name: Option<String>,
    pub installer_url: Option<String>,
    pub installer_size_bytes: u64,
    pub portable_name: Option<String>,
    pub portable_url: Option<String>,
    pub portable_size_bytes: u64,
    pub can_direct_update: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateProgressEvent {
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub speed_mbps: f64,
    pub status: String,
    pub done: bool,
    pub error: Option<String>,
}

fn parse_semver_tuple(raw: &str) -> (u64, u64, u64) {
    let trimmed = raw
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V');
    let core = trimmed
        .split(|c| c == '-' || c == '+')
        .next()
        .unwrap_or(trimmed);
    let mut parts = core.split('.');
    let major = parts
        .next()
        .and_then(|p| p.parse::<u64>().ok())
        .unwrap_or(0);
    let minor = parts
        .next()
        .and_then(|p| p.parse::<u64>().ok())
        .unwrap_or(0);
    let patch = parts
        .next()
        .and_then(|p| p.parse::<u64>().ok())
        .unwrap_or(0);
    (major, minor, patch)
}

fn clean_version_label(raw: &str) -> String {
    let (maj, min, pat) = parse_semver_tuple(raw);
    format!("{maj}.{min}.{pat}")
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver_tuple(latest) > parse_semver_tuple(current)
}

fn build_github_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("AIShort-Updater/1.3")
        .tcp_nodelay(true)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client updater: {e}"))
}

fn build_github_download_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("AIShort-Updater/1.3")
        .http1_only()
        .tcp_nodelay(true)
        .pool_max_idle_per_host(8)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP download client updater: {e}"))
}

fn is_allowed_github_url(url: &str) -> bool {
    let lower = url.trim().to_lowercase();
    if !lower.starts_with("https://") {
        return false;
    }
    let after = &lower["https://".len()..];
    let host = after.split('/').next().unwrap_or("");
    host == "github.com"
        || host.ends_with(".github.com")
        || host == "githubusercontent.com"
        || host.ends_with(".githubusercontent.com")
}

fn emit_update_progress(
    app: &AppHandle,
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: f64,
    speed_mbps: f64,
    status: &str,
    done: bool,
    error: Option<String>,
) {
    let _ = app.emit(
        "app-update-progress",
        AppUpdateProgressEvent {
            downloaded_bytes,
            total_bytes,
            percent,
            speed_mbps,
            status: status.to_string(),
            done,
            error,
        },
    );
}

#[tauri::command]
pub async fn check_app_update() -> Result<AppUpdateInfo, String> {
    let client = build_github_client(20)?;
    let latest_url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let resp = client
        .get(&latest_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Gagal memeriksa pembaruan ke GitHub: {e}"))?;

    let release_val: Value = if resp.status().is_success() {
        resp.json::<Value>()
            .await
            .map_err(|e| format!("Respon release GitHub tidak valid: {e}"))?
    } else {
        let list_url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases?per_page=1");
        let list_resp = client
            .get(&list_url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("Gagal mengambil daftar release GitHub: {e}"))?;
        if !list_resp.status().is_success() {
            let st = list_resp.status();
            return Err(format!("Belum ada release yang tersedia di GitHub (status {st})."));
        }
        let arr = list_resp
            .json::<Vec<Value>>()
            .await
            .map_err(|e| format!("Daftar release GitHub tidak valid: {e}"))?;
        arr.into_iter()
            .next()
            .ok_or_else(|| "Belum ada release yang dipublikasikan di GitHub.".to_string())?
    };

    let tag_name = release_val
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(CURRENT_VERSION);
    let latest_version = clean_version_label(tag_name);
    let current_version = clean_version_label(CURRENT_VERSION);
    let has_update = is_newer_version(&latest_version, &current_version);

    let release_title = release_val
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(tag_name)
        .to_string();
    let release_notes = release_val
        .get("body")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Tidak ada catatan pembaruan tambahan pada release ini.")
        .to_string();
    let published_at = release_val
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let release_url = release_val
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .unwrap_or_else(|| format!("https://github.com/{GITHUB_REPO}/releases"));

    let mut nsis_asset: Option<(String, String, u64)> = None;
    let mut msi_asset: Option<(String, String, u64)> = None;
    let mut portable_asset: Option<(String, String, u64)> = None;

    if let Some(assets) = release_val.get("assets").and_then(|a| a.as_array()) {
        for asset in assets {
            let name = asset
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let dl = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            if name.is_empty() || dl.is_empty() {
                continue;
            }
            let low = name.to_lowercase();
            if low.ends_with(".exe") {
                if low.contains("setup") || nsis_asset.is_none() {
                    nsis_asset = Some((name, dl, size));
                }
            } else if low.ends_with(".msi") && msi_asset.is_none() {
                msi_asset = Some((name, dl, size));
            } else if low.ends_with(".zip") && low.contains("portable") && portable_asset.is_none() {
                portable_asset = Some((name, dl, size));
            }
        }
    }

    let picked_installer = nsis_asset.or(msi_asset);
    let (installer_name, installer_url, installer_size_bytes) = match picked_installer {
        Some((n, u, s)) => (Some(n), Some(u), s),
        None => (None, None, 0),
    };
    let (portable_name, portable_url, portable_size_bytes) = match portable_asset {
        Some((n, u, s)) => (Some(n), Some(u), s),
        None => (None, None, 0),
    };
    let can_direct_update = is_install_dir_writable();

    Ok(AppUpdateInfo {
        current_version,
        latest_version,
        has_update,
        release_title,
        release_notes,
        published_at,
        release_url,
        installer_name,
        installer_url,
        installer_size_bytes,
        portable_name,
        portable_url,
        portable_size_bytes,
        can_direct_update,
    })
}

fn is_install_dir_writable() -> bool {
    #[cfg(target_os = "windows")]
    {
        if let Ok(cur_exe) = std::env::current_exe() {
            if let Some(dir) = cur_exe.parent() {
                let probe = dir.join(format!(".aishort_write_test_{}", std::process::id()));
                if File::create(&probe).is_ok() {
                    let _ = fs::remove_file(&probe);
                    return true;
                }
            }
        }
        false
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

#[cfg(target_os = "windows")]
fn encode_powershell_script(script: &str) -> String {
    let mut utf16 = Vec::with_capacity(script.len() * 2);
    for u in script.encode_utf16() {
        utf16.extend_from_slice(&u.to_le_bytes());
    }
    BASE64_STANDARD.encode(&utf16)
}

#[cfg(target_os = "windows")]
fn escape_ps_single(input: &str) -> String {
    input.replace('\'', "''")
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    state: State<'_, AppState>,
    download_url: String,
    file_name: String,
) -> Result<(), String> {
    if !is_allowed_github_url(&download_url) {
        return Err("URL installer tidak valid (harus dari GitHub Releases).".to_string());
    }

    let safe_name: String = PathBuf::from(&file_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("AIShort_Update_Setup.exe")
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let lower_safe = safe_name.to_lowercase();
    let final_name = if lower_safe.ends_with(".exe")
        || lower_safe.ends_with(".msi")
        || lower_safe.ends_with(".zip")
    {
        safe_name
    } else {
        "AIShort_Update_Setup.exe".to_string()
    };
    let is_zip_pkg = final_name.to_lowercase().ends_with(".zip");

    let updates_dir = std::env::temp_dir().join("AIShort_Updates");
    fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("Gagal membuat folder sementara update: {e}"))?;
    let target_path = updates_dir.join(&final_name);
    let part_path = updates_dir.join(format!("{final_name}.part"));
    let _ = fs::remove_file(&part_path);

    emit_update_progress(
        &app,
        0,
        0,
        2.0,
        0.0,
        "Menghubungkan ke server GitHub Releases...",
        false,
        None,
    );

    let client = build_github_download_client(600)?;
    let mut final_url = download_url.clone();
    let mut total_bytes: u64 = 0;
    let mut supports_range = false;

    if let Ok(head_resp) = client.head(&download_url).send().await {
        if head_resp.status().is_success() {
            let resolved = head_resp.url().to_string();
            if is_allowed_github_url(&resolved) {
                final_url = resolved;
            }
            total_bytes = head_resp.content_length().unwrap_or(0);
            supports_range = head_resp
                .headers()
                .get(reqwest::header::ACCEPT_RANGES)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.eq_ignore_ascii_case("bytes"))
                .unwrap_or(false);
        }
    }

    let mut downloaded: u64 = 0;
    let mut multi_ok = false;

    if supports_range && total_bytes >= 2 * 1024 * 1024 {
        const NUM_PARTS: usize = 4;
        let part_size = (total_bytes + NUM_PARTS as u64 - 1) / NUM_PARTS as u64;
        let mut ranges: Vec<(u64, u64, PathBuf)> = Vec::with_capacity(NUM_PARTS);
        for idx in 0..NUM_PARTS {
            let start = idx as u64 * part_size;
            if start >= total_bytes {
                break;
            }
            let end = ((start + part_size) - 1).min(total_bytes - 1);
            let chunk_file = updates_dir.join(format!("{final_name}.part.{idx}"));
            let _ = fs::remove_file(&chunk_file);
            ranges.push((start, end, chunk_file));
        }

        let dl_counter = Arc::new(AtomicU64::new(0));
        let stop_reporter = Arc::new(AtomicBool::new(false));
        let app_rep = app.clone();
        let counter_rep = dl_counter.clone();
        let stop_rep = stop_reporter.clone();
        let reporter_task = tokio::spawn(async move {
            let mut prev_bytes: u64 = 0;
            let mut prev_at = Instant::now();
            let mut smooth_mbps: f64 = 0.0;
            let mut ticker = tokio::time::interval(Duration::from_millis(160));
            ticker.tick().await;
            while !stop_rep.load(Ordering::Relaxed) {
                ticker.tick().await;
                if stop_rep.load(Ordering::Relaxed) {
                    break;
                }
                let cur = counter_rep.load(Ordering::Relaxed);
                let dt = prev_at.elapsed().as_secs_f64().max(0.05);
                let inst_mbps = ((cur.saturating_sub(prev_bytes)) as f64 / (1024.0 * 1024.0)) / dt;
                smooth_mbps = if smooth_mbps <= 0.01 {
                    inst_mbps
                } else {
                    smooth_mbps * 0.4 + inst_mbps * 0.6
                };
                prev_bytes = cur;
                prev_at = Instant::now();
                let pct = ((cur as f64 / total_bytes as f64) * 96.0).clamp(2.0, 96.0);
                emit_update_progress(
                    &app_rep,
                    cur,
                    total_bytes,
                    pct,
                    smooth_mbps,
                    "Mengunduh paket pembaruan terbaru...",
                    false,
                    None,
                );
            }
        });

        let chunk_tasks = ranges.iter().map(|(start, end, chunk_path)| {
            let c_client = client.clone();
            let c_url = final_url.clone();
            let c_path = chunk_path.clone();
            let c_counter = dl_counter.clone();
            let range_hdr = format!("bytes={start}-{end}");
            let expected_len = end - start + 1;
            async move {
                let resp = c_client
                    .get(&c_url)
                    .header(reqwest::header::RANGE, range_hdr)
                    .send()
                    .await
                    .map_err(|e| format!("Gagal mengunduh segmen update: {e}"))?;
                if !resp.status().is_success() {
                    let st = resp.status();
                    return Err(format!("Status segmen HTTP {st}"));
                }
                let f = File::create(&c_path)
                    .map_err(|e| format!("Gagal membuat file segmen: {e}"))?;
                let mut writer = BufWriter::with_capacity(256 * 1024, f);
                let mut stream = resp.bytes_stream();
                let mut written: u64 = 0;
                while let Some(chunk_res) = stream.next().await {
                    let chunk = chunk_res.map_err(|e| format!("Stream segmen terputus: {e}"))?;
                    writer
                        .write_all(&chunk)
                        .map_err(|e| format!("Gagal menulis segmen update: {e}"))?;
                    let n = chunk.len() as u64;
                    written += n;
                    c_counter.fetch_add(n, Ordering::Relaxed);
                }
                writer
                    .flush()
                    .map_err(|e| format!("Gagal menyimpan segmen update: {e}"))?;
                if written != expected_len {
                    return Err(format!("Ukuran segmen tidak cocok ({written} != {expected_len})"));
                }
                Ok::<(), String>(())
            }
        });

        let results = join_all(chunk_tasks).await;
        stop_reporter.store(true, Ordering::Relaxed);
        let _ = reporter_task.await;

        if results.iter().all(|r| r.is_ok()) {
            let out_file = File::create(&part_path)
                .map_err(|e| format!("Gagal membuat file installer gabungan: {e}"))?;
            let mut writer = BufWriter::with_capacity(512 * 1024, out_file);
            let mut merge_ok = true;
            for (_, _, chunk_path) in &ranges {
                match File::open(chunk_path) {
                    Ok(mut cf) => {
                        if std::io::copy(&mut cf, &mut writer).is_err() {
                            merge_ok = false;
                            break;
                        }
                    }
                    Err(_) => {
                        merge_ok = false;
                        break;
                    }
                }
            }
            if merge_ok && writer.flush().is_ok() {
                downloaded = total_bytes;
                multi_ok = true;
            }
        }
        for (_, _, chunk_path) in &ranges {
            let _ = fs::remove_file(chunk_path);
        }
        if !multi_ok {
            let _ = fs::remove_file(&part_path);
        }
    }

    if !multi_ok {
        let resp = client
            .get(&final_url)
            .send()
            .await
            .map_err(|e| format!("Gagal mengunduh installer: {e}"))?;

        if !resp.status().is_success() {
            let st = resp.status();
            return Err(format!("Gagal mengunduh installer (HTTP {st})."));
        }

        if total_bytes == 0 {
            total_bytes = resp.content_length().unwrap_or(0);
        }
        let out_file = File::create(&part_path)
            .map_err(|e| format!("Gagal membuat file installer sementara: {e}"))?;
        let mut writer = BufWriter::with_capacity(256 * 1024, out_file);

        let mut stream = resp.bytes_stream();
        let mut prev_bytes: u64 = 0;
        let mut prev_at = Instant::now();
        let mut smooth_mbps: f64 = 0.0;
        let mut last_emit = Instant::now();

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| {
                let _ = fs::remove_file(&part_path);
                format!("Koneksi unduhan terputus: {e}")
            })?;
            writer.write_all(&chunk).map_err(|e| {
                let _ = fs::remove_file(&part_path);
                format!("Gagal menulis file update: {e}")
            })?;
            downloaded += chunk.len() as u64;

            if last_emit.elapsed() >= Duration::from_millis(160) {
                let dt = prev_at.elapsed().as_secs_f64().max(0.05);
                let inst_mbps =
                    ((downloaded.saturating_sub(prev_bytes)) as f64 / (1024.0 * 1024.0)) / dt;
                smooth_mbps = if smooth_mbps <= 0.01 {
                    inst_mbps
                } else {
                    smooth_mbps * 0.4 + inst_mbps * 0.6
                };
                prev_bytes = downloaded;
                prev_at = Instant::now();
                let pct = if total_bytes > 0 {
                    ((downloaded as f64 / total_bytes as f64) * 96.0).clamp(2.0, 96.0)
                } else {
                    50.0
                };
                emit_update_progress(
                    &app,
                    downloaded,
                    total_bytes,
                    pct,
                    smooth_mbps,
                    "Mengunduh paket pembaruan terbaru...",
                    false,
                    None,
                );
                last_emit = Instant::now();
            }
        }

        writer
            .flush()
            .map_err(|e| format!("Gagal menyimpan paket update: {e}"))?;
    }

    if downloaded < 256 * 1024 {
        let _ = fs::remove_file(&part_path);
        return Err("File pembaruan yang terunduh tidak lengkap atau terlalu kecil.".to_string());
    }

    let _ = fs::remove_file(&target_path);
    fs::rename(&part_path, &target_path)
        .map_err(|e| format!("Gagal memfinalisasi file pembaruan: {e}"))?;

    emit_update_progress(
        &app,
        downloaded,
        total_bytes.max(downloaded),
        100.0,
        0.0,
        if is_zip_pkg {
            "Memasang pembaruan langsung & memulai ulang..."
        } else {
            "Menjalankan installer pembaruan & memulai ulang..."
        },
        true,
        None,
    );

    shutdown_ollama_daemon(&state);

    let path_str = target_path.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        let is_msi = final_name.to_lowercase().ends_with(".msi");
        let cur_exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("AIShort.exe"));
        let install_dir = cur_exe
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| updates_dir.clone());
        let install_dir_str = install_dir.to_string_lossy().trim_end_matches('\\').to_string();
        let next_exe_str = install_dir.join("AIShort.exe").to_string_lossy().to_string();
        let cur_exe_str = cur_exe.to_string_lossy().to_string();
        let pid = std::process::id();

        let ps_inst = escape_ps_single(&path_str);
        let ps_dir = escape_ps_single(&install_dir_str);
        let ps_next_exe = escape_ps_single(&next_exe_str);
        let ps_cur_exe = escape_ps_single(&cur_exe_str);

        let update_body = if is_zip_pkg {
            let stage_dir = updates_dir.join("stage_extract").to_string_lossy().to_string();
            let ps_stage = escape_ps_single(&stage_dir);
            format!(
                "if (Test-Path -LiteralPath '{ps_stage}') {{ Remove-Item -LiteralPath '{ps_stage}' -Recurse -Force }}\n\
                Expand-Archive -LiteralPath '{ps_inst}' -DestinationPath '{ps_stage}' -Force\n\
                try {{\n\
                  Copy-Item -Path (Join-Path '{ps_stage}' '*') -Destination '{ps_dir}' -Recurse -Force -ErrorAction Stop\n\
                }} catch {{\n\
                  Start-Sleep -Milliseconds 850\n\
                  Copy-Item -Path (Join-Path '{ps_stage}' '*') -Destination '{ps_dir}' -Recurse -Force\n\
                }}\n\
                $stageExe = Join-Path '{ps_stage}' 'AIShort.exe'\n\
                if ((Test-Path -LiteralPath $stageExe) -and ('{ps_cur_exe}' -ne '{ps_next_exe}')) {{\n\
                  Copy-Item -LiteralPath $stageExe -Destination '{ps_cur_exe}' -Force\n\
                }}\n\
                Remove-Item -LiteralPath '{ps_stage}' -Recurse -Force"
            )
        } else if is_msi {
            format!(
                "Start-Process -FilePath 'msiexec.exe' -ArgumentList '/i \"{ps_inst}\" /passive TARGETDIR=\"{ps_dir}\"' -Wait"
            )
        } else {
            format!(
                "Start-Process -FilePath '{ps_inst}' -ArgumentList '/S /D={ps_dir}' -Wait"
            )
        };

        let script = format!(
            "$ErrorActionPreference = 'SilentlyContinue'\n\
            Wait-Process -Id {pid} -Timeout 25\n\
            Start-Sleep -Milliseconds 500\n\
            {update_body}\n\
            Start-Sleep -Milliseconds 300\n\
            Remove-Item -LiteralPath '{ps_inst}' -Force\n\
            if (Test-Path -LiteralPath '{ps_cur_exe}') {{\n\
              Start-Process -FilePath '{ps_cur_exe}'\n\
            }} elseif (Test-Path -LiteralPath '{ps_next_exe}') {{\n\
              Start-Process -FilePath '{ps_next_exe}'\n\
            }} elseif (Test-Path \"$env:LOCALAPPDATA\\AIShort\\AIShort.exe\") {{\n\
              Start-Process -FilePath \"$env:LOCALAPPDATA\\AIShort\\AIShort.exe\"\n\
            }}"
        );

        let encoded_ps = encode_powershell_script(&script);
        let mut cmd = Command::new("powershell");
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded_ps,
        ]);
        cmd.spawn()
            .map_err(|e| format!("Gagal menjalankan installer pembaruan: {e}"))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        Command::new(&path_str)
            .spawn()
            .map_err(|e| format!("Gagal menjalankan installer pembaruan: {e}"))?;
    }

    let app_clone = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(400)).await;
        app_clone.exit(0);
    });

    Ok(())
}
