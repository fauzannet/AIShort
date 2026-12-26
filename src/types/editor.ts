export interface HardwareInfo {
  os: string;
  arch: string;
  cpuBrand: string;
  cpuCores: number;
  ramGb: number;
  gpuName: string;
  gpuVramGb: number | null;
  selectedEncoder: string;
  encoderBadge: string;
  isGpuAccelerated: boolean;
  deviceTier: string;
  recommendedVisionModel: string;
  recommendedDirectorModel: string;
  recommendationReason: string;
  whisperCudaSupported?: boolean;
  whisperCudaReady?: boolean;
  whisperVulkanSupported?: boolean;
  whisperRecommendedDevice?: string;
  whisperRecommendedModel?: string;
  whisperRecommendationReason?: string;
}

export type WhisperComputeDevice = "auto" | "cuda" | "vulkan" | "cpu";

export interface EnvironmentStatus {
  ffmpegInstalled: boolean;
  ffprobeInstalled: boolean;
  ffmpegPath: string | null;
  ollamaInstalled: boolean;
  ollamaRunning: boolean;
  ollamaPath: string | null;
  ready: boolean;
  hardware: HardwareInfo;
  storageDir: string;
  modelsDir: string;
  portableDir: string;
  isPortableMode: boolean;
}

export interface SetupProgressEvent {
  stage: string;
  message: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number | null;
  speedMbps: number;
  done: boolean;
  error: string | null;
}

export type AiProviderMode = "ollama" | "openai";

export type AspectRatioMode = "9:16" | "4:5" | "1:1" | "16:9";

export type VisualStylePreset = "auto" | "editorial" | "food" | "history" | "cinematic";

export interface OpenAiProviderConfig {
  provider: AiProviderMode;
  baseUrl: string;
  apiKey: string;
  visionProvider?: AiProviderMode;
  directorProvider?: AiProviderMode;
}

export interface OpenAiModelInfo {
  id: string;
  ownedBy: string;
}

export interface InstalledModel {
  name: string;
  sizeBytes: number;
  sizeLabel: string;
  family: string;
  parameterSize: string;
  isVision: boolean;
  isDirector: boolean;
}

export interface RecommendedModel {
  name: string;
  role: string;
  sizeLabel: string;
  badge: string;
  description: string;
  installed: boolean;
}

export interface ModelsInventoryResponse {
  ollamaOnline: boolean;
  installed: InstalledModel[];
  recommended: RecommendedModel[];
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseTitle: string;
  releaseNotes: string;
  publishedAt: string;
  releaseUrl: string;
  installerName: string | null;
  installerUrl: string | null;
  installerSizeBytes: number;
  portableName?: string | null;
  portableUrl: string | null;
  portableSizeBytes?: number;
  canDirectUpdate?: boolean;
}

export interface AppUpdateProgressEvent {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  speedMbps: number;
  status: string;
  done: boolean;
  error: string | null;
}

export interface ModelPullProgressEvent {
  modelName: string;
  status: string;
  percent: number;
  completed: number;
  total: number;
  speedMbps: number;
  done: boolean;
  error: string | null;
}

export interface RawVideoAsset {
  id: string;
  name: string;
  path: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  thumbnailPath: string;
  proxyPath?: string | null;
  aiStatus: "idle" | "analyzing" | "analyzed" | "error";
  sceneCount: number;
}

export interface VideoProxyReadyEvent {
  videoId: string;
  proxyPath: string;
}

export interface MasterAudioAsset {
  name: string;
  path: string;
  duration: number;
  waveformPeaks: number[];
  beatTimes: number[];
}

export interface DefaultBgmCatalogItem {
  id: string;
  name: string;
  label: string;
  durationSec: number;
  sizeLabel: string;
  downloaded: boolean;
  localPath: string | null;
}

export interface DefaultBgmProgressEvent {
  pct: number;
  message: string;
  currentId: string | null;
  done: boolean;
}

export interface YtAudioTrackItem {
  id: string;
  title: string;
  artist: string;
  genre: string;
  mood: string;
  durationSec: number;
  sizeLabel: string;
  downloadUrl: string;
  downloaded: boolean;
  localPath: string | null;
  source: string;
}

export interface PreviewDecoderInfo {
  backend: string;
  hardwareAccelerated: boolean;
  seekCacheEntries: number;
  activeStreams: number;
}

