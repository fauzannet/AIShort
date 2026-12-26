use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use sysinfo::System;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub const OLLAMA_BASE_URL: &str = "http://127.0.0.1:11434";

static SHARED_LOCAL_HTTP: OnceLock<reqwest::Client> = OnceLock::new();
static SHARED_REMOTE_HTTP: OnceLock<reqwest::Client> = OnceLock::new();
static SHARED_BROWSER_HTTP: OnceLock<reqwest::Client> = OnceLock::new();
static SHARED_HTTP1_DOWNLOAD: OnceLock<reqwest::Client> = OnceLock::new();

pub fn shared_local_http_client() -> &'static reqwest::Client {
    SHARED_LOCAL_HTTP.get_or_init(|| {
        reqwest::Client::builder()
            .no_proxy()
            .tcp_nodelay(true)
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(8)
            .connect_timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

pub fn shared_remote_http_client() -> &'static reqwest::Client {
    SHARED_REMOTE_HTTP.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("AIShort/1.4")
            .tcp_nodelay(true)
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(8)
            .connect_timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

pub fn shared_browser_http_client() -> &'static reqwest::Client {
    SHARED_BROWSER_HTTP.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
            .tcp_nodelay(true)
            .pool_idle_timeout(Duration::from_secs(60))
            .pool_max_idle_per_host(8)
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(6))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

pub fn shared_http1_download_client() -> &'static reqwest::Client {
    SHARED_HTTP1_DOWNLOAD.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("AIShort-Updater/1.4")
            .http1_only()
            .tcp_nodelay(true)
            .pool_idle_timeout(Duration::from_secs(60))
            .pool_max_idle_per_host(8)
            .connect_timeout(Duration::from_secs(12))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

pub struct AppState {
    pub ollama_child: Mutex<Option<Child>>,
    pub ffmpeg_path: Mutex<Option<PathBuf>>,
    pub ffprobe_path: Mutex<Option<PathBuf>>,
    pub ollama_path: Mutex<Option<PathBuf>>,
    pub storage_dir: Mutex<Option<PathBuf>>,
    pub selected_encoder: Mutex<String>,
    pub encoder_badge: Mutex<String>,
    pub cancel_auto_cut: Arc<AtomicBool>,
    pub cancel_subtitles: Arc<AtomicBool>,
    pub cancel_visual_sfx: Arc<AtomicBool>,
    pub cancel_export: Arc<AtomicBool>,
    pub cancel_render_cache: Arc<AtomicBool>,
    pub cancel_setup: Arc<AtomicBool>,
    pub active_model_pulls: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    pub cancel_all_gen: Arc<AtomicU64>,
    pub cancel_notify: Arc<tokio::sync::Notify>,
    pub active_pids: Arc<Mutex<Vec<u32>>>,
    pub export_pid: Mutex<Option<u32>>,
    pub whisper_server_pid: Mutex<Option<u32>>,
    pub whisper_server_port: Mutex<Option<u16>>,
    pub whisper_server_key: Mutex<Option<String>>,
    pub preview_pids: Arc<Mutex<Vec<u32>>>,
    pub proxy_priority_ids: Arc<Mutex<Vec<String>>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            ollama_child: Mutex::new(None),
            ffmpeg_path: Mutex::new(None),
            ffprobe_path: Mutex::new(None),
            ollama_path: Mutex::new(None),
            storage_dir: Mutex::new(None),
            selected_encoder: Mutex::new("libx264".to_string()),
            encoder_badge: Mutex::new("CPU: libx264 Multi-Thread".to_string()),
            cancel_auto_cut: Arc::new(AtomicBool::new(false)),
            cancel_subtitles: Arc::new(AtomicBool::new(false)),
            cancel_visual_sfx: Arc::new(AtomicBool::new(false)),
            cancel_export: Arc::new(AtomicBool::new(false)),
            cancel_render_cache: Arc::new(AtomicBool::new(false)),
            cancel_setup: Arc::new(AtomicBool::new(false)),
            active_model_pulls: Arc::new(Mutex::new(HashMap::new())),
            cancel_all_gen: Arc::new(AtomicU64::new(0)),
            cancel_notify: Arc::new(tokio::sync::Notify::new()),
            active_pids: Arc::new(Mutex::new(Vec::new())),
            export_pid: Mutex::new(None),
            whisper_server_pid: Mutex::new(None),
            whisper_server_port: Mutex::new(None),
            whisper_server_key: Mutex::new(Option::None),
            preview_pids: Arc::new(Mutex::new(Vec::new())),
            proxy_priority_ids: Arc::new(Mutex::new(Vec::new())),
        }
    }
}

#[derive(Clone)]
pub struct CancelToken {
    pub flag: Arc<AtomicBool>,
    pub gen_atom: Arc<AtomicU64>,
    pub start_gen: u64,
    pub notify: Arc<tokio::sync::Notify>,
    pub active_pids: Arc<Mutex<Vec<u32>>>,
}

impl CancelToken {
    pub fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::SeqCst) || self.gen_atom.load(Ordering::SeqCst) != self.start_gen
    }

    pub async fn cancelled(&self) {
        loop {
            if self.is_cancelled() {
                return;
            }
            tokio::select! {
                _ = self.notify.notified() => {},
                _ = tokio::time::sleep(Duration::from_millis(120)) => {},
            }
        }
    }

    pub fn register_pid(&self, pid: u32) {
        if let Ok(mut guard) = self.active_pids.lock() {
            if !guard.contains(&pid) {
                guard.push(pid);
            }
        }
    }

    pub fn unregister_pid(&self, pid: u32) {
        if let Ok(mut guard) = self.active_pids.lock() {
            guard.retain(|&p| p != pid);
        }
    }

    pub fn run_std_cmd(&self, mut cmd: Command) -> Result<std::process::Output, String> {
        if self.is_cancelled() {
            return Err("Proses dibatalkan.".to_string());
        }
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        let child = cmd.spawn().map_err(|e| format!("Gagal menjalankan proses: {e}"))?;
        let pid = child.id();
        self.register_pid(pid);
        if self.is_cancelled() {
            kill_pid_tree(pid);
            let _ = child.wait_with_output();
            self.unregister_pid(pid);
            return Err("Proses dibatalkan.".to_string());
        }
        let out_res = child.wait_with_output();
        self.unregister_pid(pid);
        if self.is_cancelled() {
            return Err("Proses dibatalkan.".to_string());
        }
        out_res.map_err(|e| format!("Gagal menunggu proses: {e}"))
    }
}

pub fn create_cancel_token(state: &AppState, flag: &Arc<AtomicBool>) -> CancelToken {
    flag.store(false, Ordering::SeqCst);
    let start_gen = state.cancel_all_gen.load(Ordering::SeqCst);
    CancelToken {
        flag: flag.clone(),
        gen_atom: state.cancel_all_gen.clone(),
        start_gen,
        notify: state.cancel_notify.clone(),
        active_pids: state.active_pids.clone(),
    }
}

