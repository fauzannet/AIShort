use crate::clip_scorer::{
    compute_video_timelines, pre_score_timestamp, score_analyzed_scenes, window_top_quarter_score,
    SceneScoreInput,
};
use crate::env_manager::{
    create_cancel_token, create_std_command, create_tokio_command, ensure_ollama_daemon_running,
    ffmpeg_fps_mode_flag, get_ffmpeg_and_ffprobe, get_storage_root, is_ollama_api_online,
    kill_pid_tree, resolve_ollama_binary, AppState, CancelToken,
};
use crate::ollama_manager::{
    analyze_frame_vision, build_openai_http_client, generate_storyline_json, is_director_openai,
    is_vision_openai, keep_alive_for_role, next_random_unit, normalize_openai_base_url,
    prepare_gpu_vram_for_model, prewarm_ollama_model, shuffle_slice, unload_all_loaded_models,
    AudioVibeProfile, AudioVibeSlot, OpenAiProviderConfig, SceneCandidateForDirector,
    VisionAnalysisResult,
};
use crate::subtitle_engine::{
    build_ass_subtitle_document, SubtitleCue, SubtitleStyleSettings,
};
use crate::visual_sfx_engine::VisualOverlayCue;
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawVideoAsset {
    pub id: String,
    pub name: String,
    pub path: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub thumbnail_path: String,
    #[serde(default)]
    pub proxy_path: Option<String>,
    pub ai_status: String,
    pub scene_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoProxyReadyEvent {
    pub video_id: String,
    pub proxy_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MasterAudioAsset {
    pub name: String,
    pub path: String,
    pub duration: f64,
    pub waveform_peaks: Vec<f32>,
    pub beat_times: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawVideoInput {
    pub id: String,
    pub name: String,
    pub path: String,
    pub duration: f64,
}

fn default_energy_score() -> f64 {
    6.0
}

fn default_clip_score() -> f64 {
    68.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoCutRequest {
    pub videos: Vec<RawVideoInput>,
    pub audio_duration: f64,
    pub audio_path: Option<String>,
    pub director_rules: String,
    pub vision_model: String,
    pub director_model: String,
    pub beat_sync: Option<bool>,
    pub beat_times: Option<Vec<f64>>,
    #[serde(default)]
    pub subtitle_cues: Option<Vec<SubtitleCue>>,
    #[serde(default)]
    pub ai_config: Option<OpenAiProviderConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineClip {
    pub id: String,
    pub video_id: String,
    pub video_name: String,
    pub source_path: String,
    pub thumbnail_path: String,
    pub role: String,
    pub label: String,
    pub action_description: String,
    pub visual_score: f64,
    pub hook_potential: f64,
    #[serde(default = "default_energy_score")]
    pub energy_score: f64,
    #[serde(default = "default_clip_score")]
    pub clip_score: f64,
    #[serde(default)]
    pub signal_tags: Vec<String>,
    #[serde(default)]
    pub vibe_tag: String,
    pub source_start: f64,
    #[serde(default)]
    pub source_duration: f64,
    pub duration: f64,
    pub max_duration: f64,
    pub timeline_start: f64,
    pub timeline_end: f64,
    #[serde(default)]
    pub speed: Option<f64>,
    #[serde(default)]
    pub volume: Option<f64>,
    #[serde(default)]
    pub muted: Option<bool>,
    #[serde(default)]
    pub flip_h: Option<bool>,
    #[serde(default)]
    pub rotation: Option<u32>,
    #[serde(default)]
    pub zoom: Option<f64>,
    #[serde(default)]
    pub pan_x: Option<f64>,
    #[serde(default)]
    pub pan_y: Option<f64>,
    #[serde(default)]
    pub color_preset: Option<String>,
    #[serde(default)]
    pub transition_in: Option<String>,
    #[serde(default)]
    pub transition_duration: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateScene {
    pub segment_id: String,
    pub video_id: String,
    pub video_name: String,
    pub source_path: String,
    pub thumbnail_path: String,
    pub source_start: f64,
    pub max_duration: f64,
    pub visual_score: f64,
    pub hook_potential: f64,
    #[serde(default = "default_energy_score")]
    pub energy_score: f64,
    #[serde(default = "default_clip_score")]
    pub clip_score: f64,
    #[serde(default)]
    pub signal_tags: Vec<String>,
    #[serde(default)]
    pub vibe_tag: String,
    pub suggested_role: String,
    pub short_tag: String,
    pub action_description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoCutResponse {
    pub storyline_summary: String,
    pub clips: Vec<TimelineClip>,
    pub candidate_scenes: Vec<CandidateScene>,
    pub total_duration: f64,
    pub analyzed_scenes_count: usize,
    pub video_scene_counts: HashMap<String, usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoCutProgressEvent {
    pub stage: String,
    pub video_id: Option<String>,
    pub message: String,
    pub percent: f64,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTimelineClip {
    pub id: String,
    pub track: String,
    pub name: String,
    pub path: String,
    pub source_start: f64,
    pub duration: f64,
    pub max_duration: f64,
    pub timeline_start: f64,
    pub timeline_end: f64,
    pub volume: f64,
    pub muted: bool,
    pub fade_in: Option<f64>,
    pub fade_out: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextOverlayClip {
    pub id: String,
    pub text: String,
    pub timeline_start: f64,
    pub timeline_end: f64,
    pub x_pct: f64,
    pub y_pct: f64,
    pub font_size: f64,
    pub color: String,
    pub bg_style: String,
    #[serde(default)]
    pub font_family: Option<String>,
    #[serde(default)]
    pub bold: Option<bool>,
    #[serde(default)]
    pub italic: Option<bool>,
    #[serde(default)]
    pub uppercase: Option<bool>,
    #[serde(default)]
    pub bg_color: Option<String>,
    #[serde(default)]
    pub bg_opacity: Option<f64>,
    #[serde(default)]
    pub outline_width: Option<f64>,
    #[serde(default)]
    pub letter_spacing: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportVideoRequest {
    pub clips: Vec<TimelineClip>,
    pub visual_cues: Option<Vec<VisualOverlayCue>>,
    pub text_clips: Option<Vec<TextOverlayClip>>,
    pub subtitle_cues: Option<Vec<SubtitleCue>>,
    pub subtitle_style: Option<SubtitleStyleSettings>,
    pub audio_path: String,
    pub audio_duration: f64,
    pub output_path: String,
    pub scale_mode: String,
    #[serde(default)]
    pub aspect_ratio: Option<String>,
    pub target_fps: Option<u32>,
    pub transition_mode: Option<String>,
    pub audio_clips: Option<Vec<AudioTimelineClip>>,
    pub master_volume: Option<f64>,
    pub master_muted: Option<bool>,
    pub bgm_volume: Option<f64>,
    pub bgm_muted: Option<bool>,
    pub sfx_volume: Option<f64>,
    pub sfx_muted: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportVideoResult {
    pub output_path: String,
    pub encoder_used: String,
    pub fallback_triggered: bool,
    pub duration: f64,
    pub fps: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgressEvent {
    pub percent: f64,
    pub out_time_seconds: f64,
    pub total_seconds: f64,
    pub encoder_used: String,
    pub fallback_triggered: bool,
    pub message: String,
    pub done: bool,
}

#[derive(Debug, Deserialize)]
struct FfprobeOutput {
    format: Option<FfprobeFormat>,
    streams: Option<Vec<FfprobeStream>>,
}

#[derive(Debug, Deserialize)]
struct FfprobeFormat {
    duration: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FfprobeStream {
    codec_type: Option<String>,
    codec_name: Option<String>,
    pix_fmt: Option<String>,
    profile: Option<String>,
    color_transfer: Option<String>,
    color_space: Option<String>,
    level: Option<i64>,
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<String>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
}

struct MediaProbeInfo {
    duration: f64,
    width: u32,
    height: u32,
    fps: f64,
    codec_name: String,
    pix_fmt: String,
    profile: String,
    color_transfer: String,
    color_space: String,
    level: i64,
}

#[derive(Debug, Clone)]
struct DetectedScene {
    segment_id: String,
    video_id: String,
    video_name: String,
    source_path: String,
    frame_path: PathBuf,
    vision_strip_path: PathBuf,
    source_start: f64,
    max_duration: f64,
    source_duration: f64,
    aud_j: f64,
    aud_e: f64,
    motion_v: f64,
    clarity_v: f64,
    has_audio: bool,
}

#[derive(Debug, Clone)]
struct AnalyzedScene {
    scene: DetectedScene,
    visual_score: f64,
    hook_potential: f64,
    energy_score: f64,
    clip_score: f64,
    signal_tags: Vec<String>,
    vibe_tag: String,
    action_description: String,
    suggested_role: String,
    short_tag: String,
    shot_type: String,
    focus_x_pct: f64,
    visual_keywords: Vec<String>,
}

fn parse_fps(rate_str: Option<&str>) -> f64 {
    let Some(raw) = rate_str else {
        return 30.0;
    };
    if let Some((num_s, den_s)) = raw.split_once('/') {
        let num = num_s.trim().parse::<f64>().unwrap_or(30.0);
        let den = den_s.trim().parse::<f64>().unwrap_or(1.0);
        if den > 0.0 && num > 0.0 {
            return (num / den * 100.0).round() / 100.0;
        }
    }
    raw.trim().parse::<f64>().unwrap_or(30.0).max(1.0)
}

fn probe_media(ffprobe_bin: &Path, path: &Path) -> Result<MediaProbeInfo, String> {
    let output = create_std_command(ffprobe_bin)
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("Gagal menjalankan ffprobe: {e}"))?;

    if !output.status.success() {
        return Err(format!("ffprobe gagal menganalisis file {:?}", path));
    }

    let parsed: FfprobeOutput = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Gagal parse output ffprobe: {e}"))?;

    let mut duration = parsed
        .format
        .as_ref()
        .and_then(|f| f.duration.as_ref())
        .and_then(|d| d.parse::<f64>().ok())
        .unwrap_or(0.0);

    let mut width = 1920;
    let mut height = 1080;
    let mut fps = 30.0;
    let mut codec_name = String::new();
    let mut pix_fmt = String::new();
    let mut profile = String::new();
    let mut color_transfer = String::new();
    let mut color_space = String::new();
    let mut level = 0i64;

    if let Some(streams) = parsed.streams {
        for s in streams {
            if duration <= 0.0 {
                if let Some(sd) = s.duration.as_ref().and_then(|d| d.parse::<f64>().ok()) {
                    duration = sd;
                }
            }
            if s.codec_type.as_deref() == Some("video") {
                width = s.width.unwrap_or(1920);
                height = s.height.unwrap_or(1080);
                fps = parse_fps(s.avg_frame_rate.as_deref().or(s.r_frame_rate.as_deref()));
                codec_name = s
                    .codec_name
                    .as_deref()
                    .unwrap_or("")
                    .trim()
                    .to_lowercase();
                pix_fmt = s
                    .pix_fmt
                    .as_deref()
                    .unwrap_or("")
                    .trim()
                    .to_lowercase();
                profile = s
                    .profile
                    .as_deref()
                    .unwrap_or("")
                    .trim()
                    .to_lowercase();
                color_transfer = s
                    .color_transfer
                    .as_deref()
                    .unwrap_or("")
                    .trim()
                    .to_lowercase();
                color_space = s
                    .color_space
                    .as_deref()
                    .unwrap_or("")
                    .trim()
                    .to_lowercase();
                level = s.level.unwrap_or(0);
                break;
            }
        }
    }

    if duration <= 0.0 {
        return Err(format!("Durasi media tidak terbaca untuk {:?}", path));
    }

    Ok(MediaProbeInfo {
        duration,
        width,
        height,
        fps,
        codec_name,
        pix_fmt,
        profile,
        color_transfer,
        color_space,
        level,
    })
}

fn generate_scaled_frame(
    ffmpeg_bin: &Path,
    video_path: &Path,
    timestamp: f64,
    out_path: &Path,
    vf: &str,
    quality: u32,
) -> Result<(), String> {
    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Gagal membuat cache dir: {e}"))?;
    }

    let q = quality.to_string();

    let status = create_std_command(ffmpeg_bin)
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            &format!("{timestamp:.3}"),
            "-i",
        ])
        .arg(video_path)
        .args(["-frames:v", "1", "-vf", vf, "-q:v", &q])
        .arg(out_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("Gagal menjalankan ffmpeg thumbnail: {e}"))?;

    if !status.success() {
        return Err(format!("FFmpeg gagal mengekstrak thumbnail {:?}", video_path));
    }
    Ok(())
}

fn generate_thumbnail(
    ffmpeg_bin: &Path,
    video_path: &Path,
    timestamp: f64,
    out_path: &Path,
) -> Result<(), String> {
    if generate_scaled_frame(
        ffmpeg_bin,
        video_path,
        timestamp,
        out_path,
        "format=yuvj420p,scale=480:-2",
        3,
    )
    .is_ok()
    {
        return Ok(());
    }
    generate_scaled_frame(
        ffmpeg_bin,
        video_path,
        0.0,
        out_path,
        "format=yuvj420p,scale=480:-2",
        3,
    )
}

fn generate_vision_frame(
    ffmpeg_bin: &Path,
    video_path: &Path,
    timestamp: f64,
    out_path: &Path,
) -> Result<(), String> {
    generate_scaled_frame(
        ffmpeg_bin,
        video_path,
        timestamp,
        out_path,
        "scale=256:256:force_original_aspect_ratio=decrease",
        7,
    )
}

fn evaluate_gray_luma_usable(pixels: &[u8]) -> bool {
    if pixels.is_empty() {
        return true;
    }
    let total = pixels.len() as f64;
    let mut sum = 0.0_f64;
    let mut dark_count = 0usize;
    for &p in pixels {
        let val = p as f64;
        sum += val;
        if p < 28 {
            dark_count += 1;
        }
    }
    let avg_luma = sum / total;
    let dark_ratio = dark_count as f64 / total;

    let mut var_sum = 0.0_f64;
    for &p in pixels {
        let diff = p as f64 - avg_luma;
        var_sum += diff * diff;
    }
    let variance = var_sum / total;

    dark_ratio <= 0.72 && avg_luma >= 24.0 && variance >= 160.0
}

fn extract_scene_visual_assets(
    ffmpeg_bin: &Path,
    video_path: &Path,
    start_t: f64,
    dur: f64,
    frame_path: &Path,
    strip_path: Option<&Path>,
) -> (bool, bool) {
    if let Some(parent) = frame_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let mut cmd = create_std_command(ffmpeg_bin);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error"]);

    if let Some(sp) = strip_path {
        let span = dur.max(0.9);
        let t0 = (start_t + span * 0.12).max(0.0);
        let t1 = (start_t + span * 0.50).max(t0 + 0.1);
        let t2 = (start_t + span * 0.86).max(t1 + 0.1);
        cmd.args(["-ss", &format!("{start_t:.3}"), "-i"])
            .arg(video_path)
            .args(["-ss", &format!("{t0:.3}"), "-i"])
            .arg(video_path)
            .args(["-ss", &format!("{t1:.3}"), "-i"])
            .arg(video_path)
            .args(["-ss", &format!("{t2:.3}"), "-i"])
            .arg(video_path)
            .args([
                "-filter_complex",
                "[0:v]split=2[v_th][v_lm];[v_th]scale=256:256:force_original_aspect_ratio=decrease[out_th];[v_lm]scale=64:64,format=gray[out_lm];[1:v]scale=160:160:force_original_aspect_ratio=decrease,pad=160:160:(ow-iw)/2:(oh-ih)/2:color=black[a];[2:v]scale=160:160:force_original_aspect_ratio=decrease,pad=160:160:(ow-iw)/2:(oh-ih)/2:color=black[b];[3:v]scale=160:160:force_original_aspect_ratio=decrease,pad=160:160:(ow-iw)/2:(oh-ih)/2:color=black[c];[a][b][c]hstack=inputs=3[out_st]",
                "-map",
                "[out_th]",
                "-frames:v",
                "1",
                "-q:v",
                "7",
            ])
            .arg(frame_path)
            .args(["-map", "[out_st]", "-frames:v", "1", "-q:v", "6"])
            .arg(sp)
            .args(["-map", "[out_lm]", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"]);
    } else {
        cmd.args(["-ss", &format!("{start_t:.3}"), "-i"])
            .arg(video_path)
            .args([
                "-filter_complex",
                "[0:v]split=2[v_th][v_lm];[v_th]scale=256:256:force_original_aspect_ratio=decrease[out_th];[v_lm]scale=64:64,format=gray[out_lm]",
                "-map",
                "[out_th]",
                "-frames:v",
                "1",
                "-q:v",
                "7",
            ])
            .arg(frame_path)
            .args(["-map", "[out_lm]", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"]);
    }

    let Ok(out) = cmd.stdin(Stdio::null()).stderr(Stdio::null()).output() else {
        return (false, false);
    };
    if !out.status.success() || !frame_path.exists() {
        let _ = fs::remove_file(frame_path);
        if let Some(sp) = strip_path {
            let _ = fs::remove_file(sp);
        }
        return (false, false);
    }

    let usable = evaluate_gray_luma_usable(&out.stdout);
    if !usable {
        let _ = fs::remove_file(frame_path);
        if let Some(sp) = strip_path {
            let _ = fs::remove_file(sp);
        }
        return (false, false);
    }
    let has_strip = strip_path.map(|sp| sp.exists()).unwrap_or(false);
    (true, has_strip)
}

pub fn extract_audio_waveform_and_beats(
    ffmpeg_bin: &Path,
    audio_path: &Path,
    bins: usize,
) -> (Vec<f32>, Vec<f64>) {
    let output = create_std_command(ffmpeg_bin)
        .args(["-v", "error", "-i"])
        .arg(audio_path)
        .args(["-ac", "1", "-ar", "1000", "-f", "f32le", "-"])
        .output();

    let Ok(out) = output else {
        return (vec![0.35; bins], Vec::new());
    };
    if !out.status.success() || out.stdout.len() < 4 {
        return (vec![0.35; bins], Vec::new());
    }

    let sample_count = out.stdout.len() / 4;
    let mut samples = Vec::with_capacity(sample_count);
    for chunk in out.stdout.chunks_exact(4) {
        let val = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        if val.is_finite() {
            samples.push(val.abs());
        } else {
            samples.push(0.0);
        }
    }

    if samples.is_empty() {
        return (vec![0.35; bins], Vec::new());
    }

    let step = (samples.len() as f64 / bins as f64).max(1.0);
    let mut peaks = Vec::with_capacity(bins);
    let mut global_max = 0.001_f32;

    for i in 0..bins {
        let start = (i as f64 * step) as usize;
        let end = (((i + 1) as f64 * step) as usize).min(samples.len());
        let mut peak = 0.0_f32;
        if start < end {
            for &s in &samples[start..end] {
                if s > peak {
                    peak = s;
                }
            }
        }
        if peak > global_max {
            global_max = peak;
        }
        peaks.push(peak);
    }

    let normalized_peaks: Vec<f32> = peaks
        .into_iter()
        .map(|p| (p / global_max).clamp(0.08, 1.0))
        .collect();

    let win = 50usize;
    let frame_count = samples.len() / win;
    let mut energies = Vec::with_capacity(frame_count);
    for i in 0..frame_count {
        let slice = &samples[i * win..(i + 1) * win];
        let avg: f32 = slice.iter().sum::<f32>() / win as f32;
        energies.push(avg);
    }

    let mut beat_times = Vec::new();
    let mut last_beat = -1.2_f64;
    for i in 4..energies.len().saturating_sub(2) {
        let prev_avg = (energies[i - 4] + energies[i - 3] + energies[i - 2] + energies[i - 1]) / 4.0;
        let cur = energies[i];
        let flux = cur - prev_avg;
        if flux > 0.024 && cur > prev_avg * 1.26 && cur >= energies[i - 1] && cur >= energies[i + 1] {
            let t = (i * win) as f64 / 1000.0;
            if t >= 0.7 && (t - last_beat) >= 0.85 {
                beat_times.push((t * 100.0).round() / 100.0);
                last_beat = t;
            }
        }
    }

    (normalized_peaks, beat_times)
}

fn compute_proxy_cache_path(proxies_dir: &Path, video_path: &Path, size_bytes: u64) -> PathBuf {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in b"v3_bt709:" {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    for &b in video_path.to_string_lossy().as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    for b in size_bytes.to_le_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    proxies_dir.join(format!("proxy_{h:016x}.mp4"))
}

fn needs_webview_compat_proxy(info: &MediaProbeInfo, path: &Path) -> bool {
    let codec_ok = info.codec_name == "h264";
    let pix_ok = info.pix_fmt == "yuv420p" || info.pix_fmt == "yuvj420p";
    let dim_ok = info.width > 0 && info.height > 0 && info.width % 2 == 0 && info.height % 2 == 0;
    let res_ok = info.width <= 1920 && info.height <= 1920;
    let profile_bad = info.profile.contains("10")
        || info.profile.contains("422")
        || info.profile.contains("444");
    let color_bad = matches!(
        info.color_transfer.as_str(),
        "smpte2084" | "arib-std-b67" | "bt2020-10" | "bt2020-12"
    ) || info.color_space.starts_with("bt2020");
    let level_ok = info.level <= 42 || info.level == 0;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let ext_ok = matches!(ext.as_str(), "mp4" | "m4v");
    !(codec_ok && pix_ok && dim_ok && res_ok && !profile_bad && !color_bad && level_ok && ext_ok)
}

fn transcode_webview_proxy_sync(ffmpeg_bin: &Path, src_path: &Path, dest_proxy: &Path) -> bool {
    if let Some(parent) = dest_proxy.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if dest_proxy.is_file() && fs::metadata(dest_proxy).map(|m| m.len() > 10_000).unwrap_or(false) {
        return true;
    }
    let tmp_proxy = dest_proxy.with_file_name(format!(
        "tmp_{}_{}",
        Uuid::new_v4(),
        dest_proxy
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("proxy.mp4")
    ));
    let mut cmd = create_std_command(ffmpeg_bin);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
        .arg(src_path)
        .args([
            "-vf",
            "scale='if(gt(iw,ih),min(iw,720),-2)':'if(gt(iw,ih),-2,min(ih,720))',scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
            "-c:v",
            "libx264",
            "-profile:v",
            "main",
            "-level:v",
            "4.0",
            "-preset",
            "ultrafast",
            "-crf",
            "26",
            "-g",
            "15",
            "-keyint_min",
            "15",
            "-bf",
            "0",
            "-pix_fmt",
            "yuv420p",
            "-colorspace",
            "bt709",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-color_range",
            "tv",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            "-movflags",
            "+faststart",
        ])
        .arg(&tmp_proxy)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Ok(status) = cmd.status() {
        if status.success() && tmp_proxy.is_file() {
            if fs::rename(&tmp_proxy, dest_proxy).is_ok() {
                return true;
            }
        }
    }
    let _ = fs::remove_file(&tmp_proxy);
    false
}

#[tauri::command]
pub async fn import_raw_videos(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<RawVideoAsset>, String> {
    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let storage_root = get_storage_root(&app, &state)?;
    let thumbs_dir = storage_root.join("cache").join("thumbs");
    let proxies_dir = storage_root.join("cache").join("proxies");
    fs::create_dir_all(&thumbs_dir).map_err(|e| format!("Gagal membuat folder thumbs: {e}"))?;
    let _ = fs::create_dir_all(&proxies_dir);

    let ff_clone = ffmpeg_bin.clone();
    let fp_clone = ffprobe_bin.clone();
    let proxies_clone = proxies_dir.clone();
    let (assets, mut pending_proxies) = tokio::task::spawn_blocking(move || {
        let mut assets = Vec::new();
        let mut pending: Vec<(bool, String, PathBuf, PathBuf)> = Vec::new();
        for raw_path in paths {
            let path_buf = PathBuf::from(&raw_path);
            if !path_buf.exists() {
                continue;
            }
            let info = probe_media(&fp_clone, &path_buf)?;
            let id = Uuid::new_v4().to_string();
            let name = path_buf
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("video.mp4")
                .to_string();
            let thumb_path = thumbs_dir.join(format!("{id}.jpg"));
            let thumb_ts = (info.duration * 0.15).min(2.0).max(0.0);
            let _ = generate_thumbnail(&ff_clone, &path_buf, thumb_ts, &thumb_path);

            let file_size = fs::metadata(&path_buf).map(|m| m.len()).unwrap_or(0);
            let cached_proxy = compute_proxy_cache_path(&proxies_clone, &path_buf, file_size);
            let mut existing_proxy = if cached_proxy.is_file()
                && fs::metadata(&cached_proxy).map(|m| m.len()).unwrap_or(0) > 10_000
            {
                Some(cached_proxy.to_string_lossy().to_string())
            } else {
                None
            };
            let needs_compat = needs_webview_compat_proxy(&info, &path_buf);
            if existing_proxy.is_none() {
                if needs_compat && file_size <= 45_000_000 {
                    if transcode_webview_proxy_sync(&ff_clone, &path_buf, &cached_proxy) {
                        existing_proxy = Some(cached_proxy.to_string_lossy().to_string());
                    }
                } else if needs_compat
                    || info.width >= 1080
                    || info.height >= 1080
                    || file_size >= 20_000_000
                {
                    pending.push((needs_compat, id.clone(), path_buf.clone(), cached_proxy));
                }
            }

            assets.push(RawVideoAsset {
                id,
                name,
                path: raw_path,
                duration: (info.duration * 1000.0).round() / 1000.0,
                width: info.width,
                height: info.height,
                fps: info.fps,
                thumbnail_path: thumb_path.to_string_lossy().to_string(),
                proxy_path: existing_proxy,
                ai_status: "idle".to_string(),
                scene_count: 0,
            });
        }
        Ok::<_, String>((assets, pending))
    })
    .await
    .map_err(|e| format!("Gagal memproses impor video: {e}"))??;

    if !pending_proxies.is_empty() {
        pending_proxies.sort_by(|a, b| b.0.cmp(&a.0));
        let app_bg = app.clone();
        let ff_bg = ffmpeg_bin.clone();
        tokio::spawn(async move {
            for (_needs_compat, video_id, src_path, dest_proxy) in pending_proxies {
                let ff_item = ff_bg.clone();
                let src_c = src_path.clone();
                let dst_c = dest_proxy.clone();
                let ok = tokio::task::spawn_blocking(move || {
                    transcode_webview_proxy_sync(&ff_item, &src_c, &dst_c)
                })
                .await
                .unwrap_or(false);
                if ok {
                    let _ = app_bg.emit(
                        "video-proxy-ready",
                        VideoProxyReadyEvent {
                            video_id,
                            proxy_path: dest_proxy.to_string_lossy().to_string(),
                        },
                    );
                }
            }
        });
    }

    Ok(assets)
}

#[tauri::command]
pub async fn ensure_video_proxy(
    app: AppHandle,
    state: State<'_, AppState>,
    video_id: String,
    path: String,
) -> Result<String, String> {
    let src_path = PathBuf::from(&path);
    if !src_path.is_file() {
        return Err("File video tidak ditemukan.".to_string());
    }
    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let storage_root = get_storage_root(&app, &state)?;
    let proxies_dir = storage_root.join("cache").join("proxies");
    let file_size = fs::metadata(&src_path).map(|m| m.len()).unwrap_or(0);
    let dest_proxy = compute_proxy_cache_path(&proxies_dir, &src_path, file_size);
    let src_c = src_path.clone();
    let dst_c = dest_proxy.clone();
    let ok = tokio::task::spawn_blocking(move || {
        transcode_webview_proxy_sync(&ffmpeg_bin, &src_c, &dst_c)
    })
    .await
    .map_err(|e| format!("Gagal membuat proxy video: {e}"))?;
    if !ok {
        return Err("Gagal mengonversi video ke format preview H.264.".to_string());
    }
    let out_str = dest_proxy.to_string_lossy().to_string();
    let _ = app.emit(
        "video-proxy-ready",
        VideoProxyReadyEvent {
            video_id,
            proxy_path: out_str.clone(),
        },
    );
    Ok(out_str)
}

#[tauri::command]
pub async fn import_master_audio(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<MasterAudioAsset, String> {
    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let audio_path = PathBuf::from(&path);
    if !audio_path.exists() {
        return Err("File audio tidak ditemukan.".to_string());
    }

    tokio::task::spawn_blocking(move || {
        let info = probe_media(&ffprobe_bin, &audio_path)?;
        let (waveform_peaks, beat_times) =
            extract_audio_waveform_and_beats(&ffmpeg_bin, &audio_path, 720);
        let name = audio_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio.mp3")
            .to_string();
        Ok(MasterAudioAsset {
            name,
            path: audio_path.to_string_lossy().to_string(),
            duration: (info.duration * 1000.0).round() / 1000.0,
            waveform_peaks,
            beat_times,
        })
    })
    .await
    .map_err(|e| format!("Gagal memproses file audio: {e}"))?
}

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
            for cand in [anc.join("default-bgm"), anc.join("resources").join("default-bgm")] {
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
        let s: HashSet<String> = v.into_iter().map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty()).collect();
        if s.is_empty() { None } else { Some(s) }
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
            return Err(format!("Gagal mengunduh musik \"{}\" dari server GitHub.", spec.label));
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
    if let Some(spec) = DEFAULT_BGM_CATALOG.iter().find(|s| s.id.eq_ignore_ascii_case(id.trim())) {
        let p = target_dir.join(spec.file_name);
        if p.is_file() {
            let _ = fs::remove_file(&p);
        }
    }
    Ok(build_default_bgm_catalog_list(&storage_root))
}

fn analyze_audio_vibe(
    ffmpeg_bin: &Path,
    audio_path: Option<&str>,
    beat_times: &[f64],
    audio_duration: f64,
    max_candidates: usize,
    source_video_count: usize,
    subtitle_cues: &[SubtitleCue],
) -> AudioVibeProfile {
    let dur = audio_duration.max(1.0);
    let mut frame_energies: Vec<f64> = Vec::new();
    let mut avg_zcr = 0.12_f64;

    if let Some(raw_p) = audio_path {
        let p = Path::new(raw_p);
        if p.exists() {
            let dur_arg = format!("{dur:.2}");
            if let Ok(out) = create_std_command(ffmpeg_bin)
                .args(["-v", "error", "-i"])
                .arg(p)
                .args(["-t", &dur_arg, "-ac", "1", "-ar", "4000", "-f", "f32le", "-"])
                .output()
            {
                if out.status.success() && out.stdout.len() >= 800 {
                    let mut raw_samples = Vec::with_capacity(out.stdout.len() / 4);
                    for chunk in out.stdout.chunks_exact(4) {
                        let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                        raw_samples.push(if v.is_finite() { v as f64 } else { 0.0 });
                    }
                    let win = 200usize;
                    let n_win = raw_samples.len() / win;
                    if n_win >= 4 {
                        let mut rms_list = Vec::with_capacity(n_win);
                        let mut zcr_sum = 0.0_f64;
                        for w in 0..n_win {
                            let sl = &raw_samples[w * win..(w + 1) * win];
                            let mut sq = 0.0_f64;
                            let mut zc = 0usize;
                            for i in 0..sl.len() {
                                sq += sl[i] * sl[i];
                                if i > 0 && ((sl[i] >= 0.0) != (sl[i - 1] >= 0.0)) {
                                    zc += 1;
                                }
                            }
                            rms_list.push((sq / win as f64).sqrt());
                            zcr_sum += zc as f64 / win as f64;
                        }
                        avg_zcr = zcr_sum / n_win as f64;
                        let mut sorted_rms = rms_list.clone();
                        sorted_rms.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                        let p95 = sorted_rms[((sorted_rms.len() as f64 * 0.95) as usize).min(sorted_rms.len() - 1)].max(0.001);
                        frame_energies = rms_list.into_iter().map(|r| (r / p95).clamp(0.05, 1.0)).collect();
                    }
                }
            }
        }
    }

    if frame_energies.is_empty() {
        let total_frames = ((dur / 0.05).round() as usize).max(20);
        frame_energies = Vec::with_capacity(total_frames);
        for f in 0..total_frames {
            let t = f as f64 * 0.05;
            let near_beat = beat_times
                .iter()
                .map(|b| (-(t - b).abs() * 3.5).exp())
                .fold(0.0_f64, f64::max);
            let contour = 0.42 + 0.25 * (t / dur * std::f64::consts::PI).sin();
            frame_energies.push((contour * 0.65 + near_beat * 0.45).clamp(0.15, 1.0));
        }
    }

    let n_frames = frame_energies.len();
    let avg_energy = frame_energies.iter().sum::<f64>() / n_frames.max(1) as f64;

    let mut sorted_e = frame_energies.clone();
    sorted_e.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p20 = sorted_e[(n_frames as f64 * 0.20) as usize];
    let p90 = sorted_e[((n_frames as f64 * 0.90) as usize).min(n_frames - 1)];
    let dynamic_range = (p90 - p20).clamp(0.0, 1.0);

    let mut onset_times: Vec<f64> = Vec::new();
    let mut last_onset = -1.0_f64;
    for i in 3..n_frames.saturating_sub(1) {
        let prev = (frame_energies[i - 3] + frame_energies[i - 2] + frame_energies[i - 1]) / 3.0;
        let cur = frame_energies[i];
        if cur - prev > 0.06 && cur > prev * 1.18 && cur >= frame_energies[i + 1] {
            let t = i as f64 * 0.05;
            if t - last_onset >= 0.28 {
                onset_times.push(t);
                last_onset = t;
            }
        }
    }

    let mut intervals: Vec<f64> = Vec::new();
    for pair in onset_times.windows(2) {
        let dt = pair[1] - pair[0];
        if (0.30..=1.20).contains(&dt) {
            intervals.push(dt);
        }
    }
    if intervals.len() < 4 && beat_times.len() >= 3 {
        for pair in beat_times.windows(2) {
            let mut dt = pair[1] - pair[0];
            while dt > 1.05 {
                dt *= 0.5;
            }
            if (0.32..=1.05).contains(&dt) {
                intervals.push(dt);
            }
        }
    }

    let estimated_bpm = if !intervals.is_empty() {
        intervals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let med_dt = intervals[intervals.len() / 2];
        let mut bpm = 60.0 / med_dt;
        while bpm < 74.0 {
            bpm *= 2.0;
        }
        while bpm > 168.0 {
            bpm *= 0.5;
        }
        bpm.round()
    } else if beat_times.len() >= 2 {
        let density = beat_times.len() as f64 / dur;
        (density * 115.0).clamp(80.0, 145.0).round()
    } else {
        108.0
    };

    let (tempo_class, base_cut_dur) = if estimated_bpm >= 124.0 || (avg_energy >= 0.62 && avg_zcr >= 0.14) {
        ("Upbeat / Energetic".to_string(), 2.15_f64)
    } else if estimated_bpm >= 98.0 {
        ("Mid-Tempo Groove".to_string(), 2.85_f64)
    } else {
        ("Chill / Aesthetic".to_string(), 3.65_f64)
    };

    let overall_vibe = if dynamic_range >= 0.36 {
        format!("Dynamic Build-Up & Drop ({tempo_class}, ~{estimated_bpm:.0} BPM)")
    } else if avg_energy >= 0.58 {
        format!("High-Energy Punchy ({tempo_class}, ~{estimated_bpm:.0} BPM)")
    } else if avg_energy <= 0.36 {
        format!("Calm / Soft Flow ({tempo_class}, ~{estimated_bpm:.0} BPM)")
    } else {
        format!("Balanced Rhythm ({tempo_class}, ~{estimated_bpm:.0} BPM)")
    };

    let mut speech_boundaries: Vec<f64> = Vec::new();
    for (ci, cue) in subtitle_cues.iter().enumerate() {
        let end_t = cue.timeline_end;
        if end_t < 0.7 || end_t > dur - 0.5 {
            continue;
        }
        let txt = cue.text.trim();
        let has_punct = txt.ends_with('.') || txt.ends_with('!') || txt.ends_with('?') || txt.ends_with(',');
        let gap_next = subtitle_cues
            .get(ci + 1)
            .map(|n| n.timeline_start - end_t)
            .unwrap_or(0.0);
        if has_punct || gap_next >= 0.34 {
            let snapped_t = if gap_next >= 0.14 {
                end_t + (gap_next.min(0.4) * 0.45)
            } else {
                end_t
            };
            if !speech_boundaries.iter().any(|&b| (b - snapped_t).abs() < 0.35) {
                speech_boundaries.push((snapped_t * 100.0).round() / 100.0);
            }
        }
    }

    let mut sync_beats: Vec<f64> = speech_boundaries.clone();
    for &bt in beat_times {
        if bt >= 0.65 && bt <= dur - 0.5 && !sync_beats.iter().any(|&b| (b - bt).abs() < 0.28) {
            sync_beats.push(bt);
        }
    }
    for &ot in &onset_times {
        if ot >= 0.65 && ot <= dur - 0.5 && !sync_beats.iter().any(|&b| (b - ot).abs() < 0.35) {
            sync_beats.push((ot * 100.0).round() / 100.0);
        }
    }
    sync_beats.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));

    let min_slot_dur = 0.85_f64;
    let max_slots_by_dur = (dur / min_slot_dur).floor() as usize;
    let min_needed = source_video_count.max(3).min(max_slots_by_dur.max(1));
    let target_cuts_per_video = if dur >= 35.0 {
        2.5
    } else if dur >= 18.0 {
        2.0
    } else {
        1.4
    };
    let variety_target = ((source_video_count as f64) * target_cuts_per_video).round() as usize;
    let nominal = ((dur / base_cut_dur).round() as usize)
        .max(variety_target)
        .max(min_needed);
    let max_slots = max_candidates
        .max(min_needed)
        .min(max_slots_by_dur.max(min_needed))
        .min(48);
    let recommended_clips = nominal.clamp(min_needed, max_slots.max(min_needed));

    let min_slot_step = (dur / recommended_clips.max(1) as f64 * 0.55).clamp(0.70, 1.0);
    let mut boundaries: Vec<f64> = Vec::with_capacity(recommended_clips + 1);
    boundaries.push(0.0);
    for i in 1..recommended_clips {
        let nominal_b = dur * (i as f64 / recommended_clips as f64);
        let min_b = boundaries[i - 1] + min_slot_step;
        let max_b = dur - (recommended_clips - i) as f64 * min_slot_step;
        let mut chosen = nominal_b;
        let mut best_score = f64::MAX;
        for &b in &sync_beats {
            if b >= min_b && b <= max_b {
                let d = (b - nominal_b).abs();
                if d <= 0.75 {
                    let is_speech_pause = speech_boundaries.iter().any(|&sb| (sb - b).abs() < 0.08);
                    let is_primary = beat_times.iter().any(|&bt| (bt - b).abs() < 0.08);
                    let weighted = if is_speech_pause {
                        d - 0.24
                    } else if is_primary {
                        d - 0.12
                    } else {
                        d
                    };
                    if weighted < best_score {
                        best_score = weighted;
                        chosen = b;
                    }
                }
            }
        }
        boundaries.push(chosen.clamp(min_b, max_b.max(min_b)));
    }
    boundaries.push(dur);

    let mut raw_slot_energies: Vec<(f64, f64)> = Vec::with_capacity(recommended_clips);
    for i in 0..recommended_clips {
        let s = boundaries[i];
        let e = boundaries[i + 1];
        let f0 = ((s / 0.05).floor() as usize).min(n_frames - 1);
        let f1 = ((e / 0.05).ceil() as usize).clamp(f0 + 1, n_frames);
        let slice = &frame_energies[f0..f1];
        let mean_e = slice.iter().sum::<f64>() / slice.len().max(1) as f64;
        let onsets_in_win = onset_times.iter().filter(|&&t| t >= s && t <= e).count() as f64;
        let onset_density = onsets_in_win / (e - s).max(0.5);
        raw_slot_energies.push((mean_e, onset_density));
    }

    let mut slots: Vec<AudioVibeSlot> = Vec::with_capacity(recommended_clips);
    for i in 0..recommended_clips {
        let s = (boundaries[i] * 1000.0).round() / 1000.0;
        let e = (boundaries[i + 1] * 1000.0).round() / 1000.0;
        let slot_dur = (e - s).max(1.0);
        let (mean_e, onset_density) = raw_slot_energies[i];
        let prev_e = if i > 0 { raw_slot_energies[i - 1].0 } else { mean_e };
        let rel_e = mean_e / avg_energy.max(0.15);

        let (vibe_mood, target_energy_score) = if i == 0 {
            if rel_e >= 0.95 || mean_e >= 0.50 {
                ("Hype Opening Hook".to_string(), 8.8)
            } else {
                ("Atmospheric Intro Hook".to_string(), 5.6)
            }
        } else if i + 1 == recommended_clips {
            if rel_e < 0.78 {
                ("Soft Outro Fade".to_string(), 4.4)
            } else {
                ("Strong Finale Outro".to_string(), 8.2)
            }
        } else if rel_e >= 1.15 || (mean_e >= 0.65 && onset_density >= 1.2) {
            ("Beat Drop / Climax".to_string(), (8.2 + rel_e.min(1.6)).clamp(7.8, 9.8))
        } else if mean_e > prev_e + 0.08 {
            ("Build-Up / Naik".to_string(), 7.2)
        } else if rel_e <= 0.80 {
            ("Calm / Aesthetic Breath".to_string(), (3.4 + rel_e * 2.0).clamp(2.5, 5.2))
        } else {
            ("Steady Groove / Action".to_string(), (5.5 + (mean_e - 0.4) * 4.5).clamp(4.8, 7.6))
        };

        let voiceover_hint: String = if subtitle_cues.is_empty() {
            String::new()
        } else {
            let joined = subtitle_cues
                .iter()
                .filter(|c| c.timeline_end > s && c.timeline_start < e)
                .map(|c| c.text.trim())
                .filter(|t| !t.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            joined.chars().take(90).collect()
        };

        slots.push(AudioVibeSlot {
            slot_index: i,
            timeline_start: s,
            timeline_end: e,
            duration: (slot_dur * 1000.0).round() / 1000.0,
            energy: (mean_e * 1000.0).round() / 1000.0,
            onset_density: (onset_density * 100.0).round() / 100.0,
            target_energy_score: (target_energy_score * 10.0).round() / 10.0,
            vibe_mood,
            voiceover_hint,
        });
    }

    AudioVibeProfile {
        estimated_bpm,
        tempo_class,
        overall_vibe,
        avg_energy: (avg_energy * 1000.0).round() / 1000.0,
        dynamic_range: (dynamic_range * 1000.0).round() / 1000.0,
        recommended_clips,
        audio_duration: dur,
        slots,
        sync_beats,
    }
}

fn detect_video_scenes(
    ffmpeg_bin: &Path,
    cache_root: &Path,
    video: &RawVideoInput,
    max_scenes: usize,
    cancel: &CancelToken,
) -> Result<Vec<DetectedScene>, String> {
    if cancel.is_cancelled() {
        return Err("Proses Auto-Generate dibatalkan.".to_string());
    }
    let scene_dir = cache_root.join(&video.id);
    if scene_dir.exists() {
        let _ = fs::remove_dir_all(&scene_dir);
    }
    fs::create_dir_all(&scene_dir).map_err(|e| format!("Gagal membuat folder scene: {e}"))?;

    let video_path = PathBuf::from(&video.path);
    let timelines = compute_video_timelines(ffmpeg_bin, &video_path, video.duration, Some(cancel));
    if cancel.is_cancelled() {
        return Err("Proses Auto-Generate dibatalkan.".to_string());
    }

    let raw_scene_cuts = &timelines.scene_cuts;

    let safe_min_t = if video.duration > 10.0 { 0.45 } else { 0.20 };
    let safe_max_t = if video.duration > 12.0 {
        (video.duration - 2.2).max(safe_min_t + 1.0)
    } else {
        (video.duration - 0.9).max(safe_min_t + 0.6)
    };

    let shot_end_from_cuts = |s_t: f64| -> f64 {
        let hard_end = (video.duration - 0.05).max(s_t + 0.40).min(video.duration);
        let next_cut = raw_scene_cuts
            .iter()
            .copied()
            .find(|&ct| ct > s_t + 0.65)
            .unwrap_or(hard_end);
        (next_cut - 0.12)
            .min(hard_end)
            .max((s_t + 0.75).min(hard_end))
    };

    let mut clean_times: Vec<f64> = Vec::new();
    clean_times.push(safe_min_t);

    for &raw_t in raw_scene_cuts {
        let settled_t = (raw_t + 0.16).min(safe_max_t);
        if settled_t >= safe_min_t && settled_t <= safe_max_t {
            let too_close = clean_times.iter().any(|&prev| (settled_t - prev).abs() < 2.0);
            if !too_close {
                clean_times.push(settled_t);
            }
        }
    }

    let n_secs = timelines
        .visual
        .motion_jump
        .len()
        .max(timelines.audio.loudness_jump.len());
    let mut peak_candidates: Vec<(f64, f64)> = Vec::with_capacity(n_secs);
    for sec_i in 0..n_secs {
        let t = (sec_i as f64 - 0.8).clamp(safe_min_t, safe_max_t);
        if t < safe_min_t || t > safe_max_t {
            continue;
        }
        let aj = timelines.audio.loudness_jump.get(sec_i).copied().unwrap_or(0.0);
        let ae = timelines.audio.excite_2_4k.get(sec_i).copied().unwrap_or(0.0);
        let mv = timelines.visual.motion_jump.get(sec_i).copied().unwrap_or(0.0);
        let combined = if timelines.audio.has_audio {
            0.42 * aj + 0.23 * ae + 0.35 * mv
        } else {
            mv
        };
        if combined >= 0.45 {
            let aligned_t = raw_scene_cuts
                .iter()
                .rev()
                .copied()
                .find(|&ct| ct <= t && t - ct <= 1.2)
                .map(|ct| (ct + 0.16).min(safe_max_t))
                .unwrap_or(t);
            peak_candidates.push((combined, aligned_t));
        }
    }
    peak_candidates.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    for &(_val, pt) in peak_candidates.iter().take(max_scenes * 2) {
        if !clean_times.iter().any(|&prev| (pt - prev).abs() < 2.2) {
            clean_times.push(pt);
        }
    }

    if clean_times.len() < max_scenes.max(3) && video.duration > 3.5 {
        let target = max_scenes.max(4);
        let span = (safe_max_t - safe_min_t).max(0.8);
        let step = span / target as f64;
        for i in 0..target {
            let t = (safe_min_t + i as f64 * step).min(safe_max_t);
            if !clean_times.iter().any(|&prev| (t - prev).abs() < 1.6) {
                clean_times.push(t);
            }
        }
    }

    let sample_cap = max_scenes.max(3);
    if clean_times.len() > sample_cap {
        let mut ranked_times: Vec<(f64, f64, usize)> = clean_times
            .iter()
            .map(|&t| {
                let s_end = shot_end_from_cuts(t);
                let shot_len = (s_end - t).max(0.5);
                let shot_quality = if shot_len < 1.35 {
                    0.65
                } else if shot_len < 1.8 {
                    0.85
                } else {
                    1.0
                };
                let s = pre_score_timestamp(&timelines, t, s_end.min(t + 5.0), video.duration)
                    * shot_quality;
                let num_zones = sample_cap.clamp(2, 4);
                let zone_len = (video.duration / num_zones as f64).max(1.0);
                let zone = ((t / zone_len).floor() as usize).min(num_zones - 1);
                (s, t, zone)
            })
            .collect();
        ranked_times.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

        let mut selected: Vec<f64> = Vec::with_capacity(sample_cap);
        let num_zones = sample_cap.clamp(2, 4);
        for z in 0..num_zones {
            if selected.len() >= sample_cap {
                break;
            }
            if let Some(&(_sc, t, _)) = ranked_times
                .iter()
                .find(|&&(_sc, ct, cz)| cz == z && !selected.iter().any(|&st| (ct - st).abs() < 2.0))
            {
                selected.push(t);
            }
        }
        for &(sc, t, _) in &ranked_times {
            if selected.len() >= sample_cap {
                break;
            }
            if selected.len() >= 2 && sc < 0.28 {
                continue;
            }
            if !selected.iter().any(|&st| (t - st).abs() < 2.0) {
                selected.push(t);
            }
        }
        clean_times = selected;
    }

    clean_times.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));

    let mut scenes = Vec::new();
    for (idx, &start_t) in clean_times.iter().enumerate() {
        if cancel.is_cancelled() {
            return Err("Proses Auto-Generate dibatalkan.".to_string());
        }
        let real_avail = (video.duration - start_t - 0.04).max(0.0);
        if real_avail < 0.75 && video.duration >= 1.2 {
            continue;
        }
        let shot_end = shot_end_from_cuts(start_t);
        let raw_span = (shot_end - start_t).min(real_avail);
        let max_duration = if real_avail < 0.85 {
            real_avail.clamp(0.40, 0.85)
        } else {
            raw_span.clamp(0.85, 12.0).min(real_avail)
        };
        let end_t = (start_t + max_duration).min(video.duration);

        let (aud_j, _) = if timelines.audio.has_audio {
            window_top_quarter_score(&timelines.audio.loudness_jump, start_t, end_t)
        } else {
            (0.0, start_t)
        };
        let (aud_e, _) = if timelines.audio.has_audio {
            window_top_quarter_score(&timelines.audio.excite_2_4k, start_t, end_t)
        } else {
            (0.0, start_t)
        };
        let (motion_v, _) = if timelines.visual.has_visual {
            window_top_quarter_score(&timelines.visual.motion_jump, start_t, end_t)
        } else {
            (0.3, start_t)
        };
        let (clarity_v, _) = if timelines.visual.has_visual {
            window_top_quarter_score(&timelines.visual.clarity_score, start_t, end_t)
        } else {
            (0.5, start_t)
        };

        let frame_path = scene_dir.join(format!("seg_{idx:02}.jpg"));
        let strip_path = scene_dir.join(format!("seg_{idx:02}_strip.jpg"));
        let want_strip = max_duration >= 1.15;
        let (usable, has_strip) = extract_scene_visual_assets(
            ffmpeg_bin,
            &video_path,
            start_t,
            max_duration,
            &frame_path,
            if want_strip { Some(&strip_path) } else { None },
        );
        if usable {
            let vision_strip_path = if has_strip {
                strip_path
            } else {
                frame_path.clone()
            };
            scenes.push(DetectedScene {
                segment_id: format!("{}__seg_{idx}", video.id),
                video_id: video.id.clone(),
                video_name: video.name.clone(),
                source_path: video.path.clone(),
                frame_path,
                vision_strip_path,
                source_start: (start_t * 1000.0).round() / 1000.0,
                max_duration: (max_duration * 1000.0).round() / 1000.0,
                source_duration: video.duration,
                aud_j,
                aud_e,
                motion_v,
                clarity_v,
                has_audio: timelines.audio.has_audio,
            });
        }
        if scenes.len() >= max_scenes {
            break;
        }
    }

    if scenes.is_empty() && video.duration > 0.3 {
        let best_sec = timelines
            .visual
            .clarity_score
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(std::cmp::Ordering::Equal))
            .map(|(sec, _)| sec as f64)
            .unwrap_or(video.duration * 0.35);
        let start_t = best_sec.clamp(0.05, (video.duration - 0.75).max(0.0));
        let real_avail = (video.duration - start_t - 0.04).max(0.35);
        let shot_end = shot_end_from_cuts(start_t);
        let max_duration = (shot_end - start_t).min(real_avail).clamp(0.35, 12.0);
        let frame_path = scene_dir.join("seg_00.jpg");
        if generate_vision_frame(ffmpeg_bin, &video_path, start_t, &frame_path).is_ok()
            && frame_path.exists()
        {
            let vision_strip_path = frame_path.clone();
            scenes.push(DetectedScene {
                segment_id: format!("{}__seg_0", video.id),
                video_id: video.id.clone(),
                video_name: video.name.clone(),
                source_path: video.path.clone(),
                frame_path,
                vision_strip_path,
                source_start: (start_t * 1000.0).round() / 1000.0,
                max_duration: (max_duration * 1000.0).round() / 1000.0,
                source_duration: video.duration,
                aud_j: 0.0,
                aud_e: 0.0,
                motion_v: 0.3,
                clarity_v: 0.5,
                has_audio: timelines.audio.has_audio,
            });
        }
    }

    Ok(scenes)
}

fn clip_source_limit(clip: &TimelineClip) -> f64 {
    if clip.source_duration > 0.1 {
        (clip.source_duration - clip.source_start - 0.04).max(0.45)
    } else {
        clip.max_duration.max(0.45)
    }
}

fn lock_clip_timeline_positions(clips: &mut [TimelineClip], audio_duration: f64) {
    if clips.is_empty() {
        return;
    }
    let count = clips.len();
    let mut cursor = 0.0_f64;

    for i in 0..count {
        let dur = if i + 1 == count && audio_duration > 0.0 {
            (audio_duration - cursor).max(0.4)
        } else {
            (clips[i].duration * 1000.0).round() / 1000.0
        };
        clips[i].duration = dur;
        clips[i].timeline_start = (cursor * 1000.0).round() / 1000.0;
        cursor += dur;
        clips[i].timeline_end = if i + 1 == count && audio_duration > 0.0 {
            audio_duration
        } else {
            (cursor * 1000.0).round() / 1000.0
        };
    }
}

fn make_timeline_clip_from_scene(
    a: &AnalyzedScene,
    role: String,
    label: String,
    source_start: f64,
    target_duration: f64,
) -> TimelineClip {
    let clamped_start = if a.scene.source_duration > 0.8 {
        source_start.clamp(0.0, (a.scene.source_duration - 0.5).max(0.0))
    } else {
        source_start.max(0.0)
    };
    let hard_avail = if a.scene.source_duration > 0.1 {
        (a.scene.source_duration - clamped_start - 0.04).max(0.45)
    } else {
        a.scene.max_duration.max(0.45)
    };
    let max_dur = a.scene.max_duration.min(hard_avail).max(0.45);
    let min_clip = 0.8_f64.min(max_dur);
    let auto_pan_x =
        ((((a.focus_x_pct - 50.0) / 50.0).clamp(-0.75, 0.75)) * 100.0).round() / 100.0;
    TimelineClip {
        id: Uuid::new_v4().to_string(),
        video_id: a.scene.video_id.clone(),
        video_name: a.scene.video_name.clone(),
        source_path: a.scene.source_path.clone(),
        thumbnail_path: a.scene.frame_path.to_string_lossy().to_string(),
        role,
        label,
        action_description: a.action_description.clone(),
        visual_score: a.visual_score,
        hook_potential: a.hook_potential,
        energy_score: a.energy_score,
        clip_score: a.clip_score,
        signal_tags: a.signal_tags.clone(),
        vibe_tag: a.vibe_tag.clone(),
        source_start: (clamped_start * 1000.0).round() / 1000.0,
        source_duration: a.scene.source_duration,
        duration: target_duration.clamp(min_clip, max_dur),
        max_duration: max_dur,
        timeline_start: 0.0,
        timeline_end: 0.0,
        speed: Some(1.0),
        volume: Some(1.0),
        muted: Some(true),
        flip_h: Some(false),
        rotation: Some(0),
        zoom: Some(1.0),
        pan_x: Some(auto_pan_x),
        pan_y: Some(0.0),
        color_preset: Some("none".to_string()),
        transition_in: None,
        transition_duration: None,
    }
}

fn sync_clips_to_audio_duration(
    picks: &[crate::ollama_manager::StorylineClipPick],
    analyzed_map: &HashMap<String, &AnalyzedScene>,
    all_analyzed: &[AnalyzedScene],
    vibe_profile: &AudioVibeProfile,
    audio_duration: f64,
) -> Vec<TimelineClip> {
    let mut selected: Vec<TimelineClip> = Vec::new();
    let mut used_ids: HashSet<String> = HashSet::new();

    let ideal_avg = (audio_duration / vibe_profile.recommended_clips.max(1) as f64).max(1.2);
    let soft_pick_cap = (ideal_avg * 1.85).clamp(3.8, 7.5);
    for pick in picks {
        if let Some(a) = analyzed_map.get(&pick.segment_id) {
            used_ids.insert(pick.segment_id.clone());
            selected.push(make_timeline_clip_from_scene(
                a,
                pick.role.clone(),
                pick.label.clone(),
                a.scene.source_start,
                pick.target_duration.min(soft_pick_cap),
            ));
        }
    }

    let mut all_video_ids: Vec<String> = Vec::new();
    for a in all_analyzed {
        if !all_video_ids.contains(&a.scene.video_id) {
            all_video_ids.push(a.scene.video_id.clone());
        }
    }

    for vid in &all_video_ids {
        if selected.iter().any(|c| &c.video_id == vid) {
            continue;
        }
        let Some(best_scene) = all_analyzed
            .iter()
            .filter(|a| &a.scene.video_id == vid)
            .max_by(|a, b| {
                a.clip_score
                    .partial_cmp(&b.clip_score)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
        else {
            continue;
        };
        let mut vid_counts: HashMap<String, usize> = HashMap::new();
        for c in &selected {
            *vid_counts.entry(c.video_id.clone()).or_insert(0) += 1;
        }
        let mut replace_idx: Option<usize> = None;
        let mut best_prio = f64::NEG_INFINITY;
        for (idx, c) in selected.iter().enumerate() {
            let cnt = vid_counts.get(&c.video_id).copied().unwrap_or(1);
            if cnt >= 2 {
                let mid_bonus = if idx > 0 && idx + 1 < selected.len() { 40.0 } else { 0.0 };
                let prio = (cnt as f64) * 18.0 + mid_bonus - c.clip_score;
                if prio > best_prio {
                    best_prio = prio;
                    replace_idx = Some(idx);
                }
            }
        }
        used_ids.insert(best_scene.scene.segment_id.clone());
        if let Some(ri) = replace_idx {
            let role = selected[ri].role.clone();
            let slot_dur = selected[ri].duration;
            selected[ri] = make_timeline_clip_from_scene(
                best_scene,
                role,
                best_scene.short_tag.clone(),
                best_scene.scene.source_start,
                slot_dur,
            );
        } else {
            let insert_pos = if selected.len() >= 2 {
                selected.len() - 1
            } else {
                selected.len()
            };
            selected.insert(
                insert_pos,
                make_timeline_clip_from_scene(
                    best_scene,
                    "BODY".to_string(),
                    best_scene.short_tag.clone(),
                    best_scene.scene.source_start,
                    2.4,
                ),
            );
        }
    }

    let mut extras: Vec<&AnalyzedScene> = all_analyzed
        .iter()
        .filter(|a| !used_ids.contains(&a.scene.segment_id))
        .collect();
    shuffle_slice(&mut extras);

    let mut capacity: f64 = selected.iter().map(|c| c.max_duration).sum();
    let target_clip_floor = vibe_profile.recommended_clips.min(all_analyzed.len()).min(48);

    while (capacity + 0.05 < audio_duration || selected.len() < target_clip_floor)
        && !extras.is_empty()
        && selected.len() < 48
    {
        let slot_idx = selected.len().min(vibe_profile.slots.len().saturating_sub(1));
        let target_e = vibe_profile
            .slots
            .get(slot_idx)
            .map(|s| s.target_energy_score)
            .unwrap_or(6.0);
        let insert_pos = if selected.len() >= 2 {
            selected.len() - 1
        } else {
            selected.len()
        };
        let prev_vid = if insert_pos > 0 {
            selected.get(insert_pos - 1).map(|c| c.video_id.as_str())
        } else {
            None
        };
        let next_vid = selected.get(insert_pos).map(|c| c.video_id.as_str());
        let mut vid_counts: HashMap<&str, usize> = HashMap::new();
        for c in &selected {
            *vid_counts.entry(c.video_id.as_str()).or_insert(0) += 1;
        }

        let mut best_idx = 0usize;
        let mut best_score = f64::NEG_INFINITY;
        for (ei, cand) in extras.iter().enumerate() {
            let vibe_fit = 10.0 - (cand.energy_score - target_e).abs() * 1.1;
            let vc = vid_counts.get(cand.scene.video_id.as_str()).copied().unwrap_or(0);
            let usage_bias = if vc == 0 { 28.0 } else { -(vc as f64) * 7.5 };
            let same_adj = prev_vid == Some(cand.scene.video_id.as_str())
                || next_vid == Some(cand.scene.video_id.as_str());
            let same_penalty = if same_adj { -18.0 } else { 3.0 };
            let jitter = (next_random_unit() - 0.5) * 0.6;
            let s = vibe_fit
                + cand.clip_score * 0.12
                + cand.visual_score * 0.35
                + usage_bias
                + same_penalty
                + jitter;
            if s > best_score {
                best_score = s;
                best_idx = ei;
            }
        }

        let extra = extras.remove(best_idx);
        let slot_dur = vibe_profile
            .slots
            .get(slot_idx)
            .map(|s| s.duration)
            .unwrap_or(2.6);
        let clip = make_timeline_clip_from_scene(
            extra,
            "BODY".to_string(),
            extra.short_tag.clone(),
            extra.scene.source_start,
            slot_dur,
        );
        capacity += clip.max_duration;
        selected.insert(insert_pos, clip);
    }

    let mut cycle_guard = 0usize;
    while capacity + 0.05 < audio_duration
        && !all_analyzed.is_empty()
        && selected.len() < 64
        && cycle_guard < 48
    {
        cycle_guard += 1;
        let insert_pos = if selected.len() >= 2 {
            selected.len() - 1
        } else {
            selected.len()
        };
        let prev_vid = if insert_pos > 0 {
            selected.get(insert_pos - 1).map(|c| c.video_id.as_str())
        } else {
            None
        };
        let next_vid = selected.get(insert_pos).map(|c| c.video_id.as_str());
        let mut vid_counts: HashMap<&str, usize> = HashMap::new();
        for c in &selected {
            *vid_counts.entry(c.video_id.as_str()).or_insert(0) += 1;
        }

        let mut best_cand: Option<&AnalyzedScene> = None;
        let mut best_score = f64::NEG_INFINITY;
        for cand in all_analyzed {
            let vc = vid_counts.get(cand.scene.video_id.as_str()).copied().unwrap_or(0);
            let same_adj = prev_vid == Some(cand.scene.video_id.as_str())
                || next_vid == Some(cand.scene.video_id.as_str());
            let adj_pen = if same_adj && all_video_ids.len() >= 2 {
                -24.0
            } else {
                2.0
            };
            let len_bonus = cand.scene.source_duration.min(10.0) * 0.35;
            let jitter = (next_random_unit() - 0.5) * 0.8;
            let s = cand.clip_score * 0.14 + len_bonus - (vc as f64) * 9.0 + adj_pen + jitter;
            if s > best_score {
                best_score = s;
                best_cand = Some(cand);
            }
        }

        let Some(chosen) = best_cand else {
            break;
        };
        let existing_same = selected
            .iter()
            .filter(|c| c.video_id == chosen.scene.video_id)
            .count();
        let shift_step = 1.45 * ((existing_same as f64) % 4.0);
        let alt_start = if chosen.scene.source_duration > chosen.scene.source_start + shift_step + 1.4 {
            chosen.scene.source_start + shift_step
        } else if chosen.scene.source_duration > 2.6 && shift_step > 0.2 {
            (shift_step * 0.7).min((chosen.scene.source_duration - 1.3).max(0.0))
        } else {
            chosen.scene.source_start
        };
        let clip = make_timeline_clip_from_scene(
            chosen,
            "BODY".to_string(),
            chosen.short_tag.clone(),
            alt_start,
            2.4,
        );
        capacity += clip.max_duration;
        selected.insert(insert_pos, clip);
    }

    if selected.is_empty() {
        return selected;
    }

    let current_sum: f64 = selected.iter().map(|c| c.duration).sum();
    if current_sum > 0.0 {
        let ratio = audio_duration / current_sum;
        for clip in &mut selected {
            let cap = clip.max_duration.min(clip_source_limit(clip));
            let min_dur = 0.8_f64.min(cap);
            let scaled = clip.duration * ratio;
            clip.duration = scaled.clamp(min_dur, cap);
        }
    }

    for _ in 0..10 {
        let sum: f64 = selected.iter().map(|c| c.duration).sum();
        let diff = audio_duration - sum;
        if diff.abs() < 0.002 {
            break;
        }
        if diff > 0.0 {
            let slack: f64 = selected
                .iter()
                .map(|c| {
                    let cap = c.max_duration.min(clip_source_limit(c));
                    (cap - c.duration).max(0.0)
                })
                .sum();
            if slack > 0.001 {
                for clip in &mut selected {
                    let cap = clip.max_duration.min(clip_source_limit(clip));
                    let avail = (cap - clip.duration).max(0.0);
                    clip.duration += diff * (avail / slack);
                }
                continue;
            }
            let raw_slack: f64 = selected
                .iter()
                .map(|c| (clip_source_limit(c) - c.duration).max(0.0))
                .sum();
            if raw_slack > 0.001 {
                for clip in &mut selected {
                    let raw_cap = clip_source_limit(clip);
                    let avail = (raw_cap - clip.duration).max(0.0);
                    let add = diff * (avail / raw_slack);
                    clip.duration += add;
                    clip.max_duration = clip.max_duration.max(clip.duration).min(raw_cap);
                }
                continue;
            }
            break;
        } else {
            let reducible: f64 = selected
                .iter()
                .map(|c| (c.duration - 0.75).max(0.0))
                .sum();
            if reducible <= 0.001 {
                let factor = audio_duration / sum.max(0.1);
                for clip in &mut selected {
                    clip.duration *= factor;
                }
                break;
            }
            for clip in &mut selected {
                let avail = (clip.duration - 0.75).max(0.0);
                clip.duration += diff * (avail / reducible);
            }
        }
    }

    if selected.len() >= 3 {
        if let Some(first) = selected.first_mut() {
            first.role = "HOOK".to_string();
        }
        let slen = selected.len();
        for (idx, clip) in selected.iter_mut().enumerate() {
            if idx > 0 && idx + 1 < slen {
                clip.role = "BODY".to_string();
            }
        }
        if let Some(last) = selected.last_mut() {
            last.role = "OUTRO".to_string();
        }
    }

    lock_clip_timeline_positions(&mut selected, audio_duration);
    selected
}

fn apply_beat_sync(
    clips: &mut [TimelineClip],
    beat_times: &[f64],
    audio_duration: f64,
) {
    if clips.len() < 2 || beat_times.is_empty() || audio_duration <= 0.5 {
        lock_clip_timeline_positions(clips, audio_duration);
        return;
    }

    let mut cursor = 0.0_f64;
    let count = clips.len();
    let min_dur = if (count as f64) * 1.15 <= audio_duration {
        1.15
    } else {
        0.75
    };
    for i in 0..count - 1 {
        let cap_i = clips[i].max_duration.min(clip_source_limit(&clips[i]));
        let cap_next = clips[i + 1].max_duration.min(clip_source_limit(&clips[i + 1]));
        let nominal_end = cursor + clips[i].duration;
        let min_delta = (min_dur - clips[i].duration).max(clips[i + 1].duration - cap_next);
        let max_delta = (cap_i - clips[i].duration).min(clips[i + 1].duration - min_dur);
        let min_end = (cursor + clips[i].duration + min_delta).max(cursor + min_dur);
        let max_end = (cursor + clips[i].duration + max_delta).min(audio_duration - (count - 1 - i) as f64 * min_dur);

        let snapped_end = if min_end <= max_end {
            let mut best_beat: Option<f64> = None;
            let mut best_dist = 0.55_f64;
            for &b in beat_times {
                if b >= min_end && b <= max_end {
                    let d = (b - nominal_end).abs();
                    if d < best_dist {
                        best_dist = d;
                        best_beat = Some(b);
                    }
                }
            }
            best_beat.unwrap_or(nominal_end).clamp(min_end, max_end)
        } else {
            let safe_lo = (cursor + clips[i].duration + clips[i + 1].duration - cap_next)
                .max(cursor + 0.5);
            let safe_hi = (cursor + cap_i).min(audio_duration - (count - 1 - i) as f64 * 0.5);
            if safe_lo <= safe_hi {
                nominal_end.clamp(safe_lo, safe_hi)
            } else {
                nominal_end.clamp(cursor + 0.5, safe_hi.max(cursor + 0.5))
            }
        };

        let new_dur = (snapped_end - cursor).max(0.5).min(cap_i);
        let delta = new_dur - clips[i].duration;
        clips[i].duration = new_dur;
        clips[i + 1].duration = (clips[i + 1].duration - delta).max(0.5).min(cap_next);
        cursor += new_dur;
    }

    for _ in 0..6 {
        let sum: f64 = clips.iter().map(|c| c.duration).sum();
        let diff = audio_duration - sum;
        if diff.abs() <= 0.002 {
            break;
        }
        if diff > 0.0 {
            let slack: f64 = clips
                .iter()
                .map(|c| {
                    let cap = c.max_duration.min(clip_source_limit(c));
                    (cap - c.duration).max(0.0)
                })
                .sum();
            if slack <= 0.001 {
                break;
            }
            for c in clips.iter_mut() {
                let cap = c.max_duration.min(clip_source_limit(c));
                let avail = (cap - c.duration).max(0.0);
                c.duration += diff * (avail / slack);
            }
        } else {
            let reducible: f64 = clips.iter().map(|c| (c.duration - 0.5).max(0.0)).sum();
            if reducible <= 0.001 {
                break;
            }
            for c in clips.iter_mut() {
                let avail = (c.duration - 0.5).max(0.0);
                c.duration += diff * (avail / reducible);
            }
        }
    }

    lock_clip_timeline_positions(clips, audio_duration);
}

#[tauri::command]
pub fn snap_timeline_to_beats(
    mut clips: Vec<TimelineClip>,
    beat_times: Vec<f64>,
    audio_duration: f64,
) -> Result<Vec<TimelineClip>, String> {
    if clips.is_empty() {
        return Ok(clips);
    }
    apply_beat_sync(&mut clips, &beat_times, audio_duration);
    Ok(clips)
}

#[tauri::command]
pub fn save_project_file(path: String, contents: String) -> Result<(), String> {
    fs::write(&path, contents).map_err(|e| format!("Gagal menyimpan file proyek: {e}"))
}

#[tauri::command]
pub fn load_project_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("Gagal membaca file proyek: {e}"))
}

#[tauri::command]
pub fn rebalance_timeline_clips(
    mut clips: Vec<TimelineClip>,
    audio_duration: f64,
) -> Result<Vec<TimelineClip>, String> {
    if clips.is_empty() {
        return Ok(clips);
    }

    if audio_duration > 0.0 {
        for _ in 0..6 {
            let sum: f64 = clips.iter().map(|c| c.duration.max(0.5)).sum();
            let diff = audio_duration - sum;
            if diff.abs() <= 0.002 {
                break;
            }
            if diff > 0.0 {
                let slack: f64 = clips
                    .iter()
                    .map(|c| {
                        let cap = c.max_duration.min(clip_source_limit(c));
                        (cap - c.duration).max(0.0)
                    })
                    .sum();
                if slack > 0.002 {
                    for clip in &mut clips {
                        let cap = clip.max_duration.min(clip_source_limit(clip));
                        let avail = (cap - clip.duration).max(0.0);
                        clip.duration += diff * (avail / slack);
                    }
                } else if sum > 0.0 {
                    let ratio = audio_duration / sum;
                    for clip in &mut clips {
                        clip.duration = (clip.duration * ratio).max(0.5);
                    }
                    break;
                }
            } else {
                let reducible: f64 = clips.iter().map(|c| (c.duration - 0.5).max(0.0)).sum();
                if reducible > 0.002 {
                    for clip in &mut clips {
                        let avail = (clip.duration - 0.5).max(0.0);
                        clip.duration += diff * (avail / reducible);
                    }
                } else if sum > 0.0 {
                    let ratio = audio_duration / sum;
                    for clip in &mut clips {
                        clip.duration = (clip.duration * ratio).max(0.4);
                    }
                    break;
                }
            }
        }
    }

    lock_clip_timeline_positions(&mut clips, audio_duration);
    Ok(clips)
}

fn vision_cache_hash(
    source_path: &str,
    source_start: f64,
    provider_scope: &str,
    vision_model: &str,
    director_rules: &str,
) -> String {
    let (file_len, mod_ms) = fs::metadata(source_path)
        .map(|m| {
            let ms = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis())
                .unwrap_or(0);
            (m.len(), ms)
        })
        .unwrap_or((0, 0));
    let key_str = format!(
        "{source_path}|{file_len}|{mod_ms}|{:.1}|{provider_scope}|{vision_model}|{director_rules}|v4",
        source_start
    );
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in key_str.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn load_cached_vision_result(cache_dir: &Path, key: &str) -> Option<VisionAnalysisResult> {
    let p = cache_dir.join(format!("{key}.json"));
    let raw = fs::read_to_string(p).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_cached_vision_result(cache_dir: &Path, key: &str, res: &VisionAnalysisResult) {
    let p = cache_dir.join(format!("{key}.json"));
    if let Ok(json) = serde_json::to_string(res) {
        let _ = fs::write(p, json);
    }
}

#[tauri::command]
pub async fn auto_generate_cut(
    app: AppHandle,
    state: State<'_, AppState>,
    request: AutoCutRequest,
) -> Result<AutoCutResponse, String> {
    if request.videos.is_empty() {
        return Err("Tambahkan minimal 1 video mentah terlebih dahulu.".to_string());
    }
    if request.audio_duration <= 0.5 {
        return Err("Unggah Master Audio terlebih dahulu agar durasi terkunci presisi.".to_string());
    }
    if request.vision_model.trim().is_empty() || request.director_model.trim().is_empty() {
        return Err("Pilih Vision Model dan Storyline Director Model terlebih dahulu.".to_string());
    }

    let cancel_tok = create_cancel_token(&state, &state.cancel_auto_cut);

    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let storage_root = get_storage_root(&app, &state)?;
    let scenes_root = storage_root.join("cache").join("scenes");
    let vision_cache_root = storage_root.join("cache").join("vision");
    fs::create_dir_all(&scenes_root).map_err(|e| format!("Gagal membuat folder scenes: {e}"))?;
    let _ = fs::create_dir_all(&vision_cache_root);

    let _ = app.emit(
        "auto-cut-progress",
        AutoCutProgressEvent {
            stage: "scenes".to_string(),
            video_id: None,
            message: format!(
                "Mendeteksi adegan secara paralel pada {} video...",
                request.videos.len()
            ),
            percent: 10.0,
            done: false,
        },
    );

    let max_scenes_per_video = if request.videos.len() <= 2 {
        6
    } else if request.videos.len() <= 4 {
        4
    } else if request.videos.len() <= 8 {
        3
    } else {
        2
    };
    let semaphore = std::sync::Arc::new(tokio::sync::Semaphore::new(3));

    let scene_tasks = request.videos.iter().map(|video| {
        let ff_clone = ffmpeg_bin.clone();
        let root_clone = scenes_root.clone();
        let vid_clone = video.clone();
        let app_clone = app.clone();
        let sem_clone = semaphore.clone();
        let cancel_clone = cancel_tok.clone();
        async move {
            if cancel_clone.is_cancelled() {
                return Err("Proses Auto-Generate dibatalkan.".to_string());
            }
            let _permit = sem_clone
                .acquire_owned()
                .await
                .map_err(|e| format!("Semaphore error: {e}"))?;
            if cancel_clone.is_cancelled() {
                return Err("Proses Auto-Generate dibatalkan.".to_string());
            }
            let _ = app_clone.emit(
                "auto-cut-progress",
                AutoCutProgressEvent {
                    stage: "scenes".to_string(),
                    video_id: Some(vid_clone.id.clone()),
                    message: format!("Mendeteksi adegan pada {}...", vid_clone.name),
                    percent: 14.0,
                    done: false,
                },
            );
            let res = tokio::task::spawn_blocking(move || {
                detect_video_scenes(&ff_clone, &root_clone, &vid_clone, max_scenes_per_video, &cancel_clone)
            })
            .await
            .map_err(|e| format!("Thread scene detection gagal: {e}"))?;
            res.map(|scenes| (video.id.clone(), scenes))
        }
    });

    let scene_results = tokio::select! {
        _ = cancel_tok.cancelled() => {
            return Err("Proses Auto-Generate dibatalkan.".to_string());
        }
        res = join_all(scene_tasks) => res,
    };
    if cancel_tok.is_cancelled() {
        return Err("Proses Auto-Generate dibatalkan.".to_string());
    }

    let mut all_detected: Vec<DetectedScene> = Vec::new();
    let mut video_scene_counts: HashMap<String, usize> = HashMap::new();
    for res in scene_results {
        let (vid_id, detected) = res?;
        video_scene_counts.insert(vid_id, detected.len());
        all_detected.extend(detected);
    }

    if all_detected.is_empty() {
        return Err("Tidak ada frame adegan layak pakai yang terdeteksi (frame gelap/logo otomatis dilewati).".to_string());
    }

    let use_vision_openai = is_vision_openai(request.ai_config.as_ref());
    let use_director_openai = is_director_openai(request.ai_config.as_ref());
    let vision_scope = if use_vision_openai {
        normalize_openai_base_url(&request.ai_config.as_ref().unwrap().base_url)
    } else {
        "ollama".to_string()
    };

    if (!use_vision_openai || !use_director_openai) && !is_ollama_api_online().await {
        if let Some(ollama_bin) = resolve_ollama_binary(&storage_root) {
            let models_dir = storage_root.join("ollama-models");
            let _ = ensure_ollama_daemon_running(Some(&app), &ollama_bin, &models_dir, &state).await;
        }
    }

    let ollama_http_client = if !use_vision_openai || !use_director_openai {
        Some(
            reqwest::Client::builder()
                .no_proxy()
                .connect_timeout(Duration::from_secs(15))
                .timeout(Duration::from_secs(600))
                .build()
                .map_err(|e| format!("HTTP client error: {e}"))?,
        )
    } else {
        None
    };

    let openai_http_client = if use_vision_openai || use_director_openai {
        let base = normalize_openai_base_url(&request.ai_config.as_ref().unwrap().base_url);
        Some(build_openai_http_client(&base, 240)?)
    } else {
        None
    };

    let vision_client = if use_vision_openai {
        openai_http_client.clone().unwrap()
    } else {
        ollama_http_client.clone().unwrap()
    };
    let director_client = if use_director_openai {
        openai_http_client.unwrap()
    } else {
        ollama_http_client.unwrap()
    };

    let total_scenes = all_detected.len();
    let mut analyzed: Vec<AnalyzedScene> = Vec::with_capacity(total_scenes);
    let mut fallback_scenes: Vec<AnalyzedScene> = Vec::new();
    let mut success_count: usize = 0;
    let mut last_error: Option<String> = None;
    let mut used_vision_api = false;
    let mut pending_scenes: Vec<(usize, DetectedScene, String)> = Vec::new();

    for (idx, scene) in all_detected.into_iter().enumerate() {
        if cancel_tok.is_cancelled() {
            return Err("Proses Auto-Generate dibatalkan.".to_string());
        }

        let cache_key = vision_cache_hash(
            &scene.source_path,
            scene.source_start,
            &vision_scope,
            &request.vision_model,
            &request.director_rules,
        );
        if let Some(cached_vision) = load_cached_vision_result(&vision_cache_root, &cache_key) {
            success_count += 1;
            let pct = 25.0 + (((idx + 1) as f64 / total_scenes as f64) * 58.0);
            let _ = app.emit(
                "auto-cut-progress",
                AutoCutProgressEvent {
                    stage: "vision".to_string(),
                    video_id: Some(scene.video_id.clone()),
                    message: format!(
                        "Cache Vision AI frame {}/{} ({})...",
                        idx + 1,
                        total_scenes,
                        scene.video_name
                    ),
                    percent: pct.round(),
                    done: false,
                },
            );
            let target_vec = if cached_vision.is_usable {
                &mut analyzed
            } else {
                &mut fallback_scenes
            };
            target_vec.push(AnalyzedScene {
                scene,
                visual_score: cached_vision.visual_score,
                hook_potential: cached_vision.hook_potential,
                energy_score: cached_vision.energy_score,
                clip_score: 68.0,
                signal_tags: Vec::new(),
                vibe_tag: cached_vision.vibe_tag,
                action_description: cached_vision.action_description,
                suggested_role: cached_vision.suggested_role,
                short_tag: cached_vision.short_tag,
                shot_type: cached_vision.shot_type,
                focus_x_pct: cached_vision.focus_x_pct,
                visual_keywords: cached_vision.visual_keywords,
            });
        } else {
            pending_scenes.push((idx, scene, cache_key));
        }
    }

    if !pending_scenes.is_empty() {
        if !use_vision_openai {
            prepare_gpu_vram_for_model(&request.vision_model).await;
        }
        used_vision_api = true;
        let vision_sem = std::sync::Arc::new(tokio::sync::Semaphore::new(if use_vision_openai { 4 } else { 1 }));
        let done_counter = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(success_count));

        let vision_tasks = pending_scenes.into_iter().map(|(orig_idx, scene, cache_key)| {
            let sem_c = vision_sem.clone();
            let done_c = done_counter.clone();
            let app_c = app.clone();
            let client_c = vision_client.clone();
            let model_c = request.vision_model.clone();
            let rules_c = request.director_rules.clone();
            let cfg_c = request.ai_config.clone();
            let cancel_c = cancel_tok.clone();

            async move {
                if cancel_c.is_cancelled() {
                    return (orig_idx, scene, cache_key, Err("Proses Auto-Generate dibatalkan.".to_string()));
                }
                let Ok(_permit) = sem_c.acquire_owned().await else {
                    return (orig_idx, scene, cache_key, Err("Semaphore error".to_string()));
                };
                if cancel_c.is_cancelled() {
                    return (orig_idx, scene, cache_key, Err("Proses Auto-Generate dibatalkan.".to_string()));
                }

                let cur_step = done_c.load(std::sync::atomic::Ordering::Relaxed) + 1;
                let pct = 25.0 + (((cur_step.min(total_scenes)) as f64 / total_scenes.max(1) as f64) * 58.0);
                let status_msg = if cur_step == 1 {
                    format!(
                        "Memuat model {} & menganalisis urutan klip 1/{} ({})...",
                        model_c, total_scenes, scene.video_name
                    )
                } else {
                    format!(
                        "Vision AI menganalisis klip {}/{} ({})...",
                        cur_step.min(total_scenes),
                        total_scenes,
                        scene.video_name
                    )
                };
                let _ = app_c.emit(
                    "auto-cut-progress",
                    AutoCutProgressEvent {
                        stage: "vision".to_string(),
                        video_id: Some(scene.video_id.clone()),
                        message: status_msg,
                        percent: pct.round(),
                        done: false,
                    },
                );

                let mut vision_res = analyze_frame_vision(
                    &client_c,
                    &model_c,
                    &scene.vision_strip_path,
                    &rules_c,
                    false,
                    cfg_c.as_ref(),
                    Some(&cancel_c),
                    Some(&app_c),
                )
                .await;

                if vision_res.is_err() && !cancel_c.is_cancelled() {
                    tokio::select! {
                        _ = cancel_c.cancelled() => {
                            return (orig_idx, scene, cache_key, Err("Proses Auto-Generate dibatalkan.".to_string()));
                        }
                        _ = tokio::time::sleep(Duration::from_millis(1200)) => {}
                    }
                    vision_res = analyze_frame_vision(
                        &client_c,
                        &model_c,
                        &scene.vision_strip_path,
                        &rules_c,
                        false,
                        cfg_c.as_ref(),
                        Some(&cancel_c),
                        Some(&app_c),
                    )
                    .await;
                }

                done_c.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                (orig_idx, scene, cache_key, vision_res)
            }
        });

        let prewarm_dir_fut = async {
            if use_vision_openai && !use_director_openai {
                prewarm_ollama_model(
                    &request.director_model,
                    keep_alive_for_role(request.ai_config.as_ref()),
                )
                .await;
            }
        };

        let (mut task_results, _) = tokio::select! {
            _ = cancel_tok.cancelled() => {
                return Err("Proses Auto-Generate dibatalkan.".to_string());
            }
            res = async { tokio::join!(join_all(vision_tasks), prewarm_dir_fut) } => res,
        };

        if cancel_tok.is_cancelled() {
            return Err("Proses Auto-Generate dibatalkan.".to_string());
        }

        task_results.sort_by_key(|(orig_idx, _, _, _)| *orig_idx);

        for (proc_i, (_orig_idx, scene, cache_key, vision_res)) in task_results.into_iter().enumerate() {
            let vision = match vision_res {
                Ok(v) => {
                    success_count += 1;
                    save_cached_vision_result(&vision_cache_root, &cache_key, &v);
                    v
                }
                Err(err) => {
                    last_error = Some(err.clone());
                    if success_count == 0 && !use_vision_openai && !is_ollama_api_online().await {
                        return Err(err);
                    }
                    if success_count == 0 && proc_i >= 1 {
                        return Err(err);
                    }
                    VisionAnalysisResult {
                        visual_score: 5.8,
                        hook_potential: 5.2,
                        energy_score: 5.5,
                        vibe_tag: "dynamic".to_string(),
                        action_description: format!("Segmen visual dari {}", scene.video_name),
                        suggested_role: "BODY".to_string(),
                        short_tag: "Visual Clip".to_string(),
                        is_usable: true,
                        shot_type: "MEDIUM".to_string(),
                        focus_x_pct: 50.0,
                        visual_keywords: Vec::new(),
                    }
                }
            };

            let target_vec = if vision.is_usable {
                &mut analyzed
            } else {
                &mut fallback_scenes
            };
            target_vec.push(AnalyzedScene {
                scene,
                visual_score: vision.visual_score,
                hook_potential: vision.hook_potential,
                energy_score: vision.energy_score,
                clip_score: 68.0,
                signal_tags: Vec::new(),
                vibe_tag: vision.vibe_tag,
                action_description: vision.action_description,
                suggested_role: vision.suggested_role,
                short_tag: vision.short_tag,
                shot_type: vision.shot_type,
                focus_x_pct: vision.focus_x_pct,
                visual_keywords: vision.visual_keywords,
            });
        }
    }

    if cancel_tok.is_cancelled() {
        return Err("Proses Auto-Generate dibatalkan.".to_string());
    }

    if success_count == 0 {
        if let Some(err) = last_error {
            return Err(err);
        }
    }
    if !fallback_scenes.is_empty() {
        let mut usable_vids: HashSet<String> =
            analyzed.iter().map(|a| a.scene.video_id.clone()).collect();
        let mut missing_fb: Vec<AnalyzedScene> = Vec::new();
        for fb in &fallback_scenes {
            if !usable_vids.contains(&fb.scene.video_id) {
                missing_fb.push(fb.clone());
            }
        }
        if !missing_fb.is_empty() {
            missing_fb.sort_by(|a, b| {
                let sa = a.visual_score + a.scene.clarity_v * 3.0;
                let sb = b.visual_score + b.scene.clarity_v * 3.0;
                sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal)
            });
            for item in missing_fb {
                if usable_vids.insert(item.scene.video_id.clone()) {
                    analyzed.push(item);
                }
            }
        }
    }
    if analyzed.is_empty() && !fallback_scenes.is_empty() {
        fallback_scenes.sort_by(|a, b| {
            b.visual_score
                .partial_cmp(&a.visual_score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        analyzed.extend(fallback_scenes.into_iter().take(16));
    }
    if analyzed.is_empty() {
        return Err("Semua adegan terdeteksi sebagai layar gelap, logo, atau mengandung teks besar. Gunakan video mentah yang bersih tanpa teks/outro.".to_string());
    }

    let score_inputs: Vec<SceneScoreInput> = analyzed
        .iter()
        .map(|a| SceneScoreInput {
            video_name: a.scene.video_name.clone(),
            source_start: a.scene.source_start,
            source_duration: a.scene.source_duration,
            visual_score: a.visual_score,
            hook_potential: a.hook_potential,
            energy_score: a.energy_score,
            action_description: a.action_description.clone(),
            short_tag: a.short_tag.clone(),
            vibe_tag: a.vibe_tag.clone(),
            aud_j: a.scene.aud_j,
            aud_e: a.scene.aud_e,
            motion_v: a.scene.motion_v,
            clarity_v: a.scene.clarity_v,
            has_audio: a.scene.has_audio,
        })
        .collect();

    let scored_outputs = score_analyzed_scenes(&score_inputs, &request.director_rules);
    let mut rank_by_seg_id: HashMap<String, f64> = HashMap::with_capacity(analyzed.len());
    for (a, out) in analyzed.iter_mut().zip(scored_outputs.into_iter()) {
        a.clip_score = out.clip_score;
        a.energy_score = out.calibrated_energy;
        a.signal_tags = out.signal_tags;
        if out.focus_hits > 0 {
            a.hook_potential = (a.hook_potential + 0.5).clamp(1.0, 10.0);
        }
        rank_by_seg_id.insert(a.scene.segment_id.clone(), out.raw_rank);
    }

    if !use_director_openai {
        if !use_vision_openai && used_vision_api && request.vision_model != request.director_model {
            let _ = app.emit(
                "auto-cut-progress",
                AutoCutProgressEvent {
                    stage: "director".to_string(),
                    video_id: None,
                    message: format!(
                        "Mengosongkan VRAM {} sebelum memuat {}...",
                        request.vision_model, request.director_model
                    ),
                    percent: 85.0,
                    done: false,
                },
            );
        }
        prepare_gpu_vram_for_model(&request.director_model).await;
    }

    let ff_vibe = ffmpeg_bin.clone();
    let audio_path_vibe = request.audio_path.clone();
    let beats_vibe = request.beat_times.clone().unwrap_or_default();
    let audio_dur_vibe = request.audio_duration;
    let cand_count_vibe = analyzed.len();
    let source_vid_count: usize = analyzed
        .iter()
        .map(|a| a.scene.video_id.as_str())
        .collect::<HashSet<_>>()
        .len();
    let subs_vibe = request.subtitle_cues.clone().unwrap_or_default();
    let vibe_profile = tokio::task::spawn_blocking(move || {
        analyze_audio_vibe(
            &ff_vibe,
            audio_path_vibe.as_deref(),
            &beats_vibe,
            audio_dur_vibe,
            cand_count_vibe,
            source_vid_count,
            &subs_vibe,
        )
    })
    .await
    .map_err(|e| format!("Gagal menganalisis vibe audio: {e}"))?;

    let _ = app.emit(
        "auto-cut-progress",
        AutoCutProgressEvent {
            stage: "director".to_string(),
            video_id: None,
            message: format!(
                "AI Director ({}) mengacak adegan selaras vibe {}...",
                request.director_model, vibe_profile.overall_vibe
            ),
            percent: 88.0,
            done: false,
        },
    );

    let candidates: Vec<SceneCandidateForDirector> = analyzed
        .iter()
        .map(|a| SceneCandidateForDirector {
            segment_id: a.scene.segment_id.clone(),
            video_name: a.scene.video_name.clone(),
            source_start: a.scene.source_start,
            max_duration: a.scene.max_duration,
            visual_score: a.visual_score,
            hook_potential: a.hook_potential,
            energy_score: a.energy_score,
            vibe_tag: a.vibe_tag.clone(),
            suggested_role: a.suggested_role.clone(),
            short_tag: a.short_tag.clone(),
            action_description: a.action_description.clone(),
            clip_score: a.clip_score,
            signal_tags: a.signal_tags.clone(),
            shot_type: a.shot_type.clone(),
            visual_keywords: a.visual_keywords.clone(),
        })
        .collect();

    if cancel_tok.is_cancelled() {
        return Err("Proses Auto-Generate dibatalkan.".to_string());
    }

    let plan = generate_storyline_json(
        &director_client,
        &request.director_model,
        &candidates,
        &vibe_profile,
        &request.director_rules,
        false,
        request.ai_config.as_ref(),
        Some(&cancel_tok),
        Some(&app),
    )
    .await?;

    if cancel_tok.is_cancelled() {
        return Err("Proses Auto-Generate dibatalkan.".to_string());
    }

    let _ = app.emit(
        "auto-cut-progress",
        AutoCutProgressEvent {
            stage: "sync".to_string(),
            video_id: None,
            message: "Menyelaraskan pemotongan klip presisi 100% dengan durasi & vibe audio...".to_string(),
            percent: 96.0,
            done: false,
        },
    );

    let analyzed_map: HashMap<String, &AnalyzedScene> = analyzed
        .iter()
        .map(|a| (a.scene.segment_id.clone(), a))
        .collect();

    let mut clips = sync_clips_to_audio_duration(
        &plan.clips,
        &analyzed_map,
        &analyzed,
        &vibe_profile,
        request.audio_duration,
    );

    if request.beat_sync.unwrap_or(true) {
        if !vibe_profile.sync_beats.is_empty() {
            apply_beat_sync(&mut clips, &vibe_profile.sync_beats, request.audio_duration);
        } else if let Some(ref beats) = request.beat_times {
            apply_beat_sync(&mut clips, beats, request.audio_duration);
        }
    }

    let mut candidate_scenes: Vec<CandidateScene> = analyzed
        .iter()
        .map(|a| CandidateScene {
            segment_id: a.scene.segment_id.clone(),
            video_id: a.scene.video_id.clone(),
            video_name: a.scene.video_name.clone(),
            source_path: a.scene.source_path.clone(),
            thumbnail_path: a.scene.frame_path.to_string_lossy().to_string(),
            source_start: a.scene.source_start,
            max_duration: a.scene.max_duration,
            visual_score: a.visual_score,
            hook_potential: a.hook_potential,
            energy_score: a.energy_score,
            clip_score: a.clip_score,
            signal_tags: a.signal_tags.clone(),
            vibe_tag: a.vibe_tag.clone(),
            suggested_role: a.suggested_role.clone(),
            short_tag: a.short_tag.clone(),
            action_description: a.action_description.clone(),
        })
        .collect();
    candidate_scenes.sort_by(|a, b| {
        b.clip_score
            .partial_cmp(&a.clip_score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                let ra = rank_by_seg_id.get(&a.segment_id).copied().unwrap_or(0.0);
                let rb = rank_by_seg_id.get(&b.segment_id).copied().unwrap_or(0.0);
                rb.partial_cmp(&ra).unwrap_or(std::cmp::Ordering::Equal)
            })
    });

    let total_duration = clips.last().map(|c| c.timeline_end).unwrap_or(0.0);

    let _ = app.emit(
        "auto-cut-progress",
        AutoCutProgressEvent {
            stage: "done".to_string(),
            video_id: None,
            message: "Timeline Hook -> Body -> Outro siap!".to_string(),
            percent: 100.0,
            done: true,
        },
    );

    Ok(AutoCutResponse {
        storyline_summary: plan.storyline_summary,
        clips,
        candidate_scenes,
        total_duration,
        analyzed_scenes_count: analyzed.len(),
        video_scene_counts,
    })
}

fn encoder_args_for(encoder: &str, target_fps: u32) -> Vec<&'static str> {
    let is_60 = target_fps >= 60;
    match encoder {
        "h264_nvenc" => {
            if is_60 {
                vec![
                    "-c:v", "h264_nvenc", "-preset", "p2", "-rc", "vbr", "-cq", "20", "-b:v",
                    "12M", "-maxrate", "16M", "-pix_fmt", "yuv420p",
                ]
            } else {
                vec![
                    "-c:v", "h264_nvenc", "-preset", "p3", "-rc", "vbr", "-cq", "21", "-b:v",
                    "8M", "-maxrate", "12M", "-pix_fmt", "yuv420p",
                ]
            }
        }
        "h264_amf" => vec![
            "-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "21", "-qp_p", "21",
            "-pix_fmt", "yuv420p",
        ],
        "h264_qsv" => vec!["-c:v", "h264_qsv", "-global_quality", "21", "-pix_fmt", "nv12"],
        "h264_videotoolbox" => vec![
            "-c:v",
            "h264_videotoolbox",
            "-b:v",
            if is_60 { "12M" } else { "8M" },
            "-allow_sw",
            "1",
            "-pix_fmt",
            "yuv420p",
        ],
        _ => vec![
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-threads", "0", "-pix_fmt",
            "yuv420p",
        ],
    }
}

fn has_audio_stream(ffprobe_bin: &Path, path: &Path) -> bool {
    let out = create_std_command(ffprobe_bin)
        .args([
            "-v",
            "error",
            "-select_streams",
            "a",
            "-show_entries",
            "stream=index",
            "-of",
            "csv=p=0",
        ])
        .arg(path)
        .output();
    match out {
        Ok(o) => o.status.success() && !String::from_utf8_lossy(&o.stdout).trim().is_empty(),
        Err(_) => false,
    }
}

fn resolve_drawtext_font_for_style(family: Option<&str>, bold: bool, italic: bool) -> Option<String> {
    let fam = family.unwrap_or("Arial").trim().to_lowercase();
    let mut candidates: Vec<&str> = Vec::new();
    if fam.contains("impact") {
        candidates.push("C:\\Windows\\Fonts\\impact.ttf");
    } else if fam.contains("georgia") {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\georgiaz.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\georgiab.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\georgiai.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\georgia.ttf"),
        }
    } else if fam.contains("trebuchet") {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\trebucbi.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\trebucbd.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\trebucit.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\trebuc.ttf"),
        }
    } else if fam.contains("courier") {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\courbi.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\courbd.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\couri.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\cour.ttf"),
        }
    } else if fam.contains("segoe") {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\segoeuiz.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\segoeuib.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\segoeuii.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\segoeui.ttf"),
        }
    } else {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\arialbi.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\arialbd.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\ariali.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\arial.ttf"),
        }
    }
    candidates.extend_from_slice(&[
        "C:\\Windows\\Fonts\\arialbd.ttf",
        "C:\\Windows\\Fonts\\segoeuib.ttf",
        "C:\\Windows\\Fonts\\arial.ttf",
        "C:\\Windows\\Fonts\\segoeui.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]);
    for c in candidates {
        if Path::new(c).exists() {
            return Some(c.replace('\\', "/").replace(':', "\\:"));
        }
    }
    None
}

fn escape_drawtext_text(raw: &str) -> String {
    raw.replace('\\', "\\\\")
        .replace(':', "\\:")
        .replace('\'', "\\'")
        .replace('%', "\\%")
}

fn resolve_export_dimensions(aspect_ratio: Option<&str>) -> (u32, u32) {
    match aspect_ratio.unwrap_or("9:16").trim() {
        "16:9" => (1920, 1080),
        "1:1" => (1080, 1080),
        "4:5" => (1080, 1350),
        _ => (1080, 1920),
    }
}

fn resolve_xfade_name(transition_mode: Option<&str>) -> Option<&'static str> {
    match transition_mode.unwrap_or("cut").trim().to_lowercase().as_str() {
        "fade" => Some("fade"),
        "fadefast" => Some("fadefast"),
        "fadeslow" => Some("fadeslow"),
        "fadeblack" => Some("fadeblack"),
        "fadewhite" => Some("fadewhite"),
        "fadegrays" => Some("fadegrays"),
        "dissolve" => Some("dissolve"),
        "slide" | "slideleft" => Some("slideleft"),
        "slideright" => Some("slideright"),
        "slideup" => Some("slideup"),
        "slidedown" => Some("slidedown"),
        "smoothleft" => Some("smoothleft"),
        "smoothright" => Some("smoothright"),
        "smoothup" => Some("smoothup"),
        "smoothdown" => Some("smoothdown"),
        "coverleft" => Some("coverleft"),
        "coverright" => Some("coverright"),
        "coverup" => Some("coverup"),
        "coverdown" => Some("coverdown"),
        "revealleft" => Some("revealleft"),
        "revealright" => Some("revealright"),
        "revealup" => Some("revealup"),
        "revealdown" => Some("revealdown"),
        "wipeleft" => Some("wipeleft"),
        "wiperight" => Some("wiperight"),
        "wipeup" => Some("wipeup"),
        "wipedown" => Some("wipedown"),
        "wipetl" => Some("wipetl"),
        "wipetr" => Some("wipetr"),
        "wipebl" => Some("wipebl"),
        "wipebr" => Some("wipebr"),
        "diagtl" => Some("diagtl"),
        "diagtr" => Some("diagtr"),
        "diagbl" => Some("diagbl"),
        "diagbr" => Some("diagbr"),
        "hlslice" => Some("hlslice"),
        "hrslice" => Some("hrslice"),
        "vuslice" => Some("vuslice"),
        "vdslice" => Some("vdslice"),
        "zoom" | "zoomin" => Some("zoomin"),
        "circleopen" => Some("circleopen"),
        "circleclose" => Some("circleclose"),
        "circlecrop" => Some("circlecrop"),
        "rectcrop" => Some("rectcrop"),
        "distance" => Some("distance"),
        "radial" => Some("radial"),
        "horzopen" => Some("horzopen"),
        "horzclose" => Some("horzclose"),
        "vertopen" => Some("vertopen"),
        "vertclose" => Some("vertclose"),
        "hblur" => Some("hblur"),
        "pixelize" => Some("pixelize"),
        "squeezeh" => Some("squeezeh"),
        "squeezev" => Some("squeezev"),
        "hlwind" => Some("hlwind"),
        "hrwind" => Some("hrwind"),
        "vuwind" => Some("vuwind"),
        "vdwind" => Some("vdwind"),
        _ => None,
    }
}

fn resolve_boundary_transitions(
    clips: &[TimelineClip],
    global_mode: Option<&str>,
) -> Vec<Option<(&'static str, f64)>> {
    let mut out = Vec::with_capacity(clips.len());
    for (i, clip) in clips.iter().enumerate() {
        if i == 0 {
            out.push(None);
            continue;
        }
        let prev = &clips[i - 1];
        let mode_ref = clip.transition_in.as_deref().or(global_mode);
        let max_safe = (prev.duration.min(clip.duration) * 0.45).max(0.0);
        if max_safe < 0.12 {
            out.push(None);
            continue;
        }
        if let Some(xf) = resolve_xfade_name(mode_ref) {
            let dur = clip.transition_duration.unwrap_or(0.35).clamp(0.12, max_safe);
            out.push(Some((xf, dur)));
        } else {
            out.push(None);
        }
    }
    out
}

fn resolve_hwaccel_for_encoder(encoder: &str) -> &'static str {
    match encoder {
        "h264_nvenc" => "cuda",
        "h264_qsv" => "qsv",
        "h264_videotoolbox" => "videotoolbox",
        "h264_amf" => "d3d11va",
        _ => "auto",
    }
}

async fn run_ffmpeg_export_attempt(
    app: &AppHandle,
    state: &AppState,
    ffmpeg_bin: &Path,
    ffprobe_bin: &Path,
    request: &ExportVideoRequest,
    encoder: &str,
    target_fps: u32,
    use_hw_decode: bool,
    fallback_triggered: bool,
    cancel: &CancelToken,
) -> Result<(), String> {
    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.arg("-y")
        .arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-threads")
        .arg("0")
        .arg("-filter_complex_threads")
        .arg("0");

    let (out_w, out_h) = resolve_export_dimensions(request.aspect_ratio.as_deref());
    let boundary_transitions =
        resolve_boundary_transitions(&request.clips, request.transition_mode.as_deref());

    let hwaccel_backend = resolve_hwaccel_for_encoder(encoder);
    let mut video_has_audio = Vec::with_capacity(request.clips.len());
    let mut audio_probe_cache: std::collections::HashMap<String, bool> =
        std::collections::HashMap::new();
    for (i, clip) in request.clips.iter().enumerate() {
        if use_hw_decode && encoder != "libx264" {
            cmd.arg("-hwaccel").arg(hwaccel_backend);
        }
        let speed = clip.speed.unwrap_or(1.0).clamp(0.5, 2.0);
        let next_fade = if i + 1 < request.clips.len() {
            boundary_transitions[i + 1].map(|(_, d)| d).unwrap_or(0.0)
        } else {
            0.0
        };
        let extra = if next_fade > 0.0 {
            next_fade + 0.15
        } else {
            0.08
        };
        let input_dur = (clip.duration + extra) * speed;
        cmd.arg("-ss")
            .arg(format!("{:.4}", clip.source_start))
            .arg("-t")
            .arg(format!("{:.4}", input_dur))
            .arg("-i")
            .arg(&clip.source_path);

        let want_clip_audio =
            !clip.muted.unwrap_or(true) && clip.volume.unwrap_or(1.0) > 0.01;
        let has_aud = if want_clip_audio {
            if let Some(&cached) = audio_probe_cache.get(&clip.source_path) {
                cached
            } else {
                let probed = has_audio_stream(ffprobe_bin, Path::new(&clip.source_path));
                audio_probe_cache.insert(clip.source_path.clone(), probed);
                probed
            }
        } else {
            false
        };
        video_has_audio.push(has_aud);
    }

    let active_visuals: Vec<&VisualOverlayCue> = request
        .visual_cues
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .filter(|v| {
            !v.active_path.trim().is_empty()
                && Path::new(&v.active_path).exists()
                && v.timeline_end > v.timeline_start + 0.05
        })
        .collect();
    let visual_input_start = request.clips.len();
    for vc in &active_visuals {
        cmd.arg("-i").arg(&vc.active_path);
    }

    let master_vol = request.master_volume.unwrap_or(1.0).clamp(0.0, 2.0);
    let master_muted = request.master_muted.unwrap_or(false);
    let bgm_vol = request.bgm_volume.unwrap_or(0.35).clamp(0.0, 2.0);
    let bgm_muted = request.bgm_muted.unwrap_or(false);
    let sfx_vol = request.sfx_volume.unwrap_or(0.80).clamp(0.0, 2.0);
    let sfx_muted = request.sfx_muted.unwrap_or(false);

    let mut active_audio: Vec<(AudioTimelineClip, f64)> = Vec::new();
    if let Some(ref clips_list) = request.audio_clips {
        for ac in clips_list {
            if ac.muted || ac.duration <= 0.05 || ac.path.trim().is_empty() {
                continue;
            }
            let (t_vol, t_muted) = if ac.track == "bgm" {
                (bgm_vol, bgm_muted)
            } else if ac.track == "sfx" {
                (sfx_vol, sfx_muted)
            } else {
                (master_vol, master_muted)
            };
            if t_muted {
                continue;
            }
            let eff_vol = (ac.volume * t_vol).clamp(0.0, 4.0);
            if eff_vol > 0.005 {
                active_audio.push((ac.clone(), eff_vol));
            }
        }
    } else if !request.audio_path.trim().is_empty() && !master_muted && master_vol > 0.005 {
        active_audio.push((
            AudioTimelineClip {
                id: "master_fallback".to_string(),
                track: "master".to_string(),
                name: "Master".to_string(),
                path: request.audio_path.clone(),
                source_start: 0.0,
                duration: request.audio_duration,
                max_duration: request.audio_duration,
                timeline_start: 0.0,
                timeline_end: request.audio_duration,
                volume: 1.0,
                muted: false,
                fade_in: None,
                fade_out: None,
            },
            master_vol,
        ));
    }

    let audio_input_start = request.clips.len() + active_visuals.len();
    for (ac, _) in &active_audio {
        cmd.arg("-ss")
            .arg(format!("{:.4}", ac.source_start))
            .arg("-t")
            .arg(format!("{:.4}", ac.duration))
            .arg("-i")
            .arg(&ac.path);
    }

    let mut filter_parts = Vec::with_capacity(
        request.clips.len() * 2 + active_visuals.len() * 2 + active_audio.len() + 8,
    );

    for (i, clip) in request.clips.iter().enumerate() {
        let speed = clip.speed.unwrap_or(1.0).clamp(0.5, 2.0);
        let zoom = clip.zoom.unwrap_or(1.0).clamp(1.0, 2.0);
        let pan_x = clip.pan_x.unwrap_or(0.0).clamp(-1.0, 1.0);
        let pan_y = clip.pan_y.unwrap_or(0.0).clamp(-1.0, 1.0);

        let mut xforms: Vec<String> = Vec::new();
        if clip.flip_h.unwrap_or(false) {
            xforms.push("hflip".to_string());
        }
        match clip.rotation.unwrap_or(0) {
            90 => xforms.push("transpose=1".to_string()),
            180 => xforms.push("hflip,vflip".to_string()),
            270 => xforms.push("transpose=2".to_string()),
            _ => {}
        }

        let target_w = ((((out_w as f64) * zoom) / 2.0).round() as i32 * 2).max(out_w as i32);
        let target_h = ((((out_h as f64) * zoom) / 2.0).round() as i32 * 2).max(out_h as i32);
        let scale_filter = if request.scale_mode == "fit" && zoom <= 1.01 {
            format!("scale={out_w}:{out_h}:force_original_aspect_ratio=decrease:flags=bilinear,pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:color=black")
        } else if request.scale_mode == "fit" {
            format!(
                "scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=bilinear,pad=max(iw\\,{out_w}):max(ih\\,{out_h}):(ow-iw)/2:(oh-ih)/2:color=black,crop={out_w}:{out_h}:'max(0,min(iw-{out_w},(iw-{out_w})/2+({pan_x:.3})*(iw-{out_w})/2))':'max(0,min(ih-{out_h},(ih-{out_h})/2+({pan_y:.3})*(ih-{out_h})/2))'"
            )
        } else {
            format!(
                "scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=bilinear,crop={out_w}:{out_h}:'max(0,min(iw-{out_w},(iw-{out_w})/2+({pan_x:.3})*(iw-{out_w})/2))':'max(0,min(ih-{out_h},(ih-{out_h})/2+({pan_y:.3})*(ih-{out_h})/2))'"
            )
        };
        xforms.push(scale_filter);

        match clip.color_preset.as_deref().unwrap_or("none") {
            "vibrant" => xforms.push("eq=saturation=1.28:contrast=1.06:brightness=0.02".to_string()),
            "warm" => xforms.push("eq=saturation=1.18:contrast=1.05,colorbalance=rs=0.06:gs=0.02:bs=-0.05".to_string()),
            "crisp" => xforms.push("eq=contrast=1.15:brightness=0.01:saturation=1.10".to_string()),
            "cool" => xforms.push("eq=saturation=0.95:contrast=1.06,colorbalance=rs=-0.05:bs=0.07".to_string()),
            _ => {}
        }

        let next_fade = if i + 1 < request.clips.len() {
            boundary_transitions[i + 1].map(|(_, d)| d).unwrap_or(0.0)
        } else {
            0.0
        };
        let clip_trim = clip.duration + next_fade;
        let xform_chain = xforms.join(",");
        let pad_tail = if next_fade > 0.0 {
            format!(",tpad=stop_mode=clone:stop_duration={:.3}", next_fade + 0.05)
        } else {
            String::new()
        };
        let pts_prefix = if (speed - 1.0).abs() <= 0.005 {
            "setpts=PTS-STARTPTS".to_string()
        } else {
            format!("setpts=(PTS-STARTPTS)/{speed:.4}")
        };
        filter_parts.push(format!(
            "[{i}:v]{pts_prefix},fps={target_fps}{pad_tail},trim=duration={clip_trim:.4},setpts=PTS-STARTPTS,{xform_chain},setsar=1,format=yuv420p[v{i}]"
        ));
    }

    let text_list: Vec<&TextOverlayClip> = request
        .text_clips
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .filter(|t| !t.text.trim().is_empty() && t.timeline_end > t.timeline_start + 0.05)
        .collect();
    let sub_cues = request.subtitle_cues.as_deref().unwrap_or(&[]);
    let has_subs = !sub_cues.is_empty();
    let has_visuals = !active_visuals.is_empty();
    let v_base_label = if !has_visuals && text_list.is_empty() && !has_subs {
        "[vout]"
    } else {
        "[vbase]"
    };

    let has_any_xfade = boundary_transitions.iter().any(|t| t.is_some());
    if has_any_xfade && request.clips.len() >= 2 {
        let mut runs: Vec<(usize, usize)> = Vec::new();
        let mut run_start = 0usize;
        for i in 1..request.clips.len() {
            if boundary_transitions[i].is_none() {
                runs.push((run_start, i - 1));
                run_start = i;
            }
        }
        runs.push((run_start, request.clips.len() - 1));

        let mut run_labels: Vec<String> = Vec::with_capacity(runs.len());
        for (run_idx, (s_idx, e_idx)) in runs.iter().copied().enumerate() {
            if s_idx == e_idx {
                run_labels.push(format!("[v{s_idx}]"));
                continue;
            }
            let mut prev_label = format!("[v{s_idx}]");
            let mut offset = request.clips[s_idx].duration;
            for i in (s_idx + 1)..=e_idx {
                let (xf_name, d) = boundary_transitions[i].unwrap();
                let out_label = if i == e_idx {
                    format!("[run{run_idx}]")
                } else {
                    format!("[xf{run_idx}_{i}]")
                };
                filter_parts.push(format!(
                    "{prev_label}[v{i}]xfade=transition={xf_name}:duration={d:.3}:offset={offset:.4}{out_label}"
                ));
                prev_label = out_label;
                offset += request.clips[i].duration;
            }
            run_labels.push(format!("[run{run_idx}]"));
        }

        if run_labels.len() == 1 {
            let lbl = &run_labels[0];
            filter_parts.push(format!(
                "{lbl}trim=duration={:.6},setpts=PTS-STARTPTS{v_base_label}",
                request.audio_duration
            ));
        } else {
            let joined_runs = run_labels.concat();
            filter_parts.push(format!(
                "{joined_runs}concat=n={}:v=1:a=0,trim=duration={:.6},setpts=PTS-STARTPTS{v_base_label}",
                run_labels.len(),
                request.audio_duration
            ));
        }
    } else {
        let mut concat_inputs = String::new();
        for i in 0..request.clips.len() {
            concat_inputs.push_str(&format!("[v{i}]"));
        }
        filter_parts.push(format!(
            "{concat_inputs}concat=n={}:v=1:a=0,trim=duration={:.6},setpts=PTS-STARTPTS{v_base_label}",
            request.clips.len(),
            request.audio_duration
        ));
    }

    let mut current_v_label = "[vbase]".to_string();
    if has_visuals {
        for (vi, vc) in active_visuals.iter().enumerate() {
            let in_idx = visual_input_start + vi;
            let raw_w = ((out_w as f64) * (vc.width_pct.clamp(16.0, 88.0) / 100.0)).round() as u32;
            let target_w = ((raw_w / 2) * 2).max(160);
            let max_vis_h = ((((out_h as f64) * 0.52) / 2.0).round() as u32 * 2).max(200);
            let x_ratio = (vc.x_pct / 100.0).clamp(0.1, 0.9);
            let y_ratio = (vc.y_pct / 100.0).clamp(0.1, 0.85);
            let ts = vc.timeline_start.max(0.0);
            let te = vc.timeline_end.max(ts + 0.2);
            let vis_dur = (te - ts).max(0.2);
            let fade_d = (vis_dur * 0.25).clamp(0.06, 0.14);
            let fade_out_st = (vis_dur - fade_d).max(fade_d);
            let scaled_label = format!("[vis_s{vi}]");
            let anim = vc.anim_mode.as_str();

            if anim == "none" {
                filter_parts.push(format!(
                    "[{in_idx}:v]scale={target_w}:{max_vis_h}:force_original_aspect_ratio=decrease:flags=bicubic,format=rgba{scaled_label}"
                ));
            } else {
                filter_parts.push(format!(
                    "[{in_idx}:v]scale={target_w}:{max_vis_h}:force_original_aspect_ratio=decrease:flags=bicubic,format=rgba,loop=loop=-1:size=1:start=0,fps={target_fps},trim=duration={vis_dur:.4},setpts=PTS-STARTPTS,fade=t=in:st=0:d={fade_d:.3}:alpha=1,fade=t=out:st={fade_out_st:.3}:d={fade_d:.3}:alpha=1,setpts=PTS+{ts:.4}/TB{scaled_label}"
                ));
            }

            let is_last_v = vi + 1 == active_visuals.len();
            let next_label = if is_last_v {
                if text_list.is_empty() && !has_subs {
                    "[vout]".to_string()
                } else {
                    "[vvis]".to_string()
                }
            } else {
                format!("[vv{vi}]")
            };

            let (x_expr, y_expr, eof_mode) = match anim {
                "pop" => (
                    format!("(W*{x_ratio:.4})-w/2"),
                    format!(
                        "'(H*{y_ratio:.4})-h/2+if(lt(t-{ts:.3},0.18),32*pow(1-(t-{ts:.3})/0.18,2),0)'"
                    ),
                    "pass",
                ),
                "slide" => (
                    format!(
                        "'(W*{x_ratio:.4})-w/2+if(lt(t-{ts:.3},0.22),150*pow(1-(t-{ts:.3})/0.22,2),0)'"
                    ),
                    format!("(H*{y_ratio:.4})-h/2"),
                    "pass",
                ),
                "fade" => (
                    format!("(W*{x_ratio:.4})-w/2"),
                    format!("(H*{y_ratio:.4})-h/2"),
                    "pass",
                ),
                _ => (
                    format!("(W*{x_ratio:.4})-w/2"),
                    format!("(H*{y_ratio:.4})-h/2"),
                    "repeat",
                ),
            };

            filter_parts.push(format!(
                "{current_v_label}{scaled_label}overlay=x={x_expr}:y={y_expr}:eof_action={eof_mode}:enable='between(t,{ts:.3},{te:.3})'{next_label}"
            ));
            current_v_label = next_label;
        }
    }

    if !text_list.is_empty() {
        let mut prev_v = current_v_label.clone();
        for (ti, tc) in text_list.iter().enumerate() {
            let is_last_t = ti + 1 == text_list.len();
            let next_v = if is_last_t {
                if has_subs {
                    "[vtxt]".to_string()
                } else {
                    "[vout]".to_string()
                }
            } else {
                format!("[vt{ti}]")
            };
            let raw_text = if tc.uppercase.unwrap_or(false) {
                tc.text.trim().to_uppercase()
            } else {
                tc.text.trim().to_string()
            };
            let escaped_text = escape_drawtext_text(&raw_text);
            let font_opt = resolve_drawtext_font_for_style(
                tc.font_family.as_deref(),
                tc.bold.unwrap_or(true),
                tc.italic.unwrap_or(false),
            );
            let font_arg = font_opt
                .as_ref()
                .map(|f| format!("fontfile='{f}':"))
                .unwrap_or_default();
            let x_ratio = (tc.x_pct / 100.0).clamp(0.05, 0.95);
            let y_ratio = (tc.y_pct / 100.0).clamp(0.05, 0.95);
            let fsize = tc.font_size.clamp(20.0, 96.0).round() as u32;
            let color = if tc.color.trim().is_empty() {
                "#ffffff"
            } else {
                tc.color.trim()
            };
            let bg_col = tc
                .bg_color
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("#000000");
            let bg_alpha = tc.bg_opacity.unwrap_or(0.72).clamp(0.1, 1.0);
            let outline_w = tc.outline_width.unwrap_or(4.0).clamp(1.0, 10.0).round() as u32;
            let style_args = match tc.bg_style.as_str() {
                "pill" => format!("box=1:boxcolor={bg_col}@{bg_alpha:.2}:boxborderw=14"),
                "outline" => format!("borderw={outline_w}:bordercolor={bg_col}"),
                _ => "shadowx=2:shadowy=2:shadowcolor=black@0.75".to_string(),
            };
            filter_parts.push(format!(
                "{prev_v}drawtext={font_arg}text='{escaped_text}':fontsize={fsize}:fontcolor={color}:{style_args}:x=(w*{x_ratio:.4})-text_w/2:y=(h*{y_ratio:.4})-text_h/2:enable='between(t,{:.3},{:.3})'{next_v}",
                tc.timeline_start, tc.timeline_end
            ));
            prev_v = next_v;
        }
        current_v_label = prev_v;
    }

    let mut temp_ass_path: Option<PathBuf> = None;
    if has_subs {
        let style = request.subtitle_style.clone().unwrap_or(SubtitleStyleSettings {
            anim_mode: "karaoke".to_string(),
            font_family: "Arial".to_string(),
            font_size: 12.0,
            outline: 2.0,
            y_pct: 78.0,
            bold: true,
            color: "yellow".to_string(),
            bg_style: "outline".to_string(),
        });
        let ass_doc = build_ass_subtitle_document(sub_cues, &style, out_w, out_h);
        let ass_file = std::env::temp_dir().join(format!("autocut_subs_{}.ass", Uuid::new_v4()));
        fs::write(&ass_file, ass_doc)
            .map_err(|e| format!("Gagal menulis file subtitle sementara: {e}"))?;
        let escaped_ass = ass_file
            .to_string_lossy()
            .replace('\\', "/")
            .replace(':', "\\:");
        filter_parts.push(format!("{current_v_label}ass='{escaped_ass}'[vout]"));
        temp_ass_path = Some(ass_file);
    }

    let mut master_labels: Vec<String> = Vec::new();
    let mut bgm_labels: Vec<String> = Vec::new();
    let mut other_labels: Vec<String> = Vec::new();
    let mut aud_counter = 0usize;

    for (j, (ac, eff_vol)) in active_audio.iter().enumerate() {
        let idx = audio_input_start + j;
        let delay_ms = (ac.timeline_start.max(0.0) * 1000.0).round() as u64;
        let lbl = format!("aud{aud_counter}");
        aud_counter += 1;
        let delay_part = if delay_ms > 0 {
            format!(",adelay={delay_ms}|{delay_ms}")
        } else {
            String::new()
        };
        let mut fade_part = String::new();
        let fi = ac.fade_in.unwrap_or(0.0).max(0.0).min((ac.duration - 0.05).max(0.0));
        if fi >= 0.04 {
            fade_part.push_str(&format!(",afade=t=in:st=0:d={fi:.4}"));
        }
        let fo = ac.fade_out.unwrap_or(0.0).max(0.0).min((ac.duration - 0.05).max(0.0));
        if fo >= 0.04 {
            let fo_st = (ac.duration - fo).max(0.0);
            fade_part.push_str(&format!(",afade=t=out:st={fo_st:.4}:d={fo:.4}"));
        }
        filter_parts.push(format!(
            "[{idx}:a]atrim=duration={:.4},asetpts=PTS-STARTPTS{fade_part},aformat=sample_rates=48000:channel_layouts=stereo,volume={eff_vol:.3}{delay_part}[{lbl}]",
            ac.duration
        ));
        let wrapped = format!("[{lbl}]");
        if ac.track == "bgm" {
            bgm_labels.push(wrapped);
        } else if ac.track == "sfx" {
            other_labels.push(wrapped);
        } else {
            master_labels.push(wrapped);
        }
    }

    for (i, clip) in request.clips.iter().enumerate() {
        if !video_has_audio.get(i).copied().unwrap_or(false) {
            continue;
        }
        let vol = clip.volume.unwrap_or(1.0).clamp(0.0, 2.0);
        let speed = clip.speed.unwrap_or(1.0).clamp(0.5, 2.0);
        let src_dur = clip.duration * speed;
        let delay_ms = (clip.timeline_start.max(0.0) * 1000.0).round() as u64;
        let tempo_part = if (speed - 1.0).abs() > 0.02 {
            format!(",atempo={speed:.4}")
        } else {
            String::new()
        };
        let delay_part = if delay_ms > 0 {
            format!(",adelay={delay_ms}|{delay_ms}")
        } else {
            String::new()
        };
        let lbl = format!("aud{aud_counter}");
        aud_counter += 1;
        filter_parts.push(format!(
            "[{i}:a]atrim=duration={src_dur:.4},asetpts=PTS-STARTPTS{tempo_part},atrim=duration={:.4},aformat=sample_rates=48000:channel_layouts=stereo,volume={vol:.3}{delay_part}[{lbl}]",
            clip.duration
        ));
        other_labels.push(format!("[{lbl}]"));
    }

    let total_audio_buses = master_labels.len() + bgm_labels.len() + other_labels.len();
    if total_audio_buses == 0 {
        filter_parts.push(format!(
            "anullsrc=r=48000:cl=stereo,atrim=duration={:.6},asetpts=PTS-STARTPTS[aout]",
            request.audio_duration
        ));
    } else {
        let mut final_mix_inputs: Vec<String> = Vec::new();

        let master_bus = if master_labels.is_empty() {
            None
        } else if master_labels.len() == 1 {
            Some(master_labels[0].clone())
        } else {
            let joined = master_labels.concat();
            filter_parts.push(format!(
                "{joined}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0[amaster_bus]",
                master_labels.len()
            ));
            Some("[amaster_bus]".to_string())
        };

        let bgm_bus = if bgm_labels.is_empty() {
            None
        } else if bgm_labels.len() == 1 {
            Some(bgm_labels[0].clone())
        } else {
            let joined = bgm_labels.concat();
            filter_parts.push(format!(
                "{joined}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0[abgm_bus]",
                bgm_labels.len()
            ));
            Some("[abgm_bus]".to_string())
        };

        if let (Some(m_lbl), Some(b_lbl)) = (&master_bus, &bgm_bus) {
            filter_parts.push(format!(
                "{m_lbl}apad,atrim=duration={:.6},asetpts=PTS-STARTPTS,asplit=2[m_mix][m_sc]",
                request.audio_duration
            ));
            filter_parts.push(format!(
                "{b_lbl}apad,atrim=duration={:.6},asetpts=PTS-STARTPTS[b_pad]",
                request.audio_duration
            ));
            filter_parts.push(
                "[b_pad][m_sc]sidechaincompress=threshold=0.025:ratio=4.5:attack=18:release=280:makeup=1[b_ducked]"
                    .to_string(),
            );
            final_mix_inputs.push("[m_mix]".to_string());
            final_mix_inputs.push("[b_ducked]".to_string());
        } else {
            if let Some(m_lbl) = master_bus {
                final_mix_inputs.push(m_lbl);
            }
            if let Some(b_lbl) = bgm_bus {
                final_mix_inputs.push(b_lbl);
            }
        }

        if other_labels.len() == 1 {
            final_mix_inputs.push(other_labels[0].clone());
        } else if other_labels.len() > 1 {
            let joined = other_labels.concat();
            filter_parts.push(format!(
                "{joined}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0[aother_bus]",
                other_labels.len()
            ));
            final_mix_inputs.push("[aother_bus]".to_string());
        }

        if final_mix_inputs.len() == 1 {
            filter_parts.push(format!(
                "{}apad,atrim=duration={:.6},asetpts=PTS-STARTPTS,loudnorm=I=-14:TP=-1.5:LRA=11[aout]",
                final_mix_inputs[0], request.audio_duration
            ));
        } else {
            let mix_joined = final_mix_inputs.concat();
            filter_parts.push(format!(
                "{mix_joined}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,apad,atrim=duration={:.6},asetpts=PTS-STARTPTS,loudnorm=I=-14:TP=-1.5:LRA=11[aout]",
                final_mix_inputs.len(),
                request.audio_duration
            ));
        }
    }

    let filter_complex = filter_parts.join(";");
    cmd.arg("-filter_complex").arg(&filter_complex);
    cmd.arg("-map").arg("[vout]").arg("-map").arg("[aout]");
    cmd.arg("-r")
        .arg(target_fps.to_string())
        .arg(ffmpeg_fps_mode_flag(ffmpeg_bin))
        .arg("cfr");

    for arg in encoder_args_for(encoder, target_fps) {
        cmd.arg(arg);
    }

    cmd.args([
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "48000",
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        "-nostats",
    ])
    .arg(&request.output_path)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Gagal memulai FFmpeg render ({encoder}): {e}"))?;

    if let Ok(mut guard) = state.export_pid.lock() {
        *guard = child.id();
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Gagal membuka stdout FFmpeg.".to_string())?;
    let stderr = child.stderr.take();

    let stderr_handle = tokio::spawn(async move {
        let mut buf = String::new();
        if let Some(err) = stderr {
            let mut reader = BufReader::new(err).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if !buf.is_empty() {
                    buf.push('\n');
                }
                buf.push_str(&line);
            }
        }
        buf
    });

    let mut reader = BufReader::new(stdout).lines();
    let total_seconds = request.audio_duration.max(0.1);
    let mut was_cancelled = false;

    loop {
        if cancel.is_cancelled() {
            was_cancelled = true;
            let _ = child.kill().await;
            if let Some(p) = child.id() {
                kill_pid_tree(p);
            }
            break;
        }
        let next_line = tokio::select! {
            _ = cancel.cancelled() => {
                was_cancelled = true;
                let _ = child.kill().await;
                if let Some(p) = child.id() {
                    kill_pid_tree(p);
                }
                break;
            }
            res = reader.next_line() => res,
        };
        let Ok(Some(line)) = next_line else {
            break;
        };
        if let Some(us_str) = line.strip_prefix("out_time_us=") {
            if let Ok(us) = us_str.trim().parse::<f64>() {
                let out_sec = (us / 1_000_000.0).min(total_seconds);
                let percent = ((out_sec / total_seconds) * 100.0).clamp(0.0, 99.5);
                let _ = app.emit(
                    "export-progress",
                    ExportProgressEvent {
                        percent,
                        out_time_seconds: out_sec,
                        total_seconds,
                        encoder_used: encoder.to_string(),
                        fallback_triggered,
                        message: format!(
            "Merender video {} ({out_w}x{out_h}) menggunakan {encoder}...",
            request.aspect_ratio.as_deref().unwrap_or("9:16")
        ),
                        done: false,
                    },
                );
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Gagal menunggu proses FFmpeg: {e}"))?;
    if let Ok(mut guard) = state.export_pid.lock() {
        *guard = None;
    }
    let err_log = stderr_handle.await.unwrap_or_default();
    if let Some(ass_p) = temp_ass_path {
        let _ = fs::remove_file(ass_p);
    }

    if was_cancelled || cancel.is_cancelled() {
        let _ = fs::remove_file(&request.output_path);
        return Err("Ekspor dibatalkan oleh pengguna.".to_string());
    }

    if !status.success() {
        return Err(format!("Encoder {encoder} gagal: {err_log}"));
    }

    Ok(())
}

#[tauri::command]
pub async fn export_vertical_video(
    app: AppHandle,
    state: State<'_, AppState>,
    request: ExportVideoRequest,
) -> Result<ExportVideoResult, String> {
    if request.clips.is_empty() {
        return Err("Timeline kosong. Generate atau tambahkan klip terlebih dahulu.".to_string());
    }
    if request.audio_duration <= 0.1 {
        return Err("Durasi timeline tidak valid untuk ekspor.".to_string());
    }

    let cancel_tok = create_cancel_token(&state, &state.cancel_export);

    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let target_fps = match request.target_fps {
        Some(fps) if fps >= 60 => 60,
        Some(30) => 30,
        Some(fps) => fps.clamp(24, 60),
        None => 60,
    };
    let primary_encoder = state
        .selected_encoder
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "libx264".to_string());

    let (out_w, out_h) = resolve_export_dimensions(request.aspect_ratio.as_deref());
    let _ = app.emit(
        "export-progress",
        ExportProgressEvent {
            percent: 0.0,
            out_time_seconds: 0.0,
            total_seconds: request.audio_duration,
            encoder_used: primary_encoder.clone(),
            fallback_triggered: false,
            message: format!("Memulai ekspor {out_w}x{out_h} {target_fps}fps dengan {primary_encoder}..."),
            done: false,
        },
    );

    let mut used_encoder = primary_encoder.clone();
    let mut fallback_triggered = false;

    if primary_encoder != "libx264" {
        unload_all_loaded_models().await;
    }

    let allow_hw_decode = primary_encoder != "libx264" && request.clips.len() <= 3;
    let gpu_res = run_ffmpeg_export_attempt(
        &app,
        &state,
        &ffmpeg_bin,
        &ffprobe_bin,
        &request,
        &primary_encoder,
        target_fps,
        allow_hw_decode,
        false,
        &cancel_tok,
    )
    .await;

    let final_gpu_err = match gpu_res {
        Ok(()) => None,
        Err(err) => {
            if cancel_tok.is_cancelled() {
                return Err(err);
            }
            if primary_encoder != "libx264" && allow_hw_decode {
                let _ = app.emit(
                    "export-progress",
                    ExportProgressEvent {
                        percent: 0.0,
                        out_time_seconds: 0.0,
                        total_seconds: request.audio_duration,
                        encoder_used: primary_encoder.clone(),
                        fallback_triggered: false,
                        message: format!("Mencoba render GPU {primary_encoder} dengan CPU decode..."),
                        done: false,
                    },
                );
                match run_ffmpeg_export_attempt(
                    &app,
                    &state,
                    &ffmpeg_bin,
                    &ffprobe_bin,
                    &request,
                    &primary_encoder,
                    target_fps,
                    false,
                    false,
                    &cancel_tok,
                )
                .await
                {
                    Ok(()) => None,
                    Err(gpu_retry_err) => {
                        if cancel_tok.is_cancelled() {
                            return Err(gpu_retry_err);
                        }
                        Some(gpu_retry_err)
                    }
                }
            } else {
                Some(err)
            }
        }
    };

    if let Some(primary_err) = final_gpu_err {
        if primary_encoder != "libx264" {
            fallback_triggered = true;
            used_encoder = "libx264".to_string();
            let _ = app.emit(
                "export-progress",
                ExportProgressEvent {
                    percent: 0.0,
                    out_time_seconds: 0.0,
                    total_seconds: request.audio_duration,
                    encoder_used: used_encoder.clone(),
                    fallback_triggered: true,
                    message: "GPU encoder gagal merender. Beralih otomatis ke CPU libx264..."
                        .to_string(),
                    done: false,
                },
            );
            run_ffmpeg_export_attempt(
                &app,
                &state,
                &ffmpeg_bin,
                &ffprobe_bin,
                &request,
                "libx264",
                target_fps,
                false,
                true,
                &cancel_tok,
            )
            .await
            .map_err(|cpu_err| {
                format!("GPU ({primary_err}) dan CPU fallback ({cpu_err}) gagal.")
            })?;
        } else {
            return Err(primary_err);
        }
    }

    let _ = app.emit(
        "export-progress",
        ExportProgressEvent {
            percent: 100.0,
            out_time_seconds: request.audio_duration,
            total_seconds: request.audio_duration,
            encoder_used: used_encoder.clone(),
            fallback_triggered,
            message: format!("Ekspor 9:16 MP4 ({target_fps}fps) selesai!"),
            done: true,
        },
    );

    Ok(ExportVideoResult {
        output_path: request.output_path,
        encoder_used: used_encoder,
        fallback_triggered,
        duration: request.audio_duration,
        fps: target_fps,
    })
}

#[tauri::command]
pub async fn detect_speech_segments(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    source_start: f64,
    duration: f64,
) -> Result<Vec<(f64, f64)>, String> {
    let media_path = Path::new(&path);
    if !media_path.is_file() || duration <= 0.4 {
        return Ok(Vec::new());
    }
    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;
    if !has_audio_stream(&ffprobe_bin, media_path) {
        return Ok(Vec::new());
    }

    let ss = source_start.max(0.0);
    let dur = duration.max(0.4);
    let mut cmd = create_tokio_command(&ffmpeg_bin);
    cmd.args(["-y", "-hide_banner", "-nostats", "-ss"])
        .arg(format!("{ss:.4}"))
        .args(["-t"])
        .arg(format!("{dur:.4}"))
        .args(["-i"])
        .arg(media_path)
        .args(["-vn", "-af", "silencedetect=n=-32dB:d=0.45", "-f", "null", "-"])
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Gagal mendeteksi jeda hening: {e}"))?;
    let log_text = String::from_utf8_lossy(&output.stderr);

    let mut silences: Vec<(f64, f64)> = Vec::new();
    let mut open_start: Option<f64> = None;

    for line in log_text.lines() {
        if let Some(pos) = line.find("silence_start:") {
            let num_str = line[pos + 14..].split_whitespace().next().unwrap_or("");
            if let Ok(val) = num_str.parse::<f64>() {
                open_start = Some(val.clamp(0.0, dur));
            }
        } else if let Some(pos) = line.find("silence_end:") {
            let rest = &line[pos + 12..];
            let num_str = rest.split(['|', ' ']).find(|s| !s.is_empty()).unwrap_or("");
            if let Ok(val) = num_str.parse::<f64>() {
                let s_t = open_start.take().unwrap_or(0.0);
                let e_t = val.clamp(s_t, dur);
                if e_t - s_t >= 0.42 {
                    silences.push((s_t, e_t));
                }
            }
        }
    }
    if let Some(s_t) = open_start {
        if dur - s_t >= 0.42 {
            silences.push((s_t, dur));
        }
    }

    if silences.is_empty() {
        return Ok(vec![(0.0, dur)]);
    }

    let pad = 0.08_f64;
    let mut active: Vec<(f64, f64)> = Vec::new();
    let mut cursor = 0.0_f64;

    for (sil_s, sil_e) in silences {
        let seg_e = (sil_s + pad).min(dur);
        if seg_e - cursor >= 0.30 {
            active.push((
                (cursor * 1000.0).round() / 1000.0,
                (seg_e * 1000.0).round() / 1000.0,
            ));
        }
        cursor = (sil_e - pad).max(cursor);
    }
    if dur - cursor >= 0.30 {
        active.push((
            (cursor * 1000.0).round() / 1000.0,
            (dur * 1000.0).round() / 1000.0,
        ));
    }

    Ok(active)
}