export interface NativeAudioClockState {
  playing: boolean;
  positionSec: number;
  audioDeviceReady: boolean;
  sampleRate: number;
}

export interface SinglePreviewStatus {
  playing: boolean;
  path: string | null;
  positionSec: number;
  durationSec: number;
}

export interface RenderCacheStatus {
  baseCached: boolean;
  cachedPath: string | null;
  cachedBytes: number;
  cachedClipCount: number;
  totalClipCount: number;
  totalCacheFiles: number;
  totalCacheBytes: number;
  hashKey: string;
}

export interface RenderCacheProgressEvent {
  percent: number;
  message: string;
  done: boolean;
  hashKey: string;
}

export type ClipRole = "HOOK" | "BODY" | "OUTRO";
export type ColorPreset =
  | "none"
  | "vibrant"
  | "warm"
  | "crisp"
  | "cool"
  | "vintage"
  | "kodak"
  | "vhs"
  | "sepia"
  | "cinematic"
  | "moody"
  | "noir"
  | "golden"
  | "pastel"
  | "cyber";
export type TextBgStyle = "pill" | "outline" | "clean";

export interface TextOverlayClip {
  id: string;
  text: string;
  timelineStart: number;
  timelineEnd: number;
  xPct: number;
  yPct: number;
  fontSize: number;
  color: string;
  bgStyle: TextBgStyle;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  uppercase?: boolean;
  bgColor?: string;
  bgOpacity?: number;
  outlineWidth?: number;
  letterSpacing?: number;
}

export interface SubtitleWord {
  word: string;
  start: number;
  end: number;
}

export interface SubtitleCue {
  id: string;
  text: string;
  timelineStart: number;
  timelineEnd: number;
  words: SubtitleWord[];
}

export type SubtitleAnimMode = "karaoke" | "single" | "sentence";
export type SubtitleBgStyle = "outline" | "box" | "shadow";

export interface SubtitleStyleSettings {
  animMode: SubtitleAnimMode;
  fontFamily: string;
  fontSize: number;
  outline: number;
  yPct: number;
  bold: boolean;
  color: string;
  bgStyle: SubtitleBgStyle;
}

export interface WhisperModelStatus {
  id: string;
  label: string;
  sizeLabel: string;
  installed: boolean;
}

export interface SubtitleProgressEvent {
  pct: number;
  message: string;
  speedMbps?: number | null;
  downloadedBytes?: number | null;
  totalBytes?: number | null;
  done: boolean;
  error: string | null;
}

export interface GenerateSubtitlesResponse {
  cues: SubtitleCue[];
  modelUsed: string;
  deviceUsed: string;
}

export interface TimelineClip {
  id: string;
  videoId: string;
  videoName: string;
  sourcePath: string;
  thumbnailPath: string;
  role: ClipRole | string;
  label: string;
  actionDescription: string;
  visualScore: number;
  hookPotential: number;
  energyScore?: number;
  clipScore?: number;
  signalTags?: string[];
  vibeTag?: string;
  sourceStart: number;
  sourceDuration?: number;
  duration: number;
  maxDuration: number;
  timelineStart: number;
  timelineEnd: number;
  speed?: number;
  volume?: number;
  muted?: boolean;
  flipH?: boolean;
  rotation?: 0 | 90 | 180 | 270;
  zoom?: number;
  panX?: number;
  panY?: number;
  colorPreset?: ColorPreset;
  filterIntensity?: number;
  transitionIn?: string;
  transitionDuration?: number;
}

export interface CandidateScene {
  segmentId: string;
  videoId: string;
  videoName: string;
  sourcePath: string;
  thumbnailPath: string;
  sourceStart: number;
  maxDuration: number;
  visualScore: number;
  hookPotential: number;
  energyScore?: number;
  clipScore?: number;
  signalTags?: string[];
  vibeTag?: string;
  suggestedRole: string;
  shortTag: string;
  actionDescription: string;
}

export interface AutoCutResponse {
  storylineSummary: string;
  clips: TimelineClip[];
  candidateScenes: CandidateScene[];
  totalDuration: number;
  analyzedScenesCount: number;
  videoSceneCounts: Record<string, number>;
}