pub fn kill_pid_tree(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        let _ = create_std_command(Path::new("taskkill"))
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = Command::new("kill")
            .args(["-9", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

pub fn spawn_kill_all_active_pids(state: &AppState) {
    let mut pids_to_kill = Vec::new();
    if let Ok(mut guard) = state.export_pid.lock() {
        if let Some(pid) = guard.take() {
            pids_to_kill.push(pid);
        }
    }
    if let Ok(mut guard) = state.active_pids.lock() {
        for pid in guard.drain(..) {
            if !pids_to_kill.contains(&pid) {
                pids_to_kill.push(pid);
            }
        }
    }
    if !pids_to_kill.is_empty() {
        std::thread::spawn(move || {
            for pid in pids_to_kill {
                kill_pid_tree(pid);
            }
        });
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub os: String,
    pub arch: String,
    pub cpu_brand: String,
    pub cpu_cores: usize,
    pub ram_gb: f64,
    pub gpu_name: String,
    pub gpu_vram_gb: Option<f64>,
    pub selected_encoder: String,
    pub encoder_badge: String,
    pub is_gpu_accelerated: bool,
    pub device_tier: String,
    pub recommended_vision_model: String,
    pub recommended_director_model: String,
    pub recommendation_reason: String,
    pub whisper_cuda_supported: bool,
    pub whisper_cuda_ready: bool,
    pub whisper_vulkan_supported: bool,
    pub whisper_recommended_device: String,
    pub whisper_recommended_model: String,
    pub whisper_recommendation_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentStatus {
    pub ffmpeg_installed: bool,
    pub ffprobe_installed: bool,
    pub ffmpeg_path: Option<String>,
    pub ollama_installed: bool,
    pub ollama_running: bool,
    pub ollama_path: Option<String>,
    pub ready: bool,
    pub hardware: HardwareInfo,
    pub storage_dir: String,
    pub models_dir: String,
    pub portable_dir: String,
    pub is_portable_mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StorageConfig {
    storage_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupProgressEvent {
    pub stage: String,
    pub message: String,
    pub percent: f64,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_mbps: f64,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

pub fn create_std_command<S: AsRef<std::ffi::OsStr>>(program: S) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub fn create_tokio_command<S: AsRef<std::ffi::OsStr>>(program: S) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn cleanup_orphan_llama_servers() {
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut has_live_ollama = false;
    let mut orphan_llama_pids = Vec::new();
    for (pid, proc_info) in sys.processes() {
        let name_low = proc_info.name().to_string_lossy().to_lowercase();
        let exe_low = proc_info
            .exe()
            .map(|p| p.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if (name_low == "ollama" || name_low == "ollama.exe")
            && (exe_low.contains("autocutdata") || exe_low.contains("aishort") || exe_low.is_empty())
        {
            has_live_ollama = true;
        }
        if name_low.starts_with("llama-server")
            && (exe_low.contains("autocutdata") || exe_low.contains("aishort"))
        {
            orphan_llama_pids.push(pid.as_u32());
        }
    }
    if !has_live_ollama {
        for pid in orphan_llama_pids {
            kill_pid_tree(pid);
        }
    }
}

pub fn shutdown_ollama_daemon(state: &AppState) {
    if let Ok(mut guard) = state.ollama_child.lock() {
        if let Some(mut child) = guard.take() {
            let pid = child.id();
            kill_pid_tree(pid);
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    cleanup_orphan_llama_servers();
}

pub fn shutdown_whisper_daemon(state: &AppState) {
    if let Ok(mut guard) = state.whisper_server_pid.lock() {
        if let Some(pid) = guard.take() {
            kill_pid_tree(pid);
        }
    }
    if let Ok(mut guard) = state.whisper_server_port.lock() {
        *guard = None;
    }
    if let Ok(mut guard) = state.whisper_server_key.lock() {
        *guard = None;
    }
}

pub fn shutdown_preview_decoders(state: &AppState) {
    if let Ok(mut guard) = state.preview_pids.lock() {
        for pid in guard.drain(..) {
            kill_pid_tree(pid);
        }
    }
}

fn exe_suffix() -> &'static str {
    if cfg!(target_os = "windows") {
        ".exe"
    } else {
        ""
    }
}

fn find_file_recursive(root: &Path, target_name: &str, depth: usize) -> Option<PathBuf> {
    if depth == 0 || !root.exists() {
        return None;
    }
    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.eq_ignore_ascii_case(target_name) {
                    return Some(path);
                }
            }
        } else if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, target_name, depth - 1) {
                return Some(found);
            }
        }
    }
    None
}

fn command_works(bin: &Path, args: &[&str]) -> bool {
    create_std_command(bin)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn resolve_command_on_path(name: &str, test_args: &[&str]) -> Option<PathBuf> {
    let p = PathBuf::from(name);
    if command_works(&p, test_args) {
        Some(p)
    } else {
        None
    }
}

pub fn resolve_ffmpeg_binaries(app_data: &Path) -> (Option<PathBuf>, Option<PathBuf>) {
    let ffmpeg_name = format!("ffmpeg{}", exe_suffix());
    let ffprobe_name = format!("ffprobe{}", exe_suffix());
    let app_ffmpeg_dir = app_data.join("ffmpeg");

    let mut ffmpeg_bin = None;
    let mut ffprobe_bin = None;

    if let Some(p) = find_file_recursive(&app_ffmpeg_dir, &ffmpeg_name, 3) {
        if command_works(&p, &["-version"]) {
            ffmpeg_bin = Some(p);
        }
    }
    if let Some(p) = find_file_recursive(&app_ffmpeg_dir, &ffprobe_name, 3) {
        if command_works(&p, &["-version"]) {
            ffprobe_bin = Some(p);
        }
    }

    if ffmpeg_bin.is_none() {
        let sidecar = ffmpeg_sidecar::paths::ffmpeg_path();
        if sidecar.exists() && command_works(&sidecar, &["-version"]) {
            if let Some(parent) = sidecar.parent() {
                let probe_sibling = parent.join(&ffprobe_name);
                if probe_sibling.exists() && command_works(&probe_sibling, &["-version"]) {
                    ffprobe_bin = Some(probe_sibling);
                }
            }
            ffmpeg_bin = Some(sidecar);
        }
    }

    if ffmpeg_bin.is_none() {
        ffmpeg_bin = resolve_command_on_path(&ffmpeg_name, &["-version"]);
    }
    if ffprobe_bin.is_none() {
        if let Some(ref ff) = ffmpeg_bin {
            if let Some(parent) = ff.parent() {
                let sibling = parent.join(&ffprobe_name);
                if sibling.exists() && command_works(&sibling, &["-version"]) {
                    ffprobe_bin = Some(sibling);
                }
            }
        }
    }
    if ffprobe_bin.is_none() {
        ffprobe_bin = resolve_command_on_path(&ffprobe_name, &["-version"]);
    }

    (ffmpeg_bin, ffprobe_bin)
}

fn is_dir_writable(dir: &Path) -> bool {
    if !dir.exists() && fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".autocut_write_probe");
    match fs::OpenOptions::new().create(true).write(true).open(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn resolve_portable_base(app: &AppHandle) -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            if is_dir_writable(parent) {
                return parent.join("AutoCutData");
            }
        }
    }
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("AutoCutData"))
}

fn resolve_config_path(app: &AppHandle) -> PathBuf {
    let app_data = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("AutoCutData"));
    let app_data_cfg = app_data.join("autocut_config.json");

    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let local_cfg = parent.join("autocut_config.json");
            if local_cfg.exists() {
                return local_cfg;
            }
            if app_data_cfg.exists() {
                return app_data_cfg;
            }
            if is_dir_writable(parent) {
                return local_cfg;
            }
        }
    }
    if app_data_cfg.exists() {
        return app_data_cfg;
    }
    let _ = fs::create_dir_all(&app_data);
    app_data_cfg
}

pub fn get_storage_root(app: &AppHandle, state: &AppState) -> Result<PathBuf, String> {
    if let Ok(guard) = state.storage_dir.lock() {
        if let Some(ref cached) = *guard {
            if fs::create_dir_all(cached).is_ok() {
                return Ok(cached.clone());
            }
        }
    }

    let cfg_path = resolve_config_path(app);
    if cfg_path.exists() {
        if let Ok(content) = fs::read_to_string(&cfg_path) {
            if let Ok(cfg) = serde_json::from_str::<StorageConfig>(&content) {
                let candidate = PathBuf::from(cfg.storage_dir.trim());
                if !cfg.storage_dir.trim().is_empty() && fs::create_dir_all(&candidate).is_ok() {
                    if let Ok(mut guard) = state.storage_dir.lock() {
                        *guard = Some(candidate.clone());
                    }
                    return Ok(candidate);
                }
            }
        }
    }

    let default_root = resolve_portable_base(app);
    fs::create_dir_all(&default_root)
        .map_err(|e| format!("Gagal membuat folder penyimpanan: {e}"))?;
    if let Ok(mut guard) = state.storage_dir.lock() {
        *guard = Some(default_root.clone());
    }
    Ok(default_root)
}

pub fn get_ffmpeg_and_ffprobe(
    app: &AppHandle,
    state: &AppState,
) -> Result<(PathBuf, PathBuf), String> {
    let cached_ff = state
        .ffmpeg_path
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let cached_fp = state
        .ffprobe_path
        .lock()
        .ok()
        .and_then(|g| g.clone());

    if let (Some(ff), Some(fp)) = (cached_ff, cached_fp) {
        if command_works(&ff, &["-version"]) && command_works(&fp, &["-version"]) {
            return Ok((ff, fp));
        }
    }

    let storage_root = get_storage_root(app, state)?;
    let (ff_opt, fp_opt) = resolve_ffmpeg_binaries(&storage_root);
    let ff = ff_opt.ok_or_else(|| "FFmpeg belum terinstal. Jalankan Setup Wizard.".to_string())?;
    let fp = fp_opt.ok_or_else(|| "FFprobe belum terinstal. Jalankan Setup Wizard.".to_string())?;

    if let Ok(mut g) = state.ffmpeg_path.lock() {
        *g = Some(ff.clone());
    }
    if let Ok(mut g) = state.ffprobe_path.lock() {
        *g = Some(fp.clone());
    }

    Ok((ff, fp))
}

