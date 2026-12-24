use crate::clip_scorer::{content_word_set, count_focus_hits, extract_focus_terms, jaccard_similarity};
use crate::env_manager::{
    create_cancel_token, get_storage_root, is_ollama_api_online, purge_ollama_partial_blobs,
    AppState, CancelToken, OLLAMA_BASE_URL,
};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const UNIFIED_OLLAMA_NUM_CTX: u64 = 3072;

static WARM_OLLAMA_MODEL: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn warm_model_slot() -> &'static Mutex<Option<String>> {
    WARM_OLLAMA_MODEL.get_or_init(|| Mutex::new(None))
}

fn is_ollama_model_warm(model: &str) -> bool {
    let target = normalize_ollama_model_tag(model);
    if target.is_empty() {
        return false;
    }
    warm_model_slot()
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .map(|w| w == target)
        .unwrap_or(false)
}

fn set_ollama_model_warm(model: &str) {
    let norm = normalize_ollama_model_tag(model);
    if norm.is_empty() {
        return;
    }
    if let Ok(mut g) = warm_model_slot().lock() {
        *g = Some(norm);
    }
}

fn clear_ollama_model_warm(model: Option<&str>) {
    if let Ok(mut g) = warm_model_slot().lock() {
        match model {
            Some(m) => {
                let norm = normalize_ollama_model_tag(m);
                if g.as_deref() == Some(norm.as_str()) {
                    *g = None;
                }
            }
            None => *g = None,
        }
    }
}
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OpenAiProviderConfig {
    pub provider: String,
    pub base_url: String,
    pub api_key: String,
    #[serde(default)]
    pub vision_provider: Option<String>,
    #[serde(default)]
    pub director_provider: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAiModelInfo {
    pub id: String,
    pub owned_by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledModel {
    pub name: String,
    pub size_bytes: u64,
    pub size_label: String,
    pub family: String,
    pub parameter_size: String,
    pub is_vision: bool,
    pub is_director: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendedModel {
    pub name: String,
    pub role: String,
    pub size_label: String,
    pub badge: String,
    pub description: String,
    pub installed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelsInventoryResponse {
    pub ollama_online: bool,
    pub installed: Vec<InstalledModel>,
    pub recommended: Vec<RecommendedModel>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelPullProgressEvent {
    pub model_name: String,
    pub status: String,
    pub percent: f64,
    pub completed: u64,
    pub total: u64,
    pub speed_mbps: f64,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OllamaTagsResponse {
    models: Option<Vec<OllamaTagEntry>>,
}

#[derive(Debug, Deserialize)]
struct OllamaTagEntry {
    name: String,
    size: Option<u64>,
    details: Option<OllamaTagDetails>,
}

#[derive(Debug, Deserialize)]
struct OllamaTagDetails {
    family: Option<String>,
    families: Option<Vec<String>>,
    parameter_size: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OllamaPullChunk {
    status: Option<String>,
    digest: Option<String>,
    total: Option<u64>,
    completed: Option<u64>,
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSpeedTelemetryEvent {
    pub task: String,
    pub stage: String,
    pub model: String,
    pub provider: String,
    pub tokens_per_sec: Option<f64>,
    pub latency_ms: u64,
    pub eval_tokens: Option<u64>,
    pub realtime_factor: Option<f64>,
    pub speed_tier: String,
    pub quality_hint: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelBenchmarkResult {
    pub model: String,
    pub provider: String,
    pub tokens_per_sec: Option<f64>,
    pub latency_ms: u64,
    pub eval_tokens: Option<u64>,
    pub realtime_factor: Option<f64>,
    pub speed_tier: String,
    pub quality_hint: String,
}

pub fn classify_ai_speed(
    stage: &str,
    tokens_per_sec: Option<f64>,
    latency_ms: u64,
    realtime_factor: Option<f64>,
    eval_tokens: Option<u64>,
) -> (String, String) {
    if tokens_per_sec.is_none() && realtime_factor.is_none() && eval_tokens == Some(0) {
        return (
            "Menyiapkan Model".to_string(),
            format!(
                "Sedang memuat model ke VRAM / memproses input ({:.1}s)...",
                latency_ms as f64 / 1000.0
            ),
        );
    }
    if stage.starts_with("Whisper") {
        let rt = realtime_factor.unwrap_or(1.5);
        let tok_suffix = tokens_per_sec
            .map(|tps| format!(" ({tps:.1} tok/s)"))
            .unwrap_or_default();
        if rt >= 4.0 {
            (
                "Sangat Cepat".to_string(),
                format!("Transkripsi {rt:.1}x real-time{tok_suffix} — optimal."),
            )
        } else if rt >= 1.8 {
            (
                "Bagus & Lancar".to_string(),
                format!("Kecepatan transkripsi {rt:.1}x real-time{tok_suffix} — nyaman dipakai."),
            )
        } else if rt >= 0.9 {
            (
                "Sedang".to_string(),
                format!("Kecepatan {rt:.1}x real-time{tok_suffix} — pertimbangkan GPU CUDA atau model lebih ringan."),
            )
        } else {
            (
                "Lambat".to_string(),
                format!("Lebih lambat dari real-time ({rt:.1}x{tok_suffix}) — coba GPU CUDA atau model Small/Base."),
            )
        }
    } else if let Some(tps) = tokens_per_sec {
        if tps >= 25.0 {
            (
                "Sangat Cepat".to_string(),
                format!("Respons AI lokal sangat tinggi ({tps:.1} tok/s) — cocok untuk GPU/hardware Anda."),
            )
        } else if tps >= 12.0 {
            (
                "Bagus & Lancar".to_string(),
                format!("Kecepatan stabil ({tps:.1} tok/s) — model layak dipakai harian."),
            )
        } else if tps >= 5.0 {
            (
                "Sedang".to_string(),
                format!("Agak lambat ({tps:.1} tok/s) — aman dipakai, namun model lebih kecil akan jauh lebih gesit."),
            )
        } else {
            (
                "Lambat".to_string(),
                format!("Berat di hardware ({tps:.1} tok/s) — disarankan pilih model ukuran lebih ringan."),
            )
        }
    } else if latency_ms <= 1800 {
        (
            "Sangat Cepat".to_string(),
            format!("Latensi respons rendah ({latency_ms} ms) — model merespons instan."),
        )
    } else if latency_ms <= 4500 {
        (
            "Bagus & Lancar".to_string(),
            format!("Latensi normal ({:.1}s) — performa model baik.", latency_ms as f64 / 1000.0),
        )
    } else if latency_ms <= 10000 {
        (
            "Sedang".to_string(),
            format!("Latensi cukup tinggi ({:.1}s) — masih berjalan namun terasa jedanya.", latency_ms as f64 / 1000.0),
        )
    } else {
        (
            "Lambat".to_string(),
            format!("Waktu tunggu lama ({:.1}s) — pertimbangkan model lebih cepat.", latency_ms as f64 / 1000.0),
        )
    }
}

pub fn emit_ai_speed_telemetry(
    app: &AppHandle,
    task: &str,
    stage: &str,
    model: &str,
    provider: &str,
    tokens_per_sec: Option<f64>,
    latency_ms: u64,
    eval_tokens: Option<u64>,
    realtime_factor: Option<f64>,
) {
    let (speed_tier, quality_hint) =
        classify_ai_speed(stage, tokens_per_sec, latency_ms, realtime_factor, eval_tokens);
    let _ = app.emit(
        "ai-speed-telemetry",
        AiSpeedTelemetryEvent {
            task: task.to_string(),
            stage: stage.to_string(),
            model: model.to_string(),
            provider: provider.to_string(),
            tokens_per_sec,
            latency_ms,
            eval_tokens,
            realtime_factor,
            speed_tier,
            quality_hint,
        },
    );
}

pub fn emit_ai_loading_telemetry(
    app: &AppHandle,
    task: &str,
    stage: &str,
    model: &str,
    provider: &str,
    latency_ms: u64,
) {
    emit_ai_speed_telemetry(
        app,
        task,
        stage,
        model,
        provider,
        None,
        latency_ms.max(1),
        Some(0),
        None,
    );
}

pub fn emit_ai_input_eval_telemetry(
    app: &AppHandle,
    task: &str,
    stage: &str,
    model: &str,
    provider: &str,
    latency_ms: u64,
) {
    let secs = (latency_ms.max(1) as f64) / 1000.0;
    let _ = app.emit(
        "ai-speed-telemetry",
        AiSpeedTelemetryEvent {
            task: task.to_string(),
            stage: stage.to_string(),
            model: model.to_string(),
            provider: provider.to_string(),
            tokens_per_sec: None,
            latency_ms: latency_ms.max(1),
            eval_tokens: Some(0),
            realtime_factor: None,
            speed_tier: "Membaca Input".to_string(),
            quality_hint: format!(
                "Model {model} siap di VRAM — mengevaluasi gambar/prompt ({secs:.1}s)..."
            ),
        },
    );
}

fn emit_ollama_wait_telemetry(
    app: &AppHandle,
    task: &str,
    stage: &str,
    model: &str,
    latency_ms: u64,
) {
    if is_ollama_model_warm(model) {
        emit_ai_input_eval_telemetry(app, task, stage, model, "Ollama Lokal", latency_ms);
    } else {
        emit_ai_loading_telemetry(app, task, stage, model, "Ollama Lokal", latency_ms);
    }
}

#[derive(Debug, Deserialize)]
struct OllamaStreamMessage {
    content: Option<String>,
    thinking: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OllamaGenerateResponse {
    response: Option<String>,
    thinking: Option<String>,
    message: Option<OllamaStreamMessage>,
    error: Option<String>,
    done: Option<bool>,
    eval_count: Option<u64>,
    eval_duration: Option<u64>,
    total_duration: Option<u64>,
}

fn default_shot_type() -> String {
    "MEDIUM".to_string()
}

fn default_focus_x_pct() -> f64 {
    50.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisionAnalysisResult {
    pub visual_score: f64,
    pub hook_potential: f64,
    pub energy_score: f64,
    pub vibe_tag: String,
    pub action_description: String,
    pub suggested_role: String,
    pub short_tag: String,
    pub is_usable: bool,
    #[serde(default = "default_shot_type")]
    pub shot_type: String,
    #[serde(default = "default_focus_x_pct")]
    pub focus_x_pct: f64,
    #[serde(default)]
    pub visual_keywords: Vec<String>,
}

fn default_candidate_clip_score() -> f64 {
    68.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneCandidateForDirector {
    pub segment_id: String,
    pub video_name: String,
    pub source_start: f64,
    pub max_duration: f64,
    pub visual_score: f64,
    pub hook_potential: f64,
    pub energy_score: f64,
    pub vibe_tag: String,
    pub suggested_role: String,
    pub short_tag: String,
    pub action_description: String,
    #[serde(default = "default_candidate_clip_score")]
    pub clip_score: f64,
    #[serde(default)]
    pub signal_tags: Vec<String>,
    #[serde(default = "default_shot_type")]
    pub shot_type: String,
    #[serde(default)]
    pub visual_keywords: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioVibeSlot {
    pub slot_index: usize,
    pub timeline_start: f64,
    pub timeline_end: f64,
    pub duration: f64,
    pub energy: f64,
    pub onset_density: f64,
    pub target_energy_score: f64,
    pub vibe_mood: String,
    #[serde(default)]
    pub voiceover_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioVibeProfile {
    pub estimated_bpm: f64,
    pub tempo_class: String,
    pub overall_vibe: String,
    pub avg_energy: f64,
    pub dynamic_range: f64,
    pub recommended_clips: usize,
    pub audio_duration: f64,
    pub slots: Vec<AudioVibeSlot>,
    pub sync_beats: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorylineClipPick {
    pub segment_id: String,
    pub role: String,
    pub label: String,
    pub target_duration: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorylinePlan {
    pub storyline_summary: String,
    pub clips: Vec<StorylineClipPick>,
}

pub fn next_random_unit() -> f64 {
    let raw = (Uuid::new_v4().as_u128() & 0xFFFF_FFFF_FFFF_FFFF) as u64;
    (raw as f64) / (u64::MAX as f64)
}

pub fn shuffle_slice<T>(items: &mut [T]) {
    if items.len() < 2 {
        return;
    }
    for i in (1..items.len()).rev() {
        let j = ((next_random_unit() * ((i + 1) as f64)) as usize).min(i);
        items.swap(i, j);
    }
}

fn format_bytes_size(bytes: u64) -> String {
    let gb = bytes as f64 / (1024.0 * 1024.0 * 1024.0);
    if gb >= 1.0 {
        format!("{gb:.1} GB")
    } else {
        let mb = bytes as f64 / (1024.0 * 1024.0);
        format!("{mb:.0} MB")
    }
}

fn classify_model(name: &str, details: &Option<OllamaTagDetails>) -> (bool, bool) {
    let low = name.to_lowercase();
    let families: Vec<String> = details
        .as_ref()
        .and_then(|d| d.families.clone())
        .unwrap_or_default()
        .into_iter()
        .map(|f| f.to_lowercase())
        .collect();
    let family_single = details
        .as_ref()
        .and_then(|d| d.family.clone())
        .unwrap_or_default()
        .to_lowercase();

    let is_vision = families.iter().any(|f| {
        f.contains("clip")
            || f.contains("mllama")
            || f.contains("qwen2vl")
            || f.contains("qwen25vl")
            || f.contains("qwen3vl")
            || f.contains("minicpm")
            || f.contains("vision")
    }) || family_single.contains("clip")
        || family_single.contains("mllama")
        || family_single.contains("qwen3vl")
        || low.contains("moondream")
        || low.contains("llava")
        || low.contains("-vl")
        || low.contains("vl:")
        || low.contains("2.5vl")
        || low.contains("3-vl")
        || low.contains("vision")
        || low.contains("minicpm")
        || low.contains("pixtral")
        || low.contains("bakllava")
        || (low.contains("gemma3") && !low.contains(":1b") && !low.contains(":270m"));

    let is_director = !low.starts_with("moondream") && !low.starts_with("minicpm");
    (is_vision, is_director)
}

fn model_matches_installed(catalog_name: &str, installed_names: &[String]) -> bool {
    let cat_low = catalog_name.to_lowercase();
    installed_names.iter().any(|inst| {
        let inst_low = inst.to_lowercase();
        inst_low == cat_low
            || (!cat_low.contains(':') && inst_low == format!("{cat_low}:latest"))
            || (cat_low.ends_with(":latest") && format!("{inst_low}:latest") == cat_low)
    })
}

fn curated_catalog(installed_names: &[String]) -> Vec<RecommendedModel> {
    let entries = [
        (
            "qwen3-vl:2b",
            "Vision",
            "1.9 GB",
            "China • Qwen3-VL Ringan",
            "Generasi terbaru Qwen3 Vision ukuran 2B, ringan untuk GPU 4 GB dengan pemahaman objek & teks layar lebih tajam.",
        ),
        (
            "qwen3-vl:4b",
            "Vision",
            "3.3 GB",
            "China • Qwen3-VL Akurat",
            "Model vision Qwen3-VL 4B berpresisi tinggi untuk mengenali aksi memasak, komposisi frame, & deteksi teks besar.",
        ),
        (
            "qwen3-vl:8b",
            "Vision",
            "6.1 GB",
            "China • Qwen3-VL Pro",
            "Varian Qwen3-VL 8B kelas flagship untuk GPU 8+ GB VRAM dengan akurasi analisis adegan tertinggi.",
        ),
        (
            "minicpm-v",
            "Vision",
            "5.5 GB",
            "China • OpenBMB Vision",
            "Model vision asal China (OpenBMB) yang sangat unggul membaca teks overlay, detail visual rapat, & pencahayaan.",
        ),
        (
            "qwen2.5vl:3b",
            "Vision",
            "3.2 GB",
            "China • Qwen2.5-VL Stabil",
            "Model multimodal Qwen2.5-VL yang stabil & cepat tanpa fase thinking untuk GPU 4–6 GB VRAM.",
        ),
        (
            "qwen2.5vl:7b",
            "Vision",
            "5.4 GB",
            "China • Qwen2.5-VL Akurat",
            "Varian Qwen2.5-VL 7B berakurasi tinggi tanpa fase thinking, cocok untuk GPU 6–8 GB VRAM.",
        ),
        (
            "gemma3:12b",
            "Vision",
            "8.2 GB",
            "Google • Gemma 3 Pro",
            "Model multimodal Gemma 3 12B berkapasitas besar untuk analisis visual & konteks multibahasa di GPU 8–12 GB VRAM.",
        ),
        (
            "moondream",
            "Vision",
            "1.7 GB",
            "Ultra Ringan / Cepat",
            "Model vision paling ringan & cepat untuk PC spesifikasi hemat atau analisis frame super kilat.",
        ),
        (
            "gemma3:4b",
            "Director",
            "3.4 GB",
            "Google • Gemma 3 Multimodal",
            "Model Google Gemma 3 4B cepat tanpa thinking, mendukung peran Director & Vision sekaligus dengan pemahaman Bahasa Indonesia natural.",
        ),
        (
            "qwen3:1.7b",
            "Director",
            "1.4 GB",
            "China • Qwen3 Ringan",
            "Model Qwen3 1.7B kompak & cepat untuk perangkat RAM/VRAM terbatas namun tetap mendukung JSON storyline.",
        ),
        (
            "qwen3:4b",
            "Director",
            "2.6 GB",
            "China • Qwen3 Cepat",
            "Model Qwen3 4B terbaru dengan penalaran cepat, patuh format JSON, & cocok menyusun alur Hook -> Body -> Outro.",
        ),
        (
            "qwen2.5:3b",
            "Director",
            "1.9 GB",
            "China • Qwen2.5 Cepat",
            "Model teks Qwen2.5 3B tanpa fase thinking dengan latensi rendah & akurasi tinggi untuk Bahasa Indonesia.",
        ),
        (
            "qwen2.5:7b",
            "Director",
            "4.7 GB",
            "China • Qwen2.5 Akurat",
            "Model teks Qwen2.5 7B tanpa fase thinking untuk penyusunan alur cerita konsisten dan patuh JSON.",
        ),
        (
            "deepseek-r1:1.5b",
            "Director",
            "1.1 GB",
            "China • DeepSeek Ringan",
            "Model penalaran DeepSeek-R1 1.5B paling ringan untuk perangkat RAM/VRAM terbatas.",
        ),
        (
            "deepseek-r1:8b",
            "Director",
            "5.2 GB",
            "China • DeepSeek Reasoning",
            "Model DeepSeek-R1 8B berpenalaran mendalam untuk merangkai narasi video yang dinamis & emosional.",
        ),
        (
            "qwen3:8b",
            "Director",
            "5.2 GB",
            "China • Qwen3 Pro",
            "Director AI kelas 8B dari seri Qwen3 untuk kepatuhan aturan editing kompleks & pemilihan klip paling presisi.",
        ),
        (
            "glm4:9b",
            "Director",
            "5.5 GB",
            "China • Zhipu GLM-4",
            "Model GLM-4 dari Zhipu AI dengan konteks panjang untuk skrip penyutradaraan bertempo ritmis.",
        ),
        (
            "llama3.2:3b",
            "Director",
            "2.0 GB",
            "Storyline Cepat",
            "Model teks 3B yang ringan dan langsung menghasilkan JSON storyline dengan latensi rendah.",
        ),
    ];

    entries
        .into_iter()
        .map(|(name, role, size_label, badge, description)| RecommendedModel {
            name: name.to_string(),
            role: role.to_string(),
            size_label: size_label.to_string(),
            badge: badge.to_string(),
            description: description.to_string(),
            installed: model_matches_installed(name, installed_names),
        })
        .collect()
}

#[tauri::command]
pub async fn list_installed_models() -> Result<ModelsInventoryResponse, String> {
    let online = is_ollama_api_online().await;
    if !online {
        return Ok(ModelsInventoryResponse {
            ollama_online: false,
            installed: Vec::new(),
            recommended: curated_catalog(&[]),
        });
    }

    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    let resp = client
        .get(format!("{OLLAMA_BASE_URL}/api/tags"))
        .send()
        .await
        .map_err(|e| format!("Gagal mengambil daftar model Ollama: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Ollama /api/tags status error: {}", resp.status()));
    }

    let parsed: OllamaTagsResponse = resp
        .json()
        .await
        .map_err(|e| format!("Gagal parse JSON model Ollama: {e}"))?;

    let raw_models = parsed.models.unwrap_or_default();
    let installed: Vec<InstalledModel> = raw_models
        .into_iter()
        .map(|m| {
            let (is_vision, is_director) = classify_model(&m.name, &m.details);
            let size_bytes = m.size.unwrap_or(0);
            let family = m
                .details
                .as_ref()
                .and_then(|d| d.family.clone())
                .unwrap_or_else(|| "unknown".to_string());
            let parameter_size = m
                .details
                .as_ref()
                .and_then(|d| d.parameter_size.clone())
                .unwrap_or_else(|| "-".to_string());
            InstalledModel {
                name: m.name,
                size_bytes,
                size_label: format_bytes_size(size_bytes),
                family,
                parameter_size,
                is_vision,
                is_director,
            }
        })
        .collect();

    let installed_names: Vec<String> = installed.iter().map(|m| m.name.clone()).collect();
    let recommended = curated_catalog(&installed_names);

    Ok(ModelsInventoryResponse {
        ollama_online: true,
        installed,
        recommended,
    })
}

#[tauri::command]
pub fn cancel_model_pull(state: State<'_, AppState>, model_name: String) {
    let trimmed = model_name.trim();
    if let Ok(guard) = state.active_model_pulls.lock() {
        if let Some(flag) = guard.get(trimmed) {
            flag.store(true, Ordering::SeqCst);
        }
    }
    state.cancel_notify.notify_waiters();
}

#[tauri::command]
pub async fn pull_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model_name: String,
) -> Result<(), String> {
    let trimmed = model_name.trim().to_string();
    if trimmed.is_empty() {
        return Err("Nama model tidak boleh kosong.".to_string());
    }

    let pull_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut guard) = state.active_model_pulls.lock() {
        if let Some(prev) = guard.insert(trimmed.clone(), pull_flag.clone()) {
            prev.store(true, Ordering::SeqCst);
        }
    }
    let cancel_tok = create_cancel_token(&state, &pull_flag);

    let cleanup_pull_map = |st: &AppState, name: &str| {
        if let Ok(mut guard) = st.active_model_pulls.lock() {
            guard.remove(name);
        }
    };

    let client = match reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3600))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            cleanup_pull_map(&state, &trimmed);
            return Err(format!("HTTP client error: {e}"));
        }
    };

    let body = serde_json::json!({
        "name": trimmed,
        "model": trimmed,
        "stream": true
    });

    let _ = app.emit(
        "ollama-pull-progress",
        ModelPullProgressEvent {
            model_name: trimmed.clone(),
            status: "Menghubungi registry Ollama...".to_string(),
            percent: 0.0,
            completed: 0,
            total: 0,
            speed_mbps: 0.0,
            done: false,
            error: None,
        },
    );

    let req_fut = client
        .post(format!("{OLLAMA_BASE_URL}/api/pull"))
        .json(&body)
        .send();

    let resp = tokio::select! {
        _ = cancel_tok.cancelled() => {
            cleanup_pull_map(&state, &trimmed);
            let _ = app.emit(
                "ollama-pull-progress",
                ModelPullProgressEvent {
                    model_name: trimmed.clone(),
                    status: "Dibatalkan".to_string(),
                    percent: 0.0,
                    completed: 0,
                    total: 0,
                    speed_mbps: 0.0,
                    done: true,
                    error: Some("Unduhan model dibatalkan.".to_string()),
                },
            );
            return Err("Unduhan model dibatalkan.".to_string());
        }
        r = req_fut => match r {
            Ok(res) => res,
            Err(e) => {
                cleanup_pull_map(&state, &trimmed);
                return Err(format!("Gagal memulai unduhan model {trimmed}: {e}"));
            }
        }
    };

    if !resp.status().is_success() {
        let err_text = resp.text().await.unwrap_or_default();
        cleanup_pull_map(&state, &trimmed);
        let _ = app.emit(
            "ollama-pull-progress",
            ModelPullProgressEvent {
                model_name: trimmed.clone(),
                status: "Error".to_string(),
                percent: 0.0,
                completed: 0,
                total: 0,
                speed_mbps: 0.0,
                done: true,
                error: Some(err_text.clone()),
            },
        );
        return Err(format!("Gagal pull model {trimmed}: {err_text}"));
    }

    let mut stream = resp.bytes_stream();
    let mut line_buffer = String::new();
    let mut layer_start: HashMap<String, (Instant, u64)> = HashMap::new();
    let mut seen_digests: HashSet<String> = HashSet::new();
    let mut last_emit = Instant::now();

    let abort_and_clean = |app_ref: &AppHandle, st: &AppState, name: &str, digests: &HashSet<String>, is_cancel: bool, msg: String| {
        let has_other_pulls = {
            if let Ok(mut guard) = st.active_model_pulls.lock() {
                guard.remove(name);
                !guard.is_empty()
            } else {
                false
            }
        };
        if let Ok(storage_root) = get_storage_root(app_ref, st) {
            let filter_vec: Vec<String> = digests.iter().cloned().collect();
            let filters = if has_other_pulls && !filter_vec.is_empty() {
                Some(filter_vec.as_slice())
            } else if !has_other_pulls {
                None
            } else {
                Some(filter_vec.as_slice())
            };
            if !has_other_pulls || !filter_vec.is_empty() {
                let _ = purge_ollama_partial_blobs(&storage_root, filters);
            }
        }
        let _ = app_ref.emit(
            "ollama-pull-progress",
            ModelPullProgressEvent {
                model_name: name.to_string(),
                status: if is_cancel { "Dibatalkan" } else { "Error" }.to_string(),
                percent: 0.0,
                completed: 0,
                total: 0,
                speed_mbps: 0.0,
                done: true,
                error: Some(msg),
            },
        );
    };

    loop {
        if cancel_tok.is_cancelled() {
            drop(stream);
            tokio::time::sleep(Duration::from_millis(350)).await;
            abort_and_clean(&app, &state, &trimmed, &seen_digests, true, "Unduhan model dibatalkan.".to_string());
            return Err("Unduhan model dibatalkan.".to_string());
        }
        let next_chunk = tokio::select! {
            _ = cancel_tok.cancelled() => {
                drop(stream);
                tokio::time::sleep(Duration::from_millis(350)).await;
                abort_and_clean(&app, &state, &trimmed, &seen_digests, true, "Unduhan model dibatalkan.".to_string());
                return Err("Unduhan model dibatalkan.".to_string());
            }
            item = stream.next() => item,
        };
        let Some(chunk_res) = next_chunk else {
            break;
        };
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(stream);
                tokio::time::sleep(Duration::from_millis(250)).await;
                let msg = format!("Stream error saat pull model: {e}");
                abort_and_clean(&app, &state, &trimmed, &seen_digests, false, msg.clone());
                return Err(msg);
            }
        };
        let text = String::from_utf8_lossy(&chunk);
        line_buffer.push_str(&text);

        while let Some(newline_idx) = line_buffer.find('\n') {
            let line = line_buffer[..newline_idx].trim().to_string();
            line_buffer = line_buffer[newline_idx + 1..].to_string();
            if line.is_empty() {
                continue;
            }

            let Ok(parsed) = serde_json::from_str::<OllamaPullChunk>(&line) else {
                continue;
            };

            if let Some(err_msg) = parsed.error {
                drop(stream);
                tokio::time::sleep(Duration::from_millis(250)).await;
                abort_and_clean(&app, &state, &trimmed, &seen_digests, false, err_msg.clone());
                return Err(err_msg);
            }

            let status = parsed.status.unwrap_or_else(|| "downloading".to_string());
            let completed = parsed.completed.unwrap_or(0);
            let total = parsed.total.unwrap_or(0);
            let digest = parsed.digest.unwrap_or_else(|| "default".to_string());
            if digest.starts_with("sha256:") {
                seen_digests.insert(digest.clone());
            }

            let speed_mbps = if total > 0 && completed > 0 {
                let entry = layer_start
                    .entry(digest)
                    .or_insert_with(|| (Instant::now(), completed));
                let elapsed = entry.0.elapsed().as_secs_f64().max(0.05);
                let delta = completed.saturating_sub(entry.1) as f64;
                (delta / (1024.0 * 1024.0)) / elapsed
            } else {
                0.0
            };

            let percent = if status == "success" {
                100.0
            } else if total > 0 {
                ((completed as f64 / total as f64) * 100.0).min(99.9)
            } else {
                0.0
            };

            let is_done = status == "success";
            if is_done || last_emit.elapsed() >= Duration::from_millis(100) {
                let _ = app.emit(
                    "ollama-pull-progress",
                    ModelPullProgressEvent {
                        model_name: trimmed.clone(),
                        status,
                        percent,
                        completed,
                        total,
                        speed_mbps,
                        done: is_done,
                        error: None,
                    },
                );
                last_emit = Instant::now();
            }
        }
    }

    cleanup_pull_map(&state, &trimmed);

    let _ = app.emit(
        "ollama-pull-progress",
        ModelPullProgressEvent {
            model_name: trimmed,
            status: "success".to_string(),
            percent: 100.0,
            completed: 0,
            total: 0,
            speed_mbps: 0.0,
            done: true,
            error: None,
        },
    );

    Ok(())
}

#[tauri::command]
pub async fn delete_model(model_name: String) -> Result<(), String> {
    let trimmed = model_name.trim().to_string();
    if trimmed.is_empty() {
        return Err("Nama model tidak valid.".to_string());
    }

    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let body = serde_json::json!({
        "name": trimmed,
        "model": trimmed
    });

    let resp = client
        .delete(format!("{OLLAMA_BASE_URL}/api/delete"))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gagal menghapus model {trimmed}: {e}"))?;

    if !resp.status().is_success() {
        let err_text = resp.text().await.unwrap_or_default();
        return Err(format!("Ollama gagal menghapus model {trimmed}: {err_text}"));
    }

    Ok(())
}

#[tauri::command]
pub async fn benchmark_ollama_model(model_name: String) -> Result<ModelBenchmarkResult, String> {
    let trimmed = model_name.trim().to_string();
    if trimmed.is_empty() {
        return Err("Nama model Ollama tidak valid.".to_string());
    }
    if !is_ollama_api_online().await {
        return Err("Daemon Ollama sedang offline. Jalankan Environment Setup terlebih dahulu.".to_string());
    }

    prepare_gpu_vram_for_model(&trimmed).await;

    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let low = trimmed.to_lowercase();
    let is_thinking = low.contains("deepseek-r1") || low.contains("qwen3");
    let mut payload = serde_json::json!({
        "model": trimmed,
        "prompt": "Balas hanya satu kalimat singkat: uji kecepatan respons model AI lokal berjalan normal.",
        "stream": true,
        "keep_alive": "5m",
        "options": {
            "temperature": 0.1,
            "num_ctx": UNIFIED_OLLAMA_NUM_CTX,
            "num_predict": 48
        }
    });
    if is_thinking {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("think".to_string(), serde_json::json!(false));
        }
    }

    let (_, metrics) = run_ollama_generate_streaming_with_metrics(
        &client,
        &payload,
        &trimmed,
        None,
        None,
    )
    .await?;

    let (speed_tier, quality_hint) = classify_ai_speed(
        "Director AI",
        metrics.tokens_per_sec,
        metrics.latency_ms,
        None,
        metrics.eval_tokens,
    );

    Ok(ModelBenchmarkResult {
        model: trimmed,
        provider: "Ollama Lokal".to_string(),
        tokens_per_sec: metrics.tokens_per_sec,
        latency_ms: metrics.latency_ms,
        eval_tokens: metrics.eval_tokens,
        realtime_factor: None,
        speed_tier,
        quality_hint,
    })
}

fn is_thinking_monologue(text: &str) -> bool {
    let trimmed = text.trim().to_lowercase();
    if trimmed.is_empty() {
        return false;
    }
    trimmed.starts_with("<think")
        || trimmed.starts_with("think ")
        || trimmed.starts_with("okay, let")
        || trimmed.starts_with("okay let")
        || trimmed.starts_with("let's analyze")
        || trimmed.starts_with("let's look")
        || trimmed.starts_with("let's see")
        || trimmed.starts_with("alright, let")
        || trimmed.starts_with("first, let")
}

fn strip_thinking_artifacts(raw: &str) -> String {
    let mut s = raw.to_string();
    loop {
        if let Some(start) = s.find("<think>") {
            if let Some(rel_end) = s[start + 7..].find("</think>") {
                let end = start + 7 + rel_end + 8;
                s.replace_range(start..end, " ");
                continue;
            }
            s.truncate(start);
            break;
        }
        break;
    }
    if let Some(end_tag) = s.rfind("</think>") {
        s = s[end_tag + 8..].to_string();
    }
    let cleaned = s.trim().to_string();
    if is_thinking_monologue(&cleaned) {
        String::new()
    } else {
        cleaned
    }
}

fn extract_json_block(raw: &str) -> Option<&str> {
    let after_think = if let Some(end_think) = raw.rfind("</think>") {
        &raw[end_think + 8..]
    } else {
        raw
    };
    let clean_slice = if let Some(open_think) = after_think.find("<think>") {
        &after_think[..open_think]
    } else {
        after_think
    };
    let start = clean_slice.find('{')?;
    let end = clean_slice.rfind('}')?;
    if end >= start {
        Some(&clean_slice[start..=end])
    } else {
        None
    }
}

fn is_logo_or_dark_text(text: &str) -> bool {
    let mut low = text.to_lowercase();
    for neg in [
        "no watermark",
        "without watermark",
        "no logo",
        "without logo",
        "no text",
        "without text",
        "without any text",
        "no large text",
        "no big text",
        "no title",
        "no caption",
        "no subtitle",
    ] {
        low = low.replace(neg, "");
    }
    let blocked = [
        "black screen",
        "dark screen",
        "solid black",
        "blank screen",
        "end card",
        "end screen",
        "outro card",
        "intro card",
        "text only",
        "logo only",
    ];
    blocked.iter().any(|k| low.contains(k))
}

fn parse_vision_fallback(raw: &str) -> VisionAnalysisResult {
    let clean_owned = strip_thinking_artifacts(raw);
    let clean = clean_owned.trim();
    let low = clean.to_lowercase();

    let mut visual_score: f64 = 6.5;
    let mut hook_potential: f64 = 5.5;
    let mut energy_score: f64 = 5.8;
    let mut vibe_tag = "dynamic".to_string();
    let mut suggested_role = "BODY".to_string();
    let is_usable = !is_logo_or_dark_text(&low);

    if !is_usable {
        visual_score = 1.0;
        hook_potential = 1.0;
        energy_score = 1.0;
        vibe_tag = "dark".to_string();
    } else if low.contains("sizzle")
        || low.contains("flame")
        || low.contains("pour")
        || low.contains("splash")
        || low.contains("chop")
        || low.contains("toss")
        || low.contains("action")
        || low.contains("fast")
        || low.contains("dance")
    {
        visual_score = 8.4;
        hook_potential = 8.5;
        energy_score = 8.6;
        vibe_tag = "hype action".to_string();
        suggested_role = "HOOK".to_string();
    } else if low.contains("plate")
        || low.contains("plating")
        || low.contains("dish")
        || low.contains("served")
        || low.contains("finished")
        || low.contains("delicious")
        || low.contains("steam")
        || low.contains("crispy")
        || low.contains("golden")
    {
        visual_score = 8.6;
        hook_potential = 8.8;
        energy_score = 6.8;
        vibe_tag = "aesthetic".to_string();
        suggested_role = "HOOK".to_string();
    } else if low.contains("blur") || low.contains("dark") || low.contains("empty") {
        visual_score = 4.0;
        hook_potential = 3.0;
        energy_score = 2.8;
        vibe_tag = "calm".to_string();
    }

    let first_words: Vec<&str> = clean
        .split(|c: char| !c.is_alphanumeric() && c != ' ')
        .flat_map(|s| s.split_whitespace())
        .filter(|w| {
            w.len() > 2
                && !matches!(
                    w.to_lowercase().as_str(),
                    "think" | "okay" | "json" | "true" | "false" | "null" | "let"
                )
        })
        .take(3)
        .collect();
    let short_tag = if first_words.is_empty() {
        "Visual Scene".to_string()
    } else {
        first_words.join(" ")
    };

    let desc = if clean.is_empty() || is_thinking_monologue(clean) {
        "Visual scene detected".to_string()
    } else {
        clean.chars().take(160).collect()
    };

    VisionAnalysisResult {
        visual_score,
        hook_potential,
        energy_score,
        vibe_tag,
        action_description: desc,
        suggested_role,
        short_tag,
        is_usable,
        shot_type: default_shot_type(),
        focus_x_pct: default_focus_x_pct(),
        visual_keywords: Vec::new(),
    }
}

pub struct OllamaStreamMetrics {
    pub tokens_per_sec: Option<f64>,
    pub latency_ms: u64,
    pub eval_tokens: Option<u64>,
}

fn process_ollama_stream_line(
    line: &str,
    model: &str,
    started: Instant,
    first_token_at: &mut Option<Instant>,
    last_live_emit: &mut Instant,
    streamed_chunks: &mut u64,
    full_content: &mut String,
    full_thinking: &mut String,
    eval_count: &mut Option<u64>,
    eval_dur_ns: &mut Option<u64>,
    total_dur_ns: &mut Option<u64>,
    live_telemetry: Option<(&AppHandle, &str, &str)>,
) -> Result<bool, String> {
    let Ok(parsed) = serde_json::from_str::<OllamaGenerateResponse>(line) else {
        return Ok(false);
    };
    if let Some(err) = parsed.error {
        return Err(format!("Ollama ({model}) error: {err}"));
    }

    let content_piece = parsed
        .response
        .as_deref()
        .or_else(|| parsed.message.as_ref().and_then(|m| m.content.as_deref()))
        .unwrap_or("");
    let thinking_piece = parsed
        .thinking
        .as_deref()
        .or_else(|| parsed.message.as_ref().and_then(|m| m.thinking.as_deref()))
        .unwrap_or("");

    if !content_piece.is_empty() || !thinking_piece.is_empty() {
        let is_first = first_token_at.is_none();
        if is_first {
            *first_token_at = Some(Instant::now());
            set_ollama_model_warm(model);
        }
        *streamed_chunks += 1;
        if !content_piece.is_empty() {
            full_content.push_str(content_piece);
        }
        if !thinking_piece.is_empty() {
            full_thinking.push_str(thinking_piece);
        }
        if let (Some((app_h, task_name, stage_name)), Some(ft_at)) =
            (live_telemetry, *first_token_at)
        {
            if is_first || (*streamed_chunks >= 2 && last_live_emit.elapsed().as_millis() >= 250) {
                *last_live_emit = Instant::now();
                let gen_secs = ft_at.elapsed().as_secs_f64().max(0.08);
                let live_tps = ((*streamed_chunks as f64 / gen_secs) * 10.0).round() / 10.0;
                let live_ms = (started.elapsed().as_millis() as u64).max(1);
                emit_ai_speed_telemetry(
                    app_h,
                    task_name,
                    stage_name,
                    model,
                    "Ollama Lokal",
                    Some(live_tps),
                    live_ms,
                    Some(*streamed_chunks),
                    None,
                );
            }
        }
    }

    if parsed.eval_count.is_some() {
        *eval_count = parsed.eval_count;
    }
    if parsed.eval_duration.is_some() {
        *eval_dur_ns = parsed.eval_duration;
    }
    if parsed.total_duration.is_some() {
        *total_dur_ns = parsed.total_duration;
    }
    Ok(parsed.done == Some(true))
}

pub async fn stream_ollama_endpoint(
    client: &reqwest::Client,
    endpoint: &str,
    payload: &serde_json::Value,
    model: &str,
    timeout_secs: Option<u64>,
    cancel: Option<&CancelToken>,
    live_telemetry: Option<(&AppHandle, &str, &str)>,
) -> Result<(String, String, OllamaStreamMetrics), String> {
    if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
        return Err("Proses Auto-Generate dibatalkan.".to_string());
    }
    let started = Instant::now();
    let mut first_token_at: Option<Instant> = None;
    let mut last_live_emit = Instant::now();
    let mut streamed_chunks: u64 = 0;

    if let Some((app_h, task_name, stage_name)) = live_telemetry {
        emit_ollama_wait_telemetry(app_h, task_name, stage_name, model, 1);
    }

    let url = format!("{OLLAMA_BASE_URL}{endpoint}");
    let mut req_builder = client.post(url).json(payload);
    if let Some(secs) = timeout_secs {
        req_builder = req_builder.timeout(Duration::from_secs(secs));
    }
    let send_fut = req_builder.send();
    tokio::pin!(send_fut);
    let mut heartbeat = tokio::time::interval(Duration::from_millis(850));
    heartbeat.tick().await;

    let resp = loop {
        if let Some(tok) = cancel {
            tokio::select! {
                _ = tok.cancelled() => {
                    return Err("Proses Auto-Generate dibatalkan.".to_string());
                }
                _ = heartbeat.tick() => {
                    if let Some((app_h, task_name, stage_name)) = live_telemetry {
                        emit_ollama_wait_telemetry(
                            app_h,
                            task_name,
                            stage_name,
                            model,
                            started.elapsed().as_millis() as u64,
                        );
                    }
                }
                res = &mut send_fut => {
                    break res.map_err(|e| format!("Koneksi ke Ollama ({model}) gagal: {e:?}"))?;
                }
            }
        } else {
            tokio::select! {
                _ = heartbeat.tick() => {
                    if let Some((app_h, task_name, stage_name)) = live_telemetry {
                        emit_ollama_wait_telemetry(
                            app_h,
                            task_name,
                            stage_name,
                            model,
                            started.elapsed().as_millis() as u64,
                        );
                    }
                }
                res = &mut send_fut => {
                    break res.map_err(|e| format!("Koneksi ke Ollama ({model}) gagal: {e:?}"))?;
                }
            }
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let err_txt = resp.text().await.unwrap_or_default();
        return Err(format!("Ollama ({model}) status {status}: {err_txt}"));
    }

    let mut stream = resp.bytes_stream();
    let mut line_buffer = String::new();
    let mut full_content = String::new();
    let mut full_thinking = String::new();
    let mut eval_count: Option<u64> = None;
    let mut eval_dur_ns: Option<u64> = None;
    let mut total_dur_ns: Option<u64> = None;

    loop {
        if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
            return Err("Proses Auto-Generate dibatalkan.".to_string());
        }
        let next_chunk = if let Some(tok) = cancel {
            tokio::select! {
                _ = tok.cancelled() => {
                    return Err("Proses Auto-Generate dibatalkan.".to_string());
                }
                _ = heartbeat.tick() => {
                    if first_token_at.is_none() {
                        if let Some((app_h, task_name, stage_name)) = live_telemetry {
                            emit_ollama_wait_telemetry(
                                app_h,
                                task_name,
                                stage_name,
                                model,
                                started.elapsed().as_millis() as u64,
                            );
                        }
                    }
                    continue;
                }
                item = stream.next() => item,
            }
        } else {
            tokio::select! {
                _ = heartbeat.tick() => {
                    if first_token_at.is_none() {
                        if let Some((app_h, task_name, stage_name)) = live_telemetry {
                            emit_ollama_wait_telemetry(
                                app_h,
                                task_name,
                                stage_name,
                                model,
                                started.elapsed().as_millis() as u64,
                            );
                        }
                    }
                    continue;
                }
                item = stream.next() => item,
            }
        };

        let Some(chunk_res) = next_chunk else {
            break;
        };
        let chunk = chunk_res.map_err(|e| format!("Stream error ({model}): {e:?}"))?;
        line_buffer.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(newline_idx) = line_buffer.find('\n') {
            let line = line_buffer[..newline_idx].trim().to_string();
            line_buffer = line_buffer[newline_idx + 1..].to_string();
            if line.is_empty() {
                continue;
            }
            if process_ollama_stream_line(
                &line,
                model,
                started,
                &mut first_token_at,
                &mut last_live_emit,
                &mut streamed_chunks,
                &mut full_content,
                &mut full_thinking,
                &mut eval_count,
                &mut eval_dur_ns,
                &mut total_dur_ns,
                live_telemetry,
            )? {
                let wall_ms = started.elapsed().as_millis() as u64;
                let tok_s = match (eval_count, eval_dur_ns) {
                    (Some(cnt), Some(ns)) if cnt > 0 && ns > 0 => {
                        Some(((cnt as f64 / (ns as f64 / 1_000_000_000.0)) * 10.0).round() / 10.0)
                    }
                    _ => None,
                };
                let latency_ms = total_dur_ns
                    .map(|ns| (ns / 1_000_000).max(1))
                    .unwrap_or_else(|| wall_ms.max(1));
                return Ok((
                    full_content,
                    full_thinking,
                    OllamaStreamMetrics {
                        tokens_per_sec: tok_s,
                        latency_ms,
                        eval_tokens: eval_count,
                    },
                ));
            }
        }
    }

    if !line_buffer.trim().is_empty() {
        let _ = process_ollama_stream_line(
            line_buffer.trim(),
            model,
            started,
            &mut first_token_at,
            &mut last_live_emit,
            &mut streamed_chunks,
            &mut full_content,
            &mut full_thinking,
            &mut eval_count,
            &mut eval_dur_ns,
            &mut total_dur_ns,
            live_telemetry,
        )?;
    }

    let wall_ms = started.elapsed().as_millis() as u64;
    let tok_s = match (eval_count, eval_dur_ns) {
        (Some(cnt), Some(ns)) if cnt > 0 && ns > 0 => {
            Some(((cnt as f64 / (ns as f64 / 1_000_000_000.0)) * 10.0).round() / 10.0)
        }
        _ => None,
    };
    let latency_ms = total_dur_ns
        .map(|ns| (ns / 1_000_000).max(1))
        .unwrap_or_else(|| wall_ms.max(1));
    Ok((
        full_content,
        full_thinking,
        OllamaStreamMetrics {
            tokens_per_sec: tok_s,
            latency_ms,
            eval_tokens: eval_count,
        },
    ))
}

async fn run_ollama_generate_streaming_with_metrics(
    client: &reqwest::Client,
    payload: &serde_json::Value,
    model: &str,
    cancel: Option<&CancelToken>,
    live_telemetry: Option<(&AppHandle, &str, &str)>,
) -> Result<(String, OllamaStreamMetrics), String> {
    let (content, thinking, metrics) = stream_ollama_endpoint(
        client,
        "/api/generate",
        payload,
        model,
        None,
        cancel,
        live_telemetry,
    )
    .await?;
    let chosen = if !content.trim().is_empty() {
        content
    } else if thinking.contains('{') && thinking.contains('}') {
        thinking
    } else {
        String::new()
    };
    Ok((chosen, metrics))
}

pub async fn run_ollama_chat_streaming_with_metrics(
    client: &reqwest::Client,
    payload: &serde_json::Value,
    model: &str,
    timeout_secs: u64,
    cancel: Option<&CancelToken>,
    live_telemetry: Option<(&AppHandle, &str, &str)>,
) -> Result<(String, String, OllamaStreamMetrics), String> {
    stream_ollama_endpoint(
        client,
        "/api/chat",
        payload,
        model,
        Some(timeout_secs),
        cancel,
        live_telemetry,
    )
    .await
}

pub async fn unload_model(client: &reqwest::Client, model: &str) {
    let trimmed = model.trim();
    if trimmed.is_empty() {
        return;
    }
    clear_ollama_model_warm(Some(trimmed));
    let payload = serde_json::json!({
        "model": trimmed,
        "prompt": "",
        "keep_alive": 0,
        "stream": false
    });
    let _ = client
        .post(format!("{OLLAMA_BASE_URL}/api/generate"))
        .timeout(Duration::from_secs(10))
        .json(&payload)
        .send()
        .await;
}

pub async fn unload_all_loaded_models() {
    clear_ollama_model_warm(None);
    let Ok(client) = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
    else {
        return;
    };
    let Ok(resp) = client
        .get(format!("{OLLAMA_BASE_URL}/api/ps"))
        .send()
        .await
    else {
        return;
    };
    if !resp.status().is_success() {
        return;
    }
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return;
    };
    let Some(models) = json.get("models").and_then(|v| v.as_array()) else {
        return;
    };
    for entry in models {
        let name = entry
            .get("name")
            .or_else(|| entry.get("model"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if !name.trim().is_empty() {
            unload_model(&client, name).await;
        }
    }
}

fn normalize_ollama_model_tag(name: &str) -> String {
    let lower = name.trim().to_lowercase();
    if lower.contains(':') {
        lower
    } else if !lower.is_empty() {
        format!("{lower}:latest")
    } else {
        lower
    }
}

pub async fn prepare_gpu_vram_for_model(target_model: &str) {
    let target_norm = normalize_ollama_model_tag(target_model);
    if target_norm.is_empty() {
        return;
    }
    let Ok(client) = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
    else {
        return;
    };
    let Ok(resp) = client
        .get(format!("{OLLAMA_BASE_URL}/api/ps"))
        .send()
        .await
    else {
        return;
    };
    if !resp.status().is_success() {
        return;
    }
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return;
    };
    let Some(models) = json.get("models").and_then(|v| v.as_array()) else {
        clear_ollama_model_warm(None);
        return;
    };
    let mut found_target = false;
    for entry in models {
        let name = entry
            .get("name")
            .or_else(|| entry.get("model"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let loaded_norm = normalize_ollama_model_tag(name);
        if loaded_norm == target_norm {
            found_target = true;
        } else if !loaded_norm.is_empty() {
            unload_model(&client, name).await;
        }
    }
    if found_target {
        set_ollama_model_warm(&target_norm);
    } else {
        clear_ollama_model_warm(None);
    }
}

pub fn is_openai_provider(cfg: Option<&OpenAiProviderConfig>) -> bool {
    let Some(c) = cfg else {
        return false;
    };
    c.provider.trim().eq_ignore_ascii_case("openai") && !c.base_url.trim().is_empty()
}

pub fn is_vision_openai(cfg: Option<&OpenAiProviderConfig>) -> bool {
    let Some(c) = cfg else {
        return false;
    };
    if c.base_url.trim().is_empty() {
        return false;
    }
    match c.vision_provider.as_deref().map(str::trim) {
        Some(vp) if !vp.is_empty() => vp.eq_ignore_ascii_case("openai"),
        _ => is_openai_provider(Some(c)),
    }
}

pub fn is_director_openai(cfg: Option<&OpenAiProviderConfig>) -> bool {
    let Some(c) = cfg else {
        return false;
    };
    if c.base_url.trim().is_empty() {
        return false;
    }
    match c.director_provider.as_deref().map(str::trim) {
        Some(dp) if !dp.is_empty() => dp.eq_ignore_ascii_case("openai"),
        _ => is_openai_provider(Some(c)),
    }
}

pub fn is_hybrid_single_local(cfg: Option<&OpenAiProviderConfig>) -> bool {
    is_vision_openai(cfg) != is_director_openai(cfg)
}

pub fn keep_alive_for_role(cfg: Option<&OpenAiProviderConfig>) -> &'static str {
    if is_hybrid_single_local(cfg) {
        "15m"
    } else {
        "5m"
    }
}

pub async fn prewarm_ollama_model(target_model: &str, keep_alive: &str) {
    let norm = normalize_ollama_model_tag(target_model);
    if norm.is_empty() {
        return;
    }
    prepare_gpu_vram_for_model(target_model).await;
    if is_ollama_model_warm(target_model) {
        return;
    }
    let Ok(client) = reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(120))
        .build()
    else {
        return;
    };
    let payload = serde_json::json!({
        "model": target_model,
        "keep_alive": keep_alive
    });
    if let Ok(resp) = client
        .post(format!("{OLLAMA_BASE_URL}/api/generate"))
        .json(&payload)
        .send()
        .await
    {
        if resp.status().is_success() {
            set_ollama_model_warm(&norm);
        }
    }
}

pub fn normalize_openai_base_url(raw: &str) -> String {
    let mut url = raw.trim().trim_end_matches('/').to_string();
    if url.is_empty() {
        return "http://localhost:20128/v1".to_string();
    }
    if url.ends_with("/chat/completions") {
        url = url
            .trim_end_matches("/chat/completions")
            .trim_end_matches('/')
            .to_string();
    } else if url.ends_with("/models") {
        url = url
            .trim_end_matches("/models")
            .trim_end_matches('/')
            .to_string();
    }
    let lower = url.to_lowercase();
    let has_version = lower.ends_with("/v1")
        || lower.ends_with("/v2")
        || lower.ends_with("/v3")
        || lower.ends_with("/v4")
        || lower.contains("/openai")
        || lower.contains("/v1beta");
    if has_version {
        url
    } else {
        format!("{url}/v1")
    }
}

pub fn build_openai_http_client(base_url: &str, timeout_secs: u64) -> Result<reqwest::Client, String> {
    let lower = base_url.to_lowercase();
    let is_local = lower.contains("://localhost")
        || lower.contains("://127.0.0.1")
        || lower.contains("://[::1]");
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout_secs));
    if is_local {
        builder = builder.no_proxy();
    }
    builder
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client OpenAI/Router: {e}"))
}

pub fn encode_image_data_url(image_path: &Path) -> Result<String, String> {
    let bytes = fs::read(image_path)
        .map_err(|e| format!("Gagal membaca gambar {:?}: {e}", image_path))?;
    let encoded = BASE64_STANDARD.encode(&bytes);
    let ext = image_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "image/jpeg",
    };
    Ok(format!("data:{mime};base64,{encoded}"))
}

fn extract_openai_message_text(val: &serde_json::Value) -> String {
    let content = val
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"));

    let Some(content_val) = content else {
        return String::new();
    };

    if let Some(s) = content_val.as_str() {
        return s.to_string();
    }
    if let Some(parts) = content_val.as_array() {
        let mut out = Vec::new();
        for p in parts {
            if let Some(t) = p.get("text").and_then(|v| v.as_str()) {
                out.push(t);
            }
        }
        return out.join("\n");
    }
    String::new()
}

pub async fn call_openai_chat_completion_with_schema(
    client: &reqwest::Client,
    cfg: &OpenAiProviderConfig,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    image_data_url: Option<&str>,
    temperature: f64,
    max_tokens: u32,
    want_json: bool,
    json_schema: Option<(&str, serde_json::Value)>,
    cancel: Option<&CancelToken>,
    live_telemetry: Option<(&AppHandle, &str, &str)>,
) -> Result<String, String> {
    if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
        return Err("Proses dibatalkan oleh pengguna.".to_string());
    }

    let base = normalize_openai_base_url(&cfg.base_url);
    let endpoint = format!("{base}/chat/completions");
    let api_key = cfg.api_key.trim();

    let mut messages = Vec::new();
    if !system_prompt.trim().is_empty() {
        messages.push(serde_json::json!({
            "role": "system",
            "content": system_prompt
        }));
    }
    if let Some(data_url) = image_data_url {
        messages.push(serde_json::json!({
            "role": "user",
            "content": [
                { "type": "text", "text": user_prompt },
                { "type": "image_url", "image_url": { "url": data_url } }
            ]
        }));
    } else {
        messages.push(serde_json::json!({
            "role": "user",
            "content": user_prompt
        }));
    }

    let mut formats: Vec<Option<serde_json::Value>> = Vec::new();
    if want_json {
        if let Some((schema_name, schema_body)) = json_schema {
            formats.push(Some(serde_json::json!({
                "type": "json_schema",
                "json_schema": {
                    "name": schema_name,
                    "strict": true,
                    "schema": schema_body
                }
            })));
        }
        formats.push(Some(serde_json::json!({ "type": "json_object" })));
        formats.push(None);
    } else {
        formats.push(None);
    }

    let mut last_err = String::new();

    for fmt_opt in formats {
        if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
            return Err("Proses dibatalkan oleh pengguna.".to_string());
        }
        let mut payload = serde_json::json!({
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": true
        });
        let has_format = fmt_opt.is_some();
        if let Some(fmt_val) = fmt_opt {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("response_format".to_string(), fmt_val);
            }
        }

        let started = Instant::now();
        if let Some((app_h, task_name, stage_name)) = live_telemetry {
            emit_ai_loading_telemetry(app_h, task_name, stage_name, model, "API Eksternal", 1);
        }

        let mut req = client.post(&endpoint).json(&payload);
        if !api_key.is_empty() {
            req = req.bearer_auth(api_key);
        }

        let send_fut = req.send();
        tokio::pin!(send_fut);
        let mut heartbeat = tokio::time::interval(Duration::from_millis(850));
        heartbeat.tick().await;

        let resp = loop {
            if let Some(tok) = cancel {
                tokio::select! {
                    _ = tok.cancelled() => return Err("Proses dibatalkan oleh pengguna.".to_string()),
                    _ = heartbeat.tick() => {
                        if let Some((app_h, task_name, stage_name)) = live_telemetry {
                            emit_ai_loading_telemetry(
                                app_h,
                                task_name,
                                stage_name,
                                model,
                                "API Eksternal",
                                started.elapsed().as_millis() as u64,
                            );
                        }
                    }
                    r = &mut send_fut => break r.map_err(|e| format!("Koneksi ke API OpenAI/Router ({model}) gagal: {e}"))?,
                }
            } else {
                tokio::select! {
                    _ = heartbeat.tick() => {
                        if let Some((app_h, task_name, stage_name)) = live_telemetry {
                            emit_ai_loading_telemetry(
                                app_h,
                                task_name,
                                stage_name,
                                model,
                                "API Eksternal",
                                started.elapsed().as_millis() as u64,
                            );
                        }
                    }
                    r = &mut send_fut => break r.map_err(|e| format!("Koneksi ke API OpenAI/Router ({model}) gagal: {e}"))?,
                }
            }
        };

        let status = resp.status();
        if !status.is_success() {
            let err_body = resp.text().await.unwrap_or_default();
            let short_err: String = err_body.chars().take(240).collect();
            if has_format && (status.as_u16() == 400 || status.as_u16() == 422) {
                last_err = format!("HTTP {status}: {short_err}");
                continue;
            }
            return Err(format!("API OpenAI/Router ({model}) error {status}: {short_err}"));
        }

        let is_sse = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|ct| ct.to_lowercase().contains("text/event-stream"))
            .unwrap_or(true);

        if !is_sse {
            let json_res = if let Some(tok) = cancel {
                tokio::select! {
                    _ = tok.cancelled() => return Err("Proses dibatalkan oleh pengguna.".to_string()),
                    j = resp.json::<serde_json::Value>() => j,
                }
            } else {
                resp.json::<serde_json::Value>().await
            };
            let val = json_res
                .map_err(|e| format!("Gagal membaca respon JSON API ({model}): {e}"))?;
            let wall_ms = (started.elapsed().as_millis() as u64).max(1);
            let completion_tokens = val
                .get("usage")
                .and_then(|u| u.get("completion_tokens"))
                .and_then(|t| t.as_u64());
            let tok_s = completion_tokens.and_then(|cnt| {
                if cnt > 0 {
                    Some(((cnt as f64 / (wall_ms as f64 / 1000.0).max(0.05)) * 10.0).round() / 10.0)
                } else {
                    None
                }
            });
            if let Some((app_h, task_name, stage_name)) = live_telemetry {
                emit_ai_speed_telemetry(
                    app_h,
                    task_name,
                    stage_name,
                    model,
                    "API Eksternal",
                    tok_s,
                    wall_ms,
                    completion_tokens,
                    None,
                );
            }
            let content = extract_openai_message_text(&val);
            if !content.trim().is_empty() {
                return Ok(content);
            }
            last_err = "Respon API kosong.".to_string();
            continue;
        }

        let mut stream = resp.bytes_stream();
        let mut line_buffer = String::new();
        let mut acc_content = String::new();
        let mut acc_reasoning = String::new();
        let mut first_token_at: Option<Instant> = None;
        let mut last_live_emit = Instant::now();
        let mut streamed_chunks: u64 = 0;
        let mut usage_completion_tokens: Option<u64> = None;

        loop {
            if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
                return Err("Proses dibatalkan oleh pengguna.".to_string());
            }
            let next_chunk = if let Some(tok) = cancel {
                tokio::select! {
                    _ = tok.cancelled() => return Err("Proses dibatalkan oleh pengguna.".to_string()),
                    _ = heartbeat.tick() => {
                        if first_token_at.is_none() {
                            if let Some((app_h, task_name, stage_name)) = live_telemetry {
                                emit_ai_loading_telemetry(
                                    app_h,
                                    task_name,
                                    stage_name,
                                    model,
                                    "API Eksternal",
                                    started.elapsed().as_millis() as u64,
                                );
                            }
                        }
                        continue;
                    }
                    item = stream.next() => item,
                }
            } else {
                tokio::select! {
                    _ = heartbeat.tick() => {
                        if first_token_at.is_none() {
                            if let Some((app_h, task_name, stage_name)) = live_telemetry {
                                emit_ai_loading_telemetry(
                                    app_h,
                                    task_name,
                                    stage_name,
                                    model,
                                    "API Eksternal",
                                    started.elapsed().as_millis() as u64,
                                );
                            }
                        }
                        continue;
                    }
                    item = stream.next() => item,
                }
            };

            let Some(chunk_res) = next_chunk else {
                break;
            };
            let chunk = chunk_res
                .map_err(|e| format!("Stream error API ({model}): {e}"))?;
            line_buffer.push_str(&String::from_utf8_lossy(&chunk));

            while let Some(nl) = line_buffer.find('\n') {
                let raw_line = line_buffer[..nl].trim().to_string();
                line_buffer = line_buffer[nl + 1..].to_string();
                if raw_line.is_empty() || raw_line.starts_with(':') {
                    continue;
                }
                let data_str = if let Some(rest) = raw_line.strip_prefix("data:") {
                    rest.trim()
                } else {
                    raw_line.as_str()
                };
                if data_str == "[DONE]" {
                    continue;
                }
                let Ok(ev) = serde_json::from_str::<serde_json::Value>(data_str) else {
                    continue;
                };
                if let Some(cnt) = ev
                    .get("usage")
                    .and_then(|u| u.get("completion_tokens"))
                    .and_then(|v| v.as_u64())
                {
                    usage_completion_tokens = Some(cnt);
                }
                if ev.get("choices").is_none() && ev.get("error").is_some() {
                    let msg = ev["error"]
                        .get("message")
                        .and_then(|m| m.as_str())
                        .unwrap_or("API error");
                    return Err(format!("API OpenAI/Router ({model}): {msg}"));
                }
                let delta = ev
                    .get("choices")
                    .and_then(|c| c.get(0))
                    .and_then(|c| c.get("delta"));
                if let Some(d) = delta {
                    let piece_c = d.get("content").and_then(|v| v.as_str()).unwrap_or("");
                    let piece_r = d
                        .get("reasoning_content")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    if !piece_c.is_empty() || !piece_r.is_empty() {
                        let is_first = first_token_at.is_none();
                        if is_first {
                            first_token_at = Some(Instant::now());
                        }
                        streamed_chunks += 1;
                        if !piece_c.is_empty() {
                            acc_content.push_str(piece_c);
                        }
                        if !piece_r.is_empty() {
                            acc_reasoning.push_str(piece_r);
                        }
                        if let (Some((app_h, task_name, stage_name)), Some(ft)) =
                            (live_telemetry, first_token_at)
                        {
                            if is_first
                                || (streamed_chunks >= 2
                                    && last_live_emit.elapsed().as_millis() >= 250)
                            {
                                last_live_emit = Instant::now();
                                let gen_secs = ft.elapsed().as_secs_f64().max(0.08);
                                let tok_est = usage_completion_tokens.unwrap_or(streamed_chunks);
                                let live_tps =
                                    ((tok_est as f64 / gen_secs) * 10.0).round() / 10.0;
                                emit_ai_speed_telemetry(
                                    app_h,
                                    task_name,
                                    stage_name,
                                    model,
                                    "API Eksternal",
                                    Some(live_tps),
                                    (started.elapsed().as_millis() as u64).max(1),
                                    Some(tok_est),
                                    None,
                                );
                            }
                        }
                    }
                } else {
                    let fallback_txt = extract_openai_message_text(&ev);
                    if !fallback_txt.trim().is_empty() && acc_content.is_empty() {
                        acc_content = fallback_txt;
                    }
                }
            }
        }

        if !line_buffer.trim().is_empty() && acc_content.is_empty() {
            if let Ok(ev) = serde_json::from_str::<serde_json::Value>(line_buffer.trim()) {
                if let Some(cnt) = ev
                    .get("usage")
                    .and_then(|u| u.get("completion_tokens"))
                    .and_then(|v| v.as_u64())
                {
                    usage_completion_tokens = Some(cnt);
                }
                let fallback_txt = extract_openai_message_text(&ev);
                if !fallback_txt.trim().is_empty() {
                    acc_content = fallback_txt;
                }
            }
        }

        let final_text = if !acc_content.trim().is_empty() {
            acc_content
        } else {
            acc_reasoning
        };

        if !final_text.trim().is_empty() {
            let wall_ms = (started.elapsed().as_millis() as u64).max(1);
            let final_tokens = usage_completion_tokens.or(if streamed_chunks > 0 {
                Some(streamed_chunks)
            } else {
                None
            });
            let final_tps = final_tokens.and_then(|cnt| {
                let gen_s = first_token_at
                    .map(|t| t.elapsed().as_secs_f64())
                    .unwrap_or(wall_ms as f64 / 1000.0)
                    .max(0.08);
                if cnt > 0 {
                    Some(((cnt as f64 / gen_s) * 10.0).round() / 10.0)
                } else {
                    None
                }
            });
            if let Some((app_h, task_name, stage_name)) = live_telemetry {
                emit_ai_speed_telemetry(
                    app_h,
                    task_name,
                    stage_name,
                    model,
                    "API Eksternal",
                    final_tps,
                    wall_ms,
                    final_tokens,
                    None,
                );
            }
            return Ok(final_text);
        }
        last_err = "Respon API kosong.".to_string();
    }

    Err(if last_err.is_empty() {
        format!("API OpenAI/Router ({model}) gagal mengembalikan hasil.")
    } else {
        last_err
    })
}

