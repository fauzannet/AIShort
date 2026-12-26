use crate::env_manager::{create_std_command, get_ffmpeg_and_ffprobe, AppState};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{OutputCallbackInfo, SampleFormat};
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;
use tauri::{AppHandle, State};

const MIX_SAMPLE_RATE: f64 = 48_000.0;
const PCM_CACHE_MAX_BYTES: usize = 160 * 1024 * 1024;
const INV_I16_MAX: f32 = 1.0 / 32768.0;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioClipInput {
    pub track: String,
    pub path: String,
    pub source_start: f64,
    pub timeline_start: f64,
    pub timeline_end: f64,
    pub volume: f64,
    pub muted: bool,
    pub fade_in: f64,
    pub fade_out: f64,
    pub speed: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioScenePayload {
    pub clips: Vec<NativeAudioClipInput>,
    pub master_volume: f64,
    pub master_muted: bool,
    pub bgm_volume: f64,
    pub bgm_muted: bool,
    pub sfx_volume: f64,
    pub sfx_muted: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioClockState {
    pub playing: bool,
    pub position_sec: f64,
    pub audio_device_ready: bool,
    pub sample_rate: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SinglePreviewStatus {
    pub playing: bool,
    pub path: Option<String>,
    pub position_sec: f64,
    pub duration_sec: f64,
}

#[derive(Clone)]
struct CachedPcmEntry {
    samples: Arc<Vec<i16>>,
    last_used: Instant,
}

struct PreparedMixClip {
    track: String,
    samples: Arc<Vec<i16>>,
    source_start: f64,
    timeline_start: f64,
    timeline_end: f64,
    effective_volume: f64,
    fade_in: f64,
    fade_out: f64,
    speed: f64,
}

struct SinglePreviewState {
    active: bool,
    path: Option<String>,
    samples: Option<Arc<Vec<i16>>>,
    position_sec: f64,
    duration_sec: f64,
    volume: f32,
}

struct AudioEngineShared {
    playing: AtomicBool,
    position_us: AtomicU64,
    total_duration_us: AtomicU64,
    device_ready: AtomicBool,
    sample_rate: AtomicU32,
    shutdown: AtomicBool,
    duck_gain: Mutex<f32>,
    mix_clips: Mutex<Arc<Vec<PreparedMixClip>>>,
    single_preview: Mutex<SinglePreviewState>,
}

static PCM_CACHE: OnceLock<Mutex<HashMap<String, CachedPcmEntry>>> = OnceLock::new();
static AUDIO_SHARED: OnceLock<Arc<AudioEngineShared>> = OnceLock::new();
static AUDIO_THREAD_STARTED: OnceLock<bool> = OnceLock::new();

fn pcm_cache() -> &'static Mutex<HashMap<String, CachedPcmEntry>> {
    PCM_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn shared_state() -> &'static Arc<AudioEngineShared> {
    AUDIO_SHARED.get_or_init(|| {
        Arc::new(AudioEngineShared {
            playing: AtomicBool::new(false),
            position_us: AtomicU64::new(0),
            total_duration_us: AtomicU64::new(0),
            device_ready: AtomicBool::new(false),
            sample_rate: AtomicU32::new(48_000),
            shutdown: AtomicBool::new(false),
            duck_gain: Mutex::new(1.0),
            mix_clips: Mutex::new(Arc::new(Vec::new())),
            single_preview: Mutex::new(SinglePreviewState {
                active: false,
                path: None,
                samples: None,
                position_sec: 0.0,
                duration_sec: 0.0,
                volume: 0.72,
            }),
        })
    })
}

#[inline(always)]
fn sample_stereo_linear(buf: &[i16], src_sec: f64) -> (f32, f32) {
    let total_frames = buf.len() / 2;
    if total_frames == 0 || src_sec < 0.0 {
        return (0.0, 0.0);
    }
    let pos = src_sec * MIX_SAMPLE_RATE;
    let idx0 = pos as usize;
    if idx0 >= total_frames {
        return (0.0, 0.0);
    }
    let idx1 = (idx0 + 1).min(total_frames - 1);
    let frac = (pos - idx0 as f64) as f32;
    let l0 = (buf[idx0 * 2] as f32) * INV_I16_MAX;
    let r0 = (buf[idx0 * 2 + 1] as f32) * INV_I16_MAX;
    let l1 = (buf[idx1 * 2] as f32) * INV_I16_MAX;
    let r1 = (buf[idx1 * 2 + 1] as f32) * INV_I16_MAX;
    (l0 + (l1 - l0) * frac, r0 + (r1 - r0) * frac)
}

fn mix_into_output_slice<T, F>(
    shared: &AudioEngineShared,
    out: &mut [T],
    channels: usize,
    out_rate: f64,
    mut write_frame: F,
) where
    F: FnMut(&mut [T], f32, f32),
{
    if channels == 0 {
        return;
    }
    let dt = 1.0 / out_rate.max(8000.0);

    let (mut sp_active, sp_samples, mut sp_t, sp_dur, sp_vol) =
        if let Ok(sp) = shared.single_preview.try_lock() {
            (
                sp.active,
                sp.samples.as_ref().map(Arc::clone),
                sp.position_sec,
                sp.duration_sec,
                sp.volume,
            )
        } else {
            (false, None, 0.0, 0.0, 0.72)
        };
    let had_sp = sp_active && sp_samples.is_some();

    let is_playing = shared.playing.load(Ordering::Relaxed);
    let clips_arc: Option<Arc<Vec<PreparedMixClip>>> = if is_playing {
        shared.mix_clips.try_lock().ok().map(|g| Arc::clone(&g))
    } else {
        None
    };

    let start_us = shared.position_us.load(Ordering::Relaxed);
    let total_us = shared.total_duration_us.load(Ordering::Relaxed);
    let mut cur_sec = (start_us as f64) / 1_000_000.0;
    let total_sec = (total_us as f64) / 1_000_000.0;
    let mut duck_gain = shared.duck_gain.try_lock().map(|g| *g).unwrap_or(1.0);
    let mut timeline_active = is_playing;

    for frame in out.chunks_mut(channels) {
        let mut out_l = 0.0f32;
        let mut out_r = 0.0f32;

        if sp_active {
            if let Some(ref samples) = sp_samples {
                if sp_t >= sp_dur {
                    sp_active = false;
                } else {
                    let (sl, sr) = sample_stereo_linear(samples, sp_t);
                    out_l += sl * sp_vol;
                    out_r += sr * sp_vol;
                    sp_t += dt;
                }
            }
        }

        if timeline_active {
            if total_sec > 0.05 && cur_sec >= total_sec {
                shared.playing.store(false, Ordering::Relaxed);
                cur_sec = total_sec;
                timeline_active = false;
            } else if let Some(ref clips) = clips_arc {
                let mut master_l = 0.0f32;
                let mut master_r = 0.0f32;
                let mut bgm_l = 0.0f32;
                let mut bgm_r = 0.0f32;
                let mut other_l = 0.0f32;
                let mut other_r = 0.0f32;

                for c in clips.iter() {
                    if cur_sec < c.timeline_start || cur_sec >= c.timeline_end {
                        continue;
                    }
                    let rel = cur_sec - c.timeline_start;
                    let rem = c.timeline_end - cur_sec;
                    let mut fade = 1.0f32;
                    if c.fade_in > 0.02 && rel < c.fade_in {
                        fade *= (rel / c.fade_in).clamp(0.0, 1.0) as f32;
                    }
                    if c.fade_out > 0.02 && rem < c.fade_out {
                        fade *= (rem / c.fade_out).clamp(0.0, 1.0) as f32;
                    }
                    let src_t = c.source_start + rel * c.speed;
                    let (sl, sr) = sample_stereo_linear(&c.samples, src_t);
                    let gain = (c.effective_volume as f32) * fade;
                    if c.track == "master" {
                        master_l += sl * gain;
                        master_r += sr * gain;
                    } else if c.track == "bgm" {
                        bgm_l += sl * gain;
                        bgm_r += sr * gain;
                    } else {
                        other_l += sl * gain;
                        other_r += sr * gain;
                    }
                }

                let master_env = master_l.abs().max(master_r.abs());
                let target_duck = if master_env > 0.025 { 0.36f32 } else { 1.0f32 };
                let coeff = if target_duck < duck_gain {
                    0.0025f32
                } else {
                    0.00035f32
                };
                duck_gain += (target_duck - duck_gain) * coeff;

                out_l += (master_l + bgm_l * duck_gain + other_l).clamp(-1.0, 1.0);
                out_r += (master_r + bgm_r * duck_gain + other_r).clamp(-1.0, 1.0);
                cur_sec += dt;
            } else {
                cur_sec += dt;
            }
        }

        write_frame(frame, out_l.clamp(-1.0, 1.0), out_r.clamp(-1.0, 1.0));
    }

    if had_sp {
        if let Ok(mut sp) = shared.single_preview.try_lock() {
            sp.active = sp_active;
            sp.position_sec = sp_t.min(sp_dur);
        }
    }

    if is_playing {
        if let Ok(mut g) = shared.duck_gain.try_lock() {
            *g = duck_gain;
        }
        let next_us = (cur_sec.max(0.0) * 1_000_000.0).round() as u64;
        let _ = shared.position_us.compare_exchange(
            start_us,
            next_us,
            Ordering::Relaxed,
            Ordering::Relaxed,
        );
    }
}

pub fn ensure_native_audio_started() {
    AUDIO_THREAD_STARTED.get_or_init(|| {
        let shared = shared_state().clone();
        std::thread::spawn(move || {
            let host = cpal::default_host();
            let Some(device) = host.default_output_device() else {
                return;
            };
            let Ok(supported) = device.default_output_config() else {
                return;
            };
            let sample_format = supported.sample_format();
            let config: cpal::StreamConfig = supported.into();
            let out_channels = config.channels as usize;
            let out_rate = config.sample_rate.0 as f64;
            shared
                .sample_rate
                .store(config.sample_rate.0, Ordering::Relaxed);

            let shared_cb = shared.clone();
            let err_fn = |_err: cpal::StreamError| {};

            let stream_res = match sample_format {
                SampleFormat::F32 => device.build_output_stream(
                    &config,
                    move |data: &mut [f32], _: &OutputCallbackInfo| {
                        mix_into_output_slice(&shared_cb, data, out_channels, out_rate, |f, l, r| {
                            if f.len() == 1 {
                                f[0] = (l + r) * 0.5;
                            } else {
                                f[0] = l;
                                f[1] = r;
                                for ch in f.iter_mut().skip(2) {
                                    *ch = 0.0;
                                }
                            }
                        });
                    },
                    err_fn,
                    None,
                ),
                SampleFormat::I16 => device.build_output_stream(
                    &config,
                    move |data: &mut [i16], _: &OutputCallbackInfo| {
                        mix_into_output_slice(&shared_cb, data, out_channels, out_rate, |f, l, r| {
                            if f.len() == 1 {
                                f[0] = (((l + r) * 0.5).clamp(-1.0, 1.0) * 32767.0) as i16;
                            } else {
                                f[0] = (l * 32767.0) as i16;
                                f[1] = (r * 32767.0) as i16;
                                for ch in f.iter_mut().skip(2) {
                                    *ch = 0;
                                }
                            }
                        });
                    },
                    err_fn,
                    None,
                ),
                SampleFormat::U16 => device.build_output_stream(
                    &config,
                    move |data: &mut [u16], _: &OutputCallbackInfo| {
                        mix_into_output_slice(&shared_cb, data, out_channels, out_rate, |f, l, r| {
                            if f.len() == 1 {
                                f[0] = ((((l + r) * 0.5).clamp(-1.0, 1.0) * 0.5 + 0.5) * 65535.0)
                                    as u16;
                            } else {
                                f[0] = ((l * 0.5 + 0.5) * 65535.0) as u16;
                                f[1] = ((r * 0.5 + 0.5) * 65535.0) as u16;
                                for ch in f.iter_mut().skip(2) {
                                    *ch = 32768;
                                }
                            }
                        });
                    },
                    err_fn,
                    None,
                ),
                _ => return,
            };

            let Ok(stream) = stream_res else {
                return;
            };
            if stream.play().is_err() {
                return;
            }
            shared.device_ready.store(true, Ordering::Relaxed);

            while !shared.shutdown.load(Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_millis(120));
            }
            drop(stream);
            shared.device_ready.store(false, Ordering::Relaxed);
        });
        true
    });
}

pub fn shutdown_native_audio_engine() {
    if let Some(shared) = AUDIO_SHARED.get() {
        shared.playing.store(false, Ordering::Relaxed);
        shared.shutdown.store(true, Ordering::Relaxed);
    }
}

fn decode_pcm_file_blocking(ffmpeg_bin: &Path, path: &str) -> Option<Arc<Vec<i16>>> {
    if !Path::new(path).is_file() {
        return None;
    }
    let out = create_std_command(ffmpeg_bin)
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(path)
        .args([
            "-vn",
            "-sn",
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "-ac",
            "2",
            "-ar",
            "48000",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()?;

    if !out.status.success() || out.stdout.len() < 4 {
        return None;
    }
    let sample_count = out.stdout.len() / 2;
    let mut pcm = Vec::with_capacity(sample_count);
    for chunk in out.stdout.chunks_exact(2) {
        pcm.push(i16::from_le_bytes([chunk[0], chunk[1]]));
    }
    Some(Arc::new(pcm))
}

fn get_cached_pcm(path: &str) -> Option<Arc<Vec<i16>>> {
    let mut g = pcm_cache().lock().ok()?;
    if let Some(entry) = g.get_mut(path) {
        entry.last_used = Instant::now();
        return Some(entry.samples.clone());
    }
    None
}

fn put_cached_pcm(path: String, samples: Arc<Vec<i16>>) {
    let Ok(mut g) = pcm_cache().lock() else {
        return;
    };
    g.insert(
        path,
        CachedPcmEntry {
            samples,
            last_used: Instant::now(),
        },
    );
    loop {
        let total_bytes: usize = g.values().map(|e| e.samples.len() * 2).sum();
        if total_bytes <= PCM_CACHE_MAX_BYTES || g.len() <= 2 {
            break;
        }
        let oldest_key = g
            .iter()
            .min_by_key(|(_, e)| e.last_used)
            .map(|(k, _)| k.clone());
        if let Some(k) = oldest_key {
            g.remove(&k);
        } else {
            break;
        }
    }
}

async fn ensure_pcm_loaded(ffmpeg_bin: &Path, path: &str) -> Option<Arc<Vec<i16>>> {
    if let Some(hit) = get_cached_pcm(path) {
        return Some(hit);
    }
    let ff_c = ffmpeg_bin.to_path_buf();
    let p_c = path.to_string();
    let decoded = tokio::task::spawn_blocking(move || decode_pcm_file_blocking(&ff_c, &p_c))
        .await
        .ok()
        .flatten()?;
    put_cached_pcm(path.to_string(), decoded.clone());
    Some(decoded)
}

#[tauri::command]
pub async fn sync_native_audio_scene(
    app: AppHandle,
    state: State<'_, AppState>,
    scene: NativeAudioScenePayload,
) -> Result<(), String> {
    ensure_native_audio_started();
    let Ok((ffmpeg_bin, _)) = get_ffmpeg_and_ffprobe(&app, &state) else {
        return Ok(());
    };

    let mut active_inputs: Vec<(NativeAudioClipInput, f64)> = Vec::new();
    let mut unique_paths: HashSet<String> = HashSet::new();

    for clip in scene.clips {
        let (track_vol, track_muted) = match clip.track.as_str() {
            "master" => (scene.master_volume, scene.master_muted),
            "bgm" => (scene.bgm_volume, scene.bgm_muted),
            "sfx" => (scene.sfx_volume, scene.sfx_muted),
            _ => (1.0, false),
        };
        if clip.muted || track_muted {
            continue;
        }
        let eff_vol = (clip.volume * track_vol).clamp(0.0, 2.0);
        if eff_vol <= 0.001 || clip.timeline_end <= clip.timeline_start + 0.01 {
            continue;
        }
        unique_paths.insert(clip.path.clone());
        active_inputs.push((clip, eff_vol));
    }

    let load_tasks = unique_paths.into_iter().map(|p| {
        let ff_c = ffmpeg_bin.clone();
        async move {
            let pcm = ensure_pcm_loaded(&ff_c, &p).await;
            (p, pcm)
        }
    });
    let loaded_vec = join_all(load_tasks).await;
    let mut loaded_map: HashMap<String, Arc<Vec<i16>>> = HashMap::new();
    for (p, opt) in loaded_vec {
        if let Some(buf) = opt {
            loaded_map.insert(p, buf);
        }
    }

    let mut prepared: Vec<PreparedMixClip> = Vec::with_capacity(active_inputs.len());
    for (clip, eff_vol) in active_inputs {
        let Some(samples) = loaded_map.get(&clip.path) else {
            continue;
        };
        prepared.push(PreparedMixClip {
            track: clip.track,
            samples: samples.clone(),
            source_start: clip.source_start.max(0.0),
            timeline_start: clip.timeline_start.max(0.0),
            timeline_end: clip.timeline_end.max(clip.timeline_start),
            effective_volume: eff_vol,
            fade_in: clip.fade_in.max(0.0),
            fade_out: clip.fade_out.max(0.0),
            speed: clip.speed.clamp(0.5, 2.0),
        });
    }

    let shared = shared_state();
    if let Ok(mut guard) = shared.mix_clips.lock() {
        *guard = Arc::new(prepared);
    }
    Ok(())
}

#[tauri::command]
pub fn set_native_audio_playback(
    playing: bool,
    position_sec: f64,
    total_duration: f64,
) -> Result<NativeAudioClockState, String> {
    ensure_native_audio_started();
    let shared = shared_state();
    if playing {
        if let Ok(mut sp) = shared.single_preview.lock() {
            sp.active = false;
        }
    }
    let pos_us = (position_sec.max(0.0) * 1_000_000.0).round() as u64;
    let dur_us = (total_duration.max(0.0) * 1_000_000.0).round() as u64;
    shared.total_duration_us.store(dur_us, Ordering::Relaxed);
    shared.position_us.store(pos_us, Ordering::Relaxed);
    shared.playing.store(playing, Ordering::Relaxed);
    Ok(NativeAudioClockState {
        playing,
        position_sec: position_sec.max(0.0),
        audio_device_ready: shared.device_ready.load(Ordering::Relaxed),
        sample_rate: shared.sample_rate.load(Ordering::Relaxed),
    })
}

#[tauri::command]
pub fn get_native_audio_clock() -> Result<NativeAudioClockState, String> {
    let shared = shared_state();
    let pos_us = shared.position_us.load(Ordering::Relaxed);
    Ok(NativeAudioClockState {
        playing: shared.playing.load(Ordering::Relaxed),
        position_sec: (pos_us as f64) / 1_000_000.0,
        audio_device_ready: shared.device_ready.load(Ordering::Relaxed),
        sample_rate: shared.sample_rate.load(Ordering::Relaxed),
    })
}

#[tauri::command]
pub async fn preview_single_audio_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    start_sec: Option<f64>,
) -> Result<SinglePreviewStatus, String> {
    ensure_native_audio_started();
    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let Some(samples) = ensure_pcm_loaded(&ffmpeg_bin, &path).await else {
        return Err("Gagal mendekode file audio untuk preview.".to_string());
    };
    let duration_sec = (samples.len() / 2) as f64 / MIX_SAMPLE_RATE;
    let start = start_sec.unwrap_or(0.0).clamp(0.0, duration_sec.max(0.0));

    let shared = shared_state();
    shared.playing.store(false, Ordering::Relaxed);
    if let Ok(mut sp) = shared.single_preview.lock() {
        sp.active = true;
        sp.path = Some(path.clone());
        sp.samples = Some(samples);
        sp.position_sec = start;
        sp.duration_sec = duration_sec;
        sp.volume = 0.72;
    }

    Ok(SinglePreviewStatus {
        playing: true,
        path: Some(path),
        position_sec: start,
        duration_sec,
    })
}

#[tauri::command]
pub fn stop_single_audio_preview() -> Result<(), String> {
    let shared = shared_state();
    if let Ok(mut sp) = shared.single_preview.lock() {
        sp.active = false;
        sp.path = None;
        sp.samples = None;
        sp.position_sec = 0.0;
        sp.duration_sec = 0.0;
    }
    Ok(())
}

#[tauri::command]
pub fn get_single_audio_preview_status() -> Result<SinglePreviewStatus, String> {
    let shared = shared_state();
    if let Ok(sp) = shared.single_preview.lock() {
        return Ok(SinglePreviewStatus {
            playing: sp.active,
            path: sp.path.clone(),
            position_sec: sp.position_sec,
            duration_sec: sp.duration_sec,
        });
    }
    Ok(SinglePreviewStatus {
        playing: false,
        path: None,
        position_sec: 0.0,
        duration_sec: 0.0,
    })
}
