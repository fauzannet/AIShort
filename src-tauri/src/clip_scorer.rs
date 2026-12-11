use crate::env_manager::{create_std_command, ffmpeg_fps_mode_flag, CancelToken};
use std::collections::HashSet;
use std::f64::consts::PI;
use std::path::Path;
use std::process::Stdio;

#[derive(Debug, Clone)]
pub struct AudioDynamicsTimeline {
    pub loudness_jump: Vec<f64>,
    pub excite_2_4k: Vec<f64>,
    pub has_audio: bool,
}

#[derive(Debug, Clone)]
pub struct VisualDynamicsTimeline {
    pub motion_jump: Vec<f64>,
    pub clarity_score: Vec<f64>,
    pub has_visual: bool,
}

#[derive(Debug, Clone)]
pub struct VideoSignalTimelines {
    pub audio: AudioDynamicsTimeline,
    pub visual: VisualDynamicsTimeline,
    pub scene_cuts: Vec<f64>,
}

#[derive(Debug, Clone)]
pub struct SceneScoreInput {
    pub video_name: String,
    pub source_start: f64,
    pub source_duration: f64,
    pub visual_score: f64,
    pub hook_potential: f64,
    pub energy_score: f64,
    pub action_description: String,
    pub short_tag: String,
    pub vibe_tag: String,
    pub aud_j: f64,
    pub aud_e: f64,
    pub motion_v: f64,
    pub clarity_v: f64,
    pub has_audio: bool,
}

#[derive(Debug, Clone)]
pub struct SceneScoreOutput {
    pub clip_score: f64,
    pub calibrated_energy: f64,
    pub raw_rank: f64,
    pub focus_hits: usize,
    pub signal_tags: Vec<String>,
}

pub fn percentile(values: &[f64], pct: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut ordered = values.to_vec();
    ordered.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let k = (ordered.len() - 1) as f64 * pct.clamp(0.0, 1.0);
    let lo = k.floor() as usize;
    let hi = (ordered.len() - 1).min(lo + 1);
    let frac = k - lo as f64;
    ordered[lo] * (1.0 - frac) + ordered[hi] * frac
}

pub fn window_top_quarter_score(series: &[f64], s: f64, e: f64) -> (f64, f64) {
    let fallback_mid = 0.5 * (s + e);
    if series.is_empty() {
        return (0.0, fallback_mid);
    }
    let lo = (s.floor().max(0.0) as usize).min(series.len().saturating_sub(1));
    let hi = (e.ceil().max(0.0) as usize).max(lo + 1).min(series.len());
    if lo >= hi {
        return (0.0, fallback_mid);
    }
    let slice = &series[lo..hi];
    let mut best_rel = 0usize;
    let mut best_val = f64::NEG_INFINITY;
    for (i, &val) in slice.iter().enumerate() {
        if val > best_val {
            best_val = val;
            best_rel = i;
        }
    }
    let mut sorted = slice.to_vec();
    sorted.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
    let top_k = (slice.len() / 4).max(1);
    let mean_top = sorted.iter().take(top_k).sum::<f64>() / top_k as f64;
    (mean_top, (lo + best_rel) as f64 + 0.5)
}

