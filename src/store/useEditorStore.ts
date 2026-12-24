import { create } from "zustand";
import type {
  AiProviderMode,
  AiSpeedTelemetryEvent,
  AppUpdateInfo,
  AppUpdateProgressEvent,
  AspectRatioMode,
  AudioTimelineClip,
  AudioTrackKind,
  AutoCutProgressEvent,
  CandidateScene,
  DefaultBgmCatalogItem,
  DefaultBgmProgressEvent,
  EnvironmentStatus,
  ExportProgressEvent,
  ExportVideoResult,
  InstalledModel,
  LockedTracksState,
  MasterAudioAsset,
  ModelPullProgressEvent,
  OpenAiModelInfo,
  OpenAiProviderConfig,
  RawVideoAsset,
  RecommendedModel,
  SavedProjectPayload,
  SetupProgressEvent,
  SfxKind,
  SfxPackItem,
  SubtitleCue,
  SubtitleProgressEvent,
  SubtitleStylePreset,
  SubtitleStyleSettings,
  TextOverlayClip,
  TimelineClip,
  TimelineTrackKey,
  VisualCandidate,
  VisualOverlayCue,
  VisualSfxProgressEvent,
  VisualStylePreset,
  WhisperComputeDevice,
  WhisperModelStatus,
} from "../types/editor";
import {
  formatBytes,
  formatProcessDurationId,
  resolveWhisperEffectiveDeviceLabel,
} from "../lib/formatters";
import {
  autoGenerateCut,
  cancelAllProcesses as cancelAllProcessesApi,
  cancelExport,
  cancelModelPull,
  cancelSetupInstall,
  cancelWhisperDownload,
  checkAppUpdate,
  checkEnvironment,
  clearAutosaveDraft,
  clearCache,
  clearDownloadCache,
  deleteModel,
  deleteDefaultBgmTrack,
  deleteWhisperModel,
  detectSpeechSegments,
  downloadAndInstallUpdate,
  downloadDefaultBgmTracks,
  downloadWhisperModel,
  exportVerticalVideo,
  generateAutoSubtitles,
  generateVisualSfxOverlays,
  getCacheSize,
  getDownloadCacheSize,
  getSfxPack,
  importMasterAudio,
  importRawVideos,
  installMissingEngines,
  listDefaultBgmAssets,
  listDefaultBgmCatalog,
  listInstalledModels,
  listOpenAiModels,
  listWhisperModels,
  loadAutosaveDraft,
  loadProjectFile,
  pullModel,
  saveAutosaveDraft,
  saveProjectFile,
  searchVisualCandidates,
  setStorageDirectory,
  snapTimelineToBeats,
} from "../lib/tauriApi";

export type LeftTab = "videos" | "audio" | "captions" | "visuals" | "transitions" | "rules";
export type ModelManagerTab = "ollama" | "openai" | "whisper";
export type ScaleMode = "crop" | "fit";
export type PreviewMode = "timeline" | "raw";
export type TransitionMode = string;
export type TimelineTool = "select" | "blade" | "slip";
export type SafeZoneMode = "none" | "tiktok" | "reels" | "shorts";

export interface AppNotification {
  id: string;
  type: "info" | "success" | "error";
  text: string;
  timeLabel: string;
  read: boolean;
}

function appendNotification(
  prev: AppNotification[],
  type: "info" | "success" | "error",
  text: string
): AppNotification[] {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const item: AppNotification = {
    id: crypto.randomUUID ? crypto.randomUUID() : `notif_${Date.now()}_${Math.random()}`,
    type,
    text,
    timeLabel: `${hh}:${mm}:${ss}`,
    read: false,
  };
  return [item, ...prev].slice(0, 30);
}

interface TimelineHistorySnapshot {
  timelineClips: TimelineClip[];
  audioClips: AudioTimelineClip[];
  visualCues: VisualOverlayCue[];
  textClips: TextOverlayClip[];
  subtitleCues: SubtitleCue[];
}

interface EditorState {
  envStatus: EnvironmentStatus | null;
  checkingEnv: boolean;
  installingEngines: boolean;
  setupProgress: SetupProgressEvent | null;
  setupError: string | null;
  setupWizardOpen: boolean;

  modelManagerOpen: boolean;
  modelManagerTab: ModelManagerTab;
  exportModalOpen: boolean;
  replaceTargetClipId: string | null;

  ollamaOnline: boolean;
  installedModels: InstalledModel[];
  recommendedModels: RecommendedModel[];
  aiProvider: AiProviderMode;
  visionProvider: AiProviderMode;
  directorProvider: AiProviderMode;
  openaiBaseUrl: string;
  openaiApiKey: string;
  pexelsApiKey: string;
  unsplashAccessKey: string;
  visualStylePreset: VisualStylePreset;
  aiImageGenFallback: boolean;
  openaiModels: OpenAiModelInfo[];
  openaiVisionModel: string;
  openaiDirectorModel: string;
  ollamaVisionModel: string;
  ollamaDirectorModel: string;
  isLoadingOpenAiModels: boolean;
  openaiError: string | null;
  selectedVisionModel: string;
  selectedDirectorModel: string;
  pullingModels: Record<string, ModelPullProgressEvent>;
  modelError: string | null;

  leftTab: LeftTab;
  rawVideos: RawVideoAsset[];
  masterAudio: MasterAudioAsset | null;
  bgmLibrary: MasterAudioAsset[];
  defaultBgmCatalog: DefaultBgmCatalogItem[];
  isDownloadingDefaultBgm: boolean;
  defaultBgmProgress: DefaultBgmProgressEvent | null;
  directorRules: string;
  suggestedVisualWords: string[];
  storylineSummary: string;

  timelineClips: TimelineClip[];
  audioClips: AudioTimelineClip[];
  visualCues: VisualOverlayCue[];
  textClips: TextOverlayClip[];
  subtitleCues: SubtitleCue[];
  subtitleStyle: SubtitleStyleSettings;
  subtitlePresets: SubtitleStylePreset[];
  subtitleModelId: string;
  subtitleLanguage: string;
  subtitleDevice: WhisperComputeDevice;
  whisperModels: WhisperModelStatus[];
  isGeneratingSubtitles: boolean;
  isDownloadingWhisperModel: boolean;
  downloadingWhisperModelId: string | null;
  subtitleProgress: SubtitleProgressEvent | null;
  sfxPack: SfxPackItem[];
  sfxTrackVolume: number;
  sfxTrackMuted: boolean;
  autoIncludeVisualSfx: boolean;
  isGeneratingVisualSfx: boolean;
  visualSfxProgress: VisualSfxProgressEvent | null;
  candidateScenes: CandidateScene[];
  historyPast: TimelineHistorySnapshot[];
  historyFuture: TimelineHistorySnapshot[];

  selectedClipId: string | null;
  selectedClipIds: string[];
  selectedAudioClipId: string | null;
  selectedAudioClipIds: string[];
  selectedVisualId: string | null;
  selectedVisualIds: string[];
  selectedTextClipId: string | null;
  selectedTextClipIds: string[];
  selectedSubtitleId: string | null;
  selectedSubtitleIds: string[];
  selectedTransitionClipId: string | null;
  draggedTransitionId: string | null;
  selectedRawVideoIds: string[];
  lastSelectedRawVideoId: string | null;
  masterTrackVolume: number;
  masterTrackMuted: boolean;
  bgmTrackVolume: number;
  bgmTrackMuted: boolean;

  previewMode: PreviewMode;
  activeRawPreviewId: string | null;
  scaleMode: ScaleMode;
  aspectRatio: AspectRatioMode;
  exportFps: 30 | 60;
  transitionMode: TransitionMode;
  isRemovingSilence: boolean;
  beatSyncEnabled: boolean;
  magneticSnapEnabled: boolean;
  safeZoneMode: SafeZoneMode;
  isPlaying: boolean;
  currentTime: number;
  timelineZoom: number;
  timelineTool: TimelineTool;
  autoSyncAudioLock: boolean;
  lockedTracks: LockedTracksState;

  cacheSizeBytes: number;
  downloadCacheSizeBytes: number;
  processEpoch: number;
  processStartedAt: number | null;
  isGeneratingCut: boolean;
  isRunningFullAutoEdit: boolean;
  autoCutProgress: AutoCutProgressEvent | null;
  aiSpeedTelemetry: AiSpeedTelemetryEvent | null;
  aiTelemetryHistory: AiSpeedTelemetryEvent[];
  notifications: AppNotification[];
  autosaveDraftAvailable: string | null;

  isExporting: boolean;
  exportProgress: ExportProgressEvent | null;
  lastExportResult: ExportVideoResult | null;
  exportError: string | null;

  updateModalOpen: boolean;
  checkingUpdate: boolean;
  downloadingUpdate: boolean;
  updateInfo: AppUpdateInfo | null;
  updateProgress: AppUpdateProgressEvent | null;
  updateError: string | null;

  setSetupWizardOpen: (open: boolean) => void;
  setDefaultBgmProgress: (evt: DefaultBgmProgressEvent | null) => void;
  setUpdateModalOpen: (open: boolean) => void;
  setUpdateProgress: (evt: AppUpdateProgressEvent | null) => void;
  checkForUpdates: (silent?: boolean) => Promise<void>;
  runInstallUpdate: () => Promise<void>;
  setModelManagerOpen: (open: boolean, tab?: ModelManagerTab) => void;
  setModelManagerTab: (tab: ModelManagerTab) => void;
  setExportModalOpen: (open: boolean) => void;
  setReplaceTargetClipId: (clipId: string | null) => void;
  setLeftTab: (tab: LeftTab) => void;
  setSelectedVisionModel: (model: string) => void;
  setSelectedDirectorModel: (model: string) => void;
  setAiProvider: (provider: AiProviderMode) => void;
  setVisionProvider: (provider: AiProviderMode) => void;
  setDirectorProvider: (provider: AiProviderMode) => void;
  setOpenaiBaseUrl: (url: string) => void;
  setOpenaiApiKey: (key: string) => void;
  setPexelsApiKey: (key: string) => void;
  setUnsplashAccessKey: (key: string) => void;
  setVisualStylePreset: (preset: VisualStylePreset) => void;
  setAiImageGenFallback: (enabled: boolean) => void;
  fetchOpenAiModels: (silent?: boolean) => Promise<void>;
  setDirectorRules: (rules: string) => void;
  addSuggestedVisualWords: (rawInput: string) => void;
  removeSuggestedVisualWord: (word: string) => void;
  clearSuggestedVisualWords: () => void;
  setScaleMode: (mode: ScaleMode) => void;
  setAspectRatio: (ratio: AspectRatioMode) => void;
  setExportFps: (fps: 30 | 60) => void;
  setTransitionMode: (mode: TransitionMode) => void;
  setBeatSyncEnabled: (enabled: boolean) => void;
  setMagneticSnapEnabled: (enabled: boolean) => void;
  setSafeZoneMode: (mode: SafeZoneMode) => void;
  setIsPlaying: (playing: boolean) => void;
  togglePlayback: () => void;
  setCurrentTime: (time: number) => void;
  setTimelineZoom: (zoom: number) => void;
  setTimelineTool: (tool: TimelineTool) => void;
  setAutoSyncAudioLock: (lock: boolean) => void;
  toggleTrackLock: (track: TimelineTrackKey) => void;
  setSelectedClipId: (id: string | null) => void;
  setSelectedAudioClipId: (id: string | null) => void;
  setSelectedVisualId: (id: string | null) => void;
  setSelectedTextClipId: (id: string | null) => void;
  setSelectedSubtitleId: (id: string | null) => void;
  selectTransitionBoundary: (clipId: string | null) => void;
  setDraggedTransitionId: (id: string | null) => void;
  setClipTransition: (
    clipId: string,
    transitionIn: string,
    duration?: number,
    recordHistory?: boolean
  ) => void;
  applyTransitionToAllClips: (transitionIn: string, duration?: number) => void;
  previewTransitionBoundary: (clipId: string) => void;
  selectTimelineItem: (
    kind: "video" | "audio" | "visual" | "text" | "subtitle",
    id: string,
    opts?: { shiftKey?: boolean; ctrlKey?: boolean }
  ) => void;
  selectTimelineMarquee: (selection: {
    videoIds: string[];
    audioIds: string[];
    visualIds: string[];
    textIds: string[];
    subtitleIds: string[];
    additive?: boolean;
  }) => void;
  moveSelectedTimelineItemsByDelta: (
    deltaSec: number,
    origins: {
      audio: Record<string, number>;
      visual: Record<string, number>;
      text: Record<string, number>;
      subtitle: Record<string, number>;
    }
  ) => void;
  bulkUpdateSelectedVideoClips: (patch: Partial<TimelineClip>) => void;
  bulkUpdateSelectedVisualCues: (patch: Partial<VisualOverlayCue>) => void;
  bulkUpdateSelectedAudioClips: (patch: Partial<AudioTimelineClip>) => void;
  bulkUpdateSelectedTextClips: (patch: Partial<TextOverlayClip>) => void;
  clearTimelineSelection: () => void;
  setSfxTrackVolume: (vol: number) => void;
  setSfxTrackMuted: (muted: boolean) => void;
  setAutoIncludeVisualSfx: (enabled: boolean) => void;
  setVisualSfxProgress: (evt: VisualSfxProgressEvent | null) => void;
  refreshSfxPack: () => Promise<void>;
  runAutoGenerateVisualSfx: () => Promise<boolean>;
  addVisualCueAtPlayhead: (localPath?: string, keyword?: string) => Promise<void>;
  addManualVisualCueWithSearch: (
    keyword: string
  ) => Promise<{ ok: boolean; count: number; error?: string }>;
  searchAndUpdateVisualCandidates: (
    visualId: string,
    query: string
  ) => Promise<{ ok: boolean; count: number; error?: string }>;
  changeVisualSfxType: (visualId: string, sfxType: SfxKind) => Promise<void>;
  updateVisualCue: (id: string, patch: Partial<VisualOverlayCue>, recordHistory?: boolean) => void;
  moveVisualCue: (id: string, newStart: number, recordHistory?: boolean) => void;
  trimVisualCue: (id: string, side: "left" | "right", newBoundary: number, recordHistory?: boolean) => void;
  deleteVisualCue: (id: string) => void;
  clearVisualCues: () => void;
  setSubtitleModelId: (modelId: string) => void;
  setSubtitleLanguage: (lang: string) => void;
  setSubtitleDevice: (device: WhisperComputeDevice) => void;
  setSubtitleProgress: (evt: SubtitleProgressEvent | null) => void;
  refreshWhisperModels: () => Promise<void>;
  runDownloadWhisperModel: (modelId: string) => Promise<void>;
  cancelDownloadWhisperModel: () => Promise<void>;
  runDeleteWhisperModel: (modelId: string) => Promise<void>;
  runAutoGenerateSubtitles: () => Promise<boolean>;
  updateSubtitleStyle: (patch: Partial<SubtitleStyleSettings>) => void;
  saveSubtitlePreset: (name: string) => void;
  applySubtitlePreset: (presetId: string) => void;
  deleteSubtitlePreset: (presetId: string) => void;
  updateSubtitleCue: (id: string, patch: Partial<SubtitleCue>, recordHistory?: boolean) => void;
  moveSubtitleCue: (id: string, newStart: number, recordHistory?: boolean) => void;
  trimSubtitleCue: (id: string, side: "left" | "right", newBoundary: number, recordHistory?: boolean) => void;
  deleteSubtitleCue: (id: string) => void;
  clearSubtitles: () => void;
  setMasterTrackVolume: (vol: number) => void;
  setMasterTrackMuted: (muted: boolean) => void;
  setBgmTrackVolume: (vol: number) => void;
  setBgmTrackMuted: (muted: boolean) => void;
  setPreviewRawVideo: (videoId: string) => void;
  setPreviewTimeline: () => void;
  pushNotification: (type: "info" | "success" | "error", text: string) => void;
  markNotificationsRead: () => void;
  clearNotifications: () => void;

  setSetupProgress: (evt: SetupProgressEvent) => void;
  setPullProgress: (evt: ModelPullProgressEvent) => void;
  setAutoCutProgress: (evt: AutoCutProgressEvent) => void;
  setExportProgress: (evt: ExportProgressEvent) => void;
  pushAiSpeedTelemetry: (evt: AiSpeedTelemetryEvent) => void;
  setVideoProxyPath: (videoId: string, proxyPath: string) => void;

  refreshEnvironment: () => Promise<void>;
  changeStorageDirectory: (path: string) => Promise<void>;
  runAutoInstallEngines: () => Promise<void>;
  cancelAutoInstallEngines: () => Promise<void>;
  refreshModels: () => Promise<void>;
  autoSelectBestModels: () => void;
  downloadModel: (modelName: string) => Promise<void>;
  cancelDownloadModel: (modelName: string) => Promise<void>;
  removeModel: (modelName: string) => Promise<void>;
  refreshCacheSize: () => Promise<void>;
  clearAppCache: () => Promise<void>;
  refreshDownloadCacheSize: () => Promise<void>;
  clearAppDownloadCache: () => Promise<void>;

  addRawVideos: (paths: string[]) => Promise<void>;
  addRawVideosToTimeline: (videoIds: string[]) => void;
  runRemoveSilenceOnClip: (clipId?: string) => Promise<void>;
  selectRawVideo: (
    videoId: string,
    opts?: { shiftKey?: boolean; ctrlKey?: boolean; orderedIds?: string[] }
  ) => void;
  removeRawVideo: (videoId: string) => void;
  removeSelectedRawVideos: () => void;
  clearAllRawVideos: () => void;
  loadMasterAudio: (path: string) => Promise<void>;
  clearMasterAudio: () => void;
  addBgmAudioFiles: (paths: string[]) => Promise<void>;
  loadDefaultBgmLibrary: () => Promise<void>;
  refreshDefaultBgmCatalog: () => Promise<void>;
  downloadDefaultBgm: (ids?: string[]) => Promise<void>;
  deleteDefaultBgmTrackFromDisk: (id: string, localPath: string | null) => Promise<void>;
  removeBgmFromLibrary: (path: string) => void;
  addAudioClipToTrack: (asset: MasterAudioAsset, track: AudioTrackKind) => void;

  runAutoGenerateCut: (options?: { skipAutoVisualSfx?: boolean }) => Promise<boolean>;
  runFullAutoEdit: () => Promise<void>;
  cancelAllProcesses: () => Promise<void>;
  cancelCurrentAutoCut: () => Promise<void>;

  pushUndoSnapshot: () => void;
  undoTimeline: () => void;
  redoTimeline: () => void;
  reorderClips: (fromIndex: number, toIndex: number) => void;
  deleteClip: (clipId: string) => void;
  duplicateClip: (clipId: string) => void;
  updateClipDuration: (clipId: string, newDuration: number, recordHistory?: boolean) => void;
  leftTrimVideoClip: (clipId: string, newSourceStart: number, newDuration: number, recordHistory?: boolean) => void;
  updateClipProps: (clipId: string, patch: Partial<TimelineClip>, recordHistory?: boolean) => void;
  slipClipSourceStart: (clipId: string, newSourceStart: number, recordHistory?: boolean) => void;
  updateClipRole: (clipId: string, role: "HOOK" | "BODY" | "OUTRO") => void;
  addTextClip: (text?: string, startSec?: number) => void;
  updateTextClip: (id: string, patch: Partial<TextOverlayClip>, recordHistory?: boolean) => void;
  moveTextClip: (id: string, newStart: number, recordHistory?: boolean) => void;
  trimTextClip: (id: string, side: "left" | "right", newBoundary: number, recordHistory?: boolean) => void;
  deleteTextClip: (id: string) => void;
  replaceClipWithCandidate: (clipId: string, candidate: CandidateScene) => void;
  shuffleBodyClips: () => void;
  splitClipAtPlayhead: () => void;
  splitSpecificClipAt: (kind: "video" | "audio", clipId: string, splitTime: number) => void;
  trimClipSideToPlayhead: (side: "left" | "right") => void;
  deleteSelectedClip: () => void;
  clearTimeline: () => void;
  clearProject: () => void;
  runSnapToBeats: () => Promise<void>;

  moveAudioClip: (clipId: string, newStart: number, recordHistory?: boolean) => void;
  trimAudioClip: (
    clipId: string,
    side: "left" | "right",
    newBoundary: number,
    recordHistory?: boolean
  ) => void;
  updateAudioClipVolume: (clipId: string, volume: number) => void;
  updateAudioClipFade: (
    clipId: string,
    patch: { fadeIn?: number; fadeOut?: number },
    recordHistory?: boolean
  ) => void;
  toggleAudioClipMute: (clipId: string) => void;
  deleteAudioClip: (clipId: string) => void;

  saveProject: (path: string) => Promise<void>;
  loadProject: (path: string) => Promise<void>;
  checkAutosaveDraft: () => Promise<void>;
  persistAutosaveDraft: () => Promise<void>;
  restoreAutosaveDraft: () => void;
  dismissAutosaveDraft: () => Promise<void>;
  runExportVideo: (outputPath: string) => Promise<void>;
  cancelCurrentExport: () => Promise<void>;
}

const SUBTITLE_PRESETS_KEY = "autocut_custom_subtitle_presets_v1";

const BUILTIN_SUBTITLE_PRESETS: SubtitleStylePreset[] = [
  {
    id: "builtin_tiktok",
    name: "TikTok Hormozi",
    isBuiltIn: true,
    style: {
      animMode: "karaoke",
      fontFamily: "Impact",
      fontSize: 15,
      outline: 2.5,
      yPct: 76,
      bold: true,
      color: "yellow",
      bgStyle: "shadow",
    },
  },
  {
    id: "builtin_youtube",
    name: "YouTube Box",
    isBuiltIn: true,
    style: {
      animMode: "karaoke",
      fontFamily: "Segoe UI",
      fontSize: 12,
      outline: 2,
      yPct: 80,
      bold: true,
      color: "white",
      bgStyle: "box",
    },
  },
  {
    id: "builtin_cinema",
    name: "Cinema Clean",
    isBuiltIn: true,
    style: {
      animMode: "sentence",
      fontFamily: "Arial",
      fontSize: 11,
      outline: 1,
      yPct: 84,
      bold: false,
      color: "yellow",
      bgStyle: "outline",
    },
  },
  {
    id: "builtin_neon",
    name: "Neon Pop 1 Kata",
    isBuiltIn: true,
    style: {
      animMode: "single",
      fontFamily: "Impact",
      fontSize: 17,
      outline: 3,
      yPct: 72,
      bold: true,
      color: "cyan",
      bgStyle: "outline",
    },
  },
  {
    id: "builtin_emerald",
    name: "Podcast Minimal",
    isBuiltIn: true,
    style: {
      animMode: "karaoke",
      fontFamily: "Montserrat",
      fontSize: 13,
      outline: 2,
      yPct: 78,
      bold: true,
      color: "green",
      bgStyle: "box",
    },
  },
];

function loadSavedSubtitlePresets(): SubtitleStylePreset[] {
  try {
    const raw = localStorage.getItem(SUBTITLE_PRESETS_KEY);
    if (!raw) return BUILTIN_SUBTITLE_PRESETS;
    const custom = JSON.parse(raw) as SubtitleStylePreset[];
    if (!Array.isArray(custom)) return BUILTIN_SUBTITLE_PRESETS;
    return [
      ...BUILTIN_SUBTITLE_PRESETS,
      ...custom.filter((p) => !p.isBuiltIn && p.id && p.name && p.style),
    ];
  } catch {
    return BUILTIN_SUBTITLE_PRESETS;
  }
}

function persistCustomSubtitlePresets(all: SubtitleStylePreset[]): void {
  try {
    const custom = all.filter((p) => !p.isBuiltIn);
    localStorage.setItem(SUBTITLE_PRESETS_KEY, JSON.stringify(custom));
  } catch {
  }
}

const AI_PROVIDER_STORAGE_KEY = "autocut_ai_provider_v1";

interface SavedAiProviderSettings {
  aiProvider: AiProviderMode;
  visionProvider: AiProviderMode;
  directorProvider: AiProviderMode;
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiVisionModel: string;
  openaiDirectorModel: string;
  ollamaVisionModel: string;
  ollamaDirectorModel: string;
  openaiModels: OpenAiModelInfo[];
  pexelsApiKey: string;
  unsplashAccessKey: string;
  visualStylePreset: VisualStylePreset;
  aiImageGenFallback: boolean;
  subtitleModelId: string;
  subtitleLanguage: string;
  subtitleDevice: WhisperComputeDevice;
}

const DEFAULT_AI_PROVIDER_SETTINGS: SavedAiProviderSettings = {
  aiProvider: "ollama",
  visionProvider: "ollama",
  directorProvider: "ollama",
  openaiBaseUrl: "http://localhost:20128/v1",
  openaiApiKey: "",
  openaiVisionModel: "",
  openaiDirectorModel: "",
  ollamaVisionModel: "",
  ollamaDirectorModel: "",
  openaiModels: [],
  pexelsApiKey: "",
  unsplashAccessKey: "",
  visualStylePreset: "auto",
  aiImageGenFallback: false,
  subtitleModelId: "small",
  subtitleLanguage: "id",
  subtitleDevice: "auto",
};

