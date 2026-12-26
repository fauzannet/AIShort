use crate::env_manager::{
    create_cancel_token, create_std_command, create_tokio_command, get_ffmpeg_and_ffprobe,
    get_storage_root, kill_pid_tree, AppState, CancelToken,
};
use crate::ollama_manager::{
    classify_ai_speed, emit_ai_loading_telemetry, emit_ai_speed_telemetry,
    proofread_subtitle_cues_with_ai, unload_all_loaded_models, ModelBenchmarkResult,
    OpenAiProviderConfig,
};
use crate::video_engine::{AudioTimelineClip, TimelineClip};
use crate::whisper_engine::run_whisper_resident_inference;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleWord {
    pub word: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCue {
    pub id: String,
    pub text: String,
    pub timeline_start: f64,
    pub timeline_end: f64,
    pub words: Vec<SubtitleWord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleStyleSettings {
    pub anim_mode: String,
    pub font_family: String,
    pub font_size: f64,
    pub outline: f64,
    pub y_pct: f64,
    pub bold: bool,
    pub color: String,
    pub bg_style: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperModelStatus {
    pub id: String,
    pub label: String,
    pub size_label: String,
    pub installed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateSubtitlesRequest {
    pub audio_path: String,
    pub audio_duration: f64,
    pub audio_clips: Option<Vec<AudioTimelineClip>>,
    #[serde(default)]
    pub video_clips: Option<Vec<TimelineClip>>,
    pub model_id: String,
    pub language: String,
    #[serde(default)]
    pub director_rules: Option<String>,
    #[serde(default)]
    pub director_model: Option<String>,
    #[serde(default)]
    pub suggested_words: Option<Vec<String>>,
    #[serde(default)]
    pub ai_config: Option<OpenAiProviderConfig>,
    #[serde(default)]
    pub compute_device: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateSubtitlesResponse {
    pub cues: Vec<SubtitleCue>,
    pub model_used: String,
    pub device_used: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleProgressEvent {
    pub pct: u32,
    pub message: String,
    pub speed_mbps: Option<f64>,
    pub downloaded_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WhisperCliOutput {
    #[serde(default)]
    transcription: Vec<WhisperCliSegment>,
}

#[derive(Debug, Deserialize)]
struct WhisperCliOffsets {
    from: i64,
    to: i64,
}

#[derive(Debug, Deserialize)]
struct WhisperCliToken {
    #[serde(default)]
    text: String,
    offsets: Option<WhisperCliOffsets>,
    #[serde(default)]
    t_dtw: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct WhisperCliSegment {
    offsets: WhisperCliOffsets,
    text: String,
    #[serde(default)]
    tokens: Vec<WhisperCliToken>,
}

fn resolve_whisper_model_spec(model_id: &str) -> (&'static str, &'static str, &'static str) {
    match model_id {
        "tiny" => ("ggml-tiny.bin", "Tiny Float16", "~75 MB"),
        "base" => ("ggml-base.bin", "Base Float16", "~142 MB"),
        "small-q5_1" => ("ggml-small-q5_1.bin", "Small Q5_1", "~190 MB"),
        "small-q8_0" => ("ggml-small-q8_0.bin", "Small Q8_0", "~264 MB"),
        "small" => ("ggml-small.bin", "Small Float16", "~466 MB"),
        "medium-q5_0" => ("ggml-medium-q5_0.bin", "Medium Q5_0", "~539 MB"),
        "medium-q8_0" => ("ggml-medium-q8_0.bin", "Medium Q8_0", "~823 MB"),
        "medium" => ("ggml-medium.bin", "Medium Float16", "~1.46 GB"),
        "large-v3-turbo-q5_0" => ("ggml-large-v3-turbo-q5_0.bin", "Large v3 Turbo Q5_0", "~574 MB"),
        "large-v3-turbo-q8_0" => ("ggml-large-v3-turbo-q8_0.bin", "Large v3 Turbo Q8_0", "~874 MB"),
        "large-v3-turbo" => ("ggml-large-v3-turbo.bin", "Large v3 Turbo Float16", "~1.55 GB"),
        "large-v3-q5_0" => ("ggml-large-v3-q5_0.bin", "Large v3 Q5_0", "~1.08 GB"),
        "large-v3" => ("ggml-large-v3.bin", "Large v3 Float16", "~2.95 GB"),
        _ => ("ggml-small.bin", "Small Float16", "~466 MB"),
    }
}

fn candidate_whisper_model_dirs(storage_root: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    dirs.push(storage_root.join("whisper-models"));
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let sub_studio = PathBuf::from(local).join("SubtitleStudioPro").join("models");
        if sub_studio.is_dir() {
            dirs.push(sub_studio);
        }
    }
    if let Ok(home) = std::env::var("USERPROFILE") {
        let sub_studio = PathBuf::from(home)
            .join("AppData")
            .join("Local")
            .join("SubtitleStudioPro")
            .join("models");
        if sub_studio.is_dir() && !dirs.contains(&sub_studio) {
            dirs.push(sub_studio);
        }
    }
    dirs
}

fn find_installed_whisper_model(storage_root: &Path, model_id: &str) -> Option<PathBuf> {
    let (fname, _, _) = resolve_whisper_model_spec(model_id);
    let dirs = candidate_whisper_model_dirs(storage_root);
    for dir in &dirs {
        let p = dir.join(fname);
        if let Ok(meta) = fs::metadata(&p) {
            if meta.is_file() && meta.len() > 1_000_000 {
                return Some(p);
            }
        }
    }
    None
}

fn build_whisper_model_catalog(storage_root: &Path) -> Vec<WhisperModelStatus> {
    let ids = [
        "tiny",
        "base",
        "small-q5_1",
        "small-q8_0",
        "small",
        "medium-q5_0",
        "medium-q8_0",
        "medium",
        "large-v3-turbo-q5_0",
        "large-v3-turbo-q8_0",
        "large-v3-turbo",
        "large-v3-q5_0",
        "large-v3",
    ];
    ids.into_iter()
        .map(|id| {
            let (_, label, size_label) = resolve_whisper_model_spec(id);
            WhisperModelStatus {
                id: id.to_string(),
                label: label.to_string(),
                size_label: size_label.to_string(),
                installed: find_installed_whisper_model(storage_root, id).is_some(),
            }
        })
        .collect()
}

fn resolve_whisper_cli_path(storage_root: &Path) -> Option<PathBuf> {
    let exe_name = if cfg!(target_os = "windows") {
        "whisper-cli.exe"
    } else {
        "whisper-cli"
    };

    let custom_dir = storage_root.join("whisper-runtime").join(exe_name);
    if custom_dir.is_file() {
        return Some(custom_dir);
    }

    if let Ok(curr_exe) = std::env::current_exe() {
        for anc in curr_exe.ancestors().take(5) {
            for cand in [
                anc.join("whisper-runtime").join(exe_name),
                anc.join("resources").join("whisper-runtime").join(exe_name),
                anc.join(exe_name),
            ] {
                if cand.is_file() {
                    return Some(cand);
                }
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        for cand in [
            cwd.join("whisper-runtime").join(exe_name),
            cwd.join("src-tauri").join("whisper-runtime").join(exe_name),
            cwd.join(exe_name),
        ] {
            if cand.is_file() {
                return Some(cand);
            }
        }
    }

    None
}

#[tauri::command]
pub async fn list_whisper_models(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<WhisperModelStatus>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    Ok(build_whisper_model_catalog(&storage_root))
}

#[tauri::command]
pub fn cancel_whisper_download(state: State<'_, AppState>) {
    state.cancel_subtitles.store(true, Ordering::SeqCst);
    state.cancel_notify.notify_waiters();
}

#[tauri::command]
pub async fn download_whisper_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
) -> Result<Vec<WhisperModelStatus>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let normalized = if model_id.trim().is_empty() {
        "small"
    } else {
        model_id.trim()
    };
    let cancel_tok = create_cancel_token(&state, &state.cancel_subtitles);
    ensure_whisper_model(&app, &storage_root, normalized, true, Some(&cancel_tok)).await?;
    let (_, label, _) = resolve_whisper_model_spec(normalized);
    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 100,
            message: format!("Model {label} siap digunakan."),
            speed_mbps: None,
            downloaded_bytes: None,
            total_bytes: None,
            done: true,
            error: None,
        },
    );
    Ok(build_whisper_model_catalog(&storage_root))
}

#[tauri::command]
pub async fn delete_whisper_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
) -> Result<Vec<WhisperModelStatus>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let (fname, _, _) = resolve_whisper_model_spec(model_id.trim());
    let local_file = storage_root.join("whisper-models").join(fname);
    if local_file.is_file() {
        let _ = fs::remove_file(&local_file);
    }
    Ok(build_whisper_model_catalog(&storage_root))
}

async fn ensure_whisper_model(
    app: &AppHandle,
    storage_root: &Path,
    model_id: &str,
    full_pct: bool,
    cancel: Option<&CancelToken>,
) -> Result<PathBuf, String> {
    if let Some(existing) = find_installed_whisper_model(storage_root, model_id) {
        return Ok(existing);
    }

    let models_dir = storage_root.join("whisper-models");
    fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Gagal membuat folder model Whisper: {e}"))?;

    let (fname, label, _) = resolve_whisper_model_spec(model_id);
    let dest = models_dir.join(fname);
    let part = models_dir.join(format!("{fname}.part"));
    let url = format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{fname}");

    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 4,
            message: format!("Mengunduh {label}..."),
            speed_mbps: Some(0.0),
            downloaded_bytes: Some(0),
            total_bytes: None,
            done: false,
            error: None,
        },
    );

    let client = reqwest::Client::builder()
        .user_agent("AutoCutShorts/1.0")
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let send_fut = client.get(&url).send();
    let resp = if let Some(tok) = cancel {
        tokio::select! {
            _ = tok.cancelled() => return Err("Unduhan model Whisper dibatalkan.".to_string()),
            r = send_fut => r,
        }
    } else {
        send_fut.await
    }
    .map_err(|e| format!("Gagal mengunduh model Whisper: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Server mengembalikan HTTP {}", resp.status()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = tokio::fs::File::create(&part)
        .await
        .map_err(|e| format!("Gagal membuat file sementara: {e}"))?;

    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let started_at = Instant::now();
    let mut last_emit = Instant::now();

    loop {
        if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
            drop(file);
            let _ = tokio::fs::remove_file(&part).await;
            return Err("Unduhan model Whisper dibatalkan.".to_string());
        }
        let next_chunk = if let Some(tok) = cancel {
            tokio::select! {
                _ = tok.cancelled() => {
                    drop(file);
                    let _ = tokio::fs::remove_file(&part).await;
                    return Err("Unduhan model Whisper dibatalkan.".to_string());
                }
                item = stream.next() => item,
            }
        } else {
            stream.next().await
        };
        let Some(chunk_res) = next_chunk else {
            break;
        };
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&part).await;
                return Err(format!("Koneksi terputus saat mengunduh: {e}"));
            }
        };
        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&part).await;
            return Err(format!("Gagal menulis file model: {e}"));
        }
        downloaded += chunk.len() as u64;

        if last_emit.elapsed().as_millis() >= 150 {
            last_emit = Instant::now();
            let elapsed = started_at.elapsed().as_secs_f64().max(0.05);
            let speed_mbps = (downloaded as f64 / (1024.0 * 1024.0)) / elapsed;
            let pct = if total_bytes > 0 {
                if full_pct {
                    ((downloaded as f64 / total_bytes as f64) * 95.0).round().clamp(4.0, 99.0) as u32
                } else {
                    ((downloaded as f64 / total_bytes as f64) * 35.0).round().clamp(4.0, 38.0) as u32
                }
            } else {
                20
            };
            let mb = downloaded as f64 / (1024.0 * 1024.0);
            let total_mb = total_bytes as f64 / (1024.0 * 1024.0);
            let _ = app.emit(
                "subtitle-progress",
                SubtitleProgressEvent {
                    pct,
                    message: if total_bytes > 0 {
                        format!("Mengunduh {label}: {mb:.1} / {total_mb:.1} MB")
                    } else {
                        format!("Mengunduh {label}: {mb:.1} MB")
                    },
                    speed_mbps: Some(speed_mbps),
                    downloaded_bytes: Some(downloaded),
                    total_bytes: if total_bytes > 0 { Some(total_bytes) } else { None },
                    done: false,
                    error: None,
                },
            );
        }
    }

    file.flush().await.map_err(|e| format!("Flush error: {e}"))?;
    drop(file);
    if dest.exists() {
        let _ = tokio::fs::remove_file(&dest).await;
    }
    tokio::fs::rename(&part, &dest)
        .await
        .map_err(|e| format!("Gagal menyimpan model Whisper: {e}"))?;

    Ok(dest)
}