fn compute_audio_timeline(
    ffmpeg_bin: &Path,
    media_path: &Path,
    duration: f64,
    cancel: Option<&CancelToken>,
) -> AudioDynamicsTimeline {
    let n_secs = (duration.max(1.0).ceil() as usize).max(1);
    let zeros = vec![0.0; n_secs];
    if !media_path.is_file() || duration > 2400.0 || cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
        return AudioDynamicsTimeline {
            loudness_jump: zeros.clone(),
            excite_2_4k: zeros,
            has_audio: false,
        };
    }

    let sr: usize = 8000;
    let mut cmd = create_std_command(ffmpeg_bin);
    cmd.args(["-y", "-loglevel", "error", "-i"])
        .arg(media_path)
        .args(["-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "-"])
        .stdin(Stdio::null());
    let out_res = match cancel {
        Some(tok) => tok.run_std_cmd(cmd),
        None => cmd.output().map_err(|e| e.to_string()),
    };
    let Ok(out) = out_res else {
        return AudioDynamicsTimeline {
            loudness_jump: zeros.clone(),
            excite_2_4k: zeros,
            has_audio: false,
        };
    };

    if !out.status.success() || out.stdout.len() < sr * 4 {
        return AudioDynamicsTimeline {
            loudness_jump: zeros.clone(),
            excite_2_4k: zeros,
            has_audio: false,
        };
    }

    let pcm_len = out.stdout.len() / 4;
    let actual_secs = n_secs.min(pcm_len / sr);
    if actual_secs < 2 {
        return AudioDynamicsTimeline {
            loudness_jump: zeros.clone(),
            excite_2_4k: zeros,
            has_audio: false,
        };
    }

    let mut pcm = Vec::with_capacity(actual_secs * sr);
    for chunk in out.stdout.chunks_exact(4).take(actual_secs * sr) {
        let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        pcm.push(if v.is_finite() { v as f64 } else { 0.0 });
    }

    let dft_bins: [usize; 9] = [16, 18, 20, 22, 24, 26, 28, 30, 32];
    let mut cos_tbl = [[0.0_f64; 64]; 9];
    let mut sin_tbl = [[0.0_f64; 64]; 9];
    for (bi, &k) in dft_bins.iter().enumerate() {
        for n in 0..64 {
            let angle = 2.0 * PI * (k as f64) * (n as f64) / 64.0;
            cos_tbl[bi][n] = angle.cos();
            sin_tbl[bi][n] = angle.sin();
        }
    }

    let mut rms = Vec::with_capacity(actual_secs);
    let mut band_rms = Vec::with_capacity(actual_secs);

    for sec in 0..actual_secs {
        let frame = &pcm[sec * sr..(sec + 1) * sr];
        let sq_sum: f64 = frame.iter().map(|&x| x * x).sum();
        rms.push((sq_sum / sr as f64 + 1e-9).sqrt());

        let mut mag_acc = 0.0_f64;
        let win_count = 20usize;
        let step = (sr - 64) / win_count;
        for w in 0..win_count {
            let sub = &frame[w * step..w * step + 64];
            let mut bin_sum = 0.0_f64;
            for bi in 0..9 {
                let mut re = 0.0_f64;
                let mut im = 0.0_f64;
                for n in 0..64 {
                    re += sub[n] * cos_tbl[bi][n];
                    im -= sub[n] * sin_tbl[bi][n];
                }
                bin_sum += (re * re + im * im).sqrt();
            }
            mag_acc += bin_sum / 9.0;
        }
        band_rms.push(mag_acc / win_count as f64);
    }

    let med_all = percentile(&rms, 0.50).max(1e-4);
    let mut jumps = vec![0.0_f64; actual_secs];
    let half_win = 45usize;
    for i in 0..actual_secs {
        let lo = i.saturating_sub(half_win);
        let hi = (i + half_win + 1).min(actual_secs);
        let base = percentile(&rms[lo..hi], 0.50).max(med_all * 0.5).max(1e-4);
        jumps[i] = ((rms[i] - base) / base).max(0.0);
    }

    let band_base = percentile(&band_rms, 0.65).max(1e-4);
    let j_norm = percentile(&jumps, 0.95).max(0.4);

    let mut out_j = vec![0.0_f64; n_secs];
    let mut out_e = vec![0.0_f64; n_secs];
    for i in 0..actual_secs {
        out_j[i] = (jumps[i] / j_norm).clamp(0.0, 1.0);
        out_e[i] = ((band_rms[i] / band_base) - 1.0).clamp(0.0, 3.0) / 3.0;
    }

    let has_audio = med_all > 0.0015 || out_j.iter().any(|&v| v > 0.05);
    AudioDynamicsTimeline {
        loudness_jump: out_j,
        excite_2_4k: out_e,
        has_audio,
    }
}

fn parse_pts_times_from_showinfo(stderr_text: &str) -> Vec<f64> {
    let mut times = Vec::new();
    for line in stderr_text.lines() {
        if let Some(pos) = line.find("pts_time:") {
            let rest = &line[pos + "pts_time:".len()..];
            let num_str = rest
                .split_whitespace()
                .next()
                .unwrap_or("")
                .trim_matches(|c: char| !c.is_ascii_digit() && c != '.');
            if let Ok(t) = num_str.parse::<f64>() {
                if t.is_finite() && t >= 0.0 {
                    times.push(t);
                }
            }
        }
    }
    times
}

fn run_visual_and_scene_pass(
    ffmpeg_bin: &Path,
    media_path: &Path,
    use_hwaccel: bool,
    cancel: Option<&CancelToken>,
) -> Result<std::process::Output, String> {
    let mut cmd = create_std_command(ffmpeg_bin);
    cmd.args(["-y", "-hide_banner", "-threads", "2"]);
    if use_hwaccel {
        cmd.args(["-hwaccel", "auto"]);
    }
    let fps_flag = ffmpeg_fps_mode_flag(ffmpeg_bin);
    cmd.arg("-i")
        .arg(media_path)
        .args([
            "-an",
            "-filter_complex",
            "[0:v]split=2[v_tm][v_sc];[v_tm]fps=1,scale=64:64,format=gray[out_tm];[v_sc]fps=1.5,scale=256:-2,select='gt(scene,0.20)',showinfo[out_sc]",
            "-map",
            "[out_tm]",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "pipe:1",
            "-map",
            "[out_sc]",
            fps_flag,
            "vfr",
            "-f",
            "null",
            "-",
        ])
        .stdin(Stdio::null());
    match cancel {
        Some(tok) => tok.run_std_cmd(cmd),
        None => cmd.output().map_err(|e| e.to_string()),
    }
}

fn compute_visual_timeline_with_cuts(
    ffmpeg_bin: &Path,
    media_path: &Path,
    duration: f64,
    cancel: Option<&CancelToken>,
) -> (VisualDynamicsTimeline, Vec<f64>) {
    let n_secs = (duration.max(1.0).ceil() as usize).max(1);
    let zeros = vec![0.0_f64; n_secs];
    if !media_path.is_file() || duration > 2400.0 || cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
        return (
            VisualDynamicsTimeline {
                motion_jump: zeros,
                clarity_score: vec![0.6; n_secs],
                has_visual: false,
            },
            Vec::new(),
        );
    }

    let hw_res = run_visual_and_scene_pass(ffmpeg_bin, media_path, true, cancel);
    let out = match hw_res {
        Ok(o) if o.status.success() => o,
        _ => {
            if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
                return (
                    VisualDynamicsTimeline {
                        motion_jump: zeros,
                        clarity_score: vec![0.6; n_secs],
                        has_visual: false,
                    },
                    Vec::new(),
                );
            }
            match run_visual_and_scene_pass(ffmpeg_bin, media_path, false, cancel) {
                Ok(o) => o,
                Err(_) => {
                    return (
                        VisualDynamicsTimeline {
                            motion_jump: zeros,
                            clarity_score: vec![0.6; n_secs],
                            has_visual: false,
                        },
                        Vec::new(),
                    );
                }
            }
        }
    };

    let stderr_text = String::from_utf8_lossy(&out.stderr);
    let mut scene_cuts = parse_pts_times_from_showinfo(&stderr_text);
    scene_cuts.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));

    let frame_bytes = 64usize * 64usize;
    let actual_frames = (out.stdout.len() / frame_bytes).min(n_secs);
    if !out.status.success() || actual_frames == 0 {
        return (
            VisualDynamicsTimeline {
                motion_jump: zeros,
                clarity_score: vec![0.6; n_secs],
                has_visual: false,
            },
            scene_cuts,
        );
    }

    let mut motion_raw = vec![0.0_f64; actual_frames];
    let mut clarity_out = vec![0.5_f64; n_secs];

    for f in 0..actual_frames {
        let cur = &out.stdout[f * frame_bytes..(f + 1) * frame_bytes];
        let mut sum = 0.0_f64;
        let mut dark_count = 0usize;
        let mut bright_count = 0usize;
        for &p in cur {
            let v = p as f64;
            sum += v;
            if p < 26 {
                dark_count += 1;
            } else if p > 242 {
                bright_count += 1;
            }
        }
        let avg_luma = sum / frame_bytes as f64;
        let dark_ratio = dark_count as f64 / frame_bytes as f64;
        let bright_ratio = bright_count as f64 / frame_bytes as f64;

        let mut var_sum = 0.0_f64;
        for &p in cur {
            let d = p as f64 - avg_luma;
            var_sum += d * d;
        }
        let variance = var_sum / frame_bytes as f64;

        let mut edge_sum = 0.0_f64;
        for y in 0..63 {
            let row = y * 64;
            let next_row = (y + 1) * 64;
            for x in 0..63 {
                let p0 = cur[row + x] as f64;
                let px = cur[row + x + 1] as f64;
                let py = cur[next_row + x] as f64;
                edge_sum += (px - p0).abs() + (py - p0).abs();
            }
        }
        let edge_avg = edge_sum / (63.0 * 63.0);

        let exposure_factor = if dark_ratio > 0.72 || bright_ratio > 0.75 || avg_luma < 22.0 {
            0.20
        } else {
            1.0
        };
        let contrast_norm = (variance / 2200.0).sqrt().clamp(0.0, 1.0);
        let edge_norm = (edge_avg / 28.0).clamp(0.0, 1.0);
        clarity_out[f] = (exposure_factor * (0.50 * contrast_norm + 0.50 * edge_norm)).clamp(0.0, 1.0);

        if f > 0 {
            let prev = &out.stdout[(f - 1) * frame_bytes..f * frame_bytes];
            let diff_sum: f64 = cur
                .iter()
                .zip(prev.iter())
                .map(|(&a, &b)| (a as f64 - b as f64).abs())
                .sum();
            motion_raw[f] = diff_sum / (frame_bytes as f64 * 255.0);
        }
    }

    if actual_frames >= 2 {
        motion_raw[0] = motion_raw[1];
    }

    let m_norm = percentile(&motion_raw, 0.95).max(0.035);
    let mut motion_out = vec![0.0_f64; n_secs];
    for f in 0..actual_frames {
        motion_out[f] = (motion_raw[f] / m_norm).clamp(0.0, 1.0);
    }

    (
        VisualDynamicsTimeline {
            motion_jump: motion_out,
            clarity_score: clarity_out,
            has_visual: true,
        },
        scene_cuts,
    )
}

