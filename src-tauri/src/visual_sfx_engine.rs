use crate::env_manager::{
    create_cancel_token, create_tokio_command, ensure_ollama_daemon_running, get_ffmpeg_and_ffprobe,
    get_storage_root, is_ollama_api_online, resolve_ollama_binary, shutdown_whisper_daemon,
    AppState, CancelToken,
};
use crate::ollama_manager::{
    build_openai_http_client, call_openai_chat_completion, call_openai_chat_completion_with_schema,
    emit_ai_speed_telemetry, encode_image_data_url, is_director_openai, is_vision_openai,
    keep_alive_for_role, list_installed_models, normalize_openai_base_url,
    prepare_gpu_vram_for_model, prewarm_ollama_model, run_ollama_chat_streaming_with_metrics,
    stream_ollama_endpoint, unload_model, OpenAiProviderConfig, UNIFIED_OLLAMA_NUM_CTX,
};
use crate::subtitle_engine::SubtitleCue;
use crate::audio_dsp::extract_audio_waveform_and_beats;
use crate::image_engine::{compose_vision_comparison_grid_native, normalize_image_bytes_native};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use futures_util::future::join_all;
use futures_util::stream::{FuturesUnordered, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualCandidate {
    pub id: String,
    pub title: String,
    pub image_url: String,
    pub local_path: String,
    pub source_name: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualOverlayCue {
    pub id: String,
    pub keyword: String,
    pub query: String,
    pub timeline_start: f64,
    pub timeline_end: f64,
    pub x_pct: f64,
    pub y_pct: f64,
    pub width_pct: f64,
    pub anim_mode: String,
    pub sfx_type: String,
    pub sfx_clip_id: Option<String>,
    pub active_path: String,
    pub candidates: Vec<VisualCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SfxPackItem {
    pub sfx_type: String,
    pub label: String,
    pub path: String,
    pub duration: f64,
    pub waveform_peaks: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedSfxClip {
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
    pub waveform_peaks: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualSceneContextInput {
    pub timeline_start: f64,
    pub timeline_end: f64,
    pub label: Option<String>,
    pub action_description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateVisualSfxRequest {
    pub cues: Vec<SubtitleCue>,
    pub director_model: Option<String>,
    pub vision_model: Option<String>,
    pub director_rules: Option<String>,
    #[serde(default)]
    pub suggested_words: Option<Vec<String>>,
    pub max_duration: Option<f64>,
    pub video_clips: Option<Vec<VisualSceneContextInput>>,
    #[serde(default)]
    pub ai_config: Option<OpenAiProviderConfig>,
    #[serde(default)]
    pub pexels_api_key: Option<String>,
    #[serde(default)]
    pub unsplash_access_key: Option<String>,
    #[serde(default)]
    pub visual_style_preset: Option<String>,
    #[serde(default)]
    pub ai_image_gen_fallback: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateVisualSfxResponse {
    pub visual_cues: Vec<VisualOverlayCue>,
    pub sfx_clips: Vec<GeneratedSfxClip>,
    pub model_used: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualSfxProgressEvent {
    pub pct: u32,
    pub message: String,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
struct KeywordPlanItem {
    cue_index: usize,
    keyword: String,
    context_sentence: String,
    search_query: String,
    fallback_query: Option<String>,
    category: String,
    sfx_type: String,
    importance: f64,
    is_user_suggested: bool,
}

#[derive(Debug, Clone)]
struct ExtractionPlanResult {
    topic: String,
    items: Vec<KeywordPlanItem>,
}

#[derive(Debug, Clone)]
struct MatchedVisualPlan {
    keyword: String,
    context_sentence: String,
    search_query: String,
    fallback_query: Option<String>,
    category: String,
    sfx_type: String,
    timeline_start: f64,
    spoken_end: f64,
    importance: f64,
    is_user_suggested: bool,
}

#[derive(Debug, Clone)]
struct RemoteImageHit {
    title: String,
    url: String,
    fallback_url: Option<String>,
    source_name: String,
    width: u32,
    height: u32,
    score: i32,
}

fn emit_visual_progress(
    app: &AppHandle,
    pct: u32,
    message: &str,
    done: bool,
    error: Option<String>,
) {
    let _ = app.emit(
        "visual-sfx-progress",
        VisualSfxProgressEvent {
            pct,
            message: message.to_string(),
            done,
            error,
        },
    );
}

fn encode_uri_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push_str("%20"),
            _ => {
                out.push('%');
                out.push_str(&format!("{b:02X}"));
            }
        }
    }
    out
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))
}

fn build_ollama_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| format!("Gagal membuat Ollama HTTP client: {e}"))
}

fn is_thinking_model_name(name: &str) -> bool {
    let low = name.to_lowercase();
    low.contains("qwen3")
        || low.contains("deepseek-r1")
        || low.contains("qwq")
        || low.contains("thinking")
        || low.contains("gpt-oss")
}

fn read_pcm_wav_duration(path: &Path, fallback: f64) -> f64 {
    if let Ok(meta) = fs::metadata(path) {
        let len = meta.len();
        if len > 44 {
            let secs = (len - 44) as f64 / (44100.0 * 2.0 * 2.0);
            if secs >= 0.08 && secs <= 10.0 {
                return (secs * 1000.0).round() / 1000.0;
            }
        }
    }
    fallback
}

async fn ensure_sfx_pack_internal(
    ffmpeg_bin: &Path,
    storage_root: &Path,
) -> Result<Vec<SfxPackItem>, String> {
    let sfx_dir = storage_root.join("sfx_pack");
    fs::create_dir_all(&sfx_dir)
        .map_err(|e| format!("Gagal membuat folder sfx_pack: {e}"))?;

    let client = build_http_client()?;

    let specs: [(&str, &str, &str, &str, f64, &str); 4] = [
        (
            "pop",
            "Free Pop",
            "sfx_pop_v2.wav",
            "https://raw.githubusercontent.com/Calinou/kenney-interface-sounds/master/addons/kenney_interface_sounds/drop_002.wav",
            0.22,
            "aevalsrc=0.85*exp(-16*t)*sin(2*PI*(620-320*t/0.22)*t):s=44100:d=0.22,afade=t=in:ss=0:d=0.005,afade=t=out:st=0.14:d=0.08,loudnorm=I=-14:TP=-1.0:LRA=7",
        ),
        (
            "ding",
            "Free Ding",
            "sfx_ding_v2.wav",
            "https://raw.githubusercontent.com/Calinou/kenney-interface-sounds/master/addons/kenney_interface_sounds/confirmation_002.wav",
            0.48,
            "aevalsrc=0.75*exp(-5.2*t)*(0.70*sin(2*PI*987.77*t)+0.30*sin(2*PI*1479.98*t)):s=44100:d=0.48,afade=t=in:ss=0:d=0.005,afade=t=out:st=0.30:d=0.18,loudnorm=I=-14:TP=-1.0:LRA=7",
        ),
        (
            "whoosh",
            "Free Whoosh",
            "sfx_whoosh_v2.wav",
            "https://raw.githubusercontent.com/Calinou/kenney-interface-sounds/master/addons/kenney_interface_sounds/maximize_004.wav",
            0.35,
            "anoisesrc=color=pink:amplitude=0.85:d=0.35:r=44100,bandpass=f=880:w=700,afade=t=in:ss=0:d=0.08,afade=t=out:st=0.18:d=0.17,loudnorm=I=-14:TP=-1.0:LRA=7",
        ),
        (
            "swing",
            "Free Swing",
            "sfx_swing_v2.wav",
            "https://raw.githubusercontent.com/Calinou/kenney-interface-sounds/master/addons/kenney_interface_sounds/minimize_004.wav",
            0.32,
            "anoisesrc=color=white:amplitude=0.78:d=0.32:r=44100,bandpass=f=1200:w=720,afade=t=in:ss=0:d=0.04,afade=t=out:st=0.14:d=0.18,loudnorm=I=-14:TP=-1.0:LRA=7",
        ),
    ];

    let mut items = Vec::with_capacity(specs.len());
    for (sfx_type, label, filename, asset_url, fallback_dur, fallback_filter) in specs {
        let out_path = sfx_dir.join(filename);
        if !out_path.exists() {
            let mut created_from_free_asset = false;
            if let Ok(resp) = client.get(asset_url).send().await {
                if resp.status().is_success() {
                    if let Ok(bytes) = resp.bytes().await {
                        if bytes.len() > 256 {
                            let raw_tmp = sfx_dir.join(format!("raw_{sfx_type}.wav"));
                            if fs::write(&raw_tmp, &bytes).is_ok() {
                                let norm_status = create_tokio_command(ffmpeg_bin)
                                    .args(["-y", "-v", "error", "-i"])
                                    .arg(&raw_tmp)
                                    .args([
                                        "-af",
                                        "loudnorm=I=-14:TP=-1.0:LRA=7",
                                        "-ac",
                                        "2",
                                        "-ar",
                                        "44100",
                                        "-c:a",
                                        "pcm_s16le",
                                    ])
                                    .arg(&out_path)
                                    .status()
                                    .await;
                                let _ = fs::remove_file(&raw_tmp);
                                if norm_status.map(|s| s.success()).unwrap_or(false)
                                    && out_path.exists()
                                {
                                    created_from_free_asset = true;
                                }
                            }
                        }
                    }
                }
            }

            if !created_from_free_asset {
                let status = create_tokio_command(ffmpeg_bin)
                    .args([
                        "-y",
                        "-v",
                        "error",
                        "-f",
                        "lavfi",
                        "-i",
                        fallback_filter,
                        "-ac",
                        "2",
                        "-ar",
                        "44100",
                        "-c:a",
                        "pcm_s16le",
                    ])
                    .arg(&out_path)
                    .status()
                    .await
                    .map_err(|e| format!("Gagal membuat SFX {sfx_type}: {e}"))?;
                if !status.success() {
                    return Err(format!("FFmpeg gagal membuat SFX {sfx_type}."));
                }
            }
        }
        let dur = read_pcm_wav_duration(&out_path, fallback_dur);
        let (peaks, _) = extract_audio_waveform_and_beats(ffmpeg_bin, &out_path, 48);
        items.push(SfxPackItem {
            sfx_type: sfx_type.to_string(),
            label: label.to_string(),
            path: out_path.to_string_lossy().to_string(),
            duration: dur,
            waveform_peaks: peaks,
        });
    }

    Ok(items)
}

#[tauri::command]
pub async fn get_sfx_pack(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<SfxPackItem>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    ensure_sfx_pack_internal(&ffmpeg_bin, &storage_root).await
}

fn strip_thinking_blocks(raw: &str) -> String {
    let mut text = raw.to_string();
    while let Some(start) = text.find("<think>") {
        if let Some(end_rel) = text[start..].find("</think>") {
            let end = start + end_rel + "</think>".len();
            text.replace_range(start..end, "");
        } else {
            text.truncate(start);
            break;
        }
    }
    text.trim().to_string()
}

fn extract_json_object_or_array(raw: &str) -> Option<Value> {
    let mut cleaned = strip_thinking_blocks(raw);
    if cleaned.starts_with("```") {
        if let Some(nl) = cleaned.find('\n') {
            cleaned = cleaned[nl + 1..].trim().to_string();
        }
        if let Some(end_fence) = cleaned.rfind("```") {
            cleaned = cleaned[..end_fence].trim().to_string();
        }
    }
    if let Ok(v) = serde_json::from_str::<Value>(&cleaned) {
        return Some(v);
    }
    if let (Some(s), Some(e)) = (cleaned.find('{'), cleaned.rfind('}')) {
        if e > s {
            if let Ok(v) = serde_json::from_str::<Value>(&cleaned[s..=e]) {
                return Some(v);
            }
        }
    }
    if let (Some(s), Some(e)) = (cleaned.find('['), cleaned.rfind(']')) {
        if e > s {
            if let Ok(v) = serde_json::from_str::<Value>(&cleaned[s..=e]) {
                return Some(v);
            }
        }
    }
    None
}

fn fold_latin_accents(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        let mapped = match ch {
            'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'Á' | 'À' | 'Â' | 'Ä' | 'Ã' | 'Å' => 'a',
            'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ø' | 'Ó' | 'Ò' | 'Ô' | 'Ö' | 'Õ' | 'Ø' => 'o',
            'ú' | 'ù' | 'û' | 'ü' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'u',
            'ñ' | 'Ñ' => 'n',
            'ç' | 'Ç' => 'c',
            'ý' | 'ÿ' | 'Ý' => 'y',
            _ => ch,
        };
        out.push(mapped);
    }
    out
}

fn clean_token(raw: &str) -> String {
    fold_latin_accents(raw.trim_matches(|c: char| !c.is_alphanumeric() && c != '-'))
        .to_lowercase()
}

fn is_stopword(word: &str) -> bool {
    let lower = word.to_lowercase();
    matches!(
        lower.as_str(),
        "yang" | "dan" | "atau" | "dari" | "untuk" | "pada" | "dengan" | "dalam" | "akan"
            | "ini" | "itu" | "juga" | "justru" | "sekitar" | "karena" | "adalah" | "oleh"
            | "sudah" | "belum" | "tidak" | "bukan" | "sangat" | "lebih" | "bisa" | "dapat"
            | "sebagai" | "seperti" | "ketika" | "saat" | "kalau" | "jika" | "maka" | "tapi"
            | "namun" | "serta" | "hal" | "ada" | "mereka" | "kami" | "kita" | "kamu" | "anda"
            | "jadi" | "punya" | "buat" | "bikin" | "pakai" | "pake" | "tambah"
            | "masih" | "cuma" | "hanya" | "terus" | "sampai" | "hingga" | "semua" | "banyak"
            | "satu" | "dua" | "tiga" | "empat" | "lima" | "hari" | "kali" | "orang" | "bagus"
            | "enak" | "cara" | "bahan" | "dahulu" | "dulu" | "kini" | "sekarang" | "nanti"
            | "kemudian" | "akhirnya" | "awalnya" | "sebelum" | "sesudah" | "pernah" | "sering"
            | "selalu" | "memang" | "bahkan" | "rupanya" | "ternyata" | "konon" | "sebuah"
            | "setiap" | "antara" | "melalui" | "tentang" | "menjadi" | "disebut" | "bernama"
            | "berasal" | "membuat" | "memiliki" | "terkenal" | "populer" | "unik" | "aneh"
            | "menarik" | "penting" | "besar" | "kecil" | "lama" | "baru" | "pertama"
            | "terakhir" | "salah" | "benar" | "sedikit" | "tampak" | "terlihat" | "mulai"
            | "selama" | "sejak" | "zaman" | "masa" | "waktu" | "tahun" | "bulan" | "minggu"
            | "detik" | "menit" | "biasanya" | "umumnya" | "hampir" | "cukup" | "terlalu"
            | "agak" | "paling" | "sungguh" | "apalagi" | "padahal" | "meskipun" | "walaupun"
            | "sementara" | "sedangkan" | "mungkin" | "katanya" | "termasuk" | "misalnya"
            | "contohnya" | "sebenarnya" | "tentunya" | "pastinya" | "berikut" | "lainnya"
            | "kembali" | "sendiri" | "bersama" | "depan" | "belakang" | "atas" | "bawah"
            | "luar" | "sini" | "situ" | "sana" | "mana" | "siapa" | "mengapa" | "kenapa"
            | "bagaimana" | "berapa" | "dibuahi" | "diinkubasi" | "dimasak" | "disajikan"
            | "digunakan" | "dipakai" | "dianggap" | "diketahui" | "terdapat" | "berubah"
            | "sejarah" | "fakta" | "alasan" | "proses" | "manfaat" | "dampak" | "jenis"
            | "bentuk" | "rasa" | "aroma" | "tekstur" | "warna" | "jumlah" | "angka"
            | "persen" | "tingkat" | "metode" | "tradisi" | "budaya" | "kebiasaan" | "kegiatan"
            | "the" | "and" | "for" | "with" | "that" | "this" | "from" | "into" | "about"
            | "very" | "just" | "when" | "where" | "which" | "while" | "there" | "their"
            | "have" | "been" | "will" | "what" | "your" | "then" | "some" | "before"
            | "after" | "today" | "now" | "used" | "around" | "actually" | "already"
            | "welcome" | "halo" | "hai" | "guys" | "teman" | "sobat"
    )
}

fn concept_tokens(text: &str) -> HashSet<String> {
    fold_latin_accents(text)
        .split(|c: char| !c.is_alphanumeric())
        .map(|s| s.to_lowercase())
        .filter(|s| s.chars().count() >= 3 && (is_phrase_head_noun(s) || !is_stopword(s)))
        .collect()
}

fn is_generic_everyday_word(word: &str) -> bool {
    matches!(
        word,
        "tangan" | "kaki" | "jari" | "kepala" | "mata" | "wajah" | "muka" | "mulut" | "kulit"
            | "akar" | "berakar" | "daun" | "batang" | "biji" | "tumbuh" | "mengalir"
            | "blender" | "pisau" | "sendok" | "garpu" | "panci" | "wajan" | "kompor"
            | "piring" | "mangkok" | "mangkuk" | "gelas" | "botol" | "meja" | "kursi" | "dapur"
            | "air" | "api" | "asap" | "uap" | "bau" | "suara" | "bunyi" | "warna"
            | "sambal" | "bumbu" | "garam" | "gula" | "minyak" | "tepung" | "airnya"
            | "video" | "klip" | "gambar" | "foto" | "layar" | "kamera" | "teks"
            | "benda" | "barang" | "alat" | "tempat" | "bagian" | "hasil" | "kegiatan" | "tanah"
            | "hand" | "hands" | "finger" | "face" | "water" | "fire" | "table" | "kitchen"
    )
}

fn is_generic_category_or_role_word(word: &str) -> bool {
    matches!(
        word,
        "series" | "seri" | "seris" | "episode" | "part" | "chapter" | "bab" | "segmen" | "topik"
            | "judul" | "acara" | "channel" | "hidangan" | "sajian" | "masakan" | "kuliner"
            | "makanan" | "minuman" | "jajanan" | "camilan" | "menu" | "resep" | "santapan"
            | "pangan" | "pusat" | "wilayah" | "daerah" | "kawasan" | "area" | "zona" | "lokasi"
            | "titik" | "sudut" | "sisi" | "kaum" | "golongan" | "kelompok" | "komunitas"
            | "kalangan" | "pihak" | "generasi" | "masyarakat" | "penduduk" | "warga" | "manusia"
            | "ahli" | "pakar" | "penghasil" | "pembuat" | "pencipta" | "penemu" | "pengguna"
            | "pembeli" | "penjual" | "pencari" | "pelaku" | "pekerja" | "penikmat" | "penggemar"
            | "penciuman" | "penglihatan" | "pendengaran" | "perasaan" | "kemampuan" | "keahlian"
            | "kekuatan" | "keistimewaan" | "keunikan" | "keunggulan" | "keindahan" | "peradaban"
            | "zaman" | "era" | "abad" | "riwayat" | "cerita" | "kisah" | "rahasia" | "asal"
            | "usul" | "bantuan" | "dukungan" | "peran" | "fungsi" | "tujuan" | "efek" | "jamur"
            | "pohon"
    )
}

fn is_adjective_or_descriptor_word(word: &str) -> bool {
    matches!(
        word,
        "istimewa" | "mewah" | "langka" | "khas" | "unik" | "spesial" | "terbaik" | "teratas"
            | "tertinggi" | "terbesar" | "terkecil" | "terkenal" | "populer" | "favorit"
            | "unggulan" | "utama" | "penting" | "hebat" | "biasa" | "eksklusif" | "premium"
            | "elite" | "elit" | "berkelas" | "mahal" | "murah" | "gratis" | "mudah" | "sulit"
            | "susah" | "tajam" | "kuat" | "lemah" | "halus" | "kasar" | "harum" | "wangi"
            | "sedap" | "lezat" | "nikmat" | "gurih" | "manis" | "pedas" | "asam" | "pahit"
            | "segar" | "sehat" | "alami" | "kuno" | "modern" | "klasik" | "tradisional" | "asli"
            | "palsu" | "resmi" | "nyata" | "tersembunyi" | "luas" | "sempit" | "panjang"
            | "pendek" | "tinggi" | "rendah" | "cepat" | "lambat" | "ramai" | "sepi" | "penuh"
            | "kosong" | "berbagai" | "macam" | "ragam" | "aneka" | "seluruh" | "sebagian"
            | "tepat" | "persis" | "kelas" | "atas" | "bawah"
    )
}

fn is_indonesian_verb_or_abstract(w: &str) -> bool {
    if map_country_to_english(w).is_some() {
        return false;
    }
    (w.starts_with("ber") && w.len() >= 6)
        || (w.starts_with("ter") && w.len() >= 6)
        || (w.starts_with("di") && w.len() >= 6)
        || (w.starts_with("meng") && w.len() >= 7)
        || (w.starts_with("meny") && w.len() >= 7)
        || (w.starts_with("mem") && w.len() >= 7)
        || (w.starts_with("men") && w.len() >= 7)
        || (w.starts_with("pe") && w.ends_with("an") && w.len() >= 8)
        || (w.starts_with("ke") && w.ends_with("an") && w.len() >= 7)
        || (w.ends_with("nya") && w.len() >= 6)
        || (w.ends_with("kan") && w.len() >= 7)
}

fn is_non_concrete_token(w: &str) -> bool {
    if map_country_to_english(w).is_some() {
        return false;
    }
    w.chars().count() < 3
        || is_stopword(w)
        || is_generic_everyday_word(w)
        || is_generic_category_or_role_word(w)
        || is_adjective_or_descriptor_word(w)
        || is_indonesian_verb_or_abstract(w)
}

fn is_non_visual_keyword(keyword: &str) -> bool {
    let tokens: Vec<String> = keyword
        .split_whitespace()
        .map(clean_token)
        .filter(|t| !t.is_empty())
        .collect();
    if tokens.is_empty() {
        return true;
    }
    if tokens.len() >= 2 && tokens.iter().any(|t| t == "pohon") && tokens.iter().any(|t| t == "ek") {
        return false;
    }
    if tokens.len() == 1 {
        let w = &tokens[0];
        if map_country_to_english(w).is_some() {
            return false;
        }
        return w.chars().count() < 4 || is_non_concrete_token(w);
    }
    if tokens.iter().any(|t| map_country_to_english(t).is_some()) {
        return false;
    }
    tokens.iter().all(|t| is_non_concrete_token(t))
}

fn map_country_to_english(word: &str) -> Option<&'static str> {
    match word.to_lowercase().as_str() {
        "indonesia" => Some("Indonesia"),
        "filipina" | "philippines" => Some("Philippines"),
        "jepang" | "japan" => Some("Japan"),
        "tiongkok" | "cina" | "china" => Some("China"),
        "korea" | "korut" | "korsel" => Some("South Korea"),
        "thailand" | "muangthai" => Some("Thailand"),
        "vietnam" => Some("Vietnam"),
        "malaysia" => Some("Malaysia"),
        "singapura" | "singapore" => Some("Singapore"),
        "india" => Some("India"),
        "mesir" | "egypt" => Some("Egypt"),
        "arab" | "saudi" => Some("Saudi Arabia"),
        "turki" | "turkey" | "turkiye" => Some("Turkey"),
        "inggris" | "britania" => Some("United Kingdom"),
        "prancis" | "perancis" | "france" => Some("France"),
        "jerman" | "germany" => Some("Germany"),
        "belanda" | "netherlands" => Some("Netherlands"),
        "italia" | "italy" => Some("Italy"),
        "spanyol" | "spain" => Some("Spain"),
        "portugis" | "portugal" => Some("Portugal"),
        "rusia" | "russia" => Some("Russia"),
        "amerika" | "usa" => Some("United States"),
        "australia" => Some("Australia"),
        "kanada" | "canada" => Some("Canada"),
        "brasil" | "brazil" => Some("Brazil"),
        "meksiko" | "mexico" => Some("Mexico"),
        "yunani" | "greece" => Some("Greece"),
        "roma" | "romawi" => Some("Roman Empire Rome Italy"),
        "perigord" => Some("Perigord Dordogne France"),
        "dordogne" => Some("Dordogne France"),
        "palestina" | "palestine" => Some("Palestine"),
        "kamboja" | "cambodia" => Some("Cambodia"),
        "brunei" => Some("Brunei"),
        "jakarta" => Some("Jakarta Indonesia"),
        "bali" => Some("Bali Indonesia"),
        "manila" => Some("Manila Philippines"),
        "tokyo" => Some("Tokyo Japan"),
        "paris" => Some("Paris France"),
        "london" => Some("London UK"),
        _ => None,
    }
}

