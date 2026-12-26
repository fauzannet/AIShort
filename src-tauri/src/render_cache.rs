use crate::env_manager::{
    create_cancel_token, create_tokio_command, ffmpeg_fps_mode_flag, get_ffmpeg_and_ffprobe,
    get_storage_root, kill_pid_tree, shutdown_whisper_daemon, AppState, CancelToken,
};
use crate::ollama_manager::unload_all_loaded_models;
use crate::export_filters::{
    build_ffmpeg_color_filter, encoder_args_for, resolve_boundary_transitions,
    resolve_export_dimensions,
};
use crate::video_engine::TimelineClip;
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::Semaphore;

const RENDER_CACHE_MAX_BYTES: u64 = 1_500 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartCacheRequest {
    pub clips: Vec<TimelineClip>,
    pub scale_mode: String,
    pub aspect_ratio: Option<String>,
    pub target_fps: Option<u32>,
    pub transition_mode: Option<String>,
    pub total_duration: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderCacheStatus {
    pub base_cached: bool,
    pub cached_path: Option<String>,
    pub cached_bytes: u64,
    pub cached_clip_count: usize,
    pub total_clip_count: usize,
    pub total_cache_files: usize,
    pub total_cache_bytes: u64,
    pub hash_key: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderCacheProgressEvent {
    pub percent: f64,
    pub message: String,
    pub done: bool,
    pub hash_key: String,
}

fn fnv1a_update(hash: &mut u64, bytes: &[u8]) {
    for &b in bytes {
        *hash ^= b as u64;
        *hash = hash.wrapping_mul(0x100000001b3);
    }
}

fn fnv1a_str(hash: &mut u64, s: &str) {
    fnv1a_update(hash, s.as_bytes());
    fnv1a_update(hash, &[0xff]);
}

fn fnv1a_f64(hash: &mut u64, v: f64) {
    let q = (v * 1000.0).round() as i64;
    fnv1a_update(hash, &q.to_le_bytes());
}

fn hash_clip_core(h: &mut u64, clip: &TimelineClip) {
    fnv1a_str(h, &clip.source_path);
    if let Ok(meta) = fs::metadata(&clip.source_path) {
        fnv1a_update(h, &meta.len().to_le_bytes());
        if let Ok(modified) = meta.modified() {
            let secs = modified
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            fnv1a_update(h, &secs.to_le_bytes());
        }
    }
    fnv1a_f64(h, clip.source_start);
    fnv1a_f64(h, clip.duration);
    fnv1a_f64(h, clip.speed.unwrap_or(1.0));
    fnv1a_f64(h, clip.zoom.unwrap_or(1.0));
    fnv1a_f64(h, clip.pan_x.unwrap_or(0.0));
    fnv1a_f64(h, clip.pan_y.unwrap_or(0.0));
    fnv1a_update(h, &[if clip.flip_h.unwrap_or(false) { 1 } else { 0 }]);
    fnv1a_update(h, &clip.rotation.unwrap_or(0).to_le_bytes());
    fnv1a_str(h, clip.color_preset.as_deref().unwrap_or("none"));
    fnv1a_f64(h, clip.filter_intensity.unwrap_or(1.0));
}

pub fn compute_clip_segment_hash(
    clip: &TimelineClip,
    scale_mode: &str,
    aspect_ratio: Option<&str>,
    target_fps: u32,
    next_fade_dur: f64,
    encoder: &str,
) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    fnv1a_str(&mut h, "v3_clip_seg");
    fnv1a_str(&mut h, encoder);
    fnv1a_str(&mut h, scale_mode);
    fnv1a_str(&mut h, aspect_ratio.unwrap_or("9:16"));
    fnv1a_update(&mut h, &target_fps.to_le_bytes());
    fnv1a_f64(&mut h, next_fade_dur);
    hash_clip_core(&mut h, clip);
    format!("{:016x}", h)
}

pub fn compute_timeline_cache_hash(
    clips: &[TimelineClip],
    scale_mode: &str,
    aspect_ratio: Option<&str>,
    target_fps: u32,
    transition_mode: Option<&str>,
    total_duration: f64,
) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    fnv1a_str(&mut h, "v2_smart_render_cache");
    fnv1a_str(&mut h, scale_mode);
    fnv1a_str(&mut h, aspect_ratio.unwrap_or("9:16"));
    fnv1a_update(&mut h, &target_fps.to_le_bytes());
    fnv1a_str(&mut h, transition_mode.unwrap_or("cut"));
    fnv1a_f64(&mut h, total_duration);
    fnv1a_update(&mut h, &(clips.len() as u64).to_le_bytes());

    for clip in clips {
        hash_clip_core(&mut h, clip);
        fnv1a_str(&mut h, clip.transition_in.as_deref().unwrap_or(""));
        fnv1a_f64(&mut h, clip.transition_duration.unwrap_or(0.35));
    }

    format!("{:016x}", h)
}