pub fn compute_video_timelines(
    ffmpeg_bin: &Path,
    media_path: &Path,
    duration: f64,
    cancel: Option<&CancelToken>,
) -> VideoSignalTimelines {
    std::thread::scope(|s| {
        let aud_handle = s.spawn(|| compute_audio_timeline(ffmpeg_bin, media_path, duration, cancel));
        let (visual, scene_cuts) =
            compute_visual_timeline_with_cuts(ffmpeg_bin, media_path, duration, cancel);
        let audio = aud_handle.join().unwrap_or_else(|_| AudioDynamicsTimeline {
            loudness_jump: vec![0.0; (duration.max(1.0).ceil() as usize).max(1)],
            excite_2_4k: vec![0.0; (duration.max(1.0).ceil() as usize).max(1)],
            has_audio: false,
        });
        VideoSignalTimelines {
            audio,
            visual,
            scene_cuts,
        }
    })
}

pub fn pre_score_timestamp(timelines: &VideoSignalTimelines, start_t: f64, end_t: f64, duration: f64) -> f64 {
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

    let base = if timelines.audio.has_audio {
        0.30 * aud_j + 0.20 * aud_e + 0.30 * motion_v + 0.20 * clarity_v
    } else {
        0.58 * motion_v + 0.42 * clarity_v
    };

    let intro_mult = if duration > 30.0 && start_t < 1.8 && aud_j < 0.55 && motion_v < 0.55 {
        0.78
    } else {
        1.0
    };

    base * intro_mult
}