const WHISPER_QUALITY_ORDER = [
  "large-v3-turbo-q8_0",
  "large-v3-turbo-q5_0",
  "large-v3-turbo",
  "large-v3-q5_0",
  "large-v3",
  "medium-q5_0",
  "medium",
  "small-q8_0",
  "small",
  "base",
  "tiny",
];

function pickPreferredInstalledWhisperModel(
  list: WhisperModelStatus[],
  currentId: string
): string {
  if (list.some((m) => m.id === currentId && m.installed)) {
    return currentId;
  }
  for (const id of WHISPER_QUALITY_ORDER) {
    if (list.some((m) => m.id === id && m.installed)) {
      return id;
    }
  }
  return currentId || "small";
}

function loadSavedAiProviderSettings(): SavedAiProviderSettings {
  try {
    const raw = localStorage.getItem(AI_PROVIDER_STORAGE_KEY);
    if (!raw) return DEFAULT_AI_PROVIDER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<SavedAiProviderSettings>;
    const validStyle =
      parsed.visualStylePreset === "editorial" ||
      parsed.visualStylePreset === "food" ||
      parsed.visualStylePreset === "history" ||
      parsed.visualStylePreset === "cinematic"
        ? parsed.visualStylePreset
        : "auto";
    const fallbackProvider: AiProviderMode =
      parsed.aiProvider === "openai" ? "openai" : "ollama";
    const visionProvider: AiProviderMode =
      parsed.visionProvider === "openai"
        ? "openai"
        : parsed.visionProvider === "ollama"
        ? "ollama"
        : fallbackProvider;
    const directorProvider: AiProviderMode =
      parsed.directorProvider === "openai"
        ? "openai"
        : parsed.directorProvider === "ollama"
        ? "ollama"
        : fallbackProvider;
    return {
      aiProvider:
        visionProvider === "openai" || directorProvider === "openai"
          ? "openai"
          : "ollama",
      visionProvider,
      directorProvider,
      openaiBaseUrl:
        typeof parsed.openaiBaseUrl === "string" && parsed.openaiBaseUrl.trim()
          ? parsed.openaiBaseUrl
          : DEFAULT_AI_PROVIDER_SETTINGS.openaiBaseUrl,
      openaiApiKey: typeof parsed.openaiApiKey === "string" ? parsed.openaiApiKey : "",
      openaiVisionModel: typeof parsed.openaiVisionModel === "string" ? parsed.openaiVisionModel : "",
      openaiDirectorModel: typeof parsed.openaiDirectorModel === "string" ? parsed.openaiDirectorModel : "",
      ollamaVisionModel: typeof parsed.ollamaVisionModel === "string" ? parsed.ollamaVisionModel : "",
      ollamaDirectorModel: typeof parsed.ollamaDirectorModel === "string" ? parsed.ollamaDirectorModel : "",
      openaiModels: Array.isArray(parsed.openaiModels)
        ? parsed.openaiModels.filter((m) => m && typeof m.id === "string")
        : [],
      pexelsApiKey: typeof parsed.pexelsApiKey === "string" ? parsed.pexelsApiKey : "",
      unsplashAccessKey: typeof parsed.unsplashAccessKey === "string" ? parsed.unsplashAccessKey : "",
      visualStylePreset: validStyle,
      aiImageGenFallback: parsed.aiImageGenFallback === true,
      subtitleModelId:
        typeof parsed.subtitleModelId === "string" && parsed.subtitleModelId.trim()
          ? parsed.subtitleModelId
          : DEFAULT_AI_PROVIDER_SETTINGS.subtitleModelId,
      subtitleLanguage:
        typeof parsed.subtitleLanguage === "string" && parsed.subtitleLanguage.trim()
          ? parsed.subtitleLanguage
          : DEFAULT_AI_PROVIDER_SETTINGS.subtitleLanguage,
      subtitleDevice:
        parsed.subtitleDevice === "cuda" ||
        parsed.subtitleDevice === "vulkan" ||
        parsed.subtitleDevice === "cpu"
          ? parsed.subtitleDevice
          : "auto",
    };
  } catch {
    return DEFAULT_AI_PROVIDER_SETTINGS;
  }
}

function persistAiProviderSettings(settings: Partial<SavedAiProviderSettings>): void {
  try {
    const merged: SavedAiProviderSettings = {
      ...loadSavedAiProviderSettings(),
      ...settings,
    };
    localStorage.setItem(AI_PROVIDER_STORAGE_KEY, JSON.stringify(merged));
  } catch {
  }
}

function isLikelyVisionModelId(id: string): boolean {
  const low = id.toLowerCase();
  return (
    low.includes("vision") ||
    low.includes("vl") ||
    low.includes("gpt-4o") ||
    low.includes("gpt-4.1") ||
    low.includes("gpt-5") ||
    low.includes("o3") ||
    low.includes("o4") ||
    low.includes("claude-3") ||
    low.includes("claude-sonnet-4") ||
    low.includes("claude-opus-4") ||
    low.includes("claude-haiku-4") ||
    low.includes("gemini") ||
    low.includes("pixtral") ||
    low.includes("llava") ||
    low.includes("moondream") ||
    low.includes("minicpm") ||
    low.includes("glm-4v") ||
    low.includes("grok-2-vision")
  );
}

function pickBestOpenAiModels(models: OpenAiModelInfo[]): { vision: string; director: string } {
  if (models.length === 0) return { vision: "", director: "" };
  const visionCandidate =
    models.find((m) => {
      const low = m.id.toLowerCase();
      return low.includes("gpt-4o-mini") || low.includes("gemini-2") || low.includes("qwen2.5-vl");
    }) ??
    models.find((m) => isLikelyVisionModelId(m.id)) ??
    models[0];
  const directorCandidate =
    models.find((m) => {
      const low = m.id.toLowerCase();
      return (
        low.includes("gpt-4o") ||
        low.includes("gpt-4.1") ||
        low.includes("claude") ||
        low.includes("gemini") ||
        low.includes("qwen") ||
        low.includes("deepseek") ||
        low.includes("llama")
      );
    }) ?? models[0];
  return {
    vision: visionCandidate?.id ?? "",
    director: directorCandidate?.id ?? "",
  };
}

function buildActiveAiConfig(state: {
  visionProvider: AiProviderMode;
  directorProvider: AiProviderMode;
  openaiBaseUrl: string;
  openaiApiKey: string;
}): OpenAiProviderConfig | undefined {
  const useVisionApi = state.visionProvider === "openai";
  const useDirectorApi = state.directorProvider === "openai";
  if ((!useVisionApi && !useDirectorApi) || !state.openaiBaseUrl.trim()) {
    return undefined;
  }
  return {
    provider: useVisionApi || useDirectorApi ? "openai" : "ollama",
    baseUrl: state.openaiBaseUrl.trim(),
    apiKey: state.openaiApiKey.trim(),
    visionProvider: state.visionProvider,
    directorProvider: state.directorProvider,
  };
}

const initialAiSettings = loadSavedAiProviderSettings();

function makeAudioClip(
  asset: MasterAudioAsset,
  track: AudioTrackKind,
  timelineStart: number,
  targetDuration?: number
): AudioTimelineClip {
  const dur = Math.max(
    0.5,
    Math.min(asset.duration, targetDuration ?? asset.duration)
  );
  const roundedStart = Math.round(timelineStart * 1000) / 1000;
  const roundedDur = Math.round(dur * 1000) / 1000;
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `aud_${Date.now()}_${Math.random()}`,
    track,
    name: asset.name,
    path: asset.path,
    sourceStart: 0,
    duration: roundedDur,
    maxDuration: asset.duration,
    timelineStart: roundedStart,
    timelineEnd: Math.round((roundedStart + roundedDur) * 1000) / 1000,
    volume: track === "bgm" ? 0.35 : 1.0,
    muted: false,
    waveformPeaks: asset.waveformPeaks,
  };
}

function recalculateTimeline(
  clips: TimelineClip[],
  audioDuration: number,
  lockToAudio: boolean
): TimelineClip[] {
  if (clips.length === 0) {
    return [];
  }
  const cloned = clips.map((c) => {
    const hardLimit =
      c.sourceDuration && c.sourceDuration > 0.1
        ? Math.max(0.5, c.sourceDuration - c.sourceStart - 0.04)
        : Math.max(0.5, c.maxDuration);
    return {
      ...c,
      maxDuration: Math.min(c.maxDuration, hardLimit),
    };
  });

  if (lockToAudio && audioDuration > 0) {
    for (let pass = 0; pass < 6; pass++) {
      const sum = cloned.reduce((acc, c) => acc + c.duration, 0);
      const diff = audioDuration - sum;
      if (Math.abs(diff) <= 0.002) break;
      if (diff > 0) {
        const slack = cloned.reduce(
          (acc, c) => acc + Math.max(0, c.maxDuration - c.duration),
          0
        );
        if (slack > 0.002) {
          for (const item of cloned) {
            const avail = Math.max(0, item.maxDuration - item.duration);
            item.duration += diff * (avail / slack);
          }
        } else if (sum > 0) {
          const factor = audioDuration / sum;
          for (const item of cloned) {
            item.duration = Math.max(0.5, item.duration * factor);
          }
          break;
        }
      } else {
        const reducible = cloned.reduce(
          (acc, c) => acc + Math.max(0, c.duration - 0.5),
          0
        );
        if (reducible > 0.002) {
          for (const item of cloned) {
            const avail = Math.max(0, item.duration - 0.5);
            item.duration += diff * (avail / reducible);
          }
        } else if (sum > 0) {
          const factor = audioDuration / sum;
          for (const item of cloned) {
            item.duration = Math.max(0.4, item.duration * factor);
          }
          break;
        }
      }
    }
  }

  let cursor = 0;
  for (let i = 0; i < cloned.length; i++) {
    const isLast = i === cloned.length - 1;
    const dur =
      isLast && lockToAudio && audioDuration > 0
        ? Math.max(0.4, audioDuration - cursor)
        : Math.round(cloned[i].duration * 1000) / 1000;
    cloned[i].duration = dur;
    cloned[i].timelineStart = Math.round(cursor * 1000) / 1000;
    cursor += dur;
    cloned[i].timelineEnd =
      isLast && lockToAudio && audioDuration > 0
        ? audioDuration
        : Math.round(cursor * 1000) / 1000;
  }

  return cloned;
}

function findMatchingInstalled(target: string, installed: InstalledModel[]): string | null {
  const low = target.toLowerCase();
  const hit = installed.find(
    (m) =>
      m.name.toLowerCase() === low ||
      m.name.toLowerCase() === `${low}:latest` ||
      `${m.name.toLowerCase()}:latest` === low
  );
  return hit ? hit.name : null;
}

function pickBestModel(
  installed: InstalledModel[],
  preferredOrder: string[],
  filterFn: (m: InstalledModel) => boolean
): string {
  const pool = installed.filter(filterFn);
  const effectivePool = pool.length > 0 ? pool : installed;
  for (const pref of preferredOrder) {
    const matched = findMatchingInstalled(pref, effectivePool);
    if (matched) return matched;
  }
  return effectivePool[0]?.name ?? "";
}

export function getEffectiveMasterDuration(
  masterAudio: MasterAudioAsset | null,
  audioClips: AudioTimelineClip[],
  timelineClips: TimelineClip[]
): number {
  const masterClips = audioClips.filter((c) => c.track === "master");
  if (masterClips.length > 0) {
    return masterClips.reduce((max, c) => Math.max(max, c.timelineEnd), 0);
  }
  if (audioClips.length === 0 && masterAudio && masterAudio.duration > 0.2) {
    return masterAudio.duration;
  }
  const anyAudioEnd = audioClips.reduce((max, c) => Math.max(max, c.timelineEnd), 0);
  if (anyAudioEnd > 0.2) return anyAudioEnd;
  if (timelineClips.length > 0) return timelineClips[timelineClips.length - 1].timelineEnd;
  return 0;
}

export function getTimelineTotalDuration(
  masterAudio: MasterAudioAsset | null,
  audioClips: AudioTimelineClip[],
  timelineClips: TimelineClip[]
): number {
  const hasMasterClips = audioClips.some((c) => c.track === "master");
  const masterTrackEnd = audioClips
    .filter((c) => c.track === "master")
    .reduce((max, c) => Math.max(max, c.timelineEnd), 0);
  const anyAudioEnd = audioClips.reduce((max, c) => Math.max(max, c.timelineEnd), 0);
  const videoEnd =
    timelineClips.length > 0 ? timelineClips[timelineClips.length - 1].timelineEnd : 0;
  const fallbackMaster =
    !hasMasterClips && audioClips.length === 0 ? (masterAudio?.duration ?? 0) : 0;
  return Math.max(masterTrackEnd, anyAudioEnd, videoEnd, fallbackMaster);
}

