import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  Activity,
  ArrowLeftRight,
  Captions,
  ChevronDown,
  Copy,
  Eraser,
  Film,
  FlipHorizontal2,
  GripVertical,
  Image as ImageIcon,
  Lock,
  Magnet,
  Mic,
  Minus,
  MousePointer,
  MoveHorizontal,
  Music,
  Plus,
  Redo2,
  RefreshCw,
  RotateCw,
  Scissors,
  Shuffle,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import {
  getEffectiveMasterDuration,
  getTimelineTotalDuration,
  useEditorStore,
} from "../store/useEditorStore";
import { getTransitionSpec } from "../lib/transitions";
import type {
  AudioTimelineClip,
  SubtitleCue,
  TextOverlayClip,
  TimelineClip,
  TimelineTrackKey,
  VisualOverlayCue,
} from "../types/editor";
import { formatTimecode } from "../lib/formatters";
import { EditableNumber } from "./EditableNumber";

interface WaveformCanvasProps {
  peaks: number[];
  sourceStart: number;
  duration: number;
  maxDuration: number;
  widthPx: number;
  color: string;
}

const WaveformCanvas: React.FC<WaveformCanvasProps> = React.memo(
  ({ peaks, sourceStart, duration, maxDuration, widthPx, color }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
      const raf = requestAnimationFrame(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const w = Math.max(24, Math.floor(widthPx));
        const h = 36;
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.clearRect(0, 0, w, h);

        const safeMax = Math.max(0.1, maxDuration);
        const startRatio = Math.max(0, Math.min(1, sourceStart / safeMax));
        const endRatio = Math.max(startRatio + 0.01, Math.min(1, (sourceStart + duration) / safeMax));
        const pLen = peaks.length;

        ctx.fillStyle = color;
        ctx.globalAlpha = 0.35;
        ctx.fillRect(0, h / 2, w, 1);

        ctx.globalAlpha = 0.85;
        const step = 3;
        for (let x = 2; x < w - 2; x += step) {
          const localT = x / w;
          const ratio = startRatio + localT * (endRatio - startRatio);
          let amp = 0.25;
          if (pLen > 0) {
            const exactIdx = ratio * (pLen - 1);
            const idx0 = Math.floor(exactIdx);
            const idx1 = Math.min(pLen - 1, idx0 + 1);
            const frac = exactIdx - idx0;
            amp = peaks[idx0] * (1 - frac) + peaks[idx1] * frac;
          }
          const barH = Math.max(2, Math.min(h - 6, amp * (h - 6)));
          const y = Math.round((h - barH) / 2);
          ctx.fillRect(x, y, 1, barH);
        }
      });
      return () => cancelAnimationFrame(raf);
    }, [peaks, sourceStart, duration, maxDuration, widthPx, color]);

    return (
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full pointer-events-none opacity-80"
      />
    );
  }
);

function bindRafDrag(
  onMoveFrame: (moveEvt: MouseEvent) => void,
  onFinish?: () => void
) {
  let rafId = 0;
  let scheduled = false;
  let latestEvt: MouseEvent | null = null;

  const onMove = (moveEvt: MouseEvent) => {
    latestEvt = moveEvt;
    if (!scheduled) {
      scheduled = true;
      rafId = requestAnimationFrame(() => {
        scheduled = false;
        if (latestEvt) {
          onMoveFrame(latestEvt);
        }
      });
    }
  };

  const onUp = () => {
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    onFinish?.();
  };

  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
}

interface TimelineContextMenuState {
  x: number;
  y: number;
  kind: "video" | "audio" | "visual" | "text" | "subtitle" | "empty";
  clip?: TimelineClip;
  audioClip?: AudioTimelineClip;
  visualCue?: VisualOverlayCue;
  textClip?: TextOverlayClip;
  subtitleCue?: SubtitleCue;
  timeAtCursor: number;
}

const LiveTimelineTimecode: React.FC = () => {
  const currentTime = useEditorStore((s) => s.currentTime);
  return (
    <span className="font-mono text-[11px] font-semibold tracking-tight text-[#74a8b3]">
      {formatTimecode(currentTime)}
    </span>
  );
};

interface TimelinePlayheadProps {
  pxPerSecond: number;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
}

const TimelinePlayhead: React.FC<
  TimelinePlayheadProps & { showHead?: boolean }
> = ({ pxPerSecond, onMouseDown, showHead = true }) => {
  const currentTime = useEditorStore((s) => s.currentTime);
  return (
    <div
      onMouseDown={onMouseDown}
      style={{ transform: `translate3d(${currentTime * pxPerSecond}px, 0, 0)` }}
      className="will-change-transform absolute left-0 top-0 bottom-0 z-30 w-4 -ml-2 cursor-ew-resize flex justify-center"
    >
      <div className="relative h-full w-[1.5px] bg-[#7cb0ba]">
        {showHead && (
          <div className="absolute top-0 -left-[5px] h-3 w-3 rounded-b-sm bg-[#7cb0ba]" />
        )}
      </div>
    </div>
  );
};

interface TimelineAutoFollowProps {
  pxPerSecond: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}

const TimelineAutoFollow: React.FC<TimelineAutoFollowProps> = ({
  pxPerSecond,
  scrollRef,
}) => {
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const currentTime = useEditorStore((s) => s.currentTime);

  useEffect(() => {
    if (!isPlaying) return;
    const el = scrollRef.current;
    if (!el) return;
    const x = currentTime * pxPerSecond;
    const viewStart = el.scrollLeft;
    const viewEnd = viewStart + el.clientWidth;
    if (x > viewEnd - 32) {
      el.scrollLeft = Math.max(0, x - 48);
    } else if (x < viewStart) {
      el.scrollLeft = Math.max(0, x - 48);
    }
  }, [isPlaying, currentTime, pxPerSecond, scrollRef]);

  return null;
};

function formatRulerSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export const BottomMagneticTimeline: React.FC = () => {
  const {
    timelineClips,
    audioClips,
    visualCues,
    textClips,
    subtitleCues,
    selectedClipId,
    selectedClipIds,
    selectedAudioClipId,
    selectedAudioClipIds,
    selectedVisualId,
    selectedVisualIds,
    selectedTextClipId,
    selectedTextClipIds,
    selectedSubtitleId,
    selectedSubtitleIds,
    selectedTransitionClipId,
    draggedTransitionId,
    setSelectedClipId,
    setSelectedAudioClipId,
    setSelectedVisualId,
    setSelectedTextClipId,
    setSelectedSubtitleId,
    selectTransitionBoundary,
    setDraggedTransitionId,
    setClipTransition,
    selectTimelineItem,
    clearTimelineSelection,
    setReplaceTargetClipId,
    masterAudio,
    masterTrackVolume,
    masterTrackMuted,
    bgmTrackVolume,
    bgmTrackMuted,
    sfxTrackVolume,
    sfxTrackMuted,
    setMasterTrackVolume,
    setMasterTrackMuted,
    setBgmTrackVolume,
    setBgmTrackMuted,
    setSfxTrackVolume,
    setSfxTrackMuted,
    setCurrentTime,
    setIsPlaying,
    timelineZoom,
    setTimelineZoom,
    timelineTool,
    setTimelineTool,
    autoSyncAudioLock,
    setAutoSyncAudioLock,
    lockedTracks,
    toggleTrackLock,
    beatSyncEnabled,
    setBeatSyncEnabled,
    magneticSnapEnabled,
    setMagneticSnapEnabled,
    historyPast,
    historyFuture,
    undoTimeline,
    redoTimeline,
    pushUndoSnapshot,
    addRawVideosToTimeline,
    reorderClips,
    deleteClip,
    duplicateClip,
    deleteSelectedClip,
    clearTimeline,
    clearProject,
    updateClipDuration,
    leftTrimVideoClip,
    updateClipProps,
    slipClipSourceStart,
    updateClipRole,
    addTextClip,
    moveTextClip,
    trimTextClip,
    deleteTextClip,
    addVisualCueAtPlayhead,
    moveVisualCue,
    trimVisualCue,
    deleteVisualCue,
    runAutoGenerateVisualSfx,
    isGeneratingVisualSfx,
    visualSfxProgress,
    moveSubtitleCue,
    trimSubtitleCue,
    deleteSubtitleCue,
    runAutoGenerateSubtitles,
    isGeneratingSubtitles,
    subtitleProgress,
    shuffleBodyClips,
    splitClipAtPlayhead,
    splitSpecificClipAt,
    trimClipSideToPlayhead,
    runSnapToBeats,
    moveAudioClip,
    trimAudioClip,
    updateAudioClipVolume,
    toggleAudioClipMute,
    deleteAudioClip,
    selectTimelineMarquee,
    moveSelectedTimelineItemsByDelta,
  } = useEditorStore(
    useShallow((s) => ({
      timelineClips: s.timelineClips,
      audioClips: s.audioClips,
      visualCues: s.visualCues,
      textClips: s.textClips,
      subtitleCues: s.subtitleCues,
      selectedClipId: s.selectedClipId,
      selectedClipIds: s.selectedClipIds,
      selectedAudioClipId: s.selectedAudioClipId,
      selectedAudioClipIds: s.selectedAudioClipIds,
      selectedVisualId: s.selectedVisualId,
      selectedVisualIds: s.selectedVisualIds,
      selectedTextClipId: s.selectedTextClipId,
      selectedTextClipIds: s.selectedTextClipIds,
      selectedSubtitleId: s.selectedSubtitleId,
      selectedSubtitleIds: s.selectedSubtitleIds,
      selectedTransitionClipId: s.selectedTransitionClipId,
      draggedTransitionId: s.draggedTransitionId,
      setSelectedClipId: s.setSelectedClipId,
      setSelectedAudioClipId: s.setSelectedAudioClipId,
      setSelectedVisualId: s.setSelectedVisualId,
      setSelectedTextClipId: s.setSelectedTextClipId,
      setSelectedSubtitleId: s.setSelectedSubtitleId,
      selectTransitionBoundary: s.selectTransitionBoundary,
      setDraggedTransitionId: s.setDraggedTransitionId,
      setClipTransition: s.setClipTransition,
      selectTimelineItem: s.selectTimelineItem,
      clearTimelineSelection: s.clearTimelineSelection,
      setReplaceTargetClipId: s.setReplaceTargetClipId,
      masterAudio: s.masterAudio,
      masterTrackVolume: s.masterTrackVolume,
      masterTrackMuted: s.masterTrackMuted,
      bgmTrackVolume: s.bgmTrackVolume,
      bgmTrackMuted: s.bgmTrackMuted,
      sfxTrackVolume: s.sfxTrackVolume,
      sfxTrackMuted: s.sfxTrackMuted,
      setMasterTrackVolume: s.setMasterTrackVolume,
      setMasterTrackMuted: s.setMasterTrackMuted,
      setBgmTrackVolume: s.setBgmTrackVolume,
      setBgmTrackMuted: s.setBgmTrackMuted,
      setSfxTrackVolume: s.setSfxTrackVolume,
      setSfxTrackMuted: s.setSfxTrackMuted,
      setCurrentTime: s.setCurrentTime,
      setIsPlaying: s.setIsPlaying,
      timelineZoom: s.timelineZoom,
      setTimelineZoom: s.setTimelineZoom,
      timelineTool: s.timelineTool,
      setTimelineTool: s.setTimelineTool,
      autoSyncAudioLock: s.autoSyncAudioLock,
      setAutoSyncAudioLock: s.setAutoSyncAudioLock,
      lockedTracks: s.lockedTracks,
      toggleTrackLock: s.toggleTrackLock,
      beatSyncEnabled: s.beatSyncEnabled,
      setBeatSyncEnabled: s.setBeatSyncEnabled,
      magneticSnapEnabled: s.magneticSnapEnabled,
      setMagneticSnapEnabled: s.setMagneticSnapEnabled,
      historyPast: s.historyPast,
      historyFuture: s.historyFuture,
      undoTimeline: s.undoTimeline,
      redoTimeline: s.redoTimeline,
      pushUndoSnapshot: s.pushUndoSnapshot,
      addRawVideosToTimeline: s.addRawVideosToTimeline,
      reorderClips: s.reorderClips,
      deleteClip: s.deleteClip,
      duplicateClip: s.duplicateClip,
      deleteSelectedClip: s.deleteSelectedClip,
      clearTimeline: s.clearTimeline,
      clearProject: s.clearProject,
      updateClipDuration: s.updateClipDuration,
      leftTrimVideoClip: s.leftTrimVideoClip,
      updateClipProps: s.updateClipProps,
      slipClipSourceStart: s.slipClipSourceStart,
      updateClipRole: s.updateClipRole,
      addTextClip: s.addTextClip,
      moveTextClip: s.moveTextClip,
      trimTextClip: s.trimTextClip,
      deleteTextClip: s.deleteTextClip,
      addVisualCueAtPlayhead: s.addVisualCueAtPlayhead,
      moveVisualCue: s.moveVisualCue,
      trimVisualCue: s.trimVisualCue,
      deleteVisualCue: s.deleteVisualCue,
      runAutoGenerateVisualSfx: s.runAutoGenerateVisualSfx,
      isGeneratingVisualSfx: s.isGeneratingVisualSfx,
      visualSfxProgress: s.visualSfxProgress,
      moveSubtitleCue: s.moveSubtitleCue,
      trimSubtitleCue: s.trimSubtitleCue,
      deleteSubtitleCue: s.deleteSubtitleCue,
      runAutoGenerateSubtitles: s.runAutoGenerateSubtitles,
      isGeneratingSubtitles: s.isGeneratingSubtitles,
      subtitleProgress: s.subtitleProgress,
      shuffleBodyClips: s.shuffleBodyClips,
      splitClipAtPlayhead: s.splitClipAtPlayhead,
      splitSpecificClipAt: s.splitSpecificClipAt,
      trimClipSideToPlayhead: s.trimClipSideToPlayhead,
      runSnapToBeats: s.runSnapToBeats,
      moveAudioClip: s.moveAudioClip,
      trimAudioClip: s.trimAudioClip,
      updateAudioClipVolume: s.updateAudioClipVolume,
      toggleAudioClipMute: s.toggleAudioClipMute,
      deleteAudioClip: s.deleteAudioClip,
      selectTimelineMarquee: s.selectTimelineMarquee,
      moveSelectedTimelineItemsByDelta: s.moveSelectedTimelineItemsByDelta,
    }))
  );

  const transitionMode = useEditorStore((s) => s.transitionMode);
  const [dropTransitionBoundaryId, setDropTransitionBoundaryId] = useState<string | null>(null);

  const totalSelectedCount =
    selectedClipIds.length +
    selectedAudioClipIds.length +
    selectedVisualIds.length +
    selectedTextClipIds.length +
    selectedSubtitleIds.length;
  const hasAnySelection =
    totalSelectedCount > 0 ||
    !!selectedClipId ||
    !!selectedAudioClipId ||
    !!selectedVisualId ||
    !!selectedTextClipId ||
    !!selectedSubtitleId;
  const hasAnyTimelineContent =
    timelineClips.length > 0 ||
    visualCues.length > 0 ||
    textClips.length > 0 ||
    subtitleCues.length > 0 ||
    audioClips.length > 0;
  const hasClearableTimelineContent =
    (!lockedTracks.video && timelineClips.length > 0) ||
    (!lockedTracks.visual && visualCues.length > 0) ||
    (!lockedTracks.text && textClips.length > 0) ||
    (!lockedTracks.subtitle && subtitleCues.length > 0) ||
    audioClips.some((a) => !lockedTracks[a.track]);

  const renderTrackLockButton = (track: TimelineTrackKey, label: string) => {
    const isLocked = lockedTracks[track];
    return (
      <button
        onClick={(e) => {
          e.stopPropagation();
          toggleTrackLock(track);
        }}
        title={
          isLocked
            ? `Buka kunci track ${label}`
            : `Kunci track ${label} agar tidak ikut terhapus saat Clear Timeline`
        }
        className={`rounded p-0.5 transition shrink-0 ${
          isLocked
            ? "border border-amber-400/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
            : "border border-transparent text-zinc-500 hover:text-zinc-200 hover:bg-[#222228]"
        }`}
      >
        {isLocked ? (
          <Lock className="h-3 w-3" />
        ) : (
          <Unlock className="h-3 w-3" />
        )}
      </button>
    );
  };

  const [reorderDrag, setReorderDrag] = useState<{
    fromIdx: number;
    targetIdx: number;
    offsetX: number;
  } | null>(null);
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [slipActiveId, setSlipActiveId] = useState<string | null>(null);
  const [toolMenuOpen, setToolMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<TimelineContextMenuState | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [viewportWidth, setViewportWidth] = useState(960);
  const [visibleWindow, setVisibleWindow] = useState<{
    startPx: number;
    endPx: number;
  }>({ startPx: 0, endPx: 2400 });
  const scrollWrapperRef = useRef<HTMLDivElement | null>(null);
  const rulerViewportRef = useRef<HTMLDivElement | null>(null);
  const verticalScrollRef = useRef<HTMLDivElement | null>(null);
  const trackContainerRef = useRef<HTMLDivElement | null>(null);
  const toolDropdownRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number>(0);

  useEffect(() => {
    const el = scrollWrapperRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) {
        setViewportWidth(w);
        setVisibleWindow({
          startPx: el.scrollLeft,
          endPx: el.scrollLeft + w,
        });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const closeMenus = (e: MouseEvent) => {
      if (
        toolDropdownRef.current &&
        !toolDropdownRef.current.contains(e.target as Node)
      ) {
        setToolMenuOpen(false);
      }
      if (
        contextMenuRef.current &&
        !contextMenuRef.current.contains(e.target as Node)
      ) {
        setContextMenu(null);
      }
    };
    window.addEventListener("mousedown", closeMenus);
    return () => window.removeEventListener("mousedown", closeMenus);
  }, []);

  const getCursorTimelineSec = (clientX: number) => {
    if (!trackContainerRef.current) return 0;
    const rect = trackContainerRef.current.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left) / pxPerSecond);
  };

  const openContextMenu = (
    e: React.MouseEvent,
    payload: Omit<TimelineContextMenuState, "x" | "y" | "timeAtCursor">
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 235);
    const y = Math.min(e.clientY, window.innerHeight - 280);
    setContextMenu({
      ...payload,
      x: Math.max(8, x),
      y: Math.max(8, y),
      timeAtCursor: getCursorTimelineSec(e.clientX),
    });
  };

  const effectiveMasterDur = useMemo(
    () => getEffectiveMasterDuration(masterAudio, audioClips, timelineClips),
    [masterAudio, audioClips, timelineClips]
  );

  const contentTimelineDuration = useMemo(() => {
    const baseTotal = getTimelineTotalDuration(masterAudio, audioClips, timelineClips);
    const maxVisual = visualCues.reduce((m, v) => Math.max(m, v.timelineEnd), 0);
    const maxText = textClips.reduce((m, t) => Math.max(m, t.timelineEnd), 0);
    const maxSub = subtitleCues.reduce((m, s) => Math.max(m, s.timelineEnd), 0);
    return Math.max(baseTotal, maxVisual, maxText, maxSub);
  }, [masterAudio, timelineClips, audioClips, visualCues, textClips, subtitleCues]);

  const pxPerSecond = 26 * timelineZoom;
  const contentTrackPx =
    contentTimelineDuration > 0 ? contentTimelineDuration * pxPerSecond + 56 : 0;
  const hasHorizontalScroll = contentTrackPx > viewportWidth + 1;
  const trackWidth = hasHorizontalScroll
    ? Math.ceil(contentTrackPx)
    : viewportWidth;
  const totalTimelineDuration = trackWidth / pxPerSecond;

  const syncVisibleViewport = () => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper) return;
    if (rulerViewportRef.current) {
      rulerViewportRef.current.scrollLeft = wrapper.scrollLeft;
    }
    const left = wrapper.scrollLeft;
    const width = wrapper.clientWidth || viewportWidth;
    const rightEdgePx = left + width;

    setVisibleWindow((prev) => {
      if (
        Math.abs(prev.startPx - left) < 90 &&
        Math.abs(prev.endPx - rightEdgePx) < 90
      ) {
        return prev;
      }
      return { startPx: left, endPx: rightEdgePx };
    });
  };

  useEffect(() => {
    syncVisibleViewport();
  }, [timelineZoom, trackWidth, viewportWidth]);

  const handleTimelineScroll = () => {
    if (rulerViewportRef.current && scrollWrapperRef.current) {
      rulerViewportRef.current.scrollLeft = scrollWrapperRef.current.scrollLeft;
    }
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      syncVisibleViewport();
    });
  };

  const selectedClip = useMemo(
    () => timelineClips.find((c) => c.id === selectedClipId) ?? null,
    [timelineClips, selectedClipId]
  );

  const selectedAudioClip = useMemo(
    () => audioClips.find((c) => c.id === selectedAudioClipId) ?? null,
    [audioClips, selectedAudioClipId]
  );

  const masterClips = useMemo(
    () => audioClips.filter((c) => c.track === "master"),
    [audioClips]
  );
  const bgmClips = useMemo(
    () => audioClips.filter((c) => c.track === "bgm"),
    [audioClips]
  );
  const sfxClips = useMemo(
    () => audioClips.filter((c) => c.track === "sfx"),
    [audioClips]
  );

  const rulerStep =
    timelineZoom >= 2.8 ? 1 : timelineZoom >= 1.6 ? 2 : timelineZoom >= 0.9 ? 5 : 10;

  const rulerTicks = useMemo(() => {
    const padSec = rulerStep * 3;
    const minSec = Math.max(
      0,
      Math.floor((visibleWindow.startPx / pxPerSecond - padSec) / rulerStep) *
        rulerStep
    );
    const maxSec = Math.min(
      totalTimelineDuration,
      Math.ceil((visibleWindow.endPx / pxPerSecond + padSec) / rulerStep) *
        rulerStep
    );
    const ticks: number[] = [];
    for (let t = minSec; t <= maxSec + 0.01; t += rulerStep) {
      ticks.push(Math.round(t));
    }
    return ticks;
  }, [visibleWindow, pxPerSecond, totalTimelineDuration, rulerStep]);

  const findMagneticSnap = (
    rawSec: number,
    options?: {
      excludeAudioId?: string;
      excludeVideoId?: string;
      includePlayhead?: boolean;
      bypass?: boolean;
    }
  ): { sec: number; guide: number | null } => {
    if (!magneticSnapEnabled || options?.bypass) {
      return { sec: rawSec, guide: null };
    }
    const threshold = 9 / pxPerSecond;
    const state = useEditorStore.getState();
    const targets: number[] = [0];
    for (const vc of state.timelineClips) {
      if (vc.id === options?.excludeVideoId) continue;
      targets.push(vc.timelineStart, vc.timelineEnd);
    }
    for (const ac of state.audioClips) {
      if (ac.id === options?.excludeAudioId) continue;
      targets.push(ac.timelineStart, ac.timelineEnd);
    }
    for (const tc of state.textClips) {
      targets.push(tc.timelineStart, tc.timelineEnd);
    }
    for (const sc of state.subtitleCues) {
      targets.push(sc.timelineStart, sc.timelineEnd);
    }
    if (state.beatSyncEnabled && state.masterAudio?.beatTimes) {
      for (const b of state.masterAudio.beatTimes) {
        targets.push(b);
      }
    }
    if (options?.includePlayhead) {
      targets.push(state.currentTime);
    }

    let bestSec = rawSec;
    let bestDist = threshold;
    let guide: number | null = null;
    for (const t of targets) {
      const d = Math.abs(rawSec - t);
      if (d <= bestDist) {
        bestDist = d;
        bestSec = t;
        guide = t;
      }
    }
    return { sec: bestSec, guide };
  };

  const seekFromClientX = (clientX: number, bypassSnap = false) => {
    if (!trackContainerRef.current) return;
    const rect = trackContainerRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const rawSec = Math.max(0, Math.min(totalTimelineDuration, x / pxPerSecond));
    const snap = findMagneticSnap(rawSec, { bypass: bypassSnap });
    setSnapGuideSec(snap.guide);
    setCurrentTime(Math.max(0, Math.min(totalTimelineDuration, snap.sec)));
  };

  const handleTimelineWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const wrapper = scrollWrapperRef.current;
    if (!wrapper) return;
    if (e.ctrlKey) {
      e.preventDefault();
      const rect = wrapper.getBoundingClientRect();
      const mouseOffsetX = Math.max(0, e.clientX - rect.left);
      const oldPxPerSec = 26 * timelineZoom;
      const anchorSec = (wrapper.scrollLeft + mouseOffsetX) / oldPxPerSec;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(0.5, Math.min(4, timelineZoom * factor));
      const newPxPerSec = 26 * nextZoom;
      setTimelineZoom(nextZoom);
      requestAnimationFrame(() => {
        if (scrollWrapperRef.current) {
          scrollWrapperRef.current.scrollLeft = Math.max(
            0,
            anchorSec * newPxPerSec - mouseOffsetX
          );
          syncVisibleViewport();
        }
      });
      return;
    }
    if (Math.abs(e.deltaX) > 0) {
      wrapper.scrollLeft += e.deltaX;
    } else if (e.shiftKey && e.deltaY !== 0) {
      wrapper.scrollLeft += e.deltaY;
    } else if (e.deltaY !== 0) {
      const vBox = verticalScrollRef.current;
      const canScrollVert = vBox && vBox.scrollHeight > vBox.clientHeight + 2;
      if (!canScrollVert) {
        wrapper.scrollLeft += e.deltaY;
      }
    }
  };

  const handleEmptyTrackMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if (timelineTool !== "select" || !trackContainerRef.current) {
      clearTimelineSelection();
      handlePlayheadScrubStart(e);
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    setIsPlaying(false);

    const containerRect = trackContainerRef.current.getBoundingClientRect();
    const startX = Math.max(0, e.clientX - containerRect.left);
    const startY = Math.max(0, e.clientY - containerRect.top);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    let moved = false;

    const TRACK_BANDS = [
      { key: "subtitle" as const, y0: 0, y1: 32 },
      { key: "text" as const, y0: 32, y1: 64 },
      { key: "visual" as const, y0: 64, y1: 100 },
      { key: "video" as const, y0: 100, y1: 160 },
      { key: "master" as const, y0: 160, y1: 200 },
      { key: "bgm" as const, y0: 200, y1: 240 },
      { key: "sfx" as const, y0: 240, y1: 276 },
    ];

    bindRafDrag(
      (moveEvt) => {
        const curRect = trackContainerRef.current?.getBoundingClientRect() ?? containerRect;
        const curX = Math.max(0, moveEvt.clientX - curRect.left);
        const curY = Math.max(0, Math.min(280, moveEvt.clientY - curRect.top));
        if (!moved && Math.hypot(curX - startX, curY - startY) < 6) {
          return;
        }
        moved = true;
        const x0 = Math.min(startX, curX);
        const x1 = Math.max(startX, curX);
        const y0 = Math.min(startY, curY);
        const y1 = Math.max(startY, curY);
        setMarqueeBox({
          left: x0,
          top: y0,
          width: Math.max(2, x1 - x0),
          height: Math.max(2, y1 - y0),
        });

        const t0 = x0 / pxPerSecond;
        const t1 = x1 / pxPerSecond;
        const hitTrack = (k: (typeof TRACK_BANDS)[number]["key"]) => {
          const b = TRACK_BANDS.find((item) => item.key === k);
          return b ? y1 >= b.y0 && y0 <= b.y1 : false;
        };

        const st = useEditorStore.getState();
        const videoIds = hitTrack("video")
          ? st.timelineClips
              .filter((c) => c.timelineEnd >= t0 && c.timelineStart <= t1)
              .map((c) => c.id)
          : [];
        const visualIds = hitTrack("visual")
          ? st.visualCues
              .filter((v) => v.timelineEnd >= t0 && v.timelineStart <= t1)
              .map((v) => v.id)
          : [];
        const textIds = hitTrack("text")
          ? st.textClips
              .filter((t) => t.timelineEnd >= t0 && t.timelineStart <= t1)
              .map((t) => t.id)
          : [];
        const subtitleIds = hitTrack("subtitle")
          ? st.subtitleCues
              .filter((c) => c.timelineEnd >= t0 && c.timelineStart <= t1)
              .map((c) => c.id)
          : [];
        const audioIds = st.audioClips
          .filter(
            (a) =>
              hitTrack(a.track) &&
              a.timelineEnd >= t0 &&
              a.timelineStart <= t1
          )
          .map((a) => a.id);

        selectTimelineMarquee({
          videoIds,
          audioIds,
          visualIds,
          textIds,
          subtitleIds,
          additive,
        });
      },
      () => {
        setMarqueeBox(null);
        if (!moved) {
          if (!additive) {
            clearTimelineSelection();
          }
          seekFromClientX(e.clientX, e.altKey);
          setSnapGuideSec(null);
        }
      }
    );
  };

  const handlePlayheadScrubStart = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsPlaying(false);
    seekFromClientX(e.clientX, e.altKey);

    let active = true;
    let pointerX = e.clientX;
    let pointerAlt = e.altKey;
    let rafId = 0;

    const tick = () => {
      if (!active) return;
      const wrapper = scrollWrapperRef.current;
      if (wrapper) {
        const wRect = wrapper.getBoundingClientRect();
        const edgeZone = 44;
        if (pointerX > wRect.right - edgeZone) {
          const overflow = pointerX - (wRect.right - edgeZone);
          const speed = Math.min(34, Math.max(4, overflow * 0.32));
          wrapper.scrollLeft += speed;
          syncVisibleViewport();
          seekFromClientX(pointerX, pointerAlt);
        } else if (pointerX < wRect.left + edgeZone && wrapper.scrollLeft > 0) {
          const overflow = wRect.left + edgeZone - pointerX;
          const speed = Math.min(34, Math.max(4, overflow * 0.32));
          wrapper.scrollLeft = Math.max(0, wrapper.scrollLeft - speed);
          syncVisibleViewport();
          seekFromClientX(pointerX, pointerAlt);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    const onMove = (moveEvt: MouseEvent) => {
      pointerX = moveEvt.clientX;
      pointerAlt = moveEvt.altKey;
      seekFromClientX(pointerX, pointerAlt);
    };

    const onUp = () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      setSnapGuideSec(null);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    rafId = requestAnimationFrame(tick);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleVideoLeftTrimStart = (
    e: React.MouseEvent,
    clip: TimelineClip
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (lockedTracks.video) return;
    setSelectedClipId(clip.id);
    pushUndoSnapshot();
    const startX = e.clientX;
    const initSourceStart = clip.sourceStart;
    const initDuration = clip.duration;
    const initStart = clip.timelineStart;
    const initEnd = clip.timelineEnd;

    bindRafDrag(
      (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const rawLeftEdge = initStart + dx / pxPerSecond;
        const snap = findMagneticSnap(rawLeftEdge, {
          excludeVideoId: clip.id,
          includePlayhead: true,
          bypass: moveEvt.altKey,
        });
        setSnapGuideSec(snap.guide);
        const deltaSec = snap.sec - initStart;
        const clampedDelta = Math.max(-initSourceStart, Math.min(initDuration - 0.6, deltaSec));
        const nextSourceStart = initSourceStart + clampedDelta;
        const nextDuration = Math.max(0.6, initDuration - clampedDelta);
        leftTrimVideoClip(clip.id, nextSourceStart, nextDuration, false);
        setCurrentTime(Math.max(0, initEnd - nextDuration));
      },
      () => setSnapGuideSec(null)
    );
  };

  const handleVideoPointerDragStart = (
    e: React.MouseEvent,
    clip: TimelineClip,
    idx: number
  ) => {
    if (e.button !== 0) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      selectTimelineItem("video", clip.id, {
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey || e.metaKey,
      });
      return;
    }
    if (lockedTracks.video) {
      e.stopPropagation();
      selectTimelineItem("video", clip.id);
      return;
    }
    if (timelineTool === "slip" || e.altKey) {
      handleVideoSlipStart(e, clip);
      return;
    }
    if (timelineTool === "blade") {
      e.stopPropagation();
      const splitT = getCursorTimelineSec(e.clientX);
      splitSpecificClipAt("video", clip.id, splitT);
      return;
    }

    e.stopPropagation();
    const startX = e.clientX;
    let moved = false;
    let currentTargetIdx = idx;

    bindRafDrag(
      (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        if (!moved && Math.abs(dx) < 6) {
          return;
        }
        moved = true;
        const cursorSec = getCursorTimelineSec(moveEvt.clientX);
        const clips = useEditorStore.getState().timelineClips;
        let targetIdx = idx;
        for (let i = 0; i < clips.length; i++) {
          const mid = (clips[i].timelineStart + clips[i].timelineEnd) / 2;
          if (dx > 0 && cursorSec > mid) {
            targetIdx = i;
          } else if (dx < 0 && cursorSec < mid && i < targetIdx) {
            targetIdx = i;
          }
        }
        currentTargetIdx = targetIdx;
        setReorderDrag({
          fromIdx: idx,
          targetIdx,
          offsetX: dx,
        });
      },
      () => {
        if (moved) {
          setReorderDrag(null);
          if (currentTargetIdx !== idx) {
            reorderClips(idx, currentTargetIdx);
          }
        } else {
          selectTimelineItem("video", clip.id);
          setCurrentTime(clip.timelineStart);
        }
      }
    );
  };

  const captureMultiDragOrigins = () => {
    const st = useEditorStore.getState();
    const audio: Record<string, number> = {};
    const visual: Record<string, number> = {};
    const text: Record<string, number> = {};
    const subtitle: Record<string, number> = {};
    let minStart = Infinity;

    if (!st.lockedTracks.subtitle) {
      for (const c of st.subtitleCues) {
        if (st.selectedSubtitleIds.includes(c.id)) {
          subtitle[c.id] = c.timelineStart;
          minStart = Math.min(minStart, c.timelineStart);
        }
      }
    }
    if (!st.lockedTracks.text) {
      for (const t of st.textClips) {
        if (st.selectedTextClipIds.includes(t.id)) {
          text[t.id] = t.timelineStart;
          minStart = Math.min(minStart, t.timelineStart);
        }
      }
    }
    if (!st.lockedTracks.visual) {
      for (const v of st.visualCues) {
        if (st.selectedVisualIds.includes(v.id)) {
          visual[v.id] = v.timelineStart;
          minStart = Math.min(minStart, v.timelineStart);
        }
      }
    }
    for (const a of st.audioClips) {
      if (!st.lockedTracks[a.track] && st.selectedAudioClipIds.includes(a.id)) {
        audio[a.id] = a.timelineStart;
        minStart = Math.min(minStart, a.timelineStart);
      }
    }
    return {
      origins: { audio, visual, text, subtitle },
      count:
        Object.keys(audio).length +
        Object.keys(visual).length +
        Object.keys(text).length +
        Object.keys(subtitle).length,
      minStart: Number.isFinite(minStart) ? minStart : 0,
    };
  };

  const startAnchoredMove = (
    e: React.MouseEvent,
    initStart: number,
    duration: number,
    onSelect: () => void,
    onMove: (nextStart: number) => void,
    multiCandidateId?: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const pre = captureMultiDragOrigins();
    const isPartOfMulti =
      pre.count > 1 &&
      Boolean(
        multiCandidateId &&
          (pre.origins.subtitle[multiCandidateId] !== undefined ||
            pre.origins.text[multiCandidateId] !== undefined ||
            pre.origins.visual[multiCandidateId] !== undefined ||
            pre.origins.audio[multiCandidateId] !== undefined)
      );
    if (!isPartOfMulti) {
      onSelect();
    }
    pushUndoSnapshot();
    const startX = e.clientX;
    const dur = Math.max(0.25, duration);

    bindRafDrag(
      (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const rawStart = Math.max(0, initStart + dx / pxPerSecond);
        const snapStart = findMagneticSnap(rawStart, {
          includePlayhead: true,
          bypass: moveEvt.altKey,
        });
        const snapEnd = findMagneticSnap(rawStart + dur, {
          includePlayhead: true,
          bypass: moveEvt.altKey,
        });
        const dStart =
          snapStart.guide !== null ? Math.abs(snapStart.sec - rawStart) : Infinity;
        const dEnd =
          snapEnd.guide !== null
            ? Math.abs(snapEnd.sec - (rawStart + dur))
            : Infinity;
        let finalStart = rawStart;
        let guide: number | null = null;
        if (dStart <= dEnd && snapStart.guide !== null) {
          finalStart = snapStart.sec;
          guide = snapStart.guide;
        } else if (snapEnd.guide !== null) {
          finalStart = Math.max(0, snapEnd.sec - dur);
          guide = snapEnd.guide;
        }
        setSnapGuideSec(guide);
        if (isPartOfMulti) {
          const delta = Math.max(-pre.minStart, finalStart - initStart);
          moveSelectedTimelineItemsByDelta(delta, pre.origins);
        } else {
          onMove(finalStart);
        }
      },
      () => setSnapGuideSec(null)
    );
  };

  const startAnchoredTrim = (
    e: React.MouseEvent,
    initEdge: number,
    onSelect: () => void,
    onTrim: (nextEdgeSec: number) => void
  ) => {
    e.preventDefault();
    e.stopPropagation();
    onSelect();
    pushUndoSnapshot();
    const startX = e.clientX;

    bindRafDrag(
      (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const rawEdge = initEdge + dx / pxPerSecond;
        const snap = findMagneticSnap(rawEdge, {
          includePlayhead: true,
          bypass: moveEvt.altKey,
        });
        setSnapGuideSec(snap.guide);
        onTrim(snap.sec);
      },
      () => setSnapGuideSec(null)
    );
  };

  const handleTextMoveStart = (
    e: React.MouseEvent,
    tc: TextOverlayClip
  ) => {
    if (e.button === 0 && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      selectTimelineItem("text", tc.id, {
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey || e.metaKey,
      });
      return;
    }
    if (lockedTracks.text) {
      e.stopPropagation();
      selectTimelineItem("text", tc.id);
      return;
    }
    return startAnchoredMove(
      e,
      tc.timelineStart,
      Math.max(0.5, tc.timelineEnd - tc.timelineStart),
      () => selectTimelineItem("text", tc.id),
      (nextStart) => moveTextClip(tc.id, nextStart, false),
      tc.id
    );
  };

  const handleTextTrimStart = (
    e: React.MouseEvent,
    tc: TextOverlayClip,
    side: "left" | "right"
  ) => {
    if (lockedTracks.text) {
      e.stopPropagation();
      return;
    }
    return startAnchoredTrim(
      e,
      side === "left" ? tc.timelineStart : tc.timelineEnd,
      () => setSelectedTextClipId(tc.id),
      (edgeSec) => trimTextClip(tc.id, side, edgeSec, false)
    );
  };

  const handleSubtitleMoveStart = (
    e: React.MouseEvent,
    cue: SubtitleCue
  ) => {
    if (e.button === 0 && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      selectTimelineItem("subtitle", cue.id, {
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey || e.metaKey,
      });
      return;
    }
    if (lockedTracks.subtitle) {
      e.stopPropagation();
      selectTimelineItem("subtitle", cue.id);
      return;
    }
    return startAnchoredMove(
      e,
      cue.timelineStart,
      Math.max(0.25, cue.timelineEnd - cue.timelineStart),
      () => selectTimelineItem("subtitle", cue.id),
      (nextStart) => moveSubtitleCue(cue.id, nextStart, false),
      cue.id
    );
  };

  const handleSubtitleTrimStart = (
    e: React.MouseEvent,
    cue: SubtitleCue,
    side: "left" | "right"
  ) => {
    if (lockedTracks.subtitle) {
      e.stopPropagation();
      return;
    }
    return startAnchoredTrim(
      e,
      side === "left" ? cue.timelineStart : cue.timelineEnd,
      () => setSelectedSubtitleId(cue.id),
      (edgeSec) => trimSubtitleCue(cue.id, side, edgeSec, false)
    );
  };

  const handleVisualMoveStart = (
    e: React.MouseEvent,
    vc: VisualOverlayCue
  ) => {
    if (e.button === 0 && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      selectTimelineItem("visual", vc.id, {
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey || e.metaKey,
      });
      return;
    }
    if (lockedTracks.visual) {
      e.stopPropagation();
      selectTimelineItem("visual", vc.id);
      return;
    }
    return startAnchoredMove(
      e,
      vc.timelineStart,
      Math.max(0.5, vc.timelineEnd - vc.timelineStart),
      () => selectTimelineItem("visual", vc.id),
      (nextStart) => moveVisualCue(vc.id, nextStart, false),
      vc.id
    );
  };

  const handleVisualTrimStart = (
    e: React.MouseEvent,
    vc: VisualOverlayCue,
    side: "left" | "right"
  ) => {
    if (lockedTracks.visual) {
      e.stopPropagation();
      return;
    }
    return startAnchoredTrim(
      e,
      side === "left" ? vc.timelineStart : vc.timelineEnd,
      () => setSelectedVisualId(vc.id),
      (edgeSec) => trimVisualCue(vc.id, side, edgeSec, false)
    );
  };

  const handleTrimEdgeStart = (
    e: React.MouseEvent,
    clipId: string,
    initialDuration: number
  ) => {
    e.stopPropagation();
    if (lockedTracks.video) return;
    pushUndoSnapshot();
    const startX = e.clientX;
    const clipStart =
      timelineClips.find((c) => c.id === clipId)?.timelineStart ?? 0;

    bindRafDrag(
      (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const rawDur = Math.max(0.6, initialDuration + dx / pxPerSecond);
        const snap = findMagneticSnap(clipStart + rawDur, {
          excludeVideoId: clipId,
          includePlayhead: true,
          bypass: moveEvt.altKey,
        });
        setSnapGuideSec(snap.guide);
        const snappedDur = Math.max(0.6, snap.sec - clipStart);
        updateClipDuration(clipId, snappedDur, false);
        const updated = useEditorStore
          .getState()
          .timelineClips.find((c) => c.id === clipId);
        if (updated) {
          setCurrentTime(Math.max(updated.timelineStart, updated.timelineEnd - 0.12));
        }
      },
      () => setSnapGuideSec(null)
    );
  };

  const handleVideoSlipStart = (
    e: React.MouseEvent,
    clip: TimelineClip
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedClipId(clip.id);
    setIsPlaying(false);
    setSlipActiveId(clip.id);
    pushUndoSnapshot();
    const startX = e.clientX;
    const initialSourceStart = clip.sourceStart;

    bindRafDrag(
      (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const deltaSec = dx / pxPerSecond;
        slipClipSourceStart(clip.id, initialSourceStart + deltaSec, false);
        setCurrentTime(clip.timelineStart);
      },
      () => setSlipActiveId(null)
    );
  };

  const handleAudioMoveStart = (
    e: React.MouseEvent,
    clip: AudioTimelineClip
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (lockedTracks[clip.track]) {
      selectTimelineItem("audio", clip.id);
      return;
    }
    const pre = captureMultiDragOrigins();
    const isPartOfMulti =
      pre.count > 1 && pre.origins.audio[clip.id] !== undefined;
    if (!isPartOfMulti) {
      selectTimelineItem("audio", clip.id);
    }
    pushUndoSnapshot();
    const startX = e.clientX;
    const initialStart = clip.timelineStart;

    bindRafDrag(
      (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const rawStart = Math.max(0, initialStart + dx / pxPerSecond);
        const snapStart = findMagneticSnap(rawStart, {
          excludeAudioId: clip.id,
          includePlayhead: true,
          bypass: moveEvt.altKey,
        });
        const snapEnd = findMagneticSnap(rawStart + clip.duration, {
          excludeAudioId: clip.id,
          includePlayhead: true,
          bypass: moveEvt.altKey,
        });
        const distStart =
          snapStart.guide !== null ? Math.abs(snapStart.sec - rawStart) : Infinity;
        const distEnd =
          snapEnd.guide !== null
            ? Math.abs(snapEnd.sec - (rawStart + clip.duration))
            : Infinity;

        let finalStart = rawStart;
        let guide: number | null = null;
        if (distStart <= distEnd && snapStart.guide !== null) {
          finalStart = snapStart.sec;
          guide = snapStart.guide;
        } else if (snapEnd.guide !== null) {
          finalStart = Math.max(0, snapEnd.sec - clip.duration);
          guide = snapEnd.guide;
        }
        setSnapGuideSec(guide);
        if (isPartOfMulti) {
          const delta = Math.max(-pre.minStart, finalStart - initialStart);
          moveSelectedTimelineItemsByDelta(delta, pre.origins);
        } else {
          moveAudioClip(clip.id, finalStart, false);
        }
      },
      () => setSnapGuideSec(null)
    );
  };

  const handleAudioTrimStart = (
    e: React.MouseEvent,
    clip: AudioTimelineClip,
    side: "left" | "right"
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedAudioClipId(clip.id);
    if (lockedTracks[clip.track]) return;
    pushUndoSnapshot();
    const startX = e.clientX;
    const initialEdge = side === "left" ? clip.timelineStart : clip.timelineEnd;

    bindRafDrag(
      (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const rawEdge = initialEdge + dx / pxPerSecond;
        const snap = findMagneticSnap(rawEdge, {
          excludeAudioId: clip.id,
          includePlayhead: true,
          bypass: moveEvt.altKey,
        });
        setSnapGuideSec(snap.guide);
        trimAudioClip(clip.id, side, snap.sec, false);
      },
      () => setSnapGuideSec(null)
    );
  };

  const renderAudioLane = (clips: AudioTimelineClip[], kind: "master" | "bgm" | "sfx") => {
    const isMaster = kind === "master";
    const laneBg =
      kind === "master"
        ? "border-[#2a434a] bg-[#141d20]"
        : kind === "sfx"
          ? "border-[#463f2e] bg-[#1d1a14]"
          : "border-[#2c384a] bg-[#151b24]";
    const waveColor =
      kind === "master" ? "#659aa6" : kind === "sfx" ? "#b09b6c" : "#6c86ab";
    const badgeColor =
      kind === "master"
        ? "bg-[#1c3036] text-[#9ac0c8] border border-[#2d4c54]"
        : kind === "sfx"
          ? "bg-[#2e291d] text-[#d4c298] border border-[#4f4632]"
          : "bg-[#1e2938] text-slate-300 border border-[#30425c]";
    const laneHeight = kind === "sfx" ? "h-9" : "h-10";

    const isLaneLocked = lockedTracks[kind];

    return (
      <div
        onMouseDown={handleEmptyTrackMouseDown}
        onContextMenu={(e) => openContextMenu(e, { kind: "empty" })}
        className={`relative ${laneHeight} border-b border-[#222228] px-0 cursor-ew-resize shrink-0 ${
          isLaneLocked ? "bg-amber-950/10" : ""
        }`}
      >
        {clips.map((ac) => {
            const leftPx = ac.timelineStart * pxPerSecond;
            const widthPx = Math.max(4, ac.duration * pxPerSecond);
            const isSelected =
              selectedAudioClipId === ac.id || selectedAudioClipIds.includes(ac.id);

            return (
              <div
                key={ac.id}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  if (e.shiftKey || e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    selectTimelineItem("audio", ac.id, {
                      shiftKey: e.shiftKey,
                      ctrlKey: e.ctrlKey || e.metaKey,
                    });
                    return;
                  }
                  if (isLaneLocked) {
                    e.stopPropagation();
                    selectTimelineItem("audio", ac.id);
                    return;
                  }
                  if (timelineTool === "blade") {
                    e.stopPropagation();
                    const splitT = getCursorTimelineSec(e.clientX);
                    splitSpecificClipAt("audio", ac.id, splitT);
                    return;
                  }
                  handleAudioMoveStart(e, ac);
                }}
                onContextMenu={(e) => {
                  if (!selectedAudioClipIds.includes(ac.id)) {
                    selectTimelineItem("audio", ac.id);
                  }
                  openContextMenu(e, { kind: "audio", audioClip: ac });
                }}
                style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                className={`group absolute top-1 bottom-1 rounded border overflow-hidden ${
                  isLaneLocked
                    ? "cursor-default"
                    : timelineTool === "blade"
                    ? "cursor-crosshair"
                    : "cursor-grab active:cursor-grabbing"
                } ${laneBg} ${
                  isSelected ? "ring-1 ring-[#74a8b3] z-10" : ""
                } ${ac.muted ? "opacity-45" : ""}`}
              >
                <WaveformCanvas
                  peaks={ac.waveformPeaks}
                  sourceStart={ac.sourceStart}
                  duration={ac.duration}
                  maxDuration={ac.maxDuration}
                  widthPx={widthPx}
                  color={waveColor}
                />

                {(ac.fadeIn ?? 0) > 0.02 && (
                  <div
                    style={{
                      width: `${Math.min(widthPx, (ac.fadeIn ?? 0) * pxPerSecond)}px`,
                    }}
                    title={`Fade In ${ac.fadeIn?.toFixed(2)}s`}
                    className="pointer-events-none absolute left-0 top-0 bottom-0 z-10 bg-gradient-to-r from-black/75 via-black/35 to-transparent border-r border-white/25"
                  />
                )}
                {(ac.fadeOut ?? 0) > 0.02 && (
                  <div
                    style={{
                      width: `${Math.min(widthPx, (ac.fadeOut ?? 0) * pxPerSecond)}px`,
                    }}
                    title={`Fade Out ${ac.fadeOut?.toFixed(2)}s`}
                    className="pointer-events-none absolute right-0 top-0 bottom-0 z-10 bg-gradient-to-l from-black/75 via-black/35 to-transparent border-l border-white/25"
                  />
                )}

                <div className="relative z-10 flex h-full items-center justify-between px-1.5 gap-1">
                  <div className="flex items-center gap-1 min-w-0">
                    <span
                      className={`rounded px-1 py-0.2 text-[9px] font-bold shrink-0 ${badgeColor}`}
                    >
                      {isMaster ? "MASTER" : kind === "sfx" ? "SFX" : "BGM"}
                    </span>
                    <span className="truncate text-[10px] font-medium text-zinc-100 drop-shadow">
                      {ac.name} • {Math.round(ac.volume * 100)}%
                    </span>
                  </div>

                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition shrink-0">
                    <button
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleAudioClipMute(ac.id);
                      }}
                      className="rounded bg-black/70 p-0.5 text-zinc-200 hover:text-[#74a8b3]"
                    >
                      {ac.muted ? (
                        <VolumeX className="h-3 w-3 text-rose-400" />
                      ) : (
                        <Volume2 className="h-3 w-3" />
                      )}
                    </button>
                    {!isLaneLocked && (
                      <button
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteAudioClip(ac.id);
                        }}
                        className="rounded bg-black/70 p-0.5 text-zinc-300 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div
                  onMouseDown={(e) => handleAudioTrimStart(e, ac, "left")}
                  title="Trim awal klip audio"
                  className="absolute left-0 top-0 bottom-0 z-20 w-1.5 cursor-ew-resize bg-white/15 opacity-0 group-hover:opacity-100 hover:bg-[#5a9ca8]"
                />
                <div
                  onMouseDown={(e) => handleAudioTrimStart(e, ac, "right")}
                  title="Trim akhir klip audio"
                  className="absolute right-0 top-0 bottom-0 z-20 w-1.5 cursor-ew-resize bg-white/15 opacity-0 group-hover:opacity-100 hover:bg-[#5a9ca8]"
                />
              </div>
            );
          })}

        {isMaster &&
          beatSyncEnabled &&
          masterAudio?.beatTimes?.map((beatSec, bIdx) => (
            <div
              key={bIdx}
              style={{ left: `${beatSec * pxPerSecond}px` }}
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#5a9ca8]/30"
            />
          ))}
      </div>
    );
  };

  return (
    <section className="flex h-full flex-col bg-[#18181b] select-none">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#26262b] bg-[#141416] px-3 py-1.5 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={undoTimeline}
            disabled={historyPast.length === 0}
            title="Undo (Ctrl+Z)"
            className="rounded border border-[#2c2c32] bg-[#1e1e22] p-1 text-zinc-300 hover:bg-[#2a2a32] hover:text-white disabled:opacity-35 transition"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={redoTimeline}
            disabled={historyFuture.length === 0}
            title="Redo (Ctrl+Y)"
            className="rounded border border-[#2c2c32] bg-[#1e1e22] p-1 text-zinc-300 hover:bg-[#2a2a32] hover:text-white disabled:opacity-35 transition"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-[#2c2c32]" />

          <div className="relative flex items-center" ref={toolDropdownRef}>
            <button
              onClick={() => setToolMenuOpen((prev) => !prev)}
              title="Menu Tools & Shortcut Timeline"
              className={`inline-flex h-6 items-center gap-1.5 rounded border px-2 text-[11px] font-medium transition-colors ${
                timelineTool !== "select" || toolMenuOpen
                  ? "border-[#74a8b3]/60 bg-[#5a9ca8]/15 text-[#74a8b3]"
                  : "border-[#2c2c32] bg-[#1e1e22] text-zinc-200 hover:border-[#3d3d46] hover:text-white"
              }`}
            >
              {timelineTool === "blade" ? (
                <Scissors className="h-3 w-3 shrink-0" />
              ) : timelineTool === "slip" ? (
                <MoveHorizontal className="h-3 w-3 shrink-0" />
              ) : (
                <MousePointer className="h-3 w-3 text-[#74a8b3] shrink-0" />
              )}
              <span>
                {timelineTool === "blade"
                  ? "Blade"
                  : timelineTool === "slip"
                  ? "Slip"
                  : "Select"}
              </span>
              <kbd className="rounded bg-black/35 px-1 py-0.2 font-mono text-[9px] text-zinc-400">
                {timelineTool === "blade"
                  ? "B"
                  : timelineTool === "slip"
                  ? "Y"
                  : "A"}
              </kbd>
              <ChevronDown
                className={`h-3 w-3 text-zinc-400 transition-transform ${
                  toolMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {toolMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 z-50 w-60 rounded-lg border border-[#32323a] bg-[#18181c] p-1.5 shadow-2xl text-[11px]">
                <div className="px-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  Alat Kursor
                </div>
                <button
                  onClick={() => {
                    setTimelineTool("select");
                    setToolMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-[#25252d] transition-colors ${
                    timelineTool === "select" ? "text-[#74a8b3] bg-[#5a9ca8]/10" : "text-zinc-200"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <MousePointer className="h-3.5 w-3.5 shrink-0" />
                    Select / Arrow
                  </span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    A
                  </kbd>
                </button>
                <button
                  onClick={() => {
                    setTimelineTool("blade");
                    setToolMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-[#25252d] transition-colors ${
                    timelineTool === "blade" ? "text-[#74a8b3] bg-[#5a9ca8]/10" : "text-zinc-200"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Scissors className="h-3.5 w-3.5 shrink-0" />
                    Blade / Potong
                  </span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    B
                  </kbd>
                </button>
                <button
                  onClick={() => {
                    setTimelineTool("slip");
                    setToolMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-[#25252d] transition-colors ${
                    timelineTool === "slip" ? "text-[#74a8b3] bg-[#5a9ca8]/10" : "text-zinc-200"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <MoveHorizontal className="h-3.5 w-3.5 shrink-0" />
                    Slip Source
                  </span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    Y
                  </kbd>
                </button>

                <div className="my-1.5 h-px bg-[#282830]" />
                <div className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  Aksi Klip
                </div>

                <button
                  onClick={() => {
                    splitClipAtPlayhead();
                    setToolMenuOpen(false);
                  }}
                  disabled={timelineClips.length === 0 && audioClips.length === 0}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-zinc-200 hover:bg-[#25252d] disabled:opacity-40 transition-colors"
                >
                  <span>Split di Playhead</span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    S
                  </kbd>
                </button>
                <button
                  onClick={() => {
                    trimClipSideToPlayhead("left");
                    setToolMenuOpen(false);
                  }}
                  disabled={timelineClips.length === 0 && audioClips.length === 0}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-zinc-200 hover:bg-[#25252d] disabled:opacity-40 transition-colors"
                >
                  <span>Potong Kiri (Trim Start)</span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    Q
                  </kbd>
                </button>
                <button
                  onClick={() => {
                    trimClipSideToPlayhead("right");
                    setToolMenuOpen(false);
                  }}
                  disabled={timelineClips.length === 0 && audioClips.length === 0}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-zinc-200 hover:bg-[#25252d] disabled:opacity-40 transition-colors"
                >
                  <span>Potong Kanan (Trim End)</span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    W
                  </kbd>
                </button>
                <button
                  onClick={() => {
                    deleteSelectedClip();
                    setToolMenuOpen(false);
                  }}
                  disabled={!hasAnySelection}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-rose-300 hover:bg-[#25252d] disabled:opacity-40 transition-colors"
                >
                  <span>
                    {totalSelectedCount > 1
                      ? `Hapus ${totalSelectedCount} Terpilih`
                      : "Hapus Terpilih"}
                  </span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    Del
                  </kbd>
                </button>

                <div className="my-1.5 h-px bg-[#282830]" />
                <div className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                  Riwayat
                </div>

                <button
                  onClick={() => {
                    undoTimeline();
                    setToolMenuOpen(false);
                  }}
                  disabled={historyPast.length === 0}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-zinc-200 hover:bg-[#25252d] disabled:opacity-40 transition-colors"
                >
                  <span>Undo</span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    Ctrl+Z
                  </kbd>
                </button>
                <button
                  onClick={() => {
                    redoTimeline();
                    setToolMenuOpen(false);
                  }}
                  disabled={historyFuture.length === 0}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-zinc-200 hover:bg-[#25252d] disabled:opacity-40 transition-colors"
                >
                  <span>Redo</span>
                  <kbd className="min-w-[26px] text-center rounded bg-[#26262f] border border-[#32323d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    Ctrl+Y
                  </kbd>
                </button>
                <button
                  onClick={() => {
                    clearTimeline();
                    setToolMenuOpen(false);
                  }}
                  disabled={!hasClearableTimelineContent}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-amber-300 hover:bg-[#25252d] disabled:opacity-40 transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Eraser className="h-3.5 w-3.5 shrink-0" />
                    Bersihkan Timeline
                  </span>
                </button>
              </div>
            )}
          </div>

          <button
            onClick={splitClipAtPlayhead}
            disabled={timelineClips.length === 0 && audioClips.length === 0}
            title="Potong klip video/audio di posisi playhead (S)"
            className="inline-flex h-6 items-center gap-1 rounded border border-[#2c2c32] bg-[#1e1e22] px-2 text-[11px] font-medium text-zinc-200 hover:border-[#74a8b3] hover:text-[#74a8b3] disabled:opacity-35 transition-colors"
          >
            <Scissors className="h-3 w-3" />
            Split
          </button>

          <button
            onClick={deleteSelectedClip}
            disabled={!hasAnySelection}
            title="Hapus item terpilih di timeline (Del / Backspace, Shift+Klik untuk pilih banyak)"
            className="inline-flex items-center gap-1 rounded border border-[#2c2c32] bg-[#1e1e22] px-2 py-0.5 text-[11px] font-medium text-zinc-200 hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-35 transition"
          >
            <Trash2 className="h-3 w-3" />
            {totalSelectedCount > 1 ? `Delete (${totalSelectedCount})` : "Delete"}
          </button>

          <button
            onClick={() => addTextClip("Teks Baru")}
            title="Tambahkan lapisan teks/judul ala TikTok di posisi playhead"
            className="inline-flex items-center gap-1 rounded border border-[#2c2c32] bg-[#1e1e22] px-2 py-0.5 text-[11px] font-medium text-emerald-300 hover:border-emerald-400/60 transition"
          >
            <Type className="h-3 w-3" />
            + Teks
          </button>

          <button
            onClick={() => void runAutoGenerateSubtitles()}
            disabled={isGeneratingSubtitles}
            title="Generate Auto-Caption / Subtitle otomatis dari audio dengan AI Whisper"
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition ${
              isGeneratingSubtitles
                ? "border-[#786c91] bg-[#2a2536] text-zinc-200"
                : "border-[#3c364a] bg-[#211e29] text-[#b4a7cc] hover:bg-[#2a2536]"
            }`}
          >
            <Captions className="h-3 w-3" />
            <span>
              {isGeneratingSubtitles
                ? `Caption ${subtitleProgress?.pct ?? 0}%`
                : "Auto Caption"}
            </span>
          </button>

          <button
            onClick={() => void runAutoGenerateVisualSfx()}
            disabled={isGeneratingVisualSfx || isGeneratingSubtitles}
            title="Cari gambar referensi dari Wikimedia & Web berdasarkan caption + tambah SFX halus"
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition ${
              isGeneratingVisualSfx
                ? "border-[#5a9ca8] bg-[#1e2d32] text-zinc-200"
                : "border-[#2e444b] bg-[#182226] text-[#95bcc4] hover:bg-[#213036]"
            }`}
          >
            <ImageIcon className="h-3 w-3" />
            <span>
              {isGeneratingVisualSfx
                ? `Gambar ${visualSfxProgress?.pct ?? 0}%`
                : "Auto Gambar & SFX"}
            </span>
          </button>

          {selectedClip && (
            <>
              <button
                onClick={() => duplicateClip(selectedClip.id)}
                title="Duplikat klip video terpilih"
                className="inline-flex items-center gap-1 rounded border border-[#2c2c32] bg-[#1e1e22] px-2 py-0.5 text-[11px] font-medium text-zinc-200 hover:border-[#74a8b3] hover:text-[#74a8b3] transition"
              >
                <Copy className="h-3 w-3" />
                Duplikat
              </button>
              <button
                onClick={() =>
                  updateClipProps(selectedClip.id, {
                    flipH: !(selectedClip.flipH ?? false),
                  })
                }
                title="Flip Horizontal (Mirror)"
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium transition ${
                  selectedClip.flipH
                    ? "border-[#74a8b3]/50 bg-[#5a9ca8]/15 text-[#74a8b3]"
                    : "border-[#2c2c32] bg-[#1e1e22] text-zinc-300 hover:text-white"
                }`}
              >
                <FlipHorizontal2 className="h-3 w-3" />
              </button>
              <button
                onClick={() =>
                  updateClipProps(selectedClip.id, {
                    rotation: (((selectedClip.rotation ?? 0) + 90) % 360) as
                      | 0
                      | 90
                      | 180
                      | 270,
                  })
                }
                title="Putar 90°"
                className="inline-flex items-center gap-1 rounded border border-[#2c2c32] bg-[#1e1e22] px-1.5 py-0.5 text-[11px] text-zinc-300 hover:border-[#74a8b3] hover:text-[#74a8b3] transition"
              >
                <RotateCw className="h-3 w-3" />
              </button>
              <button
                onClick={() =>
                  updateClipProps(selectedClip.id, {
                    muted: !(selectedClip.muted ?? true),
                  })
                }
                title={
                  selectedClip.muted ?? true
                    ? "Nyalakan suara asli klip video"
                    : "Mute suara asli klip video"
                }
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition ${
                  !(selectedClip.muted ?? true)
                    ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                    : "border-[#2c2c32] bg-[#1e1e22] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {selectedClip.muted ?? true ? (
                  <VolumeX className="h-3 w-3" />
                ) : (
                  <Volume2 className="h-3 w-3" />
                )}
              </button>
            </>
          )}

          {hasAnyTimelineContent && (
            <button
              onClick={clearTimeline}
              title="Hapus semua item di timeline kecuali track yang dikunci"
              className="inline-flex items-center gap-1 rounded border border-[#2c2c32] bg-[#1e1e22] px-2 py-0.5 text-[11px] font-medium text-zinc-300 hover:border-amber-500/50 hover:text-amber-300 transition"
            >
              <Eraser className="h-3 w-3" />
              Clear
            </button>
          )}

          <button
            onClick={shuffleBodyClips}
            disabled={timelineClips.length < 3 || lockedTracks.video}
            title={
              lockedTracks.video
                ? "Track Video dikunci"
                : "Acak ulang urutan klip BODY"
            }
            className="inline-flex items-center gap-1 rounded border border-[#2c2c32] bg-[#1e1e22] px-2 py-0.5 text-[11px] font-medium text-zinc-200 hover:border-[#74a8b3] hover:text-[#74a8b3] disabled:opacity-35 transition"
          >
            <Shuffle className="h-3 w-3" />
            Acak
          </button>

          <button
            onClick={() => setBeatSyncEnabled(!beatSyncEnabled)}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border transition ${
              beatSyncEnabled
                ? "border-[#74a8b3]/40 bg-[#5a9ca8]/10 text-[#74a8b3]"
                : "border-[#2c2c32] bg-[#1e1e22] text-zinc-400"
            }`}
          >
            <Activity className="h-3 w-3" />
            Beat-Sync
          </button>

          <button
            onClick={() => setMagneticSnapEnabled(!magneticSnapEnabled)}
            title="Magnetic Snapping: menempel otomatis ke tepi klip & garis beat (tahan Alt untuk abaikan sementara)"
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border transition ${
              magneticSnapEnabled
                ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                : "border-[#2c2c32] bg-[#1e1e22] text-zinc-400"
            }`}
          >
            <Magnet className="h-3 w-3" />
            Snap
          </button>

          {masterAudio && timelineClips.length >= 2 && (
            <button
              onClick={() => void runSnapToBeats()}
              title="Sesuaikan batas klip ke ketukan audio terdekat"
              className="rounded border border-[#2c2c32] bg-[#1e1e22] px-2 py-0.5 text-[11px] text-zinc-300 hover:border-[#74a8b3] hover:text-[#74a8b3] transition"
            >
              Snap Beat
            </button>
          )}

          <button
            onClick={() => setAutoSyncAudioLock(!autoSyncAudioLock)}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border transition ${
              autoSyncAudioLock
                ? "border-[#74a8b3]/40 bg-[#5a9ca8]/10 text-[#74a8b3]"
                : "border-[#2c2c32] bg-[#242429] text-zinc-400"
            }`}
          >
            {autoSyncAudioLock ? (
              <Lock className="h-3 w-3" />
            ) : (
              <Unlock className="h-3 w-3" />
            )}
            Lock {effectiveMasterDur > 0.1 ? `(${effectiveMasterDur.toFixed(2)}s)` : ""}
          </button>

          {selectedClip && (
            <div className="hidden xl:flex items-center gap-1.5 rounded border border-[#2c2c32] bg-[#1b1b1e] px-2 py-0.5 text-[11px]">
              <span className="text-zinc-400 truncate max-w-[90px]">
                {selectedClip.label}:
              </span>
              <select
                value={selectedClip.role}
                onChange={(e) =>
                  updateClipRole(
                    selectedClip.id,
                    e.target.value as "HOOK" | "BODY" | "OUTRO"
                  )
                }
                className="bg-transparent font-semibold text-[#74a8b3] focus:outline-none cursor-pointer"
              >
                <option value="HOOK" className="bg-[#1b1b1e]">
                  HOOK
                </option>
                <option value="BODY" className="bg-[#1b1b1e]">
                  BODY
                </option>
                <option value="OUTRO" className="bg-[#1b1b1e]">
                  OUTRO
                </option>
              </select>
              <button
                onClick={() =>
                  updateClipDuration(selectedClip.id, selectedClip.duration - 0.25)
                }
                className="rounded p-0.5 text-zinc-300 hover:bg-[#2a2a32]"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="font-mono text-zinc-100">
                {selectedClip.duration.toFixed(2)}s
              </span>
              <button
                onClick={() =>
                  updateClipDuration(selectedClip.id, selectedClip.duration + 0.25)
                }
                className="rounded p-0.5 text-zinc-300 hover:bg-[#2a2a32]"
              >
                <Plus className="h-3 w-3" />
              </button>
              <button
                onClick={() => setReplaceTargetClipId(selectedClip.id)}
                className="inline-flex items-center gap-1 rounded bg-[#242429] px-1.5 py-0.5 text-[10px] text-[#74a8b3] hover:bg-[#2e2e36] transition"
              >
                <RefreshCw className="h-2.5 w-2.5" />
                Replace
              </button>
            </div>
          )}

          {selectedAudioClip && (
            <div className="hidden xl:flex items-center gap-2 rounded border border-[#2c2c32] bg-[#1b1b1e] px-2.5 py-0.5 text-[11px]">
              <span className="text-[#74a8b3] font-semibold">
                {selectedAudioClip.track === "master" ? "MASTER" : "BGM"}:
              </span>
              <button
                onClick={() => toggleAudioClipMute(selectedAudioClip.id)}
                className="text-zinc-300 hover:text-white"
              >
                {selectedAudioClip.muted ? (
                  <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-[#74a8b3]" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={selectedAudioClip.muted ? 0 : selectedAudioClip.volume}
                onChange={(e) =>
                  updateAudioClipVolume(selectedAudioClip.id, parseFloat(e.target.value))
                }
                className="w-20 accent-[#5a9ca8] cursor-pointer"
              />
              <EditableNumber
                value={selectedAudioClip.muted ? 0 : selectedAudioClip.volume}
                min={0}
                max={2}
                multiplier={100}
                suffix="%"
                onCommit={(v) => updateAudioClipVolume(selectedAudioClip.id, v)}
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-xs text-zinc-400">
          <ZoomIn className="h-3.5 w-3.5 text-zinc-400" />
          <input
            type="range"
            min={0.5}
            max={4}
            step={0.1}
            value={timelineZoom}
            onChange={(e) => setTimelineZoom(parseFloat(e.target.value))}
            className="w-20 accent-[#5a9ca8] cursor-pointer"
          />
          <EditableNumber
            value={timelineZoom}
            min={0.5}
            max={4}
            multiplier={100}
            suffix="%"
            onCommit={(v) => setTimelineZoom(v)}
          />
        </div>
      </div>

      <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
        <div className="flex h-6 shrink-0 border-b border-[#222228] bg-[#141417]">
          <div className="w-56 shrink-0 border-r border-[#232329] bg-[#121215] px-3 flex items-center justify-between">
            <LiveTimelineTimecode />
            <span className="text-[9px] font-medium uppercase tracking-wider text-zinc-500">
              Timecode
            </span>
          </div>
          <div
            ref={rulerViewportRef}
            className="flex-1 min-w-0 overflow-hidden bg-[#141417]"
          >
            <div
              onMouseDown={(e) => {
                if (e.button === 0) {
                  handlePlayheadScrubStart(e);
                }
              }}
              style={{ width: `${trackWidth}px` }}
              className="relative h-6 cursor-ew-resize"
            >
              {rulerTicks.map((sec) => (
                <React.Fragment key={sec}>
                  <div
                    style={{ transform: `translate3d(${sec * pxPerSecond}px, 0, 0)` }}
                    className="absolute left-0 top-0 bottom-0 border-l border-[#2e2e36] pl-1.5 font-mono text-[10px] text-zinc-500 flex items-center pointer-events-none"
                  >
                    {formatRulerSec(sec)}
                  </div>
                  {[1, 2, 3, 4].map((sub) => {
                    const subSec = sec + (sub / 5) * rulerStep;
                    if (subSec > totalTimelineDuration) return null;
                    return (
                      <div
                        key={`${sec}-${sub}`}
                        style={{ transform: `translate3d(${subSec * pxPerSecond}px, 0, 0)` }}
                        className="absolute left-0 bottom-0 h-1 border-l border-[#23232a] pointer-events-none"
                      />
                    );
                  })}
                </React.Fragment>
              ))}
              <TimelinePlayhead
                pxPerSecond={pxPerSecond}
                onMouseDown={handlePlayheadScrubStart}
                showHead={true}
              />
            </div>
          </div>
        </div>

        <TimelineAutoFollow pxPerSecond={pxPerSecond} scrollRef={scrollWrapperRef} />

        <div
          ref={verticalScrollRef}
          className="flex flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-[#101013]"
        >
          <div className="flex w-56 shrink-0 flex-col border-r border-[#232329] bg-[#151518] min-h-full">
            <div className="h-8 shrink-0 border-b border-[#222228] px-2.5 flex items-center justify-between text-[11px] font-medium text-zinc-300">
              <span className="flex items-center gap-1.5">
                {renderTrackLockButton("subtitle", "Subtitle")}
                <Captions className="h-3.5 w-3.5 text-zinc-400" />
                <span>Subtitle</span>
              </span>
              {subtitleCues.length > 0 ? (
                <span className="rounded bg-[#1f1f25] border border-[#2b2b33] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                  {subtitleCues.length}
                </span>
              ) : (
                <button
                  onClick={() => void runAutoGenerateSubtitles()}
                  disabled={isGeneratingSubtitles}
                  className="rounded border border-[#2b2b33] bg-[#1d1d23] px-1.5 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 disabled:opacity-40 transition-colors"
                >
                  + Auto CC
                </button>
              )}
            </div>

            <div className="h-8 shrink-0 border-b border-[#222228] px-2.5 flex items-center justify-between text-[11px] font-medium text-zinc-300">
              <span className="flex items-center gap-1.5">
                {renderTrackLockButton("text", "Teks")}
                <Type className="h-3.5 w-3.5 text-zinc-400" />
                <span>Teks</span>
              </span>
              <button
                onClick={() => addTextClip("Teks Baru")}
                className="rounded border border-[#2b2b33] bg-[#1d1d23] px-1.5 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 transition-colors"
              >
                + Teks
              </button>
            </div>

            <div className="h-9 shrink-0 border-b border-[#222228] px-2.5 flex items-center justify-between text-[11px] font-medium text-zinc-300">
              <span className="flex items-center gap-1.5">
                {renderTrackLockButton("visual", "Gambar")}
                <ImageIcon className="h-3.5 w-3.5 text-zinc-400" />
                <span>Gambar</span>
              </span>
              <button
                onClick={() => void addVisualCueAtPlayhead(undefined, "Referensi")}
                className="rounded border border-[#2b2b33] bg-[#1d1d23] px-1.5 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 transition-colors"
              >
                + Gambar
              </button>
            </div>

            <div className="h-[60px] shrink-0 border-b border-[#222228] px-2.5 flex items-center justify-between text-xs font-medium text-zinc-300">
              <span className="flex items-center gap-1.5">
                {renderTrackLockButton("video", "Video")}
                <Film className="h-3.5 w-3.5 text-zinc-400" />
                <span>Video</span>
              </span>
              <span className="font-mono text-[10px] text-zinc-500">
                {timelineClips.length}
              </span>
            </div>

            <div className="h-10 shrink-0 border-b border-[#222228] px-2.5 flex items-center justify-between gap-1 text-[11px]">
              <div className="flex items-center gap-1 min-w-0">
                {renderTrackLockButton("master", "Master")}
                <Mic className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                <span className="font-medium text-zinc-300 truncate">Master</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => setMasterTrackMuted(!masterTrackMuted)}
                  title={masterTrackMuted ? "Unmute Master" : "Mute Master"}
                  className="rounded p-0.5 text-zinc-400 hover:text-zinc-100 hover:bg-[#222228]"
                >
                  {masterTrackMuted ? (
                    <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-zinc-300" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={masterTrackMuted ? 0 : masterTrackVolume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (masterTrackMuted && v > 0) setMasterTrackMuted(false);
                    setMasterTrackVolume(v);
                  }}
                  className="w-10 accent-[#5a9ca8] cursor-pointer"
                />
                <EditableNumber
                  value={masterTrackMuted ? 0 : masterTrackVolume}
                  min={0}
                  max={2}
                  multiplier={100}
                  suffix="%"
                  onCommit={(v) => {
                    if (masterTrackMuted && v > 0) setMasterTrackMuted(false);
                    setMasterTrackVolume(v);
                  }}
                />
              </div>
            </div>

            <div className="h-10 shrink-0 border-b border-[#222228] px-2.5 flex items-center justify-between gap-1 text-[11px]">
              <div className="flex items-center gap-1 min-w-0">
                {renderTrackLockButton("bgm", "BGM")}
                <Music className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                <span className="font-medium text-zinc-300 truncate">BGM</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => setBgmTrackMuted(!bgmTrackMuted)}
                  title={bgmTrackMuted ? "Unmute Backsound" : "Mute Backsound"}
                  className="rounded p-0.5 text-zinc-400 hover:text-zinc-100 hover:bg-[#222228]"
                >
                  {bgmTrackMuted ? (
                    <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-zinc-300" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={bgmTrackMuted ? 0 : bgmTrackVolume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (bgmTrackMuted && v > 0) setBgmTrackMuted(false);
                    setBgmTrackVolume(v);
                  }}
                  className="w-10 accent-zinc-400 cursor-pointer"
                />
                <EditableNumber
                  value={bgmTrackMuted ? 0 : bgmTrackVolume}
                  min={0}
                  max={2}
                  multiplier={100}
                  suffix="%"
                  onCommit={(v) => {
                    if (bgmTrackMuted && v > 0) setBgmTrackMuted(false);
                    setBgmTrackVolume(v);
                  }}
                />
              </div>
            </div>

            <div className="h-9 shrink-0 border-b border-[#222228] px-2.5 flex items-center justify-between gap-1 text-[11px]">
              <div className="flex items-center gap-1 min-w-0">
                {renderTrackLockButton("sfx", "SFX")}
                <Sparkles className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                <span className="font-medium text-zinc-300 truncate">SFX</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => setSfxTrackMuted(!sfxTrackMuted)}
                  title={sfxTrackMuted ? "Unmute SFX" : "Mute SFX"}
                  className="rounded p-0.5 text-zinc-400 hover:text-zinc-100 hover:bg-[#222228]"
                >
                  {sfxTrackMuted ? (
                    <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-zinc-300" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={sfxTrackMuted ? 0 : sfxTrackVolume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (sfxTrackMuted && v > 0) setSfxTrackMuted(false);
                    setSfxTrackVolume(v);
                  }}
                  className="w-10 accent-[#b09b6c] cursor-pointer"
                />
                <EditableNumber
                  value={sfxTrackMuted ? 0 : sfxTrackVolume}
                  min={0}
                  max={2}
                  multiplier={100}
                  suffix="%"
                  onCommit={(v) => {
                    if (sfxTrackMuted && v > 0) setSfxTrackMuted(false);
                    setSfxTrackVolume(v);
                  }}
                />
              </div>
            </div>

            {hasHorizontalScroll && <div className="h-2 shrink-0 bg-[#121216]" />}
          </div>

          <div
            ref={scrollWrapperRef}
            onScroll={handleTimelineScroll}
            onWheel={handleTimelineWheel}
            className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden bg-[#101013] min-h-fit"
          >
            <div
              ref={trackContainerRef}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("application/x-aishort-video-ids")) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                }
              }}
              onDrop={(e) => {
                const raw = e.dataTransfer.getData("application/x-aishort-video-ids");
                if (!raw) return;
                e.preventDefault();
                try {
                  const ids = JSON.parse(raw);
                  if (Array.isArray(ids) && ids.length > 0) {
                    addRawVideosToTimeline(ids.filter((x): x is string => typeof x === "string"));
                  }
                } catch {
                }
              }}
              style={{ width: `${trackWidth}px` }}
              className="relative flex flex-col min-h-full"
            >
              {rulerTicks.map((sec) => (
                <div
                  key={`grid-${sec}`}
                  style={{ transform: `translate3d(${sec * pxPerSecond}px, 0, 0)` }}
                  className="pointer-events-none absolute top-0 bottom-0 left-0 w-px bg-white/[0.025]"
                />
              ))}

            <div
              onMouseDown={handleEmptyTrackMouseDown}
              onContextMenu={(e) => openContextMenu(e, { kind: "empty" })}
              className={`relative h-8 border-b border-[#222228] px-0 cursor-ew-resize shrink-0 ${
                lockedTracks.subtitle ? "bg-amber-950/10" : ""
              }`}
            >
              {subtitleCues.map((cue) => {
                const leftPx = cue.timelineStart * pxPerSecond;
                const widthPx = Math.max(
                  4,
                  (cue.timelineEnd - cue.timelineStart) * pxPerSecond
                );
                const isSel =
                  selectedSubtitleId === cue.id || selectedSubtitleIds.includes(cue.id);
                return (
                  <div
                    key={cue.id}
                    onMouseDown={(e) => handleSubtitleMoveStart(e, cue)}
                    onContextMenu={(e) => {
                      if (!selectedSubtitleIds.includes(cue.id)) {
                        selectTimelineItem("subtitle", cue.id);
                      }
                      openContextMenu(e, { kind: "subtitle", subtitleCue: cue });
                    }}
                    style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                    className={`group absolute top-1 bottom-1 rounded-[4px] border border-violet-400/35 bg-[#201b2c] px-1.5 flex items-center justify-between gap-1 cursor-grab active:cursor-grabbing ${
                      isSel ? "ring-1 ring-violet-300/80 z-10" : ""
                    }`}
                  >
                    <span className="truncate text-[10px] font-medium text-violet-200 pointer-events-none">
                      {cue.text}
                    </span>
                    <div
                      onMouseDown={(e) => handleSubtitleTrimStart(e, cue, "left")}
                      className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-violet-300/30 opacity-0 group-hover:opacity-100 hover:bg-violet-300"
                    />
                    <div
                      onMouseDown={(e) => handleSubtitleTrimStart(e, cue, "right")}
                      className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-violet-300/30 opacity-0 group-hover:opacity-100 hover:bg-violet-300"
                    />
                  </div>
                );
              })}
            </div>

            <div
              onMouseDown={handleEmptyTrackMouseDown}
              onContextMenu={(e) => openContextMenu(e, { kind: "empty" })}
              className={`relative h-8 border-b border-[#222228] px-0 cursor-ew-resize shrink-0 ${
                lockedTracks.text ? "bg-amber-950/10" : ""
              }`}
            >
              {textClips.map((tc) => {
                const leftPx = tc.timelineStart * pxPerSecond;
                const widthPx = Math.max(4, (tc.timelineEnd - tc.timelineStart) * pxPerSecond);
                const isSel =
                  selectedTextClipId === tc.id || selectedTextClipIds.includes(tc.id);
                return (
                  <div
                    key={tc.id}
                    onMouseDown={(e) => handleTextMoveStart(e, tc)}
                    onContextMenu={(e) => {
                      if (!selectedTextClipIds.includes(tc.id)) {
                        selectTimelineItem("text", tc.id);
                      }
                      openContextMenu(e, { kind: "text", textClip: tc });
                    }}
                    style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                    className={`group absolute top-1 bottom-1 rounded-[4px] border border-teal-400/35 bg-[#162524] px-2 flex items-center justify-between gap-1 cursor-grab active:cursor-grabbing ${
                      isSel ? "ring-1 ring-teal-300/80 z-10" : ""
                    }`}
                  >
                    <span className="truncate text-[10px] font-medium text-teal-100 pointer-events-none">
                      T: {tc.text}
                    </span>
                    <div
                      onMouseDown={(e) => handleTextTrimStart(e, tc, "left")}
                      className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-teal-300/30 opacity-0 group-hover:opacity-100 hover:bg-teal-300"
                    />
                    <div
                      onMouseDown={(e) => handleTextTrimStart(e, tc, "right")}
                      className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-teal-300/30 opacity-0 group-hover:opacity-100 hover:bg-teal-300"
                    />
                  </div>
                );
              })}
            </div>

            <div
              onMouseDown={handleEmptyTrackMouseDown}
              onContextMenu={(e) => openContextMenu(e, { kind: "empty" })}
              className={`relative h-9 border-b border-[#222228] px-0 cursor-ew-resize shrink-0 ${
                lockedTracks.visual ? "bg-amber-950/10" : ""
              }`}
            >
              {visualCues.map((vc) => {
                const leftPx = vc.timelineStart * pxPerSecond;
                const widthPx = Math.max(4, (vc.timelineEnd - vc.timelineStart) * pxPerSecond);
                const isSel =
                  selectedVisualId === vc.id || selectedVisualIds.includes(vc.id);
                return (
                  <div
                    key={vc.id}
                    onMouseDown={(e) => handleVisualMoveStart(e, vc)}
                    onContextMenu={(e) => {
                      if (!selectedVisualIds.includes(vc.id)) {
                        selectTimelineItem("visual", vc.id);
                      }
                      openContextMenu(e, { kind: "visual", visualCue: vc });
                    }}
                    style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                    className={`group absolute top-1 bottom-1 rounded-[4px] border border-[#3e5363] bg-[#19232b] px-1.5 flex items-center gap-1.5 cursor-grab active:cursor-grabbing overflow-hidden ${
                      isSel ? "ring-1 ring-[#7cb0ba] z-10" : ""
                    }`}
                  >
                    {vc.activePath && (
                      <img
                        src={convertFileSrc(vc.activePath)}
                        alt={vc.keyword}
                        className="h-5 w-5 rounded-[2px] object-cover shrink-0 pointer-events-none"
                      />
                    )}
                    <span className="truncate text-[10px] font-medium text-zinc-200 pointer-events-none">
                      {vc.keyword}
                    </span>
                    <div
                      onMouseDown={(e) => handleVisualTrimStart(e, vc, "left")}
                      className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-[#7cb0ba]/30 opacity-0 group-hover:opacity-100 hover:bg-[#7cb0ba]"
                    />
                    <div
                      onMouseDown={(e) => handleVisualTrimStart(e, vc, "right")}
                      className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-[#7cb0ba]/30 opacity-0 group-hover:opacity-100 hover:bg-[#7cb0ba]"
                    />
                  </div>
                );
              })}
            </div>

            <div
              onMouseDown={handleEmptyTrackMouseDown}
              onContextMenu={(e) => openContextMenu(e, { kind: "empty" })}
              className={`relative h-[60px] shrink-0 border-b border-[#222228] px-0 cursor-ew-resize ${
                lockedTracks.video ? "bg-amber-950/10" : ""
              }`}
            >
              {timelineClips.length > 0 && (
                <div className="relative h-full w-full">
                  {timelineClips.map((clip, idx) => {
                    const leftPx = clip.timelineStart * pxPerSecond;
                    const widthPx = Math.max(4, clip.duration * pxPerSecond - 1);
                    const isSelected =
                      selectedClipId === clip.id || selectedClipIds.includes(clip.id);
                    const isDraggingThis = reorderDrag?.fromIdx === idx;
                    const isDropBefore =
                      reorderDrag &&
                      reorderDrag.targetIdx === idx &&
                      reorderDrag.fromIdx > idx;
                    const isDropAfter =
                      reorderDrag &&
                      reorderDrag.targetIdx === idx &&
                      reorderDrag.fromIdx < idx;
                    const accentBar =
                      clip.role === "HOOK"
                        ? "bg-[#5a9ca8]"
                        : clip.role === "OUTRO"
                        ? "bg-violet-400"
                        : "bg-blue-400/80";
                    const badgeClass =
                      clip.role === "HOOK"
                        ? "bg-[#133339] text-[#5eead4] border border-[#225861]"
                        : clip.role === "OUTRO"
                        ? "bg-[#261d38] text-violet-200 border border-[#3e2f5c]"
                        : "bg-[#1c2638] text-zinc-200 border border-[#2c3b57]";

                    return (
                      <div
                        key={clip.id}
                        onMouseDown={(e) => handleVideoPointerDragStart(e, clip, idx)}
                        onContextMenu={(e) => {
                          if (!selectedClipIds.includes(clip.id)) {
                            selectTimelineItem("video", clip.id);
                          }
                          openContextMenu(e, { kind: "video", clip });
                        }}
                        style={{
                          left: `${leftPx}px`,
                          width: `${widthPx}px`,
                          transform: isDraggingThis
                            ? `translate3d(${reorderDrag.offsetX}px, -2px, 0)`
                            : undefined,
                        }}
                        className={`group absolute top-1 bottom-1 overflow-hidden rounded-[4px] border border-[#2c333d] bg-[#181c22] will-change-transform ${
                          isDraggingThis ? "z-30 opacity-90 shadow-lg ring-2 ring-[#74a8b3]" : ""
                        } ${
                          isDropBefore
                            ? "border-l-2 border-l-amber-400"
                            : isDropAfter
                            ? "border-r-2 border-r-amber-400"
                            : ""
                        } ${
                          timelineTool === "blade"
                            ? "cursor-crosshair"
                            : timelineTool === "slip"
                            ? "cursor-ew-resize"
                            : "cursor-grab active:cursor-grabbing"
                        } ${
                          isSelected && !isDraggingThis ? "ring-1 ring-[#74a8b3]/80 border-[#74a8b3]/60" : ""
                        }`}
                      >
                        <div className={`absolute top-0 left-0 right-0 h-[2px] z-20 ${accentBar}`} />
                        {clip.thumbnailPath && (
                          <img
                            src={convertFileSrc(clip.thumbnailPath)}
                            alt={clip.label}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                            className="absolute inset-0 h-full w-full object-cover opacity-30 pointer-events-none"
                          />
                        )}

                        <div className="relative z-10 flex h-full flex-col justify-between">
                          <div className="flex items-center justify-between gap-1 bg-black/55 px-1.5 py-0.5 backdrop-blur-[1px]">
                            <div className="flex items-center gap-1 min-w-0">
                              <GripVertical className="h-2.5 w-2.5 shrink-0 text-zinc-400" />
                              <span
                                className={`rounded px-1 text-[8px] font-bold leading-tight shrink-0 ${badgeClass}`}
                              >
                                {clip.role}
                              </span>
                              <span
                                title={clip.label}
                                className="truncate text-[9px] font-medium text-zinc-100 leading-tight"
                              >
                                {slipActiveId === clip.id
                                  ? `Slip: ${clip.sourceStart.toFixed(2)}s`
                                  : clip.label}
                              </span>
                            </div>

                            <div className="flex items-center gap-0.5 shrink-0">
                              <span className="font-mono text-[8px] text-zinc-300 mr-0.5">
                                {clip.duration.toFixed(1)}s
                              </span>
                              {!lockedTracks.video && (
                                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition">
                                  <button
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setReplaceTargetClipId(clip.id);
                                    }}
                                    title="Ganti klip dengan adegan lain"
                                    className="rounded bg-black/70 p-0.5 text-zinc-200 hover:text-[#74a8b3] transition"
                                  >
                                    <RefreshCw className="h-2.5 w-2.5" />
                                  </button>
                                  <button
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      deleteClip(clip.id);
                                    }}
                                    title="Hapus klip"
                                    className="rounded bg-black/70 p-0.5 text-zinc-300 hover:text-rose-400 transition"
                                  >
                                    <Trash2 className="h-2.5 w-2.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {(clip.speed ?? 1) !== 1 && (
                            <div className="px-1.5 pb-1">
                              <span className="rounded bg-black/60 px-1 text-[8px] font-mono text-[#8dbec7]">
                                {clip.speed}x
                              </span>
                            </div>
                          )}
                        </div>

                        <div
                          onMouseDown={(e) => handleVideoLeftTrimStart(e, clip)}
                          title="Seret untuk trim awal klip"
                          className={`absolute left-0 top-0 bottom-0 z-20 w-2 cursor-ew-resize transition ${
                            isSelected
                              ? "bg-[#5a9ca8]/70 opacity-90"
                              : "bg-white/20 opacity-0 group-hover:opacity-100 hover:bg-[#5a9ca8]"
                          }`}
                        />
                        <div
                          onMouseDown={(e) =>
                            handleTrimEdgeStart(e, clip.id, clip.duration)
                          }
                          title="Seret untuk trim akhir klip"
                          className={`absolute right-0 top-0 bottom-0 z-20 w-2 cursor-ew-resize transition ${
                            isSelected
                              ? "bg-[#5a9ca8]/70 opacity-90"
                              : "bg-white/20 opacity-0 group-hover:opacity-100 hover:bg-[#5a9ca8]"
                          }`}
                        />
                      </div>
                    );
                  })}
                  {timelineClips.slice(1).map((clip) => {
                    const seamPx = clip.timelineStart * pxPerSecond;
                    const effTrans = getTransitionSpec(clip.transitionIn ?? transitionMode);
                    const hasTrans = effTrans.id !== "cut";
                    const isTransSelected = selectedTransitionClipId === clip.id;
                    const isDropHot = dropTransitionBoundaryId === clip.id;
                    const showDropTarget = Boolean(draggedTransitionId);
                    return (
                      <button
                        key={`tr-${clip.id}`}
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectTransitionBoundary(clip.id);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = "copy";
                          if (dropTransitionBoundaryId !== clip.id) {
                            setDropTransitionBoundaryId(clip.id);
                          }
                        }}
                        onDragLeave={() => {
                          setDropTransitionBoundaryId((cur) => (cur === clip.id ? null : cur));
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          const droppedId =
                            e.dataTransfer.getData("application/x-transition") || draggedTransitionId;
                          setDropTransitionBoundaryId(null);
                          setDraggedTransitionId(null);
                          if (droppedId) {
                            const spec = getTransitionSpec(droppedId);
                            setClipTransition(clip.id, spec.id, spec.id === "cut" ? 0 : (spec.defaultDuration || 0.35));
                            selectTransitionBoundary(clip.id);
                          }
                        }}
                        style={{ left: `${seamPx}px` }}
                        title={
                          hasTrans
                            ? `Transisi: ${effTrans.name} (${(clip.transitionDuration ?? 0.35).toFixed(2)}s) • Klik untuk atur atau seret transisi baru`
                            : "Klik atau seret transisi dari panel kiri ke celah ini"
                        }
                        className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-30 flex items-center justify-center rounded border transition ${
                          isDropHot
                            ? "h-8 w-8 border-2 border-[#74a8b3] bg-[#163138] text-white scale-110 shadow-lg"
                            : showDropTarget
                              ? "h-7 w-7 border-dashed border-[#74a8b3] bg-[#17262b]/95 text-[#8dbec7] animate-pulse"
                              : isTransSelected
                                ? "h-5 px-1.5 border-[#74a8b3] bg-[#1c353d] text-[#a7e0eb] ring-1 ring-[#74a8b3]"
                                : hasTrans
                                  ? "h-5 px-1 border-[#467782] bg-[#18292e]/95 text-[#8dbec7] hover:border-[#74a8b3]"
                                  : "h-4 w-4 border-[#3a3a45] bg-[#18181d]/90 text-zinc-400 hover:border-[#74a8b3] hover:text-white"
                        }`}
                      >
                        {hasTrans ? (
                          <span className="flex items-center gap-0.5 text-[8px] font-bold leading-none whitespace-nowrap">
                            <ArrowLeftRight className="h-2.5 w-2.5 shrink-0" />
                            {effTrans.name.split(" ")[0]}
                          </span>
                        ) : (
                          <Plus className="h-2.5 w-2.5" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {renderAudioLane(masterClips, "master")}
            {renderAudioLane(bgmClips, "bgm")}
            {renderAudioLane(sfxClips, "sfx")}

            {marqueeBox && (
              <div
                style={{
                  left: `${marqueeBox.left}px`,
                  top: `${marqueeBox.top}px`,
                  width: `${marqueeBox.width}px`,
                  height: `${marqueeBox.height}px`,
                }}
                className="pointer-events-none absolute z-30 rounded-[2px] border border-[#74a8b3] bg-[#5a9ca8]/15"
              />
            )}

            {snapGuideSec !== null && (
              <div
                style={{ transform: `translate3d(${snapGuideSec * pxPerSecond}px, 0, 0)` }}
                className="pointer-events-none absolute left-0 top-0 bottom-0 z-25 w-[1.5px] bg-amber-400"
              />
            )}

            <TimelinePlayhead
              pxPerSecond={pxPerSecond}
              onMouseDown={handlePlayheadScrubStart}
              showHead={false}
            />
          </div>
        </div>
        </div>
      </div>

      {contextMenu && (
        <div
          ref={contextMenuRef}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-56 rounded-lg border border-[#32323a] bg-[#1b1b1f] p-1 shadow-2xl text-xs"
        >
          {contextMenu.kind === "video" && contextMenu.clip && (
            <>
              <button
                disabled={lockedTracks.video}
                onClick={() => {
                  splitSpecificClipAt("video", contextMenu.clip!.id, contextMenu.timeAtCursor);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Split di Sini</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  B
                </kbd>
              </button>
              <button
                disabled={lockedTracks.video}
                onClick={() => {
                  setCurrentTime(contextMenu.timeAtCursor);
                  trimClipSideToPlayhead("left");
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Potong Kiri (Trim Start)</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Q
                </kbd>
              </button>
              <button
                disabled={lockedTracks.video}
                onClick={() => {
                  setCurrentTime(contextMenu.timeAtCursor);
                  trimClipSideToPlayhead("right");
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Potong Kanan (Trim End)</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  W
                </kbd>
              </button>
              <button
                disabled={lockedTracks.video}
                onClick={() => {
                  setReplaceTargetClipId(contextMenu.clip!.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-[#74a8b3] hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Ganti Adegan (Replace)</span>
              </button>
              <button
                disabled={lockedTracks.video}
                onClick={() => {
                  duplicateClip(contextMenu.clip!.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Duplikat Klip</span>
              </button>
              <button
                disabled={lockedTracks.video}
                onClick={() => {
                  updateClipProps(contextMenu.clip!.id, {
                    flipH: !(contextMenu.clip!.flipH ?? false),
                  });
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Flip Horizontal</span>
              </button>
              <button
                disabled={lockedTracks.video}
                onClick={() => {
                  updateClipProps(contextMenu.clip!.id, {
                    muted: !(contextMenu.clip!.muted ?? true),
                  });
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>
                  {contextMenu.clip.muted ?? true
                    ? "Nyalakan Suara Asli Klip"
                    : "Mute Suara Asli Klip"}
                </span>
              </button>
              <div className="my-1 h-px bg-[#2c2c34]" />
              <div className="flex items-center gap-1 px-2 py-1">
                {(["HOOK", "BODY", "OUTRO"] as const).map((r) => (
                  <button
                    key={r}
                    disabled={lockedTracks.video}
                    onClick={() => {
                      updateClipRole(contextMenu.clip!.id, r);
                      setContextMenu(null);
                    }}
                    className={`flex-1 rounded px-1.5 py-1 text-[10px] font-semibold transition disabled:opacity-40 ${
                      contextMenu.clip!.role === r
                        ? "bg-[#5a9ca8] text-[#0b0c0e]"
                        : "bg-[#26262d] text-zinc-300 hover:bg-[#32323c]"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <div className="my-1 h-px bg-[#2c2c34]" />
              <button
                disabled={lockedTracks.video && totalSelectedCount <= 1}
                onClick={() => {
                  if (totalSelectedCount > 1) {
                    deleteSelectedClip();
                  } else {
                    deleteClip(contextMenu.clip!.id);
                  }
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-rose-300 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>
                  {totalSelectedCount > 1
                    ? `Hapus ${totalSelectedCount} Item Terpilih`
                    : "Hapus Klip Ini"}
                </span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Del
                </kbd>
              </button>
              <button
                onClick={() => {
                  clearTimeline();
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-amber-300 hover:bg-[#27272e] transition"
              >
                <span>Bersihkan Semua Klip</span>
              </button>
            </>
          )}

          {contextMenu.kind === "audio" && contextMenu.audioClip && (
            <>
              <button
                disabled={lockedTracks[contextMenu.audioClip.track]}
                onClick={() => {
                  splitSpecificClipAt("audio", contextMenu.audioClip!.id, contextMenu.timeAtCursor);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Split Audio di Sini</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  B
                </kbd>
              </button>
              <button
                disabled={lockedTracks[contextMenu.audioClip.track]}
                onClick={() => {
                  setCurrentTime(contextMenu.timeAtCursor);
                  trimClipSideToPlayhead("left");
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Potong Kiri Audio</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Q
                </kbd>
              </button>
              <button
                disabled={lockedTracks[contextMenu.audioClip.track]}
                onClick={() => {
                  setCurrentTime(contextMenu.timeAtCursor);
                  trimClipSideToPlayhead("right");
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Potong Kanan Audio</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  W
                </kbd>
              </button>
              <button
                disabled={lockedTracks[contextMenu.audioClip.track]}
                onClick={() => {
                  toggleAudioClipMute(contextMenu.audioClip!.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>{contextMenu.audioClip.muted ? "Unmute Klip Audio" : "Mute Klip Audio"}</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  M
                </kbd>
              </button>
              <button
                disabled={lockedTracks[contextMenu.audioClip.track]}
                onClick={() => {
                  updateAudioClipVolume(contextMenu.audioClip!.id, 1.0);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Reset Volume 100%</span>
              </button>
              <div className="my-1 h-px bg-[#2c2c34]" />
              <button
                disabled={lockedTracks[contextMenu.audioClip.track] && totalSelectedCount <= 1}
                onClick={() => {
                  if (totalSelectedCount > 1) {
                    deleteSelectedClip();
                  } else {
                    deleteAudioClip(contextMenu.audioClip!.id);
                  }
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-rose-300 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>
                  {totalSelectedCount > 1
                    ? `Hapus ${totalSelectedCount} Item Terpilih`
                    : "Hapus Klip Audio"}
                </span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Del
                </kbd>
              </button>
            </>
          )}

          {contextMenu.kind === "text" && contextMenu.textClip && (
            <>
              <button
                onClick={() => {
                  setSelectedTextClipId(contextMenu.textClip!.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-emerald-300 hover:bg-[#27272e] transition"
              >
                <span>Edit Teks di Panel Details</span>
              </button>
              <button
                disabled={lockedTracks.text && totalSelectedCount <= 1}
                onClick={() => {
                  if (totalSelectedCount > 1) {
                    deleteSelectedClip();
                  } else {
                    deleteTextClip(contextMenu.textClip!.id);
                  }
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-rose-300 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>
                  {totalSelectedCount > 1
                    ? `Hapus ${totalSelectedCount} Item Terpilih`
                    : "Hapus Teks"}
                </span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Del
                </kbd>
              </button>
            </>
          )}

          {contextMenu.kind === "subtitle" && contextMenu.subtitleCue && (
            <>
              <button
                onClick={() => {
                  setSelectedSubtitleId(contextMenu.subtitleCue!.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-violet-300 hover:bg-[#27272e] transition"
              >
                <span>Edit Subtitle di Panel Details</span>
              </button>
              <button
                onClick={() => {
                  setCurrentTime(contextMenu.subtitleCue!.timelineStart);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] transition"
              >
                <span>Loncat ke Waktu Subtitle</span>
              </button>
              <div className="my-1 h-px bg-[#2c2c34]" />
              <button
                disabled={lockedTracks.subtitle && totalSelectedCount <= 1}
                onClick={() => {
                  if (totalSelectedCount > 1) {
                    deleteSelectedClip();
                  } else {
                    deleteSubtitleCue(contextMenu.subtitleCue!.id);
                  }
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-rose-300 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>
                  {totalSelectedCount > 1
                    ? `Hapus ${totalSelectedCount} Item Terpilih`
                    : "Hapus Cue Subtitle"}
                </span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Del
                </kbd>
              </button>
            </>
          )}

          {contextMenu.kind === "visual" && contextMenu.visualCue && (
            <>
              <button
                onClick={() => {
                  setSelectedVisualId(contextMenu.visualCue!.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] transition"
              >
                <span>Ganti / Atur Gambar</span>
              </button>
              <button
                disabled={lockedTracks.visual && totalSelectedCount <= 1}
                onClick={() => {
                  if (totalSelectedCount > 1) {
                    deleteSelectedClip();
                  } else {
                    deleteVisualCue(contextMenu.visualCue!.id);
                  }
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-rose-300 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>
                  {totalSelectedCount > 1
                    ? `Hapus ${totalSelectedCount} Item Terpilih`
                    : "Hapus Gambar Ini"}
                </span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Del
                </kbd>
              </button>
            </>
          )}

          {contextMenu.kind === "empty" && (
            <>
              <button
                onClick={() => {
                  setTimelineTool("select");
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] transition"
              >
                <span>Mode Arrow / Select</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  A
                </kbd>
              </button>
              <button
                onClick={() => {
                  setTimelineTool("blade");
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] transition"
              >
                <span>Mode Blade / Split</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  B
                </kbd>
              </button>
              <button
                onClick={() => {
                  setTimelineTool("slip");
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] transition"
              >
                <span>Mode Slip Edit (Source)</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Y
                </kbd>
              </button>
              <button
                onClick={() => {
                  setCurrentTime(contextMenu.timeAtCursor);
                  splitClipAtPlayhead();
                  setContextMenu(null);
                }}
                disabled={timelineClips.length === 0 && audioClips.length === 0}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Split di Playhead</span>
                <kbd className="rounded bg-[#26262d] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  S
                </kbd>
              </button>
              <button
                onClick={() => {
                  shuffleBodyClips();
                  setContextMenu(null);
                }}
                disabled={timelineClips.length < 3}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-zinc-200 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Acak Urutan BODY</span>
              </button>
              <div className="my-1 h-px bg-[#2c2c34]" />
              <button
                onClick={() => {
                  clearTimeline();
                  setContextMenu(null);
                }}
                disabled={timelineClips.length === 0}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-amber-300 hover:bg-[#27272e] disabled:opacity-40 transition"
              >
                <span>Bersihkan Timeline</span>
              </button>
              <button
                onClick={() => {
                  clearProject();
                  setContextMenu(null);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-rose-300 hover:bg-[#27272e] transition"
              >
                <span>Clear Project (Baru)</span>
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
};
