use crate::env_manager::{
    create_std_command, create_tokio_command, get_ffmpeg_and_ffprobe, kill_pid_tree, AppState,
};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, State};
use tokio::io::AsyncReadExt;

const STREAM_FPS: f64 = 30.0;
const STREAM_RING_CAP: usize = 14;
const SEEK_CACHE_CAP: usize = 160;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewDecoderInfo {
    pub backend: String,
    pub hardware_accelerated: bool,
    pub seek_cache_entries: usize,
    pub active_streams: usize,
}

#[derive(Clone)]
struct CachedMediaDims {
    width: u32,
    height: u32,
    duration: f64,
}

#[derive(Clone)]
struct SeekCacheEntry {
    key: String,
    packet: Arc<Vec<u8>>,
    last_used: Instant,
}

struct StreamFrame {
    pts_sec: f64,
    yuv: Vec<u8>,
}

struct StreamRingState {
    frames: VecDeque<StreamFrame>,
    eof: bool,
    notify: Arc<tokio::sync::Notify>,
}

struct ActiveSlotStream {
    path: String,
    out_w: u32,
    out_h: u32,
    pid: u32,
    last_pts: f64,
    last_packet: Option<Arc<Vec<u8>>>,
    ring: Arc<tokio::sync::Mutex<StreamRingState>>,
    reader_task: tokio::task::JoinHandle<()>,
}

static MEDIA_DIMS_CACHE: OnceLock<Mutex<HashMap<String, CachedMediaDims>>> = OnceLock::new();
static SEEK_FRAME_CACHE: OnceLock<Mutex<Vec<SeekCacheEntry>>> = OnceLock::new();
static SLOT_STREAMS: OnceLock<tokio::sync::Mutex<HashMap<String, ActiveSlotStream>>> =
    OnceLock::new();
static HW_DECODE_BACKEND: OnceLock<String> = OnceLock::new();
static HW_DECODE_SKIP_PATHS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn dims_cache() -> &'static Mutex<HashMap<String, CachedMediaDims>> {
    MEDIA_DIMS_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn seek_cache() -> &'static Mutex<Vec<SeekCacheEntry>> {
    SEEK_FRAME_CACHE.get_or_init(|| Mutex::new(Vec::new()))
}

fn slot_streams() -> &'static tokio::sync::Mutex<HashMap<String, ActiveSlotStream>> {
    SLOT_STREAMS.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()))
}

fn hw_skip_paths() -> &'static Mutex<HashSet<String>> {
    HW_DECODE_SKIP_PATHS.get_or_init(|| Mutex::new(HashSet::new()))
}

pub fn detect_hw_decode_backend(ffmpeg_bin: &Path, selected_encoder: &str) -> &'static str {
    HW_DECODE_BACKEND
        .get_or_init(|| {
            let out = create_std_command(ffmpeg_bin)
                .args(["-hide_banner", "-hwaccels"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .output();
            let supported: HashSet<String> = match out {
                Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .map(|l| l.trim().to_ascii_lowercase())
                    .filter(|l| !l.is_empty() && !l.contains("hardware acceleration"))
                    .collect(),
                _ => HashSet::new(),
            };

            let preferred: &[&str] = if cfg!(target_os = "windows") {
                if selected_encoder == "h264_nvenc" {
                    &["d3d11va", "cuda", "dxva2"]
                } else if selected_encoder == "h264_qsv" {
                    &["d3d11va", "qsv", "dxva2"]
                } else {
                    &["d3d11va", "dxva2"]
                }
            } else if cfg!(target_os = "macos") {
                &["videotoolbox"]
            } else {
                &["vaapi", "cuda", "vulkan"]
            };

            for candidate in preferred {
                if supported.contains(*candidate) {
                    return (*candidate).to_string();
                }
            }
            "cpu".to_string()
        })
        .as_str()
}

fn should_use_hw_for_path(backend: &str, path: &str) -> bool {
    if backend == "cpu" {
        return false;
    }
    if let Ok(g) = hw_skip_paths().lock() {
        if g.contains(path) {
            return false;
        }
    }
    true
}

fn mark_hw_skip_path(path: &str) {
    if let Ok(mut g) = hw_skip_paths().lock() {
        if g.len() > 256 {
            g.clear();
        }
        g.insert(path.to_string());
    }
}

fn get_cached_dims(ffprobe_bin: &Path, path: &str) -> CachedMediaDims {
    if let Ok(g) = dims_cache().lock() {
        if let Some(d) = g.get(path) {
            return d.clone();
        }
    }
    let out = create_std_command(ffprobe_bin)
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height:format=duration",
            "-of",
            "json",
        ])
        .arg(path)
        .output();

    let mut dims = CachedMediaDims {
        width: 1080,
        height: 1920,
        duration: 60.0,
    };
    if let Ok(o) = out {
        if o.status.success() {
            if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&o.stdout) {
                if let Some(s) = val
                    .get("streams")
                    .and_then(|v| v.as_array())
                    .and_then(|a| a.first())
                {
                    if let Some(w) = s.get("width").and_then(|v| v.as_u64()) {
                        dims.width = (w as u32).max(2);
                    }
                    if let Some(h) = s.get("height").and_then(|v| v.as_u64()) {
                        dims.height = (h as u32).max(2);
                    }
                }
                if let Some(d) = val
                    .get("format")
                    .and_then(|v| v.get("duration"))
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<f64>().ok())
                {
                    if d > 0.05 {
                        dims.duration = d;
                    }
                }
            }
        }
    }
    if let Ok(mut g) = dims_cache().lock() {
        if g.len() > 256 {
            g.clear();
        }
        g.insert(path.to_string(), dims.clone());
    }
    dims
}

