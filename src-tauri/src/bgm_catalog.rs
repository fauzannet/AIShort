use crate::audio_dsp::extract_audio_waveform_and_beats;
use crate::env_manager::{get_ffmpeg_and_ffprobe, get_storage_root, AppState};
use crate::video_engine::{probe_media, MasterAudioAsset};
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedDefaultBgmEntry {
    size: u64,
    duration: f64,
    waveform_peaks: Vec<f32>,
    beat_times: Vec<f64>,
}

fn is_supported_bgm_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    matches!(ext.as_str(), "m4a" | "mp3" | "wav" | "ogg" | "aac" | "flac")
}

fn dir_has_audio_files(dir: &Path) -> bool {
    let Ok(rd) = fs::read_dir(dir) else {
        return false;
    };
    rd.flatten().any(|entry| is_supported_bgm_file(&entry.path()))
}

fn resolve_default_bgm_dir(app: &AppHandle, storage_root: &Path) -> Option<PathBuf> {
    let custom_dir = storage_root.join("default-bgm");
    if dir_has_audio_files(&custom_dir) {
        return Some(custom_dir);
    }

    if let Ok(res_dir) = app.path().resource_dir() {
        let cand = res_dir.join("default-bgm");
        if dir_has_audio_files(&cand) {
            return Some(cand);
        }
    }

    if let Ok(curr_exe) = std::env::current_exe() {
        for anc in curr_exe.ancestors().take(5) {
            for cand in [
                anc.join("default-bgm"),
                anc.join("resources").join("default-bgm"),
            ] {
                if dir_has_audio_files(&cand) {
                    return Some(cand);
                }
            }
        }
    }

    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultBgmCatalogItem {
    pub id: String,
    pub name: String,
    pub label: String,
    pub duration_sec: f64,
    pub size_label: String,
    pub downloaded: bool,
    pub local_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DefaultBgmProgressEvent {
    pct: u32,
    message: String,
    current_id: Option<String>,
    done: bool,
}

struct DefaultBgmSpec {
    id: &'static str,
    label: &'static str,
    file_name: &'static str,
    duration_sec: f64,
    size_label: &'static str,
}

const DEFAULT_BGM_CATALOG: &[DefaultBgmSpec] = &[
    DefaultBgmSpec {
        id: "medieval",
        label: "Medieval",
        file_name: "Medieval.m4a",
        duration_sec: 215.1,
        size_label: "~3.3 MB",
    },
    DefaultBgmSpec {
        id: "acoustic-story",
        label: "Acoustic Story",
        file_name: "Acoustic Story.m4a",
        duration_sec: 192.5,
        size_label: "~3.0 MB",
    },
    DefaultBgmSpec {
        id: "arabian-oud",
        label: "Arabian Oud",
        file_name: "Arabian Oud.m4a",
        duration_sec: 164.0,
        size_label: "~2.5 MB",
    },
    DefaultBgmSpec {
        id: "chill-ambient",
        label: "Chill Ambient",
        file_name: "Chill Ambient.m4a",
        duration_sec: 164.6,
        size_label: "~2.5 MB",
    },
    DefaultBgmSpec {
        id: "european-folk",
        label: "European Folk",
        file_name: "European Folk.m4a",
        duration_sec: 204.1,
        size_label: "~3.2 MB",
    },
    DefaultBgmSpec {
        id: "oriental-guzheng",
        label: "Oriental Guzheng",
        file_name: "Oriental Guzheng.m4a",
        duration_sec: 268.1,
        size_label: "~4.1 MB",
    },
];

fn build_default_bgm_catalog_list(storage_root: &Path) -> Vec<DefaultBgmCatalogItem> {
    let target_dir = storage_root.join("default-bgm");
    DEFAULT_BGM_CATALOG
        .iter()
        .map(|spec| {
            let p = target_dir.join(spec.file_name);
            let exists = p.is_file() && fs::metadata(&p).map(|m| m.len() > 10_000).unwrap_or(false);
            DefaultBgmCatalogItem {
                id: spec.id.to_string(),
                name: spec.file_name.to_string(),
                label: spec.label.to_string(),
                duration_sec: spec.duration_sec,
                size_label: spec.size_label.to_string(),
                downloaded: exists,
                local_path: if exists {
                    Some(p.to_string_lossy().to_string())
                } else {
                    None
                },
            }
        })
        .collect()
}

async fn load_bgm_dir_assets(
    bgm_dir: &Path,
    storage_root: &Path,
    ffmpeg_bin: &Path,
    ffprobe_bin: &Path,
) -> Vec<MasterAudioAsset> {
    let Ok(rd) = fs::read_dir(bgm_dir) else {
        return Vec::new();
    };
    let mut files: Vec<(String, PathBuf, u64)> = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path();
        if !is_supported_bgm_file(&p) {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()).map(|s| s.to_string()) else {
            continue;
        };
        let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        files.push((name, p, size));
    }
    if files.is_empty() {
        return Vec::new();
    }

    files.sort_by(|a, b| {
        let a_med = a.0.to_ascii_lowercase().starts_with("medieval");
        let b_med = b.0.to_ascii_lowercase().starts_with("medieval");
        b_med
            .cmp(&a_med)
            .then_with(|| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()))
    });

    let cache_dir = storage_root.join("cache");
    let cache_file = cache_dir.join("default_bgm_cache.json");
    let mut cache_map: HashMap<String, CachedDefaultBgmEntry> = fs::read_to_string(&cache_file)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();

    let mut ready_by_name: HashMap<String, MasterAudioAsset> = HashMap::new();
    let mut to_probe: Vec<(String, PathBuf, u64)> = Vec::new();

    for (name, p, size) in &files {
        if let Some(cached) = cache_map.get(name) {
            if cached.size == *size && cached.duration > 0.1 {
                ready_by_name.insert(
                    name.clone(),
                    MasterAudioAsset {
                        name: name.clone(),
                        path: p.to_string_lossy().to_string(),
                        duration: cached.duration,
                        waveform_peaks: cached.waveform_peaks.clone(),
                        beat_times: cached.beat_times.clone(),
                    },
                );
                continue;
            }
        }
        to_probe.push((name.clone(), p.clone(), *size));
    }

    if !to_probe.is_empty() {
        let tasks = to_probe.into_iter().map(|(name, p, size)| {
            let ff = ffmpeg_bin.to_path_buf();
            let fp = ffprobe_bin.to_path_buf();
            async move {
                tokio::task::spawn_blocking(move || {
                    let info = probe_media(&fp, &p).ok()?;
                    let (waveform_peaks, beat_times) =
                        extract_audio_waveform_and_beats(&ff, &p, 720);
                    let dur = (info.duration * 1000.0).round() / 1000.0;
                    Some((name, p, size, dur, waveform_peaks, beat_times))
                })
                .await
                .ok()
                .flatten()
            }
        });

        let results = join_all(tasks).await;
        let mut cache_updated = false;
        for item in results.into_iter().flatten() {
            let (name, p, size, dur, peaks, beats) = item;
            cache_map.insert(
                name.clone(),
                CachedDefaultBgmEntry {
                    size,
                    duration: dur,
                    waveform_peaks: peaks.clone(),
                    beat_times: beats.clone(),
                },
            );
            ready_by_name.insert(
                name.clone(),
                MasterAudioAsset {
                    name,
                    path: p.to_string_lossy().to_string(),
                    duration: dur,
                    waveform_peaks: peaks,
                    beat_times: beats,
                },
            );
            cache_updated = true;
        }
        if cache_updated {
            let _ = fs::create_dir_all(&cache_dir);
            if let Ok(json_str) = serde_json::to_string(&cache_map) {
                let _ = fs::write(&cache_file, json_str);
            }
        }
    }

    files
        .into_iter()
        .filter_map(|(name, _, _)| ready_by_name.remove(&name))
        .collect()
}

