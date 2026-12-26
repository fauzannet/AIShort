use crate::env_manager::{
    create_std_command, create_tokio_command, get_ffmpeg_and_ffprobe, kill_pid_tree, AppState,
};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, State};
use tokio::io::AsyncReadExt;

const STREAM_FPS: f64 = 30.0;
const STREAM_RING_CAP: usize = 10;
const SEEK_CACHE_CAP: usize = 48;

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
    ring: Arc<tokio::sync::Mutex<StreamRingState>>,
    reader_task: tokio::task::JoinHandle<()>,
}

static MEDIA_DIMS_CACHE: OnceLock<Mutex<HashMap<String, CachedMediaDims>>> = OnceLock::new();
static SEEK_FRAME_CACHE: OnceLock<Mutex<Vec<SeekCacheEntry>>> = OnceLock::new();
static SLOT_STREAMS: OnceLock<tokio::sync::Mutex<HashMap<String, ActiveSlotStream>>> =
    OnceLock::new();

fn dims_cache() -> &'static Mutex<HashMap<String, CachedMediaDims>> {
    MEDIA_DIMS_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn seek_cache() -> &'static Mutex<Vec<SeekCacheEntry>> {
    SEEK_FRAME_CACHE.get_or_init(|| Mutex::new(Vec::new()))
}

fn slot_streams() -> &'static tokio::sync::Mutex<HashMap<String, ActiveSlotStream>> {
    SLOT_STREAMS.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()))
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
) -> Result<ActiveSlotStream, String> {
    let frame_bytes = (out_w as usize) * (out_h as usize) * 3 / 2;
    let vf = format!("scale={out_w}:{out_h}:flags=fast_bilinear,fps={STREAM_FPS},format=yuv420p");

    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.args(["-hide_banner", "-loglevel", "error", "-ss"])
        .arg(format!("{start_t:.4}"))
        .args(["-i"])
        .arg(path)
        .args(["-an", "-sn", "-vf", &vf, "-f", "rawvideo", "-pix_fmt", "yuv420p", "pipe:1"])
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
    let reader_task = tokio::spawn(async move {
        let mut frame_idx: u64 = 0;
        loop {
            loop {
                let len = { ring_c.lock().await.frames.len() };
                if len < STREAM_RING_CAP {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(8)).await;
            }
            let mut buf = vec![0u8; frame_bytes];
            if stdout.read_exact(&mut buf).await.is_err() {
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
        ring,
        reader_task,
    })
}

async fn extract_single_seek_frame(
    ffmpeg_bin: &Path,
    path: &str,
    seek_t: f64,
    out_w: u32,
    out_h: u32,
) -> Result<Vec<u8>, String> {
    let frame_bytes = (out_w as usize) * (out_h as usize) * 3 / 2;
    let vf = format!("scale={out_w}:{out_h}:flags=fast_bilinear,format=yuv420p");
    let attempts: [f64; 2] = if seek_t > 0.25 {
        [seek_t, (seek_t - 0.25).max(0.0)]
    } else {
        [seek_t, 0.0]
    };

    for (idx, try_t) in attempts.iter().enumerate() {
        if idx > 0 && (*try_t - attempts[0]).abs() < 0.01 {
            break;
        }
        let mut cmd = create_tokio_command(ffmpeg_bin);
        cmd.args(["-hide_banner", "-loglevel", "error", "-ss"])
            .arg(format!("{try_t:.4}"))
            .args(["-i"])
            .arg(path)
            .args([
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
                return Ok(out.stdout[..frame_bytes].to_vec());
            }
        }
    }
    Err("Frame preview kosong dari FFmpeg.".to_string())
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
    if !Path::new(&path).is_file() {
        return Err("File video tidak ditemukan.".to_string());
    }
    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let path_c = path.clone();
    let fp_c = ffprobe_bin.clone();
    let dims = tokio::task::spawn_blocking(move || get_cached_dims(&fp_c, &path_c))
        .await
        .map_err(|e| format!("Probe dimensi gagal: {e}"))?;

    let (out_w, out_h) = compute_even_scaled_size(dims.width, dims.height, max_dim.unwrap_or(640));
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
                    || safe_t < s.last_pts - 0.12
                    || safe_t > s.last_pts + 1.15
            }
            None => true,
        };

        if needs_restart {
            if let Some(old) = streams.remove(&slot_key) {
                shutdown_slot_stream(&state, old);
            }
            let stream = spawn_slot_stream(&state, &ffmpeg_bin, &path, safe_t, out_w, out_h).await?;
            streams.insert(slot_key.clone(), stream);
        }

        let ring = streams.get(&slot_key).unwrap().ring.clone();
        drop(streams);

        let deadline = Instant::now() + Duration::from_millis(450);
        let mut chosen: Option<StreamFrame> = None;

        loop {
            let (popped, eof, notify) = {
                let mut g = ring.lock().await;
                let mut picked = None;
                while let Some(front) = g.frames.front() {
                    if front.pts_sec + 0.022 < safe_t && g.frames.len() > 1 {
                        g.frames.pop_front();
                    } else {
                        break;
                    }
                }
                if let Some(front) = g.frames.front() {
                    if front.pts_sec <= safe_t + 0.05 || g.eof {
                        picked = g.frames.pop_front();
                    } else if (front.pts_sec - safe_t).abs() < 0.15 {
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
            let _ = tokio::time::timeout(Duration::from_millis(80), notify.notified()).await;
        }

        if let Some(frame) = chosen {
            let mut streams = slot_streams().lock().await;
            if let Some(s) = streams.get_mut(&slot_key) {
                s.last_pts = frame.pts_sec;
            }
            let pkt = build_frame_packet(out_w, out_h, frame.pts_sec, &frame.yuv);
            return Ok(tauri::ipc::Response::new(pkt));
        }
    }

    let yuv = extract_single_seek_frame(&ffmpeg_bin, &path, safe_t, out_w, out_h).await?;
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