fn is_focus_stopword(tok: &str) -> bool {
    matches!(
        tok,
        "yang" | "dan" | "atau" | "dari" | "untuk" | "dengan" | "pada" | "dalam" | "ada" | "ini" | "itu"
            | "the" | "and" | "for" | "with" | "from" | "that" | "this" | "are" | "was" | "were"
            | "have" | "has" | "clip" | "clips" | "klip" | "video" | "moment" | "momen" | "bagian"
            | "part" | "find" | "cari" | "buat" | "bikin" | "agar" | "pakai" | "pake"
    )
}

fn is_content_stopword(tok: &str) -> bool {
    is_focus_stopword(tok)
        || matches!(
            tok,
            "aku" | "gua" | "gue" | "kamu" | "kita" | "mereka" | "sama" | "tapi" | "kalau" | "kalo"
                | "terus" | "udah" | "sudah" | "bisa" | "lagi" | "aja" | "saja" | "gak" | "enggak"
                | "nggak" | "bukan" | "jangan" | "you" | "your" | "they" | "them" | "their" | "what"
                | "when" | "where" | "here" | "there" | "just" | "like" | "yeah" | "okay" | "guys"
                | "bro" | "nih" | "sih" | "kan" | "kok" | "dong" | "banget" | "scene" | "visual"
                | "showing" | "person" | "adegan" | "terlihat" | "sedang"
        )
}