fn compute_even_scaled_size(src_w: u32, src_h: u32, max_dim: u32) -> (u32, u32) {
    let cap = max_dim.clamp(240, 1080);
    let sw = src_w.max(2) as f64;
    let sh = src_h.max(2) as f64;
    let max_side = sw.max(sh);
    let scale = if max_side > cap as f64 {
        cap as f64 / max_side
    } else {
        1.0
    };
    let ow = (((sw * scale).round() as u32) & !1).max(2);
    let oh = (((sh * scale).round() as u32) & !1).max(2);
    (ow, oh)
}

fn build_frame_packet(w: u32, h: u32, pts_sec: f64, yuv: &[u8]) -> Vec<u8> {
    let pts_ms = (pts_sec.max(0.0) * 1000.0).round() as u32;
    let mut pkt = Vec::with_capacity(16 + yuv.len());
    pkt.extend_from_slice(&w.to_le_bytes());
    pkt.extend_from_slice(&h.to_le_bytes());
    pkt.extend_from_slice(&pts_ms.to_le_bytes());
    pkt.extend_from_slice(&1u32.to_le_bytes());
    pkt.extend_from_slice(yuv);
    pkt
}

fn get_seek_cached(key: &str) -> Option<Arc<Vec<u8>>> {
    let mut g = seek_cache().lock().ok()?;
    if let Some(entry) = g.iter_mut().find(|e| e.key == key) {
        entry.last_used = Instant::now();
        return Some(entry.packet.clone());
    }
    None
}

fn put_seek_cached(key: String, packet: Arc<Vec<u8>>) {
    let Ok(mut g) = seek_cache().lock() else {
        return;
    };
    if let Some(existing) = g.iter_mut().find(|e| e.key == key) {
        existing.packet = packet;
        existing.last_used = Instant::now();
        return;
    }
    if g.len() >= SEEK_CACHE_CAP {
        if let Some((oldest_idx, _)) = g
            .iter()
            .enumerate()
            .min_by_key(|(_, e)| e.last_used)
        {
            g.swap_remove(oldest_idx);
        }
    }
    g.push(SeekCacheEntry {
        key,
        packet,
        last_used: Instant::now(),
    });
}

fn unregister_preview_pid(state: &AppState, pid: u32) {
    if let Ok(mut g) = state.preview_pids.lock() {
        g.retain(|&p| p != pid);
    }
}

fn register_preview_pid(state: &AppState, pid: u32) {
    if let Ok(mut g) = state.preview_pids.lock() {
        if !g.contains(&pid) {
            g.push(pid);
        }
    }
}

fn shutdown_slot_stream(state: &AppState, stream: ActiveSlotStream) {
    stream.reader_task.abort();
    unregister_preview_pid(state, stream.pid);
    std::thread::spawn(move || {
        kill_pid_tree(stream.pid);
    });
}

