import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  Crop,
  Maximize,
  Maximize2,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Smartphone,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { getTimelineTotalDuration, useEditorStore, type SafeZoneMode, type TransitionMode } from "../store/useEditorStore";
import { formatTimecode } from "../lib/formatters";
import {
  decodePreviewFrame,
  ensureVideoProxy,
  stopPreviewDecoders,
} from "../lib/tauriApi";
import {
  parsePreviewFramePacket,
  WebglPreviewRenderer,
  type LayerShaderParams,
} from "../lib/webglPreviewRenderer";
import {
  computeTransitionPreviewFrame,
  getTransitionSpec,
  TRANSITION_CATALOG,
} from "../lib/transitions";

const SAFE_ZONE_CONFIG: Record<
  Exclude<SafeZoneMode, "none">,
  { label: string; topPct: number; bottomPct: number; rightPct: number }
> = {
  tiktok: { label: "TikTok Safe Zone", topPct: 11, bottomPct: 25, rightPct: 16 },
  reels: { label: "IG Reels Safe Zone", topPct: 10, bottomPct: 24, rightPct: 15 },
  shorts: { label: "YT Shorts Safe Zone", topPct: 9, bottomPct: 22, rightPct: 15 },
};

import type {
  AspectRatioMode,
  ColorPreset,
  RawVideoAsset,
  TextOverlayClip,
  TimelineClip,
  VisualOverlayCue,
} from "../types/editor";

function resolvePreviewMediaPath(
  videoId: string,
  fallbackPath: string,
  rawVideos: RawVideoAsset[]
): string {
  const found = rawVideos.find(
    (v) => v.id === videoId || v.path === fallbackPath
  );
  return found?.proxyPath || fallbackPath;
}

function getClipCssStyle(
  clip: TimelineClip | null,
  opacity: number
): React.CSSProperties {
  if (!clip) return { opacity };
  const zoom = clip.zoom ?? 1;
  const panX = clip.panX ?? 0;
  const panY = clip.panY ?? 0;
  const flipX = clip.flipH ? -1 : 1;
  const rot = clip.rotation ?? 0;
  const preset = (clip.colorPreset ?? "none") as ColorPreset;

  const filterMap: Record<ColorPreset, string | undefined> = {
    none: undefined,
    vibrant: "saturate(1.28) contrast(1.06) brightness(1.02)",
    warm: "saturate(1.18) contrast(1.05) sepia(0.14)",
    crisp: "contrast(1.15) brightness(1.01) saturate(1.1)",
    cool: "saturate(0.95) contrast(1.06) hue-rotate(8deg)",
  };

  const hasCustomTransform =
    Math.abs(zoom - 1) > 0.005 ||
    Math.abs(panX) > 0.005 ||
    Math.abs(panY) > 0.005 ||
    flipX !== 1 ||
    rot !== 0;

  return {
    opacity,
    transform: hasCustomTransform
      ? `translate(${(-panX * 18).toFixed(2)}%, ${(-panY * 18).toFixed(
          2
        )}%) scale(${zoom.toFixed(2)}) scaleX(${flipX}) rotate(${rot}deg)`
      : undefined,
    filter: filterMap[preset],
  };
}

function mergeTransitionStyle(
  clip: TimelineClip | null,
  layerStyle: React.CSSProperties,
  fallbackOpacity: number,
  zIndex: number
): React.CSSProperties {
  const base = getClipCssStyle(clip, layerStyle.opacity !== undefined ? Number(layerStyle.opacity) : fallbackOpacity);
  const combinedTransform = [layerStyle.transform, base.transform]
    .filter(Boolean)
    .join(" ");
  const combinedFilter = [layerStyle.filter, base.filter]
    .filter(Boolean)
    .join(" ");
  return {
    ...base,
    ...layerStyle,
    transform: combinedTransform || undefined,
    filter: combinedFilter || undefined,
    zIndex,
  };
}

interface AudioElementHandle {
  el: HTMLAudioElement;
  path: string;
  gainNode?: GainNode;
}

function resolveActiveKaraokeWordIndex(
  words: { word: string; start: number; end: number }[],
  t: number
): number {
  if (words.length === 0) return -1;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const next = words[i + 1];
    const effectiveEnd =
      next && next.start > w.end && next.start - w.end <= 0.14
        ? next.start
        : w.end;
    const isLast = i === words.length - 1;
    if (t >= w.start && (t < effectiveEnd || (isLast && t <= effectiveEnd + 0.04))) {
      return i;
    }
  }
  return -1;
}