pub fn detect_nvidia_cuda_major() -> Option<u32> {
    let out = create_std_command("nvidia-smi").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    if let Some(idx) = stdout.find("CUDA Version:") {
        let after = stdout[idx + "CUDA Version:".len()..].trim_start();
        let ver_token = after.split_whitespace().next().unwrap_or("");
        if let Some(major_str) = ver_token.split('.').next() {
            if let Ok(major) = major_str.parse::<u32>() {
                return Some(major);
            }
        }
    }
    Some(12)
}

pub fn resolve_whisper_vulkan_available(storage_root: &Path) -> bool {
    resolve_whisper_cli_path(storage_root)
        .and_then(|cli| cli.parent().map(|d| d.join("ggml-vulkan.dll").is_file()))
        .unwrap_or(false)
}

pub fn resolve_whisper_cuda_cli_path(storage_root: &Path) -> Option<PathBuf> {
    let exe_name = if cfg!(target_os = "windows") {
        "whisper-cli.exe"
    } else {
        "whisper-cli"
    };
    let cuda_lib = if cfg!(target_os = "windows") {
        "ggml-cuda.dll"
    } else if cfg!(target_os = "macos") {
        "libggml-cuda.dylib"
    } else {
        "libggml-cuda.so"
    };

    let mut dirs = vec![
        storage_root.join("whisper-cuda-runtime"),
        storage_root.join("whisper-runtime"),
    ];
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            dirs.push(exe_dir.join("whisper-cuda-runtime"));
            dirs.push(exe_dir.join("whisper-runtime"));
            dirs.push(exe_dir.join("resources").join("whisper-runtime"));
        }
    }

    for dir in dirs {
        let cli = dir.join(exe_name);
        if cli.is_file() && dir.join(cuda_lib).is_file() {
            return Some(cli);
        }
    }
    None
}

fn extract_whisper_cuda_zip(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = fs::File::open(archive_path).map_err(|e| format!("Gagal membuka zip CUDA: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Archive zip CUDA tidak valid: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Gagal membaca entri zip CUDA: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let Some(file_name) = rel_path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let lower = file_name.to_lowercase();
        if !(lower.ends_with(".exe") || lower.ends_with(".dll")) {
            continue;
        }
        let out_path = dest_dir.join(file_name);
        let mut out_file = fs::File::create(&out_path)
            .map_err(|e| format!("Gagal mengekstrak {file_name}: {e}"))?;
        std::io::copy(&mut entry, &mut out_file)
            .map_err(|e| format!("Gagal menulis {file_name}: {e}"))?;
    }
    Ok(())
}

async fn ensure_whisper_cuda_runtime(
    app: &AppHandle,
    storage_root: &Path,
    cuda_major: u32,
    cancel: &CancelToken,
) -> Result<PathBuf, String> {
    if let Some(existing) = resolve_whisper_cuda_cli_path(storage_root) {
        return Ok(existing);
    }
    if !cfg!(target_os = "windows") {
        return Err("CUDA runtime zip hanya tersedia untuk Windows.".to_string());
    }

    let cuda_dir = storage_root.join("whisper-cuda-runtime");
    fs::create_dir_all(&cuda_dir)
        .map_err(|e| format!("Gagal membuat folder Whisper CUDA: {e}"))?;

    let zip_name = if cuda_major >= 12 {
        "whisper-cublas-12.4.0-bin-x64.zip"
    } else {
        "whisper-cublas-11.8.0-bin-x64.zip"
    };
    let url = format!("https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.3/{zip_name}");
    let zip_path = cuda_dir.join(zip_name);
    let part_path = cuda_dir.join(format!("{zip_name}.part"));

    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 8,
            message: "Mengunduh modul GPU NVIDIA CUDA Whisper...".to_string(),
            speed_mbps: Some(0.0),
            downloaded_bytes: Some(0),
            total_bytes: None,
            done: false,
            error: None,
        },
    );

    let client = reqwest::Client::builder()
        .user_agent("AutoCutShorts/1.0")
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = tokio::select! {
        _ = cancel.cancelled() => return Err("Unduhan modul GPU CUDA dibatalkan.".to_string()),
        r = client.get(&url).send() => r,
    }
    .map_err(|e| format!("Gagal mengunduh modul GPU CUDA: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Server CUDA mengembalikan HTTP {}", resp.status()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("Gagal membuat file sementara CUDA: {e}"))?;

    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let started_at = Instant::now();
    let mut last_emit = Instant::now();

    loop {
        if cancel.is_cancelled() {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("Unduhan modul GPU CUDA dibatalkan.".to_string());
        }
        let next_chunk = tokio::select! {
            _ = cancel.cancelled() => {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err("Unduhan modul GPU CUDA dibatalkan.".to_string());
            }
            item = stream.next() => item,
        };
        let Some(chunk_res) = next_chunk else {
            break;
        };
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(format!("Koneksi terputus saat mengunduh CUDA: {e}"));
            }
        };
        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(format!("Gagal menulis file CUDA: {e}"));
        }
        downloaded += chunk.len() as u64;

        if last_emit.elapsed().as_millis() >= 150 {
            last_emit = Instant::now();
            let elapsed = started_at.elapsed().as_secs_f64().max(0.05);
            let speed_mbps = (downloaded as f64 / (1024.0 * 1024.0)) / elapsed;
            let pct = if total_bytes > 0 {
                (8.0 + (downloaded as f64 / total_bytes as f64) * 30.0)
                    .round()
                    .clamp(8.0, 38.0) as u32
            } else {
                20
            };
            let mb = downloaded as f64 / (1024.0 * 1024.0);
            let total_mb = total_bytes as f64 / (1024.0 * 1024.0);
            let _ = app.emit(
                "subtitle-progress",
                SubtitleProgressEvent {
                    pct,
                    message: if total_bytes > 0 {
                        format!("Mengunduh GPU NVIDIA CUDA: {mb:.1} / {total_mb:.1} MB")
                    } else {
                        format!("Mengunduh GPU NVIDIA CUDA: {mb:.1} MB")
                    },
                    speed_mbps: Some(speed_mbps),
                    downloaded_bytes: Some(downloaded),
                    total_bytes: if total_bytes > 0 { Some(total_bytes) } else { None },
                    done: false,
                    error: None,
                },
            );
        }
    }

    file.flush().await.map_err(|e| format!("Flush error CUDA: {e}"))?;
    drop(file);
    if zip_path.exists() {
        let _ = tokio::fs::remove_file(&zip_path).await;
    }
    tokio::fs::rename(&part_path, &zip_path)
        .await
        .map_err(|e| format!("Gagal menyimpan arsip CUDA: {e}"))?;

    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 39,
            message: "Mengekstrak modul GPU NVIDIA CUDA...".to_string(),
            speed_mbps: None,
            downloaded_bytes: None,
            total_bytes: None,
            done: false,
            error: None,
        },
    );

    let zip_clone = zip_path.clone();
    let dir_clone = cuda_dir.clone();
    let extract_res = tokio::task::spawn_blocking(move || extract_whisper_cuda_zip(&zip_clone, &dir_clone))
        .await
        .map_err(|e| format!("Thread ekstraksi CUDA gagal: {e}"))?;
    let _ = fs::remove_file(&zip_path);
    extract_res?;

    resolve_whisper_cuda_cli_path(storage_root)
        .ok_or_else(|| "Biner Whisper CUDA tidak lengkap setelah ekstraksi.".to_string())
}

fn clean_subtitle_text(input: &str) -> String {
    let disallowed = [
        ',', '.', ';', ':', '"', '\'', '(', ')', '[', ']', '{', '}', '/', '\\',
    ];
    let mut raw = String::with_capacity(input.len());
    for ch in input.chars() {
        if !disallowed.contains(&ch) {
            raw.push(ch);
        }
    }
    raw.split_whitespace().collect::<Vec<&str>>().join(" ")
}

fn is_noise_hallucination(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return true;
    }
    let upper = trimmed.to_uppercase();
    upper.contains("BLANK_AUDIO")
        || (trimmed.starts_with('[') && trimmed.ends_with(']'))
        || (trimmed.starts_with('(') && trimmed.ends_with(')'))
        || (trimmed.starts_with('*') && trimmed.ends_with('*'))
}

fn parse_whisper_progress_pct(line: &str) -> Option<u32> {
    let idx = line.find("progress =")?;
    let rest = line[idx + 10..].trim();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<u32>().ok()
}

fn round_ms(sec: f64) -> f64 {
    (sec * 1000.0).round() / 1000.0
}

fn word_speech_weight(word: &str) -> f64 {
    let mut alnum = 0usize;
    let mut vowel_groups = 0usize;
    let mut prev_vowel = false;
    for ch in word.chars() {
        if ch.is_alphanumeric() {
            alnum += 1;
            let low = ch.to_ascii_lowercase();
            let is_v = matches!(low, 'a' | 'e' | 'i' | 'o' | 'u' | 'y');
            if is_v && !prev_vowel {
                vowel_groups += 1;
            }
            prev_vowel = is_v;
        } else {
            prev_vowel = false;
        }
    }
    ((vowel_groups as f64) * 1.45 + (alnum as f64) * 0.55).max(1.5)
}

fn split_words_weighted(words: &[&str], start: f64, end: f64) -> Vec<SubtitleWord> {
    if words.is_empty() {
        return Vec::new();
    }
    let safe_start = start.max(0.0);
    let safe_end = end.max(safe_start + 0.06 * (words.len() as f64));
    let span = safe_end - safe_start;
    let weights: Vec<f64> = words.iter().map(|w| word_speech_weight(w)).collect();
    let total_w: f64 = weights.iter().sum::<f64>().max(1.0);
    let mut out = Vec::with_capacity(words.len());
    let mut acc = 0.0;
    for (idx, (&w_str, &wt)) in words.iter().zip(weights.iter()).enumerate() {
        let ws = safe_start + span * (acc / total_w);
        acc += wt;
        let we = if idx + 1 == words.len() {
            safe_end
        } else {
            safe_start + span * (acc / total_w)
        };
        out.push(SubtitleWord {
            word: w_str.to_string(),
            start: round_ms(ws),
            end: round_ms(we.max(ws + 0.05)),
        });
    }
    out
}

fn normalize_monotonic_words(words: &mut [SubtitleWord]) {
    let n = words.len();
    for i in 0..n {
        if !words[i].start.is_finite() {
            words[i].start = 0.0;
        }
        if !words[i].end.is_finite() {
            words[i].end = words[i].start + 0.08;
        }
        words[i].start = words[i].start.max(0.0);
        if i > 0 && words[i].start < words[i - 1].end {
            let prev_start = words[i - 1].start;
            let prev_end = words[i - 1].end;
            let next_s = words[i].start;
            let next_e = words[i].end;
            let overlap = prev_end - next_s;
            if overlap <= 0.14 && prev_end - prev_start >= 0.12 && next_e - next_s >= 0.12 {
                let mid = round_ms((prev_end + next_s) * 0.5);
                let clamped_mid = mid.max(prev_start + 0.06).min(next_e - 0.06);
                words[i - 1].end = clamped_mid;
                words[i].start = clamped_mid;
            } else {
                words[i].start = prev_end;
            }
        }
        if words[i].end < words[i].start + 0.06 {
            words[i].end = round_ms(words[i].start + 0.06);
        } else {
            words[i].start = round_ms(words[i].start);
            words[i].end = round_ms(words[i].end);
        }
    }
}