export interface AutoCutProgressEvent {
  stage: string;
  videoId: string | null;
  message: string;
  percent: number;
  done: boolean;
}

export interface ExportVideoResult {
  outputPath: string;
  encoderUsed: string;
  fallbackTriggered: boolean;
  duration: number;
  fps: number;
}

export interface ExportProgressEvent {
  percent: number;
  outTimeSeconds: number;
  totalSeconds: number;
  encoderUsed: string;
  fallbackTriggered: boolean;
  message: string;
  done: boolean;
}

export type AudioTrackKind = "master" | "bgm" | "sfx";

export type TimelineTrackKey =
  | "subtitle"
  | "text"
  | "visual"
  | "video"
  | "master"
  | "bgm"
  | "sfx";

export type LockedTracksState = Record<TimelineTrackKey, boolean>;

export type VisualAnimMode = "pop" | "slide" | "fade" | "none";
export type SfxKind = "pop" | "ding" | "whoosh" | "swing" | "none";

export interface VisualCandidate {
  id: string;
  title: string;
  imageUrl: string;
  localPath: string;
  sourceName: string;
  width: number;
  height: number;
}

export interface VisualOverlayCue {
  id: string;
  keyword: string;
  query: string;
  timelineStart: number;
  timelineEnd: number;
  xPct: number;
  yPct: number;
  widthPct: number;
  cropTop?: number;
  cropBottom?: number;
  cropLeft?: number;
  cropRight?: number;
  animMode: VisualAnimMode;
  sfxType: SfxKind;
  sfxClipId?: string | null;
  activePath: string;
  candidates: VisualCandidate[];
}

export interface SfxPackItem {
  sfxType: string;
  label: string;
  path: string;
  duration: number;
  waveformPeaks: number[];
}

export interface VisualSfxProgressEvent {
  pct: number;
  message: string;
  done: boolean;
  error: string | null;
}

export interface AiSpeedTelemetryEvent {
  task: string;
  stage: string;
  model: string;
  provider: string;
  tokensPerSec?: number | null;
  latencyMs: number;
  evalTokens?: number | null;
  realtimeFactor?: number | null;
  speedTier: string;
  qualityHint: string;
}

export interface ModelBenchmarkResult {
  model: string;
  provider: string;
  tokensPerSec?: number | null;
  latencyMs: number;
  evalTokens?: number | null;
  realtimeFactor?: number | null;
  speedTier: string;
  qualityHint: string;
}

export interface GenerateVisualSfxResponse {
  visualCues: VisualOverlayCue[];
  sfxClips: AudioTimelineClip[];
  modelUsed: string;
}

export interface AudioTimelineClip {
  id: string;
  track: AudioTrackKind;
  name: string;
  path: string;
  sourceStart: number;
  duration: number;
  maxDuration: number;
  timelineStart: number;
  timelineEnd: number;
  volume: number;
  muted: boolean;
  fadeIn?: number;
  fadeOut?: number;
  waveformPeaks: number[];
}

export interface SubtitleStylePreset {
  id: string;
  name: string;
  isBuiltIn?: boolean;
  style: SubtitleStyleSettings;
}

export interface SavedProjectPayload {
  version: string;
  rawVideos: RawVideoAsset[];
  masterAudio: MasterAudioAsset | null;
  bgmLibrary?: MasterAudioAsset[];
  audioClips?: AudioTimelineClip[];
  masterTrackVolume?: number;
  masterTrackMuted?: boolean;
  bgmTrackVolume?: number;
  bgmTrackMuted?: boolean;
  sfxTrackVolume?: number;
  sfxTrackMuted?: boolean;
  directorRules: string;
  suggestedVisualWords?: string[];
  storylineSummary: string;
  timelineClips: TimelineClip[];
  visualCues?: VisualOverlayCue[];
  textClips?: TextOverlayClip[];
  subtitleCues?: SubtitleCue[];
  subtitleStyle?: SubtitleStyleSettings;
  autoIncludeVisualSfx?: boolean;
  candidateScenes: CandidateScene[];
  scaleMode: "crop" | "fit";
  aspectRatio?: AspectRatioMode;
  exportFps: 30 | 60;
  transitionMode: string;
  beatSyncEnabled: boolean;
  lockedTracks?: Partial<LockedTracksState>;
  customSubtitlePresets?: SubtitleStylePreset[];
}