#[cfg(unix)]
pub fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = fs::metadata(path) {
        let mut perms = meta.permissions();
        perms.set_mode(0o755);
        let _ = fs::set_permissions(path, perms);
    }
}

#[cfg(not(unix))]
pub fn make_executable(_path: &Path) {}

async fn download_file_with_progress(
    app: &AppHandle,
    url: &str,
    dest_path: &Path,
    stage: &str,
    label: &str,
    cancel: Option<&CancelToken>,
) -> Result<(), String> {
    if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
        return Err(format!("Unduhan {label} dibatalkan."));
    }
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Gagal membuat direktori: {e}"))?;
    }

    let client = shared_remote_http_client();

    let send_fut = client
        .get(url)
        .timeout(Duration::from_secs(900))
        .send();
    let response = if let Some(tok) = cancel {
        tokio::select! {
            _ = tok.cancelled() => return Err(format!("Unduhan {label} dibatalkan.")),
            r = send_fut => r,
        }
    } else {
        send_fut.await
    }
    .map_err(|e| format!("Gagal mengunduh {label}: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Server mengembalikan status {} saat mengunduh {label}",
            response.status()
        ));
    }

    let total_bytes = response.content_length();
    let mut file =
        fs::File::create(dest_path).map_err(|e| format!("Gagal menulis file {label}: {e}"))?;
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    let start_time = Instant::now();
    let mut last_emit = Instant::now();

    let _ = app.emit(
        "setup-progress",
        SetupProgressEvent {
            stage: stage.to_string(),
            message: format!("Mengunduh {label}..."),
            percent: 0.0,
            downloaded_bytes: 0,
            total_bytes,
            speed_mbps: 0.0,
            done: false,
            error: None,
        },
    );

    loop {
        if cancel.map(|c| c.is_cancelled()).unwrap_or(false) {
            drop(file);
            let _ = fs::remove_file(dest_path);
            return Err(format!("Unduhan {label} dibatalkan."));
        }
        let next_chunk = if let Some(tok) = cancel {
            tokio::select! {
                _ = tok.cancelled() => {
                    drop(file);
                    let _ = fs::remove_file(dest_path);
                    return Err(format!("Unduhan {label} dibatalkan."));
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
                let _ = fs::remove_file(dest_path);
                return Err(format!("Koneksi terputus saat mengunduh {label}: {e}"));
            }
        };
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(dest_path);
            return Err(format!("Gagal menyimpan chunk {label}: {e}"));
        }
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            let elapsed = start_time.elapsed().as_secs_f64().max(0.001);
            let speed_mbps = (downloaded as f64 / (1024.0 * 1024.0)) / elapsed;
            let percent = match total_bytes {
                Some(total) if total > 0 => ((downloaded as f64 / total as f64) * 100.0).min(99.5),
                _ => 0.0,
            };
            let _ = app.emit(
                "setup-progress",
                SetupProgressEvent {
                    stage: stage.to_string(),
                    message: format!("Mengunduh {label}..."),
                    percent,
                    downloaded_bytes: downloaded,
                    total_bytes,
                    speed_mbps,
                    done: false,
                    error: None,
                },
            );
            last_emit = Instant::now();
        }
    }

    file.flush()
        .map_err(|e| format!("Gagal flush file {label}: {e}"))?;

    let elapsed = start_time.elapsed().as_secs_f64().max(0.001);
    let speed_mbps = (downloaded as f64 / (1024.0 * 1024.0)) / elapsed;
    let _ = app.emit(
        "setup-progress",
        SetupProgressEvent {
            stage: stage.to_string(),
            message: format!("Mengekstrak {label}..."),
            percent: 99.5,
            downloaded_bytes: downloaded,
            total_bytes,
            speed_mbps,
            done: false,
            error: None,
        },
    );

    Ok(())
}

async fn install_ffmpeg_to_appdata(
    app: &AppHandle,
    app_data: &Path,
    cancel: Option<&CancelToken>,
) -> Result<(PathBuf, PathBuf), String> {
    let url = ffmpeg_sidecar::download::ffmpeg_download_url()
        .map_err(|e| format!("Gagal mendeteksi URL FFmpeg untuk OS ini: {e}"))?;
    let url_str = url.to_string();
    let dest_dir = app_data.join("ffmpeg");
    fs::create_dir_all(&dest_dir).map_err(|e| format!("Gagal membuat folder ffmpeg: {e}"))?;

    let ext = if url_str.ends_with(".tar.xz") {
        "tar.xz"
    } else if url_str.ends_with(".tar.gz") || url_str.ends_with(".tgz") {
        "tar.gz"
    } else {
        "zip"
    };
    let archive_path = dest_dir.join(format!("ffmpeg_download.{ext}"));

    download_file_with_progress(app, &url_str, &archive_path, "ffmpeg", "FFmpeg & FFprobe", cancel).await?;

    let archive_clone = archive_path.clone();
    let dest_clone = dest_dir.clone();
    tokio::task::spawn_blocking(move || {
        ffmpeg_sidecar::download::unpack_ffmpeg(&archive_clone, &dest_clone)
            .map_err(|e| format!("Gagal mengekstrak FFmpeg: {e}"))
    })
    .await
    .map_err(|e| format!("Thread ekstraksi FFmpeg gagal: {e}"))??;

    let _ = fs::remove_file(&archive_path);

    let (ff_opt, fp_opt) = resolve_ffmpeg_binaries(app_data);
    let ff = ff_opt.ok_or_else(|| "Biner ffmpeg tidak ditemukan setelah ekstraksi.".to_string())?;
    let fp = fp_opt.ok_or_else(|| "Biner ffprobe tidak ditemukan setelah ekstraksi.".to_string())?;

    make_executable(&ff);
    make_executable(&fp);

    let _ = app.emit(
        "setup-progress",
        SetupProgressEvent {
            stage: "ffmpeg".to_string(),
            message: "FFmpeg & FFprobe siap digunakan.".to_string(),
            percent: 100.0,
            downloaded_bytes: 0,
            total_bytes: None,
            speed_mbps: 0.0,
            done: true,
            error: None,
        },
    );

    Ok((ff, fp))
}

pub async fn is_ollama_api_online() -> bool {
    let client = shared_local_http_client();
    match client
        .get(format!("{OLLAMA_BASE_URL}/api/version"))
        .timeout(Duration::from_millis(1500))
        .send()
        .await
    {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    }
}

pub fn resolve_ollama_binary(app_data: &Path) -> Option<PathBuf> {
    let exe_name = format!("ollama{}", exe_suffix());
    let app_ollama_dir = app_data.join("ollama");

    if let Some(found) = find_file_recursive(&app_ollama_dir, &exe_name, 3) {
        if command_works(&found, &["--version"]) {
            return Some(found);
        }
    }

    let mut standard_candidates: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            standard_candidates.push(PathBuf::from(local_app).join("Programs").join("Ollama").join("ollama.exe"));
        }
        if let Ok(program_files) = std::env::var("ProgramFiles") {
            standard_candidates.push(PathBuf::from(program_files).join("Ollama").join("ollama.exe"));
        }
    }
    #[cfg(target_os = "macos")]
    {
        standard_candidates.push(PathBuf::from("/usr/local/bin/ollama"));
        standard_candidates.push(PathBuf::from("/opt/homebrew/bin/ollama"));
        standard_candidates.push(PathBuf::from("/Applications/Ollama.app/Contents/Resources/ollama"));
    }
    #[cfg(target_os = "linux")]
    {
        standard_candidates.push(PathBuf::from("/usr/local/bin/ollama"));
        standard_candidates.push(PathBuf::from("/usr/bin/ollama"));
    }

    for candidate in standard_candidates {
        if candidate.exists() && command_works(&candidate, &["--version"]) {
            return Some(candidate);
        }
    }

    resolve_command_on_path(&exe_name, &["--version"])
}