fn is_phrase_head_noun(word: &str) -> bool {
    matches!(
        word.to_lowercase().as_str(),
        "orang" | "warga" | "penduduk" | "masyarakat" | "suku" | "bangsa" | "tentara" | "pasukan"
            | "raja" | "ratu" | "budaya" | "bahasa" | "makanan" | "masakan" | "kuliner" | "minuman"
            | "kopi" | "teh" | "telur" | "daging" | "ikan" | "ayam" | "bebek" | "sapi" | "bunga"
            | "buah" | "kayu" | "batu" | "daun" | "pohon" | "pasar" | "warung" | "toko" | "kedai"
            | "restoran" | "rumah" | "istana" | "candi" | "kuil" | "kapal" | "kereta" | "mobil"
            | "motor" | "pesawat" | "baju" | "pakaian" | "tarian" | "tari" | "alat" | "senjata"
            | "kue" | "roti" | "nasi" | "mie" | "sate" | "soto" | "sup" | "sambal" | "bumbu"
            | "garam" | "gula" | "cuka" | "minyak" | "tepung" | "susu" | "keju" | "es"
            | "wilayah" | "daerah" | "kota" | "negara" | "kekaisaran" | "kerajaan" | "jamur"
    )
}

fn is_phrase_modifier_descriptor(phrase: &str) -> bool {
    let lower = phrase.to_lowercase();
    let prefix_words = [
        "orang ", "warga ", "penduduk ", "suku ", "bangsa ", "tentara ", "pasukan ",
        "raja ", "budaya ", "bahasa ", "makanan ", "masakan ", "kopi ", "teh ", "mobil ",
        "baju ", "tarian ", "senjata ", "kapal ",
    ];
    prefix_words.iter().any(|p| lower.starts_with(p))
}

fn find_country_alias_in_keyword(keyword: &str) -> Option<&'static str> {
    for tok in keyword.split_whitespace() {
        let ct = clean_token(tok);
        if let Some(en) = map_country_to_english(&ct) {
            return Some(en);
        }
    }
    None
}

fn fallback_extract_keywords(cues: &[SubtitleCue], min_start_sec: f64) -> Vec<KeywordPlanItem> {
    let sfx_cycle = ["pop", "whoosh", "ding", "swing"];
    let mut plans = Vec::new();
    let mut seen_kw = HashSet::new();

    for (idx, cue) in cues.iter().enumerate() {
        if cue.timeline_start < min_start_sec {
            continue;
        }
        let raw_tokens: Vec<&str> = cue.text.split_whitespace().collect();
        let mut word_pos = 0usize;
        while word_pos < raw_tokens.len() {
            let trimmed = raw_tokens[word_pos].trim_matches(|c: char| !c.is_alphanumeric() && c != '-');

            if word_pos + 1 < raw_tokens.len() {
                let next_trimmed =
                    raw_tokens[word_pos + 1].trim_matches(|c: char| !c.is_alphanumeric() && c != '-');
                let head_ok = is_phrase_head_noun(trimmed)
                    || (!is_non_visual_keyword(trimmed) && trimmed.chars().count() >= 4);
                let next_country = map_country_to_english(next_trimmed);
                let next_cap = next_trimmed
                    .chars()
                    .next()
                    .map(|c| c.is_uppercase())
                    .unwrap_or(false);
                let next_ok = next_country.is_some()
                    || (!is_stopword(next_trimmed) && (next_cap || next_trimmed.chars().count() >= 4));

                if head_ok && next_ok && !trimmed.is_empty() && !next_trimmed.is_empty() {
                    let phrase = format!("{trimmed} {next_trimmed}");
                    let norm_phrase = phrase.to_lowercase();
                    if !is_non_visual_keyword(&phrase) && !seen_kw.contains(&norm_phrase) {
                        let (cat, query) = if is_phrase_head_noun(trimmed) {
                            if let Some(en) = next_country {
                                let cat_guess = if matches!(
                                    trimmed.to_lowercase().as_str(),
                                    "makanan" | "masakan" | "kuliner" | "kopi" | "teh" | "telur"
                                ) {
                                    "food"
                                } else if matches!(
                                    trimmed.to_lowercase().as_str(),
                                    "tentara" | "pasukan" | "raja" | "istana" | "candi"
                                ) {
                                    "history"
                                } else {
                                    "object"
                                };
                                (cat_guess.to_string(), format!("{trimmed} {en} real photo"))
                            } else {
                                ("object".to_string(), format!("{phrase} real photo"))
                            }
                        } else if let Some(en) = next_country {
                            ("object".to_string(), format!("{trimmed} {en} photo"))
                        } else {
                            ("object".to_string(), format!("{phrase} photo"))
                        };

                        seen_kw.insert(norm_phrase.clone());
                        seen_kw.insert(next_trimmed.to_lowercase());
                        plans.push(KeywordPlanItem {
                            cue_index: idx,
                            keyword: phrase.clone(),
                            context_sentence: cue.text.trim().to_string(),
                            search_query: query,
                            fallback_query: Some(next_country.map(str::to_string).unwrap_or(phrase)),
                            category: cat,
                            sfx_type: sfx_cycle[plans.len() % sfx_cycle.len()].to_string(),
                            importance: if plans.is_empty() { 8.5 } else { 7.5 },
                            is_user_suggested: false,
                        });
                        if plans.len() >= 10 {
                            return plans;
                        }
                        word_pos += 2;
                        continue;
                    }
                }
            }

            if is_non_visual_keyword(trimmed) {
                word_pos += 1;
                continue;
            }
            let norm = trimmed.to_lowercase();
            if seen_kw.contains(&norm) {
                word_pos += 1;
                continue;
            }
            let is_mid_capital = word_pos > 0
                && trimmed
                    .chars()
                    .next()
                    .map(|c| c.is_uppercase())
                    .unwrap_or(false);
            let country_en = map_country_to_english(trimmed);
            if !is_mid_capital && country_en.is_none() {
                word_pos += 1;
                continue;
            }

            let (category, search_query) = if let Some(en) = country_en {
                ("map".to_string(), format!("{en} map location"))
            } else {
                ("object".to_string(), format!("{trimmed} photo"))
            };

            seen_kw.insert(norm);
            plans.push(KeywordPlanItem {
                cue_index: idx,
                keyword: trimmed.to_string(),
                context_sentence: cue.text.trim().to_string(),
                search_query,
                fallback_query: Some(trimmed.to_string()),
                category,
                sfx_type: sfx_cycle[plans.len() % sfx_cycle.len()].to_string(),
                importance: if country_en.is_some() { 8.5 } else { 7.5 },
                is_user_suggested: false,
            });

            if plans.len() >= 10 {
                return plans;
            }
            word_pos += 1;
        }
    }

    if plans.len() < 5 {
        for (idx, cue) in cues.iter().enumerate() {
            if cue.timeline_start < min_start_sec {
                continue;
            }
            for raw_tok in cue.text.split_whitespace() {
                let trimmed = raw_tok.trim_matches(|c: char| !c.is_alphanumeric() && c != '-');
                if trimmed.chars().count() < 5 || is_non_visual_keyword(trimmed) {
                    continue;
                }
                let norm = trimmed.to_lowercase();
                if !seen_kw.insert(norm) {
                    continue;
                }
                let (cat, search_query, fb) = if let Some(en) = map_country_to_english(trimmed) {
                    ("map".to_string(), format!("{en} map location"), Some(en.to_string()))
                } else {
                    ("object".to_string(), trimmed.to_string(), None)
                };
                plans.push(KeywordPlanItem {
                    cue_index: idx,
                    keyword: trimmed.to_string(),
                    context_sentence: cue.text.trim().to_string(),
                    search_query,
                    fallback_query: fb,
                    category: cat,
                    sfx_type: sfx_cycle[plans.len() % sfx_cycle.len()].to_string(),
                    importance: 7.0,
                    is_user_suggested: false,
                });
                if plans.len() >= 8 {
                    return plans;
                }
            }
        }
    }

    plans
}

async fn pick_available_text_model(preferred: Option<&str>) -> Option<String> {
    let pref = preferred.map(str::trim).filter(|s| !s.is_empty());
    if let Ok(inv) = list_installed_models().await {
        if let Some(p) = pref {
            if let Some(exact) = inv.installed.iter().find(|m| m.name.eq_ignore_ascii_case(p)) {
                return Some(exact.name.clone());
            }
            if let Some(prefix) = inv
                .installed
                .iter()
                .find(|m| m.name.to_lowercase().starts_with(&p.to_lowercase()))
            {
                return Some(prefix.name.clone());
            }
        }
        if let Some(m) = inv.installed.iter().find(|m| m.is_director) {
            return Some(m.name.clone());
        }
        if let Some(m) = inv.installed.first() {
            return Some(m.name.clone());
        }
    }
    pref.map(str::to_string)
}

async fn pick_available_vision_model(preferred: Option<&str>) -> Option<String> {
    let pref = preferred.map(str::trim).filter(|s| !s.is_empty());
    if let Ok(inv) = list_installed_models().await {
        if let Some(p) = pref {
            if let Some(exact) = inv.installed.iter().find(|m| m.name.eq_ignore_ascii_case(p)) {
                return Some(exact.name.clone());
            }
        }
        if let Some(m) = inv.installed.iter().find(|m| m.is_vision) {
            return Some(m.name.clone());
        }
        if let Some(m) = inv.installed.iter().find(|m| {
            let low = m.name.to_lowercase();
            low.contains("vl")
                || low.contains("vision")
                || low.contains("moondream")
                || low.contains("minicpm-v")
                || low.contains("llava")
        }) {
            return Some(m.name.clone());
        }
    }
    None
}

fn build_sentence_context_blocks(
    cues: &[SubtitleCue],
    min_start_sec: f64,
) -> (String, HashMap<usize, String>) {
    let mut sentence_lines = Vec::new();
    let mut cue_sentences = HashMap::new();
    let cap = cues.len().min(120);
    if cap == 0 {
        return (String::new(), cue_sentences);
    }

    let mut group_indices: Vec<usize> = Vec::new();
    let mut group_marked_parts: Vec<String> = Vec::new();
    let mut group_plain_parts: Vec<String> = Vec::new();
    let mut sentence_idx = 1usize;

    let flush_group = |s_idx: &mut usize,
                       indices: &mut Vec<usize>,
                       marked: &mut Vec<String>,
                       plain: &mut Vec<String>,
                       out_lines: &mut Vec<String>,
                       map: &mut HashMap<usize, String>| {
        if indices.is_empty() {
            return;
        }
        let first_s = cues[indices[0]].timeline_start;
        let last_e = cues[*indices.last().unwrap()].timeline_end;
        let plain_sentence = plain.join(" ");
        for &ci in indices.iter() {
            map.insert(ci, plain_sentence.clone());
        }
        let zone_tag = if last_e < min_start_sec {
            " [INTRO <10s - JANGAN PILIH GAMBAR]"
        } else {
            ""
        };
        out_lines.push(format!(
            "S{} ({:.2}s-{:.2}s){}: {}",
            *s_idx,
            first_s,
            last_e,
            zone_tag,
            marked.join(" ")
        ));
        *s_idx += 1;
        indices.clear();
        marked.clear();
        plain.clear();
    };

    for idx in 0..cap {
        let cue = &cues[idx];
        let txt = cue.text.trim();
        if txt.is_empty() {
            continue;
        }
        group_indices.push(idx);
        group_marked_parts.push(format!("[{idx}@{:.1}s] {txt}", cue.timeline_start));
        group_plain_parts.push(txt.to_string());

        let ends_punct = txt.ends_with('.') || txt.ends_with('!') || txt.ends_with('?');
        let big_gap = if idx + 1 < cap {
            cues[idx + 1].timeline_start - cue.timeline_end > 0.65
        } else {
            true
        };
        let too_long = group_indices.len() >= 10;

        if ends_punct || big_gap || too_long {
            flush_group(
                &mut sentence_idx,
                &mut group_indices,
                &mut group_marked_parts,
                &mut group_plain_parts,
                &mut sentence_lines,
                &mut cue_sentences,
            );
        }
    }
    flush_group(
        &mut sentence_idx,
        &mut group_indices,
        &mut group_marked_parts,
        &mut group_plain_parts,
        &mut sentence_lines,
        &mut cue_sentences,
    );

    (sentence_lines.join("\n"), cue_sentences)
}

fn build_scene_context_block(video_clips: &[VisualSceneContextInput]) -> String {
    if video_clips.is_empty() {
        return String::new();
    }
    let mut lines = Vec::with_capacity(video_clips.len().min(28));
    for clip in video_clips.iter().take(28) {
        let label = clip.label.as_deref().unwrap_or("").trim();
        let desc = clip.action_description.as_deref().unwrap_or("").trim();
        if label.is_empty() && desc.is_empty() {
            continue;
        }
        let info = match (label.is_empty(), desc.is_empty()) {
            (false, false) => format!("[{label}] {desc}"),
            (false, true) => format!("[{label}]"),
            (true, false) => desc.to_string(),
            (true, true) => continue,
        };
        lines.push(format!(
            "({:.1}s-{:.1}s): {}",
            clip.timeline_start, clip.timeline_end, info
        ));
    }
    if lines.is_empty() {
        String::new()
    } else {
        format!(
            "\nReferensi adegan video B-Roll di timeline (gunakan sebagai konteks topik visual; tetap tampilkan gambar ilustrasi/referensi saat voiceover menyebut objek, tokoh, bahan, tempat, atau peta spesifik yang memperjelas konteks):\n{}",
            lines.join("\n")
        )
    }
}

fn build_suggested_query_and_category(raw: &str) -> (String, Option<String>, String) {
    let trimmed = raw.trim();
    if let Some(country_en) = find_country_alias_in_keyword(trimmed) {
        return (
            format!("{country_en} map location"),
            Some(country_en.to_string()),
            "map".to_string(),
        );
    }
    let folded = fold_latin_accents(trimmed).to_lowercase();
    let direct = match folded.as_str() {
        "pohon ek" => Some(("oak tree forest", "object")),
        "ek" => Some(("oak tree", "object")),
        "jamur truffle" | "black truffle" => Some(("black truffle mushroom", "food")),
        "babi betina" | "babi" => Some(("truffle hog pig", "object")),
        "anjing terlatih" | "anjing" => Some(("trained hunting dog", "object")),
        "hazelnut" => Some(("hazelnut nuts tree", "food")),
        "pasta" => Some(("truffle pasta dish", "food")),
        "risotto" => Some(("truffle risotto dish", "food")),
        "gunung" => Some(("mountain landscape", "place")),
        "hutan" => Some(("forest nature", "place")),
        "laut" | "samudra" => Some(("ocean sea", "place")),
        "kota" => Some(("city skyline", "place")),
        _ => None,
    };
    if let Some((q, cat)) = direct {
        return (q.to_string(), Some(trimmed.to_string()), cat.to_string());
    }
    if let Some(rest) = folded.strip_prefix("pohon ") {
        return (format!("{rest} tree"), Some(trimmed.to_string()), "object".to_string());
    }
    if let Some(rest) = folded.strip_prefix("wilayah ") {
        return (format!("{rest} region map"), Some(rest.to_string()), "map".to_string());
    }
    if let Some(rest) = folded.strip_prefix("jamur ") {
        return (format!("{rest} mushroom"), Some(trimmed.to_string()), "food".to_string());
    }
    let fb = trimmed
        .split_whitespace()
        .map(clean_token)
        .filter(|t| t.chars().count() >= 4 && !is_stopword(t) && !is_generic_everyday_word(t))
        .max_by_key(|t| t.len())
        .filter(|t| !t.eq_ignore_ascii_case(trimmed));
    (trimmed.to_string(), fb, "object".to_string())
}