fn render_cache_dir(storage_root: &Path) -> PathBuf {
    storage_root.join("cache").join("render-cache")
}

fn is_valid_cached_mp4(path: &Path) -> bool {
    path.is_file() && fs::metadata(path).map(|m| m.len() > 16_000).unwrap_or(false)
}

pub fn find_cached_timeline_base(
    storage_root: &Path,
    clips: &[TimelineClip],
    scale_mode: &str,
    aspect_ratio: Option<&str>,
    target_fps: u32,
    transition_mode: Option<&str>,
    total_duration: f64,
) -> Option<PathBuf> {
    if clips.is_empty() || total_duration <= 0.1 {
        return None;
    }
    let hash = compute_timeline_cache_hash(
        clips,
        scale_mode,
        aspect_ratio,
        target_fps,
        transition_mode,
        total_duration,
    );
    let p = render_cache_dir(storage_root).join(format!("base_{hash}.mp4"));
    if is_valid_cached_mp4(&p) {
        Some(p)
    } else {
        None
    }
}

pub async fn store_exported_as_base_cache(
    ffmpeg_bin: &Path,
    storage_root: &Path,
    exported_mp4: &Path,
    clips: &[TimelineClip],
    scale_mode: &str,
    aspect_ratio: Option<&str>,
    target_fps: u32,
    transition_mode: Option<&str>,
    total_duration: f64,
) {
    if clips.is_empty() || total_duration <= 0.1 || !exported_mp4.is_file() {
        return;
    }
    let dir = render_cache_dir(storage_root);
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let hash = compute_timeline_cache_hash(
        clips,
        scale_mode,
        aspect_ratio,
        target_fps,
        transition_mode,
        total_duration,
    );
    let final_path = dir.join(format!("base_{hash}.mp4"));
    if is_valid_cached_mp4(&final_path) {
        return;
    }
    let tmp_path = dir.join(format!("base_{hash}.exp.part.mp4"));
    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
        .arg(exported_mp4)
        .args(["-an", "-sn", "-c:v", "copy", "-movflags", "+faststart"])
        .arg(&tmp_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Ok(status) = cmd.status().await {
        if status.success() && is_valid_cached_mp4(&tmp_path) {
            let _ = fs::rename(&tmp_path, &final_path);
            let mut keep = HashSet::new();
            keep.insert(final_path);
            prune_render_cache_if_needed(&dir, &keep);
            return;
        }
    }
    let _ = fs::remove_file(&tmp_path);
}

fn count_cached_clips(
    dir: &Path,
    clips: &[TimelineClip],
    scale_mode: &str,
    aspect_ratio: Option<&str>,
    target_fps: u32,
    transition_mode: Option<&str>,
    encoder: &str,
) -> usize {
    let transitions = resolve_boundary_transitions(clips, transition_mode);
    let mut hits = 0usize;
    for (i, clip) in clips.iter().enumerate() {
        let next_fade = if i + 1 < clips.len() {
            transitions[i + 1].map(|(_, d)| d).unwrap_or(0.0)
        } else {
            0.0
        };
        let ch = compute_clip_segment_hash(
            clip,
            scale_mode,
            aspect_ratio,
            target_fps,
            next_fade,
            encoder,
        );
        if is_valid_cached_mp4(&dir.join(format!("clip_{ch}.mp4"))) {
            hits += 1;
        }
    }
    hits
}

fn scan_render_cache_totals(dir: &Path) -> (usize, u64) {
    let Ok(rd) = fs::read_dir(dir) else {
        return (0, 0);
    };
    let mut files = 0usize;
    let mut bytes = 0u64;
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_file() {
            if let Ok(m) = fs::metadata(&p) {
                files += 1;
                bytes += m.len();
            }
        }
    }
    (files, bytes)
}