fn expand_bilingual_synonym(tok: &str) -> &'static [&'static str] {
    match tok {
        "makan" | "makanan" | "kuliner" | "masak" | "memasak" | "masakan" | "hidangan" | "sajian" => {
            &["food", "cooking", "dish", "meal", "kitchen", "plate"]
        }
        "food" | "cooking" | "dish" | "meal" | "kitchen" | "plating" => {
            &["makan", "makanan", "kuliner", "masak", "hidangan"]
        }
        "malam" | "gelap" | "kelam" => &["night", "dark", "evening", "neon"],
        "night" | "dark" | "evening" => &["malam", "gelap"],
        "kota" | "jalan" | "gedung" => &["city", "street", "urban", "building"],
        "city" | "street" | "urban" => &["kota", "jalan", "gedung"],
        "pantai" | "laut" | "ombak" | "samudra" => &["beach", "ocean", "sea", "coast", "wave"],
        "beach" | "ocean" | "sea" | "coast" => &["pantai", "laut"],
        "gunung" | "hutan" | "alam" | "pohon" => &["mountain", "forest", "nature", "tree", "jungle"],
        "mountain" | "forest" | "nature" | "jungle" => &["gunung", "hutan", "alam"],
        "api" | "bakar" | "panas" | "asap" | "ledakan" => &["fire", "flame", "smoke", "explosion", "grill"],
        "fire" | "flame" | "smoke" | "explosion" => &["api", "bakar", "asap", "ledakan"],
        "air" | "hujan" | "sungai" | "banjir" => &["water", "rain", "river", "splash"],
        "water" | "rain" | "river" => &["air", "hujan", "sungai"],
        "sejarah" | "kuno" | "perang" | "kolonial" | "kerajaan" => {
            &["history", "ancient", "war", "historic", "monument"]
        }
        "history" | "ancient" | "war" | "historic" => &["sejarah", "kuno", "perang", "kerajaan"],
        "uang" | "bisnis" | "kaya" | "mahal" | "ekonomi" => &["money", "cash", "business", "luxury", "gold"],
        "money" | "cash" | "business" | "gold" => &["uang", "bisnis", "kaya"],
        "mobil" | "motor" | "kendaraan" | "balap" => &["car", "vehicle", "motorcycle", "racing", "drive"],
        "car" | "vehicle" | "motorcycle" | "racing" => &["mobil", "motor", "kendaraan"],
        "orang" | "manusia" | "wajah" | "ramai" | "kerumunan" => &["person", "people", "face", "crowd", "portrait"],
        "person" | "people" | "crowd" | "portrait" => &["orang", "wajah", "ramai"],
        "senang" | "tawa" | "seru" | "bahagia" => &["happy", "laugh", "smile", "celebrate"],
        "happy" | "laugh" | "smile" => &["senang", "tawa", "bahagia"],
        "kaget" | "panik" | "seram" | "takut" | "tegang" => {
            &["shock", "surprise", "horror", "fear", "dramatic"]
        }
        "shock" | "surprise" | "horror" | "dramatic" => &["kaget", "seram", "tegang"],
        "peta" | "negara" | "wilayah" | "lokasi" | "dunia" => &["map", "country", "location", "world"],
        "map" | "country" | "location" => &["peta", "negara", "lokasi"],
        "game" | "main" | "layar" | "komputer" => &["gaming", "play", "screen", "computer"],
        _ => &[],
    }
}