fn find_best_cue_index_for_keyword(cues: &[SubtitleCue], kw: &str, min_start_sec: f64) -> Option<(usize, String)> {
    let probe = KeywordPlanItem {
        cue_index: 0,
        keyword: kw.to_string(),
        context_sentence: String::new(),
        search_query: kw.to_string(),
        fallback_query: None,
        category: "object".to_string(),
        sfx_type: "pop".to_string(),
        importance: 9.8,
        is_user_suggested: true,
    };
    let (s, _) = resolve_precise_word_timing(cues, &probe, min_start_sec)?;
    let best_ci = cues
        .iter()
        .enumerate()
        .min_by(|(_, a), (_, b)| {
            let da = ((a.timeline_start + a.timeline_end) * 0.5 - s).abs();
            let db = ((b.timeline_start + b.timeline_end) * 0.5 - s).abs();
            da.total_cmp(&db)
        })
        .map(|(i, _)| i)?;
    let lo = best_ci.saturating_sub(1);
    let hi = (best_ci + 1).min(cues.len().saturating_sub(1));
    let ctx = cues[lo..=hi]
        .iter()
        .map(|c| c.text.trim())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    Some((best_ci, ctx))
}

fn merge_suggested_keyword_plans(
    cues: &[SubtitleCue],
    suggested_words: &[String],
    plans: &mut Vec<KeywordPlanItem>,
    min_start_sec: f64,
) {
    let clean_sw: Vec<String> = suggested_words
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if clean_sw.is_empty() {
        return;
    }

    let sfx_cycle = ["pop", "whoosh", "ding", "swing"];
    for (idx, sw) in clean_sw.iter().enumerate() {
        let sw_fold = fold_latin_accents(sw).to_lowercase();
        let sw_toks = concept_tokens(sw);
        let mut found_in_plans = false;
        for existing in plans.iter_mut() {
            let ex_fold = fold_latin_accents(&existing.keyword).to_lowercase();
            let ex_toks = concept_tokens(&existing.keyword);
            let toks_match = !sw_toks.is_empty()
                && !ex_toks.is_empty()
                && (sw_toks == ex_toks
                    || sw_toks.is_subset(&ex_toks)
                    || ex_toks.is_subset(&sw_toks));
            if ex_fold == sw_fold || toks_match {
                existing.is_user_suggested = true;
                existing.importance = existing.importance.max(9.8);
                found_in_plans = true;
                break;
            }
        }
        if !found_in_plans {
            if let Some((best_ci, ctx_sentence)) =
                find_best_cue_index_for_keyword(cues, sw, min_start_sec)
            {
                let (search_query, fallback_query, category) = build_suggested_query_and_category(sw);
                plans.push(KeywordPlanItem {
                    cue_index: best_ci,
                    keyword: sw.clone(),
                    context_sentence: ctx_sentence,
                    search_query,
                    fallback_query,
                    category,
                    sfx_type: sfx_cycle[idx % sfx_cycle.len()].to_string(),
                    importance: 9.8,
                    is_user_suggested: true,
                });
            }
        }
    }
}

async fn extract_keywords_with_ollama(
    client: &reqwest::Client,
    cues: &[SubtitleCue],
    model_name: &str,
    director_rules: &str,
    suggested_words: &[String],
    video_clips: &[VisualSceneContextInput],
    visual_style_preset: &str,
    min_start_sec: f64,
    max_tl_end: f64,
    ai_config: Option<&OpenAiProviderConfig>,
    cancel: Option<&CancelToken>,
    telemetry_app: Option<&AppHandle>,
) -> Option<ExtractionPlanResult> {
    let (transcript_block, cue_sentences) = build_sentence_context_blocks(cues, min_start_sec);
    if transcript_block.is_empty() {
        return None;
    }
    let rules_hint = if director_rules.trim().is_empty() {
        String::new()
    } else {
        format!("\nArahan/Topik dari user: {}", director_rules.trim())
    };
    let clean_suggested: Vec<String> = suggested_words
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let suggested_hint = if clean_suggested.is_empty() {
        String::new()
    } else {
        format!(
            "\nDAFTAR SUGGEST WORD PATOKAN TAMBAHAN USER: {}\nATURAN PATOKAN: Masukkan Suggest Word di atas jika muncul di transkrip pada waktu >= {min_start_sec:.1}s (dengan searchQuery Bahasa Inggris akurat), DAN TETAP WAJIB EKSTRAK entitas penting lainnya di luar daftar suggest tersebut agar gambar konteks tetap lengkap dan bervariasi!",
            clean_suggested.join(", ")
        )
    };
    let style_hint = match visual_style_preset.trim().to_lowercase().as_str() {
        "editorial" => "\nGaya Visual Utama (Style Lock): Foto dokumenter/editorial jurnalisme nyata, utamakan foto peristiwa, lokasi asli, atau peta faktual.",
        "food" => "\nGaya Visual Utama (Style Lock): Foto kuliner close-up tajam, bahan masakan segar, hidangan tersaji, hindari diagram atau teks.",
        "history" => "\nGaya Visual Utama (Style Lock): Arsip sejarah, lukisan klasik, tokoh bersejarah, monumen kuno, dan peta wilayah.",
        "cinematic" => "\nGaya Visual Utama (Style Lock): Foto sinematik atmosferik, pencahayaan dramatis, tanpa teks atau banner.",
        _ => "",
    };
    let scene_block = build_scene_context_block(video_clips);
    let active_span = (max_tl_end - min_start_sec).max(6.0);
    let extra_target = clean_suggested.len().saturating_add(3);
    let max_suggestions = ((active_span / 5.5).round() as usize)
        .clamp(4, 9)
        .max(extra_target.min(12));
    let time_rule = if min_start_sec > 0.5 {
        format!(
            "DILARANG KERAS memilih segmen di {min_start_sec:.0} detik pertama (< {min_start_sec:.1}s / zona INTRO). HANYA pilih anchor pada detik >= {min_start_sec:.1}s sampai {max_tl_end:.1}s!"
        )
    } else {
        format!(
            "Nilai seluruh transkrip Whisper dari 0.0s sampai {max_tl_end:.1}s."
        )
    };

    let prompt = format!(
        "Kamu adalah AI Editor Lokal yang akurat untuk menentukan entitas & konsep visual PENTING pada transkrip Whisper yang layak diberi GAMBAR REFERENSI / KONTEKS.\n\
        Tugas utamamu:\n\
        A. Baca seluruh kalimat S1..Sn untuk memahami TOPIK UTAMA video.\n\
        B. EKSTRAK SEMUA entitas visual konkret & spesifik (KATA BENDA NYATA yang bisa difoto atau PETA TEMPAT/NEGARA/WILAYAH) yang diucapkan SETELAH batas intro (>= {min_start_sec:.1}s), maksimal {max_suggestions} item: termasuk topik/subjek utama setelah intro, tumbuhan/hewan/bahan spesifik (contoh BENAR: \"Black Truffle\", \"pohon ek\", \"hazelnut\", \"pasta\", \"risotto\", \"babi betina\", \"anjing terlatih\"), atau negara/peradaban/kota/wilayah/peta (contoh BENAR: \"Yunani\", \"Romawi\", \"Wilayah Périgord\"), tokoh terkenal, monumen bersejarah.\n\
        C. DILARANG KERAS memilih frasa sifat/deskripsi/kategori umum/abstrak/judul acara yang bukan benda atau tempat konkret — CONTOH YANG DILARANG: \"series makanan\", \"makanan mewah\", \"hidangan istimewa\", \"pusat penghasil\", \"kaum elite\", \"peradaban kuno\", \"aroma khas\", \"penciuman tajam\", \"jamur langka\", \"berbagai hidangan\", \"sejarahnya\", \"akar\", \"berakar\", \"tangan\", \"blender\", \"welcome\".\n\
        D. Jangan menggabungkan 2 entitas berbeda menjadi 1 item — pisahkan masing-masing ke anchor [index@detik] saat kata itu benar-benar diucapkan (misal \"pohon ek\" dan \"hazelnut\" masing-masing item sendiri; \"Yunani\" dan \"Romawi\" masing-masing item sendiri).\n\
        E. Kenali bila Whisper salah eja dari konteksnya (misal \"balot\" -> \"balut\", \"borobudor\" -> \"Borobudur\", \"Perigord\" -> \"Périgord\"). Pertahankan kata yang mirip/persis di Whisper pada \"keyword\", dan tulis makna BENAR dalam Bahasa Inggris spesifik di \"searchQuery\".\n\
        F. {time_rule}\n\n\
        ATURAN WAJIB:\n\
        1. \"cueIndex\" WAJIB nomor index [index@detik] TEMPAT kata \"keyword\" tersebut BENAR-BENAR TERTULIS (bukan index kalimat lain atau awal paragraf!) dengan waktu >= {min_start_sec:.1}s.\n\
        2. \"keyword\" HARUS potongan kata persis (1-3 kata berurutan) yang ada di dalam cue [cueIndex] tersebut.\n\
        3. \"searchQuery\" HARUS 2-4 kata benda Bahasa Inggris yang spesifik pada objek + konteks topik (contoh: \"black truffle mushroom\", \"oak tree forest\", \"hazelnut nuts\", \"Ancient Greece map\", \"Roman Empire map\", \"Perigord France map\", \"risotto dish\"). Hindari kata klise.\n\
        4. \"fallbackQuery\": 1-3 kata Bahasa Inggris inti sebagai cadangan pencarian.\n\
        5. \"category\": \"map\" untuk negara/kota/wilayah/peradaban geografis; lainnya pilih \"food\", \"place\", \"history\", atau \"object\".\n\
        6. \"importance\" (1-10): berikan 7-10 untuk semua entitas konkret yang spesifik dan layak divisualkan; beri <= 4 untuk kata biasa/abstrak agar tersaring.\n\
        7. Sertakan \"contextSentence\" (kalimat Whisper persis tempat kata tersebut berada).\n\n\
        Format output HARUS JSON valid:\n\
        {{\"topic\":\"topik utama video 3-8 kata\",\"items\":[{{\"cueIndex\":18,\"keyword\":\"pohon ek\",\"contextSentence\":\"terutama di sekitar akar pohon ek dan hazelnut\",\"searchQuery\":\"oak tree nature\",\"fallbackQuery\":\"oak tree\",\"category\":\"object\",\"sfx\":\"pop\",\"importance\":8}}]}}\n\
        Nilai sfx: \"pop\", \"ding\", \"whoosh\", \"swing\".{rules_hint}{suggested_hint}{style_hint}{scene_block}\n\n\
        Transkrip Whisper Lengkap (dengan anchor [cueIndex@detik]):\n{transcript_block}"
    );

    let mut parsed_opt: Option<Value> = None;

    if is_director_openai(ai_config) {
        let cfg = ai_config.unwrap();
        let extraction_schema = json!({
            "type": "object",
            "additionalProperties": false,
            "required": ["topic", "items"],
            "properties": {
                "topic": { "type": "string" },
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["cueIndex", "keyword", "contextSentence", "searchQuery", "fallbackQuery", "category", "sfx", "importance"],
                        "properties": {
                            "cueIndex": { "type": "integer" },
                            "keyword": { "type": "string" },
                            "contextSentence": { "type": "string" },
                            "searchQuery": { "type": "string" },
                            "fallbackQuery": { "type": "string" },
                            "category": { "type": "string" },
                            "sfx": { "type": "string" },
                            "importance": { "type": "number" }
                        }
                    }
                }
            }
        });
        let live_ctx = telemetry_app.map(|a| (a, "visual", "Evaluasi Transkrip"));
        if let Ok(content) = call_openai_chat_completion_with_schema(
            client,
            cfg,
            model_name,
            "",
            &prompt,
            None,
            0.15,
            1600,
            true,
            Some(("visual_keyword_plan", extraction_schema)),
            cancel,
            live_ctx,
        )
        .await
        {
            if let Some(v) = extract_json_object_or_array(&content) {
                parsed_opt = Some(v);
            }
        }
    } else {
        let is_thinking = is_thinking_model_name(model_name);
        let ctx_size = 2048;

        for use_json_format in [true, false] {
            if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
                return None;
            }
            let mut body = json!({
                "model": model_name,
                "messages": [
                    { "role": "user", "content": prompt }
                ],
                "stream": true,
                "keep_alive": keep_alive_for_role(ai_config),
                "options": {
                    "temperature": 0.15,
                    "num_ctx": ctx_size,
                    "num_predict": 520
                }
            });
            if is_thinking {
                if let Some(obj) = body.as_object_mut() {
                    obj.insert("think".to_string(), json!(false));
                }
            }
            if use_json_format {
                if let Some(obj) = body.as_object_mut() {
                    obj.insert("format".to_string(), json!("json"));
                }
            }
            let live_ctx = telemetry_app.map(|a| (a, "visual", "Evaluasi Transkrip"));
            let Ok((acc_content, acc_thinking, metrics)) = run_ollama_chat_streaming_with_metrics(
                client,
                &body,
                model_name,
                55,
                cancel,
                live_ctx,
            )
            .await
            else {
                break;
            };
            if let Some(app_h) = telemetry_app {
                emit_ai_speed_telemetry(
                    app_h,
                    "visual",
                    "Evaluasi Transkrip",
                    model_name,
                    "Ollama Lokal",
                    metrics.tokens_per_sec,
                    metrics.latency_ms,
                    metrics.eval_tokens,
                    None,
                );
            }
            let raw_candidate = if !acc_content.trim().is_empty() {
                acc_content.as_str()
            } else {
                acc_thinking.as_str()
            };
            if let Some(v) = extract_json_object_or_array(raw_candidate) {
                parsed_opt = Some(v);
                break;
            }
        }
    }

    let parsed = parsed_opt?;
    let topic = parsed
        .get("topic")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let arr = parsed
        .get("items")
        .and_then(|v| v.as_array())
        .or_else(|| parsed.as_array())?;

    let mut out = Vec::new();
    let mut seen_kw = HashSet::new();
    for item in arr {
        let cue_index = item
            .get("cueIndex")
            .and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
            })
            .unwrap_or(0) as usize;
        if cue_index >= cues.len() || cues[cue_index].timeline_end <= min_start_sec {
            continue;
        }
        let keyword = item
            .get("keyword")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if keyword.is_empty() {
            continue;
        }
        let is_user_suggested = clean_suggested.iter().any(|sw| {
            let sw_f = fold_latin_accents(sw).to_lowercase();
            let kw_f = fold_latin_accents(&keyword).to_lowercase();
            if sw_f == kw_f {
                return true;
            }
            let st = concept_tokens(sw);
            let kt = concept_tokens(&keyword);
            !st.is_empty() && !kt.is_empty() && (st == kt || st.is_subset(&kt) || kt.is_subset(&st))
        });
        if !is_user_suggested && is_non_visual_keyword(&keyword) {
            continue;
        }
        let kw_norm = keyword.to_lowercase();
        if !seen_kw.insert(kw_norm) {
            continue;
        }
        let mut search_query = item
            .get("searchQuery")
            .and_then(|v| v.as_str())
            .unwrap_or(&keyword)
            .trim()
            .to_string();
        if search_query.is_empty() {
            search_query = keyword.clone();
        }
        let fallback_query = item
            .get("fallbackQuery")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(&search_query));
        let context_sentence = item
            .get("contextSentence")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| cue_sentences.get(&cue_index).cloned())
            .unwrap_or_else(|| cues[cue_index].text.trim().to_string());

        let raw_cat = item
            .get("category")
            .and_then(|v| v.as_str())
            .unwrap_or("object")
            .to_lowercase();
        let mut category = match raw_cat.as_str() {
            "map" | "food" | "place" | "history" | "object" => raw_cat,
            _ => "object".to_string(),
        };
        if is_phrase_modifier_descriptor(&keyword) {
            if category == "map" {
                category = "object".to_string();
            }
            if search_query.to_lowercase().contains("map") {
                search_query = search_query
                    .replace(" location map", "")
                    .replace(" map location", "")
                    .replace(" map", "")
                    .trim()
                    .to_string();
                if search_query.is_empty() {
                    search_query = keyword.clone();
                }
            }
        } else if let Some(country_en) = find_country_alias_in_keyword(&keyword) {
            category = "map".to_string();
            if !search_query.to_lowercase().contains("map") {
                search_query = format!("{country_en} map location");
            }
        }
        let raw_sfx = item
            .get("sfx")
            .and_then(|v| v.as_str())
            .unwrap_or("pop")
            .to_lowercase();
        let sfx_type = match raw_sfx.as_str() {
            "ding" | "whoosh" | "swing" | "pop" => raw_sfx,
            _ => "pop".to_string(),
        };
        let raw_imp = item
            .get("importance")
            .and_then(|v| v.as_f64())
            .unwrap_or(6.5)
            .clamp(1.0, 10.0);
        let importance = if is_user_suggested { raw_imp.max(9.8) } else { raw_imp };
        if !is_user_suggested && importance < 5.5 {
            continue;
        }

        out.push(KeywordPlanItem {
            cue_index,
            keyword,
            context_sentence,
            search_query,
            fallback_query,
            category,
            sfx_type,
            importance,
            is_user_suggested,
        });
    }

    if out.is_empty() {
        None
    } else {
        Some(ExtractionPlanResult { topic, items: out })
    }
}

