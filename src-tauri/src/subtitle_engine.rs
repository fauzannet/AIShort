use crate::env_manager::{
    create_cancel_token, create_std_command, create_tokio_command, get_ffmpeg_and_ffprobe,
    get_storage_root, kill_pid_tree, AppState, CancelToken,
};
use crate::ollama_manager::{proofread_subtitle_cues_with_ai, OpenAiProviderConfig};
use crate::video_engine::{AudioTimelineClip, TimelineClip};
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
    pub ai_config: Option<OpenAiProviderConfig>,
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
struct WhisperCliSegment {
    offsets: WhisperCliOffsets,
    text: String,
}

fn resolve_float16_model(model_id: &str) -> (&'static str, &'static str, &'static str) {
    match model_id {
        "tiny" => ("ggml-tiny.bin", "Tiny Float16", "~75 MB"),
        "base" => ("ggml-base.bin", "Base Float16", "~142 MB"),
        "small" => ("ggml-small.bin", "Small Float16", "~466 MB"),
        "medium" => ("ggml-medium.bin", "Medium Float16", "~1.46 GB"),
        "large-v3-turbo" => ("ggml-large-v3-turbo.bin", "Large v3 Turbo Float16", "~1.55 GB"),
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
    let (fname, _, _) = resolve_float16_model(model_id);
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
    let ids = ["tiny", "base", "small", "medium", "large-v3-turbo", "large-v3"];
    ids.into_iter()
        .map(|id| {
            let (_, label, size_label) = resolve_float16_model(id);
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
    let (_, label, _) = resolve_float16_model(normalized);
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
    let (fname, _, _) = resolve_float16_model(model_id.trim());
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

    let (fname, label, _) = resolve_float16_model(model_id);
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

fn build_whisper_initial_prompt(language: &str, director_rules: Option<&str>) -> String {
    let base_prompt = match language {
        "en" => "Short vertical narration with clear English spelling, proper nouns, and natural punctuation.",
        "auto" => "Narasi video pendek Bahasa Indonesia dan Inggris dengan ejaan baku, nama tempat, dan tanda baca jelas.",
        _ => "Narasi video pendek Bahasa Indonesia yang jelas, ejaan baku, nama tempat, tokoh, makanan, dan istilah populer.",
    };
    let extra = director_rules
        .unwrap_or("")
        .split_whitespace()
        .take(28)
        .collect::<Vec<_>>()
        .join(" ");
    if extra.is_empty() {
        base_prompt.to_string()
    } else {
        format!("{base_prompt} Topik: {extra}")
    }
}

async fn run_whisper_cli(
    app: &AppHandle,
    whisper_cli: &Path,
    model_path: &Path,
    wav_path: &Path,
    out_prefix: &Path,
    language: &str,
    initial_prompt: &str,
    use_gpu: bool,
    total_duration: f64,
    cancel: &CancelToken,
) -> Result<(), String> {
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
        "-ml".into(),
        "1".into(),
        "-sow".into(),
        "-sns".into(),
        "-pp".into(),
        "-oj".into(),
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

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Gagal menjalankan whisper-cli: {e}"))?;
    let pid = child.id();
    if let Some(p) = pid {
        cancel.register_pid(p);
    }

    let stderr = child.stderr.take().unwrap();
    let mut err_lines = BufReader::new(stderr).lines();
    let mut last_err = String::new();

    loop {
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
            line_res = err_lines.next_line() => {
                match line_res {
                    Ok(Some(line)) => {
                        let trimmed = line.trim();
                        if let Some(wpct) = parse_whisper_progress_pct(trimmed) {
                            let pct = 45 + ((wpct.min(100) * 45) / 100);
                            let _ = app.emit(
                                "subtitle-progress",
                                SubtitleProgressEvent {
                                    pct,
                                    message: format!("Mentranskripsi ucapan ke subtitle ({wpct}%)..."),
                                    speed_mbps: None,
                                    downloaded_bytes: None,
                                    total_bytes: None,
                                    done: false,
                                    error: None,
                                },
                            );
                        } else if !trimmed.is_empty() {
                            last_err = trimmed.to_string();
                        }
                    }
                    _ => break,
                }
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

    Ok(())
}

#[tauri::command]
pub async fn generate_auto_subtitles(
    app: AppHandle,
    state: State<'_, AppState>,
    request: GenerateSubtitlesRequest,
) -> Result<GenerateSubtitlesResponse, String> {
    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let storage_root = get_storage_root(&app, &state)?;
    let whisper_cli = resolve_whisper_cli_path(&storage_root).ok_or_else(|| {
        "Engine whisper-cli.exe tidak ditemukan di folder whisper-runtime.".to_string()
    })?;

    let model_id = if request.model_id.trim().is_empty() {
        "small".to_string()
    } else {
        request.model_id.trim().to_string()
    };
    let cancel_tok = create_cancel_token(&state, &state.cancel_subtitles);
    let model_path = ensure_whisper_model(&app, &storage_root, &model_id, false, Some(&cancel_tok)).await?;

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
            parts.push(format!("[sa0]apad,atrim=duration={dur:.4},highpass=f=80,dynaudnorm=f=150:g=11,aresample=16000,aformat=sample_fmts=s16:channel_layouts=mono[sout]"));
        } else {
            parts.push(format!("{labels}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,apad,atrim=duration={dur:.4},highpass=f=80,dynaudnorm=f=150:g=11,aresample=16000,aformat=sample_fmts=s16:channel_layouts=mono[sout]", speech_sources.len()));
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
                "highpass=f=80,dynaudnorm=f=150:g=11",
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
    let use_vulkan = whisper_cli
        .parent()
        .map(|d| d.join("ggml-vulkan.dll").is_file())
        .unwrap_or(false);

    let whisper_prompt = build_whisper_initial_prompt(&request.language, request.director_rules.as_deref());
    let mut device_used = if use_vulkan { "GPU Vulkan" } else { "CPU" };
    let res = run_whisper_cli(
        &app,
        &whisper_cli,
        &model_path,
        &wav_path,
        &out_prefix,
        &request.language,
        &whisper_prompt,
        use_vulkan,
        dur,
        &cancel_tok,
    )
    .await;

    if cancel_tok.is_cancelled() {
        let _ = fs::remove_dir_all(&work_dir);
        return Err("Proses Auto Caption dibatalkan.".to_string());
    }

    if res.is_err() && use_vulkan {
        device_used = "CPU Fallback";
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
        if let Err(err) = run_whisper_cli(
            &app,
            &whisper_cli,
            &model_path,
            &wav_path,
            &out_prefix,
            &request.language,
            &whisper_prompt,
            false,
            dur,
            &cancel_tok,
        )
        .await
        {
            let _ = fs::remove_dir_all(&work_dir);
            return Err(err);
        }
    } else if let Err(err) = res {
        let _ = fs::remove_dir_all(&work_dir);
        return Err(err);
    }

    let json_path = work_dir.join("words_out.json");
    let raw_json = tokio::fs::read_to_string(&json_path)
        .await
        .map_err(|_| "Hasil transkripsi Whisper tidak ditemukan.".to_string())?;
    let _ = fs::remove_dir_all(&work_dir);

    let parsed_doc: WhisperCliOutput = serde_json::from_str(&raw_json)
        .map_err(|e| format!("Gagal membaca JSON transkripsi: {e}"))?;

    let mut all_words: Vec<SubtitleWord> = Vec::new();
    for seg in parsed_doc.transcription {
        if is_noise_hallucination(&seg.text) {
            continue;
        }
        let cleaned = clean_subtitle_text(&seg.text);
        if cleaned.is_empty() {
            continue;
        }
        let seg_start = (seg.offsets.from.max(0) as f64) / 1000.0;
        let seg_end = (seg.offsets.to.max(seg.offsets.from + 60) as f64) / 1000.0;

        if (cleaned == "!" || cleaned == "?") && !all_words.is_empty() {
            if let Some(prev) = all_words.last_mut() {
                if !prev.word.ends_with('!') && !prev.word.ends_with('?') {
                    prev.word.push_str(&cleaned);
                    prev.end = prev.end.max(seg_end);
                }
            }
            continue;
        }

        let split_words: Vec<&str> = cleaned.split_whitespace().collect();
        if split_words.len() == 1 {
            all_words.push(SubtitleWord {
                word: split_words[0].to_string(),
                start: (seg_start * 1000.0).round() / 1000.0,
                end: (seg_end * 1000.0).round() / 1000.0,
            });
        } else if split_words.len() > 1 {
            let step = (seg_end - seg_start) / (split_words.len() as f64);
            for (i, w) in split_words.iter().enumerate() {
                all_words.push(SubtitleWord {
                    word: (*w).to_string(),
                    start: ((seg_start + (i as f64) * step) * 1000.0).round() / 1000.0,
                    end: ((seg_start + ((i + 1) as f64) * step) * 1000.0).round() / 1000.0,
                });
            }
        }
    }

    if all_words.is_empty() {
        return Err("Tidak ada ucapan suara yang terdeteksi di dalam audio.".to_string());
    }

    let mut cues: Vec<SubtitleCue> = Vec::new();
    let mut curr_chunk: Vec<SubtitleWord> = Vec::new();
    for idx in 0..all_words.len() {
        let item = all_words[idx].clone();
        let is_last = idx + 1 == all_words.len();
        let ends_punct = item.word.ends_with('!') || item.word.ends_with('?') || item.word.ends_with('.');
        let has_pause = if !is_last {
            (all_words[idx + 1].start - item.end) > 0.45
        } else {
            false
        };
        curr_chunk.push(item);
        let char_len: usize = curr_chunk.iter().map(|w| w.word.chars().count() + 1).sum();
        if curr_chunk.len() >= 3 || (char_len >= 18 && curr_chunk.len() >= 2) || ends_punct || has_pause || is_last {
            let t_start = curr_chunk.first().map(|w| w.start).unwrap_or(0.0);
            let t_end = curr_chunk.last().map(|w| w.end).unwrap_or(t_start + 0.5);
            let text = curr_chunk
                .iter()
                .map(|w| w.word.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            cues.push(SubtitleCue {
                id: Uuid::new_v4().to_string(),
                text,
                timeline_start: t_start,
                timeline_end: t_end.max(t_start + 0.25),
                words: std::mem::take(&mut curr_chunk),
            });
        }
    }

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
            let fixed_map = proofread_subtitle_cues_with_ai(
                &pairs,
                dir_model,
                request.director_rules.as_deref().unwrap_or(""),
                request.ai_config.as_ref(),
                Some(&cancel_tok),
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
                            let step = (cue.timeline_end - cue.timeline_start) / tokens.len().max(1) as f64;
                            cue.words = tokens
                                .iter()
                                .enumerate()
                                .map(|(wi, wt)| SubtitleWord {
                                    word: wt.clone(),
                                    start: ((cue.timeline_start + wi as f64 * step) * 1000.0).round() / 1000.0,
                                    end: ((cue.timeline_start + (wi + 1) as f64 * step) * 1000.0).round() / 1000.0,
                                })
                                .collect();
                        }
                        cue.text = tokens.join(" ");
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

        let words: Vec<SubtitleWord> = if !cue.words.is_empty() {
            let cue_dur = (safe_cue_end - safe_cue_start).max(0.1);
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
                let step = cue_dur / split.len().max(1) as f64;
                split
                    .iter()
                    .enumerate()
                    .map(|(i, w)| SubtitleWord {
                        word: (*w).to_string(),
                        start: safe_cue_start + i as f64 * step,
                        end: safe_cue_start + (i + 1) as f64 * step,
                    })
                    .collect()
            }
        } else {
            let split: Vec<&str> = cue_txt.split_whitespace().collect();
            let step = (safe_cue_end - safe_cue_start) / split.len().max(1) as f64;
            split
                .iter()
                .enumerate()
                .map(|(i, w)| SubtitleWord {
                    word: (*w).to_string(),
                    start: safe_cue_start + i as f64 * step,
                    end: safe_cue_start + (i + 1) as f64 * step,
                })
                .collect()
        };

        if style.anim_mode == "single" {
            let cue_end_cs = (safe_cue_end * 100.0).round() as u64;
            let mut cursor_cs = (safe_cue_start * 100.0).round().max(last_emitted_end_cs as f64) as u64;
            let n = words.len();
            for (i, w) in words.iter().enumerate() {
                let next_s_cs = if i + 1 < n {
                    (words[i + 1].start * 100.0).round() as u64
                } else {
                    cue_end_cs
                };
                let e_cs = next_s_cs.max(cursor_cs + 2).min(cue_end_cs);
                if e_cs <= cursor_cs {
                    continue;
                }
                let s_sec = cursor_cs as f64 / 100.0;
                let e_sec = e_cs as f64 / 100.0;
                ass.push_str(&format!(
                    "Dialogue: 0,{},{},Default,,0,0,0,,{{{pos_tag}\\c{hi_color}}}{}\n",
                    format_ass_time(s_sec),
                    format_ass_time(e_sec),
                    w.word
                ));
                cursor_cs = e_cs;
                last_emitted_end_cs = e_cs;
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
            let cue_end_cs = (safe_cue_end * 100.0).round() as u64;
            let mut cursor_cs = (safe_cue_start * 100.0).round().max(last_emitted_end_cs as f64) as u64;
            for i in 0..n {
                let target_end_cs = if i + 1 < n {
                    (words[i + 1].start * 100.0).round() as u64
                } else {
                    cue_end_cs
                };
                let e_cs = target_end_cs.min(cue_end_cs);
                if e_cs <= cursor_cs {
                    continue;
                }
                let s_ts = format_ass_time(cursor_cs as f64 / 100.0);
                let e_ts = format_ass_time(e_cs as f64 / 100.0);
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
                cursor_cs = e_cs;
                last_emitted_end_cs = e_cs;
            }
        }
    }

    ass
}