pub fn extract_focus_terms(prompt: &str) -> Vec<String> {
    let mut base = Vec::new();
    for part in prompt.split(|c: char| !c.is_alphanumeric()) {
        let tok = part.to_lowercase();
        if tok.chars().count() >= 3 && !is_focus_stopword(&tok) && !base.contains(&tok) {
            base.push(tok);
        }
    }
    let mut expanded = Vec::new();
    let suffixes = ["kannya", "annya", "nya", "kan", "lah", "kah", "ing", "an", "in"];
    for tok in base {
        if !expanded.contains(&tok) {
            expanded.push(tok.clone());
        }
        for &syn in expand_bilingual_synonym(&tok) {
            let s = syn.to_string();
            if !expanded.contains(&s) {
                expanded.push(s);
            }
        }
        for suf in suffixes {
            if let Some(stem) = tok.strip_suffix(suf) {
                if stem.chars().count() >= 4 && !is_focus_stopword(stem) {
                    let s = stem.to_string();
                    if !expanded.contains(&s) {
                        expanded.push(s.clone());
                    }
                    for &syn in expand_bilingual_synonym(stem) {
                        let ss = syn.to_string();
                        if !expanded.contains(&ss) {
                            expanded.push(ss);
                        }
                    }
                }
                break;
            }
        }
    }
    expanded
}

pub fn content_word_set(text: &str) -> HashSet<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .map(|s| s.to_lowercase())
        .filter(|s| s.chars().count() >= 3 && !is_content_stopword(s))
        .collect()
}

pub fn jaccard_similarity(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let inter = a.intersection(b).count();
    if inter == 0 {
        return 0.0;
    }
    let union = a.len() + b.len() - inter;
    inter as f64 / union.max(1) as f64
}

pub fn count_focus_hits(text: &str, focus_terms: &[String], exact_phrase: &str) -> usize {
    if focus_terms.is_empty() && exact_phrase.chars().count() < 4 {
        return 0;
    }
    let low = text.to_lowercase();
    let mut hits = 0usize;
    for term in focus_terms {
        hits += low.matches(term.as_str()).count();
    }
    if exact_phrase.chars().count() >= 4 && low.contains(exact_phrase) {
        hits += 3;
    }
    hits
}

pub fn hook_cue_score(text: &str) -> f64 {
    if text.trim().is_empty() {
        return 0.0;
    }
    let low = text.to_lowercase();
    let hook_keywords = [
        "anjir", "anjay", "astaga", "gila", "parah", "kocak", "ngakak", "gokil", "kaget",
        "rahasia", "ternyata", "seriusan", "bahaya", "meledak", "curiga", "marah", "berantem",
        "sumpah", "ngeri", "panik", "plot twist", "luar biasa", "mantap", "seru", "dramatis",
        "insane", "crazy", "unbelievable", "shocking", "exposed", "disaster", "impossible",
        "terrifying", "screaming", "clutch", "jackpot", "mind blown", "sizzle", "flame",
        "fire", "splash", "pour", "chop", "toss", "action", "fast", "dance", "plate",
        "plating", "delicious", "steam", "crispy", "golden", "smile", "laugh", "surprise",
        "celebrate", "victory", "goal", "crash", "jump", "drift", "crowd",
    ];
    let tokens: Vec<&str> = low
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect();
    let mut weighted_hits = 0.0_f64;
    for kw in hook_keywords {
        if kw.contains(' ') {
            if low.contains(kw) {
                weighted_hits += 1.25;
            }
        } else {
            let cnt = tokens.iter().filter(|&&t| t == kw).count();
            weighted_hits += cnt as f64 * 1.1;
        }
    }
    let excl = text.matches('!').count() as f64;
    let quest = text.matches('?').count() as f64;
    let punct_score = 1.0 - (-0.38 * (excl * 1.45 + quest * 0.55)).exp();
    let kw_score = 1.0 - (-0.32 * weighted_hits).exp();
    (0.75 * kw_score + 0.25 * punct_score).clamp(0.0, 1.0)
}