fn token_similarity(a: &str, b: &str) -> f64 {
    if a == b {
        return 1.0;
    }
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    let min_len = ac.len().min(bc.len());
    let max_len = ac.len().max(bc.len());
    if min_len >= 4 && (a.contains(b) || b.contains(a)) {
        return 0.90;
    }
    let mut prev: Vec<usize> = (0..=bc.len()).collect();
    let mut curr = vec![0usize; bc.len() + 1];
    for (i, &ca) in ac.iter().enumerate() {
        curr[0] = i + 1;
        for (j, &cb) in bc.iter().enumerate() {
            let cost = if ca == cb { 0 } else { 1 };
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    let dist = prev[bc.len()];
    let mut sim = 1.0 - (dist as f64 / max_len.max(1) as f64);
    let prefix_match = ac.iter().zip(bc.iter()).take_while(|(x, y)| x == y).count();
    if prefix_match >= 3 {
        sim = (sim + 0.08).min(0.95);
    }
    sim.max(0.0)
}

fn resolve_precise_word_timing(
    cues: &[SubtitleCue],
    plan: &KeywordPlanItem,
    min_allowed_start: f64,
) -> Option<(f64, f64)> {
    if cues.is_empty() {
        return None;
    }
    let cue_idx = plan.cue_index.min(cues.len().saturating_sub(1));
    let kw_tokens: Vec<String> = plan
        .keyword
        .split_whitespace()
        .map(clean_token)
        .filter(|t| !t.is_empty())
        .collect();
    if kw_tokens.is_empty() {
        return None;
    }

    let tokens_match = |wt: &str, kt: &str| -> bool {
        wt == kt
            || (kt.len() >= 4 && wt.contains(kt))
            || (wt.len() >= 4 && kt.contains(wt))
    };

    let ctx_tokens = concept_tokens(&plan.context_sentence);
    let min_gate = (min_allowed_start - 0.15).max(0.0);

    let mut flat_words: Vec<(usize, f64, f64, String)> = Vec::new();
    for (ci, cue) in cues.iter().enumerate() {
        if !cue.words.is_empty() {
            for w in &cue.words {
                let wt = clean_token(&w.word);
                if !wt.is_empty() {
                    flat_words.push((ci, w.start, w.end, wt));
                }
            }
        } else {
            let raw_toks: Vec<&str> = cue.text.split_whitespace().collect();
            let count = raw_toks.len().max(1) as f64;
            let span = (cue.timeline_end - cue.timeline_start).max(0.2);
            for (wi, raw_w) in raw_toks.into_iter().enumerate() {
                let wt = clean_token(raw_w);
                if !wt.is_empty() {
                    let s = cue.timeline_start + span * (wi as f64 / count);
                    let e = cue.timeline_start + span * ((wi + 1) as f64 / count);
                    flat_words.push((ci, s, e, wt));
                }
            }
        }
    }
    if flat_words.is_empty() {
        return None;
    }

    let ctx_overlap_for_cue = |ci: usize| -> usize {
        if ctx_tokens.is_empty() {
            return 0;
        }
        let lo = ci.saturating_sub(2);
        let hi = (ci + 2).min(cues.len().saturating_sub(1));
        let mut window_text = String::new();
        for idx in lo..=hi {
            if !window_text.is_empty() {
                window_text.push(' ');
            }
            window_text.push_str(&cues[idx].text);
        }
        concept_tokens(&window_text).intersection(&ctx_tokens).count()
    };

    let mut phrase_hits: Vec<(usize, f64, f64, usize, usize)> = Vec::new();
    if flat_words.len() >= kw_tokens.len() {
        for wi in 0..=flat_words.len() - kw_tokens.len() {
            if flat_words[wi].1 < min_gate {
                continue;
            }
            let mut all_match = true;
            for ti in 0..kw_tokens.len() {
                if !tokens_match(&flat_words[wi + ti].3, &kw_tokens[ti]) {
                    all_match = false;
                    break;
                }
                if ti > 0 && flat_words[wi + ti].1 - flat_words[wi + ti - 1].2 > 2.2 {
                    all_match = false;
                    break;
                }
            }
            if all_match {
                let match_ci = flat_words[wi].0;
                let overlap = ctx_overlap_for_cue(match_ci);
                let dist = match_ci.abs_diff(cue_idx);
                let s = flat_words[wi].1;
                let e = flat_words[wi + kw_tokens.len() - 1].2;
                phrase_hits.push((match_ci, s, e, overlap, dist));
            }
        }
    }

    if !phrase_hits.is_empty() {
        phrase_hits.sort_by(|a, b| b.3.cmp(&a.3).then_with(|| a.4.cmp(&b.4)));
        let best = phrase_hits[0];
        let s = best.1.max(min_allowed_start);
        let e = best.2.max(s + 0.35);
        return Some((s, e));
    }

    let mut sig_tokens: Vec<&String> = kw_tokens
        .iter()
        .filter(|t| t.chars().count() >= 4 && !is_stopword(t) && !is_generic_everyday_word(t))
        .collect();
    if sig_tokens.is_empty() {
        sig_tokens = kw_tokens
            .iter()
            .filter(|t| t.chars().count() >= 3 && !is_stopword(t))
            .collect();
    }
    if let Some(primary_tok) = sig_tokens.iter().copied().max_by_key(|t| t.len()) {
        let mut single_hits: Vec<(usize, f64, f64, usize, usize)> = Vec::new();
        for wi in 0..flat_words.len() {
            if flat_words[wi].1 < min_gate {
                continue;
            }
            if tokens_match(&flat_words[wi].3, primary_tok) {
                let match_ci = flat_words[wi].0;
                let overlap = ctx_overlap_for_cue(match_ci);
                let dist = match_ci.abs_diff(cue_idx);
                let s = flat_words[wi].1;
                let mut e = flat_words[wi].2;
                for look in (wi + 1)..flat_words.len().min(wi + kw_tokens.len() + 1) {
                    if flat_words[look].1 - e <= 0.8
                        && kw_tokens.iter().any(|kt| tokens_match(&flat_words[look].3, kt))
                    {
                        e = flat_words[look].2;
                    }
                }
                single_hits.push((match_ci, s, e, overlap, dist));
            }
        }
        if !single_hits.is_empty() {
            single_hits.sort_by(|a, b| b.3.cmp(&a.3).then_with(|| a.4.cmp(&b.4)));
            let best = single_hits[0];
            let s = best.1.max(min_allowed_start);
            let e = best.2.max(s + 0.35);
            return Some((s, e));
        }
    }

    if plan.is_user_suggested {
        let query_toks: Vec<&String> = if !sig_tokens.is_empty() {
            sig_tokens.clone()
        } else {
            kw_tokens.iter().collect()
        };
        let mut best_word_match: Option<(f64, usize, f64, f64, usize)> = None;
        for wi in 0..flat_words.len() {
            if flat_words[wi].1 < min_gate {
                continue;
            }
            let wt = &flat_words[wi].3;
            let mut max_sim = 0.0_f64;
            for &kt in &query_toks {
                let s = token_similarity(wt, kt);
                if s > max_sim {
                    max_sim = s;
                }
            }
            if max_sim >= 0.56 {
                let match_ci = flat_words[wi].0;
                let overlap = ctx_overlap_for_cue(match_ci);
                let dist = match_ci.abs_diff(cue_idx);
                let s = flat_words[wi].1;
                let mut e = flat_words[wi].2;
                for look in (wi + 1)..flat_words.len().min(wi + kw_tokens.len() + 1) {
                    if flat_words[look].1 - e <= 0.8
                        && query_toks.iter().any(|kt| token_similarity(&flat_words[look].3, kt) >= 0.56)
                    {
                        e = flat_words[look].2;
                    }
                }
                let replace = match best_word_match {
                    None => true,
                    Some((bs, _, _, _, bo)) => {
                        max_sim > bs + 0.05 || ((max_sim - bs).abs() <= 0.05 && overlap > bo)
                    }
                };
                if replace {
                    best_word_match = Some((max_sim, dist, s, e, overlap));
                }
            }
        }
        if let Some((_, _, bs, be, _)) = best_word_match {
            let s = bs.max(min_allowed_start);
            let e = be.max(s + 0.45);
            return Some((s, e));
        }

        let mut best_cue_fallback: Option<(f64, usize, f64, f64)> = None;
        for (ci, cue) in cues.iter().enumerate() {
            if cue.timeline_end <= min_gate + 0.25 {
                continue;
            }
            let cue_toks: Vec<String> = cue
                .text
                .split_whitespace()
                .map(clean_token)
                .filter(|t| !t.is_empty())
                .collect();
            let mut sim_sum = 0.0_f64;
            for &kt in &query_toks {
                let best_t = cue_toks
                    .iter()
                    .map(|ct| token_similarity(ct, kt))
                    .fold(0.0_f64, f64::max);
                sim_sum += best_t;
            }
            let avg_sim = sim_sum / query_toks.len().max(1) as f64;
            let overlap = ctx_overlap_for_cue(ci) as f64 * 0.15;
            let score = avg_sim + overlap;
            let dist = ci.abs_diff(cue_idx);
            let replace = match best_cue_fallback {
                None => true,
                Some((bs, bd, _, _)) => score > bs + 0.01 || ((score - bs).abs() <= 0.01 && dist < bd),
            };
            if replace {
                let s = cue.timeline_start.max(min_allowed_start);
                let e = cue.timeline_end.max(s + 0.45);
                best_cue_fallback = Some((score, dist, s, e));
            }
        }
        if let Some((_, _, bs, be)) = best_cue_fallback {
            return Some((bs, be));
        }
    }

    None
}

fn is_watermark_stock_host(url: &str) -> bool {
    let lower = url.to_lowercase();
    lower.contains("shutterstock")
        || lower.contains("istockphoto")
        || lower.contains("gettyimages")
        || lower.contains("alamy")
        || lower.contains("123rf")
        || lower.contains("dreamstime")
        || lower.contains("depositphotos")
        || lower.contains("vecteezy")
        || lower.contains("freepik")
}

fn is_low_quality_host_or_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    lower.ends_with(".gif")
        || lower.contains("favicon")
        || lower.contains("sprite")
        || lower.contains("avatar")
        || lower.contains("badge")
        || lower.contains("/icon")
        || lower.contains("_icon")
}

fn is_supported_image_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    if lower.ends_with(".pdf")
        || lower.ends_with(".webm")
        || lower.ends_with(".ogv")
        || lower.ends_with(".mp4")
    {
        return false;
    }
    if lower.ends_with(".svg") && !lower.contains("/thumb/") {
        return false;
    }
    lower.starts_with("http://") || lower.starts_with("https://")
}

fn is_query_fluff_word(tok: &str) -> bool {
    matches!(
        tok,
        "photo" | "image" | "picture" | "closeup" | "close" | "real" | "location"
            | "storefront" | "building" | "street" | "hd" | "png" | "jpg" | "wallpaper"
            | "portrait" | "editorial" | "scene" | "background" | "isolated" | "transparent"
    )
}

fn strip_query_fluff(query: &str, category: &str) -> String {
    let mut kept = Vec::new();
    let mut seen = HashSet::new();
    for raw in query.split_whitespace() {
        let low = clean_token(raw);
        if low.is_empty() {
            continue;
        }
        let drop_for_wiki = if category == "map" && (low == "map" || low == "peta") {
            false
        } else {
            is_query_fluff_word(&low) || matches!(low.as_str(), "illustration" | "painting" | "historical")
        };
        if drop_for_wiki {
            continue;
        }
        if seen.insert(low) {
            kept.push(raw.trim_matches(|c: char| c == ',' || c == ';'));
        }
    }
    let out = kept.join(" ");
    if out.trim().is_empty() {
        query.trim().to_string()
    } else {
        out
    }
}

fn is_indonesian_query_wrapper(tok: &str) -> bool {
    matches!(
        tok,
        "suku" | "masyarakat" | "penduduk" | "warga" | "bangsa" | "kaum"
            | "tradisi" | "budaya" | "sejarah" | "kerajaan" | "kekaisaran"
            | "wilayah" | "daerah" | "negara" | "kota" | "kawasan"
            | "pohon" | "jamur" | "bunga" | "buah" | "hewan" | "burung" | "ikan"
            | "foto" | "gambar" | "ilustrasi" | "orang" | "tentang"
    )
}

fn strip_indonesian_query_wrappers(query: &str) -> String {
    let mut kept = Vec::new();
    for raw in query.split_whitespace() {
        let low = clean_token(raw);
        if low.is_empty() || is_indonesian_query_wrapper(&low) {
            continue;
        }
        kept.push(raw.trim_matches(|c: char| c == ',' || c == ';'));
    }
    if kept.is_empty() {
        query.trim().to_string()
    } else {
        kept.join(" ")
    }
}

fn hit_meta_matches_token(meta_tokens: &[String], meta_joined: &str, tok: &str) -> bool {
    if meta_joined.contains(tok) {
        return true;
    }
    if tok.len() >= 5 {
        let prefix: String = tok.chars().take(tok.len() - 1).collect();
        if prefix.len() >= 4
            && meta_tokens
                .iter()
                .any(|mt| mt.len() >= 4 && (mt.starts_with(&prefix) || prefix.starts_with(mt)))
        {
            return true;
        }
    }
    if tok.len() >= 4
        && meta_tokens
            .iter()
            .any(|mt| mt.len() >= 4 && token_similarity(mt, tok) >= 0.70)
    {
        return true;
    }
    false
}

fn score_image_hit(
    title: &str,
    url: &str,
    source_name: &str,
    width: u32,
    height: u32,
    query: &str,
    category: &str,
) -> i32 {
    if width < 120 || height < 90 || is_low_quality_host_or_url(url) {
        return -500;
    }
    let aspect = width as f64 / height.max(1) as f64;
    if !(0.25..=3.60).contains(&aspect) {
        return -300;
    }

    let title_lower = fold_latin_accents(title).to_lowercase();
    let url_lower = fold_latin_accents(url).to_lowercase();
    let combined_meta = format!("{title_lower} {url_lower}");
    let meta_tokens: Vec<String> = combined_meta
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| s.len() >= 3)
        .map(str::to_string)
        .collect();

    if category == "map"
        && (combined_meta.contains("flag_of")
            || combined_meta.contains("flag of")
            || combined_meta.contains("coat_of_arms")
            || combined_meta.contains("coat of arms")
            || combined_meta.contains("bendera"))
    {
        return 12;
    }

    let mut score = 45;
    let mut subject_matches = 0usize;
    let mut core_count = 0usize;
    let mut entity_matches = 0usize;
    let mut entity_count = 0usize;

    for tok in query.split_whitespace() {
        let t = clean_token(tok);
        if t.len() < 3 {
            continue;
        }
        let is_match = hit_meta_matches_token(&meta_tokens, &combined_meta, &t);
        if !is_query_fluff_word(&t) {
            core_count += 1;
            if is_match {
                subject_matches += 1;
                score += 34;
            }
            if !is_indonesian_query_wrapper(&t) {
                entity_count += 1;
                if is_match {
                    entity_matches += 1;
                    score += 18;
                }
            }
        } else if is_match {
            score += 8;
        }
    }

    if (entity_count > 0 && entity_matches == 0) || (core_count > 0 && subject_matches == 0) {
        if source_name == "Bing Web" {
            return -250;
        }
        if source_name.contains("Wikipedia") || source_name.contains("Wikimedia") {
            score = 22;
        } else {
            score = 28;
        }
    }

    if combined_meta.contains("slideshare")
        || combined_meta.contains("scribd")
        || combined_meta.contains("studocu")
        || combined_meta.contains("brainly")
        || combined_meta.contains("ruangguru")
        || combined_meta.contains("zenius")
        || combined_meta.contains("quipper")
        || combined_meta.contains("macam-macam")
        || combined_meta.contains("hubungan antar")
        || combined_meta.contains("ppkn")
        || combined_meta.contains("makalah")
        || combined_meta.contains("worksheet")
        || combined_meta.contains("pptx")
        || combined_meta.contains("pelatihan")
        || combined_meta.contains("microsoft word")
    {
        score -= 350;
    }

    if is_watermark_stock_host(url) {
        score -= 28;
    }
    if combined_meta.contains("meme")
        || combined_meta.contains("youtube")
        || combined_meta.contains("infographic")
        || combined_meta.contains("diagram")
        || combined_meta.contains("clipart")
        || combined_meta.contains("vector")
    {
        score -= 22;
    }
    if combined_meta.contains("unsplash.com")
        || combined_meta.contains("pexels.com")
        || combined_meta.contains("pixabay.com")
        || combined_meta.contains("magnific.com")
    {
        score += 24;
    }
    if category != "history"
        && (combined_meta.contains("monochrome")
            || combined_meta.contains("grayscale")
            || combined_meta.contains("black_and_white"))
    {
        score -= 15;
    }

    if width >= 520 && height >= 360 {
        score += 20;
    }
    if (0.55..=1.95).contains(&aspect) {
        score += 10;
    }

    match category {
        "map" => {
            if combined_meta.contains("map")
                || combined_meta.contains("location")
                || combined_meta.contains("orthographic")
                || combined_meta.contains("peta")
                || combined_meta.contains("carte")
                || combined_meta.contains("locator")
                || combined_meta.contains("region")
                || combined_meta.contains("empire")
            {
                score += 65;
            } else {
                score -= 10;
            }
            if source_name.contains("Wikimedia") || source_name.contains("Wikipedia") {
                score += 20;
            }
        }
        "history" => {
            if source_name.contains("Wikipedia") || source_name.contains("Wikimedia") {
                score += 24;
            }
        }
        _ => {
            if source_name.contains("Bing") || source_name.contains("Web Search") {
                score += 26;
            } else if source_name.contains("Wikimedia") || source_name.contains("Wikipedia") {
                score += 18;
            }
        }
    }

    if !combined_meta.contains("slideshare")
        && !combined_meta.contains("scribd")
        && !combined_meta.contains("brainly")
        && score <= 0
    {
        score = 10;
    }

    score
}

async fn search_wikipedia_images(
    client: &reqwest::Client,
    lang: &str,
    query: &str,
    category: &str,
) -> Vec<RemoteImageHit> {
    let base_q = strip_query_fluff(query, category);
    let clean_q = if lang == "en" {
        strip_indonesian_query_wrappers(&base_q)
    } else {
        base_q
    };
    let encoded = encode_uri_component(&clean_q);
    let url = format!(
        "https://{lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch={encoded}&gsrlimit=5&prop=pageimages&pithumbsize=900&format=json"
    );
    let Ok(resp) = client
        .get(&url)
        .header(
            reqwest::header::USER_AGENT,
            "AIShort/1.3.7 (https://github.com/fauzannet/AIShort)",
        )
        .header("Api-User-Agent", "AIShort/1.3.7 (https://github.com/fauzannet/AIShort)")
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let mut hits = Vec::new();
    if let Some(pages) = val
        .get("query")
        .and_then(|q| q.get("pages"))
        .and_then(|p| p.as_object())
    {
        for page in pages.values() {
            let title = page
                .get("title")
                .and_then(|t| t.as_str())
                .unwrap_or(&clean_q)
                .to_string();
            if let Some(thumb) = page.get("thumbnail") {
                let img_url = thumb
                    .get("source")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                let w = thumb.get("width").and_then(|n| n.as_u64()).unwrap_or(0) as u32;
                let h = thumb.get("height").and_then(|n| n.as_u64()).unwrap_or(0) as u32;
                let src = format!("Wikipedia ({})", lang.to_uppercase());
                let sc = score_image_hit(&title, &img_url, &src, w, h, &clean_q, category);
                if sc > 0 && is_supported_image_url(&img_url) {
                    hits.push(RemoteImageHit {
                        title,
                        url: img_url,
                        fallback_url: None,
                        source_name: src,
                        width: w,
                        height: h,
                        score: sc,
                    });
                }
            }
        }
    }
    hits
}

async fn search_wikimedia_commons(
    client: &reqwest::Client,
    query: &str,
    category: &str,
) -> Vec<RemoteImageHit> {
    let clean_q = strip_indonesian_query_wrappers(&strip_query_fluff(query, category));
    let encoded = encode_uri_component(&clean_q);
    let url = format!(
        "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch={encoded}&gsrlimit=8&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=900&format=json"
    );
    let Ok(resp) = client
        .get(&url)
        .header(
            reqwest::header::USER_AGENT,
            "AIShort/1.3.7 (https://github.com/fauzannet/AIShort)",
        )
        .header("Api-User-Agent", "AIShort/1.3.7 (https://github.com/fauzannet/AIShort)")
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let mut hits = Vec::new();
    if let Some(pages) = val
        .get("query")
        .and_then(|q| q.get("pages"))
        .and_then(|p| p.as_object())
    {
        for page in pages.values() {
            let title = page
                .get("title")
                .and_then(|t| t.as_str())
                .unwrap_or(query)
                .trim_start_matches("File:")
                .to_string();
            let Some(info) = page
                .get("imageinfo")
                .and_then(|arr| arr.as_array())
                .and_then(|arr| arr.first())
            else {
                continue;
            };
            let mime = info.get("mime").and_then(|m| m.as_str()).unwrap_or("");
            if !mime.starts_with("image/") || mime.contains("tiff") {
                continue;
            }
            if mime.contains("svg") && info.get("thumburl").is_none() {
                continue;
            }
            let raw_url = info
                .get("thumburl")
                .or_else(|| info.get("url"))
                .and_then(|u| u.as_str())
                .unwrap_or("")
                .to_string();
            let w = info
                .get("thumbwidth")
                .or_else(|| info.get("width"))
                .and_then(|n| n.as_u64())
                .unwrap_or(0) as u32;
            let h = info
                .get("thumbheight")
                .or_else(|| info.get("height"))
                .and_then(|n| n.as_u64())
                .unwrap_or(0) as u32;
            let sc = score_image_hit(&title, &raw_url, "Wikimedia", w, h, &clean_q, category);
            if sc > 0 && is_supported_image_url(&raw_url) {
                hits.push(RemoteImageHit {
                    title,
                    url: raw_url,
                    fallback_url: None,
                    source_name: "Wikimedia".to_string(),
                    width: w,
                    height: h,
                    score: sc,
                });
            }
        }
    }
    hits
}

