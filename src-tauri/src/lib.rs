mod audio_dsp;
mod clip_scorer;
mod env_manager;
mod image_engine;
mod ollama_manager;
mod preview_engine;
mod subtitle_engine;
mod updater_engine;
mod video_engine;
mod visual_sfx_engine;
mod whisper_engine;

use env_manager::{
    clear_runtime_cache_on_lifecycle, shutdown_ollama_daemon, shutdown_preview_decoders,
    shutdown_whisper_daemon, AppState,
};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AppState::default())
        .setup(|app| {
            let state = app.state::<AppState>();
            clear_runtime_cache_on_lifecycle(app.handle(), &state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            env_manager::check_environment,
            env_manager::set_storage_directory,
            env_manager::install_missing_engines,
            env_manager::cancel_all_processes,
            env_manager::cancel_auto_cut,
            env_manager::cancel_export,
            env_manager::cancel_setup_install,
            env_manager::open_path_in_explorer,
            env_manager::open_media_file,
            env_manager::save_autosave_draft,
            env_manager::load_autosave_draft,
            env_manager::clear_autosave_draft,
            env_manager::get_cache_size,
            env_manager::clear_cache,
            env_manager::get_download_cache_size,
            env_manager::clear_download_cache,
            env_manager::toggle_window_fullscreen,
            ollama_manager::list_installed_models,
            ollama_manager::list_openai_models,
            ollama_manager::pull_model,
            ollama_manager::cancel_model_pull,
            ollama_manager::delete_model,
            ollama_manager::benchmark_ollama_model,
            video_engine::import_raw_videos,
            video_engine::ensure_video_proxy,
            preview_engine::decode_preview_frame,
            preview_engine::stop_preview_decoders,
            preview_engine::prioritize_video_proxy,
            video_engine::import_master_audio,
            video_engine::list_default_bgm_assets,
            video_engine::list_default_bgm_catalog,
            video_engine::download_default_bgm_tracks,
            video_engine::delete_default_bgm_track,
            video_engine::auto_generate_cut,
            video_engine::rebalance_timeline_clips,
            video_engine::snap_timeline_to_beats,
            video_engine::save_project_file,
            video_engine::load_project_file,
            video_engine::export_vertical_video,
            audio_dsp::detect_speech_segments,
            subtitle_engine::list_whisper_models,
            subtitle_engine::download_whisper_model,
            subtitle_engine::cancel_whisper_download,
            subtitle_engine::delete_whisper_model,
            subtitle_engine::generate_auto_subtitles,
            subtitle_engine::benchmark_whisper_model,
            visual_sfx_engine::get_sfx_pack,
            visual_sfx_engine::search_visual_candidates,
            visual_sfx_engine::generate_visual_sfx_overlays,
            updater_engine::check_app_update,
            updater_engine::download_and_install_update
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            shutdown_preview_decoders(&state);
            shutdown_whisper_daemon(&state);
            shutdown_ollama_daemon(&state);
            clear_runtime_cache_on_lifecycle(app_handle, &state);
        }
    });
}