#[tauri::command]
pub async fn list_default_bgm_assets(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<MasterAudioAsset>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let Some(bgm_dir) = resolve_default_bgm_dir(&app, &storage_root) else {
        return Ok(Vec::new());
    };
    let Ok((ffmpeg_bin, ffprobe_bin)) = get_ffmpeg_and_ffprobe(&app, &state) else {
        return Ok(Vec::new());
    };
    Ok(load_bgm_dir_assets(&bgm_dir, &storage_root, &ffmpeg_bin, &ffprobe_bin).await)
}

#[tauri::command]
pub async fn list_default_bgm_catalog(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<DefaultBgmCatalogItem>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    Ok(build_default_bgm_catalog_list(&storage_root))
}

#[tauri::command]
pub async fn download_default_bgm_tracks(
    app: AppHandle,
    state: State<'_, AppState>,
    ids: Option<Vec<String>>,
) -> Result<Vec<MasterAudioAsset>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let target_dir = storage_root.join("default-bgm");
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Gagal membuat folder default-bgm: {e}"))?;
    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;

    let wanted_ids: Option<HashSet<String>> = ids.and_then(|v| {
        let s: HashSet<String> = v
            .into_iter()
            .map(|x| x.trim().to_lowercase())
            .filter(|x| !x.is_empty())
            .collect();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    });

    let targets: Vec<&DefaultBgmSpec> = DEFAULT_BGM_CATALOG
        .iter()
        .filter(|spec| match &wanted_ids {
            Some(set) => set.contains(spec.id),
            None => !target_dir.join(spec.file_name).is_file(),
        })
        .collect();

    if targets.is_empty() {
        return Ok(load_bgm_dir_assets(&target_dir, &storage_root, &ffmpeg_bin, &ffprobe_bin).await);
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .tcp_nodelay(true)
        .user_agent("AIShort-BgmFetcher/1.4")
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client BGM: {e}"))?;

    let total = targets.len();
    for (idx, spec) in targets.iter().enumerate() {
        let dest = target_dir.join(spec.file_name);
        if dest.is_file() && fs::metadata(&dest).map(|m| m.len() > 10_000).unwrap_or(false) {
            continue;
        }
        let pct = ((idx * 100) / total.max(1)) as u32;
        let _ = app.emit(
            "default-bgm-progress",
            DefaultBgmProgressEvent {
                pct,
                message: format!("Mengunduh {} ({}/{})...", spec.label, idx + 1, total),
                current_id: Some(spec.id.to_string()),
                done: false,
            },
        );

        let encoded_name = spec.file_name.replace(' ', "%20");
        let urls = [
            format!("https://raw.githubusercontent.com/fauzannet/AIShort/main/assets/default-bgm/{encoded_name}"),
            format!("https://cdn.jsdelivr.net/gh/fauzannet/AIShort@main/assets/default-bgm/{encoded_name}"),
        ];

        let mut downloaded_bytes: Option<Vec<u8>> = None;
        for u in &urls {
            if let Ok(resp) = client.get(u).send().await {
                if resp.status().is_success() {
                    if let Ok(b) = resp.bytes().await {
                        if b.len() > 10_000 {
                            downloaded_bytes = Some(b.to_vec());
                            break;
                        }
                    }
                }
            }
        }

        let Some(bytes) = downloaded_bytes else {
            return Err(format!(
                "Gagal mengunduh musik \"{}\" dari server GitHub.",
                spec.label
            ));
        };

        let tmp = target_dir.join(format!("{}.part", spec.file_name));
        fs::write(&tmp, &bytes).map_err(|e| format!("Gagal menyimpan {}: {e}", spec.file_name))?;
        if dest.exists() {
            let _ = fs::remove_file(&dest);
        }
        fs::rename(&tmp, &dest).map_err(|e| format!("Gagal memindahkan {}: {e}", spec.file_name))?;
    }

    let _ = app.emit(
        "default-bgm-progress",
        DefaultBgmProgressEvent {
            pct: 100,
            message: "Musik backsound selesai diunduh!".to_string(),
            current_id: None,
            done: true,
        },
    );

    Ok(load_bgm_dir_assets(&target_dir, &storage_root, &ffmpeg_bin, &ffprobe_bin).await)
}

#[tauri::command]
pub async fn delete_default_bgm_track(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<DefaultBgmCatalogItem>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let target_dir = storage_root.join("default-bgm");
    if let Some(spec) = DEFAULT_BGM_CATALOG
        .iter()
        .find(|s| s.id.eq_ignore_ascii_case(id.trim()))
    {
        let p = target_dir.join(spec.file_name);
        if p.is_file() {
            let _ = fs::remove_file(&p);
        }
    }
    Ok(build_default_bgm_catalog_list(&storage_root))
}