fn unescape_html_attr(raw: &str) -> String {
    raw.replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

async fn search_bing_images(
    client: &reqwest::Client,
    query: &str,
    category: &str,
) -> Vec<RemoteImageHit> {
    let encoded = encode_uri_component(query);
    let url = format!(
        "https://www.bing.com/images/async?q={encoded}&first=0&count=16&qft=+filterui:imagesize-large&adlt=moderate"
    );
    let Ok(resp) = client
        .get(&url)
        .header("Accept-Language", "en-US,en;q=0.9,id;q=0.8")
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(html) = resp.text().await else {
        return Vec::new();
    };

    let mut hits = Vec::new();
    let mut cursor = 0usize;
    while let Some(idx) = html[cursor..].find("m=\"{") {
        let abs_start = cursor + idx + 3;
        if let Some(end_rel) = html[abs_start..].find("}\"") {
            let raw_json = unescape_html_attr(&html[abs_start..=abs_start + end_rel]);
            if let Ok(val) = serde_json::from_str::<Value>(&raw_json) {
                let img_url = val
                    .get("murl")
                    .or_else(|| val.get("turl"))
                    .and_then(|u| u.as_str())
                    .unwrap_or("")
                    .to_string();
                let title = val
                    .get("t")
                    .and_then(|t| t.as_str())
                    .unwrap_or(query)
                    .to_string();
                let w = val.get("mw").and_then(|n| n.as_u64()).unwrap_or(640) as u32;
                let h = val.get("mh").and_then(|n| n.as_u64()).unwrap_or(480) as u32;
                let sc = score_image_hit(&title, &img_url, "Bing Web", w, h, query, category);
                if sc > 0 && is_supported_image_url(&img_url) {
                    let turl = val
                        .get("turl")
                        .and_then(|u| u.as_str())
                        .map(str::to_string);
                    hits.push(RemoteImageHit {
                        title,
                        url: img_url,
                        fallback_url: turl,
                        source_name: "Web Search".to_string(),
                        width: w,
                        height: h,
                        score: sc,
                    });
                }
            }
            cursor = abs_start + end_rel + 2;
        } else {
            break;
        }
        if hits.len() >= 10 {
            break;
        }
    }
    hits
}

fn extract_ddg_vqd(html: &str) -> Option<String> {
    for pat in ["vqd=\"", "vqd='", "vqd=", "vqd\":\"", "vqd\":\""] {
        if let Some(idx) = html.find(pat) {
            let rest = &html[idx + pat.len()..];
            let token: String = rest
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .collect();
            if token.len() >= 8 {
                return Some(token);
            }
        }
    }
    None
}

async fn search_duckduckgo_images(
    client: &reqwest::Client,
    query: &str,
    category: &str,
) -> Vec<RemoteImageHit> {
    let encoded = encode_uri_component(query);
    let init_url = format!("https://duckduckgo.com/?q={encoded}&iax=images&ia=images");
    let Ok(init_resp) = client.get(&init_url).send().await else {
        return Vec::new();
    };
    let Ok(html) = init_resp.text().await else {
        return Vec::new();
    };
    let Some(vqd) = extract_ddg_vqd(&html) else {
        return Vec::new();
    };

    let api_url = format!(
        "https://duckduckgo.com/i.js?l=wt-wt&o=json&q={encoded}&vqd={vqd}&f=,,,,,&p=1"
    );
    let Ok(api_resp) = client
        .get(&api_url)
        .header("Referer", "https://duckduckgo.com/")
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(val) = api_resp.json::<Value>().await else {
        return Vec::new();
    };

    let mut hits = Vec::new();
    if let Some(results) = val.get("results").and_then(|r| r.as_array()) {
        for r in results.iter().take(12) {
            let title = r
                .get("title")
                .and_then(|t| t.as_str())
                .unwrap_or(query)
                .to_string();
            let img_url = r
                .get("image")
                .or_else(|| r.get("thumbnail"))
                .and_then(|u| u.as_str())
                .unwrap_or("")
                .to_string();
            let w = r.get("width").and_then(|n| n.as_u64()).unwrap_or(600) as u32;
            let h = r.get("height").and_then(|n| n.as_u64()).unwrap_or(450) as u32;
            let sc = score_image_hit(&title, &img_url, "Web Search", w, h, query, category);
            if sc > 0 && is_supported_image_url(&img_url) {
                hits.push(RemoteImageHit {
                    title,
                    url: img_url,
                    fallback_url: None,
                    source_name: "Web Search".to_string(),
                    width: w,
                    height: h,
                    score: sc,
                });
            }
        }
    }
    hits
}

async fn search_openverse_images(
    client: &reqwest::Client,
    query: &str,
    category: &str,
) -> Vec<RemoteImageHit> {
    let clean_q = strip_indonesian_query_wrappers(&strip_query_fluff(query, category));
    let encoded = encode_uri_component(&clean_q);
    let url = format!(
        "https://api.openverse.org/v1/images/?q={encoded}&page_size=10&mature=false"
    );
    let Ok(resp) = client
        .get(&url)
        .header(
            reqwest::header::USER_AGENT,
            "AIShort/1.3.7 (https://github.com/fauzannet/AIShort)",
        )
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let mut hits = Vec::new();
    if let Some(results) = val.get("results").and_then(|r| r.as_array()) {
        for r in results.iter().take(10) {
            let title = r
                .get("title")
                .and_then(|t| t.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&clean_q)
                .to_string();
            let img_url = r
                .get("thumbnail")
                .or_else(|| r.get("url"))
                .and_then(|u| u.as_str())
                .unwrap_or("")
                .to_string();
            let w = r.get("width").and_then(|n| n.as_u64()).unwrap_or(800) as u32;
            let h = r.get("height").and_then(|n| n.as_u64()).unwrap_or(600) as u32;
            if is_supported_image_url(&img_url) {
                let sc = score_image_hit(&title, &img_url, "Openverse", w, h, &clean_q, category);
                if sc > 0 {
                    hits.push(RemoteImageHit {
                        title,
                        url: img_url,
                        fallback_url: None,
                        source_name: "Openverse".to_string(),
                        width: w,
                        height: h,
                        score: (sc - 25).max(1),
                    });
                }
            }
        }
    }
    hits
}

fn decode_brave_origin_url(proxy_url: &str) -> Option<String> {
    let idx = proxy_url.find("/g:ce/")?;
    let raw_b64 = &proxy_url[idx + 6..];
    let mut b64 = String::with_capacity(raw_b64.len() + 4);
    for ch in raw_b64.chars() {
        match ch {
            '/' => {}
            '-' => b64.push('+'),
            '_' => b64.push('/'),
            c if c.is_ascii_alphanumeric() || c == '+' || c == '=' => b64.push(c),
            _ => break,
        }
    }
    while b64.len() % 4 != 0 {
        b64.push('=');
    }
    let decoded = BASE64_STANDARD.decode(b64.as_bytes()).ok()?;
    let url = String::from_utf8(decoded).ok()?;
    if url.starts_with("http://") || url.starts_with("https://") {
        Some(url)
    } else {
        None
    }
}

fn parse_brave_int_field(slice: &str, key: &str) -> Option<u32> {
    let idx = slice.find(key)?;
    let rest = &slice[idx + key.len()..];
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse::<u32>().ok()
}

async fn search_brave_images(
    client: &reqwest::Client,
    query: &str,
    category: &str,
) -> Vec<RemoteImageHit> {
    let encoded = encode_uri_component(query);
    let url = format!("https://search.brave.com/images?q={encoded}&source=web");
    let Ok(resp) = client
        .get(&url)
        .header("Accept-Language", "id-ID,id;q=0.9,en-US;q=0.8")
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(html) = resp.text().await else {
        return Vec::new();
    };

    let marker = "thumbnail:{src:\"https://imgs.search.brave.com/";
    let mut hits = Vec::new();
    let mut seen = HashSet::new();
    let mut cursor = 0usize;

    while let Some(rel_idx) = html[cursor..].find(marker) {
        let abs_marker = cursor + rel_idx;
        let url_start = abs_marker + "thumbnail:{src:\"".len();
        let Some(url_end_rel) = html[url_start..].find('"') else {
            break;
        };
        let url_end = url_start + url_end_rel;
        let proxy_url = html[url_start..url_end].to_string();
        cursor = url_end + 1;

        if !seen.insert(proxy_url.clone()) {
            continue;
        }

        let mut look_back = abs_marker.saturating_sub(650);
        while look_back > 0 && !html.is_char_boundary(look_back) {
            look_back -= 1;
        }
        let back_slice = &html[look_back..abs_marker];
        let mut title = String::new();
        if let Some(t_rel) = back_slice.rfind("title:\"") {
            let t_slice = &back_slice[t_rel + 7..];
            if let Some(t_end) = t_slice.find('"') {
                let candidate_title = unescape_html_attr(t_slice[..t_end].trim());
                if !candidate_title.is_empty() && !candidate_title.starts_with("http") {
                    title = candidate_title;
                }
            }
        }
        if title.is_empty() {
            title = query.to_string();
        }

        let mut look_fwd = (url_end + 550).min(html.len());
        while look_fwd < html.len() && !html.is_char_boundary(look_fwd) {
            look_fwd += 1;
        }
        let fwd_slice = &html[url_end..look_fwd];
        let w = parse_brave_int_field(fwd_slice, "width:").unwrap_or(800);
        let h = parse_brave_int_field(fwd_slice, "height:").unwrap_or(600);

        let orig_url = decode_brave_origin_url(&proxy_url);
        let check_url = orig_url.as_deref().unwrap_or(&proxy_url);
        if is_low_quality_host_or_url(check_url) || !is_supported_image_url(check_url) {
            continue;
        }
        let sc = score_image_hit(&title, check_url, "Web Search", w, h, query, category);
        if sc > 0 {
            hits.push(RemoteImageHit {
                title,
                url: proxy_url,
                fallback_url: orig_url,
                source_name: "Web Search".to_string(),
                width: w,
                height: h,
                score: sc + 12,
            });
        }
        if hits.len() >= 28 {
            break;
        }
    }
    hits
}

fn hash_url_key(url: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in url.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

async fn fetch_image_bytes_for_url(
    client: &reqwest::Client,
    target_url: &str,
) -> Option<(reqwest::Response, String)> {
    let url_low = target_url.to_lowercase();
    let mut req = client.get(target_url).header(
        reqwest::header::ACCEPT,
        "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    );
    if url_low.contains("wikimedia.org")
        || url_low.contains("wikipedia.org")
        || url_low.contains("openverse")
    {
        req = req.header(
            reqwest::header::USER_AGENT,
            "AIShort/1.3.7 (https://github.com/fauzannet/AIShort)",
        );
    } else if url_low.contains("imgs.search.brave.com") {
        req = req.header(reqwest::header::REFERER, "https://search.brave.com/");
    }
    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if !content_type.is_empty() && !content_type.starts_with("image/") {
        return None;
    }
    Some((resp, content_type))
}

async fn download_and_normalize_image(
    client: &reqwest::Client,
    ffmpeg_bin: &Path,
    visual_cache_dir: &Path,
    hit: &RemoteImageHit,
) -> Option<VisualCandidate> {
    let url_key = hash_url_key(&hit.url);
    for ext in ["jpg", "png"] {
        let cached = visual_cache_dir.join(format!("vis_url_{url_key}.{ext}"));
        if cached.is_file() && fs::metadata(&cached).map(|m| m.len() > 800).unwrap_or(false) {
            return Some(VisualCandidate {
                id: format!("url_{url_key}"),
                title: hit.title.clone(),
                image_url: hit.url.clone(),
                local_path: cached.to_string_lossy().to_string(),
                source_name: hit.source_name.clone(),
                width: hit.width,
                height: hit.height,
            });
        }
    }

    let mut fetched = fetch_image_bytes_for_url(client, &hit.url).await;
    if fetched.is_none() {
        if let Some(ref fb) = hit.fallback_url {
            if fb != &hit.url {
                fetched = fetch_image_bytes_for_url(client, fb).await;
            }
        }
    }
    let (resp, content_type) = fetched?;
    let bytes = resp.bytes().await.ok()?;
    if bytes.len() < 800 || bytes.len() > 14 * 1024 * 1024 {
        return None;
    }

    let tmp_id = Uuid::new_v4().to_string();
    let is_valid_jpeg = bytes.len() >= 12 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]);
    let is_valid_png = bytes.len() >= 24
        && bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    if (is_valid_jpeg || is_valid_png) && bytes.len() <= 1_200_000 {
        let out_ext = if is_valid_png { "png" } else { "jpg" };
        let out_path = visual_cache_dir.join(format!("vis_url_{url_key}.{out_ext}"));
        let tmp_out = visual_cache_dir.join(format!("tmp_vis_{tmp_id}.{out_ext}"));
        if fs::write(&tmp_out, &bytes).is_ok()
            && (fs::rename(&tmp_out, &out_path).is_ok() || out_path.exists())
        {
            return Some(VisualCandidate {
                id: format!("url_{url_key}"),
                title: hit.title.clone(),
                image_url: hit.url.clone(),
                local_path: out_path.to_string_lossy().to_string(),
                source_name: hit.source_name.clone(),
                width: hit.width,
                height: hit.height,
            });
        }
        let _ = fs::remove_file(&tmp_out);
    }

    let is_png = content_type.contains("png") || hit.url.to_lowercase().contains(".png");
    let out_ext = if is_png { "png" } else { "jpg" };
    let out_path = visual_cache_dir.join(format!("vis_url_{url_key}.{out_ext}"));
    let bytes_clone = bytes.to_vec();
    let out_clone = out_path.clone();
    if let Ok(Some((nw, nh))) = tokio::task::spawn_blocking(move || {
        normalize_image_bytes_native(&bytes_clone, &out_clone, is_png, 900)
    })
    .await
    {
        return Some(VisualCandidate {
            id: format!("url_{url_key}"),
            title: hit.title.clone(),
            image_url: hit.url.clone(),
            local_path: out_path.to_string_lossy().to_string(),
            source_name: hit.source_name.clone(),
            width: if hit.width > 0 { hit.width } else { nw },
            height: if hit.height > 0 { hit.height } else { nh },
        });
    }

    let raw_ext = if is_png {
        "png"
    } else if content_type.contains("webp") {
        "webp"
    } else {
        "img"
    };
    let raw_path = visual_cache_dir.join(format!("raw_{tmp_id}.{raw_ext}"));
    if fs::write(&raw_path, &bytes).is_err() {
        return None;
    }

    let tmp_out = visual_cache_dir.join(format!("tmp_vis_{tmp_id}.{out_ext}"));
    let vf = if is_png {
        "scale='min(900,iw)':'min(900,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2"
    } else {
        "scale='min(900,iw)':'min(900,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuvj420p"
    };

    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.args(["-y", "-v", "error", "-i"])
        .arg(&raw_path)
        .args(["-frames:v", "1", "-vf", vf]);
    if !is_png {
        cmd.args(["-q:v", "3"]);
    }
    cmd.arg(&tmp_out);

    let status = cmd.status().await.ok();
    let _ = fs::remove_file(&raw_path);

    if !status.map(|s| s.success()).unwrap_or(false) || !tmp_out.exists() {
        let _ = fs::remove_file(&tmp_out);
        return None;
    }
    if fs::rename(&tmp_out, &out_path).is_err() && !out_path.exists() {
        let _ = fs::remove_file(&tmp_out);
        return None;
    }

    Some(VisualCandidate {
        id: format!("url_{url_key}"),
        title: hit.title.clone(),
        image_url: hit.url.clone(),
        local_path: out_path.to_string_lossy().to_string(),
        source_name: hit.source_name.clone(),
        width: hit.width,
        height: hit.height,
    })
}

async fn search_pexels_images(
    client: &reqwest::Client,
    query: &str,
    api_key: &str,
    category: &str,
) -> Vec<RemoteImageHit> {
    let key = api_key.trim();
    if key.is_empty() || category == "map" || category == "history" {
        return Vec::new();
    }
    let encoded = encode_uri_component(query);
    let url = format!("https://api.pexels.com/v1/search?query={encoded}&per_page=8");
    let Ok(resp) = client.get(&url).header("Authorization", key).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let mut hits = Vec::new();
    if let Some(photos) = val.get("photos").and_then(|p| p.as_array()) {
        for p in photos {
            let img_url = p
                .get("src")
                .and_then(|s| s.get("large").or_else(|| s.get("medium")))
                .and_then(|u| u.as_str())
                .unwrap_or("")
                .to_string();
            let title = p
                .get("alt")
                .and_then(|t| t.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(query)
                .to_string();
            let w = p.get("width").and_then(|n| n.as_u64()).unwrap_or(800) as u32;
            let h = p.get("height").and_then(|n| n.as_u64()).unwrap_or(600) as u32;
            if is_supported_image_url(&img_url) {
                let sc = score_image_hit(&title, &img_url, "Pexels HD", w, h, query, category) + 45;
                hits.push(RemoteImageHit {
                    title,
                    url: img_url,
                    fallback_url: None,
                    source_name: "Pexels HD".to_string(),
                    width: w,
                    height: h,
                    score: sc,
                });
            }
        }
    }
    hits
}

async fn search_unsplash_images(
    client: &reqwest::Client,
    query: &str,
    access_key: &str,
    category: &str,
) -> Vec<RemoteImageHit> {
    let key = access_key.trim();
    if key.is_empty() || category == "map" || category == "history" {
        return Vec::new();
    }
    let encoded = encode_uri_component(query);
    let url = format!("https://api.unsplash.com/search/photos?query={encoded}&per_page=8&content_filter=high");
    let Ok(resp) = client
        .get(&url)
        .header("Authorization", format!("Client-ID {key}"))
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    let mut hits = Vec::new();
    if let Some(results) = val.get("results").and_then(|r| r.as_array()) {
        for p in results {
            let img_url = p
                .get("urls")
                .and_then(|u| u.get("regular").or_else(|| u.get("small")))
                .and_then(|u| u.as_str())
                .unwrap_or("")
                .to_string();
            let title = p
                .get("alt_description")
                .or_else(|| p.get("description"))
                .and_then(|t| t.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(query)
                .to_string();
            let w = p.get("width").and_then(|n| n.as_u64()).unwrap_or(800) as u32;
            let h = p.get("height").and_then(|n| n.as_u64()).unwrap_or(600) as u32;
            if is_supported_image_url(&img_url) {
                let sc = score_image_hit(&title, &img_url, "Unsplash HD", w, h, query, category) + 45;
                hits.push(RemoteImageHit {
                    title,
                    url: img_url,
                    fallback_url: None,
                    source_name: "Unsplash HD".to_string(),
                    width: w,
                    height: h,
                    score: sc,
                });
            }
        }
    }
    hits
}

fn extract_hit_host(hit: &RemoteImageHit) -> String {
    let origin = decode_brave_origin_url(&hit.url);
    let target = origin.as_deref().unwrap_or(hit.url.as_str());
    target
        .split("://")
        .nth(1)
        .unwrap_or(target)
        .split('/')
        .next()
        .unwrap_or("")
        .trim_start_matches("www.")
        .to_ascii_lowercase()
}

fn diversify_ranked_hits(hits: Vec<RemoteImageHit>) -> Vec<RemoteImageHit> {
    if hits.len() <= 2 {
        return hits;
    }
    let mut picked: Vec<RemoteImageHit> = Vec::with_capacity(hits.len());
    let mut deferred: Vec<RemoteImageHit> = Vec::new();
    let mut seen_hosts: HashSet<String> = HashSet::new();
    let mut source_counts: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();

    for (idx, hit) in hits.into_iter().enumerate() {
        if idx == 0 {
            let host = extract_hit_host(&hit);
            if !host.is_empty() {
                seen_hosts.insert(host);
            }
            *source_counts.entry(hit.source_name.clone()).or_insert(0) += 1;
            picked.push(hit);
            continue;
        }
        let host = extract_hit_host(&hit);
        let src_cnt = source_counts.get(&hit.source_name).copied().unwrap_or(0);
        let fresh_host = host.is_empty() || !seen_hosts.contains(&host);
        if fresh_host && src_cnt < 3 {
            if !host.is_empty() {
                seen_hosts.insert(host);
            }
            *source_counts.entry(hit.source_name.clone()).or_insert(0) += 1;
            picked.push(hit);
        } else {
            deferred.push(hit);
        }
    }
    picked.extend(deferred);
    picked
}

async fn search_candidates_for_query(
    client: &reqwest::Client,
    ffmpeg_bin: &Path,
    visual_cache_dir: &Path,
    query: &str,
    category: &str,
    limit: usize,
    exclude_urls: Option<&HashSet<String>>,
    pexels_key: Option<&str>,
    unsplash_key: Option<&str>,
) -> Vec<VisualCandidate> {
    let p_key = pexels_key.unwrap_or("");
    let u_key = unsplash_key.unwrap_or("");
    let (pexels_r, unsplash_r, brave_r, bing_r, wp_en_r, wp_id_r, commons_r) = tokio::join!(
        tokio::time::timeout(Duration::from_millis(2400), search_pexels_images(client, query, p_key, category)),
        tokio::time::timeout(Duration::from_millis(2400), search_unsplash_images(client, query, u_key, category)),
        tokio::time::timeout(Duration::from_millis(2600), search_brave_images(client, query, category)),
        tokio::time::timeout(Duration::from_millis(2200), search_bing_images(client, query, category)),
        tokio::time::timeout(Duration::from_millis(2400), search_wikipedia_images(client, "en", query, category)),
        tokio::time::timeout(Duration::from_millis(2400), search_wikipedia_images(client, "id", query, category)),
        tokio::time::timeout(Duration::from_millis(2400), search_wikimedia_commons(client, query, category))
    );
    let pexels = pexels_r.unwrap_or_default();
    let unsplash = unsplash_r.unwrap_or_default();
    let brave = brave_r.unwrap_or_default();
    let bing = bing_r.unwrap_or_default();
    let wp_en = wp_en_r.unwrap_or_default();
    let wp_id = wp_id_r.unwrap_or_default();
    let commons = commons_r.unwrap_or_default();

    let mut merged: Vec<RemoteImageHit> = Vec::new();
    let mut seen_urls = HashSet::new();
    for hit in pexels
        .into_iter()
        .chain(unsplash.into_iter())
        .chain(brave.into_iter())
        .chain(commons.into_iter())
        .chain(wp_en.into_iter())
        .chain(wp_id.into_iter())
        .chain(bing.into_iter())
    {
        if exclude_urls.map(|s| s.contains(&hit.url)).unwrap_or(false) {
            continue;
        }
        if seen_urls.insert(hit.url.clone()) {
            merged.push(hit);
        }
    }

    if merged.len() < limit {
        let (ddg_r, openverse_r) = tokio::join!(
            tokio::time::timeout(Duration::from_millis(1800), search_duckduckgo_images(client, query, category)),
            tokio::time::timeout(Duration::from_millis(2000), search_openverse_images(client, query, category))
        );
        for hit in ddg_r.unwrap_or_default() {
            if exclude_urls.map(|s| s.contains(&hit.url)).unwrap_or(false) {
                continue;
            }
            if seen_urls.insert(hit.url.clone()) {
                merged.push(hit);
            }
        }
        if merged.len() < limit {
            let max_openverse = if merged.is_empty() { 4 } else { 2 };
            let mut openverse_added = 0usize;
            for hit in openverse_r.unwrap_or_default() {
                if openverse_added >= max_openverse {
                    break;
                }
                if exclude_urls.map(|s| s.contains(&hit.url)).unwrap_or(false) {
                    continue;
                }
                if seen_urls.insert(hit.url.clone()) {
                    merged.push(hit);
                    openverse_added += 1;
                }
            }
        }
    }

    merged.sort_by(|a, b| b.score.cmp(&a.score));
    let merged = diversify_ranked_hits(merged);

    let is_fast_batch = limit <= 5;
    let slice_len = merged.len().min(if is_fast_batch {
        (limit * 2 + 2).min(12)
    } else {
        (limit * 2 + 2).min(18)
    });
    let dl_item_ms = if is_fast_batch { 3200 } else { 4200 };
    let dl_deadline_ms = if is_fast_batch { 4200 } else { 6000 };
    let mut dl_tasks: FuturesUnordered<_> = merged[..slice_len]
        .iter()
        .enumerate()
        .map(|(rank_idx, hit)| async move {
            let res = tokio::time::timeout(
                Duration::from_millis(dl_item_ms),
                download_and_normalize_image(client, ffmpeg_bin, visual_cache_dir, hit),
            )
            .await
            .ok()
            .flatten();
            (rank_idx, res)
        })
        .collect();

    let mut collected: Vec<(usize, VisualCandidate)> = Vec::with_capacity(limit);
    let dl_deadline = tokio::time::sleep(Duration::from_millis(dl_deadline_ms));
    tokio::pin!(dl_deadline);
    loop {
        if collected.len() >= limit {
            break;
        }
        tokio::select! {
            _ = &mut dl_deadline => {
                break;
            }
            next_item = dl_tasks.next() => {
                match next_item {
                    Some((rank_idx, Some(cand))) => {
                        collected.push((rank_idx, cand));
                    }
                    Some((_, None)) => {}
                    None => break,
                }
            }
        }
    }
    collected.sort_by_key(|(rank_idx, _)| *rank_idx);
    collected.into_iter().map(|(_, cand)| cand).collect()
}

fn infer_category_from_query(query: &str) -> &'static str {
    let lower = query.to_lowercase();
    if lower.contains("map")
        || lower.contains("peta")
        || lower.contains("atlas")
        || (query.split_whitespace().count() == 1 && map_country_to_english(query).is_some())
    {
        return "map";
    }
    if lower.contains("store") || lower.contains("toko") || lower.contains("logo") {
        return "place";
    }
    "object"
}

async fn score_candidate_with_vision(
    client: &reqwest::Client,
    vision_model: &str,
    image_path: &Path,
    keyword: &str,
    context_sentence: &str,
    topic: &str,
    category: &str,
    ai_config: Option<&OpenAiProviderConfig>,
    cancel: Option<&CancelToken>,
    telemetry_app: Option<&AppHandle>,
) -> Option<(f64, bool, bool)> {
    let topic_hint = if topic.trim().is_empty() {
        String::new()
    } else {
        format!(" Video topic: \"{}\".", topic.trim())
    };
    let system_prompt = "You pick the best matching photo/map/artwork for a short video context. Accept normal or non-HD web photos if the subject matches the keyword or context. Only score 1-2 if clearly off-topic, cluttered stock-watermark grid, or pure text meme. Reply JSON only: {\"match_score\":1-10,\"is_relevant\":bool,\"has_heavy_text\":bool}";
    let prompt = format!(
        "Rate how well this image matches \"{keyword}\" for context \"{context_sentence}\".{topic_hint} Expected category: \"{category}\"."
    );

    let raw_text = if is_vision_openai(ai_config) {
        let cfg = ai_config.unwrap();
        let data_url = encode_image_data_url(image_path).ok()?;
        let live_ctx = telemetry_app.map(|a| (a, "visual", "Vision Skor"));
        call_openai_chat_completion(
            client,
            cfg,
            vision_model,
            system_prompt,
            &prompt,
            Some(&data_url),
            0.1,
            300,
            true,
            cancel,
            live_ctx,
        )
        .await
        .ok()?
    } else {
        let bytes = fs::read(image_path).ok()?;
        let encoded = BASE64_STANDARD.encode(&bytes);
        let low_m = vision_model.to_lowercase();
        let is_moondream = low_m.contains("moondream");
        let is_thinking = is_thinking_model_name(vision_model);

        let mut payload = json!({
            "model": vision_model,
            "system": system_prompt,
            "prompt": prompt,
            "images": [encoded],
            "stream": true,
            "keep_alive": keep_alive_for_role(ai_config),
            "options": {
                "temperature": 0.1,
                "num_ctx": UNIFIED_OLLAMA_NUM_CTX,
                "num_predict": if is_thinking { 95 } else { 70 }
            }
        });
        if is_thinking {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("think".to_string(), json!(false));
            }
        }
        if !is_moondream {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("format".to_string(), json!("json"));
            }
        }

        let live_ctx = telemetry_app.map(|a| (a, "visual", "Vision Skor"));
        let (content, thinking, metrics) = stream_ollama_endpoint(
            client,
            "/api/generate",
            &payload,
            vision_model,
            Some(20),
            cancel,
            live_ctx,
        )
        .await
        .ok()?;
        if let Some(app_h) = telemetry_app {
            emit_ai_speed_telemetry(
                app_h,
                "visual",
                "Vision Skor",
                vision_model,
                "Ollama Lokal",
                metrics.tokens_per_sec,
                metrics.latency_ms,
                metrics.eval_tokens,
                None,
            );
        }
        if !content.trim().is_empty() {
            content
        } else {
            thinking
        }
    };

    let parsed = extract_json_object_or_array(&raw_text)?;
    let match_score = parsed
        .get("match_score")
        .and_then(|v| v.as_f64())
        .unwrap_or(5.0)
        .clamp(1.0, 10.0);
    let is_relevant = parsed
        .get("is_relevant")
        .and_then(|v| v.as_bool())
        .unwrap_or(match_score >= 5.0);
    let has_heavy_text = parsed
        .get("has_heavy_text")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    Some((match_score, is_relevant, has_heavy_text))
}

