use crate::env_manager::{
    create_std_command, kill_pid_tree, shutdown_whisper_daemon, AppState, CancelToken,
};
use crate::ollama_manager::emit_ai_loading_telemetry;
use crate::subtitle_engine::SubtitleProgressEvent;
use reqwest::multipart::{Form, Part};
use serde_json::Value;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub fn resolve_whisper_server_for_cli(cli_path: &Path) -> Option<PathBuf> {
    let exe_name = if cfg!(target_os = "windows") {
        "whisper-server.exe"
    } else {
        "whisper-server"
    };
    let candidate = cli_path.parent()?.join(exe_name);
    if candidate.is_file() {
        Some(candidate)
    } else {
        None
    }
}

fn find_free_loopback_port() -> Option<u16> {
    let listener = TcpListener::bind("127.0.0.1:0").ok()?;
    Some(listener.local_addr().ok()?.port())
}

fn is_whisper_pid_alive(pid: u32) -> bool {
    let mut sys = sysinfo::System::new();
    let spid = sysinfo::Pid::from_u32(pid);
    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[spid]), true);
    sys.process(spid).is_some()
}

pub async fn run_whisper_resident_inference(
    app: &AppHandle,
    state: &AppState,
    cli_path: &Path,
    model_path: &Path,
    model_id: &str,
    wav_path: &Path,
    language: &str,
    initial_prompt: &str,
    gpu_label: Option<&str>,
    total_duration: f64,
    cancel: &CancelToken,
) -> Option<Result<(String, u64), String>> {
    let server_bin = resolve_whisper_server_for_cli(cli_path)?;
    let use_gpu = gpu_label.is_some();
    let device_label = gpu_label.unwrap_or("CPU");
    let base_key = format!("{}|{}", server_bin.to_string_lossy(), use_gpu);
    let model_str = model_path.to_string_lossy().to_string();
    let full_key = format!("{base_key}|{model_str}");

    let client = reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(600))
        .build()
        .ok()?;

    let existing_match = {
        let pid_opt = state.whisper_server_pid.lock().ok().and_then(|g| *g);
        let port_opt = state.whisper_server_port.lock().ok().and_then(|g| *g);
        let key_opt = state.whisper_server_key.lock().ok().and_then(|g| g.clone());
        match (pid_opt, port_opt, key_opt) {
            (Some(pid), Some(port), Some(k)) if is_whisper_pid_alive(pid) => {
                if k == full_key {
                    Some((port, true))
                } else if k.starts_with(&format!("{base_key}|")) {
                    Some((port, false))
                } else {
                    None
                }
            }
            _ => None,
        }
    };

    let port = if let Some((p, same_model)) = existing_match {
        if same_model {
            p
        } else {
            let load_form = Form::new().text("model", model_str.clone());
            let load_url = format!("http://127.0.0.1:{p}/load");
            match client.post(&load_url).multipart(load_form).send().await {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(mut g) = state.whisper_server_key.lock() {
                        *g = Some(full_key.clone());
                    }
                    p
                }
                _ => {
                    shutdown_whisper_daemon(state);
                    let Some(fresh_port) = spawn_whisper_server_process(
                        state,
                        &server_bin,
                        model_path,
                        use_gpu,
                        &full_key,
                        &client,
                        cancel,
                    )
                    .await
                    else {
                        return None;
                    };
                    fresh_port
                }
            }
        }
    } else {
        shutdown_whisper_daemon(state);
        let Some(fresh_port) = spawn_whisper_server_process(
            state,
            &server_bin,
            model_path,
            use_gpu,
            &full_key,
            &client,
            cancel,
        )
        .await
        else {
            return None;
        };
        fresh_port
    };

    if cancel.is_cancelled() {
        return Some(Err("Proses Auto Caption dibatalkan.".to_string()));
    }

    let wav_bytes = tokio::fs::read(wav_path).await.ok()?;
    let lang_arg = match language {
        "en" => "en",
        "auto" => "auto",
        _ => "id",
    };

    let mut form = Form::new()
        .part(
            "file",
            Part::bytes(wav_bytes)
                .file_name("audio.wav")
                .mime_str("audio/wav")
                .ok()?,
        )
        .text("temperature", "0.0")
        .text("response_format", "verbose_json")
        .text("word_timestamps", "true")
        .text("language", lang_arg.to_string());

    if !initial_prompt.trim().is_empty() {
        form = form.text("prompt", initial_prompt.trim().to_string());
    }

    let _ = app.emit(
        "subtitle-progress",
        SubtitleProgressEvent {
            pct: 52,
            message: format!("Whisper Resident ({device_label}): {model_id} aktif di memori..."),
            speed_mbps: None,
            downloaded_bytes: None,
            total_bytes: None,
            done: false,
            error: None,
        },
    );
    emit_ai_loading_telemetry(app, "subtitle", "Whisper Resident", model_id, device_label, 1);

    let inf_url = format!("http://127.0.0.1:{port}/inference");
    let started = Instant::now();
    let app_c = app.clone();
    let model_c = model_id.to_string();
    let dev_c = device_label.to_string();
    let ticker = tokio::spawn(async move {
        let mut iv = tokio::time::interval(Duration::from_millis(800));
        iv.tick().await;
        loop {
            iv.tick().await;
            let elapsed_ms = (started.elapsed().as_millis() as u64).max(1);
            let est_pct = (52.0 + (elapsed_ms as f64 / (total_duration.max(3.0) * 350.0)) * 36.0)
                .clamp(52.0, 88.0) as u32;
            let _ = app_c.emit(
                "subtitle-progress",
                SubtitleProgressEvent {
                    pct: est_pct,
                    message: format!("Whisper Resident ({dev_c}): memproses audio di memori..."),
                    speed_mbps: None,
                    downloaded_bytes: None,
                    total_bytes: None,
                    done: false,
                    error: None,
                },
            );
            emit_ai_loading_telemetry(
                &app_c,
                "subtitle",
                "Whisper Resident",
                &model_c,
                &dev_c,
                elapsed_ms,
            );
        }
    });

    let resp_res = tokio::select! {
        _ = cancel.cancelled() => {
            ticker.abort();
            shutdown_whisper_daemon(state);
            return Some(Err("Proses Auto Caption dibatalkan.".to_string()));
        }
        r = client.post(&inf_url).multipart(form).send() => r,
    };
    ticker.abort();

    let Ok(resp) = resp_res else {
        shutdown_whisper_daemon(state);
        return None;
    };
    if !resp.status().is_success() {
        shutdown_whisper_daemon(state);
        return None;
    }
    let Ok(val) = resp.json::<Value>().await else {
        shutdown_whisper_daemon(state);
        return None;
    };
    let parsed = convert_server_verbose_json(&val);
    if parsed.is_none() {
        shutdown_whisper_daemon(state);
    }
    parsed.map(|(json_str, word_cnt)| Ok((json_str, word_cnt)))
}