struct AlignedWordItem {
    word: SubtitleWord,
    break_after_sentence: bool,
    break_after_comma: bool,
}

fn classify_trailing_punctuation(raw: &str) -> (bool, bool) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (false, false);
    }
    let last = trimmed.chars().last().unwrap_or(' ');
    let sentence_end = matches!(last, '.' | '!' | '?' | ';' | ':');
    let comma_end = last == ',';
    (sentence_end, comma_end)
}

fn is_special_whisper_token(raw: &str) -> bool {
    let t = raw.trim();
    t.is_empty() || (t.starts_with('[') && t.ends_with(']'))
}

fn extract_aligned_words_from_whisper(doc: &WhisperCliOutput) -> Vec<AlignedWordItem> {
    let mut all_words: Vec<AlignedWordItem> = Vec::new();
    for seg in &doc.transcription {
        if is_noise_hallucination(&seg.text) {
            continue;
        }
        let (seg_sent_end, seg_comma_end) = classify_trailing_punctuation(&seg.text);
        let cleaned = clean_subtitle_text(&seg.text);
        if cleaned.is_empty() {
            if let Some(prev) = all_words.last_mut() {
                if seg_sent_end {
                    prev.break_after_sentence = true;
                } else if seg_comma_end {
                    prev.break_after_comma = true;
                }
            }
            continue;
        }
        let seg_start = (seg.offsets.from.max(0) as f64) / 1000.0;
        let seg_end = (seg.offsets.to.max(seg.offsets.from + 60) as f64) / 1000.0;

        if (cleaned == "!" || cleaned == "?") && !all_words.is_empty() {
            if let Some(prev) = all_words.last_mut() {
                if !prev.word.word.ends_with('!') && !prev.word.word.ends_with('?') {
                    prev.word.word.push_str(&cleaned);
                }
                prev.break_after_sentence = true;
            }
            continue;
        }

        let mut token_groups: Vec<(String, f64, f64, Option<f64>, Option<f64>, bool, bool)> = Vec::new();
        for tok in &seg.tokens {
            if is_special_whisper_token(&tok.text) {
                continue;
            }
            let (tok_sent_end, tok_comma_end) = classify_trailing_punctuation(&tok.text);
            let starts_new = tok.text.starts_with(char::is_whitespace) || token_groups.is_empty();
            let piece_clean = clean_subtitle_text(&tok.text);
            if piece_clean.is_empty() {
                if let Some(last) = token_groups.last_mut() {
                    if tok_sent_end {
                        last.5 = true;
                    } else if tok_comma_end {
                        last.6 = true;
                    }
                } else if let Some(prev) = all_words.last_mut() {
                    if tok_sent_end {
                        prev.break_after_sentence = true;
                    } else if tok_comma_end {
                        prev.break_after_comma = true;
                    }
                }
                continue;
            }
            let tok_s = tok
                .offsets
                .as_ref()
                .map(|o| (o.from.max(0) as f64) / 1000.0)
                .unwrap_or(seg_start);
            let tok_e = tok
                .offsets
                .as_ref()
                .map(|o| (o.to.max(o.from + 20) as f64) / 1000.0)
                .unwrap_or(seg_end);
            let dtw_sec = tok.t_dtw.filter(|&v| v > 0).map(|v| (v as f64) * 0.01);

            if (piece_clean == "!" || piece_clean == "?") && !token_groups.is_empty() {
                if let Some(last) = token_groups.last_mut() {
                    if !last.0.ends_with('!') && !last.0.ends_with('?') {
                        last.0.push_str(&piece_clean);
                    }
                    last.5 = true;
                }
                continue;
            }

            if starts_new {
                token_groups.push((
                    piece_clean,
                    tok_s,
                    tok_e,
                    dtw_sec,
                    dtw_sec,
                    tok_sent_end,
                    tok_comma_end,
                ));
            } else if let Some(last) = token_groups.last_mut() {
                last.0.push_str(&piece_clean);
                last.2 = last.2.max(tok_e);
                if last.3.is_none() {
                    last.3 = dtw_sec;
                }
                if let Some(ds) = dtw_sec {
                    last.4 = Some(last.4.map(|p| p.max(ds)).unwrap_or(ds));
                }
                if tok_sent_end {
                    last.5 = true;
                }
                if tok_comma_end {
                    last.6 = true;
                }
            }
        }

        if !token_groups.is_empty() {
            let mut seg_items: Vec<AlignedWordItem> = Vec::new();
            let group_count = token_groups.len();
            for (gi, (w_text, raw_s, raw_e, dtw_first, dtw_last, g_sent, g_comma)) in
                token_groups.into_iter().enumerate()
            {
                let is_last_group = gi + 1 == group_count;
                let sent_flag = g_sent || (is_last_group && seg_sent_end);
                let comma_flag = g_comma || (is_last_group && seg_comma_end);
                let mut w_start = raw_s.clamp(seg_start, seg_end);
                let mut w_end = raw_e.clamp(w_start, seg_end);
                if let (Some(df), Some(dl)) = (dtw_first, dtw_last) {
                    let dtw_s = (df - 0.04).clamp(seg_start, seg_end);
                    let dtw_e = (dl + 0.14).clamp(dtw_s + 0.07, seg_end);
                    if group_count > 1 || (dtw_s - w_start).abs() <= 0.65 {
                        w_start = (w_start * 0.35 + dtw_s * 0.65).clamp(seg_start, seg_end);
                        w_end = (w_end * 0.35 + dtw_e * 0.65).clamp(w_start + 0.06, seg_end);
                    }
                }
                let sub_words: Vec<&str> = w_text.split_whitespace().collect();
                if sub_words.len() == 1 {
                    seg_items.push(AlignedWordItem {
                        word: SubtitleWord {
                            word: sub_words[0].to_string(),
                            start: round_ms(w_start),
                            end: round_ms(w_end.max(w_start + 0.06)),
                        },
                        break_after_sentence: sent_flag,
                        break_after_comma: comma_flag,
                    });
                } else if sub_words.len() > 1 {
                    let split = split_words_weighted(&sub_words, w_start, w_end);
                    let sn = split.len();
                    for (si, sw) in split.into_iter().enumerate() {
                        let is_last_sub = si + 1 == sn;
                        seg_items.push(AlignedWordItem {
                            word: sw,
                            break_after_sentence: is_last_sub && sent_flag,
                            break_after_comma: is_last_sub && comma_flag,
                        });
                    }
                }
            }

            if seg_items.is_empty() {
                let fallback: Vec<&str> = cleaned.split_whitespace().collect();
                let split = split_words_weighted(&fallback, seg_start, seg_end);
                let sn = split.len();
                for (si, sw) in split.into_iter().enumerate() {
                    let is_last_sub = si + 1 == sn;
                    all_words.push(AlignedWordItem {
                        word: sw,
                        break_after_sentence: is_last_sub && seg_sent_end,
                        break_after_comma: is_last_sub && seg_comma_end,
                    });
                }
            } else {
                let seg_span = (seg_end - seg_start).max(0.08);
                let first_s = seg_items.first().map(|it| it.word.start).unwrap_or(seg_start);
                let last_e = seg_items.last().map(|it| it.word.end).unwrap_or(seg_end);
                let tok_covered = (last_e - first_s).max(0.0);
                let item_cnt = seg_items.len() as f64;
                let has_crushed = seg_items.iter().any(|it| it.word.end - it.word.start < 0.05)
                    && seg_span >= item_cnt * 0.14;
                let collapsed_span = (seg_span >= 0.45 && tok_covered < seg_span * 0.52)
                    || (tok_covered < item_cnt * 0.16 && seg_span >= item_cnt * 0.22);

                if has_crushed || collapsed_span {
                    let word_texts: Vec<String> =
                        seg_items.iter().map(|it| it.word.word.clone()).collect();
                    let word_refs: Vec<&str> = word_texts.iter().map(|s| s.as_str()).collect();
                    let redistributed = split_words_weighted(&word_refs, seg_start, seg_end);
                    for (item, new_w) in seg_items.iter_mut().zip(redistributed.into_iter()) {
                        item.word = new_w;
                    }
                }
                all_words.extend(seg_items);
            }
        } else {
            let split_words: Vec<&str> = cleaned.split_whitespace().collect();
            if split_words.len() == 1 {
                all_words.push(AlignedWordItem {
                    word: SubtitleWord {
                        word: split_words[0].to_string(),
                        start: round_ms(seg_start),
                        end: round_ms(seg_end.max(seg_start + 0.06)),
                    },
                    break_after_sentence: seg_sent_end,
                    break_after_comma: seg_comma_end,
                });
            } else if split_words.len() > 1 {
                let split = split_words_weighted(&split_words, seg_start, seg_end);
                let sn = split.len();
                for (si, sw) in split.into_iter().enumerate() {
                    let is_last_sub = si + 1 == sn;
                    all_words.push(AlignedWordItem {
                        word: sw,
                        break_after_sentence: is_last_sub && seg_sent_end,
                        break_after_comma: is_last_sub && seg_comma_end,
                    });
                }
            }
        }
    }
    all_words
}

fn read_wav_rms_10ms(wav_path: &Path) -> Vec<f32> {
    let Ok(bytes) = fs::read(wav_path) else {
        return Vec::new();
    };
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Vec::new();
    }
    let mut pos = 12usize;
    let mut data_slice: Option<&[u8]> = None;
    while pos + 8 <= bytes.len() {
        let chunk_id = &bytes[pos..pos + 4];
        let chunk_size = u32::from_le_bytes([
            bytes[pos + 4],
            bytes[pos + 5],
            bytes[pos + 6],
            bytes[pos + 7],
        ]) as usize;
        let payload_start = pos + 8;
        let payload_end = payload_start.saturating_add(chunk_size).min(bytes.len());
        if chunk_id == b"data" {
            data_slice = Some(&bytes[payload_start..payload_end]);
            break;
        }
        let step = chunk_size + (chunk_size & 1);
        pos = payload_start.saturating_add(step);
    }
    let Some(pcm) = data_slice else {
        return Vec::new();
    };
    let sample_count = pcm.len() / 2;
    let frame_samples = 160usize;
    let num_frames = sample_count / frame_samples;
    if num_frames == 0 {
        return Vec::new();
    }
    let mut rms = Vec::with_capacity(num_frames);
    for f in 0..num_frames {
        let base = f * frame_samples * 2;
        let mut sum_sq = 0.0f64;
        for s in 0..frame_samples {
            let idx = base + s * 2;
            let sample = i16::from_le_bytes([pcm[idx], pcm[idx + 1]]) as f64 / 32768.0;
            sum_sq += sample * sample;
        }
        rms.push((sum_sq / frame_samples as f64).sqrt() as f32);
    }
    rms
}

fn estimate_speech_threshold(rms_10ms: &[f32]) -> f32 {
    let mut sorted_rms: Vec<f32> = rms_10ms.iter().copied().filter(|&v| v > 0.0005).collect();
    if sorted_rms.is_empty() {
        return 0.012;
    }
    sorted_rms.sort_by(|a, b| a.total_cmp(b));
    let p20 = sorted_rms[(sorted_rms.len() * 20) / 100];
    let p90 = sorted_rms[((sorted_rms.len() * 90) / 100).min(sorted_rms.len() - 1)];
    let mut speech_thresh = (p20 * 1.9).clamp(0.008, 0.042);
    speech_thresh = speech_thresh.min(p90 * 0.18).max(0.006);
    speech_thresh
}

