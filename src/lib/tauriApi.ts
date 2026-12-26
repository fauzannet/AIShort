import { invoke } from "@tauri-apps/api/core";
import type {
  AppUpdateInfo,
  AspectRatioMode,
  AudioTimelineClip,
  AutoCutResponse,
  DefaultBgmCatalogItem,
  EnvironmentStatus,
  ExportVideoResult,
  GenerateSubtitlesResponse,
  GenerateVisualSfxResponse,
  MasterAudioAsset,
  ModelBenchmarkResult,
  ModelsInventoryResponse,
  OpenAiModelInfo,
  OpenAiProviderConfig,
  RawVideoAsset,
  SfxPackItem,
  SubtitleCue,
  SubtitleStyleSettings,
  TextOverlayClip,
  TimelineClip,
  VisualCandidate,
  VisualOverlayCue,
  VisualStylePreset,
  WhisperComputeDevice,
  WhisperModelStatus,
} from "../types/editor";

export async function checkEnvironment(): Promise<EnvironmentStatus> {
  return invoke<EnvironmentStatus>("check_environment");
}

export async function setStorageDirectory(
  path: string
): Promise<EnvironmentStatus> {
  return invoke<EnvironmentStatus>("set_storage_directory", { path });
}

export async function installMissingEngines(): Promise<EnvironmentStatus> {
  return invoke<EnvironmentStatus>("install_missing_engines");
}

export async function cancelAllProcesses(): Promise<void> {
  return invoke<void>("cancel_all_processes");
}

export async function cancelAutoCut(): Promise<void> {
  return invoke<void>("cancel_auto_cut");
}

export async function cancelExport(): Promise<void> {
  return invoke<void>("cancel_export");
}

export async function cancelSetupInstall(): Promise<void> {
  return invoke<void>("cancel_setup_install");
}

export async function openPathInExplorer(path: string): Promise<void> {
  return invoke<void>("open_path_in_explorer", { path });
}

export async function openMediaFile(path: string): Promise<void> {
  return invoke<void>("open_media_file", { path });
}

export async function saveAutosaveDraft(contents: string): Promise<void> {
  return invoke<void>("save_autosave_draft", { contents });
}

export async function loadAutosaveDraft(): Promise<string | null> {
  return invoke<string | null>("load_autosave_draft");
}

export async function clearAutosaveDraft(): Promise<void> {
  return invoke<void>("clear_autosave_draft");
}

export async function getCacheSize(): Promise<number> {
  return invoke<number>("get_cache_size");
}

export async function clearCache(keepPaths: string[]): Promise<number> {
  return invoke<number>("clear_cache", { keepPaths });
}

export async function getDownloadCacheSize(): Promise<number> {
  return invoke<number>("get_download_cache_size");
}

export async function clearDownloadCache(): Promise<number> {
  return invoke<number>("clear_download_cache");
}

export async function listInstalledModels(): Promise<ModelsInventoryResponse> {
  return invoke<ModelsInventoryResponse>("list_installed_models");
}

export async function listOpenAiModels(
  baseUrl: string,
  apiKey?: string
): Promise<OpenAiModelInfo[]> {
  return invoke<OpenAiModelInfo[]>("list_openai_models", {
    baseUrl,
    apiKey: apiKey?.trim() ? apiKey.trim() : null,
  });
}

export async function pullModel(modelName: string): Promise<void> {
  return invoke<void>("pull_model", { modelName });
}

export async function cancelModelPull(modelName: string): Promise<void> {
  return invoke<void>("cancel_model_pull", { modelName });
}

export async function deleteModel(modelName: string): Promise<void> {
  return invoke<void>("delete_model", { modelName });
}

export async function importRawVideos(paths: string[]): Promise<RawVideoAsset[]> {
  return invoke<RawVideoAsset[]>("import_raw_videos", { paths });
}

export async function ensureVideoProxy(
  videoId: string,
  path: string
): Promise<string> {
  return invoke<string>("ensure_video_proxy", { videoId, path });
}

export async function decodePreviewFrame(
  path: string,
  timeSec: number,
  maxDim: number,
  isPlaying: boolean,
  slot: "A" | "B"
): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("decode_preview_frame", {
    path,
    timeSec,
    maxDim,
    isPlaying,
    slot,
  });
}

export async function stopPreviewDecoders(): Promise<void> {
  return invoke<void>("stop_preview_decoders");
}

export async function prioritizeVideoProxy(videoId: string): Promise<void> {
  return invoke<void>("prioritize_video_proxy", { videoId });
}

export async function importMasterAudio(path: string): Promise<MasterAudioAsset> {
  return invoke<MasterAudioAsset>("import_master_audio", { path });
}

export async function listDefaultBgmAssets(): Promise<MasterAudioAsset[]> {
  return invoke<MasterAudioAsset[]>("list_default_bgm_assets");
}

export async function listDefaultBgmCatalog(): Promise<DefaultBgmCatalogItem[]> {
  return invoke<DefaultBgmCatalogItem[]>("list_default_bgm_catalog");
}

export async function downloadDefaultBgmTracks(
  ids?: string[]
): Promise<MasterAudioAsset[]> {
  return invoke<MasterAudioAsset[]>("download_default_bgm_tracks", {
    ids: ids && ids.length > 0 ? ids : undefined,
  });
}

export async function deleteDefaultBgmTrack(
  id: string
): Promise<DefaultBgmCatalogItem[]> {
  return invoke<DefaultBgmCatalogItem[]>("delete_default_bgm_track", { id });
}