pub async fn call_openai_chat_completion(
    client: &reqwest::Client,
    cfg: &OpenAiProviderConfig,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    image_data_url: Option<&str>,
    temperature: f64,
    max_tokens: u32,
    want_json: bool,
    cancel: Option<&CancelToken>,
    live_telemetry: Option<(&AppHandle, &str, &str)>,
) -> Result<String, String> {
    call_openai_chat_completion_with_schema(
        client,
        cfg,
        model,
        system_prompt,
        user_prompt,
        image_data_url,
        temperature,
        max_tokens,
        want_json,
        None,
        cancel,
        live_telemetry,
    )
    .await
}

#[tauri::command]
pub async fn list_openai_models(
    base_url: String,
    api_key: Option<String>,
) -> Result<Vec<OpenAiModelInfo>, String> {
    let base = normalize_openai_base_url(&base_url);
    let client = build_openai_http_client(&base, 20)?;
    let endpoint = format!("{base}/models");
    let mut req = client.get(&endpoint);
    if let Some(key) = api_key {
        let trimmed = key.trim();
        if !trimmed.is_empty() {
            req = req.bearer_auth(trimmed);
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Gagal terhubung ke {endpoint}: {e}"))?;

    let status = resp.status();
    if !status.is_success() {
        let err_body = resp.text().await.unwrap_or_default();
        let short_err: String = err_body.chars().take(200).collect();
        return Err(format!("Server mengembalikan status {status}: {short_err}"));
    }

    let val = resp
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Respon /models bukan JSON valid: {e}"))?;

    let raw_arr = val
        .get("data")
        .and_then(|v| v.as_array())
        .or_else(|| val.get("models").and_then(|v| v.as_array()))
        .or_else(|| val.as_array())
        .ok_or_else(|| "Format daftar model tidak dikenali (tidak ada field data/models).".to_string())?;

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in raw_arr {
        let id = item
            .get("id")
            .or_else(|| item.get("name"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if id.is_empty() || !seen.insert(id.to_lowercase()) {
            continue;
        }
        let owned_by = item
            .get("owned_by")
            .or_else(|| item.get("provider"))
            .and_then(|v| v.as_str())
            .unwrap_or("openai-compatible")
            .trim()
            .to_string();
        out.push(OpenAiModelInfo { id, owned_by });
    }

    out.sort_by(|a, b| a.id.to_lowercase().cmp(&b.id.to_lowercase()));
    Ok(out)
}

pub async fn analyze_frame_vision(
    client: &reqwest::Client,
    model: &str,
    frame_path: &Path,
    director_rules: &str,
    unload_after: bool,
    ai_config: Option<&OpenAiProviderConfig>,
    cancel: Option<&CancelToken>,
    telemetry_app: Option<&AppHandle>,
) -> Result<VisionAnalysisResult, String> {
    let system_prompt = "You analyze video clips for 9:16 vertical short videos. The image may be a 3-panel sequence (Left=Start, Center=Mid, Right=End) of one video clip or a single frame. Evaluate motion stability, subject position, and shot framing. ONLY set is_usable=false for completely pitch-black screens, blank screens, or static text-only outro/end cards with no real scene. Keep is_usable=true and has_large_text=false for normal action, people, objects, food, gaming, travel, small subtitles, corner watermarks, UI/HUD, or signs. Set shot_type to CLOSEUP|MEDIUM|WIDE|ACTION, focus_x_pct (0=far left, 50=center, 100=far right) to keep the main subject centered in 9:16 crop, and visual_keywords as 3-5 short bilingual English+Indonesian keywords describing the scene. Reply strictly in JSON: {\"is_usable\":bool,\"has_large_text\":bool,\"visual_score\":1-10,\"hook_potential\":1-10,\"energy_score\":1-10,\"shot_type\":\"CLOSEUP|MEDIUM|WIDE|ACTION\",\"focus_x_pct\":0-100,\"visual_keywords\":[\"word1\",\"kata2\"],\"vibe_tag\":\"1-2 words\",\"action_description\":\"short 1 sentence\",\"suggested_role\":\"HOOK|BODY|OUTRO\",\"short_tag\":\"2 words\"}";
    let prompt = format!("Evaluate this clip under user rule: {director_rules}");

    let raw_text = if is_vision_openai(ai_config) {
        let cfg = ai_config.unwrap();
        let data_url = encode_image_data_url(frame_path)?;
        let vision_schema = serde_json::json!({
            "type": "object",
            "additionalProperties": false,
            "required": [
                "is_usable",
                "has_large_text",
                "visual_score",
                "hook_potential",
                "energy_score",
                "shot_type",
                "focus_x_pct",
                "visual_keywords",
                "vibe_tag",
                "action_description",
                "suggested_role",
                "short_tag"
            ],
            "properties": {
                "is_usable": { "type": "boolean" },
                "has_large_text": { "type": "boolean" },
                "visual_score": { "type": "number" },
                "hook_potential": { "type": "number" },
                "energy_score": { "type": "number" },
                "shot_type": { "type": "string" },
                "focus_x_pct": { "type": "number" },
                "visual_keywords": { "type": "array", "items": { "type": "string" } },
                "vibe_tag": { "type": "string" },
                "action_description": { "type": "string" },
                "suggested_role": { "type": "string" },
                "short_tag": { "type": "string" }
            }
        });
        let live_ctx = telemetry_app.map(|a| (a, "autocut", "Vision AI"));
        call_openai_chat_completion_with_schema(
            client,
            cfg,
            model,
            system_prompt,
            &prompt,
            Some(&data_url),
            0.15,
            800,
            true,
            Some(("vision_analysis", vision_schema)),
            cancel,
            live_ctx,
        )
        .await?
    } else {
        let bytes = fs::read(frame_path)
            .map_err(|e| format!("Gagal membaca frame {:?}: {e}", frame_path))?;
        let encoded_image = BASE64_STANDARD.encode(&bytes);

        let low_model = model.to_lowercase();
        let is_moondream = low_model.contains("moondream");
        let is_thinking_vision = low_model.contains("qwen3") || low_model.contains("deepseek-r1");
        let prompt_for_ollama = if is_thinking_vision {
            format!("{prompt}\n/no_think")
        } else {
            prompt.clone()
        };
        let vision_predict = if is_thinking_vision { 150 } else { 140 };

        let keep_alive_val = if unload_after {
            serde_json::json!(0)
        } else {
            serde_json::json!(keep_alive_for_role(ai_config))
        };

        let mut payload = serde_json::json!({
            "model": model,
            "system": system_prompt,
            "prompt": prompt_for_ollama,
            "images": [encoded_image],
            "stream": true,
            "keep_alive": keep_alive_val,
            "options": {
                "temperature": 0.15,
                "num_ctx": 2048,
                "num_predict": vision_predict
            }
        });

        if is_thinking_vision {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("think".to_string(), serde_json::json!(false));
            }
        }

        if !is_moondream {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("format".to_string(), serde_json::json!("json"));
            }
        }

        let live_ctx = telemetry_app.map(|a| (a, "autocut", "Vision AI"));
        let (txt, metrics) =
            run_ollama_generate_streaming_with_metrics(client, &payload, model, cancel, live_ctx)
                .await?;
        if let Some(app_h) = telemetry_app {
            emit_ai_speed_telemetry(
                app_h,
                "autocut",
                "Vision AI",
                model,
                "Ollama Lokal",
                metrics.tokens_per_sec,
                metrics.latency_ms,
                metrics.eval_tokens,
                None,
            );
        }
        txt
    };
    if let Some(json_slice) = extract_json_block(&raw_text) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(json_slice) {
            let visual_score = v
                .get("visual_score")
                .and_then(|x| x.as_f64())
                .unwrap_or(6.5)
                .clamp(1.0, 10.0);
            let hook_potential = v
                .get("hook_potential")
                .and_then(|x| x.as_f64())
                .unwrap_or(visual_score)
                .clamp(1.0, 10.0);
            let energy_score = v
                .get("energy_score")
                .and_then(|x| x.as_f64())
                .unwrap_or((visual_score * 0.65 + hook_potential * 0.35).clamp(1.0, 10.0))
                .clamp(1.0, 10.0);
            let vibe_tag = v
                .get("vibe_tag")
                .and_then(|x| x.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    if energy_score >= 7.5 {
                        "hype action".to_string()
                    } else if energy_score <= 4.5 {
                        "calm aesthetic".to_string()
                    } else {
                        "dynamic flow".to_string()
                    }
                });
            let action_description = v
                .get("action_description")
                .and_then(|x| x.as_str())
                .map(strip_thinking_artifacts)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Scene detected".to_string());
            let role_raw = v
                .get("suggested_role")
                .and_then(|x| x.as_str())
                .unwrap_or("BODY")
                .to_uppercase();
            let suggested_role = match role_raw.as_str() {
                "HOOK" | "BODY" | "OUTRO" => role_raw,
                _ => "BODY".to_string(),
            };
            let short_tag = v
                .get("short_tag")
                .and_then(|x| x.as_str())
                .map(strip_thinking_artifacts)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Visual Scene".to_string());
            let flagged_usable = v
                .get("is_usable")
                .and_then(|x| x.as_bool())
                .unwrap_or(true);
            let has_large_text = v
                .get("has_large_text")
                .and_then(|x| x.as_bool())
                .unwrap_or(false);
            let is_usable = (flagged_usable && !has_large_text)
                && (!is_logo_or_dark_text(&action_description) && !is_logo_or_dark_text(&short_tag));
            let shot_raw = v
                .get("shot_type")
                .and_then(|x| x.as_str())
                .unwrap_or("MEDIUM")
                .trim()
                .to_uppercase();
            let shot_type = match shot_raw.as_str() {
                "CLOSEUP" | "MEDIUM" | "WIDE" | "ACTION" => shot_raw,
                _ => "MEDIUM".to_string(),
            };
            let focus_x_pct = v
                .get("focus_x_pct")
                .and_then(|x| x.as_f64())
                .unwrap_or(50.0)
                .clamp(10.0, 90.0);
            let visual_keywords: Vec<String> = v
                .get("visual_keywords")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|it| it.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .take(6)
                        .collect()
                })
                .unwrap_or_default();

            return Ok(VisionAnalysisResult {
                visual_score,
                hook_potential,
                energy_score,
                vibe_tag,
                action_description,
                suggested_role,
                short_tag,
                is_usable,
                shot_type,
                focus_x_pct,
                visual_keywords,
            });
        }
    }

    Ok(parse_vision_fallback(&raw_text))
}