async fn compose_vision_comparison_grid(
    ffmpeg_bin: &Path,
    visual_cache_dir: &Path,
    candidates: &[VisualCandidate],
) -> Option<std::path::PathBuf> {
    if candidates.len() < 2 {
        return None;
    }
    let cache_c = visual_cache_dir.to_path_buf();
    let paths: Vec<String> = candidates
        .iter()
        .take(4)
        .map(|c| c.local_path.clone())
        .collect();
    if let Ok(Some(native_grid)) =
        tokio::task::spawn_blocking(move || compose_vision_comparison_grid_native(&cache_c, &paths))
            .await
    {
        return Some(native_grid);
    }

    let count = candidates.len().min(4);
    let grid_path = visual_cache_dir.join(format!("grid_{}.jpg", Uuid::new_v4()));
    let mut cmd = create_tokio_command(ffmpeg_bin);
    cmd.args(["-y", "-v", "error"]);
    for c in candidates.iter().take(count) {
        cmd.arg("-i").arg(&c.local_path);
    }
    for _ in count..4 {
        cmd.args(["-f", "lavfi", "-i", "color=c=black:s=320x320:d=1"]);
    }
    let filter = "[0:v]scale=320:320:force_original_aspect_ratio=decrease,pad=320:320:(ow-iw)/2:(oh-ih)/2:color=#101014[a];\
                  [1:v]scale=320:320:force_original_aspect_ratio=decrease,pad=320:320:(ow-iw)/2:(oh-ih)/2:color=#101014[b];\
                  [2:v]scale=320:320:force_original_aspect_ratio=decrease,pad=320:320:(ow-iw)/2:(oh-ih)/2:color=#101014[c];\
                  [3:v]scale=320:320:force_original_aspect_ratio=decrease,pad=320:320:(ow-iw)/2:(oh-ih)/2:color=#101014[d];\
                  [a][b]hstack=inputs=2[top];[c][d]hstack=inputs=2[bot];[top][bot]vstack=inputs=2[v]";
    cmd.args(["-filter_complex", filter, "-map", "[v]", "-frames:v", "1", "-q:v", "4"])
        .arg(&grid_path);

    let status = cmd.status().await.ok()?;
    if status.success() && grid_path.exists() {
        Some(grid_path)
    } else {
        let _ = fs::remove_file(&grid_path);
        None
    }
}

async fn rerank_grid_with_vision(
    client: &reqwest::Client,
    vision_model: &str,
    grid_path: &Path,
    panel_count: usize,
    panel_labels: &[String],
    keyword: &str,
    context_sentence: &str,
    topic: &str,
    category: &str,
    ai_config: Option<&OpenAiProviderConfig>,
    cancel: Option<&CancelToken>,
    telemetry_app: Option<&AppHandle>,
) -> Option<(usize, Vec<f64>, Vec<usize>, bool)> {
    let topic_hint = if topic.trim().is_empty() {
        String::new()
    } else {
        format!(" Video topic: \"{}\".", topic.trim())
    };
    let labels_hint = if panel_labels.is_empty() {
        String::new()
    } else {
        format!("\nPanel titles:\n{}", panel_labels.join("\n"))
    };
    let system_prompt = "You compare candidate photos in a 2x2 grid (1=TOP-LEFT, 2=TOP-RIGHT, 3=BOTTOM-LEFT, 4=BOTTOM-RIGHT). Pick the clean real photo or factual map whose visual subject AND title best match the keyword/context. Penalize logos, text banners, stock watermark collages, or off-topic portraits (put them in text_heavy_indices or score 1-3). Reply JSON only: {\"best_index\":1,\"scores\":[8,6,5,4],\"text_heavy_indices\":[],\"is_any_relevant\":true}";
    let prompt = format!(
        "Compare panels 1..{panel_count} for \"{keyword}\" in spoken context \"{context_sentence}\".{topic_hint} Expected category: \"{category}\".{labels_hint}"
    );

    let raw_text = if is_vision_openai(ai_config) {
        let cfg = ai_config.unwrap();
        let data_url = encode_image_data_url(grid_path).ok()?;
        let grid_schema = json!({
            "type": "object",
            "additionalProperties": false,
            "required": ["best_index", "scores", "text_heavy_indices", "is_any_relevant"],
            "properties": {
                "best_index": { "type": "integer" },
                "scores": { "type": "array", "items": { "type": "number" } },
                "text_heavy_indices": { "type": "array", "items": { "type": "integer" } },
                "is_any_relevant": { "type": "boolean" }
            }
        });
        let live_ctx = telemetry_app.map(|a| (a, "visual", "Vision Grid 2x2"));
        call_openai_chat_completion_with_schema(
            client,
            cfg,
            vision_model,
            system_prompt,
            &prompt,
            Some(&data_url),
            0.1,
            320,
            true,
            Some(("vision_grid_rerank", grid_schema)),
            cancel,
            live_ctx,
        )
        .await
        .ok()?
    } else {
        let bytes = fs::read(grid_path).ok()?;
        let encoded = BASE64_STANDARD.encode(&bytes);
        let low_m = vision_model.to_lowercase();
        let is_moondream = low_m.contains("moondream");
        let is_thinking = is_thinking_model_name(vision_model);

        let mut payload = json!({
            "model": vision_model,
            "system": system_prompt,
            "prompt": prompt,
            "images": [encoded],
            "stream": true,
            "keep_alive": keep_alive_for_role(ai_config),
            "options": {
                "temperature": 0.1,
                "num_ctx": 2048,
                "num_predict": if is_thinking { 105 } else { 90 }
            }
        });
        if is_thinking {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("think".to_string(), json!(false));
            }
        }
        if !is_moondream {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("format".to_string(), json!("json"));
            }
        }
        let live_ctx = telemetry_app.map(|a| (a, "visual", "Vision Grid 2x2"));
        let (content, thinking, metrics) = stream_ollama_endpoint(
            client,
            "/api/generate",
            &payload,
            vision_model,
            Some(16),
            cancel,
            live_ctx,
        )
        .await
        .ok()?;
        if let Some(app_h) = telemetry_app {
            emit_ai_speed_telemetry(
                app_h,
                "visual",
                "Vision Grid 2x2",
                vision_model,
                "Ollama Lokal",
                metrics.tokens_per_sec,
                metrics.latency_ms,
                metrics.eval_tokens,
                None,
            );
        }
        if !content.trim().is_empty() {
            content
        } else {
            thinking
        }
    };

    let parsed = extract_json_object_or_array(&raw_text)?;
    let best_index = parsed
        .get("best_index")
        .and_then(|v| v.as_u64())
        .unwrap_or(1)
        .clamp(1, panel_count as u64) as usize;
    let mut scores = Vec::with_capacity(panel_count);
    if let Some(arr) = parsed.get("scores").and_then(|v| v.as_array()) {
        for i in 0..panel_count {
            let val = arr
                .get(i)
                .and_then(|x| x.as_f64())
                .unwrap_or(if i + 1 == best_index { 7.5 } else { 5.0 })
                .clamp(1.0, 10.0);
            scores.push(val);
        }
    } else {
        for i in 0..panel_count {
            scores.push(if i + 1 == best_index { 7.5 } else { 5.0 });
        }
    }
    let text_heavy: Vec<usize> = parsed
        .get("text_heavy_indices")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_u64())
                .map(|n| n as usize)
                .collect()
        })
        .unwrap_or_default();
    let is_any_rel = parsed
        .get("is_any_relevant")
        .and_then(|v| v.as_bool())
        .unwrap_or(scores.iter().copied().fold(0.0_f64, f64::max) >= 4.5);

    Some((best_index, scores, text_heavy, is_any_rel))
}

async fn rerank_candidates_with_vision(
    client: &reqwest::Client,
    ffmpeg_bin: &Path,
    visual_cache_dir: &Path,
    vision_model: &str,
    candidates: Vec<VisualCandidate>,
    keyword: &str,
    context_sentence: &str,
    topic: &str,
    category: &str,
    ai_config: Option<&OpenAiProviderConfig>,
    cancel: Option<&CancelToken>,
    telemetry_app: Option<&AppHandle>,
) -> (Vec<VisualCandidate>, f64, bool, bool) {
    if candidates.is_empty() {
        return (candidates, 0.0, false, false);
    }

    let panel_count = candidates.len().min(4);
    if panel_count >= 2 {
        if let Some(grid_path) =
            compose_vision_comparison_grid(ffmpeg_bin, visual_cache_dir, &candidates).await
        {
            let panel_labels: Vec<String> = candidates
                .iter()
                .take(panel_count)
                .enumerate()
                .map(|(i, c)| {
                    let t: String = c.title.chars().take(65).collect();
                    format!("{}. {} ({})", i + 1, t, c.source_name)
                })
                .collect();
            let grid_res = rerank_grid_with_vision(
                client,
                vision_model,
                &grid_path,
                panel_count,
                &panel_labels,
                keyword,
                context_sentence,
                topic,
                category,
                ai_config,
                cancel,
                telemetry_app,
            )
            .await;
            let _ = fs::remove_file(&grid_path);

            if let Some((best_idx_1, scores, text_heavy, any_rel)) = grid_res {
                let mut ranked: Vec<(VisualCandidate, f64, f64)> =
                    Vec::with_capacity(candidates.len());
                for (i, cand) in candidates.into_iter().enumerate() {
                    if i < panel_count {
                        let base_s = scores.get(i).copied().unwrap_or(5.0);
                        let is_best = i + 1 == best_idx_1;
                        let is_heavy = text_heavy.contains(&(i + 1));
                        let combined = (base_s * 100.0)
                            + if is_best { 120.0 } else { 0.0 }
                            - if is_heavy { 220.0 } else { 0.0 }
                            - (i as f64 * 2.0);
                        ranked.push((cand, combined, base_s));
                    } else {
                        ranked.push((cand, 300.0 - (i as f64 * 2.0), 4.5));
                    }
                }
                ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
                let best_sc = ranked.first().map(|r| r.2).unwrap_or(6.0);
                let sorted = ranked.into_iter().map(|r| r.0).collect();
                return (sorted, best_sc, any_rel, true);
            }
        }
    }

    let mut scored: Vec<(VisualCandidate, f64, f64, bool)> = Vec::with_capacity(candidates.len());
    let mut best_match_score = 0.0f64;
    let mut best_is_relevant = false;
    let mut any_vision_eval = false;

    for (idx, cand) in candidates.into_iter().enumerate() {
        if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
            scored.push((cand, 0.0, 5.5, true));
            continue;
        }
        let path = Path::new(&cand.local_path);
        if idx < 2 {
            if let Some((m_score, is_rel, heavy_text)) = score_candidate_with_vision(
                client,
                vision_model,
                path,
                keyword,
                context_sentence,
                topic,
                category,
                ai_config,
                cancel,
                telemetry_app,
            )
            .await
            {
                any_vision_eval = true;
                if m_score > best_match_score {
                    best_match_score = m_score;
                }
                if is_rel {
                    best_is_relevant = true;
                }
                let combined = (m_score * 100.0)
                    + if is_rel { 60.0 } else { -220.0 }
                    - if heavy_text { 160.0 } else { 0.0 }
                    - (idx as f64 * 4.0);
                scored.push((cand, combined, m_score, is_rel));
                continue;
            }
        }
        scored.push((cand, 520.0 - (idx as f64 * 10.0), 5.5, true));
    }

    scored.sort_by(|a, b| b.1.total_cmp(&a.1));
    let top_score = scored.first().map(|s| s.2).unwrap_or(0.0);
    let top_rel = scored.first().map(|s| s.3).unwrap_or(false);
    let sorted = scored.into_iter().map(|s| s.0).collect();

    if any_vision_eval {
        (sorted, top_score.max(best_match_score * 0.8), best_is_relevant || top_rel, true)
    } else {
        (sorted, 6.0, true, false)
    }
}

