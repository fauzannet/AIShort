import React, { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Boxes,
  Captions,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../store/useEditorStore";
import {
  formatBytes,
  formatDownloadSpeed,
  resolveWhisperEffectiveDeviceLabel,
} from "../lib/formatters";
import { benchmarkOllamaModel, benchmarkWhisperModel } from "../lib/tauriApi";
import type { ModelBenchmarkResult, WhisperComputeDevice } from "../types/editor";

const WHISPER_META: Record<
  string,
  { role: string; badge: string; desc: string }
> = {
  tiny: {
    role: "Speed",
    badge: "Ultra Ringan • Cepat",
    desc: "Sangat cepat untuk percobaan atau audio bersih pada perangkat dengan RAM terbatas.",
  },
  base: {
    role: "Ringan",
    badge: "Cepat • Hemat Memori",
    desc: "Cocok untuk narasi jernih berbahasa Inggris maupun Indonesia berdurasi pendek.",
  },
  "small-q5_1": {
    role: "Q5_1",
    badge: "Ultra Hemat CPU / 2GB",
    desc: "Versi kuantisasi 5-bit Small (~190 MB): sangat ringan dan cepat untuk CPU maupun VRAM minim.",
  },
  "small-q8_0": {
    role: "Q8_0",
    badge: "Hemat VRAM • Sangat Cepat",
    desc: "Versi kuantisasi 8-bit Small (~264 MB) yang ringan di GPU 4 GB VRAM maupun CPU.",
  },
  small: {
    role: "Seimbang",
    badge: "Direkomendasikan Harian",
    desc: "Keseimbangan ideal antara kecepatan transkripsi GPU/CPU dan ketepatan kata harian.",
  },
  "medium-q5_0": {
    role: "Q5_0",
    badge: "4 GB VRAM • Presisi Tinggi",
    desc: "Versi kuantisasi 5-bit Medium (~539 MB): jauh lebih ringan dari Float16 namun tetap akurat.",
  },
  "medium-q8_0": {
    role: "Q8_0",
    badge: "Medium • Hampir Tanpa Loss",
    desc: "Kuantisasi 8-bit Medium (~823 MB): akurasi nyaris setara Float16 dengan ukuran hampir setengahnya.",
  },
  medium: {
    role: "Studio",
    badge: "Akurasi Tinggi (ID / EN)",
    desc: "Presisi tinggi format Float16 untuk Bahasa Indonesia, campuran, dan pengucapan cepat.",
  },
  "large-v3-turbo-q5_0": {
    role: "Q5_0 • 4GB",
    badge: "Optimal untuk GTX 1650 / 4 GB VRAM",
    desc: "Arsitektur Large v3 Turbo terkompresi Q5_0 (~574 MB): muat penuh di VRAM 4 GB dengan kecepatan CUDA maksimal.",
  },
  "large-v3-turbo-q8_0": {
    role: "Q8_0",
    badge: "Turbo • Hampir Tanpa Loss",
    desc: "Large v3 Turbo Q8_0 (~874 MB): alternatif cepat untuk GPU 4–6 GB VRAM dengan detail kata sangat tinggi.",
  },
  "large-v3-turbo": {
    role: "Turbo",
    badge: "Terbaru • Cepat & Akurat",
    desc: "Arsitektur Whisper Large v3 Turbo Float16 dengan akurasi tinggi dan kecepatan optimal.",
  },
  "large-v3-q5_0": {
    role: "Q5_0",
    badge: "Kelas Studio Ringan (~1 GB)",
    desc: "Model terbesar Whisper v3 dalam format Q5_0 (~1.08 GB) untuk audio ramai tanpa membebani VRAM sebesar Float16.",
  },
  "large-v3": {
    role: "Ultra",
    badge: "Presisi Maksimal (3 GB)",
    desc: "Akurasi tertinggi kelas studio untuk audio ramai, aksen beragam, atau istilah teknis.",
  },
};

export const ModelManagerModal: React.FC = () => {
  const {
    modelManagerOpen,
    modelManagerTab,
    setModelManagerOpen,
    setModelManagerTab,
    envStatus,
    checkingEnv,
    ollamaOnline,
    installedModels,
    recommendedModels,
    pullingModels,
    modelError,
    refreshModels,
    changeStorageDirectory,
    downloadModel,
    cancelDownloadModel,
    removeModel,
    setSelectedVisionModel,
    setSelectedDirectorModel,
    aiProvider,
    visionProvider,
    directorProvider,
    openaiBaseUrl,
    openaiApiKey,
    openaiModels,
    openaiVisionModel,
    openaiDirectorModel,
    ollamaVisionModel,
    ollamaDirectorModel,
    selectedVisionModel,
    selectedDirectorModel,
    isLoadingOpenAiModels,
    openaiError,
    setAiProvider,
    setVisionProvider,
    setDirectorProvider,
    setOpenaiBaseUrl,
    setOpenaiApiKey,
    pexelsApiKey,
    unsplashAccessKey,
    setPexelsApiKey,
    setUnsplashAccessKey,
    fetchOpenAiModels,
    autoSelectBestModels,
    whisperModels,
    subtitleModelId,
    setSubtitleModelId,
    subtitleDevice,
    setSubtitleDevice,
    isGeneratingSubtitles,
    isDownloadingWhisperModel,
    downloadingWhisperModelId,
    subtitleProgress,
    refreshWhisperModels,
    runDownloadWhisperModel,
    cancelDownloadWhisperModel,
    runDeleteWhisperModel,
    downloadCacheSizeBytes,
    refreshDownloadCacheSize,
    clearAppDownloadCache,
  } = useEditorStore(
    useShallow((s) => ({
      modelManagerOpen: s.modelManagerOpen,
      modelManagerTab: s.modelManagerTab,
      setModelManagerOpen: s.setModelManagerOpen,
      setModelManagerTab: s.setModelManagerTab,
      envStatus: s.envStatus,
      checkingEnv: s.checkingEnv,
      ollamaOnline: s.ollamaOnline,
      installedModels: s.installedModels,
      recommendedModels: s.recommendedModels,
      pullingModels: s.pullingModels,
      modelError: s.modelError,
      refreshModels: s.refreshModels,
      changeStorageDirectory: s.changeStorageDirectory,
      downloadModel: s.downloadModel,
      cancelDownloadModel: s.cancelDownloadModel,
      removeModel: s.removeModel,
      setSelectedVisionModel: s.setSelectedVisionModel,
      setSelectedDirectorModel: s.setSelectedDirectorModel,
      aiProvider: s.aiProvider,
      visionProvider: s.visionProvider,
      directorProvider: s.directorProvider,
      openaiBaseUrl: s.openaiBaseUrl,
      openaiApiKey: s.openaiApiKey,
      openaiModels: s.openaiModels,
      openaiVisionModel: s.openaiVisionModel,
      openaiDirectorModel: s.openaiDirectorModel,
      ollamaVisionModel: s.ollamaVisionModel,
      ollamaDirectorModel: s.ollamaDirectorModel,
      selectedVisionModel: s.selectedVisionModel,
      selectedDirectorModel: s.selectedDirectorModel,
      isLoadingOpenAiModels: s.isLoadingOpenAiModels,
      openaiError: s.openaiError,
      setAiProvider: s.setAiProvider,
      setVisionProvider: s.setVisionProvider,
      setDirectorProvider: s.setDirectorProvider,
      setOpenaiBaseUrl: s.setOpenaiBaseUrl,
      setOpenaiApiKey: s.setOpenaiApiKey,
      pexelsApiKey: s.pexelsApiKey,
      unsplashAccessKey: s.unsplashAccessKey,
      setPexelsApiKey: s.setPexelsApiKey,
      setUnsplashAccessKey: s.setUnsplashAccessKey,
      fetchOpenAiModels: s.fetchOpenAiModels,
      autoSelectBestModels: s.autoSelectBestModels,
      whisperModels: s.whisperModels,
      subtitleModelId: s.subtitleModelId,
      setSubtitleModelId: s.setSubtitleModelId,
      subtitleDevice: s.subtitleDevice,
      setSubtitleDevice: s.setSubtitleDevice,
      isGeneratingSubtitles: s.isGeneratingSubtitles,
      isDownloadingWhisperModel: s.isDownloadingWhisperModel,
      downloadingWhisperModelId: s.downloadingWhisperModelId,
      subtitleProgress: s.subtitleProgress,
      refreshWhisperModels: s.refreshWhisperModels,
      runDownloadWhisperModel: s.runDownloadWhisperModel,
      cancelDownloadWhisperModel: s.cancelDownloadWhisperModel,
      runDeleteWhisperModel: s.runDeleteWhisperModel,
      downloadCacheSizeBytes: s.downloadCacheSizeBytes,
      refreshDownloadCacheSize: s.refreshDownloadCacheSize,
      clearAppDownloadCache: s.clearAppDownloadCache,
    }))
  );

  const [customModel, setCustomModel] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [showStockKeys, setShowStockKeys] = useState(false);
  const [modelSearchQuery, setModelSearchQuery] = useState("");
  const [benchLoading, setBenchLoading] = useState<Record<string, boolean>>({});
  const [benchResults, setBenchResults] = useState<Record<string, ModelBenchmarkResult>>({});
  const [benchErrors, setBenchErrors] = useState<Record<string, string>>({});

  const runModelBenchmark = async (kind: "ollama" | "whisper", modelKey: string) => {
    const stateKey = `${kind}:${modelKey}`;
    setBenchLoading((prev) => ({ ...prev, [stateKey]: true }));
    setBenchErrors((prev) => {
      const next = { ...prev };
      delete next[stateKey];
      return next;
    });
    try {
      const res =
        kind === "ollama"
          ? await benchmarkOllamaModel(modelKey)
          : await benchmarkWhisperModel(modelKey, subtitleDevice);
      setBenchResults((prev) => ({ ...prev, [stateKey]: res }));
    } catch (err) {
      setBenchErrors((prev) => ({ ...prev, [stateKey]: String(err) }));
    } finally {
      setBenchLoading((prev) => ({ ...prev, [stateKey]: false }));
    }
  };

  const renderBenchmarkBadge = (kind: "ollama" | "whisper", modelKey: string) => {
    const stateKey = `${kind}:${modelKey}`;
    const res = benchResults[stateKey];
    const err = benchErrors[stateKey];
    if (err) {
      return (
        <div className="mt-1.5 rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300">
          {err}
        </div>
      );
    }
    if (!res) return null;
    const speedMetric =
      res.tokensPerSec != null
        ? `${res.tokensPerSec.toFixed(1)} tok/s`
        : res.realtimeFactor != null
          ? `${res.realtimeFactor.toFixed(1)}x speed`
          : `${(res.latencyMs / 1000).toFixed(2)}s`;
    const toneClass = res.speedTier.includes("Lambat")
      ? "border-rose-500/35 bg-rose-500/10 text-rose-300"
      : res.speedTier.includes("Sedang")
        ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
        : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
    return (
      <div className={`mt-1.5 rounded border px-2 py-1 text-[10px] leading-snug ${toneClass}`}>
        <div className="flex items-center justify-between gap-2 font-mono font-semibold">
          <span>
            {speedMetric} • {(res.latencyMs / 1000).toFixed(2)}s ({res.provider})
          </span>
          <span>{res.speedTier}</span>
        </div>
        <div className="opacity-90 mt-0.5">{res.qualityHint}</div>
      </div>
    );
  };

  useEffect(() => {
    if (modelManagerOpen) {
      void refreshModels();
      void refreshWhisperModels();
      void refreshDownloadCacheSize();
    }
  }, [modelManagerOpen, refreshModels, refreshWhisperModels, refreshDownloadCacheSize]);

  if (!modelManagerOpen) return null;

  const handleRefreshAll = () => {
    void refreshModels();
    void refreshWhisperModels();
    if (modelManagerTab === "openai" || aiProvider === "openai") {
      void fetchOpenAiModels(false);
    }
  };

  const filteredOpenAiModels = openaiModels.filter((m) => {
    const q = modelSearchQuery.trim().toLowerCase();
    if (!q) return true;
    return m.id.toLowerCase().includes(q) || m.ownedBy.toLowerCase().includes(q);
  });

  const handleChangeModelsFolder = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Pilih Folder Penyimpanan & Download Model AI",
      defaultPath: envStatus?.storageDir,
    });
    if (typeof selected === "string" && selected.trim()) {
      await changeStorageDirectory(selected);
    }
  };

  const handlePullCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customModel.trim()) return;
    const target = customModel.trim();
    setCustomModel("");
    await downloadModel(target);
  };

  const hw = envStatus?.hardware;
  const isModelInstalled = (target: string) =>
    installedModels.some(
      (m) =>
        m.name.toLowerCase() === target.toLowerCase() ||
        m.name.toLowerCase() === `${target.toLowerCase()}:latest`
    );

  const isHybridMode = visionProvider !== directorProvider;
  const isAllOllama = visionProvider === "ollama" && directorProvider === "ollama";
  const isAllOpenAi = visionProvider === "openai" && directorProvider === "openai";
  const activeVisionDisplay =
    visionProvider === "openai"
      ? openaiVisionModel || selectedVisionModel
      : ollamaVisionModel || selectedVisionModel;
  const activeDirectorDisplay =
    directorProvider === "openai"
      ? openaiDirectorModel || selectedDirectorModel
      : ollamaDirectorModel || selectedDirectorModel;

  const renderUniversalRoutingBanner = () => (
    <div className="rounded-lg border border-[#323846] bg-[#13161b] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
          <Sparkles className="h-4 w-4 text-[#74a8b3]" />
          <span>Pengaturan AI Universal (Kombinasi Lokal &amp; API)</span>
          {isHybridMode && (
            <span className="rounded border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
              Mode Hybrid
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAiProvider("ollama")}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
              isAllOllama
                ? "border-[#74a8b3]/60 bg-[#5a9ca8]/20 text-[#74a8b3]"
                : "border-[#2c2c32] bg-[#1a1a1f] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Semua Lokal
          </button>
          <button
            type="button"
            onClick={() => {
              setVisionProvider("openai");
              setDirectorProvider("ollama");
            }}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
              visionProvider === "openai" && directorProvider === "ollama"
                ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                : "border-[#2c2c32] bg-[#1a1a1f] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Vision API + Dir Lokal
          </button>
          <button
            type="button"
            onClick={() => {
              setVisionProvider("ollama");
              setDirectorProvider("openai");
            }}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
              visionProvider === "ollama" && directorProvider === "openai"
                ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                : "border-[#2c2c32] bg-[#1a1a1f] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Vision Lokal + Dir API
          </button>
          <button
            type="button"
            onClick={() => setAiProvider("openai")}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
              isAllOpenAi
                ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                : "border-[#2c2c32] bg-[#1a1a1f] text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Semua API
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-md border border-[#282b33] bg-[#0f1014] px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
              <Eye className="h-3.5 w-3.5 text-[#74a8b3]" />
              <span>Vision AI (Frame &amp; Grid Gambar)</span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-400">
              {activeVisionDisplay || "Belum dipilih"}
            </div>
          </div>
          <div className="inline-flex rounded border border-[#2c2c35] bg-[#17171d] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setVisionProvider("ollama")}
              className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                visionProvider === "ollama"
                  ? "bg-[#222c30] text-[#74a8b3]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Lokal
            </button>
            <button
              type="button"
              onClick={() => setVisionProvider("openai")}
              className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                visionProvider === "openai"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              API
            </button>
          </div>
        </div>

        <div className="rounded-md border border-[#282b33] bg-[#0f1014] px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
              <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
              <span>Director AI (Naskah, Cut &amp; Caption)</span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-400">
              {activeDirectorDisplay || "Belum dipilih"}
            </div>
          </div>
          <div className="inline-flex rounded border border-[#2c2c35] bg-[#17171d] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setDirectorProvider("ollama")}
              className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                directorProvider === "ollama"
                  ? "bg-[#222c30] text-[#74a8b3]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Lokal
            </button>
            <button
              type="button"
              onClick={() => setDirectorProvider("openai")}
              className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                directorProvider === "openai"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              API
            </button>
          </div>
        </div>
      </div>

      {isHybridMode && (
        <div className="rounded-md border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 leading-relaxed">
          Optimasi Hybrid Aktif: Hanya 1 model Ollama lokal yang dimuat di VRAM sehingga tidak ada bongkar-pasang model antar tahap, keep-alive diperpanjang menjadi 15 menit, dan model lokal dipre-warm paralel saat tahap API berjalan.
        </div>
      )}
    </div>
  );

  const handleInstallRecommendedPair = async () => {
    if (!hw) return;
    if (!isModelInstalled(hw.recommendedVisionModel)) {
      await downloadModel(hw.recommendedVisionModel);
    } else {
      setSelectedVisionModel(hw.recommendedVisionModel);
    }
    if (
      hw.recommendedDirectorModel !== hw.recommendedVisionModel &&
      !isModelInstalled(hw.recommendedDirectorModel)
    ) {
      await downloadModel(hw.recommendedDirectorModel);
    } else {
      setSelectedDirectorModel(hw.recommendedDirectorModel);
    }
  };

  const whisperCatalog =
    whisperModels.length > 0
      ? whisperModels
      : [
          { id: "tiny", label: "Tiny Float16", sizeLabel: "~75 MB", installed: false },
          { id: "base", label: "Base Float16", sizeLabel: "~142 MB", installed: false },
          { id: "small-q5_1", label: "Small Q5_1", sizeLabel: "~190 MB", installed: false },
          { id: "small-q8_0", label: "Small Q8_0", sizeLabel: "~264 MB", installed: false },
          { id: "small", label: "Small Float16", sizeLabel: "~466 MB", installed: false },
          { id: "medium-q5_0", label: "Medium Q5_0", sizeLabel: "~539 MB", installed: false },
          { id: "medium-q8_0", label: "Medium Q8_0", sizeLabel: "~823 MB", installed: false },
          { id: "medium", label: "Medium Float16", sizeLabel: "~1.46 GB", installed: false },
          { id: "large-v3-turbo-q5_0", label: "Large v3 Turbo Q5_0", sizeLabel: "~574 MB", installed: false },
          { id: "large-v3-turbo-q8_0", label: "Large v3 Turbo Q8_0", sizeLabel: "~874 MB", installed: false },
          { id: "large-v3-turbo", label: "Large v3 Turbo Float16", sizeLabel: "~1.55 GB", installed: false },
          { id: "large-v3-q5_0", label: "Large v3 Q5_0", sizeLabel: "~1.08 GB", installed: false },
          { id: "large-v3", label: "Large v3 Float16", sizeLabel: "~2.95 GB", installed: false },
        ];
  const whisperReadyCount = whisperCatalog.filter((m) => m.installed).length;
  const activeWhisper =
    whisperCatalog.find((m) => m.id === subtitleModelId) ??
    whisperCatalog.find((m) => m.id === "small") ??
    whisperCatalog[0];
  const whisperBusy = isDownloadingWhisperModel || isGeneratingSubtitles;
  const recommendedWhisperModel = hw?.whisperRecommendedModel ?? "small";
  const recommendedWhisperEntry = whisperCatalog.find(
    (m) => m.id === recommendedWhisperModel
  );

  const handleApplyWhisperRecommendation = async () => {
    setSubtitleModelId(recommendedWhisperModel);
    const recDev = hw?.whisperRecommendedDevice;
    if (recDev === "cuda" || recDev === "vulkan" || recDev === "cpu") {
      setSubtitleDevice("auto");
    }
    if (!recommendedWhisperEntry?.installed) {
      await runDownloadWhisperModel(recommendedWhisperModel);
    }
  };

  const renderStockImageKeysCard = () => (
    <div className="rounded-lg border border-[#2c2c32] bg-[#141416] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <KeyRound className="h-3.5 w-3.5 text-[#74a8b3]" />
            <span>Stock Gambar HD Opsional (Pexels &amp; Unsplash)</span>
          </div>
          <p className="text-[11px] text-zinc-400">
            Opsional untuk memperkaya sumber gambar Auto Gambar &amp; SFX selain Wikimedia/Bing.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowStockKeys((v) => !v)}
          className="inline-flex items-center gap-1 rounded border border-[#2f2f38] bg-[#1b1b20] px-2 py-1 text-[11px] text-zinc-300 hover:border-zinc-500 transition"
        >
          {showStockKeys ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
          {showStockKeys ? "Sembunyikan" : "Tampilkan"}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-zinc-400">Pexels API Key</label>
          <input
            type={showStockKeys ? "text" : "password"}
            value={pexelsApiKey}
            onChange={(e) => setPexelsApiKey(e.target.value)}
            placeholder="Kosongkan jika tidak memakai Pexels"
            className="w-full rounded-md border border-[#2c2c32] bg-[#101013] px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#74a8b3] focus:outline-none"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-zinc-400">Unsplash Access Key</label>
          <input
            type={showStockKeys ? "text" : "password"}
            value={unsplashAccessKey}
            onChange={(e) => setUnsplashAccessKey(e.target.value)}
            placeholder="Kosongkan jika tidak memakai Unsplash"
            className="w-full rounded-md border border-[#2c2c32] bg-[#101013] px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#74a8b3] focus:outline-none"
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl border border-[#2c2c32] bg-[#1b1b1e] overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2c2c32] bg-[#161618] px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#242429] border border-[#32323a] text-[#74a8b3]">
              <Boxes className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                AI Model Manager
              </h2>
              <p className="text-xs text-zinc-400">
                Kelola model Vision, Director (Ollama) &amp; Auto Caption (Whisper Float16) secara lokal
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleRefreshAll}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2c2c32] bg-[#242429] px-3 py-1.5 text-xs text-zinc-300 hover:text-white transition"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              onClick={() => setModelManagerOpen(false)}
              className="rounded-md border border-[#2c2c32] bg-[#242429] p-1.5 text-zinc-400 hover:text-white transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 border-b border-[#26262b] bg-[#141416] px-5 py-2 shrink-0">
          <button
            onClick={() => setModelManagerTab("ollama")}
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              modelManagerTab === "ollama"
                ? "border-[#74a8b3]/60 bg-[#5a9ca8]/15 text-[#74a8b3]"
                : "border-transparent bg-transparent text-zinc-400 hover:bg-[#1e1e24] hover:text-zinc-200"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>Ollama Lokal</span>
            <span className="rounded bg-[#222228] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              {installedModels.length}
            </span>
          </button>

          <button
            onClick={() => setModelManagerTab("openai")}
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              modelManagerTab === "openai"
                ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-200"
                : "border-transparent bg-transparent text-zinc-400 hover:bg-[#1e1e24] hover:text-zinc-200"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>OpenAI API / 9router</span>
            <span className="rounded bg-[#222228] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              {openaiModels.length}
            </span>
          </button>

          <button
            onClick={() => setModelManagerTab("whisper")}
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              modelManagerTab === "whisper"
                ? "border-violet-400/60 bg-violet-500/15 text-violet-200"
                : "border-transparent bg-transparent text-zinc-400 hover:bg-[#1e1e24] hover:text-zinc-200"
            }`}
          >
            <Captions className="h-3.5 w-3.5" />
            <span>Auto Caption (Whisper Float16)</span>
            <span className="rounded bg-[#222228] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              {whisperReadyCount}/{whisperCatalog.length}
            </span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {modelManagerTab !== "whisper" && renderUniversalRoutingBanner()}
          {modelManagerTab === "ollama" ? (
            <>
              {hw && (
                <div className="rounded-lg border border-[#74a8b3]/30 bg-[#141b1e] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#74a8b3]">
                      <Sparkles className="h-4 w-4" />
                      <span>Rekomendasi Sesuai Spesifikasi Device ({hw.deviceTier})</span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded bg-[#242429] border border-[#32323a] px-2 py-0.5 text-[11px] text-zinc-300">
                      <Cpu className="h-3 w-3 text-[#74a8b3]" />
                      {hw.gpuName}
                      {hw.gpuVramGb ? ` • ${hw.gpuVramGb.toFixed(1)} GB VRAM` : ""}
                      {` • ${hw.ramGb.toFixed(1)} GB RAM`}
                    </span>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed">
                    {hw.recommendationReason}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded bg-[#1b1b1e] border border-[#2c2c32] px-2.5 py-1 text-zinc-200">
                        Vision: <strong className="text-[#74a8b3]">{hw.recommendedVisionModel}</strong>
                      </span>
                      <span className="rounded bg-[#1b1b1e] border border-[#2c2c32] px-2.5 py-1 text-zinc-200">
                        Director: <strong className="text-white">{hw.recommendedDirectorModel}</strong>
                      </span>
                    </div>

                    <button
                      onClick={() => void handleInstallRecommendedPair()}
                      disabled={!ollamaOnline || Object.keys(pullingModels).length > 0}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#5a9ca8] px-3.5 py-1.5 text-xs font-semibold text-[#0b0c0e] hover:bg-[#6cb0bd] disabled:opacity-40 transition"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {isModelInstalled(hw.recommendedVisionModel) &&
                      isModelInstalled(hw.recommendedDirectorModel)
                        ? "Gunakan Rekomendasi"
                        : "Download & Pakai Rekomendasi"}
                    </button>
                  </div>
                </div>
              )}

              {envStatus && (
                <div className="rounded-lg border border-[#2c2c32] bg-[#141416] px-4 py-3 text-xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <HardDrive className="h-4 w-4 text-[#74a8b3] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11px] text-zinc-400">
                          Lokasi Download Model AI (OLLAMA_MODELS &amp; Whisper)
                        </div>
                        <div className="font-mono text-zinc-200 truncate">
                          {envStatus.modelsDir}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => void handleChangeModelsFolder()}
                      disabled={checkingEnv || Object.keys(pullingModels).length > 0}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#32323a] bg-[#242429] px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-[#74a8b3] hover:text-[#74a8b3] disabled:opacity-40 transition shrink-0"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Ubah Lokasi...
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#242429] text-[11px]">
                    <span className="text-zinc-400">
                      Cache Unduhan Tertinggal (partial / gagal):{" "}
                      <span className="font-mono text-zinc-200">
                        {formatBytes(downloadCacheSizeBytes)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void clearAppDownloadCache()}
                      disabled={
                        Object.keys(pullingModels).length > 0 || isDownloadingWhisperModel
                      }
                      className="inline-flex items-center gap-1.5 rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-40 transition"
                    >
                      <Trash2 className="h-3 w-3" />
                      Hapus Cache Download
                    </button>
                  </div>
                </div>
              )}

              {!ollamaOnline && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                  Daemon Ollama saat ini offline. Buka Environment Setup untuk menyalakan Ollama secara otomatis.
                </div>
              )}

              <form onSubmit={(e) => void handlePullCustom(e)} className="flex gap-2">
                <input
                  type="text"
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  placeholder="Nama custom model Ollama (contoh: qwen2.5vl:7b atau llama3.1:8b)"
                  className="flex-1 rounded-md border border-[#2c2c32] bg-[#141416] px-3.5 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#74a8b3] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!ollamaOnline || !customModel.trim()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#5a9ca8] px-4 py-2 text-xs font-semibold text-[#0b0c0e] hover:bg-[#6cb0bd] disabled:opacity-40 transition"
                >
                  <Plus className="h-4 w-4" />
                  Download Custom
                </button>
              </form>

              {modelError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
                  {modelError}
                </div>
              )}

              {Object.keys(pullingModels).length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#74a8b3]">
                    Sedang Mengunduh
                  </div>
                  {Object.values(pullingModels).map((pull) => {
                    const speedLabel = formatDownloadSpeed(pull.speedMbps);
                    return (
                      <div
                        key={pull.modelName}
                        className="rounded-lg border border-[#2c2c32] bg-[#141416] p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-white flex items-center gap-2">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#74a8b3]" />
                            {pull.modelName}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[#74a8b3]">
                              {pull.percent.toFixed(1)}%
                              {speedLabel ? ` • ${speedLabel}` : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() => void cancelDownloadModel(pull.modelName)}
                              className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 transition"
                            >
                              <XCircle className="h-3 w-3" />
                              Cancel
                            </button>
                          </div>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#242429]">
                          <div
                            className="h-full rounded-full bg-[#5a9ca8] transition-all duration-150"
                            style={{ width: `${Math.min(100, Math.max(2, pull.percent))}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-zinc-400">
                          <span>{pull.status}</span>
                          {pull.total > 0 && (
                            <span className="font-mono">
                              {formatBytes(pull.completed)} / {formatBytes(pull.total)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Katalog Model Terkurasi
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {recommendedModels.map((rec) => {
                    const pullInfo = pullingModels[rec.name];
                    const isPulling = Boolean(pullInfo);
                    const speedLabel = pullInfo ? formatDownloadSpeed(pullInfo.speedMbps) : "";
                    const isDeviceMatch =
                      hw &&
                      (rec.name === hw.recommendedVisionModel ||
                        rec.name === hw.recommendedDirectorModel);

                    return (
                      <div
                        key={rec.name}
                        className={`flex flex-col justify-between rounded-lg border p-3.5 gap-3 ${
                          isDeviceMatch
                            ? "border-[#74a8b3]/45 bg-[#141a1d]"
                            : "border-[#2c2c32] bg-[#141416]"
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-white">
                                {rec.name}
                              </span>
                              {isDeviceMatch && (
                                <span className="rounded bg-[#5a9ca8]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#74a8b3]">
                                  Cocok Device
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                  rec.role === "Vision"
                                    ? "bg-[#5a9ca8]/15 text-[#74a8b3]"
                                    : "bg-zinc-700/50 text-zinc-200"
                                }`}
                              >
                                {rec.role}
                              </span>
                              <span className="rounded bg-[#242429] px-2 py-0.5 text-[10px] text-zinc-300">
                                {rec.sizeLabel}
                              </span>
                            </div>
                          </div>
                          <div className="mt-1 text-[11px] font-medium text-emerald-400">
                            {rec.badge}
                          </div>
                          <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">
                            {rec.description}
                          </p>
                        </div>

                        {isPulling && pullInfo && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-mono text-[#74a8b3]">
                              <span className="truncate font-sans text-zinc-300">{pullInfo.status}</span>
                              <span className="shrink-0">
                                {pullInfo.percent.toFixed(1)}%
                                {speedLabel ? ` • ${speedLabel}` : ""}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#242429]">
                              <div
                                className="h-full rounded-full bg-[#5a9ca8] transition-all duration-150"
                                style={{ width: `${Math.min(100, Math.max(2, pullInfo.percent))}%` }}
                              />
                            </div>
                            {pullInfo.total > 0 && (
                              <div className="text-right text-[10px] font-mono text-zinc-400">
                                {formatBytes(pullInfo.completed)} / {formatBytes(pullInfo.total)}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-2 border-t border-[#24242a]">
                          {rec.installed ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Terinstal
                            </span>
                          ) : isPulling ? (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#74a8b3]">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Mengunduh{speedLabel ? ` (${speedLabel})` : "..."}
                            </span>
                          ) : (
                            <span className="text-[11px] text-zinc-500">Siap diunduh</span>
                          )}

                          {!rec.installed ? (
                            isPulling ? (
                              <button
                                type="button"
                                onClick={() => void cancelDownloadModel(rec.name)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25 transition"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                Cancel
                              </button>
                            ) : (
                              <button
                                onClick={() => void downloadModel(rec.name)}
                                disabled={!ollamaOnline}
                                className="inline-flex items-center gap-1.5 rounded-md bg-[#242429] border border-[#32323a] px-3 py-1.5 text-xs font-medium text-zinc-100 hover:border-[#74a8b3] hover:text-[#74a8b3] disabled:opacity-40 transition"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Download Model
                              </button>
                            )
                          ) : (
                            <button
                              onClick={() => {
                                if (rec.role === "Vision") {
                                  setVisionProvider("ollama");
                                  setSelectedVisionModel(rec.name);
                                } else {
                                  setDirectorProvider("ollama");
                                  setSelectedDirectorModel(rec.name);
                                }
                                setModelManagerOpen(false);
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-[#242429] border border-[#74a8b3]/40 px-3 py-1.5 text-xs font-medium text-[#74a8b3] hover:bg-[#5a9ca8]/10 transition"
                            >
                              Pakai Model
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Model Terinstal di Mesin Ini ({installedModels.length})
                </div>
                {installedModels.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#2c2c32] py-6 text-center text-xs text-zinc-500">
                    Belum ada model terinstal. Unduh minimal 1 Vision Model dan 1 Director Model di atas.
                  </div>
                ) : (
                  <div className="divide-y divide-[#24242a] rounded-lg border border-[#2c2c32] bg-[#141416]">
                    {installedModels.map((m) => {
                      const isBenchLoading = Boolean(benchLoading[`ollama:${m.name}`]);
                      return (
                        <div key={m.name} className="px-4 py-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="font-semibold text-zinc-100 truncate">{m.name}</span>
                              <span className="rounded bg-[#242429] px-2 py-0.5 text-[11px] text-zinc-400 shrink-0">
                                {m.sizeLabel}
                              </span>
                              {m.isVision && (
                                <span className="rounded bg-[#5a9ca8]/15 px-2 py-0.5 text-[10px] font-medium text-[#74a8b3] shrink-0">
                                  Vision
                                </span>
                              )}
                              {m.isDirector && (
                                <span className="rounded bg-zinc-700/50 px-2 py-0.5 text-[10px] font-medium text-zinc-200 shrink-0">
                                  Director
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void runModelBenchmark("ollama", m.name)}
                                disabled={!ollamaOnline || isBenchLoading}
                                className="inline-flex items-center gap-1 rounded-md border border-[#74a8b3]/40 bg-[#1a2226] px-2.5 py-1 text-[11px] font-medium text-[#74a8b3] hover:bg-[#5a9ca8]/15 disabled:opacity-40 transition"
                              >
                                {isBenchLoading ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Gauge className="h-3 w-3" />
                                )}
                                {isBenchLoading ? "Menguji..." : "Uji Benchmark Cepat"}
                              </button>
                              <button
                                onClick={() => void removeModel(m.name)}
                                className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 transition"
                              >
                                <Trash2 className="h-3 w-3" />
                                Hapus
                              </button>
                            </div>
                          </div>
                          {renderBenchmarkBadge("ollama", m.name)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {renderStockImageKeysCard()}
            </>
          ) : modelManagerTab === "openai" ? (
            <>
              <div className="rounded-lg border border-emerald-500/35 bg-[#121c18] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                    <Globe className="h-4 w-4" />
                    <span>OpenAI-Compatible API (9router / OpenAI / OpenRouter / LM Studio)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setAiProvider("ollama")}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        aiProvider === "ollama"
                          ? "border-[#74a8b3]/60 bg-[#5a9ca8]/20 text-[#74a8b3]"
                          : "border-[#2c2c32] bg-[#1a1a1f] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      Ollama Lokal
                    </button>
                    <button
                      onClick={() => setAiProvider("openai")}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        aiProvider === "openai"
                          ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                          : "border-[#2c2c32] bg-[#1a1a1f] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {aiProvider === "openai" ? "Aktif: API OpenAI" : "Aktifkan API OpenAI"}
                    </button>
                  </div>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Gunakan AI router lokal seperti <strong>9router</strong> atau endpoint OpenAI-compatible lain untuk analisis frame Vision, penyusunan alur Director, serta verifikasi gambar Auto Visual &amp; SFX.
                </p>
              </div>

              <div className="rounded-lg border border-[#2c2c32] bg-[#141416] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-zinc-400">Preset Cepat:</span>
                  {[
                    { label: "9router Lokal", url: "http://localhost:20128/v1" },
                    { label: "OpenAI Resmi", url: "https://api.openai.com/v1" },
                    { label: "OpenRouter", url: "https://openrouter.ai/api/v1" },
                    { label: "LM Studio", url: "http://localhost:1234/v1" },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setOpenaiBaseUrl(preset.url)}
                      className={`rounded border px-2.5 py-1 text-[11px] transition ${
                        openaiBaseUrl.trim() === preset.url
                          ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-200"
                          : "border-[#2f2f38] bg-[#1b1b20] text-zinc-300 hover:border-zinc-500"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-zinc-300">
                      Base URL Endpoint
                    </label>
                    <input
                      type="text"
                      value={openaiBaseUrl}
                      onChange={(e) => setOpenaiBaseUrl(e.target.value)}
                      placeholder="http://localhost:20128/v1"
                      className="w-full rounded-md border border-[#2c2c32] bg-[#101013] px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-400 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                      <KeyRound className="h-3 w-3 text-zinc-400" />
                      <span>API Key (opsional untuk router lokal)</span>
                    </label>
                    <div className="relative flex items-center">
                      <input
                        type={showApiKey ? "text" : "password"}
                        value={openaiApiKey}
                        onChange={(e) => setOpenaiApiKey(e.target.value)}
                        placeholder="sk-..."
                        className="w-full rounded-md border border-[#2c2c32] bg-[#101013] pl-3 pr-9 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((v) => !v)}
                        title={showApiKey ? "Sembunyikan API Key" : "Lihat API Key"}
                        className="absolute right-2 p-1 text-zinc-400 hover:text-zinc-200"
                      >
                        {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-[11px] text-zinc-400">
                    {openaiModels.length > 0 ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {openaiModels.length} model tersedia dari endpoint
                      </span>
                    ) : (
                      <span>Klik tombol di samping untuk mengambil daftar model (/models)</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={autoSelectBestModels}
                      disabled={openaiModels.length === 0}
                      className="rounded-md border border-[#32464b] bg-[#1c2629] px-3 py-1.5 text-xs font-medium text-[#74a8b3] hover:bg-[#233135] disabled:opacity-40 transition"
                    >
                      Auto Pilih
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void fetchOpenAiModels(false);
                      }}
                      disabled={isLoadingOpenAiModels}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#08120e] hover:bg-emerald-400 disabled:opacity-50 transition"
                    >
                      {isLoadingOpenAiModels ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {isLoadingOpenAiModels ? "Mengambil Model..." : "Ambil Daftar Model"}
                    </button>
                  </div>
                </div>

                {openaiError && (
                  <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                    {openaiError}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-[#2c2c32] bg-[#141416] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Pilih Model AI dari Daftar ({filteredOpenAiModels.length})
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      value={modelSearchQuery}
                      onChange={(e) => setModelSearchQuery(e.target.value)}
                      placeholder="Filter nama model..."
                      className="w-full rounded-md border border-[#2c2c32] bg-[#101013] pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#74a8b3] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                      <Eye className="h-3.5 w-3.5 text-[#74a8b3]" />
                      <span>Vision Model (Analisis Frame &amp; Verifikasi Gambar)</span>
                    </label>
                    <select
                      value={openaiVisionModel}
                      onChange={(e) => {
                        if (visionProvider !== "openai") setVisionProvider("openai");
                        setSelectedVisionModel(e.target.value);
                      }}
                      disabled={filteredOpenAiModels.length === 0 && !openaiVisionModel}
                      className="w-full rounded-md border border-[#2f2f38] bg-[#101013] px-3 py-2 text-xs font-medium text-zinc-100 focus:border-emerald-400 focus:outline-none cursor-pointer disabled:opacity-50"
                    >
                      {filteredOpenAiModels.length === 0 && !openaiVisionModel ? (
                        <option value="">Ambil daftar model terlebih dahulu</option>
                      ) : (
                        <>
                          {openaiVisionModel &&
                            !filteredOpenAiModels.some((m) => m.id === openaiVisionModel) && (
                              <option value={openaiVisionModel}>{openaiVisionModel}</option>
                            )}
                          {filteredOpenAiModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id} ({m.ownedBy})
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                      <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
                      <span>Director Model (Naskah, Cut &amp; Kata Kunci)</span>
                    </label>
                    <select
                      value={openaiDirectorModel}
                      onChange={(e) => {
                        if (directorProvider !== "openai") setDirectorProvider("openai");
                        setSelectedDirectorModel(e.target.value);
                      }}
                      disabled={filteredOpenAiModels.length === 0 && !openaiDirectorModel}
                      className="w-full rounded-md border border-[#2f2f38] bg-[#101013] px-3 py-2 text-xs font-medium text-zinc-100 focus:border-emerald-400 focus:outline-none cursor-pointer disabled:opacity-50"
                    >
                      {filteredOpenAiModels.length === 0 && !openaiDirectorModel ? (
                        <option value="">Ambil daftar model terlebih dahulu</option>
                      ) : (
                        <>
                          {openaiDirectorModel &&
                            !filteredOpenAiModels.some((m) => m.id === openaiDirectorModel) && (
                              <option value={openaiDirectorModel}>{openaiDirectorModel}</option>
                            )}
                          {filteredOpenAiModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id} ({m.ownedBy})
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  </div>
                </div>
              </div>

              {renderStockImageKeysCard()}
            </>
          ) : (
            <>
              {hw && (
                <div className="rounded-lg border border-violet-500/35 bg-[#171422] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-violet-300">
                      <Sparkles className="h-4 w-4" />
                      <span>Deteksi Hardware &amp; Rekomendasi Whisper</span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded bg-[#242429] border border-[#32323a] px-2 py-0.5 text-[11px] text-zinc-300">
                      <Cpu className="h-3 w-3 text-violet-300" />
                      {hw.gpuName}
                      {hw.gpuVramGb ? ` • ${hw.gpuVramGb.toFixed(1)} GB VRAM` : ""}
                      {` • ${hw.cpuCores} Core CPU • ${hw.ramGb.toFixed(1)} GB RAM`}
                    </span>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed">
                    {hw.whisperRecommendationReason ||
                      `Terdeteksi ${hw.gpuName} dan ${hw.cpuBrand} (${hw.cpuCores} core).`}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded bg-[#1b1b20] border border-[#2c2c34] px-2.5 py-1 text-zinc-200">
                        Rekomendasi Model:{" "}
                        <strong className="text-violet-300">{recommendedWhisperModel}</strong>
                      </span>
                      <span
                        className={`rounded border px-2 py-1 text-[11px] font-medium ${
                          hw.whisperCudaSupported
                            ? hw.whisperCudaReady
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                              : "border-sky-500/40 bg-sky-500/15 text-sky-300"
                            : hw.whisperVulkanSupported
                              ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                              : "border-zinc-600/40 bg-zinc-800/70 text-zinc-300"
                        }`}
                      >
                        {hw.whisperCudaSupported
                          ? hw.whisperCudaReady
                            ? "NVIDIA CUDA Siap"
                            : "CUDA Tersedia (Auto-Download)"
                          : hw.whisperVulkanSupported
                            ? "GPU Vulkan Siap"
                            : "Mode CPU"}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleApplyWhisperRecommendation()}
                      disabled={whisperBusy}
                      className="inline-flex items-center gap-1.5 rounded-md bg-violet-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-40 transition"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {recommendedWhisperEntry?.installed
                        ? "Gunakan Rekomendasi"
                        : "Download & Pakai Rekomendasi"}
                    </button>
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-violet-500/35 bg-[#171522] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-violet-300">
                    <Captions className="h-4 w-4" />
                    <span>Whisper Auto Caption • Presisi Penuh Float16</span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-medium ${
                      activeWhisper?.installed
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-amber-500/40 bg-amber-500/10 text-amber-300"
                    }`}
                  >
                    {activeWhisper?.installed ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        Model Aktif Siap
                      </>
                    ) : (
                      "Perlu Diunduh"
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-zinc-400">
                      Device Proses (Tersimpan Otomatis)
                    </div>
                    <select
                      value={subtitleDevice}
                      onChange={(e) =>
                        setSubtitleDevice(e.target.value as WhisperComputeDevice)
                      }
                      disabled={whisperBusy}
                      className="w-full rounded-md border border-[#32323a] bg-[#1b1b22] px-3 py-1.5 text-xs text-zinc-100 focus:border-violet-400 focus:outline-none disabled:opacity-40"
                    >
                      <option value="auto">
                        Auto (Prioritas GPU CUDA → Vulkan → CPU)
                      </option>
                      <option value="cuda">
                        GPU NVIDIA CUDA{" "}
                        {hw?.whisperCudaSupported ? `(${hw.gpuName})` : "(Jika Tersedia)"}
                      </option>
                      <option value="vulkan">
                        GPU Vulkan {hw?.whisperVulkanSupported ? "(Siap)" : "(Fallback CPU)"}
                      </option>
                      <option value="cpu">
                        CPU Only {hw?.cpuCores ? `(${hw.cpuCores} core)` : ""}
                      </option>
                    </select>
                  </div>

                  <div className="space-y-1 flex flex-col justify-end">
                    <div className="text-[11px] font-medium text-zinc-400">
                      Target Eksekusi Saat Proses
                    </div>
                    <div className="rounded-md border border-[#2c2c34] bg-[#141418] px-3 py-1.5 text-xs font-mono text-violet-200 truncate">
                      {resolveWhisperEffectiveDeviceLabel(subtitleDevice, hw)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="text-zinc-300">
                    Model aktif saat ini:{" "}
                    <strong className="text-white">{activeWhisper?.label}</strong>{" "}
                    <span className="font-mono text-[11px] text-zinc-400">
                      ({activeWhisper?.sizeLabel})
                    </span>
                  </div>
                  {envStatus && (
                    <button
                      onClick={() => void handleChangeModelsFolder()}
                      disabled={checkingEnv || whisperBusy}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#32323a] bg-[#242429] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-violet-400 hover:text-violet-200 disabled:opacity-40 transition"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Ubah Lokasi Storage
                    </button>
                  )}
                </div>

                {envStatus && (
                  <div className="space-y-2 pt-1 border-t border-violet-500/15">
                    <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                      <HardDrive className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                      <span className="truncate font-mono">
                        {envStatus.storageDir}\whisper-models
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-zinc-400">
                        Cache Unduhan Tertinggal:{" "}
                        <span className="font-mono text-zinc-200">
                          {formatBytes(downloadCacheSizeBytes)}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void clearAppDownloadCache()}
                        disabled={
                          Object.keys(pullingModels).length > 0 || isDownloadingWhisperModel
                        }
                        className="inline-flex items-center gap-1.5 rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-40 transition"
                      >
                        <Trash2 className="h-3 w-3" />
                        Hapus Cache Download
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {isDownloadingWhisperModel && subtitleProgress && (
                <div className="rounded-lg border border-violet-500/40 bg-[#141416] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-white flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                      {subtitleProgress.message}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-violet-300">
                        {subtitleProgress.pct}%
                        {formatDownloadSpeed(subtitleProgress.speedMbps)
                          ? ` • ${formatDownloadSpeed(subtitleProgress.speedMbps)}`
                          : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => void cancelDownloadWhisperModel()}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 transition"
                      >
                        <XCircle className="h-3 w-3" />
                        Cancel
                      </button>
                    </div>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#242429]">
                    <div
                      className="h-full rounded-full bg-violet-400 transition-all duration-150"
                      style={{ width: `${Math.min(100, Math.max(3, subtitleProgress.pct))}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Katalog Model Whisper (Float16 &amp; Kuantisasi Q5_0 / Q8_0)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {whisperCatalog.map((wm) => {
                    const meta = WHISPER_META[wm.id] ?? {
                      role: "Float16",
                      badge: "Model Speech-to-Text",
                      desc: "Model Whisper Float16 presisi penuh untuk transkripsi audio.",
                    };
                    const isSelected = subtitleModelId === wm.id;
                    const isThisDownloading =
                      isDownloadingWhisperModel && downloadingWhisperModelId === wm.id;
                    const whisperSpeed = isThisDownloading
                      ? formatDownloadSpeed(subtitleProgress?.speedMbps)
                      : "";

                    return (
                      <div
                        key={wm.id}
                        className={`flex flex-col justify-between rounded-lg border p-3.5 gap-3 transition ${
                          isSelected
                            ? "border-violet-400/60 bg-[#1a1724]"
                            : "border-[#2c2c32] bg-[#141416]"
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-semibold text-white truncate">
                                {wm.label}
                              </span>
                              {isSelected && (
                                <span className="rounded bg-violet-500/25 border border-violet-400/40 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200 shrink-0">
                                  Dipilih
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="rounded bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-300">
                                {meta.role}
                              </span>
                              <span className="rounded bg-[#242429] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                                {wm.sizeLabel}
                              </span>
                            </div>
                          </div>
                          <div className="mt-1 text-[11px] font-medium text-emerald-400">
                            {meta.badge}
                          </div>
                          <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">
                            {meta.desc}
                          </p>
                        </div>

                        {isThisDownloading && subtitleProgress && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-mono text-violet-300">
                              <span className="truncate font-sans text-zinc-300">
                                {subtitleProgress.message}
                              </span>
                              <span className="shrink-0">
                                {subtitleProgress.pct}%
                                {whisperSpeed ? ` • ${whisperSpeed}` : ""}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#242429]">
                              <div
                                className="h-full rounded-full bg-violet-400 transition-all duration-150"
                                style={{
                                  width: `${Math.min(100, Math.max(3, subtitleProgress.pct))}%`,
                                }}
                              />
                            </div>
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between pt-2 border-t border-[#24242a] gap-2">
                            {wm.installed ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Terinstal
                              </span>
                            ) : isThisDownloading ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-violet-300">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                Mengunduh{whisperSpeed ? ` (${whisperSpeed})` : "..."}
                              </span>
                            ) : (
                              <span className="text-[11px] text-zinc-500">
                                Siap diunduh
                              </span>
                            )}

                            <div className="flex items-center gap-1.5 flex-wrap justify-end">
                              {!wm.installed ? (
                                isThisDownloading ? (
                                  <button
                                    type="button"
                                    onClick={() => void cancelDownloadWhisperModel()}
                                    className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25 transition"
                                  >
                                    <XCircle className="h-3.5 w-3.5" />
                                    Cancel
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => void runDownloadWhisperModel(wm.id)}
                                    disabled={whisperBusy}
                                    className="inline-flex items-center gap-1.5 rounded-md bg-violet-600/80 hover:bg-violet-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40 transition"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    Download
                                  </button>
                                )
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void runModelBenchmark("whisper", wm.id)}
                                    disabled={whisperBusy || Boolean(benchLoading[`whisper:${wm.id}`])}
                                    className="inline-flex items-center gap-1 rounded-md border border-violet-400/40 bg-[#1e1b29] px-2.5 py-1.5 text-[11px] font-medium text-violet-200 hover:bg-violet-500/15 disabled:opacity-40 transition"
                                  >
                                    {benchLoading[`whisper:${wm.id}`] ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Gauge className="h-3 w-3" />
                                    )}
                                    {benchLoading[`whisper:${wm.id}`] ? "Menguji..." : "Uji Benchmark Cepat"}
                                  </button>
                                  <button
                                    onClick={() => {
                                      setSubtitleModelId(wm.id);
                                    }}
                                    className={`inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-medium transition ${
                                      isSelected
                                        ? "border-violet-400/60 bg-violet-500/20 text-violet-200"
                                        : "border-violet-500/40 bg-[#242429] text-violet-300 hover:bg-violet-500/15"
                                    }`}
                                  >
                                    {isSelected ? "Aktif" : "Pakai Model"}
                                  </button>
                                  <button
                                    onClick={() => void runDeleteWhisperModel(wm.id)}
                                    disabled={whisperBusy}
                                    title="Hapus file model Whisper lokal"
                                    className="inline-flex items-center justify-center rounded-md border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 disabled:opacity-40 transition"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                          {renderBenchmarkBadge("whisper", wm.id)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
