import React, { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  AlertCircle,
  Bell,
  Boxes,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  Cpu,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  Globe,
  Info,
  Loader2,
  Maximize,
  Minimize,
  RefreshCw,
  Save,
  Settings2,
  Sparkles,
  Trash2,
  Wand2,
  XCircle,
  Zap,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../store/useEditorStore";
import { formatElapsedClock } from "../lib/formatters";
import { toggleWindowFullscreen } from "../lib/tauriApi";

const HeaderElapsedTimer: React.FC<{ startedAt: number | null }> = ({ startedAt }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);
  if (!startedAt) return null;
  return (
    <span className="font-mono text-[10px] text-rose-200/90">
      {formatElapsedClock((now - startedAt) / 1000)}
    </span>
  );
};

export const TopHeaderBar: React.FC = () => {
  const {
    envStatus,
    ollamaOnline,
    installedModels,
    aiProvider,
    visionProvider,
    directorProvider,
    openaiBaseUrl,
    openaiModels,
    isLoadingOpenAiModels,
    setAiProvider,
    setVisionProvider,
    setDirectorProvider,
    fetchOpenAiModels,
    selectedVisionModel,
    selectedDirectorModel,
    setSelectedVisionModel,
    setSelectedDirectorModel,
    autoSelectBestModels,
    setModelManagerOpen,
    setSetupWizardOpen,
    updateInfo,
    checkingUpdate,
    checkForUpdates,
    rawVideos,
    masterAudio,
    audioClips,
    timelineClips,
    isGeneratingCut,
    isRunningFullAutoEdit,
    isGeneratingSubtitles,
    isDownloadingWhisperModel,
    isGeneratingVisualSfx,
    isExporting,
    autoCutProgress,
    subtitleProgress,
    visualSfxProgress,
    processStartedAt,
    runAutoGenerateCut,
    runAutoGenerateSubtitles,
    runFullAutoEdit,
    cancelAllProcesses,
    saveProject,
    loadProject,
    clearTimeline,
    clearProject,
    runExportVideo,
    notifications,
    markNotificationsRead,
    clearNotifications,
  } = useEditorStore(
    useShallow((s) => ({
      envStatus: s.envStatus,
      ollamaOnline: s.ollamaOnline,
      installedModels: s.installedModels,
      aiProvider: s.aiProvider,
      visionProvider: s.visionProvider,
      directorProvider: s.directorProvider,
      openaiBaseUrl: s.openaiBaseUrl,
      openaiModels: s.openaiModels,
      isLoadingOpenAiModels: s.isLoadingOpenAiModels,
      setAiProvider: s.setAiProvider,
      setVisionProvider: s.setVisionProvider,
      setDirectorProvider: s.setDirectorProvider,
      fetchOpenAiModels: s.fetchOpenAiModels,
      selectedVisionModel: s.selectedVisionModel,
      selectedDirectorModel: s.selectedDirectorModel,
      setSelectedVisionModel: s.setSelectedVisionModel,
      setSelectedDirectorModel: s.setSelectedDirectorModel,
      autoSelectBestModels: s.autoSelectBestModels,
      setModelManagerOpen: s.setModelManagerOpen,
      setSetupWizardOpen: s.setSetupWizardOpen,
      updateInfo: s.updateInfo,
      checkingUpdate: s.checkingUpdate,
      checkForUpdates: s.checkForUpdates,
      rawVideos: s.rawVideos,
      masterAudio: s.masterAudio,
      audioClips: s.audioClips,
      timelineClips: s.timelineClips,
      isGeneratingCut: s.isGeneratingCut,
      isRunningFullAutoEdit: s.isRunningFullAutoEdit,
      isGeneratingSubtitles: s.isGeneratingSubtitles,
      isDownloadingWhisperModel: s.isDownloadingWhisperModel,
      isGeneratingVisualSfx: s.isGeneratingVisualSfx,
      isExporting: s.isExporting,
      autoCutProgress: s.autoCutProgress,
      subtitleProgress: s.subtitleProgress,
      visualSfxProgress: s.visualSfxProgress,
      processStartedAt: s.processStartedAt,
      runAutoGenerateCut: s.runAutoGenerateCut,
      runAutoGenerateSubtitles: s.runAutoGenerateSubtitles,
      runFullAutoEdit: s.runFullAutoEdit,
      cancelAllProcesses: s.cancelAllProcesses,
      saveProject: s.saveProject,
      loadProject: s.loadProject,
      clearTimeline: s.clearTimeline,
      clearProject: s.clearProject,
      runExportVideo: s.runExportVideo,
      notifications: s.notifications,
      markNotificationsRead: s.markNotificationsRead,
      clearNotifications: s.clearNotifications,
    }))
  );

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [autoMenuOpen, setAutoMenuOpen] = useState(false);
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [isWindowFullscreen, setIsWindowFullscreen] = useState(false);

  useEffect(() => {
    void getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => {});
  }, []);

  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const aiMenuRef = useRef<HTMLDivElement | null>(null);
  const autoMenuRef = useRef<HTMLDivElement | null>(null);
  const notifMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!projectMenuOpen) {
      setConfirmResetAll(false);
    }
    if (!projectMenuOpen && !aiMenuOpen && !autoMenuOpen && !notifMenuOpen) return;

    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (projectMenuOpen && projectMenuRef.current && !projectMenuRef.current.contains(target)) {
        setProjectMenuOpen(false);
      }
      if (aiMenuOpen && aiMenuRef.current && !aiMenuRef.current.contains(target)) {
        setAiMenuOpen(false);
      }
      if (autoMenuOpen && autoMenuRef.current && !autoMenuRef.current.contains(target)) {
        setAutoMenuOpen(false);
      }
      if (notifMenuOpen && notifMenuRef.current && !notifMenuRef.current.contains(target)) {
        setNotifMenuOpen(false);
      }
    };

    window.addEventListener("mousedown", handleOutsideClick);
    return () => window.removeEventListener("mousedown", handleOutsideClick);
  }, [projectMenuOpen, aiMenuOpen, autoMenuOpen, notifMenuOpen]);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const hasUnreadError = notifications.some((n) => !n.read && n.type === "error");

  const isHybridMode = visionProvider !== directorProvider;
  const isAllOpenAi = visionProvider === "openai" && directorProvider === "openai";
  const isAllOllama = visionProvider === "ollama" && directorProvider === "ollama";
  const usesAnyOpenAi = visionProvider === "openai" || directorProvider === "openai";

  const visionModels = installedModels.filter((m) => m.isVision);
  const directorModels = installedModels.filter((m) => m.isDirector);
  const visionChoices = visionModels.length > 0 ? visionModels : installedModels;
  const directorChoices = directorModels.length > 0 ? directorModels : installedModels;
  const activeModelsSummary = [selectedVisionModel, selectedDirectorModel]
    .filter(Boolean)
    .join(" · ");

  const handleExportClick = async () => {
    const selected = await save({
      title: "Simpan Video Vertikal 9:16",
      defaultPath: "aishort_9x16.mp4",
      filters: [{ name: "MP4 Video", extensions: ["mp4"] }],
    });
    if (selected) {
      await runExportVideo(selected);
    }
  };

  const handleSaveProject = async () => {
    const selected = await save({
      title: "Simpan Project AIShort",
      defaultPath: "proyek_shorts.autocut.json",
      filters: [{ name: "AIShort Project", extensions: ["autocut.json", "json"] }],
    });
    if (selected) {
      await saveProject(selected);
    }
  };

  const handleOpenProject = async () => {
    const selected = await open({
      multiple: false,
      title: "Buka Project AIShort (.autocut.json)",
      filters: [{ name: "AIShort Project", extensions: ["json"] }],
    });
    if (typeof selected === "string") {
      await loadProject(selected);
    }
  };

  return (
    <header className="flex h-11 items-center justify-between gap-2 border-b border-[#26262b] bg-[#141417] px-3 shrink-0 select-none">
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#202428] border border-[#2f353b] text-[#74a8b3]">
            <Clapperboard className="h-3.5 w-3.5" />
          </div>
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-[13px] font-semibold tracking-tight text-zinc-100">
              AI<span className="text-[#74a8b3]">Short</span>
            </span>
            <button
              type="button"
              onClick={() => void checkForUpdates(false)}
              disabled={checkingUpdate}
              title={
                updateInfo?.hasUpdate
                  ? `Pembaruan v${updateInfo.latestVersion} tersedia — Klik untuk Update`
                  : "Klik untuk memeriksa pembaruan dari GitHub"
              }
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none transition ${
                updateInfo?.hasUpdate
                  ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                  : "border-[#303038] bg-[#222227] text-zinc-400 hover:border-[#4b4b58] hover:text-zinc-200"
              }`}
            >
              {checkingUpdate ? (
                <RefreshCw className="h-2.5 w-2.5 animate-spin" />
              ) : updateInfo?.hasUpdate ? (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              ) : null}
              <span>
                {updateInfo?.hasUpdate
                  ? `Update v${updateInfo.latestVersion}`
                  : updateInfo?.currentVersion || appVersion
                  ? `v${updateInfo?.currentVersion || appVersion}`
                  : "v..."}
              </span>
            </button>
          </div>
        </div>

        <span className="h-4 w-px bg-[#26262c] mx-0.5 shrink-0" />

        <div className="relative shrink-0" ref={projectMenuRef}>
          <button
            onClick={() => {
              setAiMenuOpen(false);
              setNotifMenuOpen(false);
              setProjectMenuOpen((prev) => !prev);
            }}
            disabled={isGeneratingCut || isExporting}
            title="Menu Project (Buka, Simpan & Reset)"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition disabled:opacity-40 ${
              projectMenuOpen
                ? "border-[#5a9ca8] bg-[#22282b] text-white"
                : "border-[#2c2c32] bg-[#1d1d21] text-zinc-200 hover:bg-[#25252b] hover:text-white"
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5 text-[#74a8b3] shrink-0" />
            <span>Project</span>
            <ChevronDown className="h-3 w-3 text-zinc-400 shrink-0" />
          </button>

          {projectMenuOpen && (
            <div className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-lg border border-[#32323a] bg-[#1a1a1f] p-1.5 shadow-2xl text-xs">
              <button
                onClick={() => {
                  setProjectMenuOpen(false);
                  void handleOpenProject();
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-zinc-200 hover:bg-[#25252d] transition"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#74a8b3] shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium text-zinc-100">Buka Project</div>
                  <div className="text-[10px] text-zinc-400">
                    Muat file project (.autocut.json)
                  </div>
                </div>
              </button>

              <button
                onClick={() => {
                  setProjectMenuOpen(false);
                  void handleSaveProject();
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-zinc-200 hover:bg-[#25252d] transition"
              >
                <Save className="h-3.5 w-3.5 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium text-zinc-100">Simpan Project</div>
                  <div className="text-[10px] text-zinc-400">
                    Simpan progres ke .autocut.json
                  </div>
                </div>
              </button>

              <div className="my-1.5 h-px bg-[#2a2a32]" />

              <button
                onClick={() => {
                  clearTimeline();
                  setProjectMenuOpen(false);
                }}
                disabled={timelineClips.length === 0}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-zinc-200 hover:bg-[#25252d] disabled:opacity-40 transition"
              >
                <Trash2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium">Bersihkan Timeline</div>
                  <div className="text-[10px] text-zinc-400">
                    Hapus klip timeline, media tetap ada
                  </div>
                </div>
              </button>

              {confirmResetAll ? (
                <button
                  onClick={() => {
                    clearProject();
                    setProjectMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md bg-rose-500/20 px-2.5 py-2 text-left text-rose-200 hover:bg-rose-500/30 transition"
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                  <div>
                    <div className="font-semibold">Klik lagi untuk Clear All</div>
                    <div className="text-[10px] text-rose-300/80">
                      Hapus semua video, audio & timeline
                    </div>
                  </div>
                </button>
              ) : (
                <button
                  onClick={() => setConfirmResetAll(true)}
                  disabled={
                    rawVideos.length === 0 &&
                    !masterAudio &&
                    audioClips.length === 0 &&
                    timelineClips.length === 0
                  }
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-rose-300 hover:bg-[#25252d] disabled:opacity-40 transition"
                >
                  <FilePlus2 className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                  <div>
                    <div className="font-medium">Clear Project (Baru)</div>
                    <div className="text-[10px] text-zinc-400">
                      Reset seluruh media & timeline
                    </div>
                  </div>
                </button>
              )}
            </div>
          )}
        </div>

        <button
          onClick={() => setSetupWizardOpen(true)}
          title={`${envStatus?.hardware.encoderBadge ?? "Checking GPU"} • ${
            ollamaOnline ? "Ollama Ready" : "Ollama Offline"
          } (Klik untuk pengaturan sistem)`}
          className="hidden md:inline-flex items-center gap-2 rounded-md border border-[#2c2c32] bg-[#1d1d21] px-2.5 py-1 text-[11px] whitespace-nowrap hover:border-[#3e3e48] hover:bg-[#232329] transition min-w-0"
        >
          <Cpu
            className={`h-3.5 w-3.5 shrink-0 ${
              envStatus?.hardware.isGpuAccelerated ? "text-[#74a8b3]" : "text-zinc-400"
            }`}
          />
          <span className="hidden 2xl:inline max-w-[175px] truncate font-medium text-zinc-200">
            {envStatus?.hardware.encoderBadge ?? "Checking GPU..."}
          </span>
          <span className="2xl:hidden font-medium text-zinc-200">
            {envStatus?.hardware.isGpuAccelerated ? "GPU" : "CPU"}
          </span>
          <span className="h-3 w-px bg-[#2c2c34] shrink-0" />
          <span className="flex items-center gap-1.5 shrink-0">
            <span
              className={`h-2 w-2 rounded-full ${
                ollamaOnline ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            <span className={ollamaOnline ? "text-emerald-400" : "text-amber-300"}>
              {ollamaOnline ? "Ollama Ready" : "Offline"}
            </span>
          </span>
        </button>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <div className="relative" ref={aiMenuRef}>
          <button
            onClick={() => {
              setProjectMenuOpen(false);
              setNotifMenuOpen(false);
              setAiMenuOpen((prev) => !prev);
            }}
            title="Pilih model Vision & Director atau kelola Model AI"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] whitespace-nowrap transition ${
              aiMenuOpen
                ? "border-[#5a9ca8] bg-[#22282b] text-white"
                : "border-[#2c2c32] bg-[#1d1d21] text-zinc-200 hover:bg-[#25252b] hover:text-white"
            }`}
          >
            <Boxes className="h-3.5 w-3.5 text-[#74a8b3] shrink-0" />
            <span className="font-medium">Model AI</span>
            {isHybridMode ? (
              <span className="rounded bg-amber-500/20 border border-amber-400/45 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                Hybrid
              </span>
            ) : isAllOpenAi ? (
              <span className="rounded bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                API
              </span>
            ) : null}
            {activeModelsSummary && (
              <span className="hidden lg:inline-block max-w-[185px] truncate rounded bg-[#141418] border border-[#2a2a32] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                {activeModelsSummary}
              </span>
            )}
            <ChevronDown className="h-3 w-3 text-zinc-400 shrink-0" />
          </button>

          {aiMenuOpen && (
            <div className="absolute right-0 top-full mt-1.5 z-50 w-80 rounded-lg border border-[#32323a] bg-[#1a1a1f] p-3 shadow-2xl space-y-3">
              <div className="flex items-center justify-between border-b border-[#26262e] pb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                  <Sparkles className="h-3.5 w-3.5 text-[#74a8b3]" />
                  <span>Universal Routing AI</span>
                </div>
                <button
                  onClick={autoSelectBestModels}
                  disabled={
                    ((visionProvider === "openai" || directorProvider === "openai") && openaiModels.length === 0 && installedModels.length === 0) ||
                    (isAllOllama && installedModels.length === 0) ||
                    (isAllOpenAi && openaiModels.length === 0) ||
                    isGeneratingCut
                  }
                  title="Pilih otomatis model terbaik sesuai provider per peran"
                  className="rounded border border-[#32464b] bg-[#202d30] px-2 py-0.5 text-[10px] font-medium text-[#74a8b3] hover:bg-[#28393d] disabled:opacity-40 transition"
                >
                  Auto Pilih
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-md border border-[#2a2a33] bg-[#131317] p-1">
                <button
                  onClick={() => setAiProvider("ollama")}
                  disabled={isGeneratingCut}
                  className={`inline-flex items-center justify-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium transition ${
                    isAllOllama
                      ? "bg-[#222c30] text-[#74a8b3] border border-[#3a555c]"
                      : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                  }`}
                >
                  <Cpu className="h-3 w-3" />
                  <span>Semua Lokal</span>
                </button>
                <button
                  onClick={() => {
                    if (!isHybridMode) {
                      setVisionProvider("openai");
                      setDirectorProvider("ollama");
                    }
                  }}
                  disabled={isGeneratingCut}
                  title="Gabungkan 1 model lokal + 1 model API agar VRAM tanpa swap"
                  className={`inline-flex items-center justify-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium transition ${
                    isHybridMode
                      ? "bg-amber-500/20 text-amber-200 border border-amber-400/45"
                      : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Hybrid</span>
                </button>
                <button
                  onClick={() => setAiProvider("openai")}
                  disabled={isGeneratingCut}
                  className={`inline-flex items-center justify-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium transition ${
                    isAllOpenAi
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                      : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                  }`}
                >
                  <Globe className="h-3 w-3" />
                  <span>Semua API</span>
                </button>
              </div>

              {isHybridMode && (
                <div className="rounded border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-200 leading-snug">
                  Mode Hybrid Aktif: hanya 1 model lokal di VRAM (tanpa swap, warm 15m).
                </div>
              )}

              {usesAnyOpenAi && (
                <div className="flex items-center justify-between gap-2 rounded border border-[#282832] bg-[#131317] px-2.5 py-1.5">
                  <span className="truncate font-mono text-[10px] text-zinc-400" title={openaiBaseUrl}>
                    {openaiBaseUrl || "http://localhost:20128/v1"}
                  </span>
                  <button
                    onClick={() => void fetchOpenAiModels(false)}
                    disabled={isLoadingOpenAiModels || isGeneratingCut}
                    title="Ambil ulang daftar model dari endpoint OpenAI / 9router"
                    className="inline-flex items-center gap-1 rounded border border-[#32464b] bg-[#1e2a2d] px-2 py-0.5 text-[10px] font-medium text-[#74a8b3] hover:bg-[#26363a] disabled:opacity-40 shrink-0 transition"
                  >
                    <RefreshCw className={`h-2.5 w-2.5 ${isLoadingOpenAiModels ? "animate-spin" : ""}`} />
                    <span>{isLoadingOpenAiModels ? "Memuat..." : "Sync List"}</span>
                  </button>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                      <Eye className="h-3 w-3 text-[#74a8b3]" />
                      <span>Vision (Frame)</span>
                    </label>
                    <div className="inline-flex rounded border border-[#2a2a33] bg-[#131317] p-0.5">
                      <button
                        type="button"
                        onClick={() => setVisionProvider("ollama")}
                        disabled={isGeneratingCut}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                          visionProvider === "ollama"
                            ? "bg-[#222c30] text-[#74a8b3]"
                            : "text-zinc-500 hover:text-zinc-300"
                        }`}
                      >
                        Lokal
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisionProvider("openai")}
                        disabled={isGeneratingCut}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                          visionProvider === "openai"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "text-zinc-500 hover:text-zinc-300"
                        }`}
                      >
                        API
                      </button>
                    </div>
                  </div>
                  {visionProvider === "openai" ? (
                    <select
                      value={selectedVisionModel}
                      onChange={(e) => setSelectedVisionModel(e.target.value)}
                      disabled={(openaiModels.length === 0 && !selectedVisionModel) || isGeneratingCut}
                      className="w-full rounded-md border border-[#2f2f38] bg-[#131316] px-2.5 py-1.5 text-xs font-medium text-zinc-100 focus:border-emerald-400 focus:outline-none cursor-pointer disabled:opacity-50"
                    >
                      {openaiModels.length === 0 && !selectedVisionModel ? (
                        <option value="">Klik Sync List / Atur API</option>
                      ) : (
                        <>
                          {selectedVisionModel && !openaiModels.some((m) => m.id === selectedVisionModel) && (
                            <option value={selectedVisionModel}>{selectedVisionModel}</option>
                          )}
                          {openaiModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id}
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  ) : (
                    <select
                      value={selectedVisionModel}
                      onChange={(e) => setSelectedVisionModel(e.target.value)}
                      disabled={(visionChoices.length === 0 && !selectedVisionModel) || isGeneratingCut}
                      className="w-full rounded-md border border-[#2f2f38] bg-[#131316] px-2.5 py-1.5 text-xs font-medium text-zinc-100 focus:border-[#5a9ca8] focus:outline-none cursor-pointer disabled:opacity-50"
                    >
                      {visionChoices.length === 0 && !selectedVisionModel ? (
                        <option value="">Belum ada model</option>
                      ) : (
                        <>
                          {selectedVisionModel &&
                            !visionChoices.some((m) => m.name === selectedVisionModel) && (
                              <option value={selectedVisionModel}>{selectedVisionModel}</option>
                            )}
                          {visionChoices.map((m) => (
                            <option key={m.name} value={m.name}>
                              {m.name} ({m.sizeLabel})
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                      <Sparkles className="h-3 w-3 text-zinc-300" />
                      <span>Director (Cut &amp; Teks)</span>
                    </label>
                    <div className="inline-flex rounded border border-[#2a2a33] bg-[#131317] p-0.5">
                      <button
                        type="button"
                        onClick={() => setDirectorProvider("ollama")}
                        disabled={isGeneratingCut}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                          directorProvider === "ollama"
                            ? "bg-[#222c30] text-[#74a8b3]"
                            : "text-zinc-500 hover:text-zinc-300"
                        }`}
                      >
                        Lokal
                      </button>
                      <button
                        type="button"
                        onClick={() => setDirectorProvider("openai")}
                        disabled={isGeneratingCut}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                          directorProvider === "openai"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "text-zinc-500 hover:text-zinc-300"
                        }`}
                      >
                        API
                      </button>
                    </div>
                  </div>
                  {directorProvider === "openai" ? (
                    <select
                      value={selectedDirectorModel}
                      onChange={(e) => setSelectedDirectorModel(e.target.value)}
                      disabled={(openaiModels.length === 0 && !selectedDirectorModel) || isGeneratingCut}
                      className="w-full rounded-md border border-[#2f2f38] bg-[#131316] px-2.5 py-1.5 text-xs font-medium text-zinc-100 focus:border-emerald-400 focus:outline-none cursor-pointer disabled:opacity-50"
                    >
                      {openaiModels.length === 0 && !selectedDirectorModel ? (
                        <option value="">Klik Sync List / Atur API</option>
                      ) : (
                        <>
                          {selectedDirectorModel && !openaiModels.some((m) => m.id === selectedDirectorModel) && (
                            <option value={selectedDirectorModel}>{selectedDirectorModel}</option>
                          )}
                          {openaiModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id}
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  ) : (
                    <select
                      value={selectedDirectorModel}
                      onChange={(e) => setSelectedDirectorModel(e.target.value)}
                      disabled={(directorChoices.length === 0 && !selectedDirectorModel) || isGeneratingCut}
                      className="w-full rounded-md border border-[#2f2f38] bg-[#131316] px-2.5 py-1.5 text-xs font-medium text-zinc-100 focus:border-[#5a9ca8] focus:outline-none cursor-pointer disabled:opacity-50"
                    >
                      {directorChoices.length === 0 && !selectedDirectorModel ? (
                        <option value="">Belum ada model</option>
                      ) : (
                        <>
                          {selectedDirectorModel &&
                            !directorChoices.some((m) => m.name === selectedDirectorModel) && (
                              <option value={selectedDirectorModel}>{selectedDirectorModel}</option>
                            )}
                          {directorChoices.map((m) => (
                            <option key={m.name} value={m.name}>
                              {m.name} ({m.sizeLabel})
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  )}
                </div>
              </div>

              <div className="border-t border-[#26262e] pt-2.5 space-y-1">
                <button
                  onClick={() => {
                    setAiMenuOpen(false);
                    setModelManagerOpen(true, aiProvider === "openai" ? "openai" : "ollama");
                  }}
                  className="flex w-full items-center justify-between rounded-md border border-[#2e2e36] bg-[#222228] px-2.5 py-2 text-xs font-medium text-zinc-100 hover:bg-[#2a2a32] transition"
                >
                  <span className="flex items-center gap-2">
                    <Boxes className="h-3.5 w-3.5 text-[#74a8b3]" />
                    <span>Kelola Provider &amp; Model AI</span>
                  </span>
                  <span className="text-[10px] text-zinc-400">Ollama / 9router</span>
                </button>

                <button
                  onClick={() => {
                    setAiMenuOpen(false);
                    setSetupWizardOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[11px] text-zinc-400 hover:bg-[#23232a] hover:text-zinc-200 transition"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  <span>Cek Hardware, Engine & Cache</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <span className="h-4 w-px bg-[#26262c] mx-0.5 shrink-0" />

        {isGeneratingCut ||
        isRunningFullAutoEdit ||
        isGeneratingSubtitles ||
        isDownloadingWhisperModel ||
        isGeneratingVisualSfx ? (
          <button
            onClick={() => void cancelAllProcesses()}
            title="Batalkan semua proses aktif sekarang"
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/50 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/25 whitespace-nowrap transition"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>
              {isGeneratingCut
                ? `${Math.round(autoCutProgress?.percent ?? 0)}%`
                : isGeneratingSubtitles || isDownloadingWhisperModel
                ? `${Math.round(subtitleProgress?.pct ?? 0)}%`
                : isGeneratingVisualSfx
                ? `${Math.round(visualSfxProgress?.pct ?? 0)}%`
                : isRunningFullAutoEdit
                ? "Auto Edit"
                : "Proses"}
            </span>
            <HeaderElapsedTimer startedAt={processStartedAt} />
            <XCircle className="h-3.5 w-3.5 ml-0.5" />
            <span>Batal</span>
          </button>
        ) : (
          <div className="relative inline-flex items-center shrink-0" ref={autoMenuRef}>
            <button
              onClick={() => void runAutoGenerateCut()}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 rounded-l-md border border-[#32323a] bg-[#25252c] px-2.5 py-1 text-[11px] font-medium text-zinc-100 hover:bg-[#2f2f38] disabled:opacity-45 whitespace-nowrap transition"
            >
              <Wand2 className="h-3.5 w-3.5 text-[#74a8b3]" />
              <span>Auto-Generate Cut</span>
            </button>
            <button
              onClick={() => {
                setProjectMenuOpen(false);
                setAiMenuOpen(false);
                setNotifMenuOpen(false);
                setAutoMenuOpen((prev) => !prev);
              }}
              disabled={isExporting}
              title="Pilihan alur otomatis (Cut saja / Auto Edit 1-Klik)"
              className="inline-flex items-center justify-center rounded-r-md border border-l-0 border-[#32323a] bg-[#212128] px-1.5 py-1 text-zinc-300 hover:bg-[#2f2f38] hover:text-white disabled:opacity-45 transition"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            {autoMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 z-50 w-64 rounded-lg border border-[#32323a] bg-[#1a1a1f] p-1.5 shadow-2xl text-xs">
                <button
                  onClick={() => {
                    setAutoMenuOpen(false);
                    void runAutoGenerateCut();
                  }}
                  className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-zinc-200 hover:bg-[#25252d] transition"
                >
                  <Wand2 className="h-3.5 w-3.5 text-[#74a8b3] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-zinc-100">Auto-Generate Cut</div>
                    <div className="text-[10px] text-zinc-400">
                      Analisis adegan &amp; susun klip sesuai audio
                    </div>
                  </div>
                </button>
                <button
                  onClick={() => {
                    setAutoMenuOpen(false);
                    void runAutoGenerateSubtitles();
                  }}
                  className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-zinc-200 hover:bg-[#25252d] transition"
                >
                  <Sparkles className="h-3.5 w-3.5 text-violet-300 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium text-violet-200">Auto-Caption Saja (Video)</div>
                    <div className="text-[10px] text-zinc-400">
                      Transkripsi suara video langsung ke subtitle
                    </div>
                  </div>
                </button>
                <button
                  onClick={() => {
                    setAutoMenuOpen(false);
                    void runFullAutoEdit();
                  }}
                  className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-zinc-200 hover:bg-[#25252d] transition"
                >
                  <Zap className="h-3.5 w-3.5 text-amber-300 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-amber-200">Auto Edit Penuh (1-Klik)</div>
                    <div className="text-[10px] text-zinc-400">
                      Auto Caption → Cut Video → Gambar &amp; SFX
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>
        )}

        <button
          onClick={() => void handleExportClick()}
          disabled={
            isExporting ||
            isGeneratingCut ||
            timelineClips.length === 0
          }
          className="inline-flex items-center gap-1.5 rounded-md bg-[#5a9ca8] px-3 py-1 text-[11px] font-semibold text-[#0b0c0e] hover:bg-[#6cb0bd] disabled:opacity-40 whitespace-nowrap transition"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Export</span>
        </button>

        <div className="relative" ref={notifMenuRef}>
          <button
            onClick={() => {
              setProjectMenuOpen(false);
              setAiMenuOpen(false);
              const next = !notifMenuOpen;
              setNotifMenuOpen(next);
              if (next && unreadCount > 0) {
                markNotificationsRead();
              }
            }}
            title="Notifikasi penting sesi ini"
            className={`relative inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
              notifMenuOpen
                ? "border-[#5a9ca8] bg-[#22282b] text-zinc-100"
                : "border-[#2c2c32] bg-[#1d1d21] text-zinc-300 hover:bg-[#25252b] hover:text-white"
            }`}
          >
            <Bell className="h-3.5 w-3.5" />
            {unreadCount > 0 && (
              <span
                className={`absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold text-[#0b0c0e] ${
                  hasUnreadError ? "bg-rose-400" : "bg-[#74a8b3]"
                }`}
              >
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
          </button>

          {notifMenuOpen && (
            <div className="absolute right-0 top-full mt-1.5 z-50 w-80 rounded-lg border border-[#32323a] bg-[#1a1a1f] shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#282830] bg-[#151519] px-3 py-2">
                <span className="text-[11px] font-semibold text-zinc-200">
                  Notifikasi Penting
                </span>
                {notifications.length > 0 && (
                  <button
                    onClick={clearNotifications}
                    className="text-[10px] text-zinc-400 hover:text-zinc-200 transition"
                  >
                    Bersihkan
                  </button>
                )}
              </div>

              {notifications.length === 0 ? (
                <div className="px-3 py-6 text-center text-[11px] text-zinc-500">
                  Belum ada notifikasi penting pada sesi ini.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-[#24242b]">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start gap-2.5 px-3 py-2.5 text-[11px] hover:bg-[#202026]"
                    >
                      {n.type === "error" ? (
                        <AlertCircle className="h-3.5 w-3.5 text-rose-400 shrink-0 mt-0.5" />
                      ) : n.type === "success" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#74a8b3] shrink-0 mt-0.5" />
                      ) : (
                        <Info className="h-3.5 w-3.5 text-zinc-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-zinc-200 leading-snug break-words">
                          {n.text}
                        </p>
                        <span className="block font-mono text-[9px] text-zinc-500">
                          {n.timeLabel}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            void toggleWindowFullscreen()
              .then((fs) => setIsWindowFullscreen(fs))
              .catch(() => {});
          }}
          title={isWindowFullscreen ? "Keluar Layar Penuh Aplikasi (F11)" : "Layar Penuh Aplikasi (F11)"}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#2c2c32] bg-[#1d1d21] text-zinc-300 hover:bg-[#25252b] hover:text-white transition"
        >
          {isWindowFullscreen ? (
            <Minimize className="h-3.5 w-3.5 text-[#74a8b3]" />
          ) : (
            <Maximize className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </header>
  );
};
