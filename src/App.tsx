import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Captions, History, Image as ImageIcon, Sparkles, XCircle } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { getTimelineTotalDuration, useEditorStore } from "./store/useEditorStore";
import { formatElapsedClock } from "./lib/formatters";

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
  AppUpdateProgressEvent,
  AutoCutProgressEvent,
  ExportProgressEvent,
  ModelPullProgressEvent,
  SetupProgressEvent,
  SubtitleProgressEvent,
  VisualSfxProgressEvent,
} from "./types/editor";
import { TopHeaderBar } from "./components/TopHeaderBar";
import { LeftMediaPanel } from "./components/LeftMediaPanel";
import { CenterPreviewPlayer } from "./components/CenterPreviewPlayer";
import { RightDetailsPanel } from "./components/RightDetailsPanel";
import { BottomMagneticTimeline } from "./components/BottomMagneticTimeline";
import { SetupWizardModal } from "./components/SetupWizardModal";
import { ModelManagerModal } from "./components/ModelManagerModal";
import { ExportProgressModal } from "./components/ExportProgressModal";
import { ReplaceClipModal } from "./components/ReplaceClipModal";
import { UpdateModal } from "./components/UpdateModal";

export function App() {
  const {
    refreshEnvironment,
    setSetupProgress,
    setPullProgress,
    setAutoCutProgress,
    setExportProgress,
    setSubtitleProgress,
    setVisualSfxProgress,
    setUpdateProgress,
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
      setUpdateProgress: s.setUpdateProgress,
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
    const unlistenUpdate = listen<AppUpdateProgressEvent>(
      "app-update-progress",
      (e) => {
        setUpdateProgress(e.payload);
      }
    );

    const handleKeyDown = (e: KeyboardEvent) => {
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
      void unlistenUpdate.then((fn) => fn());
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
    setUpdateProgress,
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
            startPaneResize(e, "x", leftWidth, 1, 220, 540, setLeftWidth)
          }
          onDoubleClick={() => setLeftWidth(320)}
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
        isGeneratingVisualSfx) && (
        <div className="fixed top-14 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] space-y-2 pointer-events-auto">
          {isGeneratingCut && autoCutProgress && (
            <div className="rounded-lg border border-[#32323c] bg-[#181a1e]/95 p-3 shadow-2xl space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="h-4 w-4 text-[#7cb0ba] shrink-0" />
                  <span className="truncate text-[11px] font-semibold text-zinc-100">
                    {autoCutProgress.message}
                  </span>
                </div>
                <span className="font-mono text-[11px] font-semibold text-[#8dbec7] shrink-0">
                  {autoCutProgress.percent.toFixed(0)}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#242429]">
                <div
                  className="h-full rounded-full bg-[#5a9ca8] transition-all duration-150"
                  style={{
                    width: `${Math.min(100, Math.max(4, autoCutProgress.percent))}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <ProcessElapsedTimer startedAt={processStartedAt} />
                <button
                  onClick={() => void cancelAllProcesses()}
                  className="inline-flex items-center gap-1 rounded border border-rose-400/30 bg-rose-900/20 px-2 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-900/35 transition"
                >
                  <XCircle className="h-3 w-3" />
                  Batalkan
                </button>
              </div>
            </div>
          )}

          {(isGeneratingSubtitles || isDownloadingWhisperModel) && subtitleProgress && (
            <div className="rounded-lg border border-[#353144] bg-[#1a1821]/95 p-3 shadow-2xl space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Captions className="h-4 w-4 text-[#a394bd] shrink-0" />
                  <span className="truncate text-[11px] font-semibold text-zinc-100">
                    {subtitleProgress.message}
                  </span>
                </div>
                <span className="font-mono text-[11px] font-semibold text-[#b3a5cb] shrink-0">
                  {subtitleProgress.pct}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#242429]">
                <div
                  className="h-full rounded-full bg-[#7c6d96] transition-all duration-150"
                  style={{ width: `${Math.min(100, Math.max(3, subtitleProgress.pct))}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <ProcessElapsedTimer startedAt={processStartedAt} />
                <button
                  onClick={() => void cancelAllProcesses()}
                  className="inline-flex items-center gap-1 rounded border border-rose-400/30 bg-rose-900/20 px-2 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-900/35 transition"
                >
                  <XCircle className="h-3 w-3" />
                  Batalkan
                </button>
              </div>
            </div>
          )}

          {isGeneratingVisualSfx && visualSfxProgress && (
            <div className="rounded-lg border border-[#2f3b40] bg-[#161a1d]/95 p-3 shadow-2xl space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ImageIcon className="h-4 w-4 text-[#8dbec7] shrink-0" />
                  <span className="truncate text-[11px] font-semibold text-zinc-100">
                    {visualSfxProgress.message}
                  </span>
                </div>
                <span className="font-mono text-[11px] font-semibold text-[#8dbec7] shrink-0">
                  {visualSfxProgress.pct}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#242429]">
                <div
                  className="h-full rounded-full bg-[#5a9ca8] transition-all duration-150"
                  style={{ width: `${Math.min(100, Math.max(3, visualSfxProgress.pct))}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <ProcessElapsedTimer startedAt={processStartedAt} />
                <button
                  onClick={() => void cancelAllProcesses()}
                  className="inline-flex items-center gap-1 rounded border border-rose-400/30 bg-rose-900/20 px-2 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-900/35 transition"
                >
                  <XCircle className="h-3 w-3" />
                  Batalkan
                </button>
              </div>
            </div>
          )}
        </div>
      )}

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

      <SetupWizardModal />
      <ModelManagerModal />
      <ExportProgressModal />
      <ReplaceClipModal />
      <UpdateModal />
    </div>
  );
}

export default App;
