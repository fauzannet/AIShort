import React, { Suspense, lazy, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  AlertCircle,
  Captions,
  Cpu,
  Gauge,
  History,
  Image as ImageIcon,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { getTimelineTotalDuration, useEditorStore } from "./store/useEditorStore";
import {
  formatElapsedClock,
  formatTelemetrySpeedSummary,
  resolveWhisperEffectiveDeviceLabel,
} from "./lib/formatters";
import { toggleWindowFullscreen } from "./lib/tauriApi";

const ProcessElapsedTimer: React.FC<{ startedAt: number | null }> = ({ startedAt }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);
  if (!startedAt) return null;
  return (
    <span className="font-mono text-[10px] text-zinc-400">
      Berjalan {formatElapsedClock((now - startedAt) / 1000)}
    </span>
  );
};
import type {
  AiSpeedTelemetryEvent,
  AppUpdateProgressEvent,
  AutoCutProgressEvent,
  DefaultBgmProgressEvent,
  ExportProgressEvent,
  ModelPullProgressEvent,
  SetupProgressEvent,
  SubtitleProgressEvent,
  VideoProxyReadyEvent,
  VisualSfxProgressEvent,
} from "./types/editor";
import { TopHeaderBar } from "./components/TopHeaderBar";
import { LeftMediaPanel } from "./components/LeftMediaPanel";
import { CenterPreviewPlayer } from "./components/CenterPreviewPlayer";
import { RightDetailsPanel } from "./components/RightDetailsPanel";
import { BottomMagneticTimeline } from "./components/BottomMagneticTimeline";

const SetupWizardModal = lazy(() =>
  import("./components/SetupWizardModal").then((m) => ({
    default: m.SetupWizardModal,
  }))
);
const ModelManagerModal = lazy(() =>
  import("./components/ModelManagerModal").then((m) => ({
    default: m.ModelManagerModal,
  }))
);
const ExportProgressModal = lazy(() =>
  import("./components/ExportProgressModal").then((m) => ({
    default: m.ExportProgressModal,
  }))
);
const ReplaceClipModal = lazy(() =>
  import("./components/ReplaceClipModal").then((m) => ({
    default: m.ReplaceClipModal,
  }))
);
const UpdateModal = lazy(() =>
  import("./components/UpdateModal").then((m) => ({
    default: m.UpdateModal,
  }))
);