async fn spawn_slot_stream(
    state: &AppState,
    ffmpeg_bin: &Path,
    path: &str,
    start_t: f64,
    out_w: u32,
    out_h: u32,
    hw_backend: Option<&str>,
) -> Result<ActiveSlotStream, String> {
    let frame_bytes = (out_w as usize) * (out_h as usize) * 3 / 2;
    let vf = format!("scale={out_w}:{out_h}:flags=fast_bilinear,fps={STREAM_FPS},format=yuv420p");

    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.args(["-hide_banner", "-loglevel", "error", "-threads", "2"]);
    if let Some(hw) = hw_backend {
        cmd.args(["-hwaccel", hw]);
    }
    cmd.args(["-accurate_seek", "-ss"])
        .arg(format!("{start_t:.4}"))
        .args(["-i"])
        .arg(path)
        .args([
            "-an",
            "-sn",
            "-flags",
            "low_delay",
            "-vf",
            &vf,
            "-f",
            "rawvideo",
            "-pix_fmt",
            "yuv420p",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Gagal memulai stream preview: {e}"))?;
    let pid = child.id().unwrap_or(0);
    if pid > 0 {
        register_preview_pid(state, pid);
    }
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Gagal membuka pipa preview stdout.".to_string())?;

    let notify = Arc::new(tokio::sync::Notify::new());
    let ring = Arc::new(tokio::sync::Mutex::new(StreamRingState {
        frames: VecDeque::with_capacity(STREAM_RING_CAP + 2),
        eof: false,
        notify: notify.clone(),
    }));

    let ring_c = ring.clone();
    let preview_pids_c = state.preview_pids.clone();
    let path_for_skip = path.to_string();
    let used_hw = hw_backend.is_some();
    let reader_task = tokio::spawn(async move {
        let mut frame_idx: u64 = 0;
        loop {
            loop {
                let len = { ring_c.lock().await.frames.len() };
                if len < STREAM_RING_CAP {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(6)).await;
            }
            let mut buf = vec![0u8; frame_bytes];
            if stdout.read_exact(&mut buf).await.is_err() {
                if used_hw && frame_idx == 0 {
                    mark_hw_skip_path(&path_for_skip);
                }
                let mut g = ring_c.lock().await;
                g.eof = true;
                g.notify.notify_waiters();
                break;
            }
            let pts_sec = start_t + (frame_idx as f64) / STREAM_FPS;
            frame_idx += 1;
            let mut g = ring_c.lock().await;
            g.frames.push_back(StreamFrame { pts_sec, yuv: buf });
            g.notify.notify_waiters();
        }
        let _ = child.kill().await;
        let _ = child.wait().await;
        if pid > 0 {
            if let Ok(mut pg) = preview_pids_c.lock() {
                pg.retain(|&p| p != pid);
            }
        }
    });

    Ok(ActiveSlotStream {
        path: path.to_string(),
        out_w,
        out_h,
        pid,
        last_pts: start_t,
        last_packet: None,
        ring,
        reader_task,
    })
}

async fn run_single_seek_attempt(
    ffmpeg_bin: &Path,
    path: &str,
    try_t: f64,
    out_w: u32,
    out_h: u32,
    hw_backend: Option<&str>,
) -> Option<Vec<u8>> {
    let frame_bytes = (out_w as usize) * (out_h as usize) * 3 / 2;
    let vf = format!("scale={out_w}:{out_h}:flags=fast_bilinear,format=yuv420p");
    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.args(["-hide_banner", "-loglevel", "error", "-threads", "2"]);
    if let Some(hw) = hw_backend {
        cmd.args(["-hwaccel", hw]);
    }
    if try_t > 1.5 {
        let coarse = (try_t - 1.5).max(0.0);
        let fine = try_t - coarse;
        cmd.args(["-ss"])
            .arg(format!("{coarse:.4}"))
            .args(["-i"])
            .arg(path)
            .args(["-ss"])
            .arg(format!("{fine:.4}"));
    } else if try_t > 0.01 {
        cmd.args(["-i"])
            .arg(path)
            .args(["-ss"])
            .arg(format!("{try_t:.4}"));
    } else {
        cmd.args(["-i"]).arg(path);
    }
    cmd.args([
        "-an",
        "-sn",
        "-frames:v",
        "1",
        "-vf",
        &vf,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "yuv420p",
        "pipe:1",
    ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    if let Ok(out) = cmd.output().await {
        if out.status.success() && out.stdout.len() >= frame_bytes {
            return Some(out.stdout[..frame_bytes].to_vec());
        }
    }
    None
}

async fn extract_single_seek_frame(
    ffmpeg_bin: &Path,
    path: &str,
    seek_t: f64,
    out_w: u32,
    out_h: u32,
    hw_backend: Option<&str>,
) -> Result<Vec<u8>, String> {
    let attempts: [f64; 2] = if seek_t > 0.25 {
        [seek_t, (seek_t - 0.25).max(0.0)]
    } else {
        [seek_t, 0.0]
    };

    if let Some(hw) = hw_backend {
        if let Some(yuv) = run_single_seek_attempt(ffmpeg_bin, path, attempts[0], out_w, out_h, Some(hw)).await {
            return Ok(yuv);
        }
        mark_hw_skip_path(path);
    }

    for (idx, try_t) in attempts.iter().enumerate() {
        if idx > 0 && (*try_t - attempts[0]).abs() < 0.01 {
            break;
        }
        if let Some(yuv) = run_single_seek_attempt(ffmpeg_bin, path, *try_t, out_w, out_h, None).await {
            return Ok(yuv);
        }
    }
    Err("Frame preview kosong dari FFmpeg.".to_string())
}

#[tauri::command]
pub async fn get_preview_decoder_info(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<PreviewDecoderInfo, String> {
    let selected_encoder = state
        .selected_encoder
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "libx264".to_string());
    let backend = match get_ffmpeg_and_ffprobe(&app, &state) {
        Ok((ffmpeg_bin, _)) => {
            let ff_c = ffmpeg_bin.clone();
            let enc_c = selected_encoder.clone();
            tokio::task::spawn_blocking(move || detect_hw_decode_backend(&ff_c, &enc_c).to_string())
                .await
                .unwrap_or_else(|_| "cpu".to_string())
        }
        Err(_) => "cpu".to_string(),
    };
    let seek_cache_entries = seek_cache().lock().map(|g| g.len()).unwrap_or(0);
    let active_streams = slot_streams().lock().await.len();
    Ok(PreviewDecoderInfo {
        hardware_accelerated: backend != "cpu",
        backend,
        seek_cache_entries,
        active_streams,
    })
}

#[tauri::command]
pub async fn decode_preview_frame(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    time_sec: f64,
    max_dim: Option<u32>,
    is_playing: Option<bool>,
    slot: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let cached_dims = dims_cache().lock().ok().and_then(|g| g.get(&path).cloned());
    let cached_hw = HW_DECODE_BACKEND.get().map(|s| s.as_str());

    let (dims, hw_backend_str) = match (cached_dims, cached_hw) {
        (Some(d), Some(b)) => (d, b),
        _ => {
            if !Path::new(&path).is_file() {
                return Err("File video tidak ditemukan.".to_string());
            }
            let selected_encoder = state
                .selected_encoder
                .lock()
                .map(|g| g.clone())
                .unwrap_or_else(|_| "libx264".to_string());
            let path_c = path.clone();
            let fp_c = ffprobe_bin.clone();
            let ff_c = ffmpeg_bin.clone();
            tokio::task::spawn_blocking(move || {
                let d = get_cached_dims(&fp_c, &path_c);
                let b = detect_hw_decode_backend(&ff_c, &selected_encoder);
                (d, b)
            })
            .await
            .map_err(|e| format!("Probe dimensi gagal: {e}"))?
        }
    };

    let hw_opt = if should_use_hw_for_path(hw_backend_str, &path) {
        Some(hw_backend_str)
    } else {
        None
    };

    let (out_w, out_h) = compute_even_scaled_size(dims.width, dims.height, max_dim.unwrap_or(480));
    let safe_t = time_sec.max(0.0).min((dims.duration - 0.04).max(0.0));
    let playing = is_playing.unwrap_or(false);
    let slot_key = slot.unwrap_or_else(|| "A".to_string());
    let bucket_ms = ((safe_t * 1000.0) / 33.0).round() as u64 * 33;
    let cache_key = format!("{path}|{out_w}x{out_h}|{bucket_ms}");

    if !playing {
        if let Some(cached) = get_seek_cached(&cache_key) {
            return Ok(tauri::ipc::Response::new((*cached).clone()));
        }
    }

    if playing {
        let mut streams = slot_streams().lock().await;
        let needs_restart = match streams.get(&slot_key) {
            Some(s) => {
                s.path != path
                    || s.out_w != out_w
                    || s.out_h != out_h
                    || safe_t < s.last_pts - 0.14
                    || safe_t > s.last_pts + 1.25
            }
            None => true,
        };

        if needs_restart {
            if let Some(old) = streams.remove(&slot_key) {
                shutdown_slot_stream(&state, old);
            }
            let stream =
                spawn_slot_stream(&state, &ffmpeg_bin, &path, safe_t, out_w, out_h, hw_opt).await?;
            streams.insert(slot_key.clone(), stream);
        }

        let (ring, last_pkt_opt) = {
            let s = streams.get(&slot_key).unwrap();
            (s.ring.clone(), s.last_packet.clone())
        };
        drop(streams);

        let wait_ms = if last_pkt_opt.is_some() { 26 } else { 220 };
        let deadline = Instant::now() + Duration::from_millis(wait_ms);
        let mut chosen: Option<StreamFrame> = None;

        loop {
            let (popped, eof, notify) = {
                let mut g = ring.lock().await;
                let mut picked = None;
                while let Some(front) = g.frames.front() {
                    if front.pts_sec + 0.025 < safe_t && g.frames.len() > 1 {
                        g.frames.pop_front();
                    } else {
                        break;
                    }
                }
                if let Some(front) = g.frames.front() {
                    if front.pts_sec <= safe_t + 0.06 || g.eof {
                        picked = g.frames.pop_front();
                    } else if (front.pts_sec - safe_t).abs() < 0.2 {
                        picked = Some(StreamFrame {
                            pts_sec: front.pts_sec,
                            yuv: front.yuv.clone(),
                        });
                    }
                }
                (picked, g.eof, g.notify.clone())
            };

            if popped.is_some() {
                chosen = popped;
                break;
            }
            if eof || Instant::now() >= deadline {
                break;
            }
            let _ = tokio::time::timeout(Duration::from_millis(20), notify.notified()).await;
        }

        if let Some(frame) = chosen {
            let pkt = Arc::new(build_frame_packet(out_w, out_h, frame.pts_sec, &frame.yuv));
            let mut streams = slot_streams().lock().await;
            if let Some(s) = streams.get_mut(&slot_key) {
                s.last_pts = frame.pts_sec;
                s.last_packet = Some(pkt.clone());
            }
            return Ok(tauri::ipc::Response::new((*pkt).clone()));
        }
        if let Some(prev_pkt) = last_pkt_opt {
            return Ok(tauri::ipc::Response::new((*prev_pkt).clone()));
        }
    }

    let hw_for_seek = if should_use_hw_for_path(hw_backend_str, &path) {
        Some(hw_backend_str)
    } else {
        None
    };
    let yuv =
        extract_single_seek_frame(&ffmpeg_bin, &path, safe_t, out_w, out_h, hw_for_seek).await?;
    let pkt = Arc::new(build_frame_packet(out_w, out_h, safe_t, &yuv));
    put_seek_cached(cache_key, pkt.clone());
    Ok(tauri::ipc::Response::new((*pkt).clone()))
}

#[tauri::command]
pub async fn stop_preview_decoders(state: State<'_, AppState>) -> Result<(), String> {
    let mut streams = slot_streams().lock().await;
    for (_, s) in streams.drain() {
        shutdown_slot_stream(&state, s);
    }
    Ok(())
}

#[tauri::command]
pub fn prioritize_video_proxy(state: State<'_, AppState>, video_id: String) {
    let clean = video_id.trim();
    if clean.is_empty() {
        return;
    }
    if let Ok(mut g) = state.proxy_priority_ids.lock() {
        g.retain(|id| id != clean);
        g.insert(0, clean.to_string());
        if g.len() > 32 {
            g.truncate(32);
        }
    }
}