fn has_acoustic_silence_gap(rms_10ms: &[f32], speech_thresh: f32, start_sec: f64, end_sec: f64) -> bool {
    if rms_10ms.is_empty() || end_sec <= start_sec + 0.14 {
        return false;
    }
    let max_f = rms_10ms.len() - 1;
    let f_lo = ((start_sec.max(0.0) * 100.0).floor() as usize).min(max_f);
    let f_hi = ((end_sec.max(0.0) * 100.0).ceil() as usize).min(max_f);
    let mut silent_run = 0usize;
    let mut max_run = 0usize;
    for f in f_lo..=f_hi {
        if rms_10ms[f] < speech_thresh * 0.88 {
            silent_run += 1;
            if silent_run > max_run {
                max_run = silent_run;
            }
        } else {
            silent_run = 0;
        }
    }
    max_run >= 16
}

fn align_words_to_speech_envelope(words: &mut [SubtitleWord], rms_10ms: &[f32]) {
    if words.is_empty() || rms_10ms.len() < 10 {
        normalize_monotonic_words(words);
        return;
    }
    let speech_thresh = estimate_speech_threshold(rms_10ms);
    let max_frame = rms_10ms.len() - 1;
    let sec_to_frame = |sec: f64| -> usize {
        ((sec.max(0.0) * 100.0).round() as usize).min(max_frame)
    };

    let n = words.len();
    for i in 0..n {
        let w_s = words[i].start.max(0.0);
        let w_e = words[i].end.max(w_s + 0.08);
        let orig_dur = (w_e - w_s).max(0.10);
        let min_keep = (orig_dur * 0.58).max(0.14).min(orig_dur);
        let prev_end = if i > 0 { words[i - 1].end } else { 0.0 };
        let next_start = if i + 1 < n { words[i + 1].start } else { f64::INFINITY };

        let sf = sec_to_frame(w_s);
        let ef = sec_to_frame(w_e);

        if rms_10ms[sf] < speech_thresh {
            let scan_limit = (orig_dur * 0.28).min(0.18);
            let max_scan = sec_to_frame(w_s + scan_limit).min(ef);
            let mut found_onset = None;
            for f in sf..=max_scan {
                let next_ok = f + 1 <= max_frame && rms_10ms[f + 1] >= speech_thresh * 0.85;
                if rms_10ms[f] >= speech_thresh && (next_ok || f == max_scan) {
                    found_onset = Some(f);
                    break;
                }
            }
            if let Some(on_f) = found_onset {
                let new_s = ((on_f as f64) * 0.01 - 0.020).max(w_s);
                if w_e - new_s >= min_keep {
                    words[i].start = new_s;
                }
            }
        } else if w_s - prev_end > 0.04 && w_s - prev_end <= 0.14 {
            let early_floor = sec_to_frame((w_s - 0.09).max(prev_end + 0.015));
            let mut earliest = sf;
            let mut f = sf;
            while f > early_floor {
                f -= 1;
                if rms_10ms[f] >= speech_thresh {
                    earliest = f;
                } else {
                    break;
                }
            }
            if sf - earliest >= 2 {
                let new_s = ((earliest as f64) * 0.01 - 0.010).max(prev_end + 0.01);
                words[i].start = new_s;
            }
        }

        let cur_s = words[i].start;
        let cur_sf = sec_to_frame(cur_s);
        let max_tail_ef = ef;
        let mut last_active = cur_sf;
        for f in cur_sf..=max_tail_ef {
            if rms_10ms[f] >= speech_thresh * 0.80 {
                last_active = f;
            }
        }
        let trailing_silence = w_e - ((last_active as f64) * 0.01);
        let gap_after = next_start - w_e;
        if trailing_silence >= 0.10 && (gap_after >= 0.10 || i + 1 == n || trailing_silence >= 0.18) {
            let trimmed_end = ((last_active as f64) * 0.01 + 0.055)
                .max(cur_s + min_keep)
                .min(w_e);
            words[i].end = trimmed_end;
        }
    }

    for i in 0..n.saturating_sub(1) {
        let gap = words[i + 1].start - words[i].end;
        if gap.abs() <= 0.08 {
            let boundary = (words[i].end + words[i + 1].start) * 0.5;
            let win_lo = (boundary - 0.12).max(words[i].start + 0.06);
            let win_hi = (boundary + 0.12).min(words[i + 1].end - 0.06);
            if win_hi > win_lo + 0.03 {
                let f_lo = sec_to_frame(win_lo);
                let f_hi = sec_to_frame(win_hi);
                let mut quiet_first: Option<usize> = None;
                let mut quiet_last: Option<usize> = None;
                let mut run = 0usize;
                let mut best_f = sec_to_frame(boundary);
                let mut min_val = rms_10ms[best_f];
                for f in f_lo..=f_hi {
                    if rms_10ms[f] < min_val {
                        min_val = rms_10ms[f];
                        best_f = f;
                    }
                    if rms_10ms[f] < speech_thresh * 0.85 {
                        if quiet_first.is_none() {
                            quiet_first = Some(f);
                        }
                        quiet_last = Some(f);
                        run += 1;
                    } else if run < 6 {
                        quiet_first = None;
                        quiet_last = None;
                        run = 0;
                    } else {
                        break;
                    }
                }
                if run >= 6 {
                    if let (Some(qf), Some(ql)) = (quiet_first, quiet_last) {
                        let pause_s = (qf as f64) * 0.01 + 0.02;
                        let pause_e = (ql as f64) * 0.01 - 0.01;
                        if pause_e > pause_s
                            && pause_s >= words[i].start + 0.06
                            && words[i + 1].end >= pause_e + 0.06
                        {
                            words[i].end = pause_s;
                            words[i + 1].start = pause_e;
                            continue;
                        }
                    }
                }
                if min_val < speech_thresh * 1.25 {
                    let valley_t = (best_f as f64) * 0.01;
                    if (valley_t - boundary).abs() >= 0.02 {
                        words[i].end = valley_t;
                        words[i + 1].start = valley_t;
                    }
                }
            }
        }
    }

    normalize_monotonic_words(words);
}

fn redistribute_proofread_words(
    orig_words: &[SubtitleWord],
    new_tokens: &[String],
    cue_start: f64,
    cue_end: f64,
) -> Vec<SubtitleWord> {
    if new_tokens.is_empty() {
        return Vec::new();
    }
    if orig_words.is_empty() {
        let refs: Vec<&str> = new_tokens.iter().map(|s| s.as_str()).collect();
        return split_words_weighted(&refs, cue_start, cue_end);
    }
    let anchor_start = orig_words.first().map(|w| w.start).unwrap_or(cue_start);
    let anchor_end = orig_words.last().map(|w| w.end).unwrap_or(cue_end).max(anchor_start + 0.1);
    let total_orig_wt: f64 = orig_words
        .iter()
        .map(|w| word_speech_weight(&w.word))
        .sum::<f64>()
        .max(1.0);
    let mut orig_cum_wt = Vec::with_capacity(orig_words.len() + 1);
    let mut orig_times = Vec::with_capacity(orig_words.len() + 1);
    orig_cum_wt.push(0.0);
    orig_times.push(anchor_start);
    let mut acc_o = 0.0;
    for (i, w) in orig_words.iter().enumerate() {
        acc_o += word_speech_weight(&w.word);
        orig_cum_wt.push(acc_o / total_orig_wt);
        let t = if i + 1 == orig_words.len() {
            w.end.max(anchor_start)
        } else {
            (w.end + orig_words[i + 1].start) * 0.5
        };
        orig_times.push(t.clamp(anchor_start, anchor_end));
    }

    let sample_at = |frac: f64| -> f64 {
        let f = frac.clamp(0.0, 1.0);
        for k in 0..orig_cum_wt.len() - 1 {
            let u0 = orig_cum_wt[k];
            let u1 = orig_cum_wt[k + 1];
            if f <= u1 || k + 2 == orig_cum_wt.len() {
                let span_u = (u1 - u0).max(1e-6);
                let local = ((f - u0) / span_u).clamp(0.0, 1.0);
                return orig_times[k] + local * (orig_times[k + 1] - orig_times[k]);
            }
        }
        anchor_end
    };

    let new_weights: Vec<f64> = new_tokens.iter().map(|t| word_speech_weight(t)).collect();
    let total_n: f64 = new_weights.iter().sum::<f64>().max(1.0);
    let mut acc_n = 0.0;
    let mut out = Vec::with_capacity(new_tokens.len());
    for (i, (tok, wt)) in new_tokens.iter().zip(new_weights.iter()).enumerate() {
        let s = sample_at(acc_n / total_n);
        acc_n += wt;
        let e = if i + 1 == new_tokens.len() {
            anchor_end
        } else {
            sample_at(acc_n / total_n)
        };
        out.push(SubtitleWord {
            word: tok.clone(),
            start: round_ms(s),
            end: round_ms(e.max(s + 0.05)),
        });
    }
    normalize_monotonic_words(&mut out);
    out
}

fn build_whisper_initial_prompt(
    language: &str,
    director_rules: Option<&str>,
    suggested_words: Option<&[String]>,
) -> String {
    let base_prompt = match language {
        "en" => "Short vertical narration with clear English spelling, proper nouns, and natural punctuation.",
        "auto" => "Narasi video pendek Bahasa Indonesia dan Inggris dengan ejaan baku, nama tempat, dan tanda baca jelas.",
        _ => "Narasi video pendek Bahasa Indonesia yang jelas, ejaan baku, nama tempat, tokoh, makanan, dan istilah populer.",
    };
    let extra = director_rules
        .unwrap_or("")
        .split_whitespace()
        .take(24)
        .collect::<Vec<_>>()
        .join(" ");
    let terms: Vec<String> = suggested_words
        .unwrap_or(&[])
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(18)
        .collect();
    let mut prompt = base_prompt.to_string();
    if !terms.is_empty() {
        prompt.push_str(" Istilah wajib: ");
        prompt.push_str(&terms.join(", "));
        prompt.push('.');
    }
    if !extra.is_empty() {
        prompt.push_str(" Topik: ");
        prompt.push_str(&extra);
    }
    prompt
}

fn count_whisper_stdout_words(line: &str) -> u64 {
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('[') || !trimmed.contains("-->") {
        return 0;
    }
    let Some(close_idx) = trimmed.find(']') else {
        return 0;
    };
    let text_part = trimmed[close_idx + 1..].trim();
    if text_part.is_empty() {
        return 0;
    }
    text_part.split_whitespace().count() as u64
}