export function App() {
  const {
    refreshEnvironment,
    setSetupProgress,
    setPullProgress,
    setAutoCutProgress,
    setExportProgress,
    setSubtitleProgress,
    setVisualSfxProgress,
    setDefaultBgmProgress,
    setUpdateProgress,
    pushAiSpeedTelemetry,
    setVideoProxyPath,
    checkForUpdates,
    undoTimeline,
    redoTimeline,
    splitClipAtPlayhead,
    isGeneratingCut,
    autoCutProgress,
    cancelAllProcesses,
    isGeneratingSubtitles,
    isDownloadingWhisperModel,
    subtitleProgress,
    isGeneratingVisualSfx,
    visualSfxProgress,
    aiSpeedTelemetry,
    aiTelemetryHistory,
    aiProvider,
    selectedVisionModel,
    selectedDirectorModel,
    subtitleModelId,
    subtitleDevice,
    envStatus,
    processStartedAt,
    autosaveDraftAvailable,
    checkAutosaveDraft,
    persistAutosaveDraft,
    restoreAutosaveDraft,
    dismissAutosaveDraft,
    rawVideos,
    masterAudio,
    timelineClips,
    audioClips,
    visualCues,
    textClips,
    subtitleCues,
  } = useEditorStore(
    useShallow((s) => ({
      refreshEnvironment: s.refreshEnvironment,
      setSetupProgress: s.setSetupProgress,
      setPullProgress: s.setPullProgress,
      setAutoCutProgress: s.setAutoCutProgress,
      setExportProgress: s.setExportProgress,
      setSubtitleProgress: s.setSubtitleProgress,
      setVisualSfxProgress: s.setVisualSfxProgress,
      setDefaultBgmProgress: s.setDefaultBgmProgress,
      setUpdateProgress: s.setUpdateProgress,
      pushAiSpeedTelemetry: s.pushAiSpeedTelemetry,
      setVideoProxyPath: s.setVideoProxyPath,
      checkForUpdates: s.checkForUpdates,
      undoTimeline: s.undoTimeline,
      redoTimeline: s.redoTimeline,
      splitClipAtPlayhead: s.splitClipAtPlayhead,
      isGeneratingCut: s.isGeneratingCut,
      autoCutProgress: s.autoCutProgress,
      cancelAllProcesses: s.cancelAllProcesses,
      isGeneratingSubtitles: s.isGeneratingSubtitles,
      isDownloadingWhisperModel: s.isDownloadingWhisperModel,
      subtitleProgress: s.subtitleProgress,
      isGeneratingVisualSfx: s.isGeneratingVisualSfx,
      visualSfxProgress: s.visualSfxProgress,
      aiSpeedTelemetry: s.aiSpeedTelemetry,
      aiTelemetryHistory: s.aiTelemetryHistory,
      aiProvider: s.aiProvider,
      selectedVisionModel: s.selectedVisionModel,
      selectedDirectorModel: s.selectedDirectorModel,
      subtitleModelId: s.subtitleModelId,
      subtitleDevice: s.subtitleDevice,
      envStatus: s.envStatus,
      processStartedAt: s.processStartedAt,
      autosaveDraftAvailable: s.autosaveDraftAvailable,
      checkAutosaveDraft: s.checkAutosaveDraft,
      persistAutosaveDraft: s.persistAutosaveDraft,
      restoreAutosaveDraft: s.restoreAutosaveDraft,
      dismissAutosaveDraft: s.dismissAutosaveDraft,
      rawVideos: s.rawVideos,
      masterAudio: s.masterAudio,
      timelineClips: s.timelineClips,
      audioClips: s.audioClips,
      visualCues: s.visualCues,
      textClips: s.textClips,
      subtitleCues: s.subtitleCues,
    }))
  );

  const [leftWidth, setLeftWidth] = useState(356);
  const [rightWidth, setRightWidth] = useState(276);
  const [timelineHeight, setTimelineHeight] = useState(330);
  const [aiInspectorOpen, setAiInspectorOpen] = useState(false);

  const startPaneResize = (
    e: React.MouseEvent,
    axis: "x" | "y",
    initialVal: number,
    sign: 1 | -1,
    minVal: number,
    maxVal: number,
    setter: (v: number) => void
  ) => {
    e.preventDefault();
    const startPos = axis === "x" ? e.clientX : e.clientY;
    document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";

    let rafId = 0;
    let latestPos = startPos;
    let scheduled = false;

    const onMove = (moveEvt: MouseEvent) => {
      latestPos = axis === "x" ? moveEvt.clientX : moveEvt.clientY;
      if (!scheduled) {
        scheduled = true;
        rafId = requestAnimationFrame(() => {
          const delta = (latestPos - startPos) * sign;
          const clamped = Math.max(minVal, Math.min(maxVal, initialVal + delta));
          setter(clamped);
          scheduled = false;
        });
      }
    };

    const onUp = () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  useEffect(() => {
    void refreshEnvironment();
    void checkAutosaveDraft();
    const updateTimer = window.setTimeout(() => {
      void checkForUpdates(true);
    }, 1800);

    const unlistenSetup = listen<SetupProgressEvent>("setup-progress", (e) => {
      setSetupProgress(e.payload);
    });
    const unlistenPull = listen<ModelPullProgressEvent>(
      "ollama-pull-progress",
      (e) => {
        setPullProgress(e.payload);
      }
    );
    const unlistenAutoCut = listen<AutoCutProgressEvent>(
      "auto-cut-progress",
      (e) => {
        setAutoCutProgress(e.payload);
      }
    );
    const unlistenExport = listen<ExportProgressEvent>(
      "export-progress",
      (e) => {
        setExportProgress(e.payload);
      }
    );
    const unlistenSubtitle = listen<SubtitleProgressEvent>(
      "subtitle-progress",
      (e) => {
        setSubtitleProgress(e.payload);
      }
    );
    const unlistenVisualSfx = listen<VisualSfxProgressEvent>(
      "visual-sfx-progress",
      (e) => {
        setVisualSfxProgress(e.payload);
      }
    );
    const unlistenDefaultBgm = listen<DefaultBgmProgressEvent>(
      "default-bgm-progress",
      (e) => {
        setDefaultBgmProgress(e.payload);
      }
    );
    const unlistenUpdate = listen<AppUpdateProgressEvent>(
      "app-update-progress",
      (e) => {
        setUpdateProgress(e.payload);
      }
    );
    const unlistenTelemetry = listen<AiSpeedTelemetryEvent>(
      "ai-speed-telemetry",
      (e) => {
        pushAiSpeedTelemetry(e.payload);
      }
    );
    const unlistenProxy = listen<VideoProxyReadyEvent>(
      "video-proxy-ready",
      (e) => {
        setVideoProxyPath(e.payload.videoId, e.payload.proxyPath);
      }
    );

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        void toggleWindowFullscreen().catch(() => {});
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.code === "Space" || e.key === " ") {
        const state = useEditorStore.getState();
        if (
          state.setupWizardOpen ||
          state.modelManagerOpen ||
          state.updateModalOpen ||
          state.replaceTargetClipId !== null ||
          state.isGeneratingCut
        ) {
          return;
        }
        e.preventDefault();
        if (target && tag === "button") {
          target.blur();
        }
        const activeRaw =
          state.previewMode === "raw"
            ? state.rawVideos.find((v) => v.id === state.activeRawPreviewId)
            : null;
        const maxDur =
          state.previewMode === "raw" && activeRaw
            ? activeRaw.duration
            : getTimelineTotalDuration(
                state.masterAudio,
                state.audioClips,
                state.timelineClips
              );
        if (maxDur <= 0) {
          return;
        }
        if (!state.isPlaying && state.currentTime >= maxDur - 0.05) {
          state.setCurrentTime(0);
        }
        state.setIsPlaying(!state.isPlaying);
        return;
      }

      const lowerKey = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && lowerKey === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          redoTimeline();
        } else {
          undoTimeline();
        }
      } else if ((e.ctrlKey || e.metaKey) && lowerKey === "y") {
        e.preventDefault();
        redoTimeline();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const state = useEditorStore.getState();
        if (lowerKey === "s") {
          e.preventDefault();
          splitClipAtPlayhead();
        } else if (lowerKey === "a") {
          e.preventDefault();
          state.setTimelineTool("select");
        } else if (lowerKey === "b") {
          e.preventDefault();
          state.setTimelineTool("blade");
        } else if (lowerKey === "y") {
          e.preventDefault();
          state.setTimelineTool("slip");
        } else if (lowerKey === "q") {
          e.preventDefault();
          state.trimClipSideToPlayhead("left");
        } else if (lowerKey === "w") {
          e.preventDefault();
          state.trimClipSideToPlayhead("right");
        } else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          if (
            state.previewMode === "raw" &&
            (state.selectedRawVideoIds.length > 0 || state.activeRawPreviewId)
          ) {
            state.removeSelectedRawVideos();
          } else {
            state.deleteSelectedClip();
          }
        } else if (e.key === "Escape") {
          state.clearTimelineSelection();
        } else if (lowerKey === "m" && state.selectedAudioClipId) {
          e.preventDefault();
          state.toggleAudioClipMute(state.selectedAudioClipId);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const step = e.shiftKey ? 1.0 : 0.1;
          const nextT =
            e.key === "ArrowLeft"
              ? Math.max(0, state.currentTime - step)
              : state.currentTime + step;
          state.setCurrentTime(Math.round(nextT * 100) / 100);
        }
      }
    };

    const handleGlobalContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("contextmenu", handleGlobalContextMenu);

    return () => {
      window.clearTimeout(updateTimer);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("contextmenu", handleGlobalContextMenu);
      void unlistenSetup.then((fn) => fn());
      void unlistenPull.then((fn) => fn());
      void unlistenAutoCut.then((fn) => fn());
      void unlistenExport.then((fn) => fn());
      void unlistenSubtitle.then((fn) => fn());
      void unlistenVisualSfx.then((fn) => fn());
      void unlistenDefaultBgm.then((fn) => fn());
      void unlistenUpdate.then((fn) => fn());
      void unlistenTelemetry.then((fn) => fn());
      void unlistenProxy.then((fn) => fn());
    };
  }, [
    refreshEnvironment,
    checkAutosaveDraft,
    checkForUpdates,
    setSetupProgress,
    setPullProgress,
    setAutoCutProgress,
    setExportProgress,
    setSubtitleProgress,
    setVisualSfxProgress,
    setDefaultBgmProgress,
    setUpdateProgress,
    pushAiSpeedTelemetry,
    setVideoProxyPath,
    undoTimeline,
    redoTimeline,
    splitClipAtPlayhead,
  ]);

  useEffect(() => {
    if (
      rawVideos.length === 0 &&
      timelineClips.length === 0 &&
      audioClips.length === 0 &&
      !masterAudio
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void persistAutosaveDraft();
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [
    rawVideos,
    masterAudio,
    timelineClips,
    audioClips,
    visualCues,
    textClips,
    subtitleCues,
    persistAutosaveDraft,
  ]);

  return (
    <div className="flex h-screen w-screen flex-col bg-[#121214] text-zinc-100 overflow-hidden">
      <TopHeaderBar />

      <main className="flex flex-1 min-h-0 overflow-hidden">
        <div
          style={{ width: `${leftWidth}px` }}
          className="shrink-0 h-full overflow-hidden"
        >
          <LeftMediaPanel />
        </div>
        <div
          onMouseDown={(e) =>
            startPaneResize(e, "x", leftWidth, 1, 240, 860, setLeftWidth)
          }
          onDoubleClick={() => setLeftWidth(356)}
          title="Seret kiri/kanan untuk ubah lebar panel Media (klik 2x untuk reset)"
          className="w-1 shrink-0 cursor-col-resize bg-[#26262b] hover:bg-[#5a9ca8] active:bg-[#5a9ca8] transition-colors"
        />
        <div className="flex-1 min-w-[260px] h-full overflow-hidden">
          <CenterPreviewPlayer />
        </div>
        <div
          onMouseDown={(e) =>
            startPaneResize(e, "x", rightWidth, -1, 210, 480, setRightWidth)
          }
          onDoubleClick={() => setRightWidth(270)}
          title="Seret kiri/kanan untuk ubah lebar panel Details (klik 2x untuk reset)"
          className="w-1 shrink-0 cursor-col-resize bg-[#26262b] hover:bg-[#5a9ca8] active:bg-[#5a9ca8] transition-colors"
        />
        <div
          style={{ width: `${rightWidth}px` }}
          className="shrink-0 h-full overflow-hidden"
        >
          <RightDetailsPanel />
        </div>
      </main>

      <div
        onMouseDown={(e) =>
          startPaneResize(e, "y", timelineHeight, -1, 160, 560, setTimelineHeight)
        }
        onDoubleClick={() => setTimelineHeight(330)}
        title="Seret atas/bawah untuk ubah tinggi Timeline (klik 2x untuk reset)"
        className="h-1 shrink-0 cursor-row-resize bg-[#26262b] hover:bg-[#5a9ca8] active:bg-[#5a9ca8] transition-colors"
      />

      <div
        style={{ height: `${timelineHeight}px` }}
        className="shrink-0 overflow-hidden"
      >
        <BottomMagneticTimeline />
      </div>

      {(isGeneratingCut ||
        isGeneratingSubtitles ||
        isDownloadingWhisperModel ||
        isGeneratingVisualSfx) && (() => {
        const activeTask = isGeneratingCut
          ? "autocut"
          : isGeneratingVisualSfx
            ? "visual"
            : "subtitle";
        const relevantTelemetry =
          aiSpeedTelemetry?.task === activeTask ? aiSpeedTelemetry : null;
        const tierBadgeClass = (tier?: string) => {
          if (!tier) return "border-zinc-600/40 bg-zinc-800/70 text-zinc-300";
          if (tier.includes("Cepat") || tier.includes("Bagus")) {
            return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
          }
          if (tier.includes("Menyiapkan") || tier.includes("Memuat") || tier.includes("Membaca")) {
            return "border-sky-500/40 bg-sky-500/15 text-sky-300";
          }
          if (tier.includes("Sedang")) {
            return "border-amber-500/40 bg-amber-500/15 text-amber-300";
          }
          return "border-rose-500/40 bg-rose-500/15 text-rose-300";
        };
        const inspectorBtnTone = !relevantTelemetry
          ? "border-amber-400/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
          : relevantTelemetry.speedTier.includes("Menyiapkan") ||
              relevantTelemetry.speedTier.includes("Memuat") ||
              relevantTelemetry.speedTier.includes("Membaca")
            ? "border-sky-400/45 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"
            : relevantTelemetry.speedTier.includes("Lambat")
              ? "border-rose-400/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
              : relevantTelemetry.speedTier.includes("Sedang")
                ? "border-amber-400/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                : "border-emerald-400/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25";

        const renderSpeedSummaryLine = () => {
          if (!relevantTelemetry) {
            const cfgModel =
              activeTask === "subtitle"
                ? `whisper-${subtitleModelId} (${resolveWhisperEffectiveDeviceLabel(subtitleDevice, envStatus?.hardware)})`
                : activeTask === "autocut"
                  ? autoCutProgress?.stage === "vision"
                    ? selectedVisionModel || selectedDirectorModel || "Vision AI"
                    : selectedDirectorModel || selectedVisionModel || "Director AI"
                  : (visualSfxProgress?.message ?? "").toLowerCase().includes("vision")
                    ? selectedVisionModel || selectedDirectorModel || "Vision AI"
                    : selectedDirectorModel || selectedVisionModel || "AI Lokal";
            return (
              <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                <span className="inline-flex items-center gap-1 truncate">
                  <Gauge className="h-3 w-3 text-zinc-400 shrink-0" />
                  <span className="truncate">Memuat / memproses {cfgModel}...</span>
                </span>
                <span className="font-mono text-[9px] text-zinc-500 shrink-0">
                  {activeTask === "subtitle"
                    ? subtitleDevice.toUpperCase()
                    : aiProvider === "openai"
                      ? "API"
                      : "Lokal"}
                </span>
              </div>
            );
          }
          const speedLabel = formatTelemetrySpeedSummary(relevantTelemetry);
          return (
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="inline-flex items-center gap-1 min-w-0 text-zinc-300">
                <Gauge className="h-3 w-3 text-[#8dbec7] shrink-0" />
                <span className="font-mono font-semibold text-zinc-100 shrink-0">
                  {speedLabel}
                  {relevantTelemetry.evalTokens ? ` (${relevantTelemetry.evalTokens} tok)` : ""}
                </span>
                <span className="truncate text-zinc-400">
                  • {relevantTelemetry.model} ({relevantTelemetry.provider})
                </span>
              </span>
              <span className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold shrink-0 ${tierBadgeClass(relevantTelemetry.speedTier)}`}>
                {relevantTelemetry.speedTier}
              </span>
            </div>
          );
        };

        const renderInspectorTrigger = () => (
          <button
            type="button"
            onClick={() => setAiInspectorOpen((prev) => !prev)}
            title="Cek kecepatan & kelayakan model AI lokal"
            className={`inline-flex h-5 w-5 items-center justify-center rounded-full border transition-all duration-200 shrink-0 ${
              aiInspectorOpen ? "ring-1 ring-white/40 scale-95 " : ""
            }${inspectorBtnTone}`}
          >
            <AlertCircle className="h-3 w-3" />
          </button>
        );

        const activeCards = [
          isGeneratingCut && autoCutProgress
            ? {
                key: "autocut",
                icon: <Sparkles className="h-4 w-4 text-[#7cb0ba] shrink-0" />,
                message: autoCutProgress.message,
                pct: Math.round(autoCutProgress.percent),
                minWidth: 4,
                accentText: "text-[#8dbec7]",
                barColor: "bg-[#5a9ca8]",
                borderColor: "border-[#32343e]",
                cardBg: "bg-[#15171c]",
              }
            : null,
          (isGeneratingSubtitles || isDownloadingWhisperModel) && subtitleProgress
            ? {
                key: "subtitle",
                icon: <Captions className="h-4 w-4 text-[#a394bd] shrink-0" />,
                message: subtitleProgress.message,
                pct: subtitleProgress.pct,
                minWidth: 3,
                accentText: "text-[#b3a5cb]",
                barColor: "bg-[#7c6d96]",
                borderColor: "border-[#383348]",
                cardBg: "bg-[#17151f]",
              }
            : null,
          isGeneratingVisualSfx && visualSfxProgress
            ? {
                key: "visual",
                icon: <ImageIcon className="h-4 w-4 text-[#8dbec7] shrink-0" />,
                message: visualSfxProgress.message,
                pct: visualSfxProgress.pct,
                minWidth: 3,
                accentText: "text-[#8dbec7]",
                barColor: "bg-[#5a9ca8]",
                borderColor: "border-[#2f3b40]",
                cardBg: "bg-[#14191c]",
              }
            : null,
        ].filter((c): c is NonNullable<typeof c> => c !== null);

        if (activeCards.length === 0) return null;

        return (
          <div className="fixed top-14 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] space-y-2 pointer-events-auto">
            {activeCards.map((card, cardIdx) => {
              const isPrimaryCard = cardIdx === 0;
              return (
                <div
                  key={card.key}
                  className={`rounded-lg border ${card.borderColor} ${card.cardBg} shadow-[0_14px_38px_rgba(0,0,0,0.85)] overflow-hidden`}
                >
                  <div className="p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {card.icon}
                        <span className="truncate text-[11px] font-semibold text-zinc-100">
                          {card.message}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`font-mono text-[11px] font-semibold ${card.accentText}`}>
                          {card.pct}%
                        </span>
                        {isPrimaryCard && renderInspectorTrigger()}
                      </div>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#24252d]">
                      <div
                        className={`h-full rounded-full ${card.barColor} transition-all duration-150`}
                        style={{
                          width: `${Math.min(100, Math.max(card.minWidth, card.pct))}%`,
                        }}
                      />
                    </div>
                    {isPrimaryCard && renderSpeedSummaryLine()}
                    <div className="flex items-center justify-between gap-2">
                      <ProcessElapsedTimer startedAt={processStartedAt} />
                      <button
                        onClick={() => void cancelAllProcesses()}
                        className="inline-flex items-center gap-1 rounded border border-rose-400/35 bg-[#2a171c] px-2 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-[#3a1f26] transition"
                      >
                        <XCircle className="h-3 w-3" />
                        Batalkan
                      </button>
                    </div>
                  </div>

                  {isPrimaryCard && (
                    <div
                      className={`grid transition-all duration-200 ease-out ${
                        aiInspectorOpen
                          ? "grid-rows-[1fr] opacity-100"
                          : "grid-rows-[0fr] opacity-0 pointer-events-none"
                      }`}
                    >
                      <div className="min-h-0 overflow-hidden">
                        <div className="border-t border-[#272933] bg-[#101116] p-3 space-y-2 text-[11px]">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-100">
                              <Cpu className="h-3.5 w-3.5 text-[#7cb0ba]" />
                              Diagnostik Kecepatan AI Lokal
                            </span>
                            <button
                              type="button"
                              onClick={() => setAiInspectorOpen(false)}
                              className="text-[10px] text-zinc-400 hover:text-zinc-200 transition"
                            >
                              Tutup
                            </button>
                          </div>

                          {relevantTelemetry ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-zinc-400">Model &amp; Tahap</span>
                                <span className="font-mono text-zinc-100 truncate">
                                  {relevantTelemetry.model} ({relevantTelemetry.stage})
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-zinc-400">Provider</span>
                                <span className="text-zinc-200">{relevantTelemetry.provider}</span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-zinc-400">Kecepatan &amp; Latensi</span>
                                <span className="font-mono font-semibold text-[#8dbec7]">
                                  {formatTelemetrySpeedSummary(relevantTelemetry)} •{" "}
                                  {(relevantTelemetry.latencyMs / 1000).toFixed(2)}s
                                  {relevantTelemetry.evalTokens ? ` (${relevantTelemetry.evalTokens} tok)` : ""}
                                </span>
                              </div>
                              <div className={`rounded border px-2 py-1.5 text-[10px] leading-snug ${tierBadgeClass(relevantTelemetry.speedTier)}`}>
                                <div className="font-semibold">Status Model: {relevantTelemetry.speedTier}</div>
                                <div className="opacity-90 mt-0.5">{relevantTelemetry.qualityHint}</div>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1 text-[10px] text-zinc-400">
                              <div>Menunggu respons pertama dari engine/model AI lokal...</div>
                              <div className="font-mono text-zinc-300 leading-relaxed">
                                Vision: {selectedVisionModel || "-"} • Director: {selectedDirectorModel || "-"} • Whisper: {subtitleModelId}
                              </div>
                            </div>
                          )}

                          {aiTelemetryHistory.length > 1 && (
                            <div className="border-t border-[#22242d] pt-1.5 space-y-1">
                              <div className="text-[10px] font-medium text-zinc-400">Riwayat Sampel Terakhir</div>
                              {aiTelemetryHistory.slice(0, 4).map((item, idx) => (
                                <div
                                  key={`${item.stage}-${item.latencyMs}-${idx}`}
                                  className="flex items-center justify-between gap-2 text-[10px] text-zinc-300"
                                >
                                  <span className="truncate">
                                    {item.stage}: <span className="font-mono text-zinc-100">{item.model}</span>
                                  </span>
                                  <span className="font-mono shrink-0 text-[#8dbec7]">
                                    {formatTelemetrySpeedSummary(item)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

      {autosaveDraftAvailable && (
        <div className="fixed bottom-4 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-[#3e5359] bg-[#171d20]/95 p-3 shadow-2xl space-y-2.5">
          <div className="flex items-start gap-2.5">
            <History className="h-4 w-4 text-[#7cb0ba] shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-zinc-100">
                Draft Sesi Terakhir Ditemukan
              </div>
              <p className="text-[11px] text-zinc-400 leading-snug mt-0.5">
                Pulihkan pekerjaan terakhir Anda yang belum tersimpan secara manual?
              </p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <button
              onClick={() => void dismissAutosaveDraft()}
              className="rounded border border-[#2f353b] bg-[#202327] px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white transition"
            >
              Abaikan
            </button>
            <button
              onClick={restoreAutosaveDraft}
              className="rounded bg-[#5a9ca8] px-3 py-1 text-[11px] font-semibold text-[#0b0c0e] hover:bg-[#6cb0bd] transition"
            >
              Pulihkan
            </button>
          </div>
        </div>
      )}

      <Suspense fallback={null}>
        <SetupWizardModal />
        <ModelManagerModal />
        <ExportProgressModal />
        <ReplaceClipModal />
        <UpdateModal />
      </Suspense>
    </div>
  );
}

export default App;
