import type {
  AiProviderMode,
  InstalledModel,
  OpenAiModelInfo,
  OpenAiProviderConfig,
  VisualStylePreset,
  WhisperComputeDevice,
  WhisperModelStatus,
} from "../types/editor";

const AI_PROVIDER_STORAGE_KEY = "autocut_ai_provider_v1";

export interface SavedAiProviderSettings {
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

export const DEFAULT_AI_PROVIDER_SETTINGS: SavedAiProviderSettings = {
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

export function pickPreferredInstalledWhisperModel(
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

export function loadSavedAiProviderSettings(): SavedAiProviderSettings {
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

export function persistAiProviderSettings(settings: Partial<SavedAiProviderSettings>): void {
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

export function pickBestOpenAiModels(models: OpenAiModelInfo[]): { vision: string; director: string } {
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

export function buildActiveAiConfig(state: {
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

export function findMatchingInstalled(target: string, installed: InstalledModel[]): string | null {
  const low = target.toLowerCase();
  const hit = installed.find(
    (m) =>
      m.name.toLowerCase() === low ||
      m.name.toLowerCase() === `${low}:latest` ||
      `${m.name.toLowerCase()}:latest` === low
  );
  return hit ? hit.name : null;
}

export function pickBestModel(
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