fn prune_render_cache_if_needed(dir: &Path, keep_set: &HashSet<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<(PathBuf, u64, u64)> = Vec::new();
    let mut total = 0u64;
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        if let Ok(m) = fs::metadata(&p) {
            let len = m.len();
            let mtime = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            total += len;
            items.push((p, len, mtime));
        }
    }
    if total <= RENDER_CACHE_MAX_BYTES {
        return;
    }
    items.sort_by_key(|(_, _, mtime)| *mtime);
    for (p, len, _) in items {
        if total <= RENDER_CACHE_MAX_BYTES {
            break;
        }
        if keep_set.contains(&p) {
            continue;
        }
        if fs::remove_file(&p).is_ok() {
            total = total.saturating_sub(len);
        }
    }
}

#[tauri::command]
pub async fn get_render_cache_status(
    app: AppHandle,
    state: State<'_, AppState>,
    request: SmartCacheRequest,
) -> Result<RenderCacheStatus, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let dir = render_cache_dir(&storage_root);
    let target_fps = request.target_fps.unwrap_or(60).clamp(24, 60);
    let hash_key = compute_timeline_cache_hash(
        &request.clips,
        &request.scale_mode,
        request.aspect_ratio.as_deref(),
        target_fps,
        request.transition_mode.as_deref(),
        request.total_duration,
    );
    let file_path = dir.join(format!("base_{hash_key}.mp4"));
    let cached_bytes = fs::metadata(&file_path).map(|m| m.len()).unwrap_or(0);
    let base_cached = is_valid_cached_mp4(&file_path);
    let primary_encoder = state
        .selected_encoder
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "libx264".to_string());
    let cached_clip_count = if base_cached {
        request.clips.len()
    } else {
        count_cached_clips(
            &dir,
            &request.clips,
            &request.scale_mode,
            request.aspect_ratio.as_deref(),
            target_fps,
            request.transition_mode.as_deref(),
            &primary_encoder,
        )
    };
    let (total_cache_files, total_cache_bytes) = scan_render_cache_totals(&dir);

    Ok(RenderCacheStatus {
        base_cached,
        cached_path: if base_cached {
            Some(file_path.to_string_lossy().to_string())
        } else {
            None
        },
        cached_bytes: if base_cached { cached_bytes } else { 0 },
        cached_clip_count,
        total_clip_count: request.clips.len(),
        total_cache_files,
        total_cache_bytes,
        hash_key,
    })
}

fn build_single_clip_vf(
    clip: &TimelineClip,
    scale_mode: &str,
    out_w: u32,
    out_h: u32,
    target_fps: u32,
    next_fade: f64,
) -> String {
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
    let scale_filter = if scale_mode == "fit" && zoom <= 1.01 {
        format!("scale={out_w}:{out_h}:force_original_aspect_ratio=decrease:flags=bilinear,pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:color=black")
    } else if scale_mode == "fit" {
        format!(
            "scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=bilinear,pad=max(iw\\,{out_w}):max(ih\\,{out_h}):(ow-iw)/2:(oh-ih)/2:color=black,crop={out_w}:{out_h}:'max(0,min(iw-{out_w},(iw-{out_w})/2+({pan_x:.3})*(iw-{out_w})/2))':'max(0,min(ih-{out_h},(ih-{out_h})/2+({pan_y:.3})*(ih-{out_h})/2))'"
        )
    } else {
        format!(
            "scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=bilinear,crop={out_w}:{out_h}:'max(0,min(iw-{out_w},(iw-{out_w})/2+({pan_x:.3})*(iw-{out_w})/2))':'max(0,min(ih-{out_h},(ih-{out_h})/2+({pan_y:.3})*(ih-{out_h})/2))'"
        )
    };
    xforms.push(scale_filter);

    if let Some(color_f) = build_ffmpeg_color_filter(
        clip.color_preset.as_deref().unwrap_or("none"),
        clip.filter_intensity.unwrap_or(1.0),
    ) {
        xforms.push(color_f);
    }

    let extra_pad = if next_fade > 0.0 { 0.05 } else { 0.0 };
    let clip_trim = clip.duration + next_fade + extra_pad;
    let xform_chain = xforms.join(",");
    let pad_tail = if next_fade > 0.0 {
        format!(",tpad=stop_mode=clone:stop_duration={:.3}", next_fade + 0.10)
    } else {
        String::new()
    };
    let pts_prefix = if (speed - 1.0).abs() <= 0.005 {
        "setpts=PTS-STARTPTS".to_string()
    } else {
        format!("setpts=(PTS-STARTPTS)/{speed:.4}")
    };

    if target_fps > 30 {
        format!(
            "{pts_prefix},trim=duration={clip_trim:.4},setpts=PTS-STARTPTS,{xform_chain},fps={target_fps}{pad_tail},trim=duration={clip_trim:.4},setpts=PTS-STARTPTS,setsar=1,format=yuv420p"
        )
    } else {
        format!(
            "{pts_prefix},fps={target_fps}{pad_tail},trim=duration={clip_trim:.4},setpts=PTS-STARTPTS,{xform_chain},setsar=1,format=yuv420p"
        )
    }
}