pub async fn ensure_ollama_daemon_running(
    app_opt: Option<&AppHandle>,
    ollama_bin: &Path,
    models_dir: &Path,
    state: &AppState,
) -> Result<bool, String> {
    if is_ollama_api_online().await {
        return Ok(true);
    }

    let _ = fs::create_dir_all(models_dir);
    let log_path = ollama_bin
        .parent()
        .map(|p| p.join("ollama_serve.log"))
        .unwrap_or_else(|| std::env::temp_dir().join("autocut_ollama_serve.log"));

    let mut already_running_child = false;
    if let Ok(mut guard) = state.ollama_child.lock() {
        if let Some(ref mut existing) = *guard {
            if matches!(existing.try_wait(), Ok(None)) {
                already_running_child = true;
            } else {
                *guard = None;
            }
        }
    }

    if !already_running_child {
        cleanup_orphan_llama_servers();
        let stdout_stdio = fs::File::create(&log_path)
            .map(Stdio::from)
            .unwrap_or_else(|_| Stdio::null());
        let stderr_stdio = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
            .map(Stdio::from)
            .unwrap_or_else(|_| Stdio::null());

        let child = create_std_command(ollama_bin)
            .arg("serve")
            .env("OLLAMA_HOST", "127.0.0.1:11434")
            .env("OLLAMA_MODELS", models_dir)
            .env("OLLAMA_FLASH_ATTENTION", "1")
            .env("OLLAMA_KV_CACHE_TYPE", "q8_0")
            .env("OLLAMA_NUM_PARALLEL", "1")
            .env("OLLAMA_MAX_LOADED_MODELS", "1")
            .env("OLLAMA_KEEP_ALIVE", "2m")
            .stdin(Stdio::null())
            .stdout(stdout_stdio)
            .stderr(stderr_stdio)
            .spawn()
            .map_err(|e| format!("Gagal menjalankan background daemon ollama serve: {e}"))?;

        if let Ok(mut guard) = state.ollama_child.lock() {
            *guard = Some(child);
        }
    }

    let max_attempts = 180;
    for attempt in 0..max_attempts {
        tokio::time::sleep(Duration::from_millis(500)).await;

        if is_ollama_api_online().await {
            return Ok(true);
        }

        let mut exited_early: Option<String> = None;
        if let Ok(mut guard) = state.ollama_child.lock() {
            if let Some(ref mut child) = *guard {
                if let Ok(Some(status)) = child.try_wait() {
                    let log_tail = fs::read_to_string(&log_path)
                        .unwrap_or_default()
                        .lines()
                        .rev()
                        .take(5)
                        .collect::<Vec<_>>()
                        .into_iter()
                        .rev()
                        .collect::<Vec<_>>()
                        .join(" | ");
                    exited_early = Some(format!(
                        "Proses ollama serve berhenti lebih awal (kode: {status}). {log_tail}"
                    ));
                    *guard = None;
                }
            }
        }
        if let Some(err_msg) = exited_early {
            if is_ollama_api_online().await {
                return Ok(true);
            }
            return Err(err_msg);
        }

        if attempt % 2 == 0 {
            if let Some(app) = app_opt {
                let elapsed_secs = (attempt + 1) / 2;
                let smooth_pct = 98.0 + ((attempt as f64 / max_attempts as f64) * 1.6);
                let _ = app.emit(
                    "setup-progress",
                    SetupProgressEvent {
                        stage: "daemon".to_string(),
                        message: format!(
                            "Menyalakan service Ollama & inisialisasi GPU... ({elapsed_secs} dtk)"
                        ),
                        percent: smooth_pct.min(99.6),
                        downloaded_bytes: 0,
                        total_bytes: None,
                        speed_mbps: 0.0,
                        done: false,
                        error: None,
                    },
                );
            }
        }
    }

    Err("Daemon Ollama membutuhkan waktu terlalu lama untuk merespons di port 11434. Coba klik Ulangi sekali lagi.".to_string())
}

async fn resolve_ollama_download_url() -> Result<(String, String), String> {
    let client = shared_remote_http_client();

    let target_candidates: Vec<&str> = if cfg!(target_os = "windows") {
        if cfg!(target_arch = "aarch64") {
            vec!["ollama-windows-arm64.zip", "ollama-windows-amd64.zip"]
        } else {
            vec!["ollama-windows-amd64.zip"]
        }
    } else if cfg!(target_os = "macos") {
        vec!["ollama-darwin.tgz", "Ollama-darwin.zip"]
    } else if cfg!(target_arch = "aarch64") {
        vec!["ollama-linux-arm64.tgz", "ollama-linux-arm64.tar.zst"]
    } else {
        vec!["ollama-linux-amd64.tgz", "ollama-linux-amd64.tar.zst"]
    };

    if let Ok(resp) = client
        .get("https://api.github.com/repos/ollama/ollama/releases/latest")
        .timeout(Duration::from_secs(15))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(release) = resp.json::<GithubRelease>().await {
                for wanted in &target_candidates {
                    if let Some(asset) = release.assets.iter().find(|a| a.name == *wanted) {
                        return Ok((asset.browser_download_url.clone(), asset.name.clone()));
                    }
                }
            }
        }
    }

    let fallback_name = target_candidates[0].to_string();
    let fallback_url = format!(
        "https://github.com/ollama/ollama/releases/latest/download/{fallback_name}"
    );
    Ok((fallback_url, fallback_name))
}

fn extract_zip_archive(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = fs::File::open(archive_path).map_err(|e| format!("Gagal membuka zip: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Archive zip tidak valid: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Gagal membaca entri zip: {e}"))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = dest_dir.join(rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&out_path)
                .map_err(|e| format!("Gagal membuat folder zip: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Gagal membuat parent folder zip: {e}"))?;
            }
            let mut out_file = fs::File::create(&out_path)
                .map_err(|e| format!("Gagal membuat file ekstrak: {e}"))?;
            std::io::copy(&mut entry, &mut out_file)
                .map_err(|e| format!("Gagal menulis file ekstrak: {e}"))?;
            make_executable(&out_path);
        }
    }

    Ok(())
}

async fn install_ollama_to_appdata(
    app: &AppHandle,
    app_data: &Path,
    cancel: Option<&CancelToken>,
) -> Result<PathBuf, String> {
    let (url, filename) = resolve_ollama_download_url().await?;
    let dest_dir = app_data.join("ollama");
    fs::create_dir_all(&dest_dir).map_err(|e| format!("Gagal membuat folder ollama: {e}"))?;

    let archive_path = dest_dir.join(&filename);
    download_file_with_progress(app, &url, &archive_path, "ollama", "Ollama AI Engine", cancel).await?;

    if filename.ends_with(".zip") {
        let archive_clone = archive_path.clone();
        let dest_clone = dest_dir.clone();
        tokio::task::spawn_blocking(move || extract_zip_archive(&archive_clone, &dest_clone))
            .await
            .map_err(|e| format!("Thread ekstraksi Ollama gagal: {e}"))??;
    } else {
        let status = create_tokio_command("tar")
            .arg("-xf")
            .arg(&archive_path)
            .arg("-C")
            .arg(&dest_dir)
            .status()
            .await
            .map_err(|e| format!("Gagal mengekstrak arsip Ollama dengan tar: {e}"))?;
        if !status.success() {
            return Err("Perintah tar gagal saat mengekstrak Ollama.".to_string());
        }
    }

    let _ = fs::remove_file(&archive_path);

    let exe_name = format!("ollama{}", exe_suffix());
    let ollama_bin = find_file_recursive(&dest_dir, &exe_name, 4)
        .ok_or_else(|| "Biner ollama tidak ditemukan setelah ekstraksi.".to_string())?;
    make_executable(&ollama_bin);

    let _ = app.emit(
        "setup-progress",
        SetupProgressEvent {
            stage: "ollama".to_string(),
            message: "Ollama AI Engine siap digunakan.".to_string(),
            percent: 100.0,
            downloaded_bytes: 0,
            total_bytes: None,
            speed_mbps: 0.0,
            done: true,
            error: None,
        },
    );

    Ok(ollama_bin)
}