function syncClipsWithAudioIfLocked(
  state: Pick<EditorState, "autoSyncAudioLock" | "lockedTracks" | "masterAudio">,
  nextAudioClips: AudioTimelineClip[],
  nextVideoClips: TimelineClip[]
): TimelineClip[] {
  if (!state.autoSyncAudioLock || state.lockedTracks.video || nextVideoClips.length === 0) {
    return nextVideoClips;
  }
  const effDur = getEffectiveMasterDuration(
    state.masterAudio,
    nextAudioClips,
    nextVideoClips
  );
  return effDur > 0.2
    ? recalculateTimeline(nextVideoClips, effDur, true)
    : nextVideoClips;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  envStatus: null,
  checkingEnv: true,
  installingEngines: false,
  setupProgress: null,
  setupError: null,
  setupWizardOpen: false,

  modelManagerOpen: false,
  modelManagerTab: "ollama",
  exportModalOpen: false,
  replaceTargetClipId: null,

  ollamaOnline: false,
  installedModels: [],
  recommendedModels: [],
  aiProvider: initialAiSettings.aiProvider,
  visionProvider: initialAiSettings.visionProvider,
  directorProvider: initialAiSettings.directorProvider,
  openaiBaseUrl: initialAiSettings.openaiBaseUrl,
  openaiApiKey: initialAiSettings.openaiApiKey,
  pexelsApiKey: initialAiSettings.pexelsApiKey,
  unsplashAccessKey: initialAiSettings.unsplashAccessKey,
  visualStylePreset: initialAiSettings.visualStylePreset,
  aiImageGenFallback: initialAiSettings.aiImageGenFallback,
  openaiModels: initialAiSettings.openaiModels,
  openaiVisionModel: initialAiSettings.openaiVisionModel,
  openaiDirectorModel: initialAiSettings.openaiDirectorModel,
  ollamaVisionModel: initialAiSettings.ollamaVisionModel,
  ollamaDirectorModel: initialAiSettings.ollamaDirectorModel,
  isLoadingOpenAiModels: false,
  openaiError: null,
  selectedVisionModel:
    initialAiSettings.visionProvider === "openai"
      ? initialAiSettings.openaiVisionModel
      : initialAiSettings.ollamaVisionModel,
  selectedDirectorModel:
    initialAiSettings.directorProvider === "openai"
      ? initialAiSettings.openaiDirectorModel
      : initialAiSettings.ollamaDirectorModel,
  pullingModels: {},
  modelError: null,

  leftTab: "videos",
  rawVideos: [],
  masterAudio: null,
  bgmLibrary: [],
  defaultBgmCatalog: [],
  isDownloadingDefaultBgm: false,
  defaultBgmProgress: null,
  directorRules:
    "Fokus pada adegan memasak yang menggugah selera, jadikan hasil akhir makanan atau momen paling dramatis sebagai Hook 3 detik pertama, lanjutkan dengan proses persiapan hingga penyajian secara dinamis.",
  suggestedVisualWords: [],
  storylineSummary: "",

  timelineClips: [],
  audioClips: [],
  visualCues: [],
  textClips: [],
  subtitleCues: [],
  subtitleStyle: {
    animMode: "karaoke",
    fontFamily: "Arial",
    fontSize: 12,
    outline: 2,
    yPct: 78,
    bold: true,
    color: "yellow",
    bgStyle: "outline",
  },
  subtitlePresets: loadSavedSubtitlePresets(),
  subtitleModelId: initialAiSettings.subtitleModelId,
  subtitleLanguage: initialAiSettings.subtitleLanguage,
  subtitleDevice: initialAiSettings.subtitleDevice,
  whisperModels: [],
  isGeneratingSubtitles: false,
  isDownloadingWhisperModel: false,
  downloadingWhisperModelId: null,
  subtitleProgress: null,
  sfxPack: [],
  sfxTrackVolume: 0.80,
  sfxTrackMuted: false,
  autoIncludeVisualSfx: true,
  isGeneratingVisualSfx: false,
  visualSfxProgress: null,
  candidateScenes: [],
  historyPast: [],
  historyFuture: [],

  selectedClipId: null,
  selectedClipIds: [],
  selectedAudioClipId: null,
  selectedAudioClipIds: [],
  selectedVisualId: null,
  selectedVisualIds: [],
  selectedTextClipId: null,
  selectedTextClipIds: [],
  selectedSubtitleId: null,
  selectedSubtitleIds: [],
  selectedTransitionClipId: null,
  draggedTransitionId: null,
  selectedRawVideoIds: [],
  lastSelectedRawVideoId: null,
  masterTrackVolume: 1.0,
  masterTrackMuted: false,
  bgmTrackVolume: 0.35,
  bgmTrackMuted: false,

  previewMode: "timeline",
  activeRawPreviewId: null,
  scaleMode: "crop",
  aspectRatio: "9:16",
  exportFps: 60,
  transitionMode: "cut",
  isRemovingSilence: false,
  beatSyncEnabled: true,
  magneticSnapEnabled: true,
  safeZoneMode: "none",
  isPlaying: false,
  currentTime: 0,
  timelineZoom: 1,
  timelineTool: "select",
  autoSyncAudioLock: true,
  lockedTracks: {
    subtitle: false,
    text: false,
    visual: false,
    video: false,
    master: false,
    bgm: false,
    sfx: false,
  },

  cacheSizeBytes: 0,
  downloadCacheSizeBytes: 0,
  processEpoch: 0,
  processStartedAt: null,
  isGeneratingCut: false,
  isRunningFullAutoEdit: false,
  autoCutProgress: null,
  aiSpeedTelemetry: null,
  aiTelemetryHistory: [],
  notifications: [],
  autosaveDraftAvailable: null,

  isExporting: false,
  exportProgress: null,
  lastExportResult: null,
  exportError: null,

  updateModalOpen: false,
  checkingUpdate: false,
  downloadingUpdate: false,
  updateInfo: null,
  updateProgress: null,
  updateError: null,

  setSetupWizardOpen: (open) => set({ setupWizardOpen: open }),
  setDefaultBgmProgress: (evt) => set({ defaultBgmProgress: evt }),
  setUpdateModalOpen: (open) =>
    set({
      updateModalOpen: open,
      updateError: open ? null : get().updateError,
    }),
  setUpdateProgress: (evt) => set({ updateProgress: evt }),
  checkForUpdates: async (silent = false) => {
    if (get().checkingUpdate || get().downloadingUpdate) return;
    set({
      checkingUpdate: true,
      updateError: null,
      updateModalOpen: silent ? get().updateModalOpen : true,
    });
    try {
      const info = await checkAppUpdate();
      set((state) => ({
        checkingUpdate: false,
        updateInfo: info,
        updateError: null,
        updateModalOpen: info.hasUpdate ? true : !silent ? state.updateModalOpen : false,
        notifications: info.hasUpdate
          ? appendNotification(
              state.notifications,
              "info",
              `Pembaruan tersedia: AIShort v${info.latestVersion}. Klik tombol Update untuk memasang.`
            )
          : state.notifications,
      }));
    } catch (err) {
      set({
        checkingUpdate: false,
        updateError: silent ? null : String(err),
      });
    }
  },
  runInstallUpdate: async () => {
    const info = get().updateInfo;
    const useDirectZip = Boolean(info?.canDirectUpdate !== false && info?.portableUrl);
    const targetUrl = useDirectZip ? info?.portableUrl : info?.installerUrl;
    if (!info || !targetUrl) {
      set({
        updateError: "File paket pembaruan belum tersedia di release ini.",
      });
      return;
    }
    if (get().downloadingUpdate) return;
    const targetName = useDirectZip
      ? info.portableName || `AIShort_${info.latestVersion}_Portable.zip`
      : info.installerName || `AIShort_${info.latestVersion}_x64-setup.exe`;
    const targetBytes = useDirectZip
      ? info.portableSizeBytes ?? 0
      : info.installerSizeBytes ?? 0;
    set({
      downloadingUpdate: true,
      updateError: null,
      updateProgress: {
        downloadedBytes: 0,
        totalBytes: targetBytes,
        percent: 2,
        speedMbps: 0,
        status: useDirectZip
          ? "Memulai unduhan update langsung..."
          : "Memulai pengunduhan installer terbaru...",
        done: false,
        error: null,
      },
    });
    try {
      await downloadAndInstallUpdate(targetUrl, targetName);
    } catch (err) {
      set({
        downloadingUpdate: false,
        updateError: String(err),
        updateProgress: null,
      });
    }
  },
  setModelManagerOpen: (open, tab) =>
    set((state) => ({
      modelManagerOpen: open,
      modelManagerTab: tab ?? state.modelManagerTab,
      modelError: null,
    })),
  setModelManagerTab: (tab) => set({ modelManagerTab: tab }),
  setExportModalOpen: (open) => set({ exportModalOpen: open }),
  setReplaceTargetClipId: (clipId) => set({ replaceTargetClipId: clipId }),
  setLeftTab: (tab) => set({ leftTab: tab }),
  setSelectedVisionModel: (model) =>
    set((state) => {
      if (state.visionProvider === "openai") {
        persistAiProviderSettings({
          openaiVisionModel: model,
        });
        return { selectedVisionModel: model, openaiVisionModel: model };
      }
      persistAiProviderSettings({
        ollamaVisionModel: model,
      });
      return { selectedVisionModel: model, ollamaVisionModel: model };
    }),
  setSelectedDirectorModel: (model) =>
    set((state) => {
      if (state.directorProvider === "openai") {
        persistAiProviderSettings({
          openaiDirectorModel: model,
        });
        return { selectedDirectorModel: model, openaiDirectorModel: model };
      }
      persistAiProviderSettings({
        ollamaDirectorModel: model,
      });
      return { selectedDirectorModel: model, ollamaDirectorModel: model };
    }),
  setAiProvider: (provider) => {
    const state = get();
    const savedOllamaVision =
      state.visionProvider === "ollama" ? state.selectedVisionModel : state.ollamaVisionModel;
    const savedOllamaDirector =
      state.directorProvider === "ollama" ? state.selectedDirectorModel : state.ollamaDirectorModel;
    const savedOpenaiVision =
      state.visionProvider === "openai" ? state.selectedVisionModel : state.openaiVisionModel;
    const savedOpenaiDirector =
      state.directorProvider === "openai" ? state.selectedDirectorModel : state.openaiDirectorModel;

    const nextVision = provider === "openai" ? savedOpenaiVision : savedOllamaVision;
    const nextDirector = provider === "openai" ? savedOpenaiDirector : savedOllamaDirector;

    persistAiProviderSettings({
      aiProvider: provider,
      visionProvider: provider,
      directorProvider: provider,
      openaiBaseUrl: state.openaiBaseUrl,
      openaiApiKey: state.openaiApiKey,
      openaiVisionModel: savedOpenaiVision,
      openaiDirectorModel: savedOpenaiDirector,
      ollamaVisionModel: savedOllamaVision,
      ollamaDirectorModel: savedOllamaDirector,
      openaiModels: state.openaiModels,
    });

    set({
      aiProvider: provider,
      visionProvider: provider,
      directorProvider: provider,
      ollamaVisionModel: savedOllamaVision,
      ollamaDirectorModel: savedOllamaDirector,
      openaiVisionModel: savedOpenaiVision,
      openaiDirectorModel: savedOpenaiDirector,
      selectedVisionModel: nextVision,
      selectedDirectorModel: nextDirector,
      openaiError: null,
    });

    if (provider === "openai" && state.openaiModels.length === 0) {
      void get().fetchOpenAiModels(true);
    }
  },
  setVisionProvider: (provider) => {
    const state = get();
    if (state.visionProvider === provider) return;
    const savedOllamaVision =
      state.visionProvider === "ollama" ? state.selectedVisionModel : state.ollamaVisionModel;
    const savedOpenaiVision =
      state.visionProvider === "openai" ? state.selectedVisionModel : state.openaiVisionModel;
    const fallbackOpenaiVision =
      savedOpenaiVision || pickBestOpenAiModels(state.openaiModels).vision;
    const fallbackOllamaVision =
      savedOllamaVision ||
      state.installedModels.find((m) => m.isVision)?.name ||
      state.installedModels[0]?.name ||
      "";
    const nextVision = provider === "openai" ? fallbackOpenaiVision : fallbackOllamaVision;
    const nextAiProvider: AiProviderMode =
      provider === "openai" || state.directorProvider === "openai" ? "openai" : "ollama";

    persistAiProviderSettings({
      aiProvider: nextAiProvider,
      visionProvider: provider,
      directorProvider: state.directorProvider,
      ollamaVisionModel: fallbackOllamaVision,
      openaiVisionModel: fallbackOpenaiVision,
    });

    set({
      aiProvider: nextAiProvider,
      visionProvider: provider,
      ollamaVisionModel: fallbackOllamaVision,
      openaiVisionModel: fallbackOpenaiVision,
      selectedVisionModel: nextVision,
      openaiError: null,
    });

    if (provider === "openai" && state.openaiModels.length === 0) {
      void get().fetchOpenAiModels(true);
    }
  },
  setDirectorProvider: (provider) => {
    const state = get();
    if (state.directorProvider === provider) return;
    const savedOllamaDirector =
      state.directorProvider === "ollama" ? state.selectedDirectorModel : state.ollamaDirectorModel;
    const savedOpenaiDirector =
      state.directorProvider === "openai" ? state.selectedDirectorModel : state.openaiDirectorModel;
    const fallbackOpenaiDirector =
      savedOpenaiDirector || pickBestOpenAiModels(state.openaiModels).director;
    const fallbackOllamaDirector =
      savedOllamaDirector ||
      state.installedModels.find((m) => m.isDirector)?.name ||
      state.installedModels[0]?.name ||
      "";
    const nextDirector = provider === "openai" ? fallbackOpenaiDirector : fallbackOllamaDirector;
    const nextAiProvider: AiProviderMode =
      state.visionProvider === "openai" || provider === "openai" ? "openai" : "ollama";

    persistAiProviderSettings({
      aiProvider: nextAiProvider,
      visionProvider: state.visionProvider,
      directorProvider: provider,
      ollamaDirectorModel: fallbackOllamaDirector,
      openaiDirectorModel: fallbackOpenaiDirector,
    });

    set({
      aiProvider: nextAiProvider,
      directorProvider: provider,
      ollamaDirectorModel: fallbackOllamaDirector,
      openaiDirectorModel: fallbackOpenaiDirector,
      selectedDirectorModel: nextDirector,
      openaiError: null,
    });

    if (provider === "openai" && state.openaiModels.length === 0) {
      void get().fetchOpenAiModels(true);
    }
  },
  setOpenaiBaseUrl: (url) =>
    set((state) => {
      persistAiProviderSettings({
        aiProvider: state.aiProvider,
        openaiBaseUrl: url,
        openaiApiKey: state.openaiApiKey,
        openaiVisionModel: state.openaiVisionModel,
        openaiDirectorModel: state.openaiDirectorModel,
        openaiModels: state.openaiModels,
      });
      return { openaiBaseUrl: url, openaiError: null };
    }),
  setOpenaiApiKey: (key) =>
    set((state) => {
      persistAiProviderSettings({
        aiProvider: state.aiProvider,
        openaiBaseUrl: state.openaiBaseUrl,
        openaiApiKey: key,
        openaiVisionModel: state.openaiVisionModel,
        openaiDirectorModel: state.openaiDirectorModel,
        openaiModels: state.openaiModels,
      });
      return { openaiApiKey: key, openaiError: null };
    }),
  setPexelsApiKey: (key) =>
    set(() => {
      persistAiProviderSettings({ pexelsApiKey: key });
      return { pexelsApiKey: key };
    }),
  setUnsplashAccessKey: (key) =>
    set(() => {
      persistAiProviderSettings({ unsplashAccessKey: key });
      return { unsplashAccessKey: key };
    }),
  setVisualStylePreset: (preset) =>
    set(() => {
      persistAiProviderSettings({ visualStylePreset: preset });
      return { visualStylePreset: preset };
    }),
  setAiImageGenFallback: (enabled) =>
    set(() => {
      persistAiProviderSettings({ aiImageGenFallback: enabled });
      return { aiImageGenFallback: enabled };
    }),
  fetchOpenAiModels: async (silent = false) => {
    const baseUrl = get().openaiBaseUrl.trim();
    if (!baseUrl) {
      if (!silent) {
        set({ openaiError: "Base URL tidak boleh kosong." });
      }
      return;
    }
    set({ isLoadingOpenAiModels: true, openaiError: null });
    try {
      const models = await listOpenAiModels(baseUrl, get().openaiApiKey);
      const state = get();
      const autoPicked = pickBestOpenAiModels(models);
      const hasCurrentVision = models.some((m) => m.id === state.openaiVisionModel);
      const hasCurrentDirector = models.some((m) => m.id === state.openaiDirectorModel);
      const nextVision = hasCurrentVision
        ? state.openaiVisionModel
        : state.openaiVisionModel || autoPicked.vision;
      const nextDirector = hasCurrentDirector
        ? state.openaiDirectorModel
        : state.openaiDirectorModel || autoPicked.director;

      persistAiProviderSettings({
        aiProvider: state.aiProvider,
        openaiBaseUrl: state.openaiBaseUrl,
        openaiApiKey: state.openaiApiKey,
        openaiVisionModel: nextVision,
        openaiDirectorModel: nextDirector,
        openaiModels: models,
      });

      set((curr) => ({
        isLoadingOpenAiModels: false,
        openaiError: models.length === 0 ? "Endpoint berhasil diakses tetapi daftar model kosong." : null,
        openaiModels: models,
        openaiVisionModel: nextVision,
        openaiDirectorModel: nextDirector,
        selectedVisionModel: curr.visionProvider === "openai" ? nextVision : curr.selectedVisionModel,
        selectedDirectorModel: curr.directorProvider === "openai" ? nextDirector : curr.selectedDirectorModel,
      }));
    } catch (err) {
      set({
        isLoadingOpenAiModels: false,
        openaiError: silent ? null : String(err),
      });
    }
  },
  setDirectorRules: (rules) => set({ directorRules: rules }),
  addSuggestedVisualWords: (rawInput) =>
    set((state) => {
      const parts = rawInput
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (parts.length === 0) return state;
      const existingLower = new Set(
        state.suggestedVisualWords.map((w) => w.toLowerCase())
      );
      const merged = [...state.suggestedVisualWords];
      for (const p of parts) {
        const key = p.toLowerCase();
        if (!existingLower.has(key)) {
          existingLower.add(key);
          merged.push(p);
        }
      }
      return { suggestedVisualWords: merged };
    }),
  removeSuggestedVisualWord: (word) =>
    set((state) => ({
      suggestedVisualWords: state.suggestedVisualWords.filter(
        (w) => w.toLowerCase() !== word.toLowerCase()
      ),
    })),
  clearSuggestedVisualWords: () => set({ suggestedVisualWords: [] }),
  setScaleMode: (mode) => set({ scaleMode: mode }),
  setAspectRatio: (ratio) => set({ aspectRatio: ratio }),
  setExportFps: (fps) => set({ exportFps: fps }),
  setTransitionMode: (mode) => set({ transitionMode: mode }),
  setBeatSyncEnabled: (enabled) => set({ beatSyncEnabled: enabled }),
  setMagneticSnapEnabled: (enabled) => set({ magneticSnapEnabled: enabled }),
  setSafeZoneMode: (mode) => set({ safeZoneMode: mode }),
  setIsPlaying: (playing) => set({ isPlaying: playing }),
  togglePlayback: () => {
    const state = get();
    if (state.isPlaying) {
      set({ isPlaying: false });
      return;
    }
    const activeRaw =
      state.previewMode === "raw"
        ? state.rawVideos.find((v) => v.id === state.activeRawPreviewId) ?? null
        : null;
    const totalDur =
      state.previewMode === "raw" && activeRaw
        ? activeRaw.duration
        : getTimelineTotalDuration(state.masterAudio, state.audioClips, state.timelineClips);
    if (totalDur <= 0) {
      return;
    }
    if (state.currentTime >= Math.max(0, totalDur - 0.08)) {
      set({ currentTime: 0, isPlaying: true });
    } else {
      set({ isPlaying: true });
    }
  },
  setCurrentTime: (time) => set({ currentTime: Math.max(0, time) }),
  setTimelineZoom: (zoom) => set({ timelineZoom: Math.max(0.5, Math.min(4, zoom)) }),
  setTimelineTool: (tool) => set({ timelineTool: tool }),
  setAutoSyncAudioLock: (lock) => {
    get().pushUndoSnapshot();
    const audioDur = getEffectiveMasterDuration(
      get().masterAudio,
      get().audioClips,
      get().timelineClips
    );
    const nextClips = recalculateTimeline(get().timelineClips, audioDur, lock);
    set({ autoSyncAudioLock: lock, timelineClips: nextClips });
  },
  toggleTrackLock: (track) =>
    set((state) => ({
      lockedTracks: {
        ...state.lockedTracks,
        [track]: !state.lockedTracks[track],
      },
    })),
  setSelectedClipId: (id) =>
    set({
      selectedClipId: id,
      selectedClipIds: id ? [id] : [],
      selectedAudioClipId: id ? null : get().selectedAudioClipId,
      selectedAudioClipIds: id ? [] : get().selectedAudioClipIds,
      selectedVisualId: id ? null : get().selectedVisualId,
      selectedVisualIds: id ? [] : get().selectedVisualIds,
      selectedTextClipId: id ? null : get().selectedTextClipId,
      selectedTextClipIds: id ? [] : get().selectedTextClipIds,
      selectedSubtitleId: id ? null : get().selectedSubtitleId,
      selectedSubtitleIds: id ? [] : get().selectedSubtitleIds,
      selectedTransitionClipId: id ? null : get().selectedTransitionClipId,
      previewMode: "timeline",
    }),
  setSelectedAudioClipId: (id) =>
    set({
      selectedAudioClipId: id,
      selectedAudioClipIds: id ? [id] : [],
      selectedClipId: id ? null : get().selectedClipId,
      selectedClipIds: id ? [] : get().selectedClipIds,
      selectedVisualId: id ? null : get().selectedVisualId,
      selectedVisualIds: id ? [] : get().selectedVisualIds,
      selectedTextClipId: id ? null : get().selectedTextClipId,
      selectedTextClipIds: id ? [] : get().selectedTextClipIds,
      selectedSubtitleId: id ? null : get().selectedSubtitleId,
      selectedSubtitleIds: id ? [] : get().selectedSubtitleIds,
      selectedTransitionClipId: id ? null : get().selectedTransitionClipId,
      previewMode: "timeline",
    }),
  setSelectedVisualId: (id) =>
    set({
      selectedVisualId: id,
      selectedVisualIds: id ? [id] : [],
      selectedClipId: id ? null : get().selectedClipId,
      selectedClipIds: id ? [] : get().selectedClipIds,
      selectedAudioClipId: id ? null : get().selectedAudioClipId,
      selectedAudioClipIds: id ? [] : get().selectedAudioClipIds,
      selectedTextClipId: id ? null : get().selectedTextClipId,
      selectedTextClipIds: id ? [] : get().selectedTextClipIds,
      selectedSubtitleId: id ? null : get().selectedSubtitleId,
      selectedSubtitleIds: id ? [] : get().selectedSubtitleIds,
      selectedTransitionClipId: id ? null : get().selectedTransitionClipId,
      previewMode: "timeline",
    }),
  setSelectedTextClipId: (id) =>
    set({
      selectedTextClipId: id,
      selectedTextClipIds: id ? [id] : [],
      selectedClipId: id ? null : get().selectedClipId,
      selectedClipIds: id ? [] : get().selectedClipIds,
      selectedAudioClipId: id ? null : get().selectedAudioClipId,
      selectedAudioClipIds: id ? [] : get().selectedAudioClipIds,
      selectedVisualId: id ? null : get().selectedVisualId,
      selectedVisualIds: id ? [] : get().selectedVisualIds,
      selectedSubtitleId: id ? null : get().selectedSubtitleId,
      selectedSubtitleIds: id ? [] : get().selectedSubtitleIds,
      selectedTransitionClipId: id ? null : get().selectedTransitionClipId,
      previewMode: "timeline",
    }),
  setSelectedSubtitleId: (id) =>
    set({
      selectedSubtitleId: id,
      selectedSubtitleIds: id ? [id] : [],
      selectedClipId: id ? null : get().selectedClipId,
      selectedClipIds: id ? [] : get().selectedClipIds,
      selectedAudioClipId: id ? null : get().selectedAudioClipId,
      selectedAudioClipIds: id ? [] : get().selectedAudioClipIds,
      selectedVisualId: id ? null : get().selectedVisualId,
      selectedVisualIds: id ? [] : get().selectedVisualIds,
      selectedTextClipId: id ? null : get().selectedTextClipId,
      selectedTextClipIds: id ? [] : get().selectedTextClipIds,
      selectedTransitionClipId: id ? null : get().selectedTransitionClipId,
      previewMode: "timeline",
    }),
  selectTransitionBoundary: (clipId) =>
    set({
      selectedTransitionClipId: clipId,
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioClipId: null,
      selectedAudioClipIds: [],
      selectedVisualId: null,
      selectedVisualIds: [],
      selectedTextClipId: null,
      selectedTextClipIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      previewMode: "timeline",
    }),
  setDraggedTransitionId: (id) => set({ draggedTransitionId: id }),
  setClipTransition: (clipId, transitionIn, duration, recordHistory = true) => {
    const state = get();
    if (state.lockedTracks.video) return;
    if (recordHistory) get().pushUndoSnapshot();
    const cleanType = transitionIn.trim() || "cut";
    set((curr) => ({
      timelineClips: curr.timelineClips.map((c) => {
        if (c.id !== clipId) return c;
        const nextDur =
          duration !== undefined
            ? Math.max(0.15, Math.min(1.5, duration))
            : c.transitionDuration ?? 0.35;
        return {
          ...c,
          transitionIn: cleanType,
          transitionDuration: cleanType === "cut" ? 0 : nextDur,
        };
      }),
    }));
  },
  applyTransitionToAllClips: (transitionIn, duration) => {
    const state = get();
    if (state.lockedTracks.video) return;
    get().pushUndoSnapshot();
    const cleanType = transitionIn.trim() || "cut";
    const nextDur =
      duration !== undefined ? Math.max(0.15, Math.min(1.5, duration)) : 0.35;
    set((curr) => ({
      transitionMode: cleanType,
      timelineClips: curr.timelineClips.map((c, idx) =>
        idx === 0
          ? c
          : {
              ...c,
              transitionIn: cleanType,
              transitionDuration: cleanType === "cut" ? 0 : nextDur,
            }
      ),
    }));
  },
  previewTransitionBoundary: (clipId) => {
    const state = get();
    const idx = state.timelineClips.findIndex((c) => c.id === clipId);
    if (idx <= 0) return;
    const clip = state.timelineClips[idx];
    const dur = Math.max(0.25, clip.transitionDuration ?? 0.35);
    const seekTime = Math.max(0, clip.timelineStart - Math.min(0.65, dur + 0.3));
    set({
      previewMode: "timeline",
      currentTime: seekTime,
      isPlaying: true,
    });
  },
  selectTimelineItem: (kind, id, opts) => {
    const state = get();
    const isShift = Boolean(opts?.shiftKey);
    const isCtrl = Boolean(opts?.ctrlKey);

    if (!isShift && !isCtrl) {
      if (kind === "video") state.setSelectedClipId(id);
      else if (kind === "audio") state.setSelectedAudioClipId(id);
      else if (kind === "visual") state.setSelectedVisualId(id);
      else if (kind === "text") state.setSelectedTextClipId(id);
      else state.setSelectedSubtitleId(id);
      return;
    }

    const computeNextIds = (
      currentIds: string[],
      anchorId: string | null,
      orderedIds: string[]
    ): string[] => {
      if (isShift && anchorId && orderedIds.includes(anchorId) && orderedIds.includes(id)) {
        const a = orderedIds.indexOf(anchorId);
        const b = orderedIds.indexOf(id);
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const merged = new Set(currentIds);
        for (let i = lo; i <= hi; i++) {
          merged.add(orderedIds[i]);
        }
        return Array.from(merged);
      }
      if (isCtrl) {
        if (currentIds.includes(id)) {
          return currentIds.filter((x) => x !== id);
        }
        return [...currentIds, id];
      }
      return currentIds.includes(id) ? currentIds : [...currentIds, id];
    };

    if (kind === "video") {
      const ordered = state.timelineClips.map((c) => c.id);
      const nextIds = computeNextIds(state.selectedClipIds, state.selectedClipId, ordered);
      set({
        selectedClipIds: nextIds,
        selectedClipId: nextIds.includes(id) ? id : nextIds[nextIds.length - 1] ?? null,
        previewMode: "timeline",
      });
    } else if (kind === "audio") {
      const targetClip = state.audioClips.find((a) => a.id === id);
      const ordered = state.audioClips
        .filter((a) => !targetClip || a.track === targetClip.track)
        .sort((a, b) => a.timelineStart - b.timelineStart)
        .map((a) => a.id);
      const nextIds = computeNextIds(state.selectedAudioClipIds, state.selectedAudioClipId, ordered);
      set({
        selectedAudioClipIds: nextIds,
        selectedAudioClipId: nextIds.includes(id) ? id : nextIds[nextIds.length - 1] ?? null,
        previewMode: "timeline",
      });
    } else if (kind === "visual") {
      const ordered = [...state.visualCues]
        .sort((a, b) => a.timelineStart - b.timelineStart)
        .map((v) => v.id);
      const nextIds = computeNextIds(state.selectedVisualIds, state.selectedVisualId, ordered);
      set({
        selectedVisualIds: nextIds,
        selectedVisualId: nextIds.includes(id) ? id : nextIds[nextIds.length - 1] ?? null,
        previewMode: "timeline",
      });
    } else if (kind === "text") {
      const ordered = [...state.textClips]
        .sort((a, b) => a.timelineStart - b.timelineStart)
        .map((t) => t.id);
      const nextIds = computeNextIds(state.selectedTextClipIds, state.selectedTextClipId, ordered);
      set({
        selectedTextClipIds: nextIds,
        selectedTextClipId: nextIds.includes(id) ? id : nextIds[nextIds.length - 1] ?? null,
        previewMode: "timeline",
      });
    } else {
      const ordered = [...state.subtitleCues]
        .sort((a, b) => a.timelineStart - b.timelineStart)
        .map((s) => s.id);
      const nextIds = computeNextIds(state.selectedSubtitleIds, state.selectedSubtitleId, ordered);
      set({
        selectedSubtitleIds: nextIds,
        selectedSubtitleId: nextIds.includes(id) ? id : nextIds[nextIds.length - 1] ?? null,
        previewMode: "timeline",
      });
    }
  },
  clearTimelineSelection: () =>
    set({
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioClipId: null,
      selectedAudioClipIds: [],
      selectedVisualId: null,
      selectedVisualIds: [],
      selectedTextClipId: null,
      selectedTextClipIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTransitionClipId: null,
    }),
  setSfxTrackVolume: (vol) =>
    set({ sfxTrackVolume: Math.max(0, Math.min(2, vol)) }),
  setSfxTrackMuted: (muted) => set({ sfxTrackMuted: muted }),
  setAutoIncludeVisualSfx: (enabled) => set({ autoIncludeVisualSfx: enabled }),
  setVisualSfxProgress: (evt) =>
    set((state) => {
      if (evt !== null && !state.isGeneratingVisualSfx) {
        return {};
      }
      return { visualSfxProgress: evt };
    }),
  setSubtitleModelId: (modelId) =>
    set(() => {
      persistAiProviderSettings({ subtitleModelId: modelId });
      return { subtitleModelId: modelId };
    }),
  setSubtitleLanguage: (lang) =>
    set(() => {
      persistAiProviderSettings({ subtitleLanguage: lang });
      return { subtitleLanguage: lang };
    }),
  setSubtitleDevice: (device) =>
    set(() => {
      persistAiProviderSettings({ subtitleDevice: device });
      return { subtitleDevice: device };
    }),
  setSubtitleProgress: (evt) =>
    set((state) => {
      if (evt !== null && !state.isGeneratingSubtitles && !state.isDownloadingWhisperModel) {
        return {};
      }
      return { subtitleProgress: evt };
    }),
  setMasterTrackVolume: (vol) =>
    set({ masterTrackVolume: Math.max(0, Math.min(2, vol)) }),
  setMasterTrackMuted: (muted) => set({ masterTrackMuted: muted }),
  setBgmTrackVolume: (vol) =>
    set({ bgmTrackVolume: Math.max(0, Math.min(2, vol)) }),
  setBgmTrackMuted: (muted) => set({ bgmTrackMuted: muted }),
  setPreviewRawVideo: (videoId) =>
    set({ activeRawPreviewId: videoId, previewMode: "raw", isPlaying: false }),
  setPreviewTimeline: () => set({ previewMode: "timeline", isPlaying: false }),
  pushNotification: (type, text) =>
    set((state) => ({
      notifications: appendNotification(state.notifications, type, text),
    })),
  markNotificationsRead: () =>
    set((state) => ({
      notifications: state.notifications.map((n) => (n.read ? n : { ...n, read: true })),
    })),
  clearNotifications: () => set({ notifications: [] }),

  setSetupProgress: (evt) => set({ setupProgress: evt }),
  setPullProgress: (evt) =>
    set((state) => {
      const next = { ...state.pullingModels };
      if (evt.done) {
        delete next[evt.modelName];
      } else {
        next[evt.modelName] = evt;
      }
      return {
        pullingModels: next,
        modelError: evt.error ? `Gagal mengunduh ${evt.modelName}: ${evt.error}` : state.modelError,
      };
    }),
  setAutoCutProgress: (evt) =>
    set((state) => {
      if (!state.isGeneratingCut || evt.stage === "cancelled") {
        return {};
      }
      return {
        autoCutProgress: evt,
        rawVideos: evt.videoId
          ? state.rawVideos.map((v) =>
              v.id === evt.videoId ? { ...v, aiStatus: "analyzing" } : v
            )
          : state.rawVideos,
      };
    }),
  setExportProgress: (evt) => set({ exportProgress: evt }),
  pushAiSpeedTelemetry: (evt) =>
    set((state) => {
      const isTransientWait =
        evt.tokensPerSec == null &&
        evt.realtimeFactor == null &&
        (evt.evalTokens ?? 0) === 0;
      if (isTransientWait) {
        return { aiSpeedTelemetry: evt };
      }
      const filtered = state.aiTelemetryHistory.filter(
        (h) => !(h.task === evt.task && h.stage === evt.stage && h.model === evt.model)
      );
      return {
        aiSpeedTelemetry: evt,
        aiTelemetryHistory: [evt, ...filtered].slice(0, 6),
      };
    }),
  setVideoProxyPath: (videoId, proxyPath) =>
    set((state) => ({
      rawVideos: state.rawVideos.map((v) =>
        v.id === videoId ? { ...v, proxyPath } : v
      ),
    })),

  refreshEnvironment: async () => {
    set({ checkingEnv: true, setupError: null });
    try {
      const status = await checkEnvironment();
      set({
        envStatus: status,
        checkingEnv: false,
        setupWizardOpen: !status.ready,
        ollamaOnline: status.ollamaRunning,
      });
      await get().refreshCacheSize();
      await get().refreshDownloadCacheSize();
      await get().refreshWhisperModels();
      await get().loadDefaultBgmLibrary();
      if (status.ollamaRunning) {
        await get().refreshModels();
      }
    } catch (err) {
      set({
        checkingEnv: false,
        setupWizardOpen: true,
        setupError: String(err),
      });
    }
  },

  changeStorageDirectory: async (path) => {
    set({ checkingEnv: true, setupError: null });
    try {
      const status = await setStorageDirectory(path);
      set((state) => ({
        envStatus: status,
        checkingEnv: false,
        ollamaOnline: status.ollamaRunning,
        notifications: appendNotification(
          state.notifications,
          "success",
          `Lokasi download & model diatur ke: ${status.storageDir}`
        ),
      }));
      await get().refreshCacheSize();
      await get().refreshDownloadCacheSize();
      await get().refreshWhisperModels();
      await get().loadDefaultBgmLibrary();
      if (status.ollamaRunning) {
        await get().refreshModels();
      } else {
        set({ installedModels: [] });
      }
    } catch (err) {
      set({
        checkingEnv: false,
        setupError: String(err),
      });
    }
  },

  runAutoInstallEngines: async () => {
    set({
      installingEngines: true,
      setupError: null,
      setupProgress: {
        stage: "init",
        message: "Memeriksa & menyiapkan engine...",
        percent: 2,
        downloadedBytes: 0,
        totalBytes: null,
        speedMbps: 0,
        done: false,
        error: null,
      },
    });
    try {
      const status = await installMissingEngines();
      set({
        envStatus: status,
        ollamaOnline: status.ollamaRunning,
      });
      if (status.ollamaRunning) {
        await get().refreshModels();
      }
      if (status.ready) {
        await get().loadDefaultBgmLibrary();
        set({
          installingEngines: false,
          setupProgress: {
            stage: "complete",
            message: "Semua engine siap digunakan!",
            percent: 100,
            downloadedBytes: 0,
            totalBytes: null,
            speedMbps: 0,
            done: true,
            error: null,
          },
        });
        await new Promise((resolve) => setTimeout(resolve, 450));
        set((state) => ({
          setupWizardOpen: false,
          setupProgress: null,
          notifications: appendNotification(
            state.notifications,
            "success",
            `Engine siap! Akselerasi: ${status.hardware.encoderBadge}`
          ),
        }));
      } else {
        set({ installingEngines: false });
      }
    } catch (err) {
      const isCancelled = String(err).toLowerCase().includes("dibatal");
      set({
        installingEngines: false,
        setupProgress: null,
        setupError: isCancelled ? null : String(err),
      });
    }
  },

  cancelAutoInstallEngines: async () => {
    set((state) => ({
      installingEngines: false,
      setupProgress: null,
      setupError: null,
      notifications: appendNotification(state.notifications, "info", "Unduhan engine dibatalkan."),
    }));
    try {
      await cancelSetupInstall();
    } catch {
    }
  },

  refreshModels: async () => {
    try {
      const inv = await listInstalledModels();
      const state = get();
      const hw = state.envStatus?.hardware;

      const vram = hw?.gpuVramGb ?? 0;
      const visionOrder =
        !hw?.isGpuAccelerated || vram <= 4.2
          ? [hw?.recommendedVisionModel ?? "moondream", "moondream", "qwen2.5vl:3b", "llava:7b"]
          : [hw?.recommendedVisionModel ?? "qwen2.5vl:3b", "qwen2.5vl:7b", "qwen2.5vl:3b", "llava:7b", "moondream"];

      const directorOrder =
        !hw?.isGpuAccelerated || vram <= 4.2
          ? [hw?.recommendedDirectorModel ?? "llama3.2:3b", "llama3.2:3b", "llama3.2:1b", "qwen2.5:7b", "qwen2.5vl:3b"]
          : [hw?.recommendedDirectorModel ?? "qwen2.5:7b", "qwen2.5:7b", "gemma2:9b", "llama3.2:3b", "qwen2.5vl:3b"];

      let nextOllamaVision =
        (state.visionProvider === "ollama" ? state.selectedVisionModel : state.ollamaVisionModel) ||
        initialAiSettings.ollamaVisionModel;
      if (inv.installed.length > 0) {
        const matchedV = nextOllamaVision
          ? findMatchingInstalled(nextOllamaVision, inv.installed)
          : null;
        if (matchedV) {
          nextOllamaVision = matchedV;
        } else {
          nextOllamaVision = pickBestModel(inv.installed, visionOrder, (m) => m.isVision);
        }
      }

      let nextOllamaDirector =
        (state.directorProvider === "ollama" ? state.selectedDirectorModel : state.ollamaDirectorModel) ||
        initialAiSettings.ollamaDirectorModel;
      if (inv.installed.length > 0) {
        const matchedD = nextOllamaDirector
          ? findMatchingInstalled(nextOllamaDirector, inv.installed)
          : null;
        if (matchedD) {
          nextOllamaDirector = matchedD;
        } else {
          nextOllamaDirector = pickBestModel(inv.installed, directorOrder, (m) => m.isDirector);
        }
      }

      if (
        inv.installed.length > 0 &&
        ((nextOllamaVision && nextOllamaVision !== state.ollamaVisionModel) ||
          (nextOllamaDirector && nextOllamaDirector !== state.ollamaDirectorModel))
      ) {
        persistAiProviderSettings({
          ollamaVisionModel: nextOllamaVision,
          ollamaDirectorModel: nextOllamaDirector,
        });
      }

      set((curr) => ({
        ollamaOnline: inv.ollamaOnline,
        installedModels: inv.installed,
        recommendedModels: inv.recommended,
        ollamaVisionModel: nextOllamaVision,
        ollamaDirectorModel: nextOllamaDirector,
        selectedVisionModel:
          curr.visionProvider === "ollama" ? nextOllamaVision : curr.selectedVisionModel,
        selectedDirectorModel:
          curr.directorProvider === "ollama" ? nextOllamaDirector : curr.selectedDirectorModel,
      }));
    } catch {
      set({ ollamaOnline: false });
    }
  },

  autoSelectBestModels: () => {
    const state = get();
    const hw = state.envStatus?.hardware;
    const vram = hw?.gpuVramGb ?? 0;
    const visionOrder =
      !hw?.isGpuAccelerated || vram <= 4.2
        ? [hw?.recommendedVisionModel ?? "moondream", "moondream", "qwen2.5vl:3b", "llava:7b"]
        : [hw?.recommendedVisionModel ?? "qwen2.5vl:3b", "qwen2.5vl:7b", "qwen2.5vl:3b", "llava:7b", "moondream"];
    const directorOrder =
      !hw?.isGpuAccelerated || vram <= 4.2
        ? [hw?.recommendedDirectorModel ?? "llama3.2:3b", "llama3.2:3b", "llama3.2:1b", "qwen2.5:7b", "qwen2.5vl:3b"]
        : [hw?.recommendedDirectorModel ?? "qwen2.5:7b", "qwen2.5:7b", "gemma2:9b", "llama3.2:3b", "qwen2.5vl:3b"];

    const pickedOpenAi = pickBestOpenAiModels(state.openaiModels);
    const bestOllamaVision = pickBestModel(state.installedModels, visionOrder, (m) => m.isVision);
    const bestOllamaDirector = pickBestModel(state.installedModels, directorOrder, (m) => m.isDirector);

    const nextOpenaiVision = pickedOpenAi.vision || state.openaiVisionModel;
    const nextOpenaiDirector = pickedOpenAi.director || state.openaiDirectorModel;
    const nextOllamaVision = bestOllamaVision || state.ollamaVisionModel;
    const nextOllamaDirector = bestOllamaDirector || state.ollamaDirectorModel;

    const nextVision =
      state.visionProvider === "openai"
        ? nextOpenaiVision || state.selectedVisionModel
        : nextOllamaVision || state.selectedVisionModel;
    const nextDirector =
      state.directorProvider === "openai"
        ? nextOpenaiDirector || state.selectedDirectorModel
        : nextOllamaDirector || state.selectedDirectorModel;

    persistAiProviderSettings({
      aiProvider: state.aiProvider,
      visionProvider: state.visionProvider,
      directorProvider: state.directorProvider,
      openaiVisionModel: nextOpenaiVision,
      openaiDirectorModel: nextOpenaiDirector,
      ollamaVisionModel: nextOllamaVision,
      ollamaDirectorModel: nextOllamaDirector,
    });
    set({
      openaiVisionModel: nextOpenaiVision,
      openaiDirectorModel: nextOpenaiDirector,
      ollamaVisionModel: nextOllamaVision,
      ollamaDirectorModel: nextOllamaDirector,
      selectedVisionModel: nextVision,
      selectedDirectorModel: nextDirector,
    });
  },

  downloadModel: async (modelName) => {
    const clean = modelName.trim();
    if (!clean) return;
    set((state) => ({
      modelError: null,
      pullingModels: {
        ...state.pullingModels,
        [clean]: {
          modelName: clean,
          status: "Memulai unduhan...",
          percent: 0,
          completed: 0,
          total: 0,
          speedMbps: 0,
          done: false,
          error: null,
        },
      },
    }));
    try {
      await pullModel(clean);
      await get().refreshModels();
      set((state) => ({
        modelError: null,
        notifications: appendNotification(
          state.notifications,
          "success",
          `Model ${clean} berhasil diunduh dan siap dipakai.`
        ),
      }));
    } catch (err) {
      const errText = String(err);
      const isCancelled = errText.toLowerCase().includes("dibatal");
      set((state) => {
        const next = { ...state.pullingModels };
        delete next[clean];
        return {
          pullingModels: next,
          modelError: isCancelled ? null : `Gagal mengunduh model ${clean}: ${errText}`,
          notifications: isCancelled
            ? state.notifications
            : appendNotification(
                state.notifications,
                "error",
                `Gagal mengunduh model ${clean}: ${errText}`
              ),
        };
      });
    } finally {
      void get().refreshDownloadCacheSize();
    }
  },

  cancelDownloadModel: async (modelName) => {
    const clean = modelName.trim();
    if (!clean) return;
    set((state) => {
      const next = { ...state.pullingModels };
      delete next[clean];
      return {
        pullingModels: next,
        modelError: null,
        notifications: appendNotification(state.notifications, "info", `Unduhan model ${clean} dibatalkan.`),
      };
    });
    try {
      await cancelModelPull(clean);
      setTimeout(() => {
        void get().refreshDownloadCacheSize();
      }, 450);
    } catch {
    }
  },

  removeModel: async (modelName) => {
    try {
      await deleteModel(modelName);
      await get().refreshModels();
      set({
        modelError: null,
      });
    } catch (err) {
      const msg = `Gagal menghapus model ${modelName}: ${String(err)}`;
      set((state) => ({
        modelError: msg,
        notifications: appendNotification(state.notifications, "error", msg),
      }));
    }
  },

  refreshCacheSize: async () => {
    try {
      const size = await getCacheSize();
      set({ cacheSizeBytes: size });
    } catch {
    }
  },

  clearAppCache: async () => {
    const { rawVideos, timelineClips, candidateScenes, visualCues } = get();
    const keep: string[] = [];
    for (const v of rawVideos) {
      if (v.thumbnailPath) keep.push(v.thumbnailPath);
    }
    for (const c of timelineClips) {
      if (c.thumbnailPath) keep.push(c.thumbnailPath);
    }
    for (const s of candidateScenes) {
      if (s.thumbnailPath) keep.push(s.thumbnailPath);
    }
    for (const vc of visualCues) {
      if (vc.activePath) keep.push(vc.activePath);
      for (const cand of vc.candidates) {
        if (cand.localPath) keep.push(cand.localPath);
      }
    }
    try {
      const remaining = await clearCache(keep);
      set({
        cacheSizeBytes: remaining,
      });
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal membersihkan cache: ${String(err)}`
        ),
      }));
    }
  },

  refreshDownloadCacheSize: async () => {
    try {
      const size = await getDownloadCacheSize();
      set({ downloadCacheSizeBytes: size });
    } catch {
    }
  },

  clearAppDownloadCache: async () => {
    try {
      const prevSize = get().downloadCacheSizeBytes;
      const remaining = await clearDownloadCache();
      const freed = Math.max(0, prevSize - remaining);
      set((state) => ({
        downloadCacheSizeBytes: remaining,
        notifications: appendNotification(
          state.notifications,
          "success",
          freed > 0
            ? `Cache unduhan dibersihkan (${formatBytes(freed)} dibebaskan).`
            : "Cache unduhan bersih."
        ),
      }));
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal menghapus cache unduhan: ${String(err)}`
        ),
      }));
    }
  },

  addRawVideos: async (paths) => {
    const existing = new Set(get().rawVideos.map((v) => v.path));
    const uniquePaths = paths.filter((p) => p && !existing.has(p));
    if (uniquePaths.length === 0) return;

    try {
      const imported = await importRawVideos(uniquePaths);
      set((state) => ({
        rawVideos: [...state.rawVideos, ...imported],
      }));
      void get().refreshCacheSize();
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal mengimpor video: ${String(err)}`
        ),
      }));
    }
  },

  addRawVideosToTimeline: (videoIds) => {
    const state = get();
    if (state.lockedTracks.video) {
      set((s) => ({
        notifications: appendNotification(s.notifications, "error", "Track Video sedang dikunci."),
      }));
      return;
    }
    const targets = state.rawVideos.filter((v) => videoIds.includes(v.id));
    if (targets.length === 0) return;

    get().pushUndoSnapshot();
    const existingClips = state.timelineClips.map((c) => ({ ...c }));
    const additions: TimelineClip[] = targets.map((v, idx) => {
      const dur = Math.max(0.5, Math.round(v.duration * 1000) / 1000);
      return {
        id: crypto.randomUUID ? crypto.randomUUID() : `clip_${Date.now()}_${Math.random()}`,
        videoId: v.id,
        videoName: v.name,
        sourcePath: v.path,
        thumbnailPath: v.thumbnailPath,
        role: existingClips.length === 0 && idx === 0 ? "HOOK" : "BODY",
        label: v.name.replace(/\.[^.]+$/, "").slice(0, 22),
        actionDescription: v.name,
        visualScore: 8,
        hookPotential: 8,
        sourceStart: 0,
        duration: dur,
        maxDuration: dur,
        timelineStart: 0,
        timelineEnd: dur,
        speed: 1,
        volume: 1,
        muted: false,
        flipH: false,
        rotation: 0,
        zoom: 1,
        panX: 0,
        panY: 0,
        colorPreset: "none",
      };
    });

    const nextClips = recalculateTimeline([...existingClips, ...additions], 0, false);
    const firstNewId = additions[0]?.id ?? null;
    set((s) => ({
      timelineClips: nextClips,
      selectedClipId: firstNewId,
      selectedClipIds: firstNewId ? [firstNewId] : [],
      selectedAudioClipId: null,
      selectedVisualId: null,
      selectedTextClipId: null,
      selectedSubtitleId: null,
      previewMode: "timeline",
      notifications: appendNotification(
        s.notifications,
        "success",
        `${targets.length} video dimasukkan ke Timeline dengan audio aktif.`
      ),
    }));
  },

  runRemoveSilenceOnClip: async (clipId) => {
    const state = get();
    if (state.lockedTracks.video || state.isRemovingSilence) return;
    const target =
      (clipId ? state.timelineClips.find((c) => c.id === clipId) : null) ??
      state.timelineClips.find((c) => c.id === state.selectedClipId) ??
      state.timelineClips[0];
    if (!target) {
      set((s) => ({
        notifications: appendNotification(
          s.notifications,
          "error",
          "Pilih atau masukkan klip video ke Timeline terlebih dahulu."
        ),
      }));
      return;
    }

    set({ isRemovingSilence: true });
    try {
      const segs = await detectSpeechSegments(
        target.sourcePath,
        target.sourceStart,
        target.duration
      );
      if (segs.length === 0) {
        set((s) => ({
          isRemovingSilence: false,
          notifications: appendNotification(
            s.notifications,
            "info",
            "Klip tidak memiliki track suara untuk dipotong jeda diam."
          ),
        }));
        return;
      }
      if (segs.length === 1 && segs[0][1] - segs[0][0] >= target.duration - 0.35) {
        set((s) => ({
          isRemovingSilence: false,
          notifications: appendNotification(
            s.notifications,
            "info",
            "Tidak ditemukan jeda hening panjang (>0.45s) pada klip ini."
          ),
        }));
        return;
      }

      get().pushUndoSnapshot();
      const idx = get().timelineClips.findIndex((c) => c.id === target.id);
      if (idx < 0) {
        set({ isRemovingSilence: false });
        return;
      }

      const speed = target.speed ?? 1;
      const replacements: TimelineClip[] = segs.map(([relS, relE], si) => {
        const subDur = Math.max(0.3, Math.round(((relE - relS) / speed) * 1000) / 1000);
        const subSrcStart = Math.round((target.sourceStart + relS) * 1000) / 1000;
        return {
          ...target,
          id:
            si === 0
              ? target.id
              : crypto.randomUUID
                ? crypto.randomUUID()
                : `clip_${Date.now()}_${si}_${Math.random()}`,
          sourceStart: subSrcStart,
          duration: subDur,
          maxDuration: Math.max(target.maxDuration, subDur),
        };
      });

      const currentList = get().timelineClips;
      const merged = [
        ...currentList.slice(0, idx),
        ...replacements,
        ...currentList.slice(idx + 1),
      ];
      const nextClips = recalculateTimeline(merged, 0, false);

      set((s) => ({
        isRemovingSilence: false,
        timelineClips: nextClips,
        selectedClipId: replacements[0]?.id ?? null,
        selectedClipIds: replacements[0] ? [replacements[0].id] : [],
        notifications: appendNotification(
          s.notifications,
          "success",
          `Jeda diam dihapus! Klip dipecah menjadi ${replacements.length} bagian bicara.`
        ),
      }));
    } catch (err) {
      set((s) => ({
        isRemovingSilence: false,
        notifications: appendNotification(
          s.notifications,
          "error",
          `Gagal memotong jeda diam: ${String(err)}`
        ),
      }));
    }
  },

  selectRawVideo: (videoId, opts) => {
    const state = get();
    const isShift = Boolean(opts?.shiftKey);
    const isCtrl = Boolean(opts?.ctrlKey);
    const orderedIds = opts?.orderedIds ?? state.rawVideos.map((v) => v.id);

    if (!isShift && !isCtrl) {
      set({
        selectedRawVideoIds: [videoId],
        lastSelectedRawVideoId: videoId,
        activeRawPreviewId: videoId,
        previewMode: "raw",
        isPlaying: false,
      });
      return;
    }

    if (
      isShift &&
      state.lastSelectedRawVideoId &&
      orderedIds.includes(state.lastSelectedRawVideoId) &&
      orderedIds.includes(videoId)
    ) {
      const a = orderedIds.indexOf(state.lastSelectedRawVideoId);
      const b = orderedIds.indexOf(videoId);
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const merged = new Set(state.selectedRawVideoIds);
      for (let i = lo; i <= hi; i++) {
        merged.add(orderedIds[i]);
      }
      set({
        selectedRawVideoIds: Array.from(merged),
        activeRawPreviewId: videoId,
        previewMode: "raw",
        isPlaying: false,
      });
      return;
    }

    if (isCtrl) {
      const exists = state.selectedRawVideoIds.includes(videoId);
      const next = exists
        ? state.selectedRawVideoIds.filter((id) => id !== videoId)
        : [...state.selectedRawVideoIds, videoId];
      set({
        selectedRawVideoIds: next,
        lastSelectedRawVideoId: videoId,
        activeRawPreviewId: next.length > 0 ? (exists ? next[next.length - 1] : videoId) : null,
        previewMode: next.length > 0 ? "raw" : "timeline",
        isPlaying: false,
      });
      return;
    }

    set({
      selectedRawVideoIds: [videoId],
      lastSelectedRawVideoId: videoId,
      activeRawPreviewId: videoId,
      previewMode: "raw",
      isPlaying: false,
    });
  },

  removeRawVideo: (videoId) => {
    set((state) => ({
      rawVideos: state.rawVideos.filter((v) => v.id !== videoId),
      selectedRawVideoIds: state.selectedRawVideoIds.filter((id) => id !== videoId),
      lastSelectedRawVideoId:
        state.lastSelectedRawVideoId === videoId ? null : state.lastSelectedRawVideoId,
      activeRawPreviewId:
        state.activeRawPreviewId === videoId ? null : state.activeRawPreviewId,
      previewMode:
        state.activeRawPreviewId === videoId ? "timeline" : state.previewMode,
    }));
  },

  removeSelectedRawVideos: () => {
    const state = get();
    const targets = new Set(state.selectedRawVideoIds);
    if (targets.size === 0 && state.activeRawPreviewId) {
      targets.add(state.activeRawPreviewId);
    }
    if (targets.size === 0) return;
    set((s) => ({
      rawVideos: s.rawVideos.filter((v) => !targets.has(v.id)),
      selectedRawVideoIds: [],
      lastSelectedRawVideoId: null,
      activeRawPreviewId:
        s.activeRawPreviewId && targets.has(s.activeRawPreviewId)
          ? null
          : s.activeRawPreviewId,
      previewMode:
        s.activeRawPreviewId && targets.has(s.activeRawPreviewId)
          ? "timeline"
          : s.previewMode,
      notifications: appendNotification(
        s.notifications,
        "info",
        `${targets.size} video sumber dihapus dari Media Pool.`
      ),
    }));
  },

  clearAllRawVideos: () => {
    set({
      rawVideos: [],
      selectedRawVideoIds: [],
      lastSelectedRawVideoId: null,
      activeRawPreviewId: null,
      previewMode: "timeline",
    });
  },

  loadMasterAudio: async (path) => {
    try {
      const audio = await importMasterAudio(path);
      get().pushUndoSnapshot();
      const masterClip = makeAudioClip(audio, "master", 0);
      const otherClips = get().audioClips.filter((c) => c.track !== "master");
      const nextAudioClips = [masterClip, ...otherClips];
      const nextClips = recalculateTimeline(
        get().timelineClips,
        audio.duration,
        get().autoSyncAudioLock
      );
      set({
        masterAudio: audio,
        audioClips: nextAudioClips,
        timelineClips: nextClips,
        currentTime: 0,
        isPlaying: false,
      });
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal memuat Master Audio: ${String(err)}`
        ),
      }));
    }
  },

  clearMasterAudio: () => {
    get().pushUndoSnapshot();
    set((state) => ({
      masterAudio: null,
      audioClips: state.audioClips.filter((c) => c.track !== "master"),
      isPlaying: false,
      currentTime: 0,
    }));
  },

  addBgmAudioFiles: async (paths) => {
    const existing = new Set(get().bgmLibrary.map((b) => b.path));
    const uniquePaths = paths.filter((p) => p && !existing.has(p));
    if (uniquePaths.length === 0) return;

    try {
      const loaded: MasterAudioAsset[] = [];
      for (const p of uniquePaths) {
        const asset = await importMasterAudio(p);
        loaded.push(asset);
      }
      if (loaded.length === 0) return;

      const state = get();
      const hasBgmOnTimeline = state.audioClips.some((c) => c.track === "bgm");
      let nextAudioClips = state.audioClips;
      if (!hasBgmOnTimeline) {
        const masterDur = getEffectiveMasterDuration(
          state.masterAudio,
          state.audioClips,
          state.timelineClips
        );
        const firstClip = makeAudioClip(
          loaded[0],
          "bgm",
          0,
          masterDur > 0.2 ? Math.min(loaded[0].duration, masterDur) : loaded[0].duration
        );
        nextAudioClips = [...state.audioClips, firstClip];
      }

      set({
        bgmLibrary: [...state.bgmLibrary, ...loaded],
        audioClips: nextAudioClips,
      });
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal memuat Backsound: ${String(err)}`
        ),
      }));
    }
  },

  removeBgmFromLibrary: (path) => {
    set((state) => ({
      bgmLibrary: state.bgmLibrary.filter((b) => b.path !== path),
    }));
  },

  refreshDefaultBgmCatalog: async () => {
    try {
      const items = await listDefaultBgmCatalog();
      set({ defaultBgmCatalog: items });
    } catch {
    }
  },

  loadDefaultBgmLibrary: async () => {
    try {
      const [defaults, catalog] = await Promise.all([
        listDefaultBgmAssets(),
        listDefaultBgmCatalog().catch(() => [] as DefaultBgmCatalogItem[]),
      ]);
      set((state) => {
        const nextCatalog = catalog.length > 0 ? catalog : state.defaultBgmCatalog;
        if (!defaults || defaults.length === 0) {
          return { defaultBgmCatalog: nextCatalog };
        }
        const existingPaths = new Set(state.bgmLibrary.map((b) => b.path));
        const existingNames = new Set(
          state.bgmLibrary.map((b) => b.name.toLowerCase())
        );
        const toAdd = defaults.filter(
          (item) =>
            !existingPaths.has(item.path) &&
            !existingNames.has(item.name.toLowerCase())
        );
        return {
          defaultBgmCatalog: nextCatalog,
          bgmLibrary: toAdd.length > 0 ? [...state.bgmLibrary, ...toAdd] : state.bgmLibrary,
        };
      });
    } catch {
    }
  },

  downloadDefaultBgm: async (ids) => {
    if (get().isDownloadingDefaultBgm) return;
    set({
      isDownloadingDefaultBgm: true,
      defaultBgmProgress: {
        pct: 5,
        message: "Menghubungkan ke server GitHub...",
        currentId: ids && ids.length === 1 ? ids[0] : null,
        done: false,
      },
    });
    try {
      const assets = await downloadDefaultBgmTracks(ids);
      const catalog = await listDefaultBgmCatalog().catch(() => [] as DefaultBgmCatalogItem[]);
      set((state) => {
        const existingPaths = new Set(state.bgmLibrary.map((b) => b.path));
        const existingNames = new Set(
          state.bgmLibrary.map((b) => b.name.toLowerCase())
        );
        const toAdd = assets.filter(
          (item) =>
            !existingPaths.has(item.path) &&
            !existingNames.has(item.name.toLowerCase())
        );
        return {
          isDownloadingDefaultBgm: false,
          defaultBgmProgress: null,
          defaultBgmCatalog: catalog.length > 0 ? catalog : state.defaultBgmCatalog,
          bgmLibrary: toAdd.length > 0 ? [...state.bgmLibrary, ...toAdd] : state.bgmLibrary,
          notifications: appendNotification(
            state.notifications,
            "success",
            ids && ids.length === 1
              ? "Musik backsound berhasil diunduh ke folder aplikasi."
              : `${assets.length} musik backsound siap digunakan.`
          ),
        };
      });
    } catch (err) {
      set((state) => ({
        isDownloadingDefaultBgm: false,
        defaultBgmProgress: null,
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal mengunduh musik default: ${String(err)}`
        ),
      }));
    }
  },

  deleteDefaultBgmTrackFromDisk: async (id, localPath) => {
    try {
      const catalog = await deleteDefaultBgmTrack(id);
      set((state) => ({
        defaultBgmCatalog: catalog,
        bgmLibrary: localPath
          ? state.bgmLibrary.filter((b) => b.path !== localPath)
          : state.bgmLibrary,
      }));
    } catch {
    }
  },

  addAudioClipToTrack: (asset, track) => {
    get().pushUndoSnapshot();
    const state = get();
    const trackClips = state.audioClips.filter((c) => c.track === track);
    const endCursor = trackClips.reduce((m, c) => Math.max(m, c.timelineEnd), 0);
    const masterDur = getEffectiveMasterDuration(
      state.masterAudio,
      state.audioClips,
      state.timelineClips
    );
    const clip = makeAudioClip(
      asset,
      track,
      endCursor,
      track === "bgm" && masterDur > 0.2 && endCursor < masterDur
        ? Math.min(asset.duration, masterDur - endCursor)
        : asset.duration
    );
    const nextAudio = [...state.audioClips, clip];
    const nextTimeline =
      track === "master"
        ? syncClipsWithAudioIfLocked(state, nextAudio, state.timelineClips)
        : state.timelineClips;
    set({
      audioClips: nextAudio,
      timelineClips: nextTimeline,
      selectedAudioClipId: clip.id,
      selectedClipId: null,
    });
  },

  runAutoGenerateCut: async (options) => {
    if (get().lockedTracks.video) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          "Track Video sedang dikunci. Buka kunci track Video untuk Auto-Generate Cut."
        ),
      }));
      return false;
    }
    const {
      rawVideos,
      masterAudio,
      audioClips,
      timelineClips,
      directorRules,
      selectedVisionModel,
      selectedDirectorModel,
      beatSyncEnabled,
      masterTrackMuted,
      bgmTrackMuted,
      subtitleCues,
    } = get();

    const activeAudibleClip =
      audioClips.find(
        (c) =>
          c.track === "master" &&
          !c.muted &&
          !masterTrackMuted
      ) ??
      audioClips.find(
        (c) =>
          c.track === "bgm" &&
          !c.muted &&
          !bgmTrackMuted
      ) ??
      audioClips[0];
    const primaryAudioPath = activeAudibleClip?.path ?? masterAudio?.path;

    if (rawVideos.length === 0) {
      set((state) => ({
        leftTab: "videos",
        notifications: appendNotification(
          state.notifications,
          "error",
          "Tambahkan video mentah terlebih dahulu di panel Media."
        ),
      }));
      return false;
    }

    const effectiveDuration = getEffectiveMasterDuration(
      masterAudio,
      audioClips,
      timelineClips
    );
    if (effectiveDuration <= 0.5) {
      set((state) => ({
        leftTab: "audio",
        notifications: appendNotification(
          state.notifications,
          "error",
          "Tambahkan Master Audio terlebih dahulu di panel Audio agar durasi terkunci eksak."
        ),
      }));
      return false;
    }

    if (!selectedVisionModel || !selectedDirectorModel) {
      const missingOpenAi =
        (!selectedVisionModel && get().visionProvider === "openai") ||
        (!selectedDirectorModel && get().directorProvider === "openai");
      set((state) => ({
        modelManagerOpen: true,
        modelManagerTab: missingOpenAi ? "openai" : "ollama",
        notifications: appendNotification(
          state.notifications,
          "error",
          missingOpenAi
            ? "Ambil daftar model & pilih Vision Model serta Director Model di Pengaturan AI Universal."
            : "Unduh & pilih Vision Model serta Director Model di AI Model Manager."
        ),
      }));
      return false;
    }

    get().pushUndoSnapshot();
    const runEpoch = get().processEpoch;
    const stepStartedAt = Date.now();
    const aiConfig = buildActiveAiConfig(get());

    set((state) => ({
      isGeneratingCut: true,
      aiSpeedTelemetry: null,
      processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt ?? stepStartedAt : stepStartedAt,
      isPlaying: false,
      currentTime: 0,
      autoCutProgress: {
        stage: "scenes",
        videoId: null,
        message: "Memulai deteksi adegan paralel...",
        percent: 4,
        done: false,
      },
      rawVideos: rawVideos.map((v) => ({ ...v, aiStatus: "analyzing" })),
    }));

    try {
      const res = await autoGenerateCut({
        videos: rawVideos.map((v) => ({
          id: v.id,
          name: v.name,
          path: v.path,
          duration: v.duration,
        })),
        audioDuration: effectiveDuration,
        audioPath: primaryAudioPath,
        directorRules,
        visionModel: selectedVisionModel,
        directorModel: selectedDirectorModel,
        beatSync: beatSyncEnabled,
        beatTimes: masterAudio?.beatTimes ?? [],
        subtitleCues: subtitleCues.length > 0 ? subtitleCues : undefined,
        aiConfig,
      });

      if (get().processEpoch !== runEpoch) {
        return false;
      }

      const elapsedText = formatProcessDurationId((Date.now() - stepStartedAt) / 1000);
      set((state) => ({
        isGeneratingCut: false,
        processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
        autoCutProgress: null,
        storylineSummary: res.storylineSummary,
        timelineClips: res.clips,
        candidateScenes: res.candidateScenes ?? [],
        selectedClipId: res.clips[0]?.id ?? null,
        selectedClipIds: res.clips[0]?.id ? [res.clips[0].id] : [],
        selectedAudioClipId: null,
        selectedAudioClipIds: [],
        selectedVisualId: null,
        selectedVisualIds: [],
        selectedTextClipId: null,
        selectedTextClipIds: [],
        selectedSubtitleId: null,
        selectedSubtitleIds: [],
        previewMode: "timeline",
        currentTime: 0,
        rawVideos: state.rawVideos.map((v) => ({
          ...v,
          aiStatus: "analyzed",
          sceneCount: res.videoSceneCounts[v.id] ?? v.sceneCount,
        })),
        notifications: appendNotification(
          state.notifications,
          "success",
          `Auto Cut selesai! ${res.clips.length} klip dirangkai (${res.totalDuration.toFixed(2)}s) dari ${res.analyzedScenesCount} adegan • Waktu: ${elapsedText}.`
        ),
      }));
      if (get().processEpoch !== runEpoch) {
        return false;
      }
      if (!options?.skipAutoVisualSfx && get().autoIncludeVisualSfx && primaryAudioPath) {
        await get().runAutoGenerateVisualSfx();
      }
      if (get().processEpoch === runEpoch) {
        void get().refreshCacheSize();
      }
      return get().processEpoch === runEpoch && res.clips.length > 0;
    } catch (err) {
      if (get().processEpoch !== runEpoch) {
        return false;
      }
      const elapsedText = formatProcessDurationId((Date.now() - stepStartedAt) / 1000);
      const errText = String(err);
      const isCancelled = errText.toLowerCase().includes("dibatalkan");
      set((state) => ({
        isGeneratingCut: false,
        processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
        autoCutProgress: null,
        rawVideos: state.rawVideos.map((v) =>
          v.aiStatus === "analyzing"
            ? { ...v, aiStatus: isCancelled ? "idle" : "error" }
            : v
        ),
        notifications: appendNotification(
          state.notifications,
          isCancelled ? "info" : "error",
          isCancelled
            ? `Auto-Generate Cut dibatalkan (${elapsedText}).`
            : `Auto-Generate gagal (${elapsedText}): ${errText}`
        ),
      }));
      return false;
    }
  },

  runFullAutoEdit: async () => {
    if (
      get().isRunningFullAutoEdit ||
      get().isGeneratingCut ||
      get().isGeneratingSubtitles ||
      get().isGeneratingVisualSfx ||
      get().isExporting
    ) {
      return;
    }

    const {
      rawVideos,
      masterAudio,
      audioClips,
      timelineClips,
      selectedVisionModel,
      selectedDirectorModel,
      lockedTracks,
      subtitleCues,
    } = get();

    if (rawVideos.length === 0) {
      set((state) => ({
        leftTab: "videos",
        notifications: appendNotification(
          state.notifications,
          "error",
          "Tambahkan video mentah terlebih dahulu di panel Media."
        ),
      }));
      return;
    }

    const effectiveDuration = getEffectiveMasterDuration(
      masterAudio,
      audioClips,
      timelineClips
    );
    if (effectiveDuration <= 0.5 || (!masterAudio && audioClips.length === 0)) {
      set((state) => ({
        leftTab: "audio",
        notifications: appendNotification(
          state.notifications,
          "error",
          "Tambahkan Master Audio terlebih dahulu di panel Audio untuk menjalankan Auto Edit Penuh."
        ),
      }));
      return;
    }

    if (!selectedVisionModel || !selectedDirectorModel) {
      set((state) => ({
        modelManagerOpen: true,
        modelManagerTab: state.aiProvider === "openai" ? "openai" : "ollama",
        notifications: appendNotification(
          state.notifications,
          "error",
          state.aiProvider === "openai"
            ? "Ambil daftar model & pilih Vision Model serta Director Model di tab OpenAI / 9router."
            : "Unduh & pilih Vision Model serta Director Model di AI Model Manager."
        ),
      }));
      return;
    }

    const runEpoch = get().processEpoch;
    const fullStartedAt = Date.now();
    set({ isRunningFullAutoEdit: true, processStartedAt: fullStartedAt });
    try {
      let subOk = true;
      if (!lockedTracks.subtitle) {
        subOk = await get().runAutoGenerateSubtitles();
      } else if (subtitleCues.length === 0) {
        subOk = false;
        set((state) => ({
          notifications: appendNotification(
            state.notifications,
            "error",
            "Track Subtitle dikunci dan belum ada subtitle. Buka kunci atau buat subtitle terlebih dahulu."
          ),
        }));
      }
      if (!subOk || get().processEpoch !== runEpoch) {
        return;
      }

      const cutOk = await get().runAutoGenerateCut({ skipAutoVisualSfx: true });
      if (!cutOk || get().processEpoch !== runEpoch || get().timelineClips.length === 0) {
        return;
      }

      if (get().subtitleCues.length > 0) {
        const visOk = await get().runAutoGenerateVisualSfx();
        if (!visOk || get().processEpoch !== runEpoch) {
          return;
        }
      }

      const totalElapsedText = formatProcessDurationId((Date.now() - fullStartedAt) / 1000);
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "success",
          `Auto Edit Penuh selesai (Caption → Cut → Gambar & SFX) • Total waktu: ${totalElapsedText}.`
        ),
      }));
    } finally {
      if (get().processEpoch === runEpoch) {
        set({ isRunningFullAutoEdit: false, processStartedAt: null });
      }
    }
  },

  cancelAllProcesses: async () => {
    const started = get().processStartedAt;
    const hadAny =
      get().isGeneratingCut ||
      get().isRunningFullAutoEdit ||
      get().isGeneratingSubtitles ||
      get().isDownloadingWhisperModel ||
      get().isGeneratingVisualSfx ||
      get().isExporting;
    const durSuffix =
      hadAny && started
        ? ` (${formatProcessDurationId((Date.now() - started) / 1000)})`
        : "";
    set((state) => ({
      processEpoch: state.processEpoch + 1,
      processStartedAt: null,
      isGeneratingCut: false,
      isRunningFullAutoEdit: false,
      isGeneratingSubtitles: false,
      isDownloadingWhisperModel: false,
      downloadingWhisperModelId: null,
      isGeneratingVisualSfx: false,
      autoCutProgress: null,
      subtitleProgress: null,
      visualSfxProgress: null,
      rawVideos: state.rawVideos.map((v) =>
        v.aiStatus === "analyzing" ? { ...v, aiStatus: "idle" } : v
      ),
      notifications: hadAny
        ? appendNotification(state.notifications, "info", `Semua proses dibatalkan${durSuffix}.`)
        : state.notifications,
    }));
    try {
      await cancelAllProcessesApi();
    } catch {
    }
  },

  cancelCurrentAutoCut: async () => {
    await get().cancelAllProcesses();
  },

  pushUndoSnapshot: () => {
    const snap: TimelineHistorySnapshot = {
      timelineClips: get().timelineClips.map((c) => ({ ...c })),
      audioClips: get().audioClips.map((a) => ({ ...a })),
      visualCues: get().visualCues.map((v) => ({ ...v, candidates: [...v.candidates] })),
      textClips: get().textClips.map((t) => ({ ...t })),
      subtitleCues: get().subtitleCues.map((s) => ({ ...s, words: s.words.map((w) => ({ ...w })) })),
    };
    set((state) => ({
      historyPast: [...state.historyPast.slice(-39), snap],
      historyFuture: [],
    }));
  },

  undoTimeline: () => {
    const { historyPast, timelineClips, audioClips, visualCues, textClips, subtitleCues, historyFuture } = get();
    if (historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    const currentSnap: TimelineHistorySnapshot = {
      timelineClips: timelineClips.map((c) => ({ ...c })),
      audioClips: audioClips.map((a) => ({ ...a })),
      visualCues: visualCues.map((v) => ({ ...v, candidates: [...v.candidates] })),
      textClips: textClips.map((t) => ({ ...t })),
      subtitleCues: subtitleCues.map((s) => ({ ...s, words: s.words.map((w) => ({ ...w })) })),
    };
    set({
      timelineClips: prev.timelineClips,
      audioClips: prev.audioClips,
      visualCues: prev.visualCues ?? [],
      textClips: prev.textClips ?? [],
      subtitleCues: prev.subtitleCues ?? [],
      historyPast: historyPast.slice(0, -1),
      historyFuture: [currentSnap, ...historyFuture.slice(0, 39)],
      selectedClipId: prev.timelineClips[0]?.id ?? null,
    });
  },

  redoTimeline: () => {
    const { historyPast, timelineClips, audioClips, visualCues, textClips, subtitleCues, historyFuture } = get();
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    const currentSnap: TimelineHistorySnapshot = {
      timelineClips: timelineClips.map((c) => ({ ...c })),
      audioClips: audioClips.map((a) => ({ ...a })),
      visualCues: visualCues.map((v) => ({ ...v, candidates: [...v.candidates] })),
      textClips: textClips.map((t) => ({ ...t })),
      subtitleCues: subtitleCues.map((s) => ({ ...s, words: s.words.map((w) => ({ ...w })) })),
    };
    set({
      timelineClips: next.timelineClips,
      audioClips: next.audioClips,
      visualCues: next.visualCues ?? [],
      textClips: next.textClips ?? [],
      subtitleCues: next.subtitleCues ?? [],
      historyPast: [...historyPast.slice(-39), currentSnap],
      historyFuture: historyFuture.slice(1),
      selectedClipId: next.timelineClips[0]?.id ?? null,
    });
  },

  refreshWhisperModels: async () => {
    try {
      const list = await listWhisperModels();
      const nextModelId = pickPreferredInstalledWhisperModel(list, get().subtitleModelId);
      if (nextModelId !== get().subtitleModelId) {
        persistAiProviderSettings({ subtitleModelId: nextModelId });
      }
      set({
        whisperModels: list,
        subtitleModelId: nextModelId,
      });
    } catch {
    }
  },

  runDownloadWhisperModel: async (modelId) => {
    const stepStartedAt = Date.now();
    set((state) => ({
      isDownloadingWhisperModel: true,
      downloadingWhisperModelId: modelId,
      processStartedAt: state.processStartedAt ?? stepStartedAt,
      subtitleProgress: {
        pct: 4,
        message: `Menyiapkan unduhan model ${modelId} (Float16)...`,
        speedMbps: 0,
        downloadedBytes: 0,
        totalBytes: null,
        done: false,
        error: null,
      },
    }));
    const runEpoch = get().processEpoch;
    try {
      const list = await downloadWhisperModel(modelId);
      if (get().processEpoch !== runEpoch) return;
      const elapsedText = formatProcessDurationId((Date.now() - stepStartedAt) / 1000);
      const nextModelId = list.some((m) => m.id === modelId && m.installed)
        ? modelId
        : pickPreferredInstalledWhisperModel(list, get().subtitleModelId);
      persistAiProviderSettings({ subtitleModelId: nextModelId });
      set((state) => ({
        whisperModels: list,
        subtitleModelId: nextModelId,
        isDownloadingWhisperModel: false,
        downloadingWhisperModelId: null,
        processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
        subtitleProgress: null,
        notifications: appendNotification(
          state.notifications,
          "success",
          `Model Whisper ${modelId} (Float16) siap digunakan • Waktu unduh: ${elapsedText}.`
        ),
      }));
    } catch (err) {
      if (get().processEpoch !== runEpoch) return;
      const errText = String(err);
      const isCancelled = errText.toLowerCase().includes("dibatal");
      set((state) => ({
        isDownloadingWhisperModel: false,
        downloadingWhisperModelId: null,
        processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
        subtitleProgress: null,
        notifications: isCancelled
          ? state.notifications
          : appendNotification(
              state.notifications,
              "error",
              `Gagal mengunduh model Whisper ${modelId}: ${errText}`
            ),
      }));
    } finally {
      void get().refreshDownloadCacheSize();
    }
  },

  cancelDownloadWhisperModel: async () => {
    const targetId = get().downloadingWhisperModelId;
    set((state) => ({
      processEpoch: state.processEpoch + 1,
      isDownloadingWhisperModel: false,
      downloadingWhisperModelId: null,
      processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
      subtitleProgress: null,
      notifications: appendNotification(
        state.notifications,
        "info",
        `Unduhan model Whisper${targetId ? ` ${targetId}` : ""} dibatalkan.`
      ),
    }));
    try {
      await cancelWhisperDownload();
      setTimeout(() => {
        void get().refreshDownloadCacheSize();
      }, 350);
    } catch {
    }
  },

  runDeleteWhisperModel: async (modelId) => {
    try {
      const list = await deleteWhisperModel(modelId);
      const nextModelId = pickPreferredInstalledWhisperModel(list, get().subtitleModelId);
      if (nextModelId !== get().subtitleModelId) {
        persistAiProviderSettings({ subtitleModelId: nextModelId });
      }
      set({
        whisperModels: list,
        subtitleModelId: nextModelId,
      });
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal menghapus model Whisper: ${String(err)}`
        ),
      }));
    }
  },

  runAutoGenerateSubtitles: async () => {
    if (get().lockedTracks.subtitle) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          "Track Subtitle sedang dikunci. Buka kunci track Subtitle terlebih dahulu."
        ),
      }));
      return false;
    }
    let {
      masterAudio,
      audioClips,
      timelineClips,
      rawVideos,
      selectedRawVideoIds,
      activeRawPreviewId,
      subtitleModelId,
      subtitleLanguage,
      subtitleDevice,
      envStatus,
    } = get();

    if (!masterAudio && audioClips.length === 0 && timelineClips.length === 0 && rawVideos.length > 0) {
      const targetVidId =
        selectedRawVideoIds[0] ?? activeRawPreviewId ?? rawVideos[0].id;
      get().addRawVideosToTimeline([targetVidId]);
      timelineClips = get().timelineClips;
    }

    const effectiveDuration = getEffectiveMasterDuration(
      masterAudio,
      audioClips,
      timelineClips
    );
    if (
      effectiveDuration <= 0.5 ||
      (!masterAudio && audioClips.length === 0 && timelineClips.length === 0)
    ) {
      set((state) => ({
        leftTab: "videos",
        notifications: appendNotification(
          state.notifications,
          "error",
          "Tambahkan Video atau Master Audio terlebih dahulu untuk Auto Caption."
        ),
      }));
      return false;
    }

    get().pushUndoSnapshot();
    const runEpoch = get().processEpoch;
    const stepStartedAt = Date.now();
    set((state) => ({
      isGeneratingSubtitles: true,
      aiSpeedTelemetry: null,
      processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt ?? stepStartedAt : stepStartedAt,
      subtitleProgress: {
        pct: 5,
        message: `Menyiapkan Whisper (${subtitleModelId} • ${resolveWhisperEffectiveDeviceLabel(subtitleDevice, envStatus?.hardware)})...`,
        done: false,
        error: null,
      },
    }));

    const aiConfig = buildActiveAiConfig(get());
    const { directorRules, selectedDirectorModel, suggestedVisualWords } = get();
    try {
      const res = await generateAutoSubtitles({
        audioPath: masterAudio?.path ?? audioClips[0]?.path ?? "",
        audioDuration: effectiveDuration,
        audioClips: audioClips.map(({ waveformPeaks: _wp, ...rest }) => rest),
        videoClips: timelineClips,
        modelId: subtitleModelId,
        language: subtitleLanguage,
        directorRules: directorRules || undefined,
        directorModel: selectedDirectorModel || undefined,
        suggestedWords: suggestedVisualWords.length > 0 ? suggestedVisualWords : undefined,
        aiConfig,
        computeDevice: subtitleDevice,
      });
      if (get().processEpoch !== runEpoch) return false;
      const elapsedText = formatProcessDurationId((Date.now() - stepStartedAt) / 1000);
      set((state) => ({
        isGeneratingSubtitles: false,
        processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
        subtitleCues: res.cues,
        selectedSubtitleId: res.cues[0]?.id ?? null,
        selectedSubtitleIds: res.cues[0]?.id ? [res.cues[0].id] : [],
        selectedClipId: null,
        selectedAudioClipId: null,
        selectedTextClipId: null,
        previewMode: "timeline",
        subtitleProgress: null,
        notifications: appendNotification(
          state.notifications,
          "success",
          `Auto Caption selesai! ${res.cues.length} subtitle (${res.deviceUsed}, ${res.modelUsed}) • Waktu: ${elapsedText}.`
        ),
      }));
      void get().refreshWhisperModels();
      return res.cues.length > 0;
    } catch (err) {
      if (get().processEpoch !== runEpoch) return false;
      const elapsedText = formatProcessDurationId((Date.now() - stepStartedAt) / 1000);
      const errText = String(err);
      const isCancelled = errText.toLowerCase().includes("dibatalkan");
      set((state) => ({
        isGeneratingSubtitles: false,
        processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
        subtitleProgress: null,
        notifications: appendNotification(
          state.notifications,
          isCancelled ? "info" : "error",
          isCancelled
            ? `Auto Caption dibatalkan (${elapsedText}).`
            : `Gagal Auto Caption (${elapsedText}): ${errText}`
        ),
      }));
      return false;
    }
  },

  updateSubtitleStyle: (patch) =>
    set((state) => ({
      subtitleStyle: { ...state.subtitleStyle, ...patch },
    })),

  saveSubtitlePreset: (name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const styleCopy = { ...get().subtitleStyle };
    const id = `custom_${Date.now()}`;
    const preset: SubtitleStylePreset = {
      id,
      name: trimmed,
      isBuiltIn: false,
      style: styleCopy,
    };
    set((state) => {
      const next = [...state.subtitlePresets, preset];
      persistCustomSubtitlePresets(next);
      return {
        subtitlePresets: next,
        notifications: appendNotification(
          state.notifications,
          "success",
          `Preset gaya "${trimmed}" disimpan.`
        ),
      };
    });
  },

  applySubtitlePreset: (presetId) => {
    const found = get().subtitlePresets.find((p) => p.id === presetId);
    if (!found) return;
    set({ subtitleStyle: { ...found.style } });
  },

  deleteSubtitlePreset: (presetId) => {
    set((state) => {
      const next = state.subtitlePresets.filter(
        (p) => p.id !== presetId || p.isBuiltIn
      );
      persistCustomSubtitlePresets(next);
      return { subtitlePresets: next };
    });
  },

  updateSubtitleCue: (id, patch, recordHistory = true) => {
    if (get().lockedTracks.subtitle) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => ({
      subtitleCues: state.subtitleCues.map((c) => {
        if (c.id !== id) return c;
        const nextText = patch.text !== undefined ? patch.text : c.text;
        const nextStart = patch.timelineStart !== undefined ? patch.timelineStart : c.timelineStart;
        const nextEnd = patch.timelineEnd !== undefined ? patch.timelineEnd : c.timelineEnd;
        const tokens = nextText.trim().split(/\s+/).filter(Boolean);
        let nextWords = c.words;
        if (patch.text !== undefined || patch.timelineStart !== undefined || patch.timelineEnd !== undefined) {
          const step = (nextEnd - nextStart) / Math.max(1, tokens.length);
          nextWords = tokens.map((w, wi) => ({
            word: w,
            start: Math.round((nextStart + wi * step) * 1000) / 1000,
            end: Math.round((nextStart + (wi + 1) * step) * 1000) / 1000,
          }));
        }
        return {
          ...c,
          ...patch,
          words: patch.words ?? nextWords,
        };
      }),
    }));
  },

  moveSubtitleCue: (id, newStart, recordHistory = true) => {
    if (get().lockedTracks.subtitle) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    const safeStart = Math.max(0, Math.round(newStart * 1000) / 1000);
    set((state) => ({
      subtitleCues: state.subtitleCues.map((c) => {
        if (c.id !== id) return c;
        const dur = Math.max(0.25, c.timelineEnd - c.timelineStart);
        const delta = safeStart - c.timelineStart;
        return {
          ...c,
          timelineStart: safeStart,
          timelineEnd: Math.round((safeStart + dur) * 1000) / 1000,
          words: c.words.map((w) => ({
            ...w,
            start: Math.round((w.start + delta) * 1000) / 1000,
            end: Math.round((w.end + delta) * 1000) / 1000,
          })),
        };
      }),
    }));
  },

  trimSubtitleCue: (id, side, newBoundary, recordHistory = true) => {
    if (get().lockedTracks.subtitle) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => ({
      subtitleCues: state.subtitleCues.map((c) => {
        if (c.id !== id) return c;
        const nextStart =
          side === "left"
            ? Math.max(0, Math.min(c.timelineEnd - 0.25, Math.round(newBoundary * 1000) / 1000))
            : c.timelineStart;
        const nextEnd =
          side === "right"
            ? Math.max(c.timelineStart + 0.25, Math.round(newBoundary * 1000) / 1000)
            : c.timelineEnd;
        const tokens = c.text.trim().split(/\s+/).filter(Boolean);
        const step = (nextEnd - nextStart) / Math.max(1, tokens.length);
        return {
          ...c,
          timelineStart: nextStart,
          timelineEnd: nextEnd,
          words: tokens.map((w, wi) => ({
            word: w,
            start: Math.round((nextStart + wi * step) * 1000) / 1000,
            end: Math.round((nextStart + (wi + 1) * step) * 1000) / 1000,
          })),
        };
      }),
    }));
  },

  deleteSubtitleCue: (id) => {
    if (get().lockedTracks.subtitle) return;
    get().pushUndoSnapshot();
    set((state) => ({
      subtitleCues: state.subtitleCues.filter((c) => c.id !== id),
      selectedSubtitleId:
        state.selectedSubtitleId === id ? null : state.selectedSubtitleId,
    }));
  },

  clearSubtitles: () => {
    if (get().lockedTracks.subtitle || get().subtitleCues.length === 0) return;
    get().pushUndoSnapshot();
    set({
      subtitleCues: [],
      selectedSubtitleId: null,
    });
  },

  refreshSfxPack: async () => {
    try {
      const items = await getSfxPack();
      set({ sfxPack: items });
    } catch {
    }
  },

  runAutoGenerateVisualSfx: async () => {
    if (get().lockedTracks.visual) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          "Track Gambar sedang dikunci. Buka kunci track Gambar terlebih dahulu."
        ),
      }));
      return false;
    }
    if (get().isGeneratingVisualSfx) {
      return false;
    }
    const runEpoch = get().processEpoch;
    if (get().subtitleCues.length === 0) {
      const subOk = await get().runAutoGenerateSubtitles();
      if (!subOk || get().processEpoch !== runEpoch) return false;
    }
    const {
      subtitleCues,
      selectedDirectorModel,
      selectedVisionModel,
      directorRules,
      suggestedVisualWords,
      masterAudio,
      audioClips,
      timelineClips,
      pexelsApiKey,
      unsplashAccessKey,
      visualStylePreset,
      aiImageGenFallback,
    } = get();
    if (subtitleCues.length === 0) {
      return false;
    }

    const maxDuration = Math.max(
      1,
      getEffectiveMasterDuration(masterAudio, audioClips, timelineClips)
    );

    get().pushUndoSnapshot();
    const stepStartedAt = Date.now();
    set((state) => ({
      isGeneratingVisualSfx: true,
      aiSpeedTelemetry: null,
      processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt ?? stepStartedAt : stepStartedAt,
      visualSfxProgress: {
        pct: 5,
        message: "Menyiapkan pencarian gambar referensi & SFX...",
        done: false,
        error: null,
      },
    }));

    const aiConfig = buildActiveAiConfig(get());
    try {
      const [res, pack] = await Promise.all([
        generateVisualSfxOverlays({
          cues: subtitleCues,
          directorModel: selectedDirectorModel || undefined,
          visionModel: selectedVisionModel || undefined,
          directorRules: directorRules || undefined,
          suggestedWords: suggestedVisualWords.length > 0 ? suggestedVisualWords : undefined,
          maxDuration,
          videoClips: timelineClips.map((c) => ({
            timelineStart: c.timelineStart,
            timelineEnd: c.timelineEnd,
            label: c.label,
            actionDescription: c.actionDescription,
          })),
          aiConfig,
          pexelsApiKey: pexelsApiKey.trim() || undefined,
          unsplashAccessKey: unsplashAccessKey.trim() || undefined,
          visualStylePreset,
          aiImageGenFallback,
        }),
        get().sfxPack.length > 0 ? Promise.resolve(get().sfxPack) : getSfxPack().catch(() => []),
      ]);
      if (get().processEpoch !== runEpoch) return false;

      const elapsedText = formatProcessDurationId((Date.now() - stepStartedAt) / 1000);
      set((state) => {
        const nonSfx = state.audioClips.filter((a) => a.track !== "sfx");
        return {
          isGeneratingVisualSfx: false,
          processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
          visualSfxProgress: null,
          sfxPack: pack.length > 0 ? pack : state.sfxPack,
          visualCues: res.visualCues,
          audioClips: [...nonSfx, ...res.sfxClips],
          selectedVisualId: res.visualCues[0]?.id ?? null,
          selectedVisualIds: res.visualCues[0]?.id ? [res.visualCues[0].id] : [],
          selectedClipId: null,
          selectedAudioClipId: null,
          selectedTextClipId: null,
          selectedSubtitleId: null,
          previewMode: "timeline",
          notifications: appendNotification(
            state.notifications,
            "success",
            `Auto Visual & SFX selesai! ${res.visualCues.length} gambar & ${res.sfxClips.length} SFX (${res.modelUsed}) • Waktu: ${elapsedText}.`
          ),
        };
      });
      void get().refreshCacheSize();
      return true;
    } catch (err) {
      if (get().processEpoch !== runEpoch) return false;
      const elapsedText = formatProcessDurationId((Date.now() - stepStartedAt) / 1000);
      const errText = String(err);
      const isCancelled = errText.toLowerCase().includes("dibatalkan");
      set((state) => ({
        isGeneratingVisualSfx: false,
        processStartedAt: state.isRunningFullAutoEdit ? state.processStartedAt : null,
        visualSfxProgress: null,
        notifications: appendNotification(
          state.notifications,
          isCancelled ? "info" : "error",
          isCancelled
            ? `Auto Visual & SFX dibatalkan (${elapsedText}).`
            : `Gagal Auto Visual & SFX (${elapsedText}): ${errText}`
        ),
      }));
      return false;
    }
  },

  addVisualCueAtPlayhead: async (localPath, keyword = "Gambar Referensi") => {
    if (get().lockedTracks.visual) return;
    get().pushUndoSnapshot();
    const state = get();
    const maxDur = Math.max(
      10,
      getEffectiveMasterDuration(state.masterAudio, state.audioClips, state.timelineClips)
    );
    const s = Math.max(0, Math.round(state.currentTime * 1000) / 1000);
    const e = Math.min(maxDur, Math.round((s + 2.4) * 1000) / 1000);
    const resolvedPath = localPath ?? "";
    const id = crypto.randomUUID ? crypto.randomUUID() : `vis_${Date.now()}`;
    const item: VisualOverlayCue = {
      id,
      keyword,
      query: keyword,
      timelineStart: s,
      timelineEnd: Math.max(s + 0.6, e),
      xPct: 50,
      yPct: 37,
      widthPct: 76,
      animMode: "pop",
      sfxType: "pop",
      sfxClipId: null,
      activePath: resolvedPath,
      candidates: resolvedPath
        ? [
            {
              id: `cand_${Date.now()}`,
              title: keyword,
              imageUrl: "",
              localPath: resolvedPath,
              sourceName: "Lokal",
              width: 800,
              height: 800,
            },
          ]
        : [],
    };
    set((prev) => ({
      visualCues: [...prev.visualCues, item],
      selectedVisualId: item.id,
      selectedVisualIds: [item.id],
      selectedClipId: null,
      selectedAudioClipId: null,
      selectedTextClipId: null,
      selectedSubtitleId: null,
      previewMode: "timeline",
    }));
    if (resolvedPath) {
      await get().changeVisualSfxType(id, "pop");
    }
  },

  addManualVisualCueWithSearch: async (keyword) => {
    if (get().lockedTracks.visual) {
      return { ok: false, count: 0, error: "Track Gambar sedang dikunci." };
    }
    const trimmed = keyword.trim();
    if (!trimmed) {
      return { ok: false, count: 0, error: "Masukkan kata kunci gambar terlebih dahulu." };
    }
    const state = get();
    const maxDur = Math.max(
      10,
      getEffectiveMasterDuration(state.masterAudio, state.audioClips, state.timelineClips)
    );
    const s = Math.max(0, Math.round(state.currentTime * 1000) / 1000);
    const e = Math.min(maxDur, Math.round((s + 2.4) * 1000) / 1000);

    let candidates: VisualCandidate[] = [];
    let searchErr: string | undefined;
    try {
      candidates = await searchVisualCandidates(
        trimmed,
        9,
        state.pexelsApiKey,
        state.unsplashAccessKey
      );
    } catch (err) {
      searchErr = String(err);
    }

    get().pushUndoSnapshot();
    const id = crypto.randomUUID ? crypto.randomUUID() : `vis_${Date.now()}`;
    const activePath = candidates[0]?.localPath ?? "";
    const item: VisualOverlayCue = {
      id,
      keyword: trimmed,
      query: trimmed,
      timelineStart: s,
      timelineEnd: Math.max(s + 0.6, e),
      xPct: 50,
      yPct: 37,
      widthPct: 76,
      animMode: "pop",
      sfxType: activePath ? "pop" : "none",
      sfxClipId: null,
      activePath,
      candidates,
    };

    set((prev) => ({
      visualCues: [...prev.visualCues, item],
      selectedVisualId: item.id,
      selectedVisualIds: [item.id],
      selectedClipId: null,
      selectedAudioClipId: null,
      selectedTextClipId: null,
      selectedSubtitleId: null,
      previewMode: "timeline",
      notifications: appendNotification(
        prev.notifications,
        searchErr ? "error" : candidates.length > 0 ? "success" : "info",
        searchErr
          ? `Overlay "${trimmed}" ditambahkan, namun pencarian gambar gagal: ${searchErr}`
          : candidates.length > 0
            ? `Overlay "${trimmed}" ditambahkan dengan ${candidates.length} kandidat gambar.`
            : `Overlay "${trimmed}" ditambahkan, namun tidak ditemukan kandidat online — silakan ubah kata kunci atau pilih file komputer.`
      ),
    }));

    if (activePath) {
      await get().changeVisualSfxType(id, "pop");
      void get().refreshCacheSize();
    }

    return {
      ok: !searchErr && candidates.length > 0,
      count: candidates.length,
      error: searchErr,
    };
  },

  searchAndUpdateVisualCandidates: async (visualId, query) => {
    if (get().lockedTracks.visual) {
      return { ok: false, count: 0, error: "Track Gambar sedang dikunci." };
    }
    const trimmed = query.trim();
    if (!trimmed) {
      return { ok: false, count: 0, error: "Kata kunci pencarian tidak boleh kosong." };
    }
    const st = get();
    set((state) => ({
      visualCues: state.visualCues.map((v) =>
        v.id === visualId
          ? {
              ...v,
              query: trimmed,
              keyword:
                !v.keyword.trim() ||
                v.keyword === "Referensi" ||
                v.keyword === "Gambar Referensi"
                  ? trimmed
                  : v.keyword,
            }
          : v
      ),
    }));

    try {
      const candidates = await searchVisualCandidates(
        trimmed,
        9,
        st.pexelsApiKey,
        st.unsplashAccessKey
      );
      if (candidates.length === 0) {
        return {
          ok: false,
          count: 0,
          error: "Tidak ada gambar cocok ditemukan. Coba kata kunci lebih umum.",
        };
      }
      get().pushUndoSnapshot();
      set((state) => ({
        visualCues: state.visualCues.map((v) =>
          v.id === visualId
            ? {
                ...v,
                query: trimmed,
                keyword:
                  !v.keyword.trim() ||
                  v.keyword === "Referensi" ||
                  v.keyword === "Gambar Referensi"
                    ? trimmed
                    : v.keyword,
                candidates,
                activePath: candidates[0].localPath,
              }
            : v
        ),
      }));
      void get().refreshCacheSize();
      return { ok: true, count: candidates.length };
    } catch (err) {
      const errText = String(err);
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Pencarian gambar gagal: ${errText}`
        ),
      }));
      return { ok: false, count: 0, error: errText };
    }
  },

  changeVisualSfxType: async (visualId, sfxType) => {
    if (get().lockedTracks.visual) return;
    const target = get().visualCues.find((v) => v.id === visualId);
    if (!target) return;

    let pack = get().sfxPack;
    if (sfxType !== "none" && pack.length === 0) {
      try {
        pack = await getSfxPack();
        set({ sfxPack: pack });
      } catch {
        pack = [];
      }
    }

    get().pushUndoSnapshot();
    const sfxItem = pack.find((p) => p.sfxType === sfxType) ?? null;

    set((state) => {
      const cleanedAudio = target.sfxClipId
        ? state.audioClips.filter((a) => a.id !== target.sfxClipId)
        : state.audioClips;
      let nextSfxId: string | null = null;
      let nextAudio = cleanedAudio;

      if (sfxType !== "none" && sfxItem) {
        nextSfxId = crypto.randomUUID ? crypto.randomUUID() : `sfx_${Date.now()}`;
        const clip: AudioTimelineClip = {
          id: nextSfxId,
          track: "sfx",
          name: `${sfxItem.label} • ${target.keyword}`,
          path: sfxItem.path,
          sourceStart: 0,
          duration: sfxItem.duration,
          maxDuration: sfxItem.duration,
          timelineStart: target.timelineStart,
          timelineEnd: Math.round((target.timelineStart + sfxItem.duration) * 1000) / 1000,
          volume: 0.90,
          muted: false,
          waveformPeaks: sfxItem.waveformPeaks,
        };
        nextAudio = [...cleanedAudio, clip];
      }

      return {
        audioClips: nextAudio,
        visualCues: state.visualCues.map((v) =>
          v.id === visualId ? { ...v, sfxType, sfxClipId: nextSfxId } : v
        ),
      };
    });
  },

  updateVisualCue: (id, patch, recordHistory = true) => {
    if (get().lockedTracks.visual) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => ({
      visualCues: state.visualCues.map((v) => (v.id === id ? { ...v, ...patch } : v)),
    }));
  },

  moveVisualCue: (id, newStart, recordHistory = true) => {
    if (get().lockedTracks.visual) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => {
      const maxDur = Math.max(
        10,
        getEffectiveMasterDuration(state.masterAudio, state.audioClips, state.timelineClips)
      );
      let linkedId: string | null = null;
      let nextStartVal = 0;
      const nextVisuals = state.visualCues.map((v) => {
        if (v.id !== id) return v;
        const dur = Math.max(0.6, v.timelineEnd - v.timelineStart);
        const s = Math.max(0, Math.min(maxDur - dur, Math.round(newStart * 1000) / 1000));
        linkedId = v.sfxClipId ?? null;
        nextStartVal = s;
        return {
          ...v,
          timelineStart: s,
          timelineEnd: Math.round((s + dur) * 1000) / 1000,
        };
      });
      const nextAudio = linkedId
        ? state.audioClips.map((a) =>
            a.id === linkedId
              ? {
                  ...a,
                  timelineStart: nextStartVal,
                  timelineEnd: Math.round((nextStartVal + a.duration) * 1000) / 1000,
                }
              : a
          )
        : state.audioClips;
      return { visualCues: nextVisuals, audioClips: nextAudio };
    });
  },

  trimVisualCue: (id, side, newBoundary, recordHistory = true) => {
    if (get().lockedTracks.visual) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => {
      const maxDur = Math.max(
        10,
        getEffectiveMasterDuration(state.masterAudio, state.audioClips, state.timelineClips)
      );
      return {
        visualCues: state.visualCues.map((v) => {
          if (v.id !== id) return v;
          if (side === "left") {
            const s = Math.max(0, Math.min(v.timelineEnd - 0.5, Math.round(newBoundary * 1000) / 1000));
            return { ...v, timelineStart: s };
          }
          const e = Math.max(v.timelineStart + 0.5, Math.min(maxDur, Math.round(newBoundary * 1000) / 1000));
          return { ...v, timelineEnd: e };
        }),
      };
    });
  },

  deleteVisualCue: (id) => {
    if (get().lockedTracks.visual) return;
    get().pushUndoSnapshot();
    set((state) => {
      const target = state.visualCues.find((v) => v.id === id);
      const nextAudio = target?.sfxClipId
        ? state.audioClips.filter((a) => a.id !== target.sfxClipId)
        : state.audioClips;
      return {
        audioClips: nextAudio,
        visualCues: state.visualCues.filter((v) => v.id !== id),
        selectedVisualId: state.selectedVisualId === id ? null : state.selectedVisualId,
      };
    });
  },

  clearVisualCues: () => {
    if (get().lockedTracks.visual || get().visualCues.length === 0) return;
    get().pushUndoSnapshot();
    set((state) => ({
      visualCues: [],
      audioClips: state.audioClips.filter((a) => a.track !== "sfx"),
      selectedVisualId: null,
    }));
  },

  reorderClips: (fromIndex, toIndex) => {
    if (get().lockedTracks.video) return;
    const clips = [...get().timelineClips];
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= clips.length ||
      toIndex >= clips.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    get().pushUndoSnapshot();
    const [moved] = clips.splice(fromIndex, 1);
    clips.splice(toIndex, 0, moved);
    const audioDur = getEffectiveMasterDuration(
      get().masterAudio,
      get().audioClips,
      clips
    );
    const synced = recalculateTimeline(clips, audioDur, get().autoSyncAudioLock);
    set({ timelineClips: synced });
  },

  deleteClip: (clipId) => {
    if (get().lockedTracks.video) return;
    get().pushUndoSnapshot();
    const remaining = get().timelineClips.filter((c) => c.id !== clipId);
    const audioDur = getEffectiveMasterDuration(
      get().masterAudio,
      get().audioClips,
      remaining
    );
    const synced = recalculateTimeline(remaining, audioDur, get().autoSyncAudioLock);
    set((state) => ({
      timelineClips: synced,
      selectedClipId:
        state.selectedClipId === clipId ? synced[0]?.id ?? null : state.selectedClipId,
    }));
  },

  duplicateClip: (clipId) => {
    if (get().lockedTracks.video) return;
    const clips = get().timelineClips;
    const idx = clips.findIndex((c) => c.id === clipId);
    if (idx === -1) return;
    get().pushUndoSnapshot();
    const src = clips[idx];
    const copy: TimelineClip = {
      ...src,
      id: crypto.randomUUID ? crypto.randomUUID() : `${src.id}_dup_${Date.now()}`,
      role: src.role === "HOOK" ? "BODY" : src.role,
    };
    const next = [...clips];
    next.splice(idx + 1, 0, copy);
    const audioDur = getEffectiveMasterDuration(
      get().masterAudio,
      get().audioClips,
      next
    );
    const synced = recalculateTimeline(next, audioDur, get().autoSyncAudioLock);
    set({
      timelineClips: synced,
      selectedClipId: copy.id,
    });
  },

  updateClipDuration: (clipId, newDuration, recordHistory = true) => {
    if (get().lockedTracks.video) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    const clips = get().timelineClips.map((c) => {
      if (c.id !== clipId) return c;
      const clamped = Math.max(0.6, Math.min(c.maxDuration + 1.0, newDuration));
      return { ...c, duration: clamped };
    });
    const audioDur = getEffectiveMasterDuration(
      get().masterAudio,
      get().audioClips,
      clips
    );
    const synced = recalculateTimeline(clips, audioDur, get().autoSyncAudioLock);
    set({ timelineClips: synced });
  },

  leftTrimVideoClip: (clipId, newSourceStart, newDuration, recordHistory = true) => {
    if (get().lockedTracks.video) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    const rawVideos = get().rawVideos;
    const clips = get().timelineClips.map((c) => {
      if (c.id !== clipId) return c;
      const parent = rawVideos.find((v) => v.id === c.videoId);
      const totalRawDur = parent?.duration ?? c.sourceStart + c.maxDuration;
      const safeStart = Math.max(0, Math.min(totalRawDur - 0.6, newSourceStart));
      const maxTail = Math.max(0.6, totalRawDur - safeStart);
      const safeDur = Math.max(0.6, Math.min(maxTail, newDuration));
      return {
        ...c,
        sourceStart: Math.round(safeStart * 1000) / 1000,
        duration: Math.round(safeDur * 1000) / 1000,
        maxDuration: Math.round(maxTail * 1000) / 1000,
      };
    });
    const audioDur = getEffectiveMasterDuration(
      get().masterAudio,
      get().audioClips,
      clips
    );
    const synced = recalculateTimeline(clips, audioDur, get().autoSyncAudioLock);
    set({ timelineClips: synced });
  },

  updateClipProps: (clipId, patch, recordHistory = true) => {
    if (get().lockedTracks.video) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    const { autoSyncAudioLock, masterAudio, audioClips } = get();
    const updated = get().timelineClips.map((c) => {
      if (c.id !== clipId) return c;
      const prevSpeed = c.speed ?? 1;
      const nextSpeed =
        patch.speed !== undefined
          ? Math.max(0.5, Math.min(2.0, patch.speed))
          : prevSpeed;
      let nextDur = c.duration;
      if (patch.speed !== undefined && !autoSyncAudioLock && nextSpeed !== prevSpeed) {
        const sourceLen = c.duration * prevSpeed;
        nextDur = Math.max(0.5, Math.round((sourceLen / nextSpeed) * 1000) / 1000);
      }
      return {
        ...c,
        ...patch,
        speed: nextSpeed,
        duration: nextDur,
      };
    });
    const audioDur = getEffectiveMasterDuration(masterAudio, audioClips, updated);
    const synced = recalculateTimeline(updated, audioDur, autoSyncAudioLock);
    set({ timelineClips: synced });
  },

  addTextClip: (text = "Teks Baru", startSec) => {
    get().pushUndoSnapshot();
    const state = get();
    const maxDur = Math.max(
      10,
      getEffectiveMasterDuration(state.masterAudio, state.audioClips, state.timelineClips)
    );
    const s = Math.max(
      0,
      Math.round((startSec ?? state.currentTime) * 1000) / 1000
    );
    const e = Math.min(maxDur, Math.round((s + 3.0) * 1000) / 1000);
    const item: TextOverlayClip = {
      id: crypto.randomUUID ? crypto.randomUUID() : `txt_${Date.now()}`,
      text,
      timelineStart: s,
      timelineEnd: Math.max(s + 0.8, e),
      xPct: 50,
      yPct: 72,
      fontSize: 44,
      color: "#ffffff",
      bgStyle: "pill",
      fontFamily: "Arial",
      bold: true,
      italic: false,
      uppercase: false,
      bgColor: "#000000",
      bgOpacity: 0.72,
      outlineWidth: 4,
      letterSpacing: 0,
    };
    set((prev) => ({
      textClips: [...prev.textClips, item],
      selectedTextClipId: item.id,
      selectedClipId: null,
      selectedAudioClipId: null,
      previewMode: "timeline",
    }));
  },

  updateTextClip: (id, patch, recordHistory = true) => {
    if (get().lockedTracks.text) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => ({
      textClips: state.textClips.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
  },

  moveTextClip: (id, newStart, recordHistory = true) => {
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    const safeStart = Math.max(0, Math.round(newStart * 1000) / 1000);
    set((state) => ({
      textClips: state.textClips.map((t) => {
        if (t.id !== id) return t;
        const dur = Math.max(0.5, t.timelineEnd - t.timelineStart);
        return {
          ...t,
          timelineStart: safeStart,
          timelineEnd: Math.round((safeStart + dur) * 1000) / 1000,
        };
      }),
    }));
  },

  trimTextClip: (id, side, newBoundary, recordHistory = true) => {
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => ({
      textClips: state.textClips.map((t) => {
        if (t.id !== id) return t;
        if (side === "left") {
          const nextStart = Math.max(
            0,
            Math.min(t.timelineEnd - 0.5, Math.round(newBoundary * 1000) / 1000)
          );
          return { ...t, timelineStart: nextStart };
        }
        const nextEnd = Math.max(
          t.timelineStart + 0.5,
          Math.round(newBoundary * 1000) / 1000
        );
        return { ...t, timelineEnd: nextEnd };
      }),
    }));
  },

  deleteTextClip: (id) => {
    if (get().lockedTracks.text) return;
    get().pushUndoSnapshot();
    set((state) => ({
      textClips: state.textClips.filter((t) => t.id !== id),
      selectedTextClipId:
        state.selectedTextClipId === id ? null : state.selectedTextClipId,
    }));
  },

  slipClipSourceStart: (clipId, newSourceStart, recordHistory = true) => {
    if (get().lockedTracks.video) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    const rawVideos = get().rawVideos;
    set((state) => ({
      timelineClips: state.timelineClips.map((c) => {
        if (c.id !== clipId) return c;
        const parent = rawVideos.find((v) => v.id === c.videoId);
        const totalRawDur =
          parent?.duration ??
          (c.sourceDuration && c.sourceDuration > 0.1
            ? c.sourceDuration
            : c.sourceStart + c.maxDuration);
        const maxStart = Math.max(0, totalRawDur - c.duration);
        const clamped = Math.max(0, Math.min(maxStart, newSourceStart));
        const roundedStart = Math.round(clamped * 1000) / 1000;
        const remainingTail = Math.max(c.duration, Math.round((totalRawDur - roundedStart) * 1000) / 1000);
        return {
          ...c,
          sourceStart: roundedStart,
          maxDuration: remainingTail,
        };
      }),
    }));
  },

  updateClipRole: (clipId, role) => {
    if (get().lockedTracks.video) return;
    get().pushUndoSnapshot();
    set((state) => ({
      timelineClips: state.timelineClips.map((c) =>
        c.id === clipId ? { ...c, role } : c
      ),
    }));
  },

  replaceClipWithCandidate: (clipId, candidate) => {
    if (get().lockedTracks.video) return;
    get().pushUndoSnapshot();
    const next = get().timelineClips.map((c) => {
      if (c.id !== clipId) return c;
      return {
        ...c,
        videoId: candidate.videoId,
        videoName: candidate.videoName,
        sourcePath: candidate.sourcePath,
        thumbnailPath: candidate.thumbnailPath,
        label: candidate.shortTag,
        actionDescription: candidate.actionDescription,
        visualScore: candidate.visualScore,
        hookPotential: candidate.hookPotential,
        energyScore: candidate.energyScore,
        clipScore: candidate.clipScore,
        signalTags: candidate.signalTags,
        vibeTag: candidate.vibeTag,
        sourceStart: candidate.sourceStart,
        maxDuration: Math.max(candidate.maxDuration, c.duration),
      };
    });
    const audioDur = getEffectiveMasterDuration(
      get().masterAudio,
      get().audioClips,
      next
    );
    const synced = recalculateTimeline(next, audioDur, get().autoSyncAudioLock);
    set({
      timelineClips: synced,
      replaceTargetClipId: null,
    });
  },

  shuffleBodyClips: () => {
    if (get().lockedTracks.video) return;
    const clips = [...get().timelineClips];
    if (clips.length < 3) return;
    get().pushUndoSnapshot();

    const hook = clips[0];
    const outro = clips[clips.length - 1];
    const pool = clips.slice(1, -1);

    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    const peaks = get().masterAudio?.waveformPeaks ?? [];
    const avgPeak =
      peaks.length > 0 ? peaks.reduce((a, b) => a + b, 0) / peaks.length : 0.5;
    const totalMid = pool.length;
    const ordered: typeof pool = [];
    let prevVideoId = hook.videoId;

    for (let slotIdx = 0; slotIdx < totalMid; slotIdx++) {
      let targetEnergy = 6.0;
      if (peaks.length > 0) {
        const pIdx = Math.min(
          peaks.length - 1,
          Math.floor(((slotIdx + 1) / (totalMid + 2)) * peaks.length)
        );
        const rel = peaks[pIdx] / Math.max(0.15, avgPeak);
        targetEnergy = Math.min(9.5, Math.max(2.8, 5.5 * rel));
      }

      let bestIdx = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i];
        const energy = cand.energyScore ?? cand.visualScore * 0.85;
        const lunaQuality = (cand.clipScore ?? cand.visualScore * 10) * 0.14;
        const vibeFit = 10 - Math.abs(energy - targetEnergy) * 1.1;
        const samePenalty = cand.videoId === prevVideoId ? -12 : 2.5;
        const jitter = (Math.random() - 0.5) * 1.4;
        const s = vibeFit + lunaQuality + samePenalty + jitter;
        if (s > bestScore) {
          bestScore = s;
          bestIdx = i;
        }
      }
      const picked = pool.splice(bestIdx, 1)[0];
      ordered.push(picked);
      prevVideoId = picked.videoId;
    }

    const combined = [hook, ...ordered, outro];
    const audioDur = getEffectiveMasterDuration(
      get().masterAudio,
      get().audioClips,
      combined
    );
    const synced = recalculateTimeline(combined, audioDur, get().autoSyncAudioLock);
    set({
      timelineClips: synced,
    });
  },

  splitClipAtPlayhead: () => {
    const {
      timelineClips,
      audioClips,
      selectedAudioClipId,
      currentTime,
      masterAudio,
      autoSyncAudioLock,
      lockedTracks,
    } = get();

    const targetAudioIdx = selectedAudioClipId
      ? audioClips.findIndex(
          (a) =>
            !lockedTracks[a.track] &&
            a.id === selectedAudioClipId &&
            currentTime > a.timelineStart + 0.35 &&
            currentTime < a.timelineEnd - 0.35
        )
      : -1;

    if (targetAudioIdx !== -1) {
      get().pushUndoSnapshot();
      const target = audioClips[targetAudioIdx];
      const leftDur = Math.round((currentTime - target.timelineStart) * 1000) / 1000;
      const rightDur = Math.round((target.timelineEnd - currentTime) * 1000) / 1000;
      const leftClip: AudioTimelineClip = {
        ...target,
        duration: leftDur,
        timelineEnd: Math.round((target.timelineStart + leftDur) * 1000) / 1000,
      };
      const rightClip: AudioTimelineClip = {
        ...target,
        id: crypto.randomUUID ? crypto.randomUUID() : `${target.id}_sp_${Date.now()}`,
        sourceStart: Math.round((target.sourceStart + leftDur) * 1000) / 1000,
        duration: rightDur,
        timelineStart: Math.round(currentTime * 1000) / 1000,
        timelineEnd: Math.round((currentTime + rightDur) * 1000) / 1000,
      };
      const nextAudio = [...audioClips];
      nextAudio.splice(targetAudioIdx, 1, leftClip, rightClip);
      set({
        audioClips: nextAudio,
        selectedAudioClipId: rightClip.id,
      });
      return;
    }

    const idx = !lockedTracks.video
      ? timelineClips.findIndex(
          (c) => currentTime > c.timelineStart + 0.45 && currentTime < c.timelineEnd - 0.45
        )
      : -1;
    if (idx !== -1) {
      get().pushUndoSnapshot();
      const target = timelineClips[idx];
      const leftDur = Math.round((currentTime - target.timelineStart) * 1000) / 1000;
      const rightDur = Math.round((target.timelineEnd - currentTime) * 1000) / 1000;

      const leftClip: TimelineClip = {
        ...target,
        duration: leftDur,
        maxDuration: Math.max(target.maxDuration, leftDur),
      };
      const rightClip: TimelineClip = {
        ...target,
        id: crypto.randomUUID ? crypto.randomUUID() : `${target.id}_split_${Date.now()}`,
        role: target.role === "HOOK" ? "BODY" : target.role,
        sourceStart: Math.round((target.sourceStart + leftDur) * 1000) / 1000,
        duration: rightDur,
        maxDuration: Math.max(0.6, target.maxDuration - leftDur),
      };

      const updated = [...timelineClips];
      updated.splice(idx, 1, leftClip, rightClip);
      const synced = recalculateTimeline(
        updated,
        getEffectiveMasterDuration(masterAudio, audioClips, updated),
        autoSyncAudioLock
      );
      set({
        timelineClips: synced,
        selectedClipId: rightClip.id,
      });
      return;
    }

    const anyAudioIdx = audioClips.findIndex(
      (a) =>
        !lockedTracks[a.track] &&
        currentTime > a.timelineStart + 0.35 &&
        currentTime < a.timelineEnd - 0.35
    );
    if (anyAudioIdx !== -1) {
      get().pushUndoSnapshot();
      const target = audioClips[anyAudioIdx];
      const leftDur = Math.round((currentTime - target.timelineStart) * 1000) / 1000;
      const rightDur = Math.round((target.timelineEnd - currentTime) * 1000) / 1000;
      const leftClip: AudioTimelineClip = {
        ...target,
        duration: leftDur,
        timelineEnd: Math.round((target.timelineStart + leftDur) * 1000) / 1000,
      };
      const rightClip: AudioTimelineClip = {
        ...target,
        id: crypto.randomUUID ? crypto.randomUUID() : `${target.id}_sp_${Date.now()}`,
        sourceStart: Math.round((target.sourceStart + leftDur) * 1000) / 1000,
        duration: rightDur,
        timelineStart: Math.round(currentTime * 1000) / 1000,
        timelineEnd: Math.round((currentTime + rightDur) * 1000) / 1000,
      };
      const nextAudio = [...audioClips];
      nextAudio.splice(anyAudioIdx, 1, leftClip, rightClip);
      set({
        audioClips: nextAudio,
        selectedAudioClipId: rightClip.id,
        selectedClipId: null,
      });
      return;
    }
  },

  splitSpecificClipAt: (kind, clipId, splitTime) => {
    const { timelineClips, audioClips, masterAudio, autoSyncAudioLock, lockedTracks } = get();
    if (kind === "audio") {
      const idx = audioClips.findIndex((a) => a.id === clipId);
      if (idx === -1) return;
      const target = audioClips[idx];
      if (lockedTracks[target.track]) return;
      if (splitTime <= target.timelineStart + 0.35 || splitTime >= target.timelineEnd - 0.35) {
        return;
      }
      get().pushUndoSnapshot();
      const leftDur = Math.round((splitTime - target.timelineStart) * 1000) / 1000;
      const rightDur = Math.round((target.timelineEnd - splitTime) * 1000) / 1000;
      const leftClip: AudioTimelineClip = {
        ...target,
        duration: leftDur,
        timelineEnd: Math.round((target.timelineStart + leftDur) * 1000) / 1000,
      };
      const rightClip: AudioTimelineClip = {
        ...target,
        id: crypto.randomUUID ? crypto.randomUUID() : `${target.id}_sp_${Date.now()}`,
        sourceStart: Math.round((target.sourceStart + leftDur) * 1000) / 1000,
        duration: rightDur,
        timelineStart: Math.round(splitTime * 1000) / 1000,
        timelineEnd: Math.round((splitTime + rightDur) * 1000) / 1000,
      };
      const nextAudio = [...audioClips];
      nextAudio.splice(idx, 1, leftClip, rightClip);
      set({
        audioClips: nextAudio,
        selectedAudioClipId: rightClip.id,
        selectedClipId: null,
      });
      return;
    }

    if (lockedTracks.video) return;
    const idx = timelineClips.findIndex((c) => c.id === clipId);
    if (idx === -1) return;
    const target = timelineClips[idx];
    if (splitTime <= target.timelineStart + 0.45 || splitTime >= target.timelineEnd - 0.45) {
      return;
    }
    get().pushUndoSnapshot();
    const leftDur = Math.round((splitTime - target.timelineStart) * 1000) / 1000;
    const rightDur = Math.round((target.timelineEnd - splitTime) * 1000) / 1000;
    const leftClip: TimelineClip = {
      ...target,
      duration: leftDur,
      maxDuration: Math.max(target.maxDuration, leftDur),
    };
    const rightClip: TimelineClip = {
      ...target,
      id: crypto.randomUUID ? crypto.randomUUID() : `${target.id}_split_${Date.now()}`,
      role: target.role === "HOOK" ? "BODY" : target.role,
      sourceStart: Math.round((target.sourceStart + leftDur) * 1000) / 1000,
      duration: rightDur,
      maxDuration: Math.max(0.6, target.maxDuration - leftDur),
    };
    const updated = [...timelineClips];
    updated.splice(idx, 1, leftClip, rightClip);
    const synced = recalculateTimeline(
      updated,
      getEffectiveMasterDuration(masterAudio, audioClips, updated),
      autoSyncAudioLock
    );
    set({
      timelineClips: synced,
      selectedClipId: rightClip.id,
      selectedAudioClipId: null,
    });
  },

  trimClipSideToPlayhead: (side) => {
    const {
      timelineClips,
      audioClips,
      selectedClipId,
      selectedAudioClipId,
      currentTime,
      masterAudio,
      autoSyncAudioLock,
      lockedTracks,
    } = get();

    const targetAudio =
      (selectedAudioClipId
        ? audioClips.find(
            (a) =>
              !lockedTracks[a.track] &&
              a.id === selectedAudioClipId &&
              currentTime > a.timelineStart + 0.25 &&
              currentTime < a.timelineEnd - 0.25
          )
        : null) ??
      audioClips.find(
        (a) =>
          !lockedTracks[a.track] &&
          currentTime > a.timelineStart + 0.25 &&
          currentTime < a.timelineEnd - 0.25
      );

    if (targetAudio && selectedAudioClipId) {
      get().trimAudioClip(targetAudio.id, side, currentTime, true);
      return;
    }

    const targetVideo = !lockedTracks.video
      ? (selectedClipId
          ? timelineClips.find(
              (c) =>
                c.id === selectedClipId &&
                currentTime > c.timelineStart + 0.35 &&
                currentTime < c.timelineEnd - 0.35
            )
          : null) ??
        timelineClips.find(
          (c) => currentTime > c.timelineStart + 0.35 && currentTime < c.timelineEnd - 0.35
        )
      : null;

    if (targetVideo) {
      get().pushUndoSnapshot();
      const updated = timelineClips.map((c) => {
        if (c.id !== targetVideo.id) return c;
        if (side === "left") {
          const cutDelta = Math.round((currentTime - c.timelineStart) * 1000) / 1000;
          const nextDur = Math.max(0.6, Math.round((c.timelineEnd - currentTime) * 1000) / 1000);
          return {
            ...c,
            sourceStart: Math.round((c.sourceStart + cutDelta) * 1000) / 1000,
            duration: nextDur,
            maxDuration: Math.max(0.6, c.maxDuration - cutDelta),
          };
        }
        const nextDur = Math.max(0.6, Math.round((currentTime - c.timelineStart) * 1000) / 1000);
        return {
          ...c,
          duration: nextDur,
          maxDuration: Math.max(c.maxDuration, nextDur),
        };
      });
      const synced = recalculateTimeline(
        updated,
        getEffectiveMasterDuration(masterAudio, audioClips, updated),
        autoSyncAudioLock
      );
      set({
        timelineClips: synced,
        selectedClipId: targetVideo.id,
      });
      return;
    }

    if (targetAudio) {
      get().trimAudioClip(targetAudio.id, side, currentTime, true);
    }
  },

  deleteSelectedClip: () => {
    const state = get();
    const locked = state.lockedTracks;
    const videoSet = locked.video ? new Set<string>() : new Set(state.selectedClipIds);
    if (!locked.video && state.selectedClipId) videoSet.add(state.selectedClipId);
    const audioSet = new Set<string>();
    const addAudioIfUnlocked = (id: string | null) => {
      if (!id) return;
      const ac = state.audioClips.find((a) => a.id === id);
      if (ac && !locked[ac.track]) {
        audioSet.add(id);
      }
    };
    state.selectedAudioClipIds.forEach(addAudioIfUnlocked);
    addAudioIfUnlocked(state.selectedAudioClipId);
    const visualSet = locked.visual ? new Set<string>() : new Set(state.selectedVisualIds);
    if (!locked.visual && state.selectedVisualId) visualSet.add(state.selectedVisualId);
    const textSet = locked.text ? new Set<string>() : new Set(state.selectedTextClipIds);
    if (!locked.text && state.selectedTextClipId) textSet.add(state.selectedTextClipId);
    const subSet = locked.subtitle ? new Set<string>() : new Set(state.selectedSubtitleIds);
    if (!locked.subtitle && state.selectedSubtitleId) subSet.add(state.selectedSubtitleId);

    const total = videoSet.size + audioSet.size + visualSet.size + textSet.size + subSet.size;
    if (total === 0) return;

    if (total === 1) {
      if (videoSet.size === 1) {
        get().deleteClip(Array.from(videoSet)[0]);
        return;
      }
      if (audioSet.size === 1) {
        get().deleteAudioClip(Array.from(audioSet)[0]);
        return;
      }
      if (visualSet.size === 1) {
        get().deleteVisualCue(Array.from(visualSet)[0]);
        return;
      }
      if (textSet.size === 1) {
        get().deleteTextClip(Array.from(textSet)[0]);
        return;
      }
      if (subSet.size === 1) {
        get().deleteSubtitleCue(Array.from(subSet)[0]);
        return;
      }
    }

    get().pushUndoSnapshot();
    const linkedSfxToDelete = new Set<string>();
    if (!locked.sfx) {
      for (const vc of state.visualCues) {
        if (visualSet.has(vc.id) && vc.sfxClipId) {
          linkedSfxToDelete.add(vc.sfxClipId);
        }
      }
    }

    const nextAudioClips = state.audioClips.filter(
      (a) => !audioSet.has(a.id) && !linkedSfxToDelete.has(a.id)
    );
    const deletedMasterAudio = state.audioClips.some(
      (a) => a.track === "master" && audioSet.has(a.id)
    );
    const remainingVideos = state.timelineClips.filter((c) => !videoSet.has(c.id));
    const syncedVideos =
      videoSet.size > 0 || (deletedMasterAudio && state.autoSyncAudioLock && !locked.video)
        ? recalculateTimeline(
            remainingVideos,
            getEffectiveMasterDuration(state.masterAudio, nextAudioClips, remainingVideos),
            state.autoSyncAudioLock
          )
        : state.timelineClips;
    const nextTotalDur = getTimelineTotalDuration(
      state.masterAudio,
      nextAudioClips,
      syncedVideos
    );

    set((s) => ({
      timelineClips: syncedVideos,
      audioClips: nextAudioClips,
      currentTime: nextTotalDur > 0 ? Math.min(s.currentTime, nextTotalDur) : 0,
      visualCues: s.visualCues.filter((v) => !visualSet.has(v.id)),
      textClips: s.textClips.filter((t) => !textSet.has(t.id)),
      subtitleCues: s.subtitleCues.filter((c) => !subSet.has(c.id)),
      selectedClipId: locked.video ? s.selectedClipId : null,
      selectedClipIds: locked.video ? s.selectedClipIds : [],
      selectedAudioClipId: null,
      selectedAudioClipIds: [],
      selectedVisualId: locked.visual ? s.selectedVisualId : null,
      selectedVisualIds: locked.visual ? s.selectedVisualIds : [],
      selectedTextClipId: locked.text ? s.selectedTextClipId : null,
      selectedTextClipIds: locked.text ? s.selectedTextClipIds : [],
      selectedSubtitleId: locked.subtitle ? s.selectedSubtitleId : null,
      selectedSubtitleIds: locked.subtitle ? s.selectedSubtitleIds : [],
    }));
  },

  clearTimeline: () => {
    const {
      timelineClips,
      visualCues,
      textClips,
      subtitleCues,
      audioClips,
      lockedTracks,
    } = get();
    const hasAnyContent =
      timelineClips.length > 0 ||
      visualCues.length > 0 ||
      textClips.length > 0 ||
      subtitleCues.length > 0 ||
      audioClips.length > 0;
    if (!hasAnyContent) {
      return;
    }
    const hasClearable =
      (!lockedTracks.video && timelineClips.length > 0) ||
      (!lockedTracks.visual && visualCues.length > 0) ||
      (!lockedTracks.text && textClips.length > 0) ||
      (!lockedTracks.subtitle && subtitleCues.length > 0) ||
      audioClips.some((a) => !lockedTracks[a.track]);
    if (!hasClearable) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "info",
          "Semua track timeline yang terisi sedang dikunci."
        ),
      }));
      return;
    }

    const keptTrackLabels: string[] = [];
    if (lockedTracks.subtitle && subtitleCues.length > 0) keptTrackLabels.push("Subtitle");
    if (lockedTracks.text && textClips.length > 0) keptTrackLabels.push("Teks");
    if (lockedTracks.visual && visualCues.length > 0) keptTrackLabels.push("Gambar");
    if (lockedTracks.video && timelineClips.length > 0) keptTrackLabels.push("Video");
    if (lockedTracks.master && audioClips.some((a) => a.track === "master")) keptTrackLabels.push("Master");
    if (lockedTracks.bgm && audioClips.some((a) => a.track === "bgm")) keptTrackLabels.push("BGM");
    if (lockedTracks.sfx && audioClips.some((a) => a.track === "sfx")) keptTrackLabels.push("SFX");

    get().pushUndoSnapshot();
    set((state) => {
      const lt = state.lockedTracks;
      const keptAudio = state.audioClips.filter((a) => lt[a.track]);
      const keptAudioIds = new Set(keptAudio.map((a) => a.id));
      return {
        timelineClips: lt.video ? state.timelineClips : [],
        visualCues: lt.visual ? state.visualCues : [],
        textClips: lt.text ? state.textClips : [],
        subtitleCues: lt.subtitle ? state.subtitleCues : [],
        audioClips: keptAudio,
        storylineSummary: lt.video ? state.storylineSummary : "",
        selectedClipId: lt.video ? state.selectedClipId : null,
        selectedClipIds: lt.video ? state.selectedClipIds : [],
        selectedAudioClipId:
          state.selectedAudioClipId && keptAudioIds.has(state.selectedAudioClipId)
            ? state.selectedAudioClipId
            : null,
        selectedAudioClipIds: state.selectedAudioClipIds.filter((id) =>
          keptAudioIds.has(id)
        ),
        selectedVisualId: lt.visual ? state.selectedVisualId : null,
        selectedVisualIds: lt.visual ? state.selectedVisualIds : [],
        selectedTextClipId: lt.text ? state.selectedTextClipId : null,
        selectedTextClipIds: lt.text ? state.selectedTextClipIds : [],
        selectedSubtitleId: lt.subtitle ? state.selectedSubtitleId : null,
        selectedSubtitleIds: lt.subtitle ? state.selectedSubtitleIds : [],
        replaceTargetClipId: null,
        isPlaying: false,
        currentTime: 0,
        notifications:
          keptTrackLabels.length > 0
            ? appendNotification(
                state.notifications,
                "info",
                `Timeline dibersihkan (dikunci: ${keptTrackLabels.join(", ")}).`
              )
            : state.notifications,
      };
    });
  },

  clearProject: () => {
    void clearAutosaveDraft();
    set({
      rawVideos: [],
      selectedRawVideoIds: [],
      lastSelectedRawVideoId: null,
      masterAudio: null,
      bgmLibrary: [],
      audioClips: [],
      timelineClips: [],
      visualCues: [],
      textClips: [],
      subtitleCues: [],
      candidateScenes: [],
      historyPast: [],
      historyFuture: [],
      storylineSummary: "",
      selectedClipId: null,
      selectedClipIds: [],
      selectedAudioClipId: null,
      selectedAudioClipIds: [],
      selectedVisualId: null,
      selectedVisualIds: [],
      selectedTextClipId: null,
      selectedTextClipIds: [],
      selectedSubtitleId: null,
      selectedSubtitleIds: [],
      selectedTransitionClipId: null,
      replaceTargetClipId: null,
      activeRawPreviewId: null,
      previewMode: "timeline",
      isPlaying: false,
      currentTime: 0,
      masterTrackVolume: 1.0,
      masterTrackMuted: false,
      bgmTrackVolume: 0.35,
      bgmTrackMuted: false,
      sfxTrackVolume: 0.80,
      sfxTrackMuted: false,
      lockedTracks: {
        subtitle: false,
        text: false,
        visual: false,
        video: false,
        master: false,
        bgm: false,
        sfx: false,
      },
      lastExportResult: null,
      exportError: null,
      autosaveDraftAvailable: null,
    });
    void get().loadDefaultBgmLibrary();
  },

  runSnapToBeats: async () => {
    const { timelineClips, masterAudio, audioClips } = get();
    if (!masterAudio || timelineClips.length < 2) return;
    if (!masterAudio.beatTimes || masterAudio.beatTimes.length === 0) {
      return;
    }
    const targetDur = getEffectiveMasterDuration(masterAudio, audioClips, timelineClips);
    get().pushUndoSnapshot();
    try {
      const snapped = await snapTimelineToBeats(
        timelineClips,
        masterAudio.beatTimes,
        targetDur > 0.2 ? targetDur : masterAudio.duration
      );
      set({
        timelineClips: snapped,
      });
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal Beat-Sync: ${String(err)}`
        ),
      }));
    }
  },

  moveAudioClip: (clipId, newStart, recordHistory = true) => {
    const target = get().audioClips.find((a) => a.id === clipId);
    if (target && get().lockedTracks[target.track]) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    const safeStart = Math.max(0, Math.round(newStart * 1000) / 1000);
    set((state) => {
      const nextAudio = state.audioClips.map((a) => {
        if (a.id !== clipId) return a;
        return {
          ...a,
          timelineStart: safeStart,
          timelineEnd: Math.round((safeStart + a.duration) * 1000) / 1000,
        };
      });
      const nextClips =
        target?.track === "master"
          ? syncClipsWithAudioIfLocked(state, nextAudio, state.timelineClips)
          : state.timelineClips;
      return {
        audioClips: nextAudio,
        timelineClips: nextClips,
      };
    });
  },

  trimAudioClip: (clipId, side, newBoundary, recordHistory = true) => {
    const target = get().audioClips.find((a) => a.id === clipId);
    if (target && get().lockedTracks[target.track]) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => {
      const nextAudio = state.audioClips.map((a) => {
        if (a.id !== clipId) return a;
        if (side === "left") {
          const maxLeft = a.timelineEnd - 0.4;
          const minLeft = Math.max(0, a.timelineStart - a.sourceStart);
          const clampedStart = Math.max(minLeft, Math.min(maxLeft, newBoundary));
          const delta = clampedStart - a.timelineStart;
          const nextSourceStart = Math.max(0, a.sourceStart + delta);
          const nextDur = Math.max(0.4, a.timelineEnd - clampedStart);
          return {
            ...a,
            sourceStart: Math.round(nextSourceStart * 1000) / 1000,
            duration: Math.round(nextDur * 1000) / 1000,
            timelineStart: Math.round(clampedStart * 1000) / 1000,
          };
        } else {
          const maxDur = Math.max(0.4, a.maxDuration - a.sourceStart);
          const requestedDur = Math.max(0.4, Math.min(maxDur, newBoundary - a.timelineStart));
          return {
            ...a,
            duration: Math.round(requestedDur * 1000) / 1000,
            timelineEnd: Math.round((a.timelineStart + requestedDur) * 1000) / 1000,
          };
        }
      });
      const nextClips =
        target?.track === "master"
          ? syncClipsWithAudioIfLocked(state, nextAudio, state.timelineClips)
          : state.timelineClips;
      return {
        audioClips: nextAudio,
        timelineClips: nextClips,
      };
    });
  },

  updateAudioClipVolume: (clipId, volume) => {
    const target = get().audioClips.find((a) => a.id === clipId);
    if (target && get().lockedTracks[target.track]) return;
    const clamped = Math.max(0, Math.min(2, volume));
    set((state) => ({
      audioClips: state.audioClips.map((a) =>
        a.id === clipId ? { ...a, volume: clamped } : a
      ),
    }));
  },

  updateAudioClipFade: (clipId, patch, recordHistory = true) => {
    const target = get().audioClips.find((a) => a.id === clipId);
    if (target && get().lockedTracks[target.track]) return;
    if (recordHistory) {
      get().pushUndoSnapshot();
    }
    set((state) => ({
      audioClips: state.audioClips.map((a) => {
        if (a.id !== clipId) return a;
        const maxFade = Math.max(0, a.duration - 0.05);
        let fadeIn = patch.fadeIn !== undefined ? Math.max(0, Math.min(maxFade, patch.fadeIn)) : (a.fadeIn ?? 0);
        let fadeOut = patch.fadeOut !== undefined ? Math.max(0, Math.min(maxFade, patch.fadeOut)) : (a.fadeOut ?? 0);
        if (fadeIn + fadeOut > maxFade) {
          if (patch.fadeIn !== undefined) {
            fadeOut = Math.max(0, maxFade - fadeIn);
          } else {
            fadeIn = Math.max(0, maxFade - fadeOut);
          }
        }
        return {
          ...a,
          fadeIn: Math.round(fadeIn * 100) / 100,
          fadeOut: Math.round(fadeOut * 100) / 100,
        };
      }),
    }));
  },

  toggleAudioClipMute: (clipId) => {
    const target = get().audioClips.find((a) => a.id === clipId);
    if (target && get().lockedTracks[target.track]) return;
    get().pushUndoSnapshot();
    set((state) => ({
      audioClips: state.audioClips.map((a) =>
        a.id === clipId ? { ...a, muted: !a.muted } : a
      ),
    }));
  },

  selectTimelineMarquee: (selection) =>
    set((state) => {
      const merge = (prev: string[], incoming: string[]) =>
        selection.additive ? Array.from(new Set([...prev, ...incoming])) : Array.from(new Set(incoming));
      const vIds = merge(state.selectedClipIds, selection.videoIds);
      const aIds = merge(state.selectedAudioClipIds, selection.audioIds);
      const visIds = merge(state.selectedVisualIds, selection.visualIds);
      const tIds = merge(state.selectedTextClipIds, selection.textIds);
      const sIds = merge(state.selectedSubtitleIds, selection.subtitleIds);
      return {
        selectedClipIds: vIds,
        selectedClipId: vIds[0] ?? null,
        selectedAudioClipIds: aIds,
        selectedAudioClipId: aIds[0] ?? null,
        selectedVisualIds: visIds,
        selectedVisualId: visIds[0] ?? null,
        selectedTextClipIds: tIds,
        selectedTextClipId: tIds[0] ?? null,
        selectedSubtitleIds: sIds,
        selectedSubtitleId: sIds[0] ?? null,
        previewMode: "timeline",
      };
    }),

  moveSelectedTimelineItemsByDelta: (deltaSec, origins) =>
    set((state) => {
      const lt = state.lockedTracks;
      const nextAudio = state.audioClips.map((a) => {
        if (lt[a.track] || origins.audio[a.id] === undefined) return a;
        const nextS = Math.max(0, Math.round((origins.audio[a.id] + deltaSec) * 1000) / 1000);
        return {
          ...a,
          timelineStart: nextS,
          timelineEnd: Math.round((nextS + a.duration) * 1000) / 1000,
        };
      });
      const nextVisual = state.visualCues.map((v) => {
        if (lt.visual || origins.visual[v.id] === undefined) return v;
        const dur = Math.max(0.5, v.timelineEnd - v.timelineStart);
        const nextS = Math.max(0, Math.round((origins.visual[v.id] + deltaSec) * 1000) / 1000);
        return {
          ...v,
          timelineStart: nextS,
          timelineEnd: Math.round((nextS + dur) * 1000) / 1000,
        };
      });
      const nextText = state.textClips.map((t) => {
        if (lt.text || origins.text[t.id] === undefined) return t;
        const dur = Math.max(0.5, t.timelineEnd - t.timelineStart);
        const nextS = Math.max(0, Math.round((origins.text[t.id] + deltaSec) * 1000) / 1000);
        return {
          ...t,
          timelineStart: nextS,
          timelineEnd: Math.round((nextS + dur) * 1000) / 1000,
        };
      });
      const nextSub = state.subtitleCues.map((c) => {
        if (lt.subtitle || origins.subtitle[c.id] === undefined) return c;
        const dur = Math.max(0.25, c.timelineEnd - c.timelineStart);
        const nextS = Math.max(0, Math.round((origins.subtitle[c.id] + deltaSec) * 1000) / 1000);
        const wordDelta = nextS - c.timelineStart;
        return {
          ...c,
          timelineStart: nextS,
          timelineEnd: Math.round((nextS + dur) * 1000) / 1000,
          words: c.words.map((w) => ({
            ...w,
            start: Math.round((w.start + wordDelta) * 1000) / 1000,
            end: Math.round((w.end + wordDelta) * 1000) / 1000,
          })),
        };
      });
      const movedMaster = state.audioClips.some(
        (a) => !lt[a.track] && a.track === "master" && origins.audio[a.id] !== undefined
      );
      const nextClips = movedMaster
        ? syncClipsWithAudioIfLocked(state, nextAudio, state.timelineClips)
        : state.timelineClips;
      return {
        audioClips: nextAudio,
        timelineClips: nextClips,
        visualCues: nextVisual,
        textClips: nextText,
        subtitleCues: nextSub,
      };
    }),

  bulkUpdateSelectedVideoClips: (patch) => {
    const state = get();
    if (state.lockedTracks.video) return;
    const idSet = new Set(state.selectedClipIds);
    if (state.selectedClipId) idSet.add(state.selectedClipId);
    if (idSet.size === 0) return;
    get().pushUndoSnapshot();
    const updated = state.timelineClips.map((c) => {
      if (!idSet.has(c.id)) return c;
      const prevSpeed = c.speed ?? 1;
      const nextSpeed =
        patch.speed !== undefined
          ? Math.max(0.5, Math.min(2.0, patch.speed))
          : prevSpeed;
      let nextDur = c.duration;
      if (patch.speed !== undefined && !state.autoSyncAudioLock && nextSpeed !== prevSpeed) {
        nextDur = Math.max(0.5, Math.round(((c.duration * prevSpeed) / nextSpeed) * 1000) / 1000);
      }
      return { ...c, ...patch, speed: nextSpeed, duration: nextDur };
    });
    const audioDur = getEffectiveMasterDuration(state.masterAudio, state.audioClips, updated);
    const synced = recalculateTimeline(updated, audioDur, state.autoSyncAudioLock);
    set({ timelineClips: synced });
  },

  bulkUpdateSelectedVisualCues: (patch) => {
    const state = get();
    if (state.lockedTracks.visual) return;
    const idSet = new Set(state.selectedVisualIds);
    if (state.selectedVisualId) idSet.add(state.selectedVisualId);
    if (idSet.size === 0) return;
    get().pushUndoSnapshot();
    set({
      visualCues: state.visualCues.map((v) => (idSet.has(v.id) ? { ...v, ...patch } : v)),
    });
  },

  bulkUpdateSelectedAudioClips: (patch) => {
    const state = get();
    const idSet = new Set(state.selectedAudioClipIds);
    if (state.selectedAudioClipId) idSet.add(state.selectedAudioClipId);
    if (idSet.size === 0) return;
    get().pushUndoSnapshot();
    set({
      audioClips: state.audioClips.map((a) => {
        if (!idSet.has(a.id) || state.lockedTracks[a.track]) return a;
        return { ...a, ...patch };
      }),
    });
  },

  bulkUpdateSelectedTextClips: (patch) => {
    const state = get();
    if (state.lockedTracks.text) return;
    const idSet = new Set(state.selectedTextClipIds);
    if (state.selectedTextClipId) idSet.add(state.selectedTextClipId);
    if (idSet.size === 0) return;
    get().pushUndoSnapshot();
    set({
      textClips: state.textClips.map((t) => (idSet.has(t.id) ? { ...t, ...patch } : t)),
    });
  },

  deleteAudioClip: (clipId) => {
    const target = get().audioClips.find((a) => a.id === clipId);
    if (target && get().lockedTracks[target.track]) return;
    get().pushUndoSnapshot();
    set((state) => {
      const nextAudio = state.audioClips.filter((a) => a.id !== clipId);
      const nextClips =
        target?.track === "master"
          ? syncClipsWithAudioIfLocked(state, nextAudio, state.timelineClips)
          : state.timelineClips;
      const nextTotalDur = getTimelineTotalDuration(
        state.masterAudio,
        nextAudio,
        nextClips
      );
      return {
        audioClips: nextAudio,
        timelineClips: nextClips,
        currentTime: nextTotalDur > 0 ? Math.min(state.currentTime, nextTotalDur) : 0,
        selectedAudioClipId:
          state.selectedAudioClipId === clipId ? null : state.selectedAudioClipId,
      };
    });
  },

  saveProject: async (path) => {
    const state = get();
    const payload: SavedProjectPayload = {
      version: "1.2.0",
      rawVideos: state.rawVideos,
      masterAudio: state.masterAudio,
      bgmLibrary: state.bgmLibrary,
      audioClips: state.audioClips,
      masterTrackVolume: state.masterTrackVolume,
      masterTrackMuted: state.masterTrackMuted,
      bgmTrackVolume: state.bgmTrackVolume,
      bgmTrackMuted: state.bgmTrackMuted,
      sfxTrackVolume: state.sfxTrackVolume,
      sfxTrackMuted: state.sfxTrackMuted,
      directorRules: state.directorRules,
      suggestedVisualWords: state.suggestedVisualWords,
      storylineSummary: state.storylineSummary,
      timelineClips: state.timelineClips,
      visualCues: state.visualCues,
      textClips: state.textClips,
      subtitleCues: state.subtitleCues,
      subtitleStyle: state.subtitleStyle,
      autoIncludeVisualSfx: state.autoIncludeVisualSfx,
      candidateScenes: state.candidateScenes,
      scaleMode: state.scaleMode,
      aspectRatio: state.aspectRatio,
      exportFps: state.exportFps,
      transitionMode: state.transitionMode,
      beatSyncEnabled: state.beatSyncEnabled,
      lockedTracks: state.lockedTracks,
    };
    try {
      await saveProjectFile(path, JSON.stringify(payload, null, 2));
      void clearAutosaveDraft();
      set((state) => ({
        autosaveDraftAvailable: null,
        notifications: appendNotification(
          state.notifications,
          "success",
          `Proyek disimpan ke ${path}`
        ),
      }));
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal menyimpan proyek: ${String(err)}`
        ),
      }));
    }
  },

  loadProject: async (path) => {
    try {
      const raw = await loadProjectFile(path);
      const parsed = JSON.parse(raw) as SavedProjectPayload;
      const loadedAudioClips =
        parsed.audioClips ??
        (parsed.masterAudio ? [makeAudioClip(parsed.masterAudio, "master", 0)] : []);
      const firstClipId = parsed.timelineClips?.[0]?.id ?? null;
      set((state) => ({
        rawVideos: parsed.rawVideos ?? [],
        selectedRawVideoIds: [],
        lastSelectedRawVideoId: null,
        masterAudio: parsed.masterAudio ?? null,
        bgmLibrary: parsed.bgmLibrary ?? [],
        audioClips: loadedAudioClips,
        masterTrackVolume: parsed.masterTrackVolume ?? 1.0,
        masterTrackMuted: parsed.masterTrackMuted ?? false,
        bgmTrackVolume: parsed.bgmTrackVolume ?? 0.35,
        bgmTrackMuted: parsed.bgmTrackMuted ?? false,
        sfxTrackVolume: parsed.sfxTrackVolume ?? 0.80,
        sfxTrackMuted: parsed.sfxTrackMuted ?? false,
        directorRules: parsed.directorRules ?? get().directorRules,
        suggestedVisualWords: parsed.suggestedVisualWords ?? [],
        storylineSummary: parsed.storylineSummary ?? "",
        timelineClips: parsed.timelineClips ?? [],
        visualCues: parsed.visualCues ?? [],
        textClips: parsed.textClips ?? [],
        subtitleCues: parsed.subtitleCues ?? [],
        subtitleStyle: parsed.subtitleStyle ?? get().subtitleStyle,
        autoIncludeVisualSfx: parsed.autoIncludeVisualSfx ?? true,
        candidateScenes: parsed.candidateScenes ?? [],
        scaleMode: parsed.scaleMode ?? "crop",
        aspectRatio: parsed.aspectRatio ?? "9:16",
        exportFps: parsed.exportFps ?? 60,
        transitionMode: parsed.transitionMode ?? "cut",
        beatSyncEnabled: parsed.beatSyncEnabled ?? true,
        lockedTracks: {
          subtitle: false,
          text: false,
          visual: false,
          video: false,
          master: false,
          bgm: false,
          sfx: false,
          ...(parsed.lockedTracks ?? {}),
        },
        selectedClipId: firstClipId,
        selectedClipIds: firstClipId ? [firstClipId] : [],
        selectedAudioClipId: null,
        selectedAudioClipIds: [],
        selectedVisualId: null,
        selectedVisualIds: [],
        selectedTextClipId: null,
        selectedTextClipIds: [],
        selectedSubtitleId: null,
        selectedSubtitleIds: [],
        historyPast: [],
        historyFuture: [],
        currentTime: 0,
        isPlaying: false,
        previewMode: "timeline",
        autosaveDraftAvailable: null,
        notifications: appendNotification(
          state.notifications,
          "success",
          `Proyek dimuat dari ${path}`
        ),
      }));
      void get().loadDefaultBgmLibrary();
    } catch (err) {
      set((state) => ({
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal membuka proyek: ${String(err)}`
        ),
      }));
    }
  },

  checkAutosaveDraft: async () => {
    try {
      const raw = await loadAutosaveDraft();
      if (!raw) return;
      const parsed = JSON.parse(raw) as SavedProjectPayload;
      const hasContent =
        (parsed.rawVideos?.length ?? 0) > 0 ||
        (parsed.timelineClips?.length ?? 0) > 0 ||
        Boolean(parsed.masterAudio);
      if (!hasContent) return;
      const cur = get();
      if (
        cur.rawVideos.length === 0 &&
        cur.timelineClips.length === 0 &&
        !cur.masterAudio
      ) {
        set({ autosaveDraftAvailable: raw });
      }
    } catch {
    }
  },

  persistAutosaveDraft: async () => {
    const state = get();
    if (
      state.isGeneratingCut ||
      state.isExporting ||
      state.isGeneratingSubtitles ||
      state.isGeneratingVisualSfx ||
      (state.rawVideos.length === 0 &&
        state.timelineClips.length === 0 &&
        !state.masterAudio)
    ) {
      return;
    }
    const payload: SavedProjectPayload = {
      version: "1.2.0",
      rawVideos: state.rawVideos,
      masterAudio: state.masterAudio,
      bgmLibrary: state.bgmLibrary,
      audioClips: state.audioClips,
      masterTrackVolume: state.masterTrackVolume,
      masterTrackMuted: state.masterTrackMuted,
      bgmTrackVolume: state.bgmTrackVolume,
      bgmTrackMuted: state.bgmTrackMuted,
      sfxTrackVolume: state.sfxTrackVolume,
      sfxTrackMuted: state.sfxTrackMuted,
      directorRules: state.directorRules,
      suggestedVisualWords: state.suggestedVisualWords,
      storylineSummary: state.storylineSummary,
      timelineClips: state.timelineClips,
      visualCues: state.visualCues,
      textClips: state.textClips,
      subtitleCues: state.subtitleCues,
      subtitleStyle: state.subtitleStyle,
      autoIncludeVisualSfx: state.autoIncludeVisualSfx,
      candidateScenes: state.candidateScenes,
      scaleMode: state.scaleMode,
      aspectRatio: state.aspectRatio,
      exportFps: state.exportFps,
      transitionMode: state.transitionMode,
      beatSyncEnabled: state.beatSyncEnabled,
      lockedTracks: state.lockedTracks,
    };
    try {
      await saveAutosaveDraft(JSON.stringify(payload));
    } catch {
    }
  },

  restoreAutosaveDraft: () => {
    const raw = get().autosaveDraftAvailable;
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as SavedProjectPayload;
      const loadedAudioClips =
        parsed.audioClips ??
        (parsed.masterAudio ? [makeAudioClip(parsed.masterAudio, "master", 0)] : []);
      const firstClipId = parsed.timelineClips?.[0]?.id ?? null;
      set((state) => ({
        rawVideos: parsed.rawVideos ?? [],
        selectedRawVideoIds: [],
        lastSelectedRawVideoId: null,
        masterAudio: parsed.masterAudio ?? null,
        bgmLibrary: parsed.bgmLibrary ?? [],
        audioClips: loadedAudioClips,
        masterTrackVolume: parsed.masterTrackVolume ?? 1.0,
        masterTrackMuted: parsed.masterTrackMuted ?? false,
        bgmTrackVolume: parsed.bgmTrackVolume ?? 0.35,
        bgmTrackMuted: parsed.bgmTrackMuted ?? false,
        sfxTrackVolume: parsed.sfxTrackVolume ?? 0.80,
        sfxTrackMuted: parsed.sfxTrackMuted ?? false,
        directorRules: parsed.directorRules ?? state.directorRules,
        suggestedVisualWords: parsed.suggestedVisualWords ?? state.suggestedVisualWords,
        storylineSummary: parsed.storylineSummary ?? "",
        timelineClips: parsed.timelineClips ?? [],
        visualCues: parsed.visualCues ?? [],
        textClips: parsed.textClips ?? [],
        subtitleCues: parsed.subtitleCues ?? [],
        subtitleStyle: parsed.subtitleStyle ?? state.subtitleStyle,
        autoIncludeVisualSfx: parsed.autoIncludeVisualSfx ?? true,
        candidateScenes: parsed.candidateScenes ?? [],
        scaleMode: parsed.scaleMode ?? "crop",
        aspectRatio: parsed.aspectRatio ?? "9:16",
        exportFps: parsed.exportFps ?? 60,
        transitionMode: parsed.transitionMode ?? "cut",
        beatSyncEnabled: parsed.beatSyncEnabled ?? true,
        lockedTracks: {
          subtitle: false,
          text: false,
          visual: false,
          video: false,
          master: false,
          bgm: false,
          sfx: false,
          ...(parsed.lockedTracks ?? {}),
        },
        selectedClipId: firstClipId,
        selectedClipIds: firstClipId ? [firstClipId] : [],
        selectedAudioClipId: null,
        selectedAudioClipIds: [],
        selectedVisualId: null,
        selectedVisualIds: [],
        selectedTextClipId: null,
        selectedTextClipIds: [],
        selectedSubtitleId: null,
        selectedSubtitleIds: [],
        historyPast: [],
        historyFuture: [],
        currentTime: 0,
        isPlaying: false,
        previewMode: "timeline",
        autosaveDraftAvailable: null,
        notifications: appendNotification(
          state.notifications,
          "success",
          "Draft sesi terakhir berhasil dipulihkan."
        ),
      }));
      void get().loadDefaultBgmLibrary();
    } catch {
      set({ autosaveDraftAvailable: null });
    }
  },

  dismissAutosaveDraft: async () => {
    set({ autosaveDraftAvailable: null });
    try {
      await clearAutosaveDraft();
    } catch {
    }
  },

  cancelCurrentExport: async () => {
    try {
      await cancelExport();
    } catch {
    }
  },

  runExportVideo: async (outputPath) => {
    const {
      timelineClips,
      visualCues,
      textClips,
      subtitleCues,
      subtitleStyle,
      masterAudio,
      audioClips,
      scaleMode,
      aspectRatio,
      exportFps,
      transitionMode,
      masterTrackVolume,
      masterTrackMuted,
      bgmTrackVolume,
      bgmTrackMuted,
      sfxTrackVolume,
      sfxTrackMuted,
    } = get();

    const totalDuration = getEffectiveMasterDuration(
      masterAudio,
      audioClips,
      timelineClips
    );
    if (timelineClips.length === 0 || totalDuration <= 0.1) return;

    set({
      exportModalOpen: true,
      isExporting: true,
      exportError: null,
      lastExportResult: null,
      exportProgress: {
        percent: 0,
        outTimeSeconds: 0,
        totalSeconds: totalDuration,
        encoderUsed: get().envStatus?.hardware.selectedEncoder ?? "libx264",
        fallbackTriggered: false,
        message: `Menyiapkan FFmpeg render pipeline (${exportFps}fps)...`,
        done: false,
      },
    });

    const exportStartedAt = Date.now();
    try {
      const result = await exportVerticalVideo({
        clips: timelineClips,
        visualCues,
        textClips,
        subtitleCues,
        subtitleStyle,
        audioPath: masterAudio?.path ?? "",
        audioDuration: totalDuration,
        outputPath,
        scaleMode,
        aspectRatio,
        targetFps: exportFps,
        transitionMode,
        audioClips: audioClips.map(({ waveformPeaks: _wp, ...rest }) => rest),
        masterVolume: masterTrackVolume,
        masterMuted: masterTrackMuted,
        bgmVolume: bgmTrackVolume,
        bgmMuted: bgmTrackMuted,
        sfxVolume: sfxTrackVolume,
        sfxMuted: sfxTrackMuted,
      });
      const elapsedText = formatProcessDurationId((Date.now() - exportStartedAt) / 1000);
      set((state) => ({
        isExporting: false,
        lastExportResult: result,
        notifications: appendNotification(
          state.notifications,
          "success",
          `Ekspor ${aspectRatio} ${result.fps}fps selesai (${result.encoderUsed}) -> ${result.outputPath} • Waktu render: ${elapsedText}.`
        ),
      }));
    } catch (err) {
      const elapsedText = formatProcessDurationId((Date.now() - exportStartedAt) / 1000);
      set((state) => ({
        isExporting: false,
        exportError: String(err),
        notifications: appendNotification(
          state.notifications,
          "error",
          `Gagal Ekspor Video (${elapsedText}): ${String(err)}`
        ),
      }));
    }
  },
}));