fn candidate_video_key(c: &SceneCandidateForDirector) -> &str {
    c.segment_id
        .split("__seg_")
        .next()
        .unwrap_or(c.video_name.as_str())
}

fn score_candidate_for_slot(
    cand: &SceneCandidateForDirector,
    slot: &AudioVibeSlot,
    prev_video_key: Option<&str>,
    prev_shot_type: Option<&str>,
    prev_start: Option<f64>,
    picked_ranges: &[(&str, f64, f64)],
    picked_tokens: &[HashSet<String>],
    video_pick_count: usize,
    has_unused_videos: bool,
    is_first: bool,
    is_last: bool,
    jitter: f64,
) -> f64 {
    let cand_vkey = candidate_video_key(cand);
    let energy_diff = (cand.energy_score - slot.target_energy_score).abs();
    let vibe_fit = 10.0 - energy_diff * 1.1;
    let luna_quality = cand.clip_score * 0.14;
    let mut score = vibe_fit + luna_quality + cand.visual_score * 0.35 + jitter;

    if has_unused_videos {
        if video_pick_count > 0 {
            score -= 40.0;
        } else {
            score += 6.0;
        }
    } else if video_pick_count > 0 {
        score -= (video_pick_count as f64) * 7.5;
    }

    if cand.signal_tags.iter().any(|t| t == "Topic Match") {
        score += 2.8;
    }

    if is_first || slot.vibe_mood.contains("Drop") || slot.vibe_mood.contains("Climax") {
        score += cand.hook_potential * 0.70;
        if cand
            .signal_tags
            .iter()
            .any(|t| t == "Strong Hook" || t == "Audio Peak" || t == "Motion Peak")
        {
            score += 1.6;
        }
    }
    if is_last && slot.vibe_mood.contains("Outro") {
        score += cand.visual_score * 0.35;
    }

    if !slot.voiceover_hint.trim().is_empty() {
        let vo_terms = extract_focus_terms(&slot.voiceover_hint);
        let cand_text = format!(
            "{} {} {} {}",
            cand.action_description,
            cand.short_tag,
            cand.vibe_tag,
            cand.visual_keywords.join(" ")
        );
        let vo_hits = count_focus_hits(&cand_text, &vo_terms, "");
        if vo_hits > 0 {
            score += 2.6 * (1.0 + vo_hits as f64).ln();
        }
    }

    if let Some(prev_st) = prev_shot_type {
        if !prev_st.is_empty() && !cand.shot_type.is_empty() {
            if prev_st == cand.shot_type {
                score -= 2.2;
            } else {
                score += 1.2;
            }
        }
    }

    let c_start = cand.source_start;
    let c_end = cand.source_start + cand.max_duration;
    for &(pv, ps, pe) in picked_ranges {
        if pv == cand_vkey && c_start < pe - 0.1 && ps < c_end - 0.1 {
            score -= 36.0;
            break;
        }
    }

    if !picked_tokens.is_empty() {
        let cand_toks = content_word_set(&format!("{} {}", cand.short_tag, cand.action_description));
        let max_jaccard = picked_tokens
            .iter()
            .map(|pt| jaccard_similarity(&cand_toks, pt))
            .fold(0.0_f64, f64::max);
        if max_jaccard > 0.45 {
            score -= max_jaccard * 10.0;
        }
    }

    if let Some(pv) = prev_video_key {
        if pv == cand_vkey {
            score -= 18.0;
            if let Some(ps) = prev_start {
                if cand.source_start > ps {
                    score -= 3.5;
                }
            }
        } else {
            score += 3.0;
            if let Some(ps) = prev_start {
                if (cand.source_start - ps).abs() > 2.5 {
                    score += 0.8;
                }
            }
        }
    }
    score
}

