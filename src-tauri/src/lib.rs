mod audio_dsp;
mod bgm_catalog;
mod clip_scorer;
mod env_manager;
mod export_filters;
mod image_engine;
mod native_audio_engine;
mod ollama_manager;
mod preview_engine;
mod render_cache;
mod subtitle_engine;
mod updater_engine;
mod video_engine;
mod visual_sfx_engine;
mod whisper_engine;
mod yt_audio_library;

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
            env_manager::cancel_render_cache,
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
            preview_engine::get_preview_decoder_info,
            preview_engine::decode_preview_frame,
            preview_engine::stop_preview_decoders,
            preview_engine::prioritize_video_proxy,
            native_audio_engine::sync_native_audio_scene,
            native_audio_engine::set_native_audio_playback,
            native_audio_engine::get_native_audio_clock,
            native_audio_engine::preview_single_audio_file,
            native_audio_engine::stop_single_audio_preview,
            native_audio_engine::get_single_audio_preview_status,
            render_cache::get_render_cache_status,
            render_cache::prerender_timeline_cache,
            render_cache::clear_render_cache,
            video_engine::import_master_audio,
            bgm_catalog::list_default_bgm_assets,
            bgm_catalog::list_default_bgm_catalog,
            bgm_catalog::download_default_bgm_tracks,
            bgm_catalog::delete_default_bgm_track,
            yt_audio_library::list_yt_audio_library,
            yt_audio_library::search_yt_audio_library_online,
            yt_audio_library::download_yt_audio_track,
            yt_audio_library::load_downloaded_yt_audio_asset,
            yt_audio_library::delete_yt_audio_track,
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
            native_audio_engine::shutdown_native_audio_engine();
            shutdown_preview_decoders(&state);
            shutdown_whisper_daemon(&state);
            shutdown_ollama_daemon(&state);
            clear_runtime_cache_on_lifecycle(app_handle, &state);
        }
    });
}
