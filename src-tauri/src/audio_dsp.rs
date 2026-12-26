use crate::env_manager::{
    create_std_command, create_tokio_command, get_ffmpeg_and_ffprobe, AppState,
};
use std::path::Path;
use std::process::Stdio;
use tauri::{AppHandle, State};

pub fn has_audio_stream(ffprobe_bin: &Path, path: &Path) -> bool {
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
        let prev_avg =
            (energies[i - 4] + energies[i - 3] + energies[i - 2] + energies[i - 1]) / 4.0;
        let cur = energies[i];
        let flux = cur - prev_avg;
        if flux > 0.024 && cur > prev_avg * 1.26 && cur >= energies[i - 1] && cur >= energies[i + 1]
        {
            let t = (i * win) as f64 / 1000.0;
            if t >= 0.7 && (t - last_beat) >= 0.85 {
                beat_times.push((t * 100.0).round() / 100.0);
                last_beat = t;
            }
        }
    }

    (normalized_peaks, beat_times)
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
        .args([
            "-vn",
            "-af",
            "silencedetect=n=-32dB:d=0.45",
            "-f",
            "null",
            "-",
        ])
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
            let num_str = rest
                .split(['|', ' '])
                .find(|s| !s.is_empty())
                .unwrap_or("");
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