fn detect_gpu_adapter_name() -> String {
    #[cfg(target_os = "windows")]
    {
        if let Ok(output) = create_std_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name",
            ])
            .output()
        {
            if output.status.success() {
                let raw = String::from_utf8_lossy(&output.stdout);
                let adapters: Vec<String> = raw
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty() && !l.to_lowercase().contains("microsoft basic"))
                    .collect();
                if let Some(discrete) = adapters.iter().find(|n| {
                    let low = n.to_lowercase();
                    low.contains("nvidia") || low.contains("geforce") || low.contains("rtx") || low.contains("radeon") || low.contains("arc")
                }) {
                    return discrete.clone();
                }
                if let Some(first) = adapters.first() {
                    return first.clone();
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(output) = create_std_command("system_profiler")
            .arg("SPDisplaysDataType")
            .output()
        {
            if output.status.success() {
                let raw = String::from_utf8_lossy(&output.stdout);
                for line in raw.lines() {
                    let trimmed = line.trim();
                    if let Some(rest) = trimmed.strip_prefix("Chipset Model:") {
                        return rest.trim().to_string();
                    }
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = create_std_command("lspci").output() {
            if output.status.success() {
                let raw = String::from_utf8_lossy(&output.stdout);
                for line in raw.lines() {
                    let low = line.to_lowercase();
                    if low.contains("vga") || low.contains("3d") || low.contains("display") {
                        if let Some((_, name)) = line.split_once(": ") {
                            return name.trim().to_string();
                        }
                    }
                }
            }
        }
    }

    "Integrated / CPU Fallback".to_string()
}

fn test_ffmpeg_encoder(ffmpeg_bin: &Path, encoder: &str) -> bool {
    create_std_command(ffmpeg_bin)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=256x256:r=30:d=0.1",
            "-pix_fmt",
            "yuv420p",
            "-frames:v",
            "1",
            "-c:v",
            encoder,
            "-f",
            "null",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn detect_best_video_encoder(ffmpeg_bin: Option<&Path>, gpu_name: &str) -> (String, String, bool) {
    let Some(ff) = ffmpeg_bin else {
        return (
            "libx264".to_string(),
            "CPU: libx264 Multi-Thread".to_string(),
            false,
        );
    };

    let encoders_output = create_std_command(ff)
        .args(["-hide_banner", "-encoders"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    let mut ordered_candidates = vec![
        ("h264_nvenc", "GPU: NVIDIA NVENC Active"),
        ("h264_amf", "GPU: AMD AMF Active"),
        ("h264_qsv", "GPU: Intel QSV Active"),
        ("h264_videotoolbox", "GPU: Apple VideoToolbox Active"),
    ];

    let gpu_low = gpu_name.to_lowercase();
    if gpu_low.contains("amd") || gpu_low.contains("radeon") {
        ordered_candidates.swap(0, 1);
    } else if gpu_low.contains("intel") || gpu_low.contains("arc") {
        ordered_candidates.swap(0, 2);
    } else if cfg!(target_os = "macos") {
        ordered_candidates.swap(0, 3);
    }

    for (enc, badge) in ordered_candidates {
        if encoders_output.contains(enc) && test_ffmpeg_encoder(ff, enc) {
            return (enc.to_string(), badge.to_string(), true);
        }
    }

    (
        "libx264".to_string(),
        "CPU: libx264 Multi-Thread".to_string(),
        false,
    )
}

fn detect_gpu_vram_gb(gpu_name: &str, ram_gb: f64) -> Option<f64> {
    if let Ok(output) = create_std_command("nvidia-smi")
        .args(["--query-gpu=memory.total", "--format=csv,noheader,nounits"])
        .output()
    {
        if output.status.success() {
            let raw = String::from_utf8_lossy(&output.stdout);
            let max_mib = raw
                .lines()
                .filter_map(|l| l.trim().parse::<f64>().ok())
                .fold(0.0_f64, f64::max);
            if max_mib > 0.0 {
                return Some(((max_mib / 1024.0) * 10.0).round() / 10.0);
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(output) = create_std_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "Get-CimInstance Win32_VideoController | Where-Object { $_.AdapterRAM -gt 0 } | Sort-Object AdapterRAM -Descending | Select-Object -First 1 -ExpandProperty AdapterRAM",
            ])
            .output()
        {
            if output.status.success() {
                let raw = String::from_utf8_lossy(&output.stdout);
                if let Ok(bytes) = raw.trim().parse::<f64>() {
                    if bytes > 0.0 {
                        let gb = ((bytes / (1024.0 * 1024.0 * 1024.0)) * 10.0).round() / 10.0;
                        return Some(gb);
                    }
                }
            }
        }
    }

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        let _ = gpu_name;
        return Some(((ram_gb * 0.75) * 10.0).round() / 10.0);
    }

    let _ = (gpu_name, ram_gb);
    None
}

fn recommend_models_for_hardware(
    is_gpu_accelerated: bool,
    gpu_name: &str,
    gpu_vram_gb: Option<f64>,
    ram_gb: f64,
) -> (String, String, String, String) {
    let vram = gpu_vram_gb.unwrap_or(0.0);
    if !is_gpu_accelerated || vram <= 4.2 {
        if ram_gb >= 12.0 {
            return (
                if vram > 0.0 {
                    format!("Ringan / GPU {vram:.1} GB VRAM")
                } else {
                    "Entry / CPU-Light".to_string()
                },
                "moondream".to_string(),
                "llama3.2:3b".to_string(),
                format!(
                    "Terdeteksi {gpu_name}{} dengan RAM {ram_gb:.1} GB — moondream + llama3.2:3b muat penuh di VRAM secara bergantian agar GPU maksimal & CPU ringan.",
                    if vram > 0.0 { format!(" ({vram:.1} GB VRAM)") } else { String::new() }
                ),
            );
        }
        return (
            "Hemat Memori".to_string(),
            "moondream".to_string(),
            "llama3.2:1b".to_string(),
            format!(
                "RAM sistem {ram_gb:.1} GB — moondream + llama3.2:1b direkomendasikan agar tidak kehabisan memori."
            ),
        );
    }

    if vram < 7.5 {
        return (
            "Menengah (6 GB VRAM)".to_string(),
            "qwen3-vl:4b".to_string(),
            "qwen3:4b".to_string(),
            format!(
                "GPU {gpu_name} ({vram:.1} GB VRAM, RAM {ram_gb:.1} GB) — qwen3-vl:4b + qwen3:4b optimal dengan Sequential Unloading."
            ),
        );
    }

    if ram_gb >= 16.0 {
        return (
            "Tinggi (8+ GB VRAM)".to_string(),
            "qwen3-vl:8b".to_string(),
            "qwen3:8b".to_string(),
            format!(
                "GPU {gpu_name} ({vram:.1} GB VRAM, RAM {ram_gb:.1} GB) — sanggup menjalankan seri Qwen3 8B untuk akurasi visual & penyutradaraan maksimal."
            ),
        );
    }

    (
        "Menengah-Tinggi".to_string(),
        "qwen3-vl:4b".to_string(),
        "qwen3:8b".to_string(),
        format!(
            "GPU {gpu_name} ({vram:.1} GB VRAM, RAM {ram_gb:.1} GB) — kombinasi seimbang Qwen3-VL 4B visual & Director Qwen3 8B."
        ),
    )
}

fn recommend_whisper_for_hardware(
    cpu_brand: &str,
    cpu_cores: usize,
    ram_gb: f64,
    gpu_name: &str,
    gpu_vram_gb: Option<f64>,
    storage_root: &Path,
) -> (bool, bool, bool, String, String, String) {
    let vram = gpu_vram_gb.unwrap_or(0.0);
    let cuda_supported = crate::subtitle_engine::detect_nvidia_cuda_major().is_some();
    let cuda_ready = crate::subtitle_engine::resolve_whisper_cuda_cli_path(storage_root).is_some();
    let vulkan_supported = crate::subtitle_engine::resolve_whisper_vulkan_available(storage_root);

    let rec_device = if cuda_supported {
        "cuda".to_string()
    } else if vulkan_supported {
        "vulkan".to_string()
    } else {
        "cpu".to_string()
    };

    let rec_model = if cuda_supported {
        if vram >= 7.5 {
            "large-v3".to_string()
        } else if vram >= 4.8 {
            "large-v3-turbo-q8_0".to_string()
        } else if vram >= 3.5 || vram == 0.0 {
            "large-v3-turbo-q5_0".to_string()
        } else {
            "small-q8_0".to_string()
        }
    } else if ram_gb >= 12.0 {
        "small-q8_0".to_string()
    } else {
        "base".to_string()
    };

    let vram_text = if vram > 0.0 {
        format!(" ({vram:.1} GB VRAM)")
    } else {
        String::new()
    };

    let reason = if cuda_supported {
        let cuda_note = if cuda_ready {
            "modul CUDA sudah terpasang"
        } else {
            "modul CUDA (~438 MB) akan diunduh otomatis saat Auto Caption pertama"
        };
        format!(
            "Terdeteksi {gpu_name}{vram_text} + {cpu_brand} ({cpu_cores} core) — mode GPU CUDA direkomendasikan dengan model {rec_model} ({cuda_note})."
        )
    } else if vulkan_supported {
        format!(
            "Terdeteksi {gpu_name}{vram_text} + {cpu_brand} ({cpu_cores} core) — GPU Vulkan siap mengakselerasi Whisper dengan model {rec_model}."
        )
    } else {
        format!(
            "Terdeteksi {cpu_brand} ({cpu_cores} core, {ram_gb:.1} GB RAM) tanpa GPU CUDA/Vulkan — mode CPU disarankan memakai model {rec_model}."
        )
    };

    (
        cuda_supported,
        cuda_ready,
        vulkan_supported,
        rec_device,
        rec_model,
        reason,
    )
}

fn gather_hardware_info(
    ffmpeg_bin: Option<&Path>,
    state: &AppState,
    storage_root: &Path,
) -> HardwareInfo {
    let mut sys = System::new_all();
    sys.refresh_all();

    let cpu_cores = sys.cpus().len();
    let cpu_brand = sys
        .cpus()
        .first()
        .map(|c| c.brand().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Unknown CPU".to_string());
    let ram_gb = ((sys.total_memory() as f64) / (1024.0 * 1024.0 * 1024.0) * 10.0).round() / 10.0;
    let gpu_name = detect_gpu_adapter_name();
    let gpu_vram_gb = detect_gpu_vram_gb(&gpu_name, ram_gb);

    let (selected_encoder, encoder_badge, is_gpu_accelerated) =
        detect_best_video_encoder(ffmpeg_bin, &gpu_name);

    let (device_tier, recommended_vision_model, recommended_director_model, recommendation_reason) =
        recommend_models_for_hardware(is_gpu_accelerated, &gpu_name, gpu_vram_gb, ram_gb);

    let (
        whisper_cuda_supported,
        whisper_cuda_ready,
        whisper_vulkan_supported,
        whisper_recommended_device,
        whisper_recommended_model,
        whisper_recommendation_reason,
    ) = recommend_whisper_for_hardware(
        &cpu_brand,
        cpu_cores,
        ram_gb,
        &gpu_name,
        gpu_vram_gb,
        storage_root,
    );

    if let Ok(mut g) = state.selected_encoder.lock() {
        *g = selected_encoder.clone();
    }
    if let Ok(mut g) = state.encoder_badge.lock() {
        *g = encoder_badge.clone();
    }

    HardwareInfo {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_brand,
        cpu_cores,
        ram_gb,
        gpu_name,
        gpu_vram_gb,
        selected_encoder,
        encoder_badge,
        is_gpu_accelerated,
        device_tier,
        recommended_vision_model,
        recommended_director_model,
        recommendation_reason,
        whisper_cuda_supported,
        whisper_cuda_ready,
        whisper_vulkan_supported,
        whisper_recommended_device,
        whisper_recommended_model,
        whisper_recommendation_reason,
    }
}

fn dir_size_bytes(path: &Path) -> u64 {
    if !path.exists() {
        return 0;
    }
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                total += dir_size_bytes(&p);
            } else if let Ok(meta) = entry.metadata() {
                total += meta.len();
            }
        }
    }
    total
}

fn cleanup_stale_scene_cache(cache_dir: &Path) {
    let scenes_dir = cache_dir.join("scenes");
    if !scenes_dir.exists() {
        return;
    }
    let now = std::time::SystemTime::now();
    if let Ok(entries) = fs::read_dir(&scenes_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if let Ok(meta) = entry.metadata() {
                if let Ok(modified) = meta.modified() {
                    if let Ok(age) = now.duration_since(modified) {
                        if age.as_secs() > 43_200 {
                            if p.is_dir() {
                                let _ = fs::remove_dir_all(&p);
                            } else {
                                let _ = fs::remove_file(&p);
                            }
                        }
                    }
                }
            }
        }
    }
}

async fn collect_environment_status(
    app: &AppHandle,
    state: &AppState,
    auto_start_ollama: bool,
) -> Result<EnvironmentStatus, String> {
    let storage_root = get_storage_root(app, state)?;
    cleanup_stale_scene_cache(&storage_root.join("cache"));
    let models_dir = storage_root.join("ollama-models");
    let _ = fs::create_dir_all(&models_dir);
    let portable_dir = resolve_portable_base(app);
    let is_portable_mode = storage_root == portable_dir;

    let (ffmpeg_bin, ffprobe_bin) = resolve_ffmpeg_binaries(&storage_root);
    if let Ok(mut g) = state.ffmpeg_path.lock() {
        *g = ffmpeg_bin.clone();
    }
    if let Ok(mut g) = state.ffprobe_path.lock() {
        *g = ffprobe_bin.clone();
    }

    let ollama_bin = resolve_ollama_binary(&storage_root);
    if let Ok(mut g) = state.ollama_path.lock() {
        *g = ollama_bin.clone();
    }

    let mut ollama_running = is_ollama_api_online().await;
    if !ollama_running && auto_start_ollama {
        if let Some(ref bin) = ollama_bin {
            if ensure_ollama_daemon_running(Some(app), bin, &models_dir, state)
                .await
                .is_ok()
            {
                ollama_running = true;
            }
        }
    }

    let hardware = gather_hardware_info(ffmpeg_bin.as_deref(), state, &storage_root);
    let ffmpeg_installed = ffmpeg_bin.is_some();
    let ffprobe_installed = ffprobe_bin.is_some();
    let ollama_installed = ollama_bin.is_some() || ollama_running;
    let ready = ffmpeg_installed && ffprobe_installed && ollama_installed && ollama_running;

    Ok(EnvironmentStatus {
        ffmpeg_installed,
        ffprobe_installed,
        ffmpeg_path: ffmpeg_bin.map(|p| p.to_string_lossy().to_string()),
        ollama_installed,
        ollama_running,
        ollama_path: ollama_bin.map(|p| p.to_string_lossy().to_string()),
        ready,
        hardware,
        storage_dir: storage_root.to_string_lossy().to_string(),
        models_dir: models_dir.to_string_lossy().to_string(),
        portable_dir: portable_dir.to_string_lossy().to_string(),
        is_portable_mode,
    })
}

#[tauri::command]
pub async fn check_environment(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<EnvironmentStatus, String> {
    collect_environment_status(&app, &state, true).await
}

#[tauri::command]
pub fn cancel_all_processes(state: State<'_, AppState>) {
    state.cancel_all_gen.fetch_add(1, Ordering::SeqCst);
    state.cancel_auto_cut.store(true, Ordering::SeqCst);
    state.cancel_subtitles.store(true, Ordering::SeqCst);
    state.cancel_visual_sfx.store(true, Ordering::SeqCst);
    state.cancel_export.store(true, Ordering::SeqCst);
    state.cancel_render_cache.store(true, Ordering::SeqCst);
    state.cancel_setup.store(true, Ordering::SeqCst);
    if let Ok(guard) = state.active_model_pulls.lock() {
        for flag in guard.values() {
            flag.store(true, Ordering::SeqCst);
        }
    }
    state.cancel_notify.notify_waiters();
    shutdown_whisper_daemon(&state);
    spawn_kill_all_active_pids(&state);
}

#[tauri::command]
pub fn cancel_setup_install(state: State<'_, AppState>) {
    state.cancel_setup.store(true, Ordering::SeqCst);
    state.cancel_notify.notify_waiters();
}

#[tauri::command]
pub fn cancel_auto_cut(state: State<'_, AppState>) {
    cancel_all_processes(state);
}

#[tauri::command]
pub fn cancel_export(state: State<'_, AppState>) {
    state.cancel_export.store(true, Ordering::SeqCst);
    state.cancel_notify.notify_waiters();
    if let Ok(mut guard) = state.export_pid.lock() {
        if let Some(pid) = guard.take() {
            std::thread::spawn(move || {
                kill_pid_tree(pid);
            });
        }
    }
}

#[tauri::command]
pub fn cancel_render_cache(state: State<'_, AppState>) {
    state.cancel_render_cache.store(true, Ordering::SeqCst);
    state.cancel_notify.notify_waiters();
}

#[tauri::command]
pub fn open_path_in_explorer(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    #[cfg(target_os = "windows")]
    {
        if p.exists() {
            Command::new("explorer")
                .arg(format!("/select,{}", p.to_string_lossy()))
                .spawn()
                .map_err(|e| format!("Gagal membuka Explorer: {e}"))?;
        } else if let Some(parent) = p.parent() {
            Command::new("explorer")
                .arg(parent)
                .spawn()
                .map_err(|e| format!("Gagal membuka folder: {e}"))?;
        }
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| format!("Gagal membuka Finder: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let target = p.parent().unwrap_or(&p);
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Gagal membuka file manager: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
pub fn open_media_file(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File hasil ekspor tidak ditemukan.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        create_std_command(Path::new("cmd"))
            .args(["/C", "start", ""])
            .arg(&p)
            .spawn()
            .map_err(|e| format!("Gagal memutar file: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("Gagal memutar file: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("Gagal memutar file: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
pub fn save_autosave_draft(
    app: AppHandle,
    state: State<'_, AppState>,
    contents: String,
) -> Result<(), String> {
    let storage_root = get_storage_root(&app, &state)?;
    fs::create_dir_all(&storage_root)
        .map_err(|e| format!("Gagal membuat folder autosave: {e}"))?;
    let draft_path = storage_root.join("autosave.autocut.json");
    fs::write(&draft_path, contents)
        .map_err(|e| format!("Gagal menyimpan autosave draft: {e}"))
}

#[tauri::command]
pub fn load_autosave_draft(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let draft_path = storage_root.join("autosave.autocut.json");
    if !draft_path.exists() {
        return Ok(None);
    }
    match fs::read_to_string(&draft_path) {
        Ok(raw) if !raw.trim().is_empty() => Ok(Some(raw)),
        _ => Ok(None),
    }
}

#[tauri::command]
pub fn clear_autosave_draft(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let storage_root = get_storage_root(&app, &state)?;
    let draft_path = storage_root.join("autosave.autocut.json");
    if draft_path.exists() {
        let _ = fs::remove_file(&draft_path);
    }
    Ok(())
}

#[tauri::command]
pub fn get_cache_size(app: AppHandle, state: State<'_, AppState>) -> Result<u64, String> {
    let storage_root = get_storage_root(&app, &state)?;
    Ok(dir_size_bytes(&storage_root.join("cache")))
}

fn clear_temp_subtitle_files() {
    let temp_dir = std::env::temp_dir();
    if let Ok(entries) = fs::read_dir(&temp_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    if name.starts_with("autocut_subs_") && name.ends_with(".ass") {
                        let _ = fs::remove_file(&p);
                    }
                }
            }
        }
    }
}

pub fn clear_runtime_cache_on_lifecycle(app: &AppHandle, state: &AppState) {
    if let Ok(storage_root) = get_storage_root(app, state) {
        let draft_raw = fs::read_to_string(storage_root.join("autosave.autocut.json"))
            .unwrap_or_default()
            .to_lowercase();
        let cache_dir = storage_root.join("cache");
        if cache_dir.is_dir() {
            if let Ok(entries) = fs::read_dir(&cache_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    let dir_name = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("")
                        .to_lowercase();
                    if p.is_dir() && dir_name == "whisper" {
                        continue;
                    } else if p.is_dir() && dir_name == "visuals" && !draft_raw.trim().is_empty() {
                        if let Ok(vis_entries) = fs::read_dir(&p) {
                            for ve in vis_entries.flatten() {
                                let vp = ve.path();
                                let fname = vp
                                    .file_name()
                                    .and_then(|n| n.to_str())
                                    .unwrap_or("")
                                    .to_lowercase();
                                if fname.is_empty() || !draft_raw.contains(&fname) {
                                    if vp.is_dir() {
                                        let _ = fs::remove_dir_all(&vp);
                                    } else {
                                        let _ = fs::remove_file(&vp);
                                    }
                                }
                            }
                        }
                    } else if p.is_dir() {
                        let _ = fs::remove_dir_all(&p);
                    } else {
                        let _ = fs::remove_file(&p);
                    }
                }
            }
        }
    }
    clear_temp_subtitle_files();
}

#[tauri::command]
pub fn clear_cache(
    app: AppHandle,
    state: State<'_, AppState>,
    keep_paths: Vec<String>,
) -> Result<u64, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let cache_dir = storage_root.join("cache");
    if !cache_dir.exists() {
        return Ok(0);
    }
    let keep_set: std::collections::HashSet<String> = keep_paths
        .into_iter()
        .map(|p| p.to_lowercase())
        .collect();

    let scenes_dir = cache_dir.join("scenes");
    if scenes_dir.exists() {
        if let Ok(entries) = fs::read_dir(&scenes_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    let any_kept = fs::read_dir(&p)
                        .ok()
                        .map(|mut it| {
                            it.any(|f| {
                                f.ok()
                                    .map(|fe| {
                                        keep_set.contains(&fe.path().to_string_lossy().to_lowercase())
                                    })
                                    .unwrap_or(false)
                            })
                        })
                        .unwrap_or(false);
                    if !any_kept {
                        let _ = fs::remove_dir_all(&p);
                    }
                } else if !keep_set.contains(&p.to_string_lossy().to_lowercase()) {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }

    let thumbs_dir = cache_dir.join("thumbs");
    if thumbs_dir.exists() {
        if let Ok(entries) = fs::read_dir(&thumbs_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !keep_set.contains(&p.to_string_lossy().to_lowercase()) {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }

    let visuals_dir = cache_dir.join("visuals");
    if visuals_dir.exists() {
        if let Ok(entries) = fs::read_dir(&visuals_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !keep_set.contains(&p.to_string_lossy().to_lowercase()) {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }

    for sub in ["whisper", "proxies", "vision"] {
        let sub_dir = cache_dir.join(sub);
        if sub_dir.exists() {
            if let Ok(entries) = fs::read_dir(&sub_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        let _ = fs::remove_dir_all(&p);
                    } else if !keep_set.contains(&p.to_string_lossy().to_lowercase()) {
                        let _ = fs::remove_file(&p);
                    }
                }
            }
        }
    }

    if let Ok(entries) = fs::read_dir(&cache_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    if name.starts_with("subs_") {
                        let _ = fs::remove_dir_all(&p);
                    }
                }
            }
        }
    }

    clear_temp_subtitle_files();

    Ok(dir_size_bytes(&cache_dir))
}

pub fn purge_ollama_partial_blobs(storage_root: &Path, digest_filters: Option<&[String]>) -> u64 {
    let blobs_dir = storage_root.join("ollama-models").join("blobs");
    if !blobs_dir.is_dir() {
        return 0;
    }
    let mut freed: u64 = 0;
    let normalized_filters: Vec<String> = digest_filters
        .unwrap_or(&[])
        .iter()
        .map(|d| d.replace(':', "-").to_lowercase())
        .filter(|d| !d.is_empty())
        .collect();

    if let Ok(entries) = fs::read_dir(&blobs_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let name = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            if !name.contains("-partial") {
                continue;
            }
            if !normalized_filters.is_empty()
                && !normalized_filters.iter().any(|f| name.starts_with(f))
            {
                continue;
            }
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            if fs::remove_file(&p).is_ok() {
                freed = freed.saturating_add(size);
            }
        }
    }
    freed
}

fn scan_or_clean_download_cache(
    storage_root: &Path,
    allow_ollama_partials: bool,
    delete: bool,
) -> u64 {
    let mut total: u64 = 0;

    if allow_ollama_partials {
        let blobs_dir = storage_root.join("ollama-models").join("blobs");
        if blobs_dir.is_dir() {
            if let Ok(entries) = fs::read_dir(&blobs_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if !p.is_file() {
                        continue;
                    }
                    let name = p
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_lowercase();
                    if !name.contains("-partial") {
                        continue;
                    }
                    let sz = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    if delete {
                        if fs::remove_file(&p).is_err() {
                            total = total.saturating_add(sz);
                        }
                    } else {
                        total = total.saturating_add(sz);
                    }
                }
            }
        }
    }

    let whisper_dir = storage_root.join("whisper-models");
    if whisper_dir.is_dir() {
        if let Ok(entries) = fs::read_dir(&whisper_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let name = p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if !name.ends_with(".part") {
                    continue;
                }
                let sz = entry.metadata().map(|m| m.len()).unwrap_or(0);
                if delete {
                    if fs::remove_file(&p).is_err() {
                        total = total.saturating_add(sz);
                    }
                } else {
                    total = total.saturating_add(sz);
                }
            }
        }
    }

    let whisper_cuda_dir = storage_root.join("whisper-cuda-runtime");
    if whisper_cuda_dir.is_dir() {
        if let Ok(entries) = fs::read_dir(&whisper_cuda_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let name = p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if !(name.ends_with(".part") || name.ends_with(".zip")) {
                    continue;
                }
                let sz = entry.metadata().map(|m| m.len()).unwrap_or(0);
                if delete {
                    if fs::remove_file(&p).is_err() {
                        total = total.saturating_add(sz);
                    }
                } else {
                    total = total.saturating_add(sz);
                }
            }
        }
    }

    let ffmpeg_dir = storage_root.join("ffmpeg");
    if ffmpeg_dir.is_dir() {
        if let Ok(entries) = fs::read_dir(&ffmpeg_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let name = p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if !name.starts_with("ffmpeg_download.") {
                    continue;
                }
                let sz = entry.metadata().map(|m| m.len()).unwrap_or(0);
                if delete {
                    if fs::remove_file(&p).is_err() {
                        total = total.saturating_add(sz);
                    }
                } else {
                    total = total.saturating_add(sz);
                }
            }
        }
    }

    let ollama_dir = storage_root.join("ollama");
    if ollama_dir.is_dir() {
        if let Ok(entries) = fs::read_dir(&ollama_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let name = p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if !(name.ends_with(".zip") || name.ends_with(".tgz") || name.ends_with(".tar.gz")) {
                    continue;
                }
                let sz = entry.metadata().map(|m| m.len()).unwrap_or(0);
                if delete {
                    if fs::remove_file(&p).is_err() {
                        total = total.saturating_add(sz);
                    }
                } else {
                    total = total.saturating_add(sz);
                }
            }
        }
    }

    let updates_tmp = std::env::temp_dir().join("AIShort_Updates");
    if updates_tmp.is_dir() {
        let sz = dir_size_bytes(&updates_tmp);
        if delete {
            let _ = fs::remove_dir_all(&updates_tmp);
            if updates_tmp.is_dir() {
                total = total.saturating_add(dir_size_bytes(&updates_tmp));
            }
        } else {
            total = total.saturating_add(sz);
        }
    }

    total
}