export const CenterPreviewPlayer: React.FC = () => {
  const {
    rawVideos,
    masterAudio,
    timelineClips,
    audioClips,
    visualCues,
    textClips,
    subtitleCues,
    selectedVisualId,
    setSelectedVisualId,
    selectedTextClipId,
    setSelectedTextClipId,
    selectedSubtitleId,
    setSelectedSubtitleId,
    clearTimelineSelection,
    subtitleStyle,
    updateVisualCue,
    updateTextClip,
    updateSubtitleStyle,
    pushUndoSnapshot,
    masterTrackVolume,
    masterTrackMuted,
    bgmTrackVolume,
    bgmTrackMuted,
    sfxTrackVolume,
    sfxTrackMuted,
    previewMode,
    activeRawPreviewId,
    setPreviewTimeline,
    scaleMode,
    setScaleMode,
    aspectRatio,
    setAspectRatio,
    exportFps,
    setExportFps,
    transitionMode,
    setTransitionMode,
    safeZoneMode,
    setSafeZoneMode,
    isPlaying,
    setIsPlaying,
    togglePlayback,
    currentTime,
    setCurrentTime,
    lockedTracks,
  } = useEditorStore(
    useShallow((s) => ({
      rawVideos: s.rawVideos,
      masterAudio: s.masterAudio,
      timelineClips: s.timelineClips,
      audioClips: s.audioClips,
      visualCues: s.visualCues,
      textClips: s.textClips,
      subtitleCues: s.subtitleCues,
      selectedVisualId: s.selectedVisualId,
      setSelectedVisualId: s.setSelectedVisualId,
      selectedTextClipId: s.selectedTextClipId,
      setSelectedTextClipId: s.setSelectedTextClipId,
      selectedSubtitleId: s.selectedSubtitleId,
      setSelectedSubtitleId: s.setSelectedSubtitleId,
      clearTimelineSelection: s.clearTimelineSelection,
      subtitleStyle: s.subtitleStyle,
      updateVisualCue: s.updateVisualCue,
      updateTextClip: s.updateTextClip,
      updateSubtitleStyle: s.updateSubtitleStyle,
      pushUndoSnapshot: s.pushUndoSnapshot,
      masterTrackVolume: s.masterTrackVolume,
      masterTrackMuted: s.masterTrackMuted,
      bgmTrackVolume: s.bgmTrackVolume,
      bgmTrackMuted: s.bgmTrackMuted,
      sfxTrackVolume: s.sfxTrackVolume,
      sfxTrackMuted: s.sfxTrackMuted,
      previewMode: s.previewMode,
      activeRawPreviewId: s.activeRawPreviewId,
      setPreviewTimeline: s.setPreviewTimeline,
      scaleMode: s.scaleMode,
      setScaleMode: s.setScaleMode,
      aspectRatio: s.aspectRatio,
      setAspectRatio: s.setAspectRatio,
      exportFps: s.exportFps,
      setExportFps: s.setExportFps,
      transitionMode: s.transitionMode,
      setTransitionMode: s.setTransitionMode,
      safeZoneMode: s.safeZoneMode,
      setSafeZoneMode: s.setSafeZoneMode,
      isPlaying: s.isPlaying,
      setIsPlaying: s.setIsPlaying,
      togglePlayback: s.togglePlayback,
      currentTime: s.currentTime,
      setCurrentTime: s.setCurrentTime,
      lockedTracks: s.lockedTracks,
    }))
  );

  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);
  const nativeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglRendererRef = useRef<WebglPreviewRenderer | null>(null);
  const slotAReqRef = useRef<{
    inFlight: boolean;
    pending: { path: string; timeSec: number; maxDim: number; playing: boolean } | null;
    lastKey: string;
  }>({ inFlight: false, pending: null, lastKey: "" });
  const slotBReqRef = useRef<{
    inFlight: boolean;
    pending: { path: string; timeSec: number; maxDim: number; playing: boolean } | null;
    lastKey: string;
  }>({ inFlight: false, pending: null, lastKey: "" });
  const previewRootRef = useRef<HTMLElement | null>(null);
  const canvasFrameRef = useRef<HTMLDivElement | null>(null);
  const audioPoolRef = useRef<Map<string, AudioElementHandle>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastFrameRef = useRef<number>(0);
  const proxyRequestingRef = useRef<Set<string>>(new Set());
  const blackProbeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const blackProbedSrcRef = useRef<Set<string>>(new Set());
  const [convertingPreviewLabel, setConvertingPreviewLabel] = useState<string | null>(null);
  const [previewEngine, setPreviewEngine] = useState<"native" | "html5">("native");
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);
  const [canvasHeight, setCanvasHeight] = useState<number>(430);

  const togglePreviewFullscreen = () => {
    const rootEl = previewRootRef.current;
    if (!isPreviewFullscreen) {
      setIsPreviewFullscreen(true);
      if (rootEl && document.fullscreenElement !== rootEl) {
        void rootEl.requestFullscreen?.().catch(() => {});
      }
    } else {
      setIsPreviewFullscreen(false);
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    }
  };

  useEffect(() => {
    const handleFsChange = () => {
      const active = document.fullscreenElement === previewRootRef.current;
      setIsPreviewFullscreen(active);
    };
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if (e.key === "Escape" && isPreviewFullscreen && !document.fullscreenElement) {
        setIsPreviewFullscreen(false);
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "f") {
        const st = useEditorStore.getState();
        if (
          st.setupWizardOpen ||
          st.modelManagerOpen ||
          st.updateModalOpen ||
          st.replaceTargetClipId !== null
        ) {
          return;
        }
        e.preventDefault();
        togglePreviewFullscreen();
      }
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("fullscreenchange", handleFsChange);
      window.removeEventListener("keydown", handleKey);
    };
  }, [isPreviewFullscreen]);

  useEffect(() => {
    const el = canvasFrameRef.current;
    if (!el) return;
    const syncSize = () => {
      if (el.clientHeight > 0) setCanvasHeight(el.clientHeight);
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const exportHeightPx =
    aspectRatio === "16:9"
      ? 1080
      : aspectRatio === "1:1"
        ? 1080
        : aspectRatio === "4:5"
          ? 1350
          : 1920;
  const previewScale = canvasHeight / exportHeightPx;

  const [activeSlot, setActiveSlot] = useState<"A" | "B">("A");
  const slotClipIdRef = useRef<{ A: string | null; B: string | null }>({
    A: null,
    B: null,
  });
  const standbyPreparedKeyRef = useRef<string>("");

  const activeRawVideo = useMemo(
    () => rawVideos.find((v) => v.id === activeRawPreviewId) ?? null,
    [rawVideos, activeRawPreviewId]
  );

  const totalDuration = useMemo(() => {
    if (previewMode === "raw" && activeRawVideo) {
      return activeRawVideo.duration;
    }
    return getTimelineTotalDuration(masterAudio, audioClips, timelineClips);
  }, [previewMode, activeRawVideo, masterAudio, timelineClips, audioClips]);

  const activeClipIndex = useMemo(() => {
    if (previewMode !== "timeline" || timelineClips.length === 0) return -1;
    const idx = timelineClips.findIndex(
      (c) => currentTime >= c.timelineStart && currentTime < c.timelineEnd
    );
    return idx !== -1 ? idx : timelineClips.length - 1;
  }, [previewMode, timelineClips, currentTime]);

  const activeClip = activeClipIndex >= 0 ? timelineClips[activeClipIndex] : null;
  const nextClip =
    activeClipIndex >= 0 && activeClipIndex + 1 < timelineClips.length
      ? timelineClips[activeClipIndex + 1]
      : null;

  const rawTargetPath = useMemo(() => {
    if (previewMode === "raw" && activeRawVideo) {
      return activeRawVideo.proxyPath || activeRawVideo.path;
    }
    return "";
  }, [previewMode, activeRawVideo]);

  const rawVideoSrc = useMemo(() => {
    return rawTargetPath ? convertFileSrc(rawTargetPath) : "";
  }, [rawTargetPath]);

  const nextBoundaryMeta = useMemo(() => {
    if (previewMode !== "timeline" || !activeClip || !nextClip) {
      return { transId: "cut", dur: 0, preRollTimeline: 0 };
    }
    const nextSpeed = nextClip.speed ?? 1;
    const spec = getTransitionSpec(nextClip.transitionIn ?? transitionMode);
    if (spec.id === "cut") {
      const cutPreRoll = nextClip.sourceStart >= 0.06 * nextSpeed ? 0.06 : 0;
      return { transId: "cut", dur: 0, preRollTimeline: cutPreRoll };
    }
    const maxSafe = Math.min(activeClip.duration, nextClip.duration) * 0.45;
    if (maxSafe < 0.12) {
      const cutPreRoll = nextClip.sourceStart >= 0.06 * nextSpeed ? 0.06 : 0;
      return { transId: "cut", dur: 0, preRollTimeline: cutPreRoll };
    }
    const dur = Math.max(0.12, Math.min(maxSafe, nextClip.transitionDuration ?? 0.35));
    const maxSourcePreRoll = Math.max(0, nextClip.sourceStart / nextSpeed);
    const preRollTimeline = maxSourcePreRoll >= dur ? dur : 0;
    return { transId: spec.id, dur, preRollTimeline };
  }, [previewMode, transitionMode, activeClip, nextClip]);

  const boundaryTransition = useMemo(() => {
    if (
      previewMode !== "timeline" ||
      !activeClip ||
      !nextClip ||
      nextBoundaryMeta.transId === "cut" ||
      nextBoundaryMeta.dur <= 0
    ) {
      return { id: "cut", progress: 0 };
    }
    const remaining = activeClip.timelineEnd - currentTime;
    if (remaining >= 0 && remaining < nextBoundaryMeta.dur) {
      return {
        id: nextBoundaryMeta.transId,
        progress: Math.min(1, Math.max(0, (nextBoundaryMeta.dur - remaining) / nextBoundaryMeta.dur)),
      };
    }
    return { id: nextBoundaryMeta.transId, progress: 0 };
  }, [previewMode, activeClip, nextClip, nextBoundaryMeta, currentTime]);

  const transFrame = useMemo(
    () => computeTransitionPreviewFrame(boundaryTransition.id, boundaryTransition.progress),
    [boundaryTransition]
  );

  useEffect(() => {
    const pool = audioPoolRef.current;
    const validIds = new Set(audioClips.map((c) => c.id));
    for (const [id, handle] of pool.entries()) {
      if (!validIds.has(id)) {
        handle.el.pause();
        handle.el.src = "";
        pool.delete(id);
      }
    }

    for (const clip of audioClips) {
      const existing = pool.get(clip.id);
      if (!existing || existing.path !== clip.path) {
        if (existing) {
          existing.el.pause();
        }
        const el = new Audio(convertFileSrc(clip.path));
        el.preload = "auto";
        el.crossOrigin = "anonymous";
        let gainNode: GainNode | undefined;
        try {
          if (!audioCtxRef.current) {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext })
                .webkitAudioContext;
            if (AudioCtx) {
              audioCtxRef.current = new AudioCtx();
            }
          }
          if (audioCtxRef.current) {
            const srcNode = audioCtxRef.current.createMediaElementSource(el);
            gainNode = audioCtxRef.current.createGain();
            srcNode.connect(gainNode);
            gainNode.connect(audioCtxRef.current.destination);
          }
        } catch {
        }
        pool.set(clip.id, { el, path: clip.path, gainNode });
      }
    }
  }, [audioClips]);

  useEffect(() => {
    return () => {
      for (const handle of audioPoolRef.current.values()) {
        handle.el.pause();
        handle.el.src = "";
      }
      audioPoolRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (previewMode !== "timeline") {
      for (const handle of audioPoolRef.current.values()) {
        handle.el.pause();
      }
      return;
    }

    if (isPlaying && audioCtxRef.current?.state === "suspended") {
      void audioCtxRef.current.resume().catch(() => {});
    }

    const activeMaster = audioClips.find(
      (m) =>
        m.track === "master" &&
        !m.muted &&
        !masterTrackMuted &&
        m.volume * masterTrackVolume > 0.05 &&
        currentTime >= m.timelineStart &&
        currentTime < m.timelineEnd
    );
    let bgmDuckFactor = 1;
    if (activeMaster) {
      const peaks = activeMaster.waveformPeaks;
      if (peaks && peaks.length > 0 && activeMaster.maxDuration > 0) {
        const relSec = Math.max(
          0,
          activeMaster.sourceStart + (currentTime - activeMaster.timelineStart)
        );
        const idx = Math.min(
          peaks.length - 1,
          Math.floor((relSec / activeMaster.maxDuration) * peaks.length)
        );
        const localMax = Math.max(
          peaks[Math.max(0, idx - 1)] ?? 0,
          peaks[idx] ?? 0,
          peaks[Math.min(peaks.length - 1, idx + 1)] ?? 0
        );
        if (localMax > 0.07) {
          bgmDuckFactor = 0.36;
        }
      } else {
        bgmDuckFactor = 0.36;
      }
    }

    const pool = audioPoolRef.current;
    for (const clip of audioClips) {
      const handle = pool.get(clip.id);
      if (!handle) continue;

      const trackVol =
        clip.track === "bgm"
          ? bgmTrackVolume
          : clip.track === "sfx"
            ? sfxTrackVolume
            : masterTrackVolume;
      const trackMuted =
        clip.track === "bgm"
          ? bgmTrackMuted
          : clip.track === "sfx"
            ? sfxTrackMuted
            : masterTrackMuted;

      const relPos = Math.max(0, currentTime - clip.timelineStart);
      const remPos = Math.max(0, clip.timelineEnd - currentTime);
      let fadeMult = 1;
      const fi = clip.fadeIn ?? 0;
      const fo = clip.fadeOut ?? 0;
      if (fi > 0.02 && relPos < fi) {
        fadeMult *= Math.max(0, Math.min(1, relPos / fi));
      }
      if (fo > 0.02 && remPos < fo) {
        fadeMult *= Math.max(0, Math.min(1, remPos / fo));
      }
      const duckMult = clip.track === "bgm" ? bgmDuckFactor : 1;

      const effectiveVol =
        clip.muted || trackMuted
          ? 0
          : Math.max(0, Math.min(2, clip.volume * trackVol * fadeMult * duckMult));

      if (handle.gainNode) {
        if (audioCtxRef.current && isPlaying) {
          handle.gainNode.gain.setTargetAtTime(
            effectiveVol,
            audioCtxRef.current.currentTime,
            0.05
          );
        } else {
          handle.gainNode.gain.value = effectiveVol;
        }
        handle.el.volume = 1;
      } else {
        handle.el.volume = Math.min(1, effectiveVol);
      }

      const inRange =
        currentTime >= clip.timelineStart && currentTime < clip.timelineEnd;

      if (!inRange || effectiveVol <= 0.001) {
        if (!handle.el.paused) {
          handle.el.pause();
        }
        if (handle.el.readyState >= 1 && !handle.el.seeking && Math.abs(handle.el.currentTime - clip.sourceStart) > 0.03) {
          handle.el.currentTime = clip.sourceStart;
        }
        continue;
      }

      const targetOffset =
        clip.sourceStart + Math.max(0, currentTime - clip.timelineStart);
      const drift = Math.abs(handle.el.currentTime - targetOffset);
      const maxDrift = isPlaying ? (clip.track === "sfx" ? 0.06 : 0.14) : 0.04;
      if (handle.el.readyState >= 1 && !handle.el.seeking && (handle.el.ended || drift > maxDrift)) {
        handle.el.currentTime = targetOffset;
      }

      if (isPlaying && handle.el.paused) {
        void handle.el.play().catch(() => {});
      } else if (!isPlaying && !handle.el.paused) {
        handle.el.pause();
      }
    }
  }, [
    audioClips,
    currentTime,
    isPlaying,
    previewMode,
    masterTrackVolume,
    masterTrackMuted,
    bgmTrackVolume,
    bgmTrackMuted,
    sfxTrackVolume,
    sfxTrackMuted,
  ]);

  const syncElementSource = (
    el: HTMLVideoElement,
    mediaPath: string,
    targetSeek: number,
    allowAutoPlay: boolean
  ): boolean => {
    el.setAttribute("data-target-seek", String(Math.max(0, targetSeek)));
    el.setAttribute("data-auto-play", allowAutoPlay ? "1" : "0");
    if (el.getAttribute("data-src") === mediaPath && el.src) {
      return false;
    }
    el.setAttribute("data-src", mediaPath);
    el.src = convertFileSrc(mediaPath);
    const applyPendingSeekAndPlay = () => {
      const savedSeek = Number(el.getAttribute("data-target-seek") ?? "0");
      const clampedSeek =
        Number.isFinite(el.duration) && el.duration > 0.08
          ? Math.min(Math.max(0, savedSeek), el.duration - 0.04)
          : Math.max(0, savedSeek);
      if (Number.isFinite(clampedSeek) && !el.seeking && Math.abs(el.currentTime - clampedSeek) > 0.04) {
        el.currentTime = clampedSeek;
      }
      if (useEditorStore.getState().isPlaying && el.getAttribute("data-auto-play") === "1") {
        void el.play().catch(() => {});
      }
    };
    el.onloadedmetadata = applyPendingSeekAndPlay;
    el.oncanplay = applyPendingSeekAndPlay;
    el.load();
    return true;
  };

  const hasActiveVideoEl =
    (previewMode === "raw" && Boolean(rawVideoSrc)) ||
    (previewMode === "timeline" && Boolean(activeClip));

  const needsNativeAudioCarrier =
    previewEngine === "html5" ||
    (previewMode === "raw" && Boolean(rawVideoSrc)) ||
    (previewMode === "timeline" && Boolean(activeClip) && !(activeClip?.muted ?? true));

  const buildLayerShaderParams = (clip: TimelineClip | null): LayerShaderParams => ({
    zoom: clip?.zoom ?? 1,
    panX: clip?.panX ?? 0,
    panY: clip?.panY ?? 0,
    flipH: Boolean(clip?.flipH),
    rotationDeg: clip?.rotation ?? 0,
    colorPreset: (clip?.colorPreset ?? "none") as ColorPreset,
  });

  const nativeFailCountRef = useRef<number>(0);
  const wasNativePlayingRef = useRef<boolean>(false);
  const renderParamsRef = useRef<{
    previewEngine: "native" | "html5";
    previewMode: "timeline" | "raw";
    scaleMode: "crop" | "fit";
    activeClip: TimelineClip | null;
    nextClip: TimelineClip | null;
    boundaryTransition: { id: string; progress: number };
  }>({
    previewEngine: "native",
    previewMode: "timeline",
    scaleMode: "crop",
    activeClip: null,
    nextClip: null,
    boundaryTransition: { id: "cut", progress: 0 },
  });

  renderParamsRef.current = {
    previewEngine,
    previewMode,
    scaleMode,
    activeClip,
    nextClip,
    boundaryTransition,
  };

  const renderNativeCanvas = () => {
    const renderer = webglRendererRef.current;
    const params = renderParamsRef.current;
    if (!renderer || params.previewEngine !== "native") return;
    const layerA = buildLayerShaderParams(
      params.previewMode === "timeline" ? params.activeClip : null
    );
    const showTrans =
      params.previewMode === "timeline" &&
      Boolean(params.nextClip) &&
      params.boundaryTransition.progress > 0;
    const layerB = showTrans ? buildLayerShaderParams(params.nextClip) : null;
    renderer.render(
      params.scaleMode,
      layerA,
      layerB,
      showTrans ? params.boundaryTransition : { id: "cut", progress: 0 }
    );
  };

  useEffect(() => {
    const canvas = nativeCanvasRef.current;
    if (!canvas || previewEngine !== "native" || !hasActiveVideoEl) {
      webglRendererRef.current?.dispose();
      webglRendererRef.current = null;
      return;
    }
    const renderer = new WebglPreviewRenderer(canvas);
    webglRendererRef.current = renderer;
    slotAReqRef.current.lastKey = "";
    slotBReqRef.current.lastKey = "";
    nativeFailCountRef.current = 0;
    renderNativeCanvas();
    return () => {
      renderer.dispose();
      if (webglRendererRef.current === renderer) {
        webglRendererRef.current = null;
      }
      void stopPreviewDecoders().catch(() => {});
    };
  }, [previewEngine, hasActiveVideoEl]);

  useEffect(() => {
    if (previewEngine === "native" && isPlaying) {
      wasNativePlayingRef.current = true;
    } else if (wasNativePlayingRef.current) {
      wasNativePlayingRef.current = false;
      void stopPreviewDecoders().catch(() => {});
    }
  }, [previewEngine, isPlaying]);

  useEffect(() => {
    renderNativeCanvas();
  }, [
    previewEngine,
    scaleMode,
    aspectRatio,
    activeClip,
    nextClip,
    boundaryTransition,
    previewMode,
    canvasHeight,
    isPreviewFullscreen,
  ]);

  const pumpSlotFrame = (
    slot: "A" | "B",
    path: string,
    timeSec: number,
    maxDim: number,
    playing: boolean
  ) => {
    const reqState = slot === "A" ? slotAReqRef.current : slotBReqRef.current;
    const bucket = Math.round(Math.max(0, timeSec) * 30);
    const key = `${path}|${maxDim}|${bucket}`;
    if (reqState.lastKey === key && !reqState.inFlight) {
      renderNativeCanvas();
      return;
    }
    if (reqState.inFlight) {
      reqState.pending = { path, timeSec, maxDim, playing };
      return;
    }
    reqState.inFlight = true;
    reqState.lastKey = key;

    void decodePreviewFrame(path, Math.max(0, timeSec), maxDim, playing, slot)
      .then((buf) => {
        const renderer = webglRendererRef.current;
        if (!renderer) return;
        const pkt = parsePreviewFramePacket(buf);
        if (pkt) {
          nativeFailCountRef.current = 0;
          renderer.uploadFrame(slot, pkt);
          renderNativeCanvas();
        }
      })
      .catch(() => {
        if (slot === "A") {
          nativeFailCountRef.current += 1;
          if (nativeFailCountRef.current >= 3) {
            setPreviewEngine("html5");
          }
        }
      })
      .finally(() => {
        reqState.inFlight = false;
        const nextReq = reqState.pending;
        reqState.pending = null;
        if (nextReq && renderParamsRef.current.previewEngine === "native") {
          pumpSlotFrame(
            slot,
            nextReq.path,
            nextReq.timeSec,
            nextReq.maxDim,
            nextReq.playing
          );
        }
      });
  };

  useEffect(() => {
    if (previewEngine !== "native" || !hasActiveVideoEl) return;
    const maxDim = isPreviewFullscreen ? 720 : 540;
    if (previewMode === "raw" && rawTargetPath) {
      pumpSlotFrame("A", rawTargetPath, currentTime, maxDim, isPlaying);
      webglRendererRef.current?.clearSlot("B");
      return;
    }
    if (previewMode === "timeline" && activeClip) {
      const spd = activeClip.speed ?? 1;
      const offsetA =
        activeClip.sourceStart +
        Math.max(0, Math.min(activeClip.duration, currentTime - activeClip.timelineStart)) * spd;
      const pathA = resolvePreviewMediaPath(activeClip.videoId, activeClip.sourcePath, rawVideos);
      pumpSlotFrame("A", pathA, offsetA, maxDim, isPlaying);

      const rem = activeClip.timelineEnd - currentTime;
      const prewarmWindow = Math.max(0.45, nextBoundaryMeta.dur + 0.2);
      if (nextClip && rem <= prewarmWindow) {
        const nextSpd = nextClip.speed ?? 1;
        const rawOffsetB =
          nextBoundaryMeta.preRollTimeline > 0
            ? nextClip.sourceStart - rem * nextSpd
            : nextClip.sourceStart + Math.max(0, nextBoundaryMeta.dur - rem) * nextSpd;
        const offsetB = Math.max(0, rawOffsetB);
        const pathB = resolvePreviewMediaPath(nextClip.videoId, nextClip.sourcePath, rawVideos);
        pumpSlotFrame("B", pathB, offsetB, maxDim, isPlaying);
      } else {
        webglRendererRef.current?.clearSlot("B");
        slotBReqRef.current.lastKey = "";
      }
    }
  }, [
    previewEngine,
    hasActiveVideoEl,
    previewMode,
    rawTargetPath,
    activeClip,
    nextClip,
    nextBoundaryMeta,
    currentTime,
    isPlaying,
    isPreviewFullscreen,
    rawVideos,
  ]);

  useEffect(() => {
    slotClipIdRef.current = { A: null, B: null };
    standbyPreparedKeyRef.current = "";
    setConvertingPreviewLabel(null);
  }, [previewMode, hasActiveVideoEl, previewEngine]);

  useEffect(() => {
    if (previewMode !== "raw" || !rawTargetPath || !needsNativeAudioCarrier) {
      if (!needsNativeAudioCarrier) {
        videoARef.current?.pause();
        videoBRef.current?.pause();
      }
      return;
    }
    const vidA = videoARef.current;
    const vidB = videoBRef.current;
    if (!vidA) return;
    if (activeSlot !== "A") {
      setActiveSlot("A");
    }
    vidB?.pause();
    const changed = syncElementSource(vidA, rawTargetPath, currentTime, true);
    const clampedRaw =
      Number.isFinite(vidA.duration) && vidA.duration > 0.08
        ? Math.min(currentTime, vidA.duration - 0.04)
        : currentTime;
    if (!changed && !isPlaying && vidA.readyState >= 1 && !vidA.seeking) {
      if (Math.abs(vidA.currentTime - clampedRaw) > 0.05) {
        vidA.currentTime = clampedRaw;
      }
    }
  }, [previewMode, rawTargetPath, activeSlot, needsNativeAudioCarrier]);

  useEffect(() => {
    if (previewMode !== "timeline" || !activeClip || !needsNativeAudioCarrier) return;

    const vidA = videoARef.current;
    const vidB = videoBRef.current;
    if (!vidA || !vidB) return;

    if (slotClipIdRef.current[activeSlot] !== activeClip.id) {
      const otherSlot = activeSlot === "A" ? "B" : "A";
      if (slotClipIdRef.current[otherSlot] === activeClip.id) {
        setActiveSlot(otherSlot);
        return;
      }
      slotClipIdRef.current[activeSlot] = activeClip.id;
    }

    const activeEl = activeSlot === "A" ? vidA : vidB;
    const standbyEl = activeSlot === "A" ? vidB : vidA;
    const standbySlot = activeSlot === "A" ? "B" : "A";

    const activeSpeed = activeClip.speed ?? 1;
    const rawOffset =
      activeClip.sourceStart +
      Math.max(0, Math.min(activeClip.duration, currentTime - activeClip.timelineStart)) * activeSpeed;
    const targetOffset =
      Number.isFinite(activeEl.duration) && activeEl.duration > 0.08
        ? Math.min(rawOffset, activeEl.duration - 0.04)
        : rawOffset;
    const previewPath = resolvePreviewMediaPath(
      activeClip.videoId,
      activeClip.sourcePath,
      rawVideos
    );
    syncElementSource(activeEl, previewPath, targetOffset, true);

    if (Math.abs(activeEl.playbackRate - activeSpeed) > 0.01) {
      activeEl.playbackRate = activeSpeed;
    }
    const clipMuted = activeClip.muted ?? true;
    if (activeEl.muted !== clipMuted) {
      activeEl.muted = clipMuted;
    }
    if (!clipMuted) {
      const nextVol = Math.min(1, activeClip.volume ?? 1);
      if (Math.abs(activeEl.volume - nextVol) > 0.01) {
        activeEl.volume = nextVol;
      }
    }

    const threshold = isPlaying ? 0.20 : 0.04;
    if (
      activeEl.readyState >= 1 &&
      !activeEl.seeking &&
      Math.abs(activeEl.currentTime - targetOffset) > threshold
    ) {
      activeEl.currentTime = targetOffset;
    }

    if (nextClip) {
      const nextSpeed = nextClip.speed ?? 1;
      if (Math.abs(standbyEl.playbackRate - nextSpeed) > 0.01) {
        standbyEl.playbackRate = nextSpeed;
      }
      if (!standbyEl.muted) {
        standbyEl.muted = true;
      }
      const nextPreviewPath = resolvePreviewMediaPath(
        nextClip.videoId,
        nextClip.sourcePath,
        rawVideos
      );
      const standbySeekTarget = Math.max(
        0,
        nextClip.sourceStart - nextBoundaryMeta.preRollTimeline * nextSpeed
      );
      const prepKey = `${standbySlot}:${nextClip.id}:${nextPreviewPath}:${standbySeekTarget.toFixed(3)}`;
      slotClipIdRef.current[standbySlot] = nextClip.id;
      const changed = syncElementSource(standbyEl, nextPreviewPath, standbySeekTarget, false);
      const shouldSeekStandby =
        !changed &&
        standbyEl.readyState >= 1 &&
        !standbyEl.seeking &&
        (standbyPreparedKeyRef.current !== prepKey || !isPlaying);
      if (shouldSeekStandby && Math.abs(standbyEl.currentTime - standbySeekTarget) > 0.04) {
        standbyEl.currentTime = standbySeekTarget;
      }
      standbyPreparedKeyRef.current = prepKey;
    } else {
      standbyPreparedKeyRef.current = "";
    }
  }, [activeClip, nextClip, nextBoundaryMeta, currentTime, previewMode, isPlaying, activeSlot, rawVideos, needsNativeAudioCarrier, previewEngine]);

  useEffect(() => {
    const vidA = videoARef.current;
    const vidB = videoBRef.current;

    if (!needsNativeAudioCarrier) {
      vidA?.pause();
      vidB?.pause();
      return;
    }

    if (previewMode === "raw") {
      const clampedRaw =
        vidA && Number.isFinite(vidA.duration) && vidA.duration > 0.08
          ? Math.min(currentTime, vidA.duration - 0.04)
          : currentTime;
      if (vidA && rawVideoSrc && !isPlaying && vidA.readyState >= 1 && !vidA.seeking) {
        if (Math.abs(vidA.currentTime - clampedRaw) > 0.05) {
          vidA.currentTime = clampedRaw;
        }
      }
      if (isPlaying && vidA && rawVideoSrc) {
        void vidA.play().catch(() => {});
      } else {
        vidA?.pause();
      }
      vidB?.pause();
      return;
    }

    const activeEl = activeSlot === "A" ? vidA : vidB;
    const standbyEl = activeSlot === "A" ? vidB : vidA;

    if (isPlaying) {
      const pastClipEnd = activeClip ? currentTime >= activeClip.timelineEnd : false;
      if (activeEl && activeClip) {
        activeEl.setAttribute("data-auto-play", pastClipEnd ? "0" : "1");
        if (pastClipEnd) {
          if (!activeEl.paused) {
            activeEl.pause();
          }
        } else if (activeEl.paused) {
          void activeEl.play().catch(() => {});
        }
      }
      const remaining = activeClip ? activeClip.timelineEnd - currentTime : 999;
      const wakeWindow =
        nextBoundaryMeta.preRollTimeline > 0
          ? nextBoundaryMeta.preRollTimeline + 0.015
          : 0.035;
      if (standbyEl && nextClip && remaining >= 0 && remaining <= wakeWindow) {
        standbyEl.setAttribute("data-auto-play", "1");
        if (standbyEl.paused && standbyEl.readyState >= 2) {
          void standbyEl.play().catch(() => {});
        }
      } else if (standbyEl) {
        standbyEl.setAttribute("data-auto-play", "0");
        if (!standbyEl.paused) {
          standbyEl.pause();
        }
      }
    } else {
      vidA?.pause();
      vidB?.pause();
    }
  }, [
    isPlaying,
    previewMode,
    activeSlot,
    activeClip,
    nextClip,
    nextBoundaryMeta,
    rawVideoSrc,
    currentTime,
    needsNativeAudioCarrier,
  ]);

  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    lastFrameRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;

      const state = useEditorStore.getState();
      let nextTime = state.currentTime + dt;

      if (state.previewMode === "raw" && videoARef.current && !videoARef.current.paused) {
        nextTime = videoARef.current.currentTime;
      } else if (state.previewMode === "timeline") {
        let syncedFromClock = false;
        const pool = audioPoolRef.current;
        const masterAud = state.audioClips.find(
          (c) =>
            c.track === "master" &&
            !c.muted &&
            !state.masterTrackMuted &&
            state.currentTime >= c.timelineStart &&
            state.currentTime < c.timelineEnd
        );
        if (masterAud) {
          const handle = pool.get(masterAud.id);
          if (
            handle &&
            !handle.el.paused &&
            !handle.el.ended &&
            !handle.el.seeking &&
            handle.el.readyState >= 2
          ) {
            const clockT =
              masterAud.timelineStart + (handle.el.currentTime - masterAud.sourceStart);
            if (Math.abs(clockT - state.currentTime) < 0.35 && clockT >= state.currentTime - 0.15) {
              nextTime =
                clockT >= state.currentTime
                  ? clockT
                  : state.currentTime + Math.max(-0.015, (clockT - state.currentTime) * 0.4);
              syncedFromClock = true;
            }
          }
        }
        if (!syncedFromClock) {
          const curClip = state.timelineClips.find(
            (c) => state.currentTime >= c.timelineStart && state.currentTime < c.timelineEnd
          );
          if (curClip && !(curClip.muted ?? true)) {
            const vEl =
              slotClipIdRef.current.A === curClip.id
                ? videoARef.current
                : slotClipIdRef.current.B === curClip.id
                  ? videoBRef.current
                  : null;
            if (vEl && !vEl.paused && !vEl.ended && !vEl.seeking && vEl.readyState >= 2) {
              const spd = curClip.speed ?? 1;
              const clockT =
                curClip.timelineStart + (vEl.currentTime - curClip.sourceStart) / spd;
              if (Math.abs(clockT - state.currentTime) < 0.35 && clockT >= state.currentTime - 0.15) {
                nextTime =
                  clockT >= state.currentTime
                    ? clockT
                    : state.currentTime + Math.max(-0.015, (clockT - state.currentTime) * 0.4);
              }
            }
          }
        }
      }

      if (totalDuration > 0 && nextTime >= totalDuration) {
        state.setCurrentTime(totalDuration);
        state.setIsPlaying(false);
        return;
      }

      state.setCurrentTime(nextTime);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, totalDuration]);

  const handleSeek = (val: number) => {
    const clamped = Math.max(0, Math.min(totalDuration, val));
    setCurrentTime(clamped);
    if (previewMode === "raw" && videoARef.current) {
      videoARef.current.currentTime = clamped;
    }
  };

  const isSampledVideoBlack = (el: HTMLVideoElement): boolean => {
    try {
      if (!blackProbeCanvasRef.current) {
        blackProbeCanvasRef.current = document.createElement("canvas");
        blackProbeCanvasRef.current.width = 16;
        blackProbeCanvasRef.current.height = 16;
      }
      const ctx = blackProbeCanvasRef.current.getContext("2d", {
        willReadFrequently: true,
      });
      if (!ctx) return false;
      ctx.drawImage(el, 0, 0, 16, 16);
      const data = ctx.getImageData(0, 0, 16, 16).data;
      let maxRgb = 0;
      for (let i = 0; i < data.length; i += 4) {
        const lum = Math.max(data[i], data[i + 1], data[i + 2]);
        if (lum > maxRgb) maxRgb = lum;
        if (maxRgb > 3) return false;
      }
      return data.length > 0 && maxRgb <= 3;
    } catch {
      return false;
    }
  };

  const probeBlackFrameAndRepair = (slot: "A" | "B", el: HTMLVideoElement) => {
    if (el.videoWidth === 0 || el.videoHeight === 0) {
      handleVideoDecodeError(slot);
      return;
    }
    const loadedSrc = el.getAttribute("data-src") ?? "";
    if (!loadedSrc || blackProbedSrcRef.current.has(loadedSrc)) return;
    if (el.readyState < 2 || el.currentTime < 0.2) return;
    if (!isSampledVideoBlack(el)) {
      blackProbedSrcRef.current.add(loadedSrc);
      return;
    }
    const checkT = el.currentTime;
    window.setTimeout(() => {
      if (el.getAttribute("data-src") !== loadedSrc || el.readyState < 2) return;
      if (Math.abs(el.currentTime - checkT) > 0.25 && !isSampledVideoBlack(el)) {
        blackProbedSrcRef.current.add(loadedSrc);
        return;
      }
      if (isSampledVideoBlack(el)) {
        blackProbedSrcRef.current.add(loadedSrc);
        handleVideoDecodeError(slot);
      }
    }, 160);
  };

  const handleVideoDecodeError = (slot: "A" | "B") => {
    const slotEl = slot === "A" ? videoARef.current : videoBRef.current;
    const targetVideoId =
      previewMode === "raw"
        ? activeRawVideo?.id
        : slot === "A"
          ? clipForSlotA?.videoId
          : clipForSlotB?.videoId;
    const targetOrigPath =
      previewMode === "raw"
        ? activeRawVideo?.path
        : slot === "A"
          ? clipForSlotA?.sourcePath
          : clipForSlotB?.sourcePath;
    if (!targetVideoId || !targetOrigPath) return;
    const existingProxy = rawVideos.find((v) => v.id === targetVideoId)?.proxyPath;
    const loadedSrc = slotEl?.getAttribute("data-src") ?? "";
    if (existingProxy && loadedSrc === existingProxy) {
      proxyRequestingRef.current.delete(targetVideoId);
      useEditorStore.getState().setVideoProxyPath(targetVideoId, "");
      if (slotEl) {
        slotEl.removeAttribute("data-src");
      }
      return;
    }
    if (existingProxy || proxyRequestingRef.current.has(targetVideoId)) return;
    proxyRequestingRef.current.add(targetVideoId);
    setConvertingPreviewLabel("Mengonversi video ke preview H.264...");
    void ensureVideoProxy(targetVideoId, targetOrigPath)
      .then((proxyPath) => {
        if (proxyPath) {
          useEditorStore.getState().setVideoProxyPath(targetVideoId, proxyPath);
        }
        setConvertingPreviewLabel(null);
      })
      .catch(() => {
        proxyRequestingRef.current.delete(targetVideoId);
        setConvertingPreviewLabel(null);
      });
  };

  const mediaFitClass =
    scaleMode === "crop" ? "object-cover object-center" : "object-contain";

  const handleTextOverlayDrag = (
    e: React.MouseEvent,
    tc: TextOverlayClip
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedTextClipId(tc.id);
    if (lockedTracks.text) return;
    pushUndoSnapshot();
    const frame = canvasFrameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();

    let rafId = 0;
    let scheduled = false;
    let latestEvt: MouseEvent | null = null;

    const onMove = (moveEvt: MouseEvent) => {
      latestEvt = moveEvt;
      if (!scheduled) {
        scheduled = true;
        rafId = requestAnimationFrame(() => {
          scheduled = false;
          if (!latestEvt) return;
          const xPct = Math.max(8, Math.min(92, ((latestEvt.clientX - rect.left) / rect.width) * 100));
          const yPct = Math.max(8, Math.min(92, ((latestEvt.clientY - rect.top) / rect.height) * 100));
          updateTextClip(
            tc.id,
            { xPct: Math.round(xPct * 10) / 10, yPct: Math.round(yPct * 10) / 10 },
            false
          );
        });
      }
    };
    const onUp = () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleVisualOverlayDrag = (
    e: React.MouseEvent,
    vc: VisualOverlayCue
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedVisualId(vc.id);
    if (lockedTracks.visual) return;
    pushUndoSnapshot();
    const frame = canvasFrameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();

    let rafId = 0;
    let scheduled = false;
    let latestEvt: MouseEvent | null = null;

    const onMove = (moveEvt: MouseEvent) => {
      latestEvt = moveEvt;
      if (!scheduled) {
        scheduled = true;
        rafId = requestAnimationFrame(() => {
          scheduled = false;
          if (!latestEvt) return;
          const xPct = Math.max(10, Math.min(90, ((latestEvt.clientX - rect.left) / rect.width) * 100));
          const yPct = Math.max(10, Math.min(85, ((latestEvt.clientY - rect.top) / rect.height) * 100));
          updateVisualCue(
            vc.id,
            { xPct: Math.round(xPct * 10) / 10, yPct: Math.round(yPct * 10) / 10 },
            false
          );
        });
      }
    };
    const onUp = () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleVisualResizeDrag = (
    e: React.MouseEvent,
    vc: VisualOverlayCue
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedVisualId(vc.id);
    if (lockedTracks.visual) return;
    pushUndoSnapshot();
    const frame = canvasFrameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const startX = e.clientX;
    const startW = vc.widthPct;

    const onMove = (moveEvt: MouseEvent) => {
      const dxPct = ((moveEvt.clientX - startX) / Math.max(120, rect.width)) * 180;
      const nextW = Math.round(Math.max(16, Math.min(88, startW + dxPct)));
      updateVisualCue(vc.id, { widthPct: nextW }, false);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleTextResizeDrag = (
    e: React.MouseEvent,
    tc: TextOverlayClip
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedTextClipId(tc.id);
    if (lockedTracks.text) return;
    pushUndoSnapshot();
    const startY = e.clientY;
    const startSize = tc.fontSize;

    const onMove = (moveEvt: MouseEvent) => {
      const dy = moveEvt.clientY - startY;
      const nextSize = Math.round(Math.max(20, Math.min(96, startSize + dy * 0.35)));
      updateTextClip(tc.id, { fontSize: nextSize }, false);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleSubtitleOverlayDrag = (
    e: React.MouseEvent,
    cueId: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedSubtitleId(cueId);
    if (lockedTracks.subtitle) return;
    pushUndoSnapshot();
    const frame = canvasFrameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();

    let rafId = 0;
    let scheduled = false;
    let latestEvt: MouseEvent | null = null;

    const onMove = (moveEvt: MouseEvent) => {
      latestEvt = moveEvt;
      if (!scheduled) {
        scheduled = true;
        rafId = requestAnimationFrame(() => {
          scheduled = false;
          if (!latestEvt) return;
          const yPct = Math.round(
            Math.max(10, Math.min(92, ((latestEvt.clientY - rect.top) / rect.height) * 100))
          );
          updateSubtitleStyle({ yPct });
        });
      }
    };
    const onUp = () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const activeVisualCues = useMemo(
    () =>
      previewMode === "timeline"
        ? visualCues.filter(
            (v) =>
              v.activePath &&
              currentTime >= v.timelineStart &&
              currentTime < v.timelineEnd
          )
        : [],
    [previewMode, visualCues, currentTime]
  );

  const activeTextClips = useMemo(
    () =>
      previewMode === "timeline"
        ? textClips.filter(
            (t) => currentTime >= t.timelineStart && currentTime <= t.timelineEnd
          )
        : [],
    [previewMode, textClips, currentTime]
  );

  const activeSubtitleCue = useMemo(
    () =>
      previewMode === "timeline"
        ? subtitleCues.find((c, i) => {
            const isLast = i === subtitleCues.length - 1;
            return (
              currentTime >= c.timelineStart &&
              (currentTime < c.timelineEnd || (isLast && currentTime <= c.timelineEnd))
            );
          }) ?? null
        : null,
    [previewMode, subtitleCues, currentTime]
  );

  const clipForSlotA =
    previewMode === "timeline"
      ? activeSlot === "A"
        ? activeClip
        : nextClip
      : null;
  const clipForSlotB =
    previewMode === "timeline"
      ? activeSlot === "B"
        ? activeClip
        : nextClip
      : null;
  const slotAIsActive = previewMode === "raw" || activeSlot === "A";
  const slotBIsActive = previewMode !== "raw" && activeSlot === "B";
  const inTransition = previewMode === "timeline" && boundaryTransition.progress > 0;
  const styleSlotA: React.CSSProperties =
    previewMode === "raw"
      ? {
          ...getClipCssStyle(clipForSlotA, 1),
          visibility: "visible",
          zIndex: 2,
        }
      : slotAIsActive
        ? {
            ...mergeTransitionStyle(clipForSlotA, inTransition ? transFrame.outgoing : { opacity: 1 }, 1, 2),
            visibility: "visible",
          }
        : inTransition
          ? {
              ...mergeTransitionStyle(clipForSlotA, transFrame.incoming, 1, 3),
              visibility: "visible",
            }
          : {
              opacity: 0,
              visibility: "hidden",
              zIndex: 0,
              pointerEvents: "none",
            };
  const styleSlotB: React.CSSProperties =
    previewMode === "raw"
      ? {
          opacity: 0,
          visibility: "hidden",
          zIndex: 0,
          pointerEvents: "none",
        }
      : slotBIsActive
        ? {
            ...mergeTransitionStyle(clipForSlotB, inTransition ? transFrame.outgoing : { opacity: 1 }, 1, 2),
            visibility: "visible",
          }
        : inTransition
          ? {
              ...mergeTransitionStyle(clipForSlotB, transFrame.incoming, 1, 3),
              visibility: "visible",
            }
          : {
              opacity: 0,
              visibility: "hidden",
              zIndex: 0,
              pointerEvents: "none",
            };

  return (
    <section
      ref={previewRootRef}
      className={
        isPreviewFullscreen
          ? "fixed inset-0 z-50 flex h-screen w-screen flex-col bg-[#0a0a0c] overflow-hidden"
          : "flex h-full flex-col bg-[#121214] overflow-hidden"
      }
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#26262b] bg-[#161618] px-3 py-1.5 shrink-0 min-w-0">
        <div className="flex items-center gap-1.5 text-xs min-w-0 flex-1 overflow-hidden">
          {previewMode === "raw" && activeRawVideo ? (
            <>
              <span
                title={activeRawVideo.name}
                className="truncate max-w-[190px] rounded bg-[#242429] border border-[#32323a] px-2 py-0.5 text-[10px] font-medium text-amber-300"
              >
                Raw: {activeRawVideo.name}
              </span>
              <button
                onClick={setPreviewTimeline}
                className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium text-[#8dbec7] hover:bg-[#242429] transition"
              >
                ← Timeline {aspectRatio}
              </button>
            </>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as AspectRatioMode)}
                title="Rasio Kanvas & Export Video"
                className="rounded border border-[#2c2c32] bg-[#1e1e22] px-1.5 py-0.5 text-[10px] font-semibold text-[#8dbec7] focus:outline-none cursor-pointer shrink-0"
              >
                <option value="9:16" className="bg-[#1b1b1e]">9:16</option>
                <option value="4:5" className="bg-[#1b1b1e]">4:5</option>
                <option value="1:1" className="bg-[#1b1b1e]">1:1</option>
                <option value="16:9" className="bg-[#1b1b1e]">16:9</option>
              </select>
              {activeClip && previewMode === "timeline" && (
                <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                  <span
                    title={`${activeClip.role} • ${activeClip.label}`}
                    className={`truncate max-w-[140px] rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${
                      activeClip.role === "HOOK"
                        ? "bg-[#2a4046] text-[#a7cfd6] border border-[#3e616b]"
                        : activeClip.role === "OUTRO"
                        ? "bg-[#342c44] text-[#c4b5df] border border-[#4c3f63]"
                        : "bg-[#2b394d] text-[#b4cae3] border border-[#3f526e]"
                    }`}
                  >
                    {activeClip.role} • {activeClip.label}
                  </span>
                  <span className="shrink-0 rounded bg-[#222227] border border-[#2f2f36] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    {activeClip.duration.toFixed(1)}s
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center rounded-md border border-[#2c2c32] bg-[#1e1e22] px-1.5 py-0.5">
            <select
              value={transitionMode}
              onChange={(e) => setTransitionMode(e.target.value as TransitionMode)}
              title="Efek transisi default antar klip saat export"
              className="bg-transparent text-[10px] font-medium text-[#8dbec7] focus:outline-none cursor-pointer max-w-[100px]"
            >
              {TRANSITION_CATALOG.map((t) => (
                <option key={t.id} value={t.id} className="bg-[#1b1b1e]">
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-0.5 rounded-md border border-[#2c2c32] bg-[#1e1e22] p-0.5">
            <button
              onClick={() => setPreviewEngine("native")}
              title="Preview Native Rust FFmpeg + WebGL2 Shader (bebas bug decoder WebView2)"
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition ${
                previewEngine === "native"
                  ? "bg-[#2c2c34] text-[#8dbec7]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              WebGL2
            </button>
            <button
              onClick={() => setPreviewEngine("html5")}
              title="Preview HTML5 WebView2 standar"
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition ${
                previewEngine === "html5"
                  ? "bg-[#2c2c34] text-[#8dbec7]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              HTML5
            </button>
          </div>

          <div className="flex items-center gap-0.5 rounded-md border border-[#2c2c32] bg-[#1e1e22] p-0.5">
            <button
              onClick={() => setExportFps(30)}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition ${
                exportFps === 30
                  ? "bg-[#2c2c34] text-[#8dbec7]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              30fps
            </button>
            <button
              onClick={() => setExportFps(60)}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition ${
                exportFps === 60
                  ? "bg-[#2c2c34] text-[#8dbec7]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              60fps
            </button>
          </div>

          <div className="flex items-center gap-0.5 rounded-md border border-[#2c2c32] bg-[#1e1e22] p-0.5">
            <button
              onClick={() => setScaleMode("crop")}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition ${
                scaleMode === "crop"
                  ? "bg-[#2c2c34] text-[#8dbec7]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Crop className="h-2.5 w-2.5" />
              Crop
            </button>
            <button
              onClick={() => setScaleMode("fit")}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition ${
                scaleMode === "fit"
                  ? "bg-[#2c2c34] text-[#8dbec7]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Maximize2 className="h-2.5 w-2.5" />
              Fit
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-md border border-[#2c2c32] bg-[#1e1e22] px-1.5 py-0.5">
            <Smartphone
              className={`h-2.5 w-2.5 shrink-0 ${
                safeZoneMode !== "none" ? "text-[#8dbec7]" : "text-zinc-500"
              }`}
            />
            <select
              value={safeZoneMode}
              onChange={(e) => setSafeZoneMode(e.target.value as SafeZoneMode)}
              title="Safe-Zone Overlay TikTok / Reels / Shorts (tidak ikut di-render saat export)"
              className="bg-transparent text-[10px] font-medium text-zinc-200 focus:outline-none cursor-pointer"
            >
              <option value="none" className="bg-[#1b1b1e]">
                Safe: Off
              </option>
              <option value="tiktok" className="bg-[#1b1b1e]">
                TikTok
              </option>
              <option value="reels" className="bg-[#1b1b1e]">
                Reels
              </option>
              <option value="shorts" className="bg-[#1b1b1e]">
                Shorts
              </option>
            </select>
          </div>
        </div>
      </div>

      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            clearTimelineSelection();
          }
        }}
        className="relative flex-1 flex items-center justify-center p-4 overflow-hidden"
      >
        <div
          ref={canvasFrameRef}
          onClick={(e) => {
            if (
              e.target === e.currentTarget ||
              (e.target as HTMLElement).tagName === "VIDEO"
            ) {
              clearTimelineSelection();
            }
          }}
          className={`relative rounded-lg border border-[#2c2c32] bg-black overflow-hidden flex items-center justify-center ${
            isPreviewFullscreen
              ? aspectRatio === "16:9"
                ? "w-full max-w-[min(94vw,calc((100vh-110px)*16/9))] aspect-video"
                : aspectRatio === "1:1"
                  ? "h-full max-h-full aspect-square"
                  : aspectRatio === "4:5"
                    ? "h-full max-h-full aspect-[4/5]"
                    : "h-full max-h-full aspect-[9/16]"
              : aspectRatio === "16:9"
                ? "w-full max-w-[640px] max-h-full aspect-video"
                : aspectRatio === "1:1"
                  ? "h-full max-h-[430px] aspect-square"
                  : aspectRatio === "4:5"
                    ? "h-full max-h-[430px] aspect-[4/5]"
                    : "h-full max-h-[430px] aspect-[9/16]"
          }`}
        >
          {hasActiveVideoEl ? (
            <>
              {previewEngine === "native" && (
                <canvas
                  ref={nativeCanvasRef}
                  onClick={() => clearTimelineSelection()}
                  className="absolute inset-0 z-[2] h-full w-full"
                />
              )}
              {needsNativeAudioCarrier && (
                <>
                  <video
                    ref={videoARef}
                    muted={previewMode === "timeline" ? (slotAIsActive ? (clipForSlotA?.muted ?? true) : true) : false}
                    playsInline
                    preload="auto"
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (previewEngine === "html5" && (v.videoWidth === 0 || v.videoHeight === 0)) {
                        handleVideoDecodeError("A");
                      }
                    }}
                    onLoadedData={(e) => {
                      setConvertingPreviewLabel(null);
                      if (previewEngine === "html5") {
                        probeBlackFrameAndRepair("A", e.currentTarget);
                      }
                    }}
                    onSeeked={(e) => {
                      if (previewEngine === "html5") {
                        probeBlackFrameAndRepair("A", e.currentTarget);
                      }
                    }}
                    onError={() => {
                      if (previewEngine === "html5") {
                        handleVideoDecodeError("A");
                      }
                    }}
                    style={
                      previewEngine === "native"
                        ? { opacity: 0, pointerEvents: "none", zIndex: 0 }
                        : styleSlotA
                    }
                    className={`absolute inset-0 h-full w-full ${mediaFitClass}`}
                  />
                  <video
                    ref={videoBRef}
                    muted={previewMode === "timeline" ? (slotBIsActive ? (clipForSlotB?.muted ?? true) : true) : true}
                    playsInline
                    preload="auto"
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (previewEngine === "html5" && (v.videoWidth === 0 || v.videoHeight === 0)) {
                        handleVideoDecodeError("B");
                      }
                    }}
                    onLoadedData={(e) => {
                      setConvertingPreviewLabel(null);
                      if (previewEngine === "html5") {
                        probeBlackFrameAndRepair("B", e.currentTarget);
                      }
                    }}
                    onSeeked={(e) => {
                      if (previewEngine === "html5") {
                        probeBlackFrameAndRepair("B", e.currentTarget);
                      }
                    }}
                    onError={() => {
                      if (previewEngine === "html5") {
                        handleVideoDecodeError("B");
                      }
                    }}
                    style={
                      previewEngine === "native"
                        ? { opacity: 0, pointerEvents: "none", zIndex: 0 }
                        : styleSlotB
                    }
                    className={`absolute inset-0 h-full w-full ${mediaFitClass}`}
                  />
                </>
              )}
              {previewEngine === "html5" &&
                inTransition &&
                transFrame.overlayOpacity !== undefined &&
                transFrame.overlayOpacity > 0.01 && (
                  <div
                    style={{
                      backgroundColor: transFrame.overlayColor ?? "#000000",
                      opacity: transFrame.overlayOpacity,
                    }}
                    className="pointer-events-none absolute inset-0 z-[4]"
                  />
                )}
              {convertingPreviewLabel && (
                <div className="pointer-events-none absolute inset-x-3 bottom-12 z-20 flex justify-center">
                  <span className="rounded bg-black/80 border border-[#5a9ca8]/40 px-2.5 py-1 text-[10px] text-[#8dbec7]">
                    {convertingPreviewLabel}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="flex max-h-full flex-col items-center justify-center px-3 py-2 text-center gap-2 overflow-hidden">
              <div
                className={`flex shrink-0 items-center justify-center rounded-lg bg-[#1b1b1e] border border-[#2c2c32] text-[#7cb0ba] ${
                  canvasHeight < 240
                    ? "h-7 w-7"
                    : canvasHeight < 330
                      ? "h-9 w-9"
                      : "h-11 w-11"
                }`}
              >
                <Scissors className={canvasHeight < 240 ? "h-3.5 w-3.5" : "h-5 w-5"} />
              </div>
              <div
                className={`font-medium text-zinc-300 leading-snug ${
                  canvasHeight < 260 ? "text-[10px]" : "text-xs"
                }`}
              >
                Kanvas {aspectRatio} Siap
              </div>
              {canvasHeight >= 235 && (
                <p
                  className={`text-zinc-500 leading-relaxed ${
                    canvasHeight < 330 ? "text-[9px]" : "text-[11px]"
                  }`}
                >
                  Klik <span className="text-[#8dbec7] font-medium">+</span> / ganda pada video untuk edit manual, atau langsung klik{" "}
                  <span className="text-violet-300 font-medium">Auto Caption</span> /{" "}
                  <span className="text-[#8dbec7] font-medium">Auto-Cut</span>.
                </p>
              )}
            </div>
          )}

          {activeVisualCues.map((vc) => {
            const isVisSel = !isPlaying && selectedVisualId === vc.id;
            const xPct = Math.min(90, Math.max(10, vc.xPct));
            const yPct = Math.min(85, Math.max(10, vc.yPct));
            const wPct = Math.min(88, Math.max(16, vc.widthPct));
            const dur = Math.max(0.2, vc.timelineEnd - vc.timelineStart);
            const fadeD = Math.min(0.14, Math.max(0.06, dur * 0.25));
            const elapsed = Math.max(0, currentTime - vc.timelineStart);
            const rem = Math.max(0, vc.timelineEnd - currentTime);
            let opacity = 1;
            let offsetX = 0;
            let offsetY = 0;
            if (vc.animMode !== "none") {
              const alphaIn = Math.min(1, elapsed / fadeD);
              const alphaOut = Math.min(1, rem / fadeD);
              opacity = Math.max(0, Math.min(alphaIn, alphaOut));
              if (vc.animMode === "pop" && elapsed < 0.18) {
                const p = 1 - elapsed / 0.18;
                offsetY = 32 * p * p * previewScale;
              } else if (vc.animMode === "slide" && elapsed < 0.22) {
                const p = 1 - elapsed / 0.22;
                offsetX = 150 * p * p * previewScale;
              }
            }
            return (
              <div
                key={vc.id}
                onMouseDown={(e) => handleVisualOverlayDrag(e, vc)}
                style={{
                  left: `${xPct}%`,
                  top: `${yPct}%`,
                  width: `${wPct}%`,
                  maxHeight: "50%",
                  opacity,
                  transform: `translate(calc(-50% + ${offsetX.toFixed(1)}px), calc(-50% + ${offsetY.toFixed(1)}px))`,
                }}
                className={`absolute z-10 cursor-move select-none ${
                  isVisSel ? "outline outline-1 outline-dashed outline-[#8dbec7]" : ""
                }`}
              >
                {vc.activePath ? (
                  <img
                    src={convertFileSrc(vc.activePath)}
                    alt={vc.keyword}
                    draggable={false}
                    className="w-full h-full max-h-full object-contain pointer-events-none"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center rounded border border-dashed border-[#5a9ca8]/70 bg-black/75 px-3 py-4 text-center text-[11px] text-[#8dbec7] pointer-events-none">
                    <span className="font-semibold truncate max-w-full">{vc.keyword || "Gambar Manual"}</span>
                    <span className="text-[9px] text-zinc-400">Cari / pilih gambar di panel kanan</span>
                  </div>
                )}
                {isVisSel && (
                  <div
                    onMouseDown={(e) => handleVisualResizeDrag(e, vc)}
                    title="Seret untuk ubah ukuran gambar"
                    className="absolute -bottom-1.5 -right-1.5 h-3 w-3 rounded-full border border-[#0b0d0e] bg-[#8dbec7] cursor-nwse-resize shadow"
                  />
                )}
              </div>
            );
          })}

          {activeTextClips.map((tc) => {
            const isSel = !isPlaying && selectedTextClipId === tc.id;
            const outlineBase = tc.outlineWidth ?? 4;
            const textOutlineW = Math.max(0.4, outlineBase * previewScale);
            const textShadowPx = Math.max(0.4, 2 * previewScale);
            const pillPadX = Math.max(2, 16 * previewScale);
            const pillPadY = Math.max(1.5, 10 * previewScale);
            const xPct = Math.min(95, Math.max(5, tc.xPct));
            const yPct = Math.min(95, Math.max(5, tc.yPct));
            const clampedFontPx = Math.min(96, Math.max(20, Math.round(tc.fontSize))) * previewScale;
            const bgHex = (tc.bgColor || "#000000").replace("#", "");
            const bgAlpha = Math.max(0.1, Math.min(1, tc.bgOpacity ?? 0.72));
            const r = parseInt(bgHex.slice(0, 2) || "00", 16) || 0;
            const g = parseInt(bgHex.slice(2, 4) || "00", 16) || 0;
            const b = parseInt(bgHex.slice(4, 6) || "00", 16) || 0;
            const resolvedBgRgba = `rgba(${r},${g},${b},${bgAlpha.toFixed(2)})`;
            const strokeHex = tc.bgStyle === "outline" ? (tc.bgColor || "#000000") : "#000000";
            const txtShadowStyle =
              tc.bgStyle === "outline"
                ? `${-textOutlineW}px ${-textOutlineW}px 0 ${strokeHex}, ${textOutlineW}px ${-textOutlineW}px 0 ${strokeHex}, ${-textOutlineW}px ${textOutlineW}px 0 ${strokeHex}, ${textOutlineW}px ${textOutlineW}px 0 ${strokeHex}, 0 ${-textOutlineW}px 0 ${strokeHex}, 0 ${textOutlineW}px 0 ${strokeHex}, ${-textOutlineW}px 0 0 ${strokeHex}, ${textOutlineW}px 0 0 ${strokeHex}`
                : tc.bgStyle === "pill"
                ? undefined
                : `${textShadowPx}px ${textShadowPx}px 0 rgba(0,0,0,0.75)`;
            const resolvedFont =
              tc.fontFamily === "Georgia"
                ? "Georgia, serif"
                : tc.fontFamily === "Impact"
                  ? "Impact, Arial Black, sans-serif"
                  : tc.fontFamily === "Courier New"
                    ? "'Courier New', monospace"
                    : tc.fontFamily === "Trebuchet MS"
                      ? "'Trebuchet MS', sans-serif"
                      : tc.fontFamily === "Segoe UI"
                        ? "'Segoe UI', sans-serif"
                        : "Arial, sans-serif";
            const displayText = tc.uppercase ? tc.text.toUpperCase() : tc.text;
            const letterSp = Math.max(0, (tc.letterSpacing ?? 0) * previewScale);
            return (
              <div
                key={tc.id}
                onMouseDown={(e) => handleTextOverlayDrag(e, tc)}
                style={{
                  left: `${xPct}%`,
                  top: `${yPct}%`,
                  transform: "translate(-50%, -50%)",
                  fontFamily: resolvedFont,
                  fontSize: `${Math.max(5, clampedFontPx)}px`,
                  fontWeight: tc.bold === false ? 500 : 800,
                  fontStyle: tc.italic ? "italic" : "normal",
                  letterSpacing: letterSp > 0 ? `${letterSp.toFixed(2)}px` : undefined,
                  lineHeight: 1.15,
                  color: tc.color || "#ffffff",
                  backgroundColor:
                    tc.bgStyle === "pill" ? resolvedBgRgba : undefined,
                  borderRadius:
                    tc.bgStyle === "pill"
                      ? `${Math.max(2, 10 * previewScale).toFixed(1)}px`
                      : undefined,
                  padding:
                    tc.bgStyle === "pill"
                      ? `${pillPadY.toFixed(2)}px ${pillPadX.toFixed(2)}px`
                      : undefined,
                  textShadow: txtShadowStyle,
                }}
                className={`absolute z-[15] cursor-move select-none text-center max-w-[90%] whitespace-pre-wrap break-words ${
                  isSel ? "outline outline-1 outline-dashed outline-emerald-300/80" : ""
                }`}
              >
                {displayText}
                {isSel && (
                  <div
                    onMouseDown={(e) => handleTextResizeDrag(e, tc)}
                    title="Seret naik/turun untuk ubah ukuran teks"
                    className="absolute -bottom-1.5 -right-1.5 h-3 w-3 rounded-full border border-[#0b0d0e] bg-emerald-400 cursor-ns-resize shadow"
                  />
                )}
              </div>
            );
          })}

          {activeSubtitleCue && (() => {
            const isSubSel = !isPlaying && selectedSubtitleId === activeSubtitleCue.id;
            const colorMap: Record<string, string> = {
              yellow: "#ffe500",
              white: "#ffffff",
              cyan: "#00ffff",
              green: "#00ff00",
            };
            const activeColor =
              colorMap[subtitleStyle.color.toLowerCase()] ?? subtitleStyle.color;
            const safeFont = Math.min(48, Math.max(8, subtitleStyle.fontSize));
            const previewFontPx = safeFont * 4.5 * previewScale;
            const safeOutline = Math.min(12, Math.max(0, subtitleStyle.outline));
            const outlinePx =
              subtitleStyle.bgStyle === "shadow"
                ? Math.max(6 * previewScale, safeOutline * 5.0 * previewScale)
                : safeOutline * 5.0 * previewScale;
            const boxPadY = 6 * previewScale;
            const boxPadX = 14 * previewScale;
            const shPx = 3 * previewScale;
            const outlineShadow =
              outlinePx > 0
                ? `${-outlinePx}px ${-outlinePx}px 0 #000, ${outlinePx}px ${-outlinePx}px 0 #000, ${-outlinePx}px ${outlinePx}px 0 #000, ${outlinePx}px ${outlinePx}px 0 #000, 0 ${-outlinePx}px 0 #000, 0 ${outlinePx}px 0 #000, ${-outlinePx}px 0 0 #000, ${outlinePx}px 0 0 #000`
                : "";
            const textShadow =
              subtitleStyle.bgStyle === "outline"
                ? outlineShadow || undefined
                : subtitleStyle.bgStyle === "shadow"
                ? [
                    outlineShadow,
                    `${shPx}px ${shPx}px 0 rgba(0,0,0,0.65)`,
                  ]
                    .filter(Boolean)
                    .join(", ")
                : undefined;

            const words = activeSubtitleCue.words ?? [];
            const activeWordIdx = resolveActiveKaraokeWordIndex(words, currentTime);
            let singleWord = activeSubtitleCue.text;
            if (subtitleStyle.animMode === "single" && words.length > 0) {
              const hit =
                (activeWordIdx >= 0 ? words[activeWordIdx] : null) ??
                words.find((w) => currentTime < w.start) ??
                words[words.length - 1];
              singleWord = hit?.word ?? activeSubtitleCue.text;
            }

            const yPctClamped = Math.min(92, Math.max(10, subtitleStyle.yPct));

            return (
              <div
                onMouseDown={(e) => handleSubtitleOverlayDrag(e, activeSubtitleCue.id)}
                title="Klik & seret naik/turun untuk atur posisi subtitle"
                style={{
                  left: "50%",
                  top: `${yPctClamped}%`,
                  transform: "translate(-50%, -50%)",
                  fontFamily: subtitleStyle.fontFamily,
                  fontSize: `${Math.max(5, previewFontPx)}px`,
                  fontWeight: subtitleStyle.bold ? 700 : 400,
                  lineHeight: 1.15,
                  textShadow,
                  backgroundColor:
                    subtitleStyle.bgStyle === "box" ? "rgba(0,0,0,0.67)" : undefined,
                  padding:
                    subtitleStyle.bgStyle === "box"
                      ? `${boxPadY.toFixed(2)}px ${boxPadX.toFixed(2)}px`
                      : undefined,
                }}
                className={`absolute z-20 cursor-ns-resize select-none text-center max-w-[92%] break-words ${
                  isSubSel ? "outline outline-1 outline-dashed outline-violet-300/75" : ""
                }`}
              >
                {subtitleStyle.animMode === "karaoke" && words.length > 0 ? (
                  <>
                    {words.map((w, wi) => {
                      const isWordActive = wi === activeWordIdx;
                      return (
                        <React.Fragment key={`${activeSubtitleCue.id}-${wi}`}>
                          {wi > 0 ? " " : ""}
                          <span
                            style={{
                              color: isWordActive ? activeColor : "#ffffff",
                            }}
                          >
                            {w.word}
                          </span>
                        </React.Fragment>
                      );
                    })}
                  </>
                ) : subtitleStyle.animMode === "single" ? (
                  <span style={{ color: activeColor }}>{singleWord}</span>
                ) : (
                  <span style={{ color: activeColor }}>
                    {activeSubtitleCue.text}
                  </span>
                )}
              </div>
            );
          })()}

          {safeZoneMode !== "none" && (() => {
            const cfg = SAFE_ZONE_CONFIG[safeZoneMode];
            return (
              <div className="pointer-events-none absolute inset-0 z-10 select-none">
                <div
                  style={{ height: `${cfg.topPct}%` }}
                  className="absolute top-0 left-0 right-0 bg-rose-900/15 border-b border-dashed border-rose-300/35 flex items-end justify-center pb-1"
                >
                  <span className="text-[8px] font-medium tracking-wide uppercase text-rose-200/75">
                    Header / Tab {cfg.label.split(" ")[0]}
                  </span>
                </div>

                <div
                  style={{
                    top: `${cfg.topPct}%`,
                    bottom: `${cfg.bottomPct}%`,
                    right: 0,
                    width: `${cfg.rightPct}%`,
                  }}
                  className="absolute bg-rose-900/15 border-l border-dashed border-rose-300/35 flex flex-col items-center justify-end gap-1.5 pb-2"
                >
                  <span className="h-4 w-4 rounded-full border border-white/35 bg-black/25" />
                  <span className="h-3.5 w-3.5 rounded-full border border-white/35 bg-black/25" />
                  <span className="h-3.5 w-3.5 rounded-full border border-white/35 bg-black/25" />
                  <span className="h-3.5 w-3.5 rounded-full border border-white/35 bg-black/25" />
                </div>

                <div
                  style={{ height: `${cfg.bottomPct}%` }}
                  className="absolute bottom-0 left-0 right-0 bg-rose-900/15 border-t border-dashed border-rose-300/35 flex flex-col justify-end p-2 gap-1"
                >
                  <div className="h-1.5 w-20 rounded bg-white/20" />
                  <div className="h-1.5 w-32 rounded bg-white/15" />
                  <span className="text-[8px] font-medium uppercase tracking-wide text-rose-200/75">
                    Area Caption &amp; Audio
                  </span>
                </div>

                <div
                  style={{
                    top: `${cfg.topPct}%`,
                    bottom: `${cfg.bottomPct}%`,
                    left: "3%",
                    right: `${cfg.rightPct}%`,
                  }}
                  className="absolute border border-dashed border-zinc-300/45 flex items-start justify-start p-1"
                >
                  <span className="rounded bg-black/55 px-1 py-0.5 text-[8px] font-semibold text-zinc-200">
                    SAFE AREA • {cfg.label}
                  </span>
                </div>
              </div>
            );
          })()}

        </div>
      </div>

      <div className="flex items-center gap-3 border-t border-[#26262b] bg-[#161618] px-4 py-2 shrink-0">
        <button
          onClick={() => togglePlayback()}
          disabled={totalDuration <= 0}
          title="Play / Pause (Spasi / K)"
          className="flex h-7 w-7 items-center justify-center rounded-md bg-[#242429] border border-[#32323a] text-zinc-100 hover:bg-[#2e2e36] disabled:opacity-40 transition"
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 ml-0.5" />}
        </button>

        <button
          onClick={() => {
            setIsPlaying(false);
            handleSeek(0);
          }}
          disabled={totalDuration <= 0}
          title="Ulang ke awal"
          className="rounded p-1.5 text-zinc-400 hover:text-white disabled:opacity-40"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <span className="font-mono text-xs text-zinc-300 shrink-0 w-28">
          <span className="text-[#8dbec7]">{formatTimecode(currentTime)}</span> /{" "}
          {formatTimecode(totalDuration)}
        </span>

        <input
          type="range"
          min={0}
          max={totalDuration || 1}
          step={0.05}
          value={Math.min(currentTime, totalDuration || 1)}
          onChange={(e) => handleSeek(parseFloat(e.target.value))}
          disabled={totalDuration <= 0}
          className="flex-1 accent-[#5a9ca8] cursor-pointer"
        />

        <button
          type="button"
          onClick={togglePreviewFullscreen}
          title={isPreviewFullscreen ? "Keluar Layar Penuh Preview (F / Esc)" : "Layar Penuh Preview (F)"}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-[#2c2c32] bg-[#1e1e23] text-zinc-300 hover:text-white hover:border-[#5a9ca8] transition shrink-0"
        >
          {isPreviewFullscreen ? (
            <Minimize className="h-3.5 w-3.5 text-[#8dbec7]" />
          ) : (
            <Maximize className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </section>
  );
};