async fn verify_candidates_with_text_ai(
    client: &reqwest::Client,
    model_name: &str,
    candidates: Vec<VisualCandidate>,
    keyword: &str,
    context_sentence: &str,
    topic: &str,
    category: &str,
    ai_config: Option<&OpenAiProviderConfig>,
    cancel: Option<&CancelToken>,
    telemetry_app: Option<&AppHandle>,
) -> (Vec<VisualCandidate>, f64, bool, bool) {
    if candidates.is_empty() {
        return (candidates, 0.0, false, false);
    }
    let eval_n = candidates.len().min(5);
    let cand_lines: Vec<String> = candidates
        .iter()
        .take(eval_n)
        .enumerate()
        .map(|(i, c)| {
            format!(
                "{}. source=\"{}\" title=\"{}\" url=\"{}\"",
                i + 1,
                c.source_name,
                c.title.chars().take(90).collect::<String>(),
                c.image_url.chars().take(100).collect::<String>()
            )
        })
        .collect();
    let topic_hint = if topic.trim().is_empty() {
        String::new()
    } else {
        format!(" Topik video: \"{}\".", topic.trim())
    };
    let system_prompt = "You evaluate whether web/wiki image candidate titles & URLs truly match a spoken Whisper segment. Reject unrelated clickbait, wrong topics, or off-context photos. Reply JSON only: {\"best_index\":1,\"scores\":[8,4,2],\"is_any_relevant\":true}";
    let prompt = format!(
        "Whisper kata kunci: \"{keyword}\"\nKalimat konteks Whisper: \"{context_sentence}\"{topic_hint}\nKategori diharapkan: \"{category}\"\n\nKandidat gambar:\n{}\n\nNilai kecocokan tiap kandidat 1..10. Jika SEMUA kandidat melenceng dari konteks Whisper, isi is_any_relevant:false dan beri skor <= 3.",
        cand_lines.join("\n")
    );

    let raw_opt = if is_director_openai(ai_config) {
        let cfg = ai_config.unwrap();
        let schema = json!({
            "type": "object",
            "additionalProperties": false,
            "required": ["best_index", "scores", "is_any_relevant"],
            "properties": {
                "best_index": { "type": "integer" },
                "scores": { "type": "array", "items": { "type": "number" } },
                "is_any_relevant": { "type": "boolean" }
            }
        });
        let live_ctx = telemetry_app.map(|a| (a, "visual", "Verifikasi Kandidat"));
        call_openai_chat_completion_with_schema(
            client,
            cfg,
            model_name,
            system_prompt,
            &prompt,
            None,
            0.1,
            260,
            true,
            Some(("visual_text_rerank", schema)),
            cancel,
            live_ctx,
        )
        .await
        .ok()
    } else {
        let is_thinking = is_thinking_model_name(model_name);
        let mut body = json!({
            "model": model_name,
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": prompt }
            ],
            "format": "json",
            "stream": true,
            "keep_alive": keep_alive_for_role(ai_config),
            "options": {
                "temperature": 0.1,
                "num_ctx": UNIFIED_OLLAMA_NUM_CTX,
                "num_predict": if is_thinking { 200 } else { 120 }
            }
        });
        if is_thinking {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("think".to_string(), json!(false));
            }
        }
        prepare_gpu_vram_for_model(model_name).await;
        let live_ctx = telemetry_app.map(|a| (a, "visual", "Verifikasi Kandidat"));
        match run_ollama_chat_streaming_with_metrics(
            client,
            &body,
            model_name,
            16,
            cancel,
            live_ctx,
        )
        .await
        {
            Ok((c, t, metrics)) => {
                if let Some(app_h) = telemetry_app {
                    emit_ai_speed_telemetry(
                        app_h,
                        "visual",
                        "Verifikasi Kandidat",
                        model_name,
                        "Ollama Lokal",
                        metrics.tokens_per_sec,
                        metrics.latency_ms,
                        metrics.eval_tokens,
                        None,
                    );
                }
                if !c.trim().is_empty() {
                    Some(c)
                } else if !t.trim().is_empty() {
                    Some(t)
                } else {
                    None
                }
            }
            Err(_) => {
                if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
                    return (candidates, 6.0, true, false);
                }
                None
            }
        }
    };

    let Some(raw) = raw_opt else {
        return (candidates, 6.0, true, false);
    };
    let Some(parsed) = extract_json_object_or_array(&raw) else {
        return (candidates, 6.0, true, false);
    };

    let n = eval_n;
    let best_idx_1 = parsed
        .get("best_index")
        .and_then(|v| v.as_u64())
        .unwrap_or(1)
        .clamp(1, n as u64) as usize;
    let mut scores = Vec::with_capacity(n);
    if let Some(arr) = parsed.get("scores").and_then(|v| v.as_array()) {
        for i in 0..n {
            let s = arr
                .get(i)
                .and_then(|x| x.as_f64())
                .unwrap_or(if i + 1 == best_idx_1 { 7.0 } else { 4.5 })
                .clamp(1.0, 10.0);
            scores.push(s);
        }
    } else {
        for i in 0..n {
            scores.push(if i + 1 == best_idx_1 { 7.0 } else { 4.5 });
        }
    }
    let any_rel = parsed
        .get("is_any_relevant")
        .and_then(|v| v.as_bool())
        .unwrap_or(scores.iter().copied().fold(0.0_f64, f64::max) >= 5.0);

    let mut ranked: Vec<(VisualCandidate, f64, f64)> = candidates
        .into_iter()
        .enumerate()
        .map(|(i, c)| {
            if i < eval_n {
                let s = scores.get(i).copied().unwrap_or(4.5);
                let bonus = if i + 1 == best_idx_1 { 60.0 } else { 0.0 };
                (c, s * 100.0 + bonus - (i as f64 * 2.0), s)
            } else {
                (c, 300.0 - (i as f64 * 2.0), 4.5)
            }
        })
        .collect();
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
    let best_sc = ranked.first().map(|r| r.2).unwrap_or(0.0);
    let sorted = ranked.into_iter().map(|r| r.0).collect();
    (sorted, best_sc, any_rel && best_sc >= 3.8, true)
}

async fn generate_ai_fallback_image(
    ai_client: &reqwest::Client,
    img_client: &reqwest::Client,
    ffmpeg_bin: &Path,
    visual_cache_dir: &Path,
    cfg: &OpenAiProviderConfig,
    search_query: &str,
    context_sentence: &str,
    style_preset: &str,
) -> Option<VisualCandidate> {
    let base = normalize_openai_base_url(&cfg.base_url);
    let endpoint = format!("{base}/images/generations");
    let style_desc = match style_preset.trim().to_lowercase().as_str() {
        "history" => "historical archival illustration painting style",
        "food" => "appetizing studio food photography",
        "cinematic" => "cinematic atmospheric photography",
        _ => "clean realistic editorial photography",
    };
    let prompt = format!(
        "{style_desc} depicting {search_query}. Context: {context_sentence}. Clean frame, no text, no watermark, no border."
    );
    let body = json!({
        "prompt": prompt,
        "n": 1,
        "size": "1024x1024",
        "response_format": "b64_json"
    });
    let mut req = ai_client.post(&endpoint).json(&body).timeout(Duration::from_secs(45));
    if !cfg.api_key.trim().is_empty() {
        req = req.bearer_auth(cfg.api_key.trim());
    }
    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val = resp.json::<Value>().await.ok()?;
    let item = val.get("data").and_then(|d| d.as_array()).and_then(|a| a.first())?;

    let id = Uuid::new_v4().to_string();
    let raw_path = visual_cache_dir.join(format!("gen_raw_{id}.png"));
    if let Some(b64) = item.get("b64_json").and_then(|v| v.as_str()) {
        let bytes = BASE64_STANDARD.decode(b64.trim()).ok()?;
        fs::write(&raw_path, &bytes).ok()?;
    } else if let Some(url) = item.get("url").and_then(|v| v.as_str()) {
        let r = img_client.get(url).send().await.ok()?;
        if !r.status().is_success() {
            return None;
        }
        let bytes = r.bytes().await.ok()?;
        fs::write(&raw_path, &bytes).ok()?;
    } else {
        return None;
    }

    let out_path = visual_cache_dir.join(format!("vis_{id}.jpg"));
    let vf = "scale='min(900,iw)':'min(900,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2";
    let status = create_tokio_command(ffmpeg_bin)
        .args(["-y", "-v", "error", "-i"])
        .arg(&raw_path)
        .args(["-frames:v", "1", "-vf", vf, "-q:v", "3"])
        .arg(&out_path)
        .status()
        .await
        .ok();
    let _ = fs::remove_file(&raw_path);
    if !status.map(|s| s.success()).unwrap_or(false) || !out_path.exists() {
        let _ = fs::remove_file(&out_path);
        return None;
    }

    Some(VisualCandidate {
        id,
        title: format!("AI Generated: {search_query}"),
        image_url: format!("ai-gen://{search_query}"),
        local_path: out_path.to_string_lossy().to_string(),
        source_name: "AI Image Gen".to_string(),
        width: 900,
        height: 900,
    })
}

#[tauri::command]
pub async fn search_visual_candidates(
    app: AppHandle,
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
    pexels_api_key: Option<String>,
    unsplash_access_key: Option<String>,
) -> Result<Vec<VisualCandidate>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Err("Kata kunci pencarian gambar tidak boleh kosong.".to_string());
    }
    let storage_root = get_storage_root(&app, &state)?;
    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let visual_cache_dir = storage_root.join("cache").join("visuals");
    fs::create_dir_all(&visual_cache_dir)
        .map_err(|e| format!("Gagal membuat folder visual cache: {e}"))?;
    let client = build_http_client()?;
    let max_items = limit.unwrap_or(9).clamp(1, 9);
    let cat = infer_category_from_query(trimmed);
    let pexels_ref = pexels_api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let unsplash_ref = unsplash_access_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut candidates = search_candidates_for_query(
        &client,
        &ffmpeg_bin,
        &visual_cache_dir,
        trimmed,
        cat,
        max_items,
        None,
        pexels_ref,
        unsplash_ref,
    )
    .await;

    if candidates.len() < max_items {
        let stripped_q = strip_indonesian_query_wrappers(&strip_query_fluff(trimmed, cat));
        if !stripped_q.is_empty() && !stripped_q.eq_ignore_ascii_case(trimmed) {
            let seen_urls: HashSet<String> =
                candidates.iter().map(|c| c.image_url.clone()).collect();
            let extra = search_candidates_for_query(
                &client,
                &ffmpeg_bin,
                &visual_cache_dir,
                &stripped_q,
                cat,
                max_items.saturating_sub(candidates.len()),
                Some(&seen_urls),
                pexels_ref,
                unsplash_ref,
            )
            .await;
            candidates.extend(extra);
            candidates.truncate(max_items);
        }
    }

    if candidates.len() < max_items {
        let core_tok = trimmed
            .split_whitespace()
            .map(clean_token)
            .find(|t| t.len() >= 3 && !is_query_fluff_word(t) && !is_indonesian_query_wrapper(t))
            .unwrap_or_default();
        if !core_tok.is_empty() && !core_tok.eq_ignore_ascii_case(trimmed) {
            let seen_urls: HashSet<String> =
                candidates.iter().map(|c| c.image_url.clone()).collect();
            let extra = search_candidates_for_query(
                &client,
                &ffmpeg_bin,
                &visual_cache_dir,
                &core_tok,
                "object",
                max_items.saturating_sub(candidates.len()),
                Some(&seen_urls),
                pexels_ref,
                unsplash_ref,
            )
            .await;
            candidates.extend(extra);
            candidates.truncate(max_items);
        }
    }

    Ok(candidates)
}

fn append_visual_cue_with_sfx(
    idx: usize,
    plan: &MatchedVisualPlan,
    start: f64,
    end: f64,
    max_tl_end: f64,
    cands: Vec<VisualCandidate>,
    sfx_pack: &[SfxPackItem],
    used_urls: &mut HashSet<String>,
    sfx_clips: &mut Vec<GeneratedSfxClip>,
    visual_cues: &mut Vec<VisualOverlayCue>,
) {
    if cands.is_empty() {
        return;
    }
    used_urls.insert(cands[0].image_url.clone());
    let active_path = cands[0].local_path.clone();
    let visual_id = Uuid::new_v4().to_string();
    let mut linked_sfx_id = None;

    if let Some(sfx_item) = sfx_pack
        .iter()
        .find(|s| s.sfx_type == plan.sfx_type)
        .or_else(|| sfx_pack.first())
    {
        let sfx_id = Uuid::new_v4().to_string();
        let sfx_end = (start + sfx_item.duration).min(max_tl_end);
        sfx_clips.push(GeneratedSfxClip {
            id: sfx_id.clone(),
            track: "sfx".to_string(),
            name: format!("{} • {}", sfx_item.label, plan.keyword),
            path: sfx_item.path.clone(),
            source_start: 0.0,
            duration: (sfx_end - start).max(0.12),
            max_duration: sfx_item.duration,
            timeline_start: (start * 1000.0).round() / 1000.0,
            timeline_end: (sfx_end * 1000.0).round() / 1000.0,
            volume: 0.90,
            muted: false,
            waveform_peaks: sfx_item.waveform_peaks.clone(),
        });
        linked_sfx_id = Some(sfx_id);
    }

    let top_w = cands[0].width.max(1) as f64;
    let top_h = cands[0].height.max(1) as f64;
    let top_aspect = top_w / top_h;
    let (adaptive_width, adaptive_y) = if top_aspect < 0.85 {
        (58.0, 36.0)
    } else if top_aspect <= 1.25 {
        (68.0, 36.0)
    } else {
        (84.0, 34.0)
    };
    let adaptive_anim = match plan.sfx_type.as_str() {
        "swing" | "whoosh" => "slide",
        "ding" => "fade",
        _ => {
            if idx % 2 == 0 {
                "pop"
            } else {
                "slide"
            }
        }
    };

    visual_cues.push(VisualOverlayCue {
        id: visual_id,
        keyword: plan.keyword.clone(),
        query: plan.search_query.clone(),
        timeline_start: (start * 1000.0).round() / 1000.0,
        timeline_end: (end * 1000.0).round() / 1000.0,
        x_pct: 50.0,
        y_pct: adaptive_y,
        width_pct: adaptive_width,
        anim_mode: adaptive_anim.to_string(),
        sfx_type: plan.sfx_type.clone(),
        sfx_clip_id: linked_sfx_id,
        active_path,
        candidates: cands,
    });
}