#[tauri::command]
pub fn get_download_cache_size(app: AppHandle, state: State<'_, AppState>) -> Result<u64, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let has_active_pulls = state
        .active_model_pulls
        .lock()
        .map(|g| !g.is_empty())
        .unwrap_or(false);
    Ok(scan_or_clean_download_cache(
        &storage_root,
        !has_active_pulls,
        false,
    ))
}

#[tauri::command]
pub fn clear_download_cache(app: AppHandle, state: State<'_, AppState>) -> Result<u64, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let has_active_pulls = state
        .active_model_pulls
        .lock()
        .map(|g| !g.is_empty())
        .unwrap_or(false);
    Ok(scan_or_clean_download_cache(
        &storage_root,
        !has_active_pulls,
        true,
    ))
}

#[tauri::command]
pub async fn set_storage_directory(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<EnvironmentStatus, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Lokasi folder tidak boleh kosong.".to_string());
    }
    let target = PathBuf::from(trimmed);
    fs::create_dir_all(&target)
        .map_err(|e| format!("Gagal membuat folder tujuan ({trimmed}): {e}"))?;
    let models_dir = target.join("ollama-models");
    fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Gagal membuat folder ollama-models: {e}"))?;

    let cfg_path = resolve_config_path(&app);
    let cfg = StorageConfig {
        storage_dir: target.to_string_lossy().to_string(),
    };
    let json = serde_json::to_string_pretty(&cfg)
        .map_err(|e| format!("Gagal serialisasi konfigurasi lokasi: {e}"))?;
    fs::write(&cfg_path, json)
        .map_err(|e| format!("Gagal menyimpan konfigurasi lokasi: {e}"))?;

    if let Ok(mut guard) = state.storage_dir.lock() {
        *guard = Some(target);
    }
    if let Ok(mut guard) = state.ffmpeg_path.lock() {
        *guard = None;
    }
    if let Ok(mut guard) = state.ffprobe_path.lock() {
        *guard = None;
    }
    if let Ok(mut guard) = state.ollama_path.lock() {
        *guard = None;
    }

    shutdown_ollama_daemon(&state);

    collect_environment_status(&app, &state, true).await
}