pub fn score_analyzed_scenes(inputs: &[SceneScoreInput], director_rules: &str) -> Vec<SceneScoreOutput> {
    if inputs.is_empty() {
        return Vec::new();
    }

    let focus_terms = extract_focus_terms(director_rules);
    let exact_phrase: String = director_rules
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    let mut focus_hits_vec = Vec::with_capacity(inputs.len());
    let mut bases = Vec::with_capacity(inputs.len());
    let mut hook_vs = Vec::with_capacity(inputs.len());
    let mut intro_mults = Vec::with_capacity(inputs.len());

    for item in inputs {
        let combined_text = format!(
            "{} {} {} {}",
            item.short_tag, item.vibe_tag, item.action_description, item.video_name
        );
        let focus_hits = count_focus_hits(&combined_text, &focus_terms, &exact_phrase);
        let text_hook = hook_cue_score(&combined_text);
        let vision_hook = ((item.hook_potential - 1.0) / 9.0).clamp(0.0, 1.0);
        let hook_v = (0.72 * vision_hook + 0.28 * text_hook).clamp(0.0, 1.0);
        let vision_norm = (((item.visual_score * 0.45 + item.hook_potential * 0.35 + item.energy_score * 0.20) - 1.0) / 9.0)
            .clamp(0.0, 1.0);

        let base = if item.has_audio {
            0.28 * vision_norm
                + 0.20 * item.motion_v
                + 0.16 * item.aud_j
                + 0.12 * item.aud_e
                + 0.14 * hook_v
                + 0.10 * item.clarity_v
        } else {
            0.34 * vision_norm
                + 0.28 * item.motion_v
                + 0.22 * hook_v
                + 0.16 * item.clarity_v
        };

        let intro_mult = if item.source_duration > 30.0
            && item.source_start < 1.8
            && focus_hits == 0
            && item.aud_j < 0.55
            && hook_v < 0.65
        {
            0.78
        } else {
            1.0
        };

        focus_hits_vec.push(focus_hits);
        bases.push(base);
        hook_vs.push(hook_v);
        intro_mults.push(intro_mult);
    }

    let has_any_focus_hit = !focus_terms.is_empty() && focus_hits_vec.iter().any(|&h| h > 0);
    let mut raw_ranks = Vec::with_capacity(inputs.len());

    for i in 0..inputs.len() {
        let fh = focus_hits_vec[i];
        let b = bases[i] * intro_mults[i];
        let rank = if has_any_focus_hit {
            if fh > 0 {
                b + 0.65 * (1.0 + fh as f64).ln()
            } else {
                b * 0.32
            }
        } else {
            let focus_boost = if fh > 0 {
                0.55 * (1.0 + fh as f64).ln()
            } else {
                0.0
            };
            b + focus_boost
        };
        raw_ranks.push(rank);
    }

    let lo_r = percentile(&raw_ranks, 0.10);
    let hi_r = raw_ranks.iter().cloned().fold(lo_r, f64::max);
    let r_span = (hi_r - lo_r).max(0.05);

    let mut outputs = Vec::with_capacity(inputs.len());
    for (i, item) in inputs.iter().enumerate() {
        let norm = ((raw_ranks[i] - lo_r) / r_span).clamp(0.0, 1.0);
        let abs_part = (bases[i] * intro_mults[i] * 100.0).clamp(35.0, 95.0);
        let rel_part = 48.0 + norm * 49.0;
        let focus_bonus = if focus_hits_vec[i] > 0 { 6.0 } else { 0.0 };
        let clip_score = (0.45 * abs_part + 0.55 * rel_part + focus_bonus)
            .round()
            .clamp(40.0, 99.0);

        let objective_energy = if item.has_audio {
            1.0 + (0.42 * item.aud_j + 0.28 * item.aud_e + 0.30 * item.motion_v) * 9.0
        } else {
            1.0 + (0.65 * item.motion_v + 0.35 * hook_vs[i]) * 9.0
        };
        let calibrated_energy = (item.energy_score * 0.58 + objective_energy * 0.42).clamp(1.0, 10.0);

        let mut tags = Vec::new();
        if focus_hits_vec[i] > 0 {
            tags.push("Topic Match".to_string());
        }
        if item.has_audio && (item.aud_j >= 0.45 || item.aud_e >= 0.45) {
            tags.push("Audio Peak".to_string());
        }
        if item.motion_v >= 0.50 {
            tags.push("Motion Peak".to_string());
        }
        if (hook_vs[i] >= 0.62 || item.hook_potential >= 8.0) && tags.len() < 3 {
            tags.push("Strong Hook".to_string());
        }
        if (item.visual_score >= 8.0 || item.clarity_v >= 0.72) && tags.len() < 3 {
            tags.push("High Visual".to_string());
        }
        if tags.is_empty() {
            tags.push("Moment Peak".to_string());
        }
        tags.truncate(3);

        outputs.push(SceneScoreOutput {
            clip_score,
            calibrated_energy: (calibrated_energy * 10.0).round() / 10.0,
            raw_rank: (raw_ranks[i] * 10000.0).round() / 10000.0,
            focus_hits: focus_hits_vec[i],
            signal_tags: tags,
        });
    }

    outputs
}