async fn run_cancellable_ffmpeg(
    mut cmd: tokio::process::Command,
    cancel: &CancelToken,
    out_file: &Path,
    on_progress: Option<(&AppHandle, &str, f64, f64, f64, String)>,
) -> Result<(), String> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Gagal memulai FFmpeg Smart Cache: {e}"))?;
    let pid = child.id().unwrap_or(0);
    if pid > 0 {
        cancel.register_pid(pid);
    }

    let stdout = child.stdout.take();
    let mut cancelled = false;

    if let Some(out_pipe) = stdout {
        let mut reader = BufReader::new(out_pipe).lines();
        loop {
            if cancel.is_cancelled() {
                cancelled = true;
                let _ = child.kill().await;
                if pid > 0 {
                    kill_pid_tree(pid);
                }
                break;
            }
            let line_opt = tokio::select! {
                _ = cancel.cancelled() => {
                    cancelled = true;
                    let _ = child.kill().await;
                    if pid > 0 {
                        kill_pid_tree(pid);
                    }
                    break;
                }
                res = reader.next_line() => res,
            };
            let Ok(Some(line)) = line_opt else {
                break;
            };
            if let Some((app, hash_key, base_pct, span_pct, total_sec, label)) = on_progress.as_ref() {
                if let Some(us_str) = line.strip_prefix("out_time_us=") {
                    if let Ok(us) = us_str.trim().parse::<f64>() {
                        let frac = (us / 1_000_000.0 / total_sec.max(0.1)).clamp(0.0, 1.0);
                        let pct = (*base_pct + frac * *span_pct).clamp(0.0, 99.0);
                        let _ = app.emit(
                            "render-cache-progress",
                            RenderCacheProgressEvent {
                                percent: pct,
                                message: label.clone(),
                                done: false,
                                hash_key: (*hash_key).to_string(),
                            },
                        );
                    }
                }
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Gagal menunggu FFmpeg Smart Cache: {e}"))?;
    if pid > 0 {
        cancel.unregister_pid(pid);
    }
    if cancelled || cancel.is_cancelled() {
        let _ = fs::remove_file(out_file);
        return Err("Smart Pre-render dibatalkan.".to_string());
    }
    if !status.success() {
        let _ = fs::remove_file(out_file);
        return Err("Proses FFmpeg Smart Cache gagal.".to_string());
    }
    Ok(())
}

async fn render_single_clip_segment(
    app: &AppHandle,
    ffmpeg_bin: &Path,
    clip: &TimelineClip,
    scale_mode: &str,
    out_w: u32,
    out_h: u32,
    target_fps: u32,
    next_fade: f64,
    encoder: &str,
    out_file: &Path,
    cancel: &CancelToken,
    hash_key: &str,
    base_pct: f64,
    span_pct: f64,
    label: String,
) -> Result<(), String> {
    let speed = clip.speed.unwrap_or(1.0).clamp(0.5, 2.0);
    let extra = if next_fade > 0.0 {
        next_fade + 0.20
    } else {
        0.08
    };
    let input_dur = (clip.duration + extra) * speed;
    let vf = build_single_clip_vf(clip, scale_mode, out_w, out_h, target_fps, next_fade);

    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-threads", "0"]);
    if cfg!(target_os = "windows") && encoder != "libx264" {
        cmd.args(["-hwaccel", "d3d11va"]);
    }
    cmd.arg("-ss")
        .arg(format!("{:.4}", clip.source_start))
        .arg("-t")
        .arg(format!("{:.4}", input_dur))
        .arg("-i")
        .arg(&clip.source_path)
        .args(["-an", "-sn", "-vf", &vf])
        .arg("-r")
        .arg(target_fps.to_string())
        .arg(ffmpeg_fps_mode_flag(ffmpeg_bin))
        .arg("cfr");

    for arg in encoder_args_for(encoder, target_fps) {
        cmd.arg(arg);
    }
    cmd.args(["-movflags", "+faststart", "-progress", "pipe:1", "-nostats"])
        .arg(out_file);

    run_cancellable_ffmpeg(
        cmd,
        cancel,
        out_file,
        Some((
            app,
            hash_key,
            base_pct,
            span_pct,
            clip.duration + next_fade,
            label,
        )),
    )
    .await
}

async fn stitch_cached_segments(
    app: &AppHandle,
    ffmpeg_bin: &Path,
    dir: &Path,
    clip_paths: &[PathBuf],
    clips: &[TimelineClip],
    boundary_transitions: &[Option<(&'static str, f64)>],
    total_duration: f64,
    target_fps: u32,
    encoder: &str,
    allow_stream_copy: bool,
    out_file: &Path,
    cancel: &CancelToken,
    hash_key: &str,
) -> Result<(), String> {
    let has_any_xfade = boundary_transitions.iter().any(|t| t.is_some());

    if !has_any_xfade && allow_stream_copy {
        let list_path = dir.join(format!("concat_{hash_key}.txt"));
        let mut lines = String::new();
        for p in clip_paths {
            let escaped = p
                .to_string_lossy()
                .replace('\\', "/")
                .replace('\'', "'\\''");
            lines.push_str(&format!("file '{escaped}'\n"));
        }
        fs::write(&list_path, lines).map_err(|e| format!("Gagal menulis daftar concat: {e}"))?;

        let mut cmd = create_tokio_command(ffmpeg_bin);
        cmd.args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
        ])
        .arg(&list_path)
        .args([
            "-t",
            &format!("{total_duration:.6}"),
            "-an",
            "-c:v",
            "copy",
            "-movflags",
            "+faststart",
            "-progress",
            "pipe:1",
            "-nostats",
        ])
        .arg(out_file);

        let res = run_cancellable_ffmpeg(
            cmd,
            cancel,
            out_file,
            Some((
                app,
                hash_key,
                84.0,
                15.0,
                total_duration,
                "Menggabungkan segmen cache (stream-copy)...".to_string(),
            )),
        )
        .await;
        let _ = fs::remove_file(&list_path);
        return res;
    }

    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.args([
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-filter_complex_threads",
        "4",
    ]);
    for p in clip_paths {
        cmd.args(["-threads", "2", "-i"]).arg(p);
    }

    let n_clips = clips.len();
    let mut filter_parts: Vec<String> = Vec::with_capacity(n_clips * 4 + 4);
    let mut concat_parts: Vec<String> = Vec::with_capacity(n_clips * 2);

    for i in 0..n_clips {
        let dur = clips[i].duration;
        let d_in = if i > 0 {
            boundary_transitions[i].map(|(_, d)| d).unwrap_or(0.0)
        } else {
            0.0
        };
        let d_out = if i + 1 < n_clips {
            boundary_transitions[i + 1].map(|(_, d)| d).unwrap_or(0.0)
        } else {
            0.0
        };
        let need_head = d_in > 0.0;
        let need_tail = d_out > 0.0;

        if need_head && need_tail {
            filter_parts.push(format!("[{i}:v]setpts=PTS-STARTPTS,split=3[vh{i}][vb{i}][vt{i}]"));
            filter_parts.push(format!(
                "[vh{i}]trim=start=0:duration={:.4},setpts=PTS-STARTPTS,fps={target_fps},settb=1/{target_fps}[head{i}]",
                d_in + 0.04
            ));
            filter_parts.push(format!(
                "[vb{i}]trim=start={d_in:.4}:end={dur:.4},setpts=PTS-STARTPTS[body{i}]"
            ));
            filter_parts.push(format!(
                "[vt{i}]trim=start={dur:.4}:duration={:.4},setpts=PTS-STARTPTS,fps={target_fps},settb=1/{target_fps}[tail{i}]",
                d_out + 0.04
            ));
        } else if need_head {
            filter_parts.push(format!("[{i}:v]setpts=PTS-STARTPTS,split=2[vh{i}][vb{i}]"));
            filter_parts.push(format!(
                "[vh{i}]trim=start=0:duration={:.4},setpts=PTS-STARTPTS,fps={target_fps},settb=1/{target_fps}[head{i}]",
                d_in + 0.04
            ));
            filter_parts.push(format!(
                "[vb{i}]trim=start={d_in:.4}:end={dur:.4},setpts=PTS-STARTPTS[body{i}]"
            ));
        } else if need_tail {
            filter_parts.push(format!("[{i}:v]setpts=PTS-STARTPTS,split=2[vb{i}][vt{i}]"));
            filter_parts.push(format!(
                "[vb{i}]trim=start=0:end={dur:.4},setpts=PTS-STARTPTS[body{i}]"
            ));
            filter_parts.push(format!(
                "[vt{i}]trim=start={dur:.4}:duration={:.4},setpts=PTS-STARTPTS,fps={target_fps},settb=1/{target_fps}[tail{i}]",
                d_out + 0.04
            ));
        }
    }

    for i in 0..n_clips {
        if i > 0 {
            if let Some((xf_name, d)) = boundary_transitions[i] {
                let prev_i = i - 1;
                filter_parts.push(format!(
                    "[tail{prev_i}][head{i}]xfade=transition={xf_name}:duration={d:.4}:offset=0,trim=duration={d:.4},setpts=PTS-STARTPTS[tr{i}]"
                ));
                concat_parts.push(format!("[tr{i}]"));
            }
        }
        let has_edge = (i > 0 && boundary_transitions[i].is_some())
            || (i + 1 < n_clips && boundary_transitions[i + 1].is_some());
        if has_edge {
            concat_parts.push(format!("[body{i}]"));
        } else {
            concat_parts.push(format!("[{i}:v]"));
        }
    }

    let joined_parts = concat_parts.concat();
    filter_parts.push(format!(
        "{joined_parts}concat=n={}:v=1:a=0,trim=duration={:.6},setpts=PTS-STARTPTS[vout]",
        concat_parts.len(),
        total_duration
    ));

    let filter_complex = filter_parts.join(";");
    cmd.arg("-filter_complex")
        .arg(&filter_complex)
        .args(["-map", "[vout]", "-an"])
        .arg("-r")
        .arg(target_fps.to_string())
        .arg(ffmpeg_fps_mode_flag(ffmpeg_bin))
        .arg("cfr");

    for arg in encoder_args_for(encoder, target_fps) {
        cmd.arg(arg);
    }
    cmd.args(["-movflags", "+faststart", "-progress", "pipe:1", "-nostats"])
        .arg(out_file);

    run_cancellable_ffmpeg(
        cmd,
        cancel,
        out_file,
        Some((
            app,
            hash_key,
            82.0,
            17.0,
            total_duration,
            format!("Menggabungkan transisi Smart Cache ({encoder})..."),
        )),
    )
    .await
}

#[tauri::command]
pub async fn prerender_timeline_cache(
    app: AppHandle,
    state: State<'_, AppState>,
    request: SmartCacheRequest,
) -> Result<RenderCacheStatus, String> {
    if request.clips.is_empty() || request.total_duration <= 0.1 {
        return Err("Timeline kosong untuk di-pre-render.".to_string());
    }
    let storage_root = get_storage_root(&app, &state)?;
    let dir = render_cache_dir(&storage_root);
    fs::create_dir_all(&dir).map_err(|e| format!("Gagal membuat folder render-cache: {e}"))?;

    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let target_fps = request.target_fps.unwrap_or(60).clamp(24, 60);
    let hash_key = compute_timeline_cache_hash(
        &request.clips,
        &request.scale_mode,
        request.aspect_ratio.as_deref(),
        target_fps,
        request.transition_mode.as_deref(),
        request.total_duration,
    );
    let final_path = dir.join(format!("base_{hash_key}.mp4"));
    if is_valid_cached_mp4(&final_path) {
        let (total_cache_files, total_cache_bytes) = scan_render_cache_totals(&dir);
        let cached_bytes = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
        return Ok(RenderCacheStatus {
            base_cached: true,
            cached_path: Some(final_path.to_string_lossy().to_string()),
            cached_bytes,
            cached_clip_count: request.clips.len(),
            total_clip_count: request.clips.len(),
            total_cache_files,
            total_cache_bytes,
            hash_key,
        });
    }

    let cancel = create_cancel_token(&state, &state.cancel_render_cache);
    let primary_encoder = state
        .selected_encoder
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "libx264".to_string());
    if primary_encoder != "libx264" {
        shutdown_whisper_daemon(&state);
        unload_all_loaded_models().await;
    }

    let (out_w, out_h) = resolve_export_dimensions(request.aspect_ratio.as_deref());
    let boundary_transitions =
        resolve_boundary_transitions(&request.clips, request.transition_mode.as_deref());
    let n_clips = request.clips.len();

    let sem = Arc::new(Semaphore::new(2));
    let completed = Arc::new(AtomicUsize::new(0));
    let had_mixed_encoder = Arc::new(AtomicBool::new(false));
    let mut keep_set: HashSet<PathBuf> = HashSet::new();

    let clip_jobs = request.clips.iter().enumerate().map(|(i, clip)| {
        let app_c = app.clone();
        let ff_c = ffmpeg_bin.clone();
        let dir_c = dir.clone();
        let clip_c = clip.clone();
        let scale_c = request.scale_mode.clone();
        let aspect_c = request.aspect_ratio.clone();
        let enc_c = primary_encoder.clone();
        let cancel_c = cancel.clone();
        let hash_c = hash_key.clone();
        let sem_c = sem.clone();
        let done_c = completed.clone();
        let mixed_c = had_mixed_encoder.clone();
        let next_fade = if i + 1 < n_clips {
            boundary_transitions[i + 1].map(|(_, d)| d).unwrap_or(0.0)
        } else {
            0.0
        };

        async move {
            if cancel_c.is_cancelled() {
                return Err("Smart Pre-render dibatalkan.".to_string());
            }
            let seg_hash = compute_clip_segment_hash(
                &clip_c,
                &scale_c,
                aspect_c.as_deref(),
                target_fps,
                next_fade,
                &enc_c,
            );
            let seg_path = dir_c.join(format!("clip_{seg_hash}.mp4"));
            if is_valid_cached_mp4(&seg_path) {
                let c_done = done_c.fetch_add(1, Ordering::SeqCst) + 1;
                let pct = ((c_done as f64) / (n_clips.max(1) as f64) * 80.0).clamp(0.0, 80.0);
                let _ = app_c.emit(
                    "render-cache-progress",
                    RenderCacheProgressEvent {
                        percent: pct,
                        message: format!("Klip {c_done}/{n_clips} (Cache Hit)"),
                        done: false,
                        hash_key: hash_c,
                    },
                );
                return Ok((i, seg_path));
            }

            let _permit = sem_c
                .acquire_owned()
                .await
                .map_err(|_| "Worker Smart Cache terhenti.".to_string())?;
            if cancel_c.is_cancelled() {
                return Err("Smart Pre-render dibatalkan.".to_string());
            }

            let tmp_seg = dir_c.join(format!("clip_{seg_hash}.{i}.part.mp4"));
            let base_pct = ((done_c.load(Ordering::SeqCst) as f64) / (n_clips.max(1) as f64) * 80.0).clamp(0.0, 78.0);
            let span_pct = 80.0 / (n_clips.max(1) as f64);
            let seg_res = render_single_clip_segment(
                &app_c,
                &ff_c,
                &clip_c,
                &scale_c,
                out_w,
                out_h,
                target_fps,
                next_fade,
                &enc_c,
                &tmp_seg,
                &cancel_c,
                &hash_c,
                base_pct,
                span_pct,
                format!("Pre-render paralel klip {}/{n_clips} ({enc_c})...", i + 1),
            )
            .await;

            let mut final_seg_path = seg_path;
            if seg_res.is_err() && !cancel_c.is_cancelled() && enc_c != "libx264" {
                mixed_c.store(true, Ordering::SeqCst);
                let cpu_hash = compute_clip_segment_hash(
                    &clip_c,
                    &scale_c,
                    aspect_c.as_deref(),
                    target_fps,
                    next_fade,
                    "libx264",
                );
                final_seg_path = dir_c.join(format!("clip_{cpu_hash}.mp4"));
                render_single_clip_segment(
                    &app_c,
                    &ff_c,
                    &clip_c,
                    &scale_c,
                    out_w,
                    out_h,
                    target_fps,
                    next_fade,
                    "libx264",
                    &tmp_seg,
                    &cancel_c,
                    &hash_c,
                    base_pct,
                    span_pct,
                    format!("Pre-render paralel klip {}/{n_clips} (libx264)...", i + 1),
                )
                .await?;
            } else {
                seg_res?;
            }

            if final_seg_path.exists() {
                let _ = fs::remove_file(&final_seg_path);
            }
            fs::rename(&tmp_seg, &final_seg_path)
                .map_err(|e| format!("Gagal menyimpan segmen cache klip {}: {e}", i + 1))?;
            let c_done = done_c.fetch_add(1, Ordering::SeqCst) + 1;
            let pct = ((c_done as f64) / (n_clips.max(1) as f64) * 80.0).clamp(0.0, 80.0);
            let _ = app_c.emit(
                "render-cache-progress",
                RenderCacheProgressEvent {
                    percent: pct,
                    message: format!("Segmen {c_done}/{n_clips} selesai"),
                    done: false,
                    hash_key: hash_c,
                },
            );
            Ok((i, final_seg_path))
        }
    });

    let job_results = join_all(clip_jobs).await;
    let mut indexed_paths: Vec<(usize, PathBuf)> = Vec::with_capacity(n_clips);
    for res in job_results {
        indexed_paths.push(res?);
    }
    indexed_paths.sort_by_key(|(idx, _)| *idx);
    let mut clip_paths: Vec<PathBuf> = Vec::with_capacity(n_clips);
    for (_, p) in indexed_paths {
        keep_set.insert(p.clone());
        clip_paths.push(p);
    }
    let active_encoder = primary_encoder.clone();
    let allow_stream_copy = !had_mixed_encoder.load(Ordering::SeqCst);

    let tmp_base = dir.join(format!("base_{hash_key}.part.mp4"));
    let stitch_res = stitch_cached_segments(
        &app,
        &ffmpeg_bin,
        &dir,
        &clip_paths,
        &request.clips,
        &boundary_transitions,
        request.total_duration,
        target_fps,
        &active_encoder,
        allow_stream_copy,
        &tmp_base,
        &cancel,
        &hash_key,
    )
    .await;

    if stitch_res.is_err() && !cancel.is_cancelled() && active_encoder != "libx264" {
        stitch_cached_segments(
            &app,
            &ffmpeg_bin,
            &dir,
            &clip_paths,
            &request.clips,
            &boundary_transitions,
            request.total_duration,
            target_fps,
            "libx264",
            false,
            &tmp_base,
            &cancel,
            &hash_key,
        )
        .await?;
    } else {
        stitch_res?;
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&tmp_base, &final_path)
        .map_err(|e| format!("Gagal menyimpan hasil Smart Pre-render: {e}"))?;
    keep_set.insert(final_path.clone());

    prune_render_cache_if_needed(&dir, &keep_set);

    let _ = app.emit(
        "render-cache-progress",
        RenderCacheProgressEvent {
            percent: 100.0,
            message: "Smart Render Cache siap!".to_string(),
            done: true,
            hash_key: hash_key.clone(),
        },
    );

    let cached_bytes = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
    let (total_cache_files, total_cache_bytes) = scan_render_cache_totals(&dir);
    Ok(RenderCacheStatus {
        base_cached: true,
        cached_path: Some(final_path.to_string_lossy().to_string()),
        cached_bytes,
        cached_clip_count: n_clips,
        total_clip_count: n_clips,
        total_cache_files,
        total_cache_bytes,
        hash_key,
    })
}

#[tauri::command]
pub async fn clear_render_cache(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<u64, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let dir = render_cache_dir(&storage_root);
    let Ok(rd) = fs::read_dir(&dir) else {
        return Ok(0);
    };
    let mut freed = 0u64;
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_file() {
            let len = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            if fs::remove_file(&p).is_ok() {
                freed += len;
            }
        }
    }
    Ok(freed)
}