#[tauri::command]
pub async fn install_missing_engines(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<EnvironmentStatus, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let models_dir = storage_root.join("ollama-models");
    let _ = fs::create_dir_all(&models_dir);

    let cancel_tok = create_cancel_token(&state, &state.cancel_setup);
    let (mut ffmpeg_bin, mut ffprobe_bin) = resolve_ffmpeg_binaries(&storage_root);
    if ffmpeg_bin.is_none() || ffprobe_bin.is_none() {
        let (ff, fp) = install_ffmpeg_to_appdata(&app, &storage_root, Some(&cancel_tok)).await?;
        ffmpeg_bin = Some(ff);
        ffprobe_bin = Some(fp);
    }

    if let Ok(mut g) = state.ffmpeg_path.lock() {
        *g = ffmpeg_bin.clone();
    }
    if let Ok(mut g) = state.ffprobe_path.lock() {
        *g = ffprobe_bin.clone();
    }

    let mut ollama_bin = resolve_ollama_binary(&storage_root);
    if ollama_bin.is_none() && !is_ollama_api_online().await {
        let installed = install_ollama_to_appdata(&app, &storage_root, Some(&cancel_tok)).await?;
        ollama_bin = Some(installed);
    }

    if let Ok(mut g) = state.ollama_path.lock() {
        *g = ollama_bin.clone();
    }

    if !is_ollama_api_online().await {
        let bin = ollama_bin.ok_or_else(|| {
            "Ollama tidak ditemukan setelah instalasi otomatis.".to_string()
        })?;
        let _ = app.emit(
            "setup-progress",
            SetupProgressEvent {
                stage: "daemon".to_string(),
                message: "Menyalakan service Ollama & inisialisasi GPU...".to_string(),
                percent: 98.0,
                downloaded_bytes: 0,
                total_bytes: None,
                speed_mbps: 0.0,
                done: false,
                error: None,
            },
        );
        ensure_ollama_daemon_running(Some(&app), &bin, &models_dir, &state).await?;
    }

    let status = collect_environment_status(&app, &state, false).await?;

    let _ = app.emit(
        "setup-progress",
        SetupProgressEvent {
            stage: "complete".to_string(),
            message: "Semua engine siap digunakan!".to_string(),
            percent: 100.0,
            downloaded_bytes: 0,
            total_bytes: None,
            speed_mbps: 0.0,
            done: true,
            error: None,
        },
    );

    Ok(status)
}

pub fn ffmpeg_fps_mode_flag(ffmpeg_bin: &Path) -> &'static str {
    static SUPPORTS_FPS_MODE: OnceLock<bool> = OnceLock::new();
    let supported = *SUPPORTS_FPS_MODE.get_or_init(|| {
        let Ok(out) = create_std_command(ffmpeg_bin)
            .args(["-hide_banner", "-h", "long"])
            .stdin(Stdio::null())
            .output()
        else {
            return true;
        };
        let stdout_txt = String::from_utf8_lossy(&out.stdout);
        let stderr_txt = String::from_utf8_lossy(&out.stderr);
        if stdout_txt.contains("-fps_mode") || stderr_txt.contains("-fps_mode") {
            return true;
        }
        !(stdout_txt.contains("-vsync") || stderr_txt.contains("-vsync"))
    });
    if supported {
        "-fps_mode"
    } else {
        "-vsync"
    }
}

#[tauri::command]
pub fn toggle_window_fullscreen(window: tauri::Window) -> Result<bool, String> {
    let cur = window.is_fullscreen().map_err(|e| format!("{e}"))?;
    let next = !cur;
    window.set_fullscreen(next).map_err(|e| format!("{e}"))?;
    Ok(next)
}