async fn run_whisper_cli(
    app: &AppHandle,
    whisper_cli: &Path,
    model_path: &Path,
    model_id: &str,
    wav_path: &Path,
    out_prefix: &Path,
    language: &str,
    initial_prompt: &str,
    gpu_label: Option<&str>,
    total_duration: f64,
    cancel: &CancelToken,
) -> Result<u64, String> {
    let use_gpu = gpu_label.is_some();
    let threads = if use_gpu {
        std::thread::available_parallelism()
            .map(|n| (n.get() / 2).clamp(2, 6))
            .unwrap_or(4)
    } else {
        std::thread::available_parallelism()
            .map(|n| n.get().saturating_sub(1).clamp(4, 12))
            .unwrap_or(6)
    };

    let lang_arg = match language {
        "en" => "en",
        "auto" => "auto",
        _ => "id",
    };

    let is_heavy_model = model_path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.contains("medium") || s.contains("large"))
        .unwrap_or(false);
    let beam_arg = if is_heavy_model { "1" } else { "2" };

    let mut args: Vec<String> = vec![
        "-m".into(),
        model_path.to_string_lossy().into_owned(),
        "-f".into(),
        wav_path.to_string_lossy().into_owned(),
        "-l".into(),
        lang_arg.into(),
        "-t".into(),
        threads.to_string(),
        "-bs".into(),
        beam_arg.into(),
        "-bo".into(),
        beam_arg.into(),
        "-tpi".into(),
        "0.4".into(),
        "-sns".into(),
        "-pp".into(),
        "-ojf".into(),
        "-of".into(),
        out_prefix.to_string_lossy().into_owned(),
    ];

    if !initial_prompt.trim().is_empty() {
        args.push("--prompt".into());
        args.push(initial_prompt.trim().to_string());
    }

    if total_duration > 0.5 && total_duration < 28.0 {
        let raw_frames = ((total_duration / 30.0) * 1500.0).ceil() as u32 + 64;
        let aligned = ((raw_frames + 31) / 32 * 32).clamp(128, 1500);
        args.push("-ac".into());
        args.push(aligned.to_string());
    }

    if !use_gpu {
        args.push("-ng".into());
    }

    let mut cmd = create_tokio_command(whisper_cli);
    if let Some(rt_dir) = whisper_cli.parent() {
        cmd.current_dir(rt_dir);
    }
    cmd.env("VK_LOADER_LAYERS_DISABLE", "~implicit~,*")
        .env("DISABLE_LAYER_AMD_SWITCHABLE_GRAPHICS_1", "1")
        .env("DISABLE_VULKAN_OBS_CAPTURE", "1")
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if cancel.is_cancelled() {
        return Err("Proses Auto Caption dibatalkan.".to_string());
    }

    let device_label = gpu_label.unwrap_or("CPU");
    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 45,
            message: format!("Memuat {model_id} ({device_label}) & memulai transkripsi..."),
            speed_mbps: None,
            downloaded_bytes: None,
            total_bytes: None,
            done: false,
            error: None,
        },
    );

    let run_started = Instant::now();
    let mut first_output_at: Option<Instant> = None;
    let mut last_telemetry_at = Instant::now();
    let mut last_wpct: u32 = 0;
    let mut streamed_words: u64 = 0;

    emit_ai_loading_telemetry(app, "subtitle", "Whisper STT", model_id, device_label, 1);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Gagal menjalankan whisper-cli: {e}"))?;
    let pid = child.id();
    if let Some(p) = pid {
        cancel.register_pid(p);
    }

    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let mut out_lines = BufReader::new(stdout).lines();
    let mut err_lines = BufReader::new(stderr).lines();
    let mut out_open = true;
    let mut err_open = true;
    let mut last_err = String::new();
    let mut heartbeat = tokio::time::interval(Duration::from_millis(650));
    heartbeat.tick().await;

    while out_open || err_open {
        let mut emit_now = false;
        tokio::select! {
            _ = cancel.cancelled() => {
                let _ = child.kill().await;
                if let Some(p) = pid {
                    kill_pid_tree(p);
                    cancel.unregister_pid(p);
                }
                let _ = child.wait().await;
                return Err("Proses Auto Caption dibatalkan.".to_string());
            }
            _ = heartbeat.tick() => {
                emit_now = true;
            }
            line_res = out_lines.next_line(), if out_open => {
                match line_res {
                    Ok(Some(line)) => {
                        let w = count_whisper_stdout_words(&line);
                        if w > 0 {
                            if first_output_at.is_none() {
                                first_output_at = Some(Instant::now());
                            }
                            streamed_words = streamed_words.saturating_add(w);
                            if last_telemetry_at.elapsed().as_millis() >= 350 {
                                emit_now = true;
                            }
                        }
                    }
                    _ => {
                        out_open = false;
                    }
                }
            }
            line_res = err_lines.next_line(), if err_open => {
                match line_res {
                    Ok(Some(line)) => {
                        let trimmed = line.trim();
                        if let Some(wpct) = parse_whisper_progress_pct(trimmed) {
                            let clamped = wpct.min(100);
                            if clamped > 0 && first_output_at.is_none() {
                                first_output_at = Some(Instant::now());
                            }
                            if clamped > last_wpct {
                                last_wpct = clamped;
                                emit_now = true;
                            }
                        } else if !trimmed.is_empty() {
                            last_err = trimmed.to_string();
                        }
                    }
                    _ => {
                        err_open = false;
                    }
                }
            }
        }

        if emit_now {
            last_telemetry_at = Instant::now();
            let elapsed_ms = (run_started.elapsed().as_millis() as u64).max(1);
            if last_wpct == 0 && streamed_words == 0 {
                emit_ai_loading_telemetry(
                    app,
                    "subtitle",
                    "Whisper STT",
                    model_id,
                    device_label,
                    elapsed_ms,
                );
            } else {
                let pct = 45 + ((last_wpct.min(100) * 45) / 100);
                let msg = if streamed_words > 0 {
                    format!("Transkripsi ({device_label}): {last_wpct}% • {streamed_words} kata")
                } else {
                    format!("Transkripsi ({device_label}): {last_wpct}%...")
                };
                let _ = app.emit(
                    "subtitle-progress",
                    SubtitleProgressEvent {
                        pct,
                        message: msg,
                        speed_mbps: None,
                        downloaded_bytes: None,
                        total_bytes: None,
                        done: false,
                        error: None,
                    },
                );
                let elapsed_secs = (elapsed_ms as f64 / 1000.0).max(0.1);
                let rt_live = if last_wpct > 0 {
                    let processed_sec = total_duration * (last_wpct as f64 / 100.0);
                    Some(((processed_sec / elapsed_secs) * 10.0).round() / 10.0)
                } else {
                    None
                };
                let tok_s = if streamed_words > 0 {
                    let gen_secs = first_output_at
                        .map(|t| t.elapsed().as_secs_f64())
                        .unwrap_or(elapsed_secs)
                        .max(0.2);
                    Some(((streamed_words as f64 / gen_secs) * 10.0).round() / 10.0)
                } else {
                    None
                };
                emit_ai_speed_telemetry(
                    app,
                    "subtitle",
                    "Whisper STT",
                    model_id,
                    device_label,
                    tok_s,
                    elapsed_ms,
                    Some(streamed_words),
                    rt_live,
                );
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Proses whisper-cli terhenti: {e}"))?;
    if let Some(p) = pid {
        cancel.unregister_pid(p);
    }
    if cancel.is_cancelled() {
        return Err("Proses Auto Caption dibatalkan.".to_string());
    }

    if !status.success() {
        return Err(if last_err.is_empty() {
            "Whisper CLI gagal memproses audio.".to_string()
        } else {
            last_err
        });
    }

    Ok(streamed_words)
}

#[tauri::command]
pub async fn generate_auto_subtitles(
    app: AppHandle,
    state: State<'_, AppState>,
    request: GenerateSubtitlesRequest,
) -> Result<GenerateSubtitlesResponse, String> {
    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let storage_root = get_storage_root(&app, &state)?;
    let bundled_cli = resolve_whisper_cli_path(&storage_root);
    let requested_device = request
        .compute_device
        .as_deref()
        .unwrap_or("auto")
        .trim()
        .to_lowercase();
    let allow_cuda = requested_device != "cpu" && requested_device != "vulkan";
    let allow_vulkan = requested_device != "cpu";
    let cuda_major = if allow_cuda {
        detect_nvidia_cuda_major()
    } else {
        None
    };

    if bundled_cli.is_none() && cuda_major.is_none() {
        return Err("Engine whisper-cli.exe tidak ditemukan di folder whisper-runtime.".to_string());
    }

    let model_id = if request.model_id.trim().is_empty() {
        "small".to_string()
    } else {
        request.model_id.trim().to_string()
    };
    let use_vulkan = allow_vulkan
        && bundled_cli
            .as_ref()
            .and_then(|cli| cli.parent())
            .map(|d| d.join("ggml-vulkan.dll").is_file())
            .unwrap_or(false);
    let initial_target_label = if !allow_cuda && !allow_vulkan {
        "CPU (Manual)"
    } else if cuda_major.is_some() {
        "GPU CUDA"
    } else if use_vulkan {
        "GPU Vulkan"
    } else {
        "CPU"
    };
    emit_ai_loading_telemetry(
        &app,
        "subtitle",
        "Whisper STT",
        &model_id,
        initial_target_label,
        1,
    );
    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 5,
            message: format!("Menyiapkan {model_id} ({initial_target_label})..."),
            speed_mbps: None,
            downloaded_bytes: None,
            total_bytes: None,
            done: false,
            error: None,
        },
    );

    let cancel_tok = create_cancel_token(&state, &state.cancel_subtitles);
    let model_path = ensure_whisper_model(&app, &storage_root, &model_id, false, Some(&cancel_tok)).await?;

    if bundled_cli.is_none() && !allow_cuda {
        return Err("Engine whisper-cli.exe tidak ditemukan di folder whisper-runtime.".to_string());
    }

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let work_dir = storage_root.join("cache").join(format!("subs_{stamp}"));
    fs::create_dir_all(&work_dir).map_err(|e| format!("Gagal membuat folder kerja subtitle: {e}"))?;
    let wav_path = work_dir.join("speech16k.wav");

    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 40,
            message: "Menyiapkan trek audio 16kHz untuk transkripsi...".to_string(),
            speed_mbps: None,
            downloaded_bytes: None,
            total_bytes: None,
            done: false,
            error: None,
        },
    );

    let all_clips = request.audio_clips.unwrap_or_default();
    let master_clips: Vec<&AudioTimelineClip> = all_clips
        .iter()
        .filter(|c| c.track == "master" && !c.muted && c.duration > 0.1 && Path::new(&c.path).exists())
        .collect();
    let speech_clips: Vec<&AudioTimelineClip> = if !master_clips.is_empty() {
        master_clips
    } else {
        all_clips
            .iter()
            .filter(|c| !c.muted && c.duration > 0.1 && Path::new(&c.path).exists())
            .collect()
    };

    struct SpeechSourceChunk {
        path: String,
        source_start: f64,
        duration: f64,
        timeline_start: f64,
        speed: f64,
    }

    let mut speech_sources: Vec<SpeechSourceChunk> = speech_clips
        .iter()
        .map(|sc| SpeechSourceChunk {
            path: sc.path.clone(),
            source_start: sc.source_start,
            duration: sc.duration,
            timeline_start: sc.timeline_start,
            speed: 1.0,
        })
        .collect();

    if speech_sources.is_empty() {
        if let Some(ref vclips) = request.video_clips {
            let unmuted_videos: Vec<&TimelineClip> = vclips
                .iter()
                .filter(|c| !c.muted.unwrap_or(false) && c.duration > 0.1 && Path::new(&c.source_path).exists())
                .collect();
            let chosen_videos: Vec<&TimelineClip> = if !unmuted_videos.is_empty() {
                unmuted_videos
            } else {
                vclips
                    .iter()
                    .filter(|c| c.duration > 0.1 && Path::new(&c.source_path).exists())
                    .collect()
            };
            for vc in chosen_videos {
                speech_sources.push(SpeechSourceChunk {
                    path: vc.source_path.clone(),
                    source_start: vc.source_start,
                    duration: vc.duration,
                    timeline_start: vc.timeline_start,
                    speed: vc.speed.unwrap_or(1.0).clamp(0.5, 2.0),
                });
            }
        }
    }

    let inferred_dur = speech_sources
        .iter()
        .map(|s| s.timeline_start + s.duration)
        .fold(0.0_f64, f64::max);
    let dur = request.audio_duration.max(inferred_dur).max(1.0);

    if !speech_sources.is_empty() {
        let mut cmd = create_std_command(&ffmpeg_bin);
        cmd.arg("-y").arg("-hide_banner").arg("-loglevel").arg("error");
        for sc in &speech_sources {
            cmd.arg("-ss")
                .arg(format!("{:.4}", sc.source_start))
                .arg("-t")
                .arg(format!("{:.4}", sc.duration * sc.speed))
                .arg("-i")
                .arg(&sc.path);
        }
        let mut parts = Vec::new();
        let mut labels = String::new();
        for (idx, sc) in speech_sources.iter().enumerate() {
            let delay_ms = (sc.timeline_start.max(0.0) * 1000.0).round() as u64;
            let tempo = if (sc.speed - 1.0).abs() > 0.02 {
                format!(",atempo={:.4}", sc.speed)
            } else {
                String::new()
            };
            let delay = if delay_ms > 0 {
                format!(",adelay={delay_ms}|{delay_ms}")
            } else {
                String::new()
            };
            parts.push(format!(
                "[{idx}:a]atrim=duration={:.4},asetpts=PTS-STARTPTS{tempo},atrim=duration={:.4}{delay}[sa{idx}]",
                sc.duration * sc.speed,
                sc.duration
            ));
            labels.push_str(&format!("[sa{idx}]"));
        }
        if speech_sources.len() == 1 {
            parts.push(format!("[sa0]apad,atrim=duration={dur:.4},highpass=f=80,acompressor=threshold=-24dB:ratio=2.2:attack=10:release=100:makeup=2dB,aresample=16000,aformat=sample_fmts=s16:channel_layouts=mono[sout]"));
        } else {
            parts.push(format!("{labels}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,apad,atrim=duration={dur:.4},highpass=f=80,acompressor=threshold=-24dB:ratio=2.2:attack=10:release=100:makeup=2dB,aresample=16000,aformat=sample_fmts=s16:channel_layouts=mono[sout]", speech_sources.len()));
        }
        cmd.arg("-filter_complex")
            .arg(parts.join(";"))
            .args(["-map", "[sout]"])
            .arg(&wav_path);
        let out = cancel_tok.run_std_cmd(cmd).map_err(|e| {
            let _ = fs::remove_dir_all(&work_dir);
            e
        })?;
        if !out.status.success() {
            let err_txt = String::from_utf8_lossy(&out.stderr);
            let _ = fs::remove_dir_all(&work_dir);
            return Err(format!("Gagal mengekstrak audio: {err_txt}"));
        }
    } else if !request.audio_path.trim().is_empty() && Path::new(&request.audio_path).exists() {
        let mut cmd = create_std_command(&ffmpeg_bin);
        cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
            .arg(&request.audio_path)
            .args([
                "-vn",
                "-af",
                "highpass=f=80,acompressor=threshold=-24dB:ratio=2.2:attack=10:release=100:makeup=2dB",
                "-acodec",
                "pcm_s16le",
                "-ar",
                "16000",
                "-ac",
                "1",
            ])
            .arg(&wav_path);
        let out = cancel_tok.run_std_cmd(cmd).map_err(|e| {
            let _ = fs::remove_dir_all(&work_dir);
            e
        })?;
        if !out.status.success() {
            let _ = fs::remove_dir_all(&work_dir);
            return Err("Gagal memproses audio untuk subtitle.".to_string());
        }
    } else {
        let _ = fs::remove_dir_all(&work_dir);
        return Err("Tambahkan Video ke Timeline atau Master Audio terlebih dahulu untuk Auto Caption.".to_string());
    }

    let out_prefix = work_dir.join("words_out");
    let whisper_prompt = build_whisper_initial_prompt(
        &request.language,
        request.director_rules.as_deref(),
        request.suggested_words.as_deref(),
    );

    let wav_hash = fs::read(&wav_path)
        .map(|bytes| {
            let mut h: u64 = 0xcbf29ce484222325;
            for &b in &bytes {
                h ^= b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
            for &b in model_id.as_bytes() {
                h ^= b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
            for &b in request.language.as_bytes() {
                h ^= b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
            for &b in whisper_prompt.as_bytes() {
                h ^= b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
            for &b in b"v2_seg_align" {
                h ^= b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
            h
        })
        .unwrap_or(0);
    let whisper_cache_dir = storage_root.join("cache").join("whisper");
    let safe_model_tag: String = model_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' })
        .collect();
    let cache_file = whisper_cache_dir.join(format!("{safe_model_tag}_{wav_hash:016x}.json"));
    let cached_json_opt = if wav_hash != 0 && cache_file.is_file() {
        fs::read_to_string(&cache_file)
            .ok()
            .filter(|raw| {
                serde_json::from_str::<WhisperCliOutput>(raw)
                    .map(|doc| !doc.transcription.is_empty())
                    .unwrap_or(false)
            })
    } else {
        None
    };

    let (raw_json, device_used): (String, &'static str) = if let Some(cached_raw) = cached_json_opt {
        let _ = app.emit(
            "subtitle-progress",
            SubtitleProgressEvent {
                pct: 88,
                message: format!("Memuat cache transkripsi ({model_id})..."),
                speed_mbps: None,
                downloaded_bytes: None,
                total_bytes: None,
                done: false,
                error: None,
            },
        );
        emit_ai_speed_telemetry(
            &app,
            "subtitle",
            "Whisper STT",
            &model_id,
            "Cache Lokal",
            None,
            10,
            None,
            Some(((dur / 0.05) * 10.0).round() / 10.0),
        );
        (cached_raw, "Cache Lokal")
    } else {
        let cuda_cli: Option<PathBuf> = if let Some(cuda_ver) = cuda_major {
            if let Some(existing_cuda) = resolve_whisper_cuda_cli_path(&storage_root) {
                Some(existing_cuda)
            } else {
                match ensure_whisper_cuda_runtime(&app, &storage_root, cuda_ver, &cancel_tok).await {
                    Ok(p) => Some(p),
                    Err(err) => {
                        if cancel_tok.is_cancelled() {
                            let _ = fs::remove_dir_all(&work_dir);
                            return Err(err);
                        }
                        None
                    }
                }
            }
        } else {
            None
        };

        if cuda_cli.is_none() && bundled_cli.is_none() {
            let _ = fs::remove_dir_all(&work_dir);
            return Err("Engine whisper-cli.exe tidak ditemukan di folder whisper-runtime.".to_string());
        }

        if cuda_cli.is_some() || use_vulkan {
            let _ = app.emit(
                "subtitle-progress",
                SubtitleProgressEvent {
                    pct: 44,
                    message: "Menyiapkan VRAM GPU untuk Whisper...".to_string(),
                    speed_mbps: None,
                    downloaded_bytes: None,
                    total_bytes: None,
                    done: false,
                    error: None,
                },
            );
            unload_all_loaded_models().await;
        }

        let mut dev_used = if requested_device == "cpu" { "CPU (Manual)" } else { "CPU" };
        let mut gpu_attempted = false;
        let mut completed = false;
        let mut last_err: Option<String> = None;
        let mut whisper_started: Option<Instant> = None;
        let mut streamed_word_total: u64 = 0;
        let mut resident_json_result: Option<String> = None;

        if let Some(ref cli) = cuda_cli {
            gpu_attempted = true;
            whisper_started = Some(Instant::now());
            if let Some(res) = run_whisper_resident_inference(
                &app,
                &state,
                cli,
                &model_path,
                &model_id,
                &wav_path,
                &request.language,
                &whisper_prompt,
                Some("GPU CUDA"),
                dur,
                &cancel_tok,
            )
            .await
            {
                match res {
                    Ok((j, wc)) => {
                        dev_used = "GPU CUDA (Resident)";
                        streamed_word_total = wc;
                        resident_json_result = Some(j);
                        completed = true;
                    }
                    Err(err) => {
                        if cancel_tok.is_cancelled() {
                            let _ = fs::remove_dir_all(&work_dir);
                            return Err(err);
                        }
                        last_err = Some(err);
                    }
                }
            }
            if !completed {
                match run_whisper_cli(
                    &app,
                    cli,
                    &model_path,
                    &model_id,
                    &wav_path,
                    &out_prefix,
                    &request.language,
                    &whisper_prompt,
                    Some("GPU CUDA"),
                    dur,
                    &cancel_tok,
                )
                .await
                {
                    Ok(wc) => {
                        dev_used = "GPU CUDA";
                        streamed_word_total = wc;
                        completed = true;
                    }
                    Err(err) => {
                        last_err = Some(err);
                    }
                }
            }
            if cancel_tok.is_cancelled() {
                let _ = fs::remove_dir_all(&work_dir);
                return Err("Proses Auto Caption dibatalkan.".to_string());
            }
        }

        if !completed && use_vulkan {
            if let Some(ref cli) = bundled_cli {
                if gpu_attempted {
                    let _ = fs::remove_file(work_dir.join("words_out.json"));
                    let _ = app.emit(
                        "subtitle-progress",
                        SubtitleProgressEvent {
                            pct: 45,
                            message: "GPU CUDA sibuk/gagal, mencoba GPU Vulkan...".to_string(),
                            speed_mbps: None,
                            downloaded_bytes: None,
                            total_bytes: None,
                            done: false,
                            error: None,
                        },
                    );
                }
                gpu_attempted = true;
                whisper_started = Some(Instant::now());
                if let Some(res) = run_whisper_resident_inference(
                    &app,
                    &state,
                    cli,
                    &model_path,
                    &model_id,
                    &wav_path,
                    &request.language,
                    &whisper_prompt,
                    Some("GPU Vulkan"),
                    dur,
                    &cancel_tok,
                )
                .await
                {
                    match res {
                        Ok((j, wc)) => {
                            dev_used = "GPU Vulkan (Resident)";
                            streamed_word_total = wc;
                            resident_json_result = Some(j);
                            completed = true;
                        }
                        Err(err) => {
                            if cancel_tok.is_cancelled() {
                                let _ = fs::remove_dir_all(&work_dir);
                                return Err(err);
                            }
                            last_err = Some(err);
                        }
                    }
                }
                if !completed {
                    match run_whisper_cli(
                        &app,
                        cli,
                        &model_path,
                        &model_id,
                        &wav_path,
                        &out_prefix,
                        &request.language,
                        &whisper_prompt,
                        Some("GPU Vulkan"),
                        dur,
                        &cancel_tok,
                    )
                    .await
                    {
                        Ok(wc) => {
                            dev_used = "GPU Vulkan";
                            streamed_word_total = wc;
                            completed = true;
                        }
                        Err(err) => {
                            last_err = Some(err);
                        }
                    }
                }
                if cancel_tok.is_cancelled() {
                    let _ = fs::remove_dir_all(&work_dir);
                    return Err("Proses Auto Caption dibatalkan.".to_string());
                }
            }
        }

        if !completed {
            let Some(cpu_cli) = bundled_cli.as_ref().or(cuda_cli.as_ref()) else {
                let _ = fs::remove_dir_all(&work_dir);
                return Err(last_err.unwrap_or_else(|| {
                    "Engine whisper-cli.exe tidak ditemukan di folder whisper-runtime.".to_string()
                }));
            };
            if gpu_attempted {
                let _ = fs::remove_file(work_dir.join("words_out.json"));
                dev_used = "CPU Fallback";
                let _ = app.emit(
                    "subtitle-progress",
                    SubtitleProgressEvent {
                        pct: 45,
                        message: "GPU sibuk, beralih otomatis ke CPU Whisper...".to_string(),
                        speed_mbps: None,
                        downloaded_bytes: None,
                        total_bytes: None,
                        done: false,
                        error: None,
                    },
                );
            }
            whisper_started = Some(Instant::now());
            match run_whisper_cli(
                &app,
                cpu_cli,
                &model_path,
                &model_id,
                &wav_path,
                &out_prefix,
                &request.language,
                &whisper_prompt,
                None,
                dur,
                &cancel_tok,
            )
            .await
            {
                Ok(wc) => {
                    streamed_word_total = wc;
                }
                Err(err) => {
                    let _ = fs::remove_dir_all(&work_dir);
                    return Err(err);
                }
            }
        }

        let fresh_json = if let Some(rj) = resident_json_result {
            rj
        } else {
            let json_path = work_dir.join("words_out.json");
            tokio::fs::read_to_string(&json_path)
                .await
                .map_err(|_| "Hasil transkripsi Whisper tidak ditemukan.".to_string())?
        };
        let whisper_wall_ms = whisper_started
            .map(|s| s.elapsed().as_millis() as u64)
            .unwrap_or(0)
            .max(1);
        let whisper_wall_secs = (whisper_wall_ms as f64 / 1000.0).max(0.1);
        let rt_factor = ((dur / whisper_wall_secs) * 10.0).round() / 10.0;
        let final_tok_s = if streamed_word_total > 0 {
            Some(((streamed_word_total as f64 / whisper_wall_secs) * 10.0).round() / 10.0)
        } else {
            None
        };
        emit_ai_speed_telemetry(
            &app,
            "subtitle",
            "Whisper STT",
            &model_id,
            dev_used,
            final_tok_s,
            whisper_wall_ms,
            if streamed_word_total > 0 {
                Some(streamed_word_total)
            } else {
                None
            },
            Some(rt_factor),
        );
        if wav_hash != 0 {
            let _ = fs::create_dir_all(&whisper_cache_dir);
            let _ = fs::write(&cache_file, &fresh_json);
        }
        (fresh_json, dev_used)
    };
    let rms_10ms = read_wav_rms_10ms(&wav_path);
    let _ = fs::remove_dir_all(&work_dir);

    let parsed_doc: WhisperCliOutput = serde_json::from_str(&raw_json)
        .map_err(|e| format!("Gagal membaca JSON transkripsi: {e}"))?;

    let word_items = extract_aligned_words_from_whisper(&parsed_doc);
    let mut all_words: Vec<SubtitleWord> = word_items.iter().map(|it| it.word.clone()).collect();
    if !all_words.is_empty() && !rms_10ms.is_empty() {
        align_words_to_speech_envelope(&mut all_words, &rms_10ms);
    } else {
        normalize_monotonic_words(&mut all_words);
    }

    if all_words.is_empty() {
        return Err("Tidak ada ucapan suara yang terdeteksi di dalam audio.".to_string());
    }

    let speech_thresh = if rms_10ms.len() >= 10 {
        estimate_speech_threshold(&rms_10ms)
    } else {
        0.014
    };
    let mut cues: Vec<SubtitleCue> = Vec::new();
    let mut curr_chunk: Vec<SubtitleWord> = Vec::new();
    for idx in 0..all_words.len() {
        let item = all_words[idx].clone();
        let meta = &word_items[idx];
        let is_last = idx + 1 == all_words.len();
        let ends_punct = meta.break_after_sentence
            || item.word.ends_with('!')
            || item.word.ends_with('?')
            || item.word.ends_with('.');
        let gap_to_next = if !is_last {
            all_words[idx + 1].start - item.end
        } else {
            0.0
        };
        let acoustic_pause = if !is_last && !rms_10ms.is_empty() {
            has_acoustic_silence_gap(
                &rms_10ms,
                speech_thresh,
                item.end - 0.04,
                all_words[idx + 1].start + 0.04,
            )
        } else {
            false
        };
        let has_pause = gap_to_next >= 0.36 || (gap_to_next >= 0.22 && acoustic_pause);
        curr_chunk.push(item);
        let char_len: usize = curr_chunk.iter().map(|w| w.word.chars().count() + 1).sum();
        let ends_comma_break = meta.break_after_comma && (curr_chunk.len() >= 2 || gap_to_next >= 0.14);
        if curr_chunk.len() >= 3
            || (char_len >= 20 && curr_chunk.len() >= 2)
            || ends_punct
            || ends_comma_break
            || has_pause
            || is_last
        {
            let t_start = curr_chunk.first().map(|w| w.start).unwrap_or(0.0);
            let t_end = curr_chunk.last().map(|w| w.end).unwrap_or(t_start + 0.30);
            let text = curr_chunk
                .iter()
                .map(|w| w.word.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            cues.push(SubtitleCue {
                id: Uuid::new_v4().to_string(),
                text,
                timeline_start: t_start,
                timeline_end: t_end.max(t_start + 0.18),
                words: std::mem::take(&mut curr_chunk),
            });
        }
    }
    for ci in 0..cues.len() {
        let next_start = cues
            .get(ci + 1)
            .map(|c| c.timeline_start)
            .unwrap_or_else(|| dur.max(cues[ci].timeline_end + 0.45));
        let cur_start = cues[ci].timeline_start;
        let cur_end = cues[ci].timeline_end;
        let word_cnt = cues[ci].words.len().max(1);
        let min_readable = ((word_cnt as f64) * 0.28).clamp(0.42, 1.15);
        let mut target_end = cur_end;

        if cur_end - cur_start < min_readable && next_start > cur_end {
            target_end = (cur_start + min_readable).min(next_start);
        }
        let rem_gap = (next_start - target_end).max(0.0);
        if rem_gap > 0.0 && rem_gap <= 0.45 {
            target_end = next_start;
        } else if rem_gap > 0.45 && rem_gap <= 0.75 {
            let real_silence = !rms_10ms.is_empty()
                && has_acoustic_silence_gap(&rms_10ms, speech_thresh, cur_end, next_start);
            if !real_silence {
                target_end = (next_start - 0.03).max(target_end);
            }
        }
        target_end = round_ms(target_end.min(next_start).max(cur_start + 0.12));
        if target_end > cur_end + 0.02 {
            let old_span = (cur_end - cur_start).max(0.06);
            let new_span = (target_end - cur_start).max(0.12);
            if new_span > old_span * 1.25 || word_cnt == 1 {
                let word_refs: Vec<&str> =
                    cues[ci].words.iter().map(|w| w.word.as_str()).collect();
                let rescaled = split_words_weighted(&word_refs, cur_start, target_end);
                cues[ci].words = rescaled;
            } else if let Some(last_w) = cues[ci].words.last_mut() {
                last_w.end = target_end;
            }
            cues[ci].timeline_end = target_end;
        }
        if ci + 1 < cues.len() && cues[ci].timeline_end > cues[ci + 1].timeline_start {
            cues[ci].timeline_end = cues[ci + 1].timeline_start.max(cur_start + 0.08);
        }
    }

    let clean_terms: Vec<String> = request
        .suggested_words
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let base_rules = request.director_rules.as_deref().unwrap_or("").trim();
    let should_ai_proofread = !clean_terms.is_empty() || !base_rules.is_empty();

    if should_ai_proofread {
        if let Some(dir_model) = request.director_model.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if !cues.is_empty() && !cancel_tok.is_cancelled() {
                let _ = app.emit(
                    "subtitle-progress",
                    SubtitleProgressEvent {
                        pct: 92,
                        message: "Menyempurnakan ejaan caption dengan AI...".to_string(),
                        speed_mbps: None,
                        downloaded_bytes: None,
                        total_bytes: None,
                        done: false,
                        error: None,
                    },
                );
                let pairs: Vec<(usize, String)> = cues
                    .iter()
                    .enumerate()
                    .map(|(i, c)| (i, c.text.clone()))
                    .collect();
                let proofread_rules = if clean_terms.is_empty() {
                    base_rules.to_string()
                } else if base_rules.is_empty() {
                    format!("Mandatory exact spelling terms: {}", clean_terms.join(", "))
                } else {
                    format!("{base_rules}. Mandatory exact spelling terms: {}", clean_terms.join(", "))
                };
                let fixed_map = proofread_subtitle_cues_with_ai(
                    &pairs,
                    dir_model,
                    &proofread_rules,
                    request.ai_config.as_ref(),
                    Some(&cancel_tok),
                    Some(&app),
                )
                .await;
                for (idx, fixed_text) in fixed_map {
                    if let Some(cue) = cues.get_mut(idx) {
                        let old_len = cue.text.split_whitespace().count();
                        let tokens: Vec<String> = fixed_text
                            .split_whitespace()
                            .map(|w| w.to_string())
                            .collect();
                        if !tokens.is_empty()
                            && tokens.len() <= old_len + 2
                            && tokens.len() + 2 >= old_len
                        {
                            if tokens.len() == cue.words.len() {
                                for (w, new_tok) in cue.words.iter_mut().zip(tokens.iter()) {
                                    w.word = new_tok.clone();
                                }
                            } else {
                                cue.words = redistribute_proofread_words(
                                    &cue.words,
                                    &tokens,
                                    cue.timeline_start,
                                    cue.timeline_end,
                                );
                            }
                            cue.text = tokens.join(" ");
                        }
                    }
                }
            }
        }
    }

    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 100,
            message: format!("Selesai! {} baris subtitle siap.", cues.len()),
            speed_mbps: None,
            downloaded_bytes: None,
            total_bytes: None,
            done: true,
            error: None,
        },
    );

    Ok(GenerateSubtitlesResponse {
        cues,
        model_used: model_id,
        device_used: device_used.to_string(),
    })
}

fn format_ass_time(seconds: f64) -> String {
    let safe = seconds.max(0.0);
    let hrs = (safe / 3600.0).floor() as u64;
    let mins = ((safe % 3600.0) / 60.0).floor() as u64;
    let secs = (safe % 60.0).floor() as u64;
    let cs = ((safe - safe.floor()) * 100.0).round().min(99.0) as u64;
    format!("{hrs}:{mins:02}:{secs:02}.{cs:02}")
}

fn color_to_ass_bgr(color: &str) -> String {
    match color.trim().to_lowercase().as_str() {
        "yellow" => "&H00E5FF&".to_string(),
        "white" => "&HFFFFFF&".to_string(),
        "cyan" => "&HFFFF00&".to_string(),
        "green" => "&H00FF00&".to_string(),
        hex if hex.starts_with('#') && hex.len() == 7 => {
            let r = &hex[1..3];
            let g = &hex[3..5];
            let b = &hex[5..7];
            format!("&H{b}{g}{r}&").to_uppercase()
        }
        _ => "&H00E5FF&".to_string(),
    }
}

pub fn build_ass_subtitle_document(
    cues: &[SubtitleCue],
    style: &SubtitleStyleSettings,
    vid_w: u32,
    vid_h: u32,
) -> String {
    let base_scale = (vid_h as f64) / 1920.0;
    let css_export_px = style.font_size.clamp(8.0, 48.0) * 4.5 * base_scale;
    let ass_font_size = (css_export_px * 1.15).round().max(18.0) as u32;
    let ass_outline = (style.outline.clamp(0.0, 12.0) * 5.0 * base_scale).round().max(0.0) as u32;
    let pos_x = (vid_w as f64 / 2.0).round() as u32;
    let pos_y = (((style.y_pct.clamp(10.0, 92.0)) / 100.0) * (vid_h as f64)).round() as u32;
    let margin_lr = ((vid_w as f64) * 0.04).round() as u32;
    let bold_val = if style.bold { -1 } else { 0 };
    let hi_color = color_to_ass_bgr(&style.color);
    let base_color = "&H00FFFFFF&";

    let (border_style, effective_outline, outline_colour, shadow_val, back_colour) =
        match style.bg_style.as_str() {
            "box" => (
                3,
                (14.0 * base_scale).round().max(6.0) as u32,
                "&H45000000&",
                0u32,
                "&H45000000&",
            ),
            "shadow" => (
                1,
                ass_outline.max((6.0 * base_scale).round() as u32),
                "&H00000000&",
                (3.0 * base_scale).round().clamp(2.0, 5.0) as u32,
                "&H88000000&",
            ),
            _ => (
                1,
                ass_outline,
                "&H00000000&",
                0u32,
                "&H00000000&",
            ),
        };

    let mut ass = String::with_capacity(16384);
    ass.push_str("[Script Info]\n");
    ass.push_str("ScriptType: v4.00+\n");
    ass.push_str(&format!("PlayResX: {vid_w}\n"));
    ass.push_str(&format!("PlayResY: {vid_h}\n"));
    ass.push_str("ScaledBorderAndShadow: yes\n\n");
    ass.push_str("[V4+ Styles]\n");
    ass.push_str("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n");
    ass.push_str(&format!(
        "Style: Default,{},{ass_font_size},{base_color},{hi_color},{outline_colour},{back_colour},{bold_val},0,0,0,100,100,0,0,{border_style},{effective_outline},{shadow_val},5,{margin_lr},{margin_lr},0,1\n\n",
        style.font_family
    ));
    ass.push_str("[Events]\n");
    ass.push_str("Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n");

    let pos_tag = format!("\\an5\\pos({pos_x},{pos_y})");
    let mut last_emitted_end_cs: u64 = 0;

    for (cue_idx, cue) in cues.iter().enumerate() {
        let cue_txt = cue.text.trim();
        if cue_txt.is_empty() || cue.timeline_end <= cue.timeline_start + 0.05 {
            continue;
        }
        let next_cue_start = cues
            .get(cue_idx + 1)
            .map(|c| c.timeline_start)
            .unwrap_or(f64::INFINITY);
        let safe_cue_start = cue.timeline_start.max(last_emitted_end_cs as f64 / 100.0);
        let safe_cue_end = cue.timeline_end.min(next_cue_start);
        if safe_cue_end <= safe_cue_start + 0.04 {
            continue;
        }

        let mut words: Vec<SubtitleWord> = if !cue.words.is_empty() {
            let split: Vec<&str> = cue_txt.split_whitespace().collect();
            if split.len() == cue.words.len() {
                cue.words
                    .iter()
                    .enumerate()
                    .map(|(i, w)| SubtitleWord {
                        word: split[i].to_string(),
                        start: w.start.clamp(safe_cue_start, safe_cue_end),
                        end: w.end.clamp(safe_cue_start, safe_cue_end),
                    })
                    .collect()
            } else {
                let owned: Vec<String> = split.iter().map(|s| (*s).to_string()).collect();
                redistribute_proofread_words(&cue.words, &owned, safe_cue_start, safe_cue_end)
            }
        } else {
            let split: Vec<&str> = cue_txt.split_whitespace().collect();
            split_words_weighted(&split, safe_cue_start, safe_cue_end)
        };
        normalize_monotonic_words(&mut words);

        if style.anim_mode == "single" {
            let cue_end_cs = (safe_cue_end * 100.0).round() as u64;
            let mut cursor_cs = (safe_cue_start * 100.0).round().max(last_emitted_end_cs as f64) as u64;
            let n = words.len();
            for (i, w) in words.iter().enumerate() {
                let w_start_cs = ((w.start * 100.0).round() as u64).max(cursor_cs);
                let mut w_end_cs = ((w.end * 100.0).round() as u64).max(w_start_cs + 4);
                let next_s_cs = if i + 1 < n {
                    (words[i + 1].start * 100.0).round() as u64
                } else {
                    cue_end_cs
                };
                if next_s_cs > w_end_cs && next_s_cs - w_end_cs <= 14 {
                    w_end_cs = next_s_cs;
                }
                w_end_cs = w_end_cs.min(cue_end_cs);
                if w_end_cs <= w_start_cs {
                    continue;
                }
                ass.push_str(&format!(
                    "Dialogue: 0,{},{},Default,,0,0,0,,{{{pos_tag}\\c{hi_color}}}{}\n",
                    format_ass_time(w_start_cs as f64 / 100.0),
                    format_ass_time(w_end_cs as f64 / 100.0),
                    w.word
                ));
                cursor_cs = w_end_cs;
                last_emitted_end_cs = w_end_cs;
            }
        } else if style.anim_mode == "sentence" {
            let s_cs = (safe_cue_start * 100.0).round().max(last_emitted_end_cs as f64) as u64;
            let e_cs = (safe_cue_end * 100.0).round() as u64;
            if e_cs > s_cs {
                ass.push_str(&format!(
                    "Dialogue: 0,{},{},Default,,0,0,0,,{{{pos_tag}}}{cue_txt}\n",
                    format_ass_time(s_cs as f64 / 100.0),
                    format_ass_time(e_cs as f64 / 100.0)
                ));
                last_emitted_end_cs = e_cs;
            }
        } else {
            let n = words.len();
            if n == 0 {
                continue;
            }
            let cue_end_cs = (safe_cue_end * 100.0).round() as u64;
            let mut cursor_cs = (safe_cue_start * 100.0).round().max(last_emitted_end_cs as f64) as u64;
            let plain_line = words
                .iter()
                .map(|cw| cw.word.as_str())
                .collect::<Vec<_>>()
                .join(" ");

            let mut spans: Vec<(u64, u64)> = Vec::with_capacity(n);
            for (i, w) in words.iter().enumerate() {
                let min_rem = ((n - 1 - i) as u64) * 4;
                let max_end_allowed = cue_end_cs.saturating_sub(min_rem);
                let s_cs = ((w.start * 100.0).round() as u64)
                    .max(cursor_cs)
                    .min(max_end_allowed.saturating_sub(4));
                let mut e_cs = ((w.end * 100.0).round() as u64)
                    .max(s_cs + 4)
                    .min(max_end_allowed);
                if i + 1 < n {
                    let next_s_cs = ((words[i + 1].start * 100.0).round() as u64).max(e_cs);
                    if next_s_cs - e_cs <= 14 {
                        e_cs = next_s_cs.min(max_end_allowed);
                    }
                } else if cue_end_cs > e_cs && cue_end_cs - e_cs <= 14 {
                    e_cs = cue_end_cs;
                }
                if e_cs <= s_cs {
                    e_cs = (s_cs + 4).min(max_end_allowed);
                }
                spans.push((s_cs, e_cs));
                cursor_cs = e_cs;
            }

            let cue_start_cs = (safe_cue_start * 100.0).round().max(last_emitted_end_cs as f64) as u64;
            let mut emit_cursor = cue_start_cs;
            for (i, &(w_s, w_e)) in spans.iter().enumerate() {
                if w_s > emit_cursor + 6 {
                    ass.push_str(&format!(
                        "Dialogue: 0,{},{},Default,,0,0,0,,{{{pos_tag}}}{plain_line}\n",
                        format_ass_time(emit_cursor as f64 / 100.0),
                        format_ass_time(w_s as f64 / 100.0)
                    ));
                    emit_cursor = w_s;
                }
                let hi_start = emit_cursor.min(w_s);
                if w_e > hi_start {
                    let s_ts = format_ass_time(hi_start as f64 / 100.0);
                    let e_ts = format_ass_time(w_e as f64 / 100.0);
                    let mut parts = Vec::with_capacity(n);
                    for (j, cw) in words.iter().enumerate() {
                        if j == i {
                            parts.push(format!("{{\\c{hi_color}}}{}{{\\c{base_color}}}", cw.word));
                        } else {
                            parts.push(cw.word.clone());
                        }
                    }
                    ass.push_str(&format!(
                        "Dialogue: 0,{s_ts},{e_ts},Default,,0,0,0,,{{{pos_tag}}}{}\n",
                        parts.join(" ")
                    ));
                    emit_cursor = w_e;
                    last_emitted_end_cs = w_e;
                }
            }
            if cue_end_cs > emit_cursor + 6 {
                ass.push_str(&format!(
                    "Dialogue: 0,{},{},Default,,0,0,0,,{{{pos_tag}}}{plain_line}\n",
                    format_ass_time(emit_cursor as f64 / 100.0),
                    format_ass_time(cue_end_cs as f64 / 100.0)
                ));
                last_emitted_end_cs = cue_end_cs;
            }
        }
    }

    ass
}

#[tauri::command]
pub async fn benchmark_whisper_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
    compute_device: Option<String>,
) -> Result<ModelBenchmarkResult, String> {
    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let storage_root = get_storage_root(&app, &state)?;
    let normalized = if model_id.trim().is_empty() {
        "small"
    } else {
        model_id.trim()
    };
    let model_path = find_installed_whisper_model(&storage_root, normalized)
        .ok_or_else(|| format!("Model Whisper {normalized} belum terinstal. Unduh terlebih dahulu."))?;

    let bundled_cli = resolve_whisper_cli_path(&storage_root);
    let requested_device = compute_device
        .as_deref()
        .unwrap_or("auto")
        .trim()
        .to_lowercase();
    let allow_cuda = requested_device != "cpu" && requested_device != "vulkan";
    let allow_vulkan = requested_device != "cpu";
    let cuda_major = if allow_cuda {
        detect_nvidia_cuda_major()
    } else {
        None
    };

    let cancel_tok = create_cancel_token(&state, &state.cancel_subtitles);
    let cuda_cli = if let Some(ver) = cuda_major {
        if let Some(existing) = resolve_whisper_cuda_cli_path(&storage_root) {
            Some(existing)
        } else {
            ensure_whisper_cuda_runtime(&app, &storage_root, ver, &cancel_tok)
                .await
                .ok()
        }
    } else {
        None
    };

    let use_vulkan = allow_vulkan
        && bundled_cli
            .as_ref()
            .and_then(|cli| cli.parent())
            .map(|d| d.join("ggml-vulkan.dll").is_file())
            .unwrap_or(false);

    let (chosen_cli, gpu_label, device_used) = if let Some(ref cli) = cuda_cli {
        (cli.clone(), Some("GPU CUDA"), "GPU CUDA")
    } else if use_vulkan {
        if let Some(ref cli) = bundled_cli {
            (cli.clone(), Some("GPU Vulkan"), "GPU Vulkan")
        } else {
            return Err("Engine whisper-cli.exe tidak ditemukan.".to_string());
        }
    } else if let Some(ref cli) = bundled_cli {
        (
            cli.clone(),
            None,
            if requested_device == "cpu" {
                "CPU (Manual)"
            } else {
                "CPU"
            },
        )
    } else {
        return Err("Engine whisper-cli.exe tidak ditemukan.".to_string());
    };

    if gpu_label.is_some() {
        unload_all_loaded_models().await;
    }

    let bench_dir = storage_root
        .join("cache")
        .join(format!("bench_whisper_{}", Uuid::new_v4()));
    fs::create_dir_all(&bench_dir)
        .map_err(|e| format!("Gagal membuat folder benchmark Whisper: {e}"))?;
    let wav_path = bench_dir.join("bench_3s.wav");
    let out_prefix = bench_dir.join("bench_out");

    let mut ff_cmd = create_std_command(&ffmpeg_bin);
    ff_cmd
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=0.4,apad=whole_dur=3.0",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "16000",
            "-ac",
            "1",
        ])
        .arg(&wav_path);
    let ff_out = cancel_tok.run_std_cmd(ff_cmd).map_err(|e| {
        let _ = fs::remove_dir_all(&bench_dir);
        e
    })?;
    if !ff_out.status.success() || !wav_path.is_file() {
        let _ = fs::remove_dir_all(&bench_dir);
        return Err("Gagal membuat audio sampel benchmark Whisper.".to_string());
    }

    let started = Instant::now();
    let run_res = run_whisper_cli(
        &app,
        &chosen_cli,
        &model_path,
        normalized,
        &wav_path,
        &out_prefix,
        "id",
        "",
        gpu_label,
        3.0,
        &cancel_tok,
    )
    .await;
    let _ = fs::remove_dir_all(&bench_dir);
    run_res?;

    let wall_ms = (started.elapsed().as_millis() as u64).max(1);
    let wall_secs = (wall_ms as f64 / 1000.0).max(0.05);
    let rt_factor = ((3.0 / wall_secs) * 10.0).round() / 10.0;
    let (speed_tier, quality_hint) = classify_ai_speed(
        "Whisper STT",
        None,
        wall_ms,
        Some(rt_factor),
        None,
    );

    Ok(ModelBenchmarkResult {
        model: normalized.to_string(),
        provider: device_used.to_string(),
        tokens_per_sec: None,
        latency_ms: wall_ms,
        eval_tokens: None,
        realtime_factor: Some(rt_factor),
        speed_tier,
        quality_hint,
    })
}
