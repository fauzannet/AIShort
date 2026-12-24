import React, { Suspense, lazy, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  Captions,
  ChevronDown,
  History,
  Image as ImageIcon,
  Sparkles,
  X,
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
    <span className="font-mono tabular-nums text-[11px] text-zinc-500">
      {formatElapsedClock((now - startedAt) / 1000)}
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
    visionProvider,
    directorProvider,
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
      visionProvider: s.visionProvider,
      directorProvider: s.directorProvider,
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
      const inputType =
        tag === "input" ? ((target as HTMLInputElement).type || "text").toLowerCase() : "";
      const isTextEditable =
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable ||
        (tag === "input" &&
          !["range", "checkbox", "radio", "button", "submit", "reset"].includes(inputType));
      if (isTextEditable) {
        return;
      }

      const lowerKey = e.key.toLowerCase();
      const modalState = useEditorStore.getState();
      const isModalBlocking =
        modalState.setupWizardOpen ||
        modalState.modelManagerOpen ||
        modalState.exportModalOpen ||
        modalState.updateModalOpen ||
        modalState.replaceTargetClipId !== null;
      if (isModalBlocking) {
        return;
      }

      if (e.code === "Space" || e.key === " " || (!e.ctrlKey && !e.metaKey && !e.altKey && lowerKey === "k")) {
        if (modalState.isGeneratingCut) {
          return;
        }
        e.preventDefault();
        if (target && (tag === "button" || tag === "input")) {
          target.blur();
        }
        modalState.togglePlayback();
        return;
      }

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
      } else if ((e.ctrlKey || e.metaKey) && lowerKey === "b") {
        e.preventDefault();
        splitClipAtPlayhead();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        modalState.setTimelineZoom(modalState.timelineZoom + 0.25);
      } else if ((e.ctrlKey || e.metaKey) && e.key === "-") {
        e.preventDefault();
        modalState.setTimelineZoom(modalState.timelineZoom - 0.25);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const state = modalState;
        const activeRaw =
          state.previewMode === "raw"
            ? state.rawVideos.find((v) => v.id === state.activeRawPreviewId) ?? null
            : null;
        const maxDur =
          state.previewMode === "raw" && activeRaw
            ? activeRaw.duration
            : getTimelineTotalDuration(state.masterAudio, state.audioClips, state.timelineClips);
        if (lowerKey === "s" && e.shiftKey) {
          e.preventDefault();
          state.setMagneticSnapEnabled(!state.magneticSnapEnabled);
        } else if (lowerKey === "s") {
          e.preventDefault();
          splitClipAtPlayhead();
        } else if (lowerKey === "a" || lowerKey === "v") {
          e.preventDefault();
          state.setTimelineTool("select");
        } else if (lowerKey === "b") {
          e.preventDefault();
          state.setTimelineTool("blade");
        } else if (lowerKey === "y") {
          e.preventDefault();
          state.setTimelineTool("slip");
        } else if (lowerKey === "q" || e.key === "[") {
          e.preventDefault();
          state.trimClipSideToPlayhead("left");
        } else if (lowerKey === "w" || e.key === "]") {
          e.preventDefault();
          state.trimClipSideToPlayhead("right");
        } else if (lowerKey === "j") {
          e.preventDefault();
          const jump = e.shiftKey ? 5.0 : 2.0;
          state.setCurrentTime(Math.max(0, state.currentTime - jump));
        } else if (lowerKey === "l") {
          e.preventDefault();
          const jump = e.shiftKey ? 5.0 : 2.0;
          const nextT = state.currentTime + jump;
          state.setCurrentTime(maxDur > 0 ? Math.min(maxDur, nextT) : nextT);
        } else if (e.key === "Home" || e.key === "ArrowUp") {
          e.preventDefault();
          state.setCurrentTime(0);
        } else if (e.key === "End" || e.key === "ArrowDown") {
          e.preventDefault();
          if (maxDur > 0) {
            state.setCurrentTime(maxDur);
          }
        } else if (e.key === "=" || e.key === "+") {
          e.preventDefault();
          state.setTimelineZoom(state.timelineZoom + 0.2);
        } else if (e.key === "-") {
          e.preventDefault();
          state.setTimelineZoom(state.timelineZoom - 0.2);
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
          const frameStep = 1 / Math.max(24, state.exportFps || 30);
          const step = e.shiftKey ? 1.0 : frameStep;
          const rawT =
            e.key === "ArrowLeft"
              ? Math.max(0, state.currentTime - step)
              : state.currentTime + step;
          const clampedT = maxDur > 0 ? Math.min(maxDur, rawT) : rawT;
          state.setCurrentTime(Math.round(clampedT * 1000) / 1000);
        }
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const state = modalState;
        if (state.previewMode === "timeline" && state.timelineClips.length > 0) {
          e.preventDefault();
          const boundaries = Array.from(
            new Set(state.timelineClips.flatMap((c) => [c.timelineStart, c.timelineEnd]))
          ).sort((a, b) => a - b);
          if (e.key === "ArrowLeft") {
            const prev = [...boundaries].reverse().find((b) => b < state.currentTime - 0.03);
            state.setCurrentTime(prev ?? 0);
          } else {
            const next = boundaries.find((b) => b > state.currentTime + 0.03);
            if (next !== undefined) {
              state.setCurrentTime(next);
            }
          }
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
        const statusDotClass = (tier?: string) => {
          if (!tier) return "bg-zinc-500";
          if (tier.includes("Cepat") || tier.includes("Bagus")) {
            return "bg-emerald-400";
          }
          if (tier.includes("Menyiapkan") || tier.includes("Memuat") || tier.includes("Membaca")) {
            return "bg-sky-400";
          }
          if (tier.includes("Sedang")) {
            return "bg-amber-400";
          }
          return "bg-rose-400";
        };
        const statusTextClass = (tier?: string) => {
          if (!tier) return "text-zinc-400";
          if (tier.includes("Cepat") || tier.includes("Bagus")) {
            return "text-emerald-400";
          }
          if (tier.includes("Menyiapkan") || tier.includes("Memuat") || tier.includes("Membaca")) {
            return "text-sky-400";
          }
          if (tier.includes("Sedang")) {
            return "text-amber-300";
          }
          return "text-rose-400";
        };

        const activeVisionMode = visionProvider ?? aiProvider;
        const activeDirectorMode = directorProvider ?? aiProvider;

        const renderSpeedSummaryLine = () => {
          if (!relevantTelemetry) {
            const isVisionPhase =
              (activeTask === "autocut" && autoCutProgress?.stage === "vision") ||
              (activeTask === "visual" && (visualSfxProgress?.message ?? "").toLowerCase().includes("vision"));
            const cfgModel =
              activeTask === "subtitle"
                ? `${subtitleModelId} · ${resolveWhisperEffectiveDeviceLabel(subtitleDevice, envStatus?.hardware)}`
                : isVisionPhase
                  ? selectedVisionModel || selectedDirectorModel || "Vision AI"
                  : selectedDirectorModel || selectedVisionModel || "Director AI";
            const engineMode =
              activeTask === "subtitle"
                ? subtitleDevice.toUpperCase()
                : (isVisionPhase ? activeVisionMode : activeDirectorMode) === "openai"
                  ? "API"
                  : "Lokal";
            return (
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-500 shrink-0" />
                  <span className="truncate font-mono text-[10.5px] text-zinc-300">{cfgModel}</span>
                </span>
                <span className="text-[10px] font-medium text-zinc-500 shrink-0">
                  {engineMode}
                </span>
              </div>
            );
          }
          const speedLabel = formatTelemetrySpeedSummary(relevantTelemetry);
          return (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 min-w-0 text-zinc-300">
                <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${statusDotClass(relevantTelemetry.speedTier)}`} />
                <span className="truncate font-mono text-[10.5px] text-zinc-200">
                  {relevantTelemetry.model}
                </span>
                <span className="text-zinc-600 shrink-0">·</span>
                <span className="font-mono tabular-nums text-[10.5px] text-zinc-300 shrink-0">
                  {speedLabel}
                </span>
              </span>
              <span className={`text-[10px] font-medium shrink-0 ${statusTextClass(relevantTelemetry.speedTier)}`}>
                {relevantTelemetry.speedTier}
              </span>
            </div>
          );
        };

        const formatInspectorLatency = (evt: AiSpeedTelemetryEvent) => {
          const isTransient =
            evt.tokensPerSec == null &&
            evt.realtimeFactor == null &&
            (evt.evalTokens ?? 0) === 0;
          const speed = formatTelemetrySpeedSummary(evt);
          if (isTransient) return speed;
          const dur = `${(evt.latencyMs / 1000).toFixed(2)}s`;
          const toks = evt.evalTokens ? ` (${evt.evalTokens} tok)` : "";
          return `${speed} · ${dur}${toks}`;
        };

        const renderInspectorTrigger = () => (
          <button
            type="button"
            onClick={() => setAiInspectorOpen((prev) => !prev)}
            title="Detail Telemetri AI"
            className={`inline-flex h-5 w-5 items-center justify-center rounded text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 transition shrink-0 ${
              aiInspectorOpen ? "bg-white/[0.08] text-zinc-100" : ""
            }`}
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-200 ${
                aiInspectorOpen ? "rotate-180" : ""
              }`}
            />
          </button>
        );

        const activeCards = [
          isGeneratingCut && autoCutProgress
            ? {
                key: "autocut",
                icon: <Sparkles className="h-3.5 w-3.5 text-[#7cb0ba] shrink-0" />,
                message: autoCutProgress.message,
                pct: Math.round(autoCutProgress.percent),
                minWidth: 4,
                barColor: "bg-[#67a9b5]",
              }
            : null,
          (isGeneratingSubtitles || isDownloadingWhisperModel) && subtitleProgress
            ? {
                key: "subtitle",
                icon: <Captions className="h-3.5 w-3.5 text-[#9c8ec4] shrink-0" />,
                message: subtitleProgress.message,
                pct: subtitleProgress.pct,
                minWidth: 3,
                barColor: "bg-[#8a7bb8]",
              }
            : null,
          isGeneratingVisualSfx && visualSfxProgress
            ? {
                key: "visual",
                icon: <ImageIcon className="h-3.5 w-3.5 text-[#7cb0ba] shrink-0" />,
                message: visualSfxProgress.message,
                pct: visualSfxProgress.pct,
                minWidth: 3,
                barColor: "bg-[#67a9b5]",
              }
            : null,
        ].filter((c): c is NonNullable<typeof c> => c !== null);

        if (activeCards.length === 0) return null;

        return (
          <div className="fixed top-14 right-4 z-40 w-[340px] max-w-[calc(100vw-2rem)] space-y-2 pointer-events-auto">
            {activeCards.map((card, cardIdx) => {
              const isPrimaryCard = cardIdx === 0;
              return (
                <div
                  key={card.key}
                  className="rounded-xl border border-[#2a2c35] bg-[#14151a]/95 backdrop-blur-md shadow-[0_16px_44px_rgba(0,0,0,0.72)] overflow-hidden"
                >
                  <div className="px-3.5 py-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {card.icon}
                        <span className="truncate text-xs font-medium text-zinc-100">
                          {card.message}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="font-mono tabular-nums text-[11px] font-semibold text-zinc-200">
                          {card.pct}%
                        </span>
                        {isPrimaryCard && renderInspectorTrigger()}
                      </div>
                    </div>

                    <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
                      <div
                        className={`h-full rounded-full ${card.barColor} transition-all duration-200`}
                        style={{
                          width: `${Math.min(100, Math.max(card.minWidth, card.pct))}%`,
                        }}
                      />
                    </div>

                    {isPrimaryCard && renderSpeedSummaryLine()}

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <ProcessElapsedTimer startedAt={processStartedAt} />
                      <button
                        onClick={() => void cancelAllProcesses()}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-zinc-400 hover:bg-rose-500/10 hover:text-rose-300 transition"
                      >
                        <X className="h-3 w-3" />
                        <span>Batalkan</span>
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
                        <div className="border-t border-white/[0.06] bg-[#101116] px-3.5 py-3 space-y-2.5 text-[11px]">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                              <Activity className="h-3 w-3 text-zinc-400" />
                              Telemetri AI
                            </span>
                            <button
                              type="button"
                              onClick={() => setAiInspectorOpen(false)}
                              className="text-[10.5px] text-zinc-500 hover:text-zinc-200 transition"
                            >
                              Tutup
                            </button>
                          </div>

                          {relevantTelemetry ? (
                            <div className="space-y-1.5 text-[11px]">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-zinc-500 shrink-0">Model</span>
                                <span className="font-mono text-zinc-200 truncate">
                                  {relevantTelemetry.model}
                                  <span className="font-sans text-zinc-500"> · {relevantTelemetry.stage}</span>
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-zinc-500 shrink-0">Mesin</span>
                                <span className="text-zinc-300 truncate">{relevantTelemetry.provider}</span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-zinc-500 shrink-0">Kecepatan</span>
                                <span className="font-mono tabular-nums text-zinc-200 truncate">
                                  {formatInspectorLatency(relevantTelemetry)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-zinc-500 shrink-0">Status</span>
                                <span className={`font-medium ${statusTextClass(relevantTelemetry.speedTier)}`}>
                                  {relevantTelemetry.speedTier}
                                </span>
                              </div>
                              {relevantTelemetry.qualityHint && (
                                <p className="pt-1 text-[10.5px] text-zinc-500 leading-relaxed">
                                  {relevantTelemetry.qualityHint}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-1 text-[10.5px] text-zinc-400">
                              <div>Menunggu metrik respons pertama...</div>
                              <div className="font-mono text-zinc-500 leading-relaxed">
                                Vision: {selectedVisionModel || "-"} · Director: {selectedDirectorModel || "-"} · Whisper: {subtitleModelId}
                              </div>
                            </div>
                          )}

                          {aiTelemetryHistory.length > 1 && (
                            <div className="border-t border-white/[0.06] pt-2 space-y-1.5">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                                Riwayat Sampel
                              </div>
                              <div className="space-y-1">
                                {aiTelemetryHistory.slice(0, 4).map((item, idx) => (
                                  <div
                                    key={`${item.stage}-${item.latencyMs}-${idx}`}
                                    className="flex items-center justify-between gap-2 text-[10.5px]"
                                  >
                                    <span className="truncate text-zinc-400">
                                      {item.stage}{" "}
                                      <span className="font-mono text-zinc-300">{item.model}</span>
                                    </span>
                                    <span className="font-mono tabular-nums shrink-0 text-zinc-400">
                                      {formatTelemetrySpeedSummary(item)}
                                    </span>
                                  </div>
                                ))}
                              </div>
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