#[tauri::command]
pub async fn generate_visual_sfx_overlays(
    app: AppHandle,
    state: State<'_, AppState>,
    request: GenerateVisualSfxRequest,
) -> Result<GenerateVisualSfxResponse, String> {
    if request.cues.is_empty() {
        return Err("Belum ada subtitle/caption di timeline. Jalankan Auto Caption terlebih dahulu.".to_string());
    }

    let cancel_tok = create_cancel_token(&state, &state.cancel_visual_sfx);
    let storage_root = get_storage_root(&app, &state)?;
    let (ffmpeg_bin, _) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let visual_cache_dir = storage_root.join("cache").join("visuals");
    fs::create_dir_all(&visual_cache_dir)
        .map_err(|e| format!("Gagal membuat folder visual cache: {e}"))?;

    emit_visual_progress(
        &app,
        8,
        "Menyiapkan paket SFX lokal (Pop, Ding, Whoosh, Swing)...",
        false,
        None,
    );
    let sfx_pack = ensure_sfx_pack_internal(&ffmpeg_bin, &storage_root).await?;
    if cancel_tok.is_cancelled() {
        return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
    }
    let client = build_http_client()?;

    emit_visual_progress(
        &app,
        20,
        "Menganalisis kata kunci hook, bahan & lokasi dengan AI...",
        false,
        None,
    );

    let use_director_openai = is_director_openai(request.ai_config.as_ref());
    let use_vision_openai = is_vision_openai(request.ai_config.as_ref());
    let ollama_ai_client = if !use_director_openai || !use_vision_openai {
        Some(build_ollama_http_client()?)
    } else {
        None
    };
    let openai_ai_client = if use_director_openai || use_vision_openai {
        let base = normalize_openai_base_url(&request.ai_config.as_ref().unwrap().base_url);
        Some(build_openai_http_client(&base, 120)?)
    } else {
        None
    };
    let text_ai_client = if use_director_openai {
        openai_ai_client.clone().unwrap()
    } else {
        ollama_ai_client.clone().unwrap()
    };
    let vision_ai_client = if use_vision_openai {
        openai_ai_client.clone().unwrap()
    } else {
        ollama_ai_client.clone().unwrap()
    };

    if !use_director_openai || !use_vision_openai {
        shutdown_whisper_daemon(&state);
    }
    if (!use_director_openai || !use_vision_openai) && !is_ollama_api_online().await {
        if let Some(ollama_bin) = resolve_ollama_binary(&storage_root) {
            let models_dir = storage_root.join("ollama-models");
            let _ = ensure_ollama_daemon_running(Some(&app), &ollama_bin, &models_dir, &state).await;
        }
    }

    let chosen_model = if use_director_openai {
        request
            .director_model
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    } else {
        pick_available_text_model(request.director_model.as_deref()).await
    };
    let chosen_vision_model = if use_vision_openai {
        request
            .vision_model
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    } else {
        pick_available_vision_model(request.vision_model.as_deref()).await
    };
    if cancel_tok.is_cancelled() {
        return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
    }
    let max_tl_end = request
        .max_duration
        .unwrap_or_else(|| {
            request
                .cues
                .last()
                .map(|c| c.timeline_end)
                .unwrap_or(60.0)
        })
        .max(1.0);
    let min_start_sec = if max_tl_end >= 12.0 { 10.0 } else { 0.0 };

    let style_preset = request
        .visual_style_preset
        .as_deref()
        .unwrap_or("auto")
        .trim()
        .to_string();
    let pexels_key = request.pexels_api_key.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let unsplash_key = request.unsplash_access_key.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let allow_ai_img_fallback = request.ai_image_gen_fallback.unwrap_or(false) && (use_director_openai || use_vision_openai);

    let mut model_used_label;
    let mut topic_summary = request.director_rules.as_deref().unwrap_or("").trim().to_string();
    let mut ai_judged = false;
    let suggested_list: Vec<String> = request
        .suggested_words
        .clone()
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let mut plans = if let Some(ref model_name) = chosen_model {
        model_used_label = "Smart Keyword Analyzer".to_string();
        if !use_director_openai {
            prepare_gpu_vram_for_model(model_name).await;
        }
        let provider_label = if use_director_openai { "API OpenAI" } else { "AI lokal" };
        emit_visual_progress(
            &app,
            21,
            &format!("{provider_label} ({model_name}) menilai segmen Whisper untuk gambar konteks..."),
            false,
            None,
        );
        let ai_res = extract_keywords_with_ollama(
            &text_ai_client,
            &request.cues,
            model_name,
            request.director_rules.as_deref().unwrap_or(""),
            &suggested_list,
            request.video_clips.as_deref().unwrap_or(&[]),
            &style_preset,
            min_start_sec,
            max_tl_end,
            request.ai_config.as_ref(),
            Some(&cancel_tok),
            Some(&app),
        )
        .await;
        if cancel_tok.is_cancelled() {
            return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
        }
        if !use_director_openai && !use_vision_openai {
            if let Some(ref vis_m) = chosen_vision_model {
                if vis_m != model_name {
                    unload_model(&text_ai_client, model_name).await;
                }
            }
        }
        if let Some(ai_res) = ai_res {
            ai_judged = true;
            model_used_label = model_name.clone();
            if !ai_res.topic.is_empty() {
                topic_summary = ai_res.topic;
            }
            ai_res.items
        } else {
            emit_visual_progress(
                &app,
                22,
                &format!("AI ({model_name}) tidak mengembalikan JSON valid, memakai fallback kata kunci..."),
                false,
                None,
            );
            fallback_extract_keywords(&request.cues, min_start_sec)
        }
    } else {
        model_used_label = "Smart Keyword Analyzer".to_string();
        emit_visual_progress(
            &app,
            22,
            "Model AI lokal belum aktif, memakai analisis kata kunci dasar...",
            false,
            None,
        );
        fallback_extract_keywords(&request.cues, min_start_sec)
    };

    if cancel_tok.is_cancelled() {
        return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
    }

    if !ai_judged && plans.is_empty() {
        plans = fallback_extract_keywords(&request.cues, min_start_sec);
    }
    merge_suggested_keyword_plans(&request.cues, &suggested_list, &mut plans, min_start_sec);
    let non_suggested_count = plans.iter().filter(|p| !p.is_user_suggested).count();
    if plans.is_empty() || non_suggested_count == 0 {
        let extra_fb = fallback_extract_keywords(&request.cues, min_start_sec);
        let mut added_fb = 0usize;
        for fb in extra_fb {
            if added_fb >= 3 && !plans.is_empty() {
                break;
            }
            let fb_fold = fold_latin_accents(&fb.keyword).to_lowercase();
            let fb_toks = concept_tokens(&fb.keyword);
            let dup = plans.iter().any(|p| {
                let p_fold = fold_latin_accents(&p.keyword).to_lowercase();
                if p_fold == fb_fold {
                    return true;
                }
                let pt = concept_tokens(&p.keyword);
                !fb_toks.is_empty()
                    && !pt.is_empty()
                    && (fb_toks == pt || fb_toks.is_subset(&pt) || pt.is_subset(&fb_toks))
            });
            if !dup {
                plans.push(fb);
                added_fb += 1;
            }
        }
    }

    let mut raw_matched: Vec<MatchedVisualPlan> = Vec::new();
    for plan in &plans {
        let kw_norm = plan.keyword.trim().to_lowercase();
        if kw_norm.is_empty() {
            continue;
        }
        let Some((mut start, mut spoken_end)) = resolve_precise_word_timing(&request.cues, plan, min_start_sec) else {
            continue;
        };
        if start >= max_tl_end - 0.45 {
            if plan.is_user_suggested && max_tl_end - min_start_sec >= 1.2 {
                start = (max_tl_end - 1.25).max(min_start_sec);
                spoken_end = max_tl_end;
            } else {
                continue;
            }
        }
        if start < min_start_sec {
            continue;
        }
        raw_matched.push(MatchedVisualPlan {
            keyword: plan.keyword.clone(),
            context_sentence: plan.context_sentence.clone(),
            search_query: plan.search_query.clone(),
            fallback_query: plan.fallback_query.clone(),
            category: plan.category.clone(),
            sfx_type: plan.sfx_type.clone(),
            timeline_start: start,
            spoken_end: spoken_end.min(max_tl_end),
            importance: plan.importance,
            is_user_suggested: plan.is_user_suggested,
        });
    }

    raw_matched.sort_by(|a, b| a.timeline_start.total_cmp(&b.timeline_start));

    let mut matched: Vec<MatchedVisualPlan> = Vec::new();
    let mut seen_keywords = HashSet::new();
    let mut seen_queries = HashSet::new();
    let mut seen_concepts: Vec<(HashSet<String>, String)> = Vec::new();

    for mut item in raw_matched {
        let kw_norm = item.keyword.trim().to_lowercase();
        let q_norm = item.search_query.trim().to_lowercase();
        if !seen_keywords.insert(kw_norm.clone()) {
            continue;
        }
        if !q_norm.is_empty() && !seen_queries.insert(q_norm) && !item.is_user_suggested {
            continue;
        }

        let toks = concept_tokens(&item.keyword);
        let is_duplicate_concept = if !item.is_user_suggested && !toks.is_empty() {
            seen_concepts.iter().any(|(prev_toks, prev_cat)| {
                if toks == *prev_toks {
                    return true;
                }
                let inter = toks.intersection(prev_toks).count();
                let min_len = toks.len().min(prev_toks.len());
                min_len > 0 && inter == min_len && (prev_cat == &item.category || min_len >= 2)
            })
        } else {
            false
        };
        if is_duplicate_concept {
            continue;
        }

        if let Some(prev) = matched.last() {
            let min_spacing = 0.75;
            if (item.timeline_start - prev.timeline_start).abs() < min_spacing {
                if item.is_user_suggested && prev.is_user_suggested {
                    let nudged = (prev.timeline_start + 1.25).min((max_tl_end - 0.5).max(min_start_sec));
                    if nudged - prev.timeline_start >= 0.55 {
                        item.timeline_start = nudged;
                        item.spoken_end = item.spoken_end.max(nudged + 0.45).min(max_tl_end);
                    }
                } else {
                    let can_replace = if item.is_user_suggested && !prev.is_user_suggested {
                        true
                    } else if !item.is_user_suggested && prev.is_user_suggested {
                        false
                    } else {
                        item.importance > prev.importance + 1.2 && prev.timeline_start > min_start_sec + 2.0
                    };
                    if can_replace {
                        matched.pop();
                        seen_concepts.pop();
                    } else {
                        continue;
                    }
                }
            }
        }

        seen_concepts.push((toks, item.category.clone()));
        matched.push(item);
    }

    let active_span = (max_tl_end - min_start_sec).max(4.0);
    let user_sug_count = matched.iter().filter(|m| m.is_user_suggested).count();
    let base_cap = ((active_span / 5.5).round() as usize).clamp(4, 9);
    let max_items = base_cap.max((user_sug_count + 3).min(12));
    if matched.len() > max_items {
        matched.sort_by(|a, b| {
            b.is_user_suggested
                .cmp(&a.is_user_suggested)
                .then_with(|| b.importance.total_cmp(&a.importance))
                .then_with(|| a.timeline_start.total_cmp(&b.timeline_start))
        });
        matched.truncate(max_items);
        matched.sort_by(|a, b| a.timeline_start.total_cmp(&b.timeline_start));
    }

    let mut resolved_windows: Vec<(MatchedVisualPlan, f64, f64)> = Vec::with_capacity(matched.len());
    for i in 0..matched.len() {
        let s = matched[i].timeline_start;
        let spoken_e = matched[i].spoken_end.max(s + 0.35);
        let has_next = i + 1 < matched.len();
        let next_s = matched
            .get(i + 1)
            .map(|n| n.timeline_start)
            .unwrap_or(max_tl_end);
        let gap_to_next = next_s - spoken_e;

        let e = if has_next && gap_to_next < 1.35 {
            (spoken_e + 0.12).max(s + 0.45).min(next_s - 0.05).min(max_tl_end)
        } else {
            let cap = if has_next { next_s - 0.10 } else { max_tl_end };
            (spoken_e + 1.50).max(s + 1.75).min(cap).min(max_tl_end)
        };

        if e - s >= 0.35 {
            resolved_windows.push((matched[i].clone(), s, e));
        }
    }

    let total_plans = resolved_windows.len().max(1);
    let cand_limit = 5;

    emit_visual_progress(
        &app,
        24,
        &format!("Mencari kandidat gambar secara paralel untuk {} momen...", total_plans),
        false,
        None,
    );

    let search_sem = std::sync::Arc::new(tokio::sync::Semaphore::new(6));
    let search_tasks = resolved_windows.into_iter().enumerate().map(|(idx, (plan, start, end))| {
        let sem_c = search_sem.clone();
        let client_c = client.clone();
        let ff_c = ffmpeg_bin.clone();
        let cache_c = visual_cache_dir.clone();
        let cancel_c = cancel_tok.clone();
        let px_c = pexels_key.map(|s| s.to_string());
        let un_c = unsplash_key.map(|s| s.to_string());
        async move {
            if cancel_c.is_cancelled() {
                return (idx, plan, start, end, Vec::new());
            }
            let Ok(_permit) = sem_c.acquire_owned().await else {
                return (idx, plan, start, end, Vec::new());
            };
            if cancel_c.is_cancelled() {
                return (idx, plan, start, end, Vec::new());
            }
            let cands = search_candidates_for_query(
                &client_c,
                &ff_c,
                &cache_c,
                &plan.search_query,
                &plan.category,
                cand_limit,
                None,
                px_c.as_deref(),
                un_c.as_deref(),
            )
            .await;
            (idx, plan, start, end, cands)
        }
    });

    let vram_prep_fut = async {
        if !use_vision_openai {
            if let Some(ref vm) = chosen_vision_model {
                prewarm_ollama_model(vm, keep_alive_for_role(request.ai_config.as_ref())).await;
            }
        }
    };
    let (mut prefetched_windows, _) = tokio::select! {
        _ = cancel_tok.cancelled() => {
            if !use_vision_openai {
                if let Some(ref vm) = chosen_vision_model {
                    unload_model(&vision_ai_client, vm).await;
                }
            }
            return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
        }
        res = async { tokio::join!(join_all(search_tasks), vram_prep_fut) } => res,
    };
    prefetched_windows.sort_by_key(|(idx, _, _, _, _)| *idx);

    let mut visual_cues = Vec::new();
    let mut sfx_clips = Vec::new();
    let mut used_urls = HashSet::new();
    let mut vision_verified_any = false;
    let mut vision_failures = 0usize;
    let text_ai_alive = use_director_openai || ai_judged;
    let mut text_failures = 0usize;
    let mut reserve_candidate: Option<(f64, usize, MatchedVisualPlan, f64, f64, Vec<VisualCandidate>)> = None;

    for (idx, plan, start, end, initial_cands) in prefetched_windows.into_iter() {
        if cancel_tok.is_cancelled() {
            if !use_vision_openai {
                if let Some(ref vm) = chosen_vision_model {
                    unload_model(&vision_ai_client, vm).await;
                }
            }
            return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
        }
        let pct = 30 + ((idx as u32 * 64) / total_plans as u32);
        emit_visual_progress(
            &app,
            pct,
            &format!("Menyaring kandidat \"{}\" ({}/{})...", plan.keyword, idx + 1, total_plans),
            false,
            None,
        );

        let mut cands: Vec<VisualCandidate> = initial_cands
            .into_iter()
            .filter(|c| !used_urls.contains(&c.image_url))
            .collect();
        let mut tried_fallback = false;
        if cands.len() < 2 {
            if let Some(ref fq) = plan.fallback_query {
                tried_fallback = true;
                let mut ex = used_urls.clone();
                for cur in &cands {
                    ex.insert(cur.image_url.clone());
                }
                let extra = tokio::select! {
                    _ = cancel_tok.cancelled() => {
                        return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
                    }
                    c = search_candidates_for_query(
                        &client,
                        &ffmpeg_bin,
                        &visual_cache_dir,
                        fq,
                        &plan.category,
                        cand_limit.saturating_sub(cands.len()),
                        Some(&ex),
                        pexels_key,
                        unsplash_key,
                    ) => c,
                };
                cands.extend(extra);
                cands.truncate(cand_limit);
            }
        }
        if cands.len() < 2 && plan.search_query != plan.keyword {
            let mut ex = used_urls.clone();
            for cur in &cands {
                ex.insert(cur.image_url.clone());
            }
            let extra = tokio::select! {
                _ = cancel_tok.cancelled() => {
                    return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
                }
                c = search_candidates_for_query(
                    &client,
                    &ffmpeg_bin,
                    &visual_cache_dir,
                    &plan.keyword,
                    &plan.category,
                    cand_limit.saturating_sub(cands.len()),
                    Some(&ex),
                    pexels_key,
                    unsplash_key,
                ) => c,
            };
            cands.extend(extra);
            cands.truncate(cand_limit);
        }
        if cands.is_empty() {
            let core_tok = plan
                .search_query
                .split_whitespace()
                .chain(plan.keyword.split_whitespace())
                .map(clean_token)
                .filter(|t| t.chars().count() >= 4 && !is_query_fluff_word(t) && !is_indonesian_query_wrapper(t))
                .max_by_key(|t| t.len())
                .unwrap_or_default();
            if !core_tok.is_empty()
                && !core_tok.eq_ignore_ascii_case(&plan.search_query)
                && !core_tok.eq_ignore_ascii_case(&plan.keyword)
            {
                let extra = tokio::select! {
                    _ = cancel_tok.cancelled() => {
                        return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
                    }
                    c = search_candidates_for_query(
                        &client,
                        &ffmpeg_bin,
                        &visual_cache_dir,
                        &core_tok,
                        &plan.category,
                        cand_limit,
                        Some(&used_urls),
                        pexels_key,
                        unsplash_key,
                    ) => c,
                };
                cands.extend(extra);
                cands.truncate(cand_limit);
            }
        }
        if cands.is_empty() {
            if allow_ai_img_fallback {
                if let Some(ref cfg) = request.ai_config {
                    if let Some(ref oai_c) = openai_ai_client {
                        if let Some(gen_cand) = generate_ai_fallback_image(
                            oai_c,
                            &client,
                            &ffmpeg_bin,
                            &visual_cache_dir,
                            cfg,
                            &plan.search_query,
                            &plan.context_sentence,
                            &style_preset,
                        )
                        .await
                        {
                            cands.push(gen_cand);
                        }
                    }
                }
            }
            if cands.is_empty() {
                continue;
            }
        }

        if let Some(vm) = chosen_vision_model
            .as_deref()
            .filter(|_| vision_failures < 2)
        {
            emit_visual_progress(
                &app,
                (pct + 2).min(97),
                &format!("Verifikasi 2x2 grid \"{}\" dengan Vision AI ({}/{})...", plan.keyword, idx + 1, total_plans),
                false,
                None,
            );
            let (reranked, best_score, best_rel, eval_ok) = rerank_candidates_with_vision(
                &vision_ai_client,
                &ffmpeg_bin,
                &visual_cache_dir,
                vm,
                cands,
                &plan.keyword,
                &plan.context_sentence,
                &topic_summary,
                &plan.category,
                request.ai_config.as_ref(),
                Some(&cancel_tok),
                Some(&app),
            )
            .await;
            if cancel_tok.is_cancelled() {
                if !use_vision_openai {
                    unload_model(&vision_ai_client, vm).await;
                }
                return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
            }
            if eval_ok {
                vision_verified_any = true;
                vision_failures = 0;
            } else {
                vision_failures += 1;
            }
            cands = reranked;
            let mut final_best_score = best_score;
            let mut final_best_rel = best_rel;

            if eval_ok && !best_rel && best_score < 2.2 && !tried_fallback {
                let retry_q = plan
                    .fallback_query
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&plan.keyword);
                if retry_q != plan.search_query {
                    let fb_cands = tokio::select! {
                        _ = cancel_tok.cancelled() => {
                            return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
                        }
                        c = search_candidates_for_query(
                            &client,
                            &ffmpeg_bin,
                            &visual_cache_dir,
                            retry_q,
                            &plan.category,
                            cand_limit,
                            Some(&used_urls),
                            pexels_key,
                            unsplash_key,
                        ) => c,
                    };
                    if !fb_cands.is_empty() {
                        let (fb_reranked, fb_score, fb_rel, fb_eval) = rerank_candidates_with_vision(
                            &vision_ai_client,
                            &ffmpeg_bin,
                            &visual_cache_dir,
                            vm,
                            fb_cands,
                            &plan.keyword,
                            &plan.context_sentence,
                            &topic_summary,
                            &plan.category,
                            request.ai_config.as_ref(),
                            Some(&cancel_tok),
                            Some(&app),
                        )
                        .await;
                        if cancel_tok.is_cancelled() {
                            if !use_vision_openai {
                                unload_model(&vision_ai_client, vm).await;
                            }
                            return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
                        }
                        if fb_eval && (fb_score > best_score || (fb_rel && !best_rel)) {
                            cands = fb_reranked;
                            final_best_score = fb_score;
                            final_best_rel = fb_rel;
                        }
                    }
                }
            }

            if allow_ai_img_fallback && eval_ok && (!final_best_rel || final_best_score < 5.0) {
                if let Some(ref cfg) = request.ai_config {
                    if let Some(ref oai_c) = openai_ai_client {
                        if let Some(gen_cand) = generate_ai_fallback_image(
                            oai_c,
                            &client,
                            &ffmpeg_bin,
                            &visual_cache_dir,
                            cfg,
                            &plan.search_query,
                            &plan.context_sentence,
                            &style_preset,
                        )
                        .await
                        {
                            cands.insert(0, gen_cand);
                            final_best_score = 8.0;
                            final_best_rel = true;
                        }
                    }
                }
            }

            if eval_ok && !plan.is_user_suggested && !final_best_rel && final_best_score < 2.5 {
                if !cands.is_empty()
                    && reserve_candidate
                        .as_ref()
                        .map(|r| final_best_score > r.0)
                        .unwrap_or(true)
                {
                    reserve_candidate = Some((final_best_score, idx, plan, start, end, cands));
                }
                continue;
            }
        } else if let Some(text_m) = chosen_model
            .as_deref()
            .filter(|_| text_ai_alive && text_failures < 2)
        {
            let (reranked, best_score, best_rel, eval_ok) = verify_candidates_with_text_ai(
                &text_ai_client,
                text_m,
                cands,
                &plan.keyword,
                &plan.context_sentence,
                &topic_summary,
                &plan.category,
                request.ai_config.as_ref(),
                Some(&cancel_tok),
                Some(&app),
            )
            .await;
            if cancel_tok.is_cancelled() {
                return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
            }
            if eval_ok {
                text_failures = 0;
            } else {
                text_failures += 1;
            }
            cands = reranked;
            let mut final_best_score = best_score;
            let mut final_best_rel = best_rel;

            if eval_ok && !best_rel && best_score < 3.5 && !tried_fallback {
                let retry_q = plan
                    .fallback_query
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&plan.keyword);
                if retry_q != plan.search_query {
                    let fb_cands = tokio::select! {
                        _ = cancel_tok.cancelled() => {
                            return Err("Proses Auto Gambar & SFX dibatalkan.".to_string());
                        }
                        c = search_candidates_for_query(
                            &client,
                            &ffmpeg_bin,
                            &visual_cache_dir,
                            retry_q,
                            &plan.category,
                            cand_limit,
                            Some(&used_urls),
                            pexels_key,
                            unsplash_key,
                        ) => c,
                    };
                    if !fb_cands.is_empty() {
                        let (fb_reranked, fb_score, fb_rel, fb_eval) = verify_candidates_with_text_ai(
                            &text_ai_client,
                            text_m,
                            fb_cands,
                            &plan.keyword,
                            &plan.context_sentence,
                            &topic_summary,
                            &plan.category,
                            request.ai_config.as_ref(),
                            Some(&cancel_tok),
                            Some(&app),
                        )
                        .await;
                        if fb_eval && (fb_score > best_score || (fb_rel && !best_rel)) {
                            cands = fb_reranked;
                            final_best_score = fb_score;
                            final_best_rel = fb_rel;
                        }
                    }
                }
            }

            if eval_ok && !plan.is_user_suggested && !final_best_rel && final_best_score < 2.8 {
                if !cands.is_empty()
                    && reserve_candidate
                        .as_ref()
                        .map(|r| final_best_score > r.0)
                        .unwrap_or(true)
                {
                    reserve_candidate = Some((final_best_score, idx, plan, start, end, cands));
                }
                continue;
            }
        }

        append_visual_cue_with_sfx(
            idx,
            &plan,
            start,
            end,
            max_tl_end,
            cands,
            &sfx_pack,
            &mut used_urls,
            &mut sfx_clips,
            &mut visual_cues,
        );
    }

    if visual_cues.is_empty() {
        if let Some((_, r_idx, r_plan, r_start, r_end, r_cands)) = reserve_candidate {
            append_visual_cue_with_sfx(
                r_idx,
                &r_plan,
                r_start,
                r_end,
                max_tl_end,
                r_cands,
                &sfx_pack,
                &mut used_urls,
                &mut sfx_clips,
                &mut visual_cues,
            );
        }
    }

    if let Some(whoosh_item) = sfx_pack.iter().find(|s| s.sfx_type == "whoosh") {
        let transition_t = request
            .video_clips
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .map(|c| c.timeline_start)
            .find(|&t| t >= 2.4 && t <= 6.5)
            .filter(|&t| t + whoosh_item.duration <= max_tl_end);
        if let Some(t) = transition_t {
            let near_existing = sfx_clips
                .iter()
                .any(|s| (s.timeline_start - t).abs() < 1.35);
            if !near_existing {
                let sfx_end = (t + whoosh_item.duration).min(max_tl_end);
                sfx_clips.push(GeneratedSfxClip {
                    id: Uuid::new_v4().to_string(),
                    track: "sfx".to_string(),
                    name: format!("{} • Transisi Hook", whoosh_item.label),
                    path: whoosh_item.path.clone(),
                    source_start: 0.0,
                    duration: (sfx_end - t).max(0.12),
                    max_duration: whoosh_item.duration,
                    timeline_start: (t * 1000.0).round() / 1000.0,
                    timeline_end: (sfx_end * 1000.0).round() / 1000.0,
                    volume: 0.42,
                    muted: false,
                    waveform_peaks: whoosh_item.waveform_peaks.clone(),
                });
            }
        }
    }

    if let Some(ref vm) = chosen_vision_model {
        if vision_verified_any {
            model_used_label = format!("{model_used_label} + Vision: {vm}");
        }
    }

    emit_visual_progress(
        &app,
        100,
        &format!(
            "Selesai! {} gambar referensi & {} SFX siap.",
            visual_cues.len(),
            sfx_clips.len()
        ),
        true,
        None,
    );

    Ok(GenerateVisualSfxResponse {
        visual_cues,
        sfx_clips,
        model_used: model_used_label,
    })
}