export async function autoGenerateCut(payload: {
  videos: { id: string; name: string; path: string; duration: number }[];
  audioDuration: number;
  audioPath?: string;
  directorRules: string;
  visionModel: string;
  directorModel: string;
  beatSync: boolean;
  beatTimes: number[];
  subtitleCues?: SubtitleCue[];
  aiConfig?: OpenAiProviderConfig;
}): Promise<AutoCutResponse> {
  return invoke<AutoCutResponse>("auto_generate_cut", { request: payload });
}

export async function rebalanceTimelineClips(
  clips: TimelineClip[],
  audioDuration: number
): Promise<TimelineClip[]> {
  return invoke<TimelineClip[]>("rebalance_timeline_clips", {
    clips,
    audioDuration,
  });
}

export async function snapTimelineToBeats(
  clips: TimelineClip[],
  beatTimes: number[],
  audioDuration: number
): Promise<TimelineClip[]> {
  return invoke<TimelineClip[]>("snap_timeline_to_beats", {
    clips,
    beatTimes,
    audioDuration,
  });
}

export async function saveProjectFile(
  path: string,
  contents: string
): Promise<void> {
  return invoke<void>("save_project_file", { path, contents });
}

export async function loadProjectFile(path: string): Promise<string> {
  return invoke<string>("load_project_file", { path });
}

export async function listWhisperModels(): Promise<WhisperModelStatus[]> {
  return invoke<WhisperModelStatus[]>("list_whisper_models");
}

export async function downloadWhisperModel(
  modelId: string
): Promise<WhisperModelStatus[]> {
  return invoke<WhisperModelStatus[]>("download_whisper_model", { modelId });
}

export async function cancelWhisperDownload(): Promise<void> {
  return invoke<void>("cancel_whisper_download");
}

export async function deleteWhisperModel(
  modelId: string
): Promise<WhisperModelStatus[]> {
  return invoke<WhisperModelStatus[]>("delete_whisper_model", { modelId });
}

export async function generateAutoSubtitles(payload: {
  audioPath: string;
  audioDuration: number;
  audioClips: Omit<AudioTimelineClip, "waveformPeaks">[];
  videoClips?: TimelineClip[];
  modelId: string;
  language: string;
  directorRules?: string;
  directorModel?: string;
  suggestedWords?: string[];
  aiConfig?: OpenAiProviderConfig;
  computeDevice?: WhisperComputeDevice;
}): Promise<GenerateSubtitlesResponse> {
  return invoke<GenerateSubtitlesResponse>("generate_auto_subtitles", { request: payload });
}

export async function detectSpeechSegments(
  path: string,
  sourceStart: number,
  duration: number
): Promise<[number, number][]> {
  return invoke<[number, number][]>("detect_speech_segments", {
    path,
    sourceStart,
    duration,
  });
}

export async function getSfxPack(): Promise<SfxPackItem[]> {
  return invoke<SfxPackItem[]>("get_sfx_pack");
}

export async function searchVisualCandidates(
  query: string,
  limit = 9,
  pexelsApiKey?: string,
  unsplashAccessKey?: string
): Promise<VisualCandidate[]> {
  return invoke<VisualCandidate[]>("search_visual_candidates", {
    query,
    limit,
    pexelsApiKey: pexelsApiKey?.trim() || undefined,
    unsplashAccessKey: unsplashAccessKey?.trim() || undefined,
  });
}

export async function generateVisualSfxOverlays(payload: {
  cues: SubtitleCue[];
  directorModel?: string;
  visionModel?: string;
  directorRules?: string;
  suggestedWords?: string[];
  maxDuration?: number;
  videoClips?: Array<{
    timelineStart: number;
    timelineEnd: number;
    label?: string;
    actionDescription?: string;
  }>;
  aiConfig?: OpenAiProviderConfig;
  pexelsApiKey?: string;
  unsplashAccessKey?: string;
  visualStylePreset?: VisualStylePreset;
  aiImageGenFallback?: boolean;
}): Promise<GenerateVisualSfxResponse> {
  return invoke<GenerateVisualSfxResponse>("generate_visual_sfx_overlays", {
    request: payload,
  });
}

export async function exportVerticalVideo(payload: {
  clips: TimelineClip[];
  visualCues?: VisualOverlayCue[];
  textClips?: TextOverlayClip[];
  subtitleCues?: SubtitleCue[];
  subtitleStyle?: SubtitleStyleSettings;
  audioPath: string;
  audioDuration: number;
  outputPath: string;
  scaleMode: "crop" | "fit";
  aspectRatio?: AspectRatioMode;
  targetFps: 30 | 60;
  transitionMode: string;
  audioClips: Omit<AudioTimelineClip, "waveformPeaks">[];
  masterVolume: number;
  masterMuted: boolean;
  bgmVolume: number;
  bgmMuted: boolean;
  sfxVolume?: number;
  sfxMuted?: boolean;
}): Promise<ExportVideoResult> {
  return invoke<ExportVideoResult>("export_vertical_video", { request: payload });
}

export async function checkAppUpdate(): Promise<AppUpdateInfo> {
  return invoke<AppUpdateInfo>("check_app_update");
}

export async function downloadAndInstallUpdate(
  downloadUrl: string,
  fileName: string
): Promise<void> {
  return invoke<void>("download_and_install_update", {
    downloadUrl,
    fileName,
  });
}

export async function benchmarkOllamaModel(
  modelName: string
): Promise<ModelBenchmarkResult> {
  return invoke<ModelBenchmarkResult>("benchmark_ollama_model", { modelName });
}

export async function benchmarkWhisperModel(
  modelId: string,
  computeDevice?: WhisperComputeDevice
): Promise<ModelBenchmarkResult> {
  return invoke<ModelBenchmarkResult>("benchmark_whisper_model", {
    modelId,
    computeDevice,
  });
}

export async function toggleWindowFullscreen(): Promise<boolean> {
  return invoke<boolean>("toggle_window_fullscreen");
}