async fn spawn_whisper_server_process(
    state: &AppState,
    server_bin: &Path,
    model_path: &Path,
    use_gpu: bool,
    server_key: &str,
    client: &reqwest::Client,
    cancel: &CancelToken,
) -> Option<u16> {
    let port = find_free_loopback_port()?;
    let threads = if use_gpu {
        std::thread::available_parallelism()
            .map(|n| (n.get() / 2).clamp(2, 6))
            .unwrap_or(4)
    } else {
        std::thread::available_parallelism()
            .map(|n| n.get().saturating_sub(1).clamp(4, 12))
            .unwrap_or(6)
    };

    let mut cmd = create_std_command(server_bin);
    if let Some(rt_dir) = server_bin.parent() {
        cmd.current_dir(rt_dir);
    }
    cmd.env("VK_LOADER_LAYERS_DISABLE", "~implicit~,*")
        .env("DISABLE_LAYER_AMD_SWITCHABLE_GRAPHICS_1", "1")
        .env("DISABLE_VULKAN_OBS_CAPTURE", "1")
        .args([
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "-m",
            &model_path.to_string_lossy(),
            "-t",
            &threads.to_string(),
        ]);
    if !use_gpu {
        cmd.arg("-ng");
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    let child = cmd.spawn().ok()?;
    let pid = child.id();
    drop(child);

    if let Ok(mut g) = state.whisper_server_pid.lock() {
        *g = Some(pid);
    }
    if let Ok(mut g) = state.whisper_server_port.lock() {
        *g = Some(port);
    }
    if let Ok(mut g) = state.whisper_server_key.lock() {
        *g = Some(server_key.to_string());
    }

    let health_url = format!("http://127.0.0.1:{port}/");
    for _ in 0..60 {
        if cancel.is_cancelled() {
            shutdown_whisper_daemon(state);
            return None;
        }
        if !is_whisper_pid_alive(pid) {
            shutdown_whisper_daemon(state);
            return None;
        }
        if client.get(&health_url).send().await.is_ok() {
            return Some(port);
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }

    kill_pid_tree(pid);
    shutdown_whisper_daemon(state);
    None
}

fn convert_server_verbose_json(val: &Value) -> Option<(String, u64)> {
    let segs = val.get("segments")?.as_array()?;
    if segs.is_empty() {
        return None;
    }

    let mut out_segments = Vec::with_capacity(segs.len());
    let mut total_words = 0u64;

    for seg in segs {
        let seg_start_s = seg.get("start").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let seg_end_s = seg.get("end").and_then(|v| v.as_f64()).unwrap_or(seg_start_s + 0.5);
        let seg_from_ms = (seg_start_s * 1000.0).round() as i64;
        let seg_to_ms = ((seg_end_s * 1000.0).round() as i64).max(seg_from_ms + 50);
        let seg_text = seg
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        let mut tokens_json = Vec::new();
        if let Some(words) = seg.get("words").and_then(|v| v.as_array()) {
            for w in words {
                let w_txt = w.get("word").and_then(|v| v.as_str()).unwrap_or("");
                if w_txt.trim().is_empty() {
                    continue;
                }
                let ws = w.get("start").and_then(|v| v.as_f64()).unwrap_or(seg_start_s);
                let we = w.get("end").and_then(|v| v.as_f64()).unwrap_or(ws + 0.15);
                let wf = (ws * 1000.0).round() as i64;
                let wt = ((we * 1000.0).round() as i64).max(wf + 30);
                total_words += 1;
                tokens_json.push(serde_json::json!({
                    "text": w_txt,
                    "offsets": { "from": wf, "to": wt }
                }));
            }
        }
        if tokens_json.is_empty() {
            let parts: Vec<&str> = seg_text.split_whitespace().collect();
            if parts.is_empty() {
                continue;
            }
            let total_chars: usize = parts.iter().map(|p| p.chars().count().max(1)).sum();
            let seg_span = (seg_to_ms - seg_from_ms).max(60);
            let mut cur_ms = seg_from_ms;
            for (idx, part) in parts.iter().enumerate() {
                let weight = part.chars().count().max(1) as f64 / total_chars.max(1) as f64;
                let end_ms = if idx + 1 == parts.len() {
                    seg_to_ms
                } else {
                    (cur_ms + ((seg_span as f64) * weight).round() as i64).min(seg_to_ms)
                };
                total_words += 1;
                tokens_json.push(serde_json::json!({
                    "text": format!(" {part}"),
                    "offsets": { "from": cur_ms, "to": end_ms.max(cur_ms + 30) }
                }));
                cur_ms = end_ms;
            }
        }
        out_segments.push(serde_json::json!({
            "offsets": { "from": seg_from_ms, "to": seg_to_ms },
            "text": seg_text,
            "tokens": tokens_json
        }));
    }

    if out_segments.is_empty() {
        return None;
    }

    let doc = serde_json::json!({
        "transcription": out_segments
    });
    let encoded = serde_json::to_string(&doc).ok()?;
    Some((encoded, total_words))
}