fn build_fallback_storyline(
    candidates: &[SceneCandidateForDirector],
    vibe_profile: &AudioVibeProfile,
) -> StorylinePlan {
    let slots = &vibe_profile.slots;
    if slots.is_empty() || candidates.is_empty() {
        return StorylinePlan {
            storyline_summary: format!("Alur klip per-video terkalibrasi selaras vibe audio: {}.", vibe_profile.overall_vibe),
            clips: Vec::new(),
        };
    }

    let mut pool = candidates.to_vec();
    pool.sort_by(|a, b| {
        b.clip_score
            .partial_cmp(&a.clip_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let all_video_keys: HashSet<&str> = pool.iter().map(candidate_video_key).collect();
    let total_videos = all_video_keys.len();
    let desired_count = slots.len().min(pool.len());
    let mut used = HashSet::new();
    let mut video_counts: HashMap<String, usize> = HashMap::new();
    let mut picks: Vec<StorylineClipPick> = Vec::with_capacity(desired_count);
    let mut picked_ranges: Vec<(&str, f64, f64)> = Vec::with_capacity(desired_count);
    let mut picked_tokens: Vec<HashSet<String>> = Vec::with_capacity(desired_count);
    let mut prev_video_key: Option<String> = None;
    let mut prev_shot_type: Option<String> = None;
    let mut prev_start: Option<f64> = None;

    for (idx, slot) in slots.iter().take(desired_count).enumerate() {
        let is_first = idx == 0;
        let is_last = idx + 1 == desired_count;
        let has_unused_videos = video_counts.len() < total_videos;

        let mut scored: Vec<(usize, f64)> = pool
            .iter()
            .enumerate()
            .filter(|(_, c)| !used.contains(&c.segment_id))
            .map(|(i, c)| {
                let vk = candidate_video_key(c);
                let vc = video_counts.get(vk).copied().unwrap_or(0);
                let jitter = (next_random_unit() - 0.5) * 0.5;
                let s = score_candidate_for_slot(
                    c,
                    slot,
                    prev_video_key.as_deref(),
                    prev_shot_type.as_deref(),
                    prev_start,
                    &picked_ranges,
                    &picked_tokens,
                    vc,
                    has_unused_videos,
                    is_first,
                    is_last,
                    jitter,
                );
                (i, s)
            })
            .collect();

        scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

        if let Some(&(best_i, _)) = scored.first() {
            let cand = &pool[best_i];
            let vk = candidate_video_key(cand).to_string();
            used.insert(cand.segment_id.clone());
            *video_counts.entry(vk.clone()).or_insert(0) += 1;
            picked_ranges.push((
                candidate_video_key(cand),
                cand.source_start,
                cand.source_start + cand.max_duration,
            ));
            picked_tokens.push(content_word_set(&format!(
                "{} {}",
                cand.short_tag, cand.action_description
            )));
            prev_video_key = Some(vk);
            prev_shot_type = Some(cand.shot_type.clone());
            prev_start = Some(cand.source_start);
            let role = if is_first {
                "HOOK"
            } else if is_last && desired_count >= 3 {
                "OUTRO"
            } else {
                "BODY"
            };
            picks.push(StorylineClipPick {
                segment_id: cand.segment_id.clone(),
                role: role.to_string(),
                label: cand.short_tag.clone(),
                target_duration: slot.duration.clamp(1.0, cand.max_duration.max(1.0)),
            });
        }
    }

    StorylinePlan {
        storyline_summary: format!(
            "Alur cut per-video ({} sumber) selaras vibe audio ({:.0} BPM · {}).",
            total_videos, vibe_profile.estimated_bpm, vibe_profile.tempo_class
        ),
        clips: picks,
    }
}

fn refine_picks_with_vibe(
    mut picks: Vec<StorylineClipPick>,
    cand_map: &HashMap<&str, &SceneCandidateForDirector>,
    candidates: &[SceneCandidateForDirector],
    vibe_profile: &AudioVibeProfile,
) -> Vec<StorylineClipPick> {
    if picks.is_empty() || vibe_profile.slots.is_empty() {
        return picks;
    }

    let mut used: HashSet<String> = picks.iter().map(|p| p.segment_id.clone()).collect();
    let mut video_counts: HashMap<String, usize> = HashMap::new();
    for p in &picks {
        if let Some(c) = cand_map.get(p.segment_id.as_str()) {
            *video_counts
                .entry(candidate_video_key(c).to_string())
                .or_insert(0) += 1;
        }
    }

    let mut unique_keys: Vec<String> = Vec::new();
    for c in candidates {
        let vk = candidate_video_key(c).to_string();
        if !unique_keys.contains(&vk) {
            unique_keys.push(vk);
        }
    }
    let total_videos = unique_keys.len();

    let mut picked_ranges: Vec<(&str, f64, f64)> = picks
        .iter()
        .filter_map(|p| cand_map.get(p.segment_id.as_str()).copied())
        .map(|c| {
            (
                candidate_video_key(c),
                c.source_start,
                c.source_start + c.max_duration,
            )
        })
        .collect();
    let mut picked_tokens: Vec<HashSet<String>> = picks
        .iter()
        .filter_map(|p| cand_map.get(p.segment_id.as_str()).copied())
        .map(|c| content_word_set(&format!("{} {}", c.short_tag, c.action_description)))
        .collect();

    if picks.len() < vibe_profile.slots.len() && used.len() < candidates.len() {
        let mut extras: Vec<&SceneCandidateForDirector> = candidates
            .iter()
            .filter(|c| !used.contains(&c.segment_id))
            .collect();
        extras.sort_by(|a, b| {
            b.clip_score
                .partial_cmp(&a.clip_score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        for slot_idx in picks.len()..vibe_profile.slots.len() {
            if extras.is_empty() {
                break;
            }
            let slot = &vibe_profile.slots[slot_idx];
            let prev_cand = picks
                .last()
                .and_then(|p| cand_map.get(p.segment_id.as_str()).copied());
            let has_unused = video_counts.len() < total_videos;
            let mut best_pos = 0usize;
            let mut best_val = f64::NEG_INFINITY;
            for (ei, cand) in extras.iter().enumerate() {
                let vk = candidate_video_key(cand);
                let vc = video_counts.get(vk).copied().unwrap_or(0);
                let jitter = (next_random_unit() - 0.5) * 0.5;
                let s = score_candidate_for_slot(
                    cand,
                    slot,
                    prev_cand.map(candidate_video_key),
                    prev_cand.map(|p| p.shot_type.as_str()),
                    prev_cand.map(|p| p.source_start),
                    &picked_ranges,
                    &picked_tokens,
                    vc,
                    has_unused,
                    false,
                    slot_idx + 1 == vibe_profile.slots.len(),
                    jitter,
                );
                if s > best_val {
                    best_val = s;
                    best_pos = ei;
                }
            }
            let chosen = extras.remove(best_pos);
            let vk = candidate_video_key(chosen).to_string();
            used.insert(chosen.segment_id.clone());
            *video_counts.entry(vk).or_insert(0) += 1;
            picked_ranges.push((
                candidate_video_key(chosen),
                chosen.source_start,
                chosen.source_start + chosen.max_duration,
            ));
            picked_tokens.push(content_word_set(&format!(
                "{} {}",
                chosen.short_tag, chosen.action_description
            )));
            picks.push(StorylineClipPick {
                segment_id: chosen.segment_id.clone(),
                role: "BODY".to_string(),
                label: chosen.short_tag.clone(),
                target_duration: slot.duration.clamp(1.0, chosen.max_duration.max(1.0)),
            });
        }
    }

    for missing_vk in &unique_keys {
        if video_counts.get(missing_vk).copied().unwrap_or(0) > 0 {
            continue;
        }
        let Some(best_cand) = candidates
            .iter()
            .filter(|c| candidate_video_key(c) == missing_vk.as_str() && !used.contains(&c.segment_id))
            .max_by(|a, b| {
                a.clip_score
                    .partial_cmp(&b.clip_score)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
        else {
            continue;
        };

        let mut replace_idx: Option<usize> = None;
        let mut best_replace_priority = f64::NEG_INFINITY;
        for (pi, p) in picks.iter().enumerate() {
            let Some(cur_cand) = cand_map.get(p.segment_id.as_str()).copied() else {
                continue;
            };
            let cur_vk = candidate_video_key(cur_cand);
            let cur_cnt = video_counts.get(cur_vk).copied().unwrap_or(1);
            if cur_cnt >= 2 {
                let mid_bonus = if pi > 0 && pi + 1 < picks.len() { 50.0 } else { 0.0 };
                let priority = (cur_cnt as f64) * 20.0 + mid_bonus - cur_cand.clip_score;
                if priority > best_replace_priority {
                    best_replace_priority = priority;
                    replace_idx = Some(pi);
                }
            }
        }

        if let Some(ri) = replace_idx {
            let old_id = picks[ri].segment_id.clone();
            if let Some(old_cand) = cand_map.get(old_id.as_str()).copied() {
                let old_vk = candidate_video_key(old_cand);
                if let Some(cnt) = video_counts.get_mut(old_vk) {
                    *cnt = cnt.saturating_sub(1);
                }
            }
            used.remove(&old_id);
            used.insert(best_cand.segment_id.clone());
            *video_counts.entry(missing_vk.clone()).or_insert(0) += 1;
            let slot_dur = vibe_profile
                .slots
                .get(ri.min(vibe_profile.slots.len().saturating_sub(1)))
                .map(|s| s.duration)
                .unwrap_or(2.2);
            picks[ri] = StorylineClipPick {
                segment_id: best_cand.segment_id.clone(),
                role: if ri == 0 {
                    "HOOK".to_string()
                } else if ri + 1 == picks.len() && picks.len() >= 3 {
                    "OUTRO".to_string()
                } else {
                    "BODY".to_string()
                },
                label: best_cand.short_tag.clone(),
                target_duration: slot_dur.clamp(0.85, best_cand.max_duration.max(0.85)),
            };
        } else if (picks.len() + 1) as f64 * 0.85 <= vibe_profile.audio_duration {
            let insert_pos = if picks.len() >= 2 {
                picks.len() / 2
            } else {
                picks.len()
            };
            let slot_dur = vibe_profile
                .slots
                .get(insert_pos.min(vibe_profile.slots.len().saturating_sub(1)))
                .map(|s| s.duration)
                .unwrap_or(2.2);
            used.insert(best_cand.segment_id.clone());
            *video_counts.entry(missing_vk.clone()).or_insert(0) += 1;
            picks.insert(
                insert_pos,
                StorylineClipPick {
                    segment_id: best_cand.segment_id.clone(),
                    role: "BODY".to_string(),
                    label: best_cand.short_tag.clone(),
                    target_duration: slot_dur.clamp(0.85, best_cand.max_duration.max(0.85)),
                },
            );
        }
    }

    if picks.len() >= 4 {
        let mid_end = picks.len() - 1;
        for i in 1..mid_end {
            let prev_vid = cand_map
                .get(picks[i - 1].segment_id.as_str())
                .map(|c| candidate_video_key(c));
            let cur_vid = cand_map
                .get(picks[i].segment_id.as_str())
                .map(|c| candidate_video_key(c));
            if prev_vid == cur_vid {
                let mut best_swap: Option<usize> = None;
                let mut best_vibe = f64::NEG_INFINITY;
                let slot = &vibe_profile.slots[i.min(vibe_profile.slots.len() - 1)];
                for j in (i + 1)..mid_end {
                    if let Some(cj) = cand_map.get(picks[j].segment_id.as_str()) {
                        if Some(candidate_video_key(cj)) != prev_vid {
                            let fit = -(cj.energy_score - slot.target_energy_score).abs()
                                + cj.clip_score * 0.05;
                            if fit > best_vibe {
                                best_vibe = fit;
                                best_swap = Some(j);
                            }
                        }
                    }
                }
                if let Some(swap_idx) = best_swap {
                    picks.swap(i, swap_idx);
                }
            }
        }
    }

    let slot_count = vibe_profile.slots.len();
    for (idx, pick) in picks.iter_mut().enumerate() {
        let slot = &vibe_profile.slots[idx.min(slot_count - 1)];
        if let Some(cand) = cand_map.get(pick.segment_id.as_str()) {
            let blended = pick.target_duration * 0.35 + slot.duration * 0.65;
            pick.target_duration = blended.clamp(0.9, cand.max_duration.max(0.9));
        }
    }

    if let Some(first) = picks.first_mut() {
        first.role = "HOOK".to_string();
    }
    let plen = picks.len();
    for (idx, pick) in picks.iter_mut().enumerate() {
        if idx > 0 && idx + 1 < plen {
            pick.role = "BODY".to_string();
        }
    }
    if plen >= 3 {
        if let Some(last) = picks.last_mut() {
            last.role = "OUTRO".to_string();
        }
    }

    picks
}

pub async fn generate_storyline_json(
    client: &reqwest::Client,
    model: &str,
    candidates: &[SceneCandidateForDirector],
    vibe_profile: &AudioVibeProfile,
    director_rules: &str,
    unload_after: bool,
    ai_config: Option<&OpenAiProviderConfig>,
    cancel: Option<&CancelToken>,
    telemetry_app: Option<&AppHandle>,
) -> Result<StorylinePlan, String> {
    if candidates.is_empty() {
        return Err("Tidak ada segmen adegan yang tersedia untuk disusun.".to_string());
    }

    let mut by_video: HashMap<&str, Vec<SceneCandidateForDirector>> = HashMap::new();
    for c in candidates {
        by_video
            .entry(candidate_video_key(c))
            .or_default()
            .push(c.clone());
    }
    let mut ranked_candidates: Vec<SceneCandidateForDirector> = Vec::new();
    let mut picked_seg_ids: HashSet<String> = HashSet::new();
    for list in by_video.values_mut() {
        list.sort_by(|a, b| {
            b.clip_score
                .partial_cmp(&a.clip_score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        for item in list.iter().take(3) {
            if picked_seg_ids.insert(item.segment_id.clone()) {
                ranked_candidates.push(item.clone());
            }
        }
    }
    let candidate_cap = (by_video.len() * 3).clamp(18, 28);
    let mut rest: Vec<SceneCandidateForDirector> = candidates
        .iter()
        .filter(|c| !picked_seg_ids.contains(&c.segment_id))
        .cloned()
        .collect();
    rest.sort_by(|a, b| {
        b.clip_score
            .partial_cmp(&a.clip_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    for item in rest {
        if ranked_candidates.len() >= candidate_cap {
            break;
        }
        ranked_candidates.push(item);
    }

    let mut alias_to_cand: HashMap<String, &SceneCandidateForDirector> =
        HashMap::with_capacity(ranked_candidates.len());
    let compact_candidates: Vec<serde_json::Value> = ranked_candidates
        .iter()
        .enumerate()
        .map(|(idx, c)| {
            let alias = idx.to_string();
            alias_to_cand.insert(alias.clone(), c);
            let short_desc: String = c.action_description.chars().take(54).collect();
            let short_kw: Vec<&String> = c.visual_keywords.iter().take(3).collect();
            serde_json::json!({
                "id": alias,
                "vid": c.video_name,
                "dur": (c.max_duration * 10.0).round() / 10.0,
                "score": c.clip_score.round(),
                "signals": c.signal_tags,
                "vis": (c.visual_score * 10.0).round() / 10.0,
                "hook": (c.hook_potential * 10.0).round() / 10.0,
                "eng": (c.energy_score * 10.0).round() / 10.0,
                "shot": c.shot_type,
                "kw": short_kw,
                "vibe": c.vibe_tag,
                "role": c.suggested_role,
                "desc": short_desc
            })
        })
        .collect();

    let candidates_json = serde_json::to_string(&compact_candidates)
        .map_err(|e| format!("Gagal serialisasi kandidat adegan: {e}"))?;

    let slots_blueprint: String = vibe_profile
        .slots
        .iter()
        .map(|s| {
            let vo_part = if s.voiceover_hint.trim().is_empty() {
                String::new()
            } else {
                format!(" | VO: \"{}\"", s.voiceover_hint.trim())
            };
            format!(
                "- Slot {}: [{:.1}s-{:.1}s] ({:.2}s) | Vibe: {} | Target Energy: {:.1}/10{}",
                s.slot_index + 1,
                s.timeline_start,
                s.timeline_end,
                s.duration,
                s.vibe_mood,
                s.target_energy_score,
                vo_part
            )
        })
        .collect::<Vec<_>>()
        .join("\n");

    let recommended_clips = vibe_profile.recommended_clips.clamp(3, candidates.len().min(48));
    let audio_duration = vibe_profile.audio_duration;

    let system_prompt = "You are a senior Head Editor AI for 9:16 vertical shorts. Return ONLY valid JSON with key \"storyline_summary\" (concise Indonesian summary) and array \"clips\" containing objects {\"segment_id\",\"role\":\"HOOK|BODY|OUTRO\",\"label\":\"2-3 words\",\"target_duration\":number}. Rules: supply clips matching ALL requested Slots 1..N so no single clip has to stretch past its \"dur\" or freeze, include at least ONE clip from EVERY distinct source \"vid\" so no source video is wasted, NEVER place two consecutive clips from the same \"vid\", vary consecutive \"shot\" framing (CLOSEUP/MEDIUM/WIDE/ACTION) for visual rhythm, match each slot \"VO\" narration topic to candidate \"kw\"/\"desc\", prioritize high \"score\" (0-100) and \"signals\", Slot 1 MUST be HOOK, final slot OUTRO, middle slots BODY.";

    let prompt = format!(
        "Target duration: {audio_duration:.2}s. Overall Audio Vibe: {} (~{:.0} BPM, {}).\n\
        User rules: \"{director_rules}\"\n\
        Slots 1..{recommended_clips}:\n{slots_blueprint}\n\n\
        Candidates (use exact \"id\" as \"segment_id\", do not exceed \"dur\"):\n{candidates_json}",
        vibe_profile.overall_vibe,
        vibe_profile.estimated_bpm,
        vibe_profile.tempo_class
    );

    let raw_text = if is_director_openai(ai_config) {
        let cfg = ai_config.unwrap();
        let storyline_schema = serde_json::json!({
            "type": "object",
            "additionalProperties": false,
            "required": ["storyline_summary", "clips"],
            "properties": {
                "storyline_summary": { "type": "string" },
                "clips": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["segment_id", "role", "label", "target_duration"],
                        "properties": {
                            "segment_id": { "type": "string" },
                            "role": { "type": "string" },
                            "label": { "type": "string" },
                            "target_duration": { "type": "number" }
                        }
                    }
                }
            }
        });
        let live_ctx = telemetry_app.map(|a| (a, "autocut", "Director AI"));
        match call_openai_chat_completion_with_schema(
            client,
            cfg,
            model,
            system_prompt,
            &prompt,
            None,
            0.45,
            1600,
            true,
            Some(("storyline_plan", storyline_schema)),
            cancel,
            live_ctx,
        )
        .await
        {
            Ok(t) => t,
            Err(err) => {
                if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
                    return Err(err);
                }
                return Ok(build_fallback_storyline(&ranked_candidates, vibe_profile));
            }
        }
    } else {
        let keep_alive_val = if unload_after {
            serde_json::json!(0)
        } else {
            serde_json::json!(keep_alive_for_role(ai_config))
        };

        let low_dir = model.to_lowercase();
        let is_thinking_dir = low_dir.contains("deepseek-r1") || low_dir.contains("qwen3");
        let dir_predict = ((recommended_clips as u64) * 34 + 320).clamp(550, 1050);

        let mut payload = serde_json::json!({
            "model": model,
            "system": system_prompt,
            "prompt": prompt,
            "format": "json",
            "stream": true,
            "keep_alive": keep_alive_val,
            "options": {
                "temperature": 0.45,
                "num_ctx": 2048,
                "num_predict": dir_predict
            }
        });
        if is_thinking_dir {
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("think".to_string(), serde_json::json!(false));
            }
        }

        let live_ctx = telemetry_app.map(|a| (a, "autocut", "Director AI"));
        match run_ollama_generate_streaming_with_metrics(client, &payload, model, cancel, live_ctx).await {
            Ok((t, metrics)) => {
                if let Some(app_h) = telemetry_app {
                    emit_ai_speed_telemetry(
                        app_h,
                        "autocut",
                        "Director AI",
                        model,
                        "Ollama Lokal",
                        metrics.tokens_per_sec,
                        metrics.latency_ms,
                        metrics.eval_tokens,
                        None,
                    );
                }
                t
            }
            Err(err) => {
                if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
                    return Err(err);
                }
                return Ok(build_fallback_storyline(&ranked_candidates, vibe_profile));
            }
        }
    };

    let Some(json_slice) = extract_json_block(&raw_text) else {
        return Ok(build_fallback_storyline(&ranked_candidates, vibe_profile));
    };

    let Ok(v) = serde_json::from_str::<serde_json::Value>(json_slice) else {
        return Ok(build_fallback_storyline(&ranked_candidates, vibe_profile));
    };

    let cand_map: HashMap<&str, &SceneCandidateForDirector> = candidates
        .iter()
        .map(|c| (c.segment_id.as_str(), c))
        .collect();

    let summary = v
        .get("storyline_summary")
        .and_then(|s| s.as_str())
        .map(strip_thinking_artifacts)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            format!(
                "Alur dinamis disusun AI Director mengikuti vibe audio ({:.0} BPM).",
                vibe_profile.estimated_bpm
            )
        });

    let mut used = HashSet::new();
    let mut valid_picks: Vec<StorylineClipPick> = Vec::new();

    if let Some(arr) = v.get("clips").and_then(|c| c.as_array()) {
        for (idx, item) in arr.iter().enumerate() {
            let Some(seg_raw) = item
                .get("segment_id")
                .or_else(|| item.get("id"))
                .and_then(|s| s.as_str())
                .map(str::trim)
            else {
                continue;
            };
            let Some(&cand) = alias_to_cand
                .get(seg_raw)
                .or_else(|| cand_map.get(seg_raw))
            else {
                continue;
            };
            if !used.insert(cand.segment_id.clone()) {
                continue;
            }
            let role_raw = item
                .get("role")
                .and_then(|s| s.as_str())
                .unwrap_or(if idx == 0 { "HOOK" } else { "BODY" })
                .to_uppercase();
            let role = match role_raw.as_str() {
                "HOOK" | "BODY" | "OUTRO" => role_raw,
                _ => {
                    if idx == 0 {
                        "HOOK".to_string()
                    } else {
                        "BODY".to_string()
                    }
                }
            };
            let label = item
                .get("label")
                .and_then(|s| s.as_str())
                .map(strip_thinking_artifacts)
                .filter(|s| !s.is_empty() && s.len() <= 48)
                .unwrap_or_else(|| cand.short_tag.clone());
            let target_duration = item
                .get("target_duration")
                .and_then(|d| d.as_f64())
                .unwrap_or(
                    vibe_profile
                        .slots
                        .get(idx)
                        .map(|s| s.duration)
                        .unwrap_or(2.8),
                )
                .clamp(0.85, cand.max_duration.max(0.85));

            valid_picks.push(StorylineClipPick {
                segment_id: cand.segment_id.clone(),
                role,
                label,
                target_duration,
            });
        }
    }

    if valid_picks.is_empty() {
        return Ok(build_fallback_storyline(&ranked_candidates, vibe_profile));
    }

    let refined = refine_picks_with_vibe(valid_picks, &cand_map, &ranked_candidates, vibe_profile);

    Ok(StorylinePlan {
        storyline_summary: summary,
        clips: refined,
    })
}

pub async fn proofread_subtitle_cues_with_ai(
    cues: &[(usize, String)],
    director_model: &str,
    director_rules: &str,
    ai_config: Option<&OpenAiProviderConfig>,
    cancel: Option<&CancelToken>,
    telemetry_app: Option<&AppHandle>,
) -> HashMap<usize, String> {
    let mut updates = HashMap::new();
    if cues.is_empty() || director_model.trim().is_empty() {
        return updates;
    }

    let use_openai = is_director_openai(ai_config);
    if !use_openai && !is_ollama_api_online().await {
        return updates;
    }

    let client = if use_openai {
        let base = normalize_openai_base_url(&ai_config.unwrap().base_url);
        match build_openai_http_client(&base, 45) {
            Ok(c) => c,
            Err(_) => return updates,
        }
    } else {
        match reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(45))
            .build()
        {
            Ok(c) => c,
            Err(_) => return updates,
        }
    };

    let rules_ctx = if director_rules.trim().is_empty() {
        String::new()
    } else {
        format!("\nTopic/Context terms: {}", director_rules.trim())
    };
    let system_prompt = "You are a bilingual Indonesian+English Whisper transcript proofreader. Fix ONLY obvious speech-to-text spelling mistakes, proper nouns (places, people, brands, foods), and natural capitalization/punctuation. Do NOT translate, paraphrase, add, or remove phrases. Keep the exact same cue idx. Reply ONLY valid JSON: {\"items\":[{\"idx\":0,\"text\":\"corrected line\"}]}";

    for chunk in cues.chunks(36) {
        if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
            break;
        }
        let chunk_items: Vec<serde_json::Value> = chunk
            .iter()
            .map(|(idx, text)| serde_json::json!({ "idx": idx, "text": text }))
            .collect();
        let prompt = format!(
            "Proofread these speech cues in context:{rules_ctx}\n{}",
            serde_json::to_string(&chunk_items).unwrap_or_default()
        );

        let raw_opt = if use_openai {
            let cfg = ai_config.unwrap();
            let schema = serde_json::json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["items"],
                "properties": {
                    "items": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": false,
                            "required": ["idx", "text"],
                            "properties": {
                                "idx": { "type": "integer" },
                                "text": { "type": "string" }
                            }
                        }
                    }
                }
            });
            let live_ctx = telemetry_app.map(|a| (a, "subtitle", "AI Proofread"));
            call_openai_chat_completion_with_schema(
                &client,
                cfg,
                director_model,
                system_prompt,
                &prompt,
                None,
                0.1,
                1200,
                true,
                Some(("subtitle_proofread", schema)),
                cancel,
                live_ctx,
            )
            .await
            .ok()
        } else {
            let low_pf = director_model.to_lowercase();
            let is_thinking_pf = low_pf.contains("deepseek-r1") || low_pf.contains("qwen3");
            let mut payload = serde_json::json!({
                "model": director_model,
                "system": system_prompt,
                "prompt": prompt,
                "format": "json",
                "stream": true,
                "keep_alive": keep_alive_for_role(ai_config),
                "options": {
                    "temperature": 0.1,
                    "num_ctx": 2048,
                    "num_predict": 520
                }
            });
            if is_thinking_pf {
                if let Some(obj) = payload.as_object_mut() {
                    obj.insert("think".to_string(), serde_json::json!(false));
                }
            }
            prepare_gpu_vram_for_model(director_model).await;
            let live_ctx = telemetry_app.map(|a| (a, "subtitle", "AI Proofread"));
            match run_ollama_generate_streaming_with_metrics(
                &client,
                &payload,
                director_model,
                cancel,
                live_ctx,
            )
            .await
            {
                Ok((txt, metrics)) => {
                    if let Some(app_h) = telemetry_app {
                        emit_ai_speed_telemetry(
                            app_h,
                            "subtitle",
                            "AI Proofread",
                            director_model,
                            "Ollama Lokal",
                            metrics.tokens_per_sec,
                            metrics.latency_ms,
                            metrics.eval_tokens,
                            None,
                        );
                    }
                    Some(txt)
                }
                Err(_) => {
                    if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
                        return updates;
                    }
                    None
                }
            }
        };

        if let Some(raw) = raw_opt {
            if let Some(block) = extract_json_block(&raw) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(block) {
                    if let Some(arr) = val.get("items").and_then(|v| v.as_array()) {
                        for item in arr {
                            let Some(idx) = item.get("idx").and_then(|v| v.as_u64()).map(|n| n as usize) else {
                                continue;
                            };
                            let Some(fixed) = item.get("text").and_then(|v| v.as_str()) else {
                                continue;
                            };
                            let cleaned = fixed.trim();
                            if !cleaned.is_empty() {
                                updates.insert(idx, cleaned.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    updates
}
