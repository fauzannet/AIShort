import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  Cpu,
  Crop,
  Loader2,
  Maximize,
  Maximize2,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Smartphone,
  X,
  Zap,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import {
  getTimelineTotalDuration,
  useEditorStore,
  type SafeZoneMode,
  type TransitionMode,
} from "../store/useEditorStore";
import {
  cancelRenderCache,
  clearRenderCache,
  decodePreviewFrame,
  ensureVideoProxy,
  getNativeAudioClock,
  getPreviewDecoderInfo,
  getRenderCacheStatus,
  prerenderTimelineCache,
  setNativeAudioPlayback,
  stopPreviewDecoders,
  syncNativeAudioScene,
} from "../lib/tauriApi";
import {
  parsePreviewFramePacket,
  WebglPreviewRenderer,
} from "../lib/webglPreviewRenderer";
import { buildCssFilterString } from "../lib/filters";
import { TRANSITION_CATALOG } from "../lib/transitions";
import {
  buildLayerShaderParams,
  IDENTITY_LAYER_SHADER,
  resolvePreviewMediaPath,
  resolveTimelineFrameContext,
  SAFE_ZONE_CONFIG,
} from "../lib/previewTimelineMath";
import {
  ActiveClipStatusPill,
  PreviewStageOverlays,
  PreviewTransportScrubber,
} from "./PreviewStageOverlays";
import type {
  AspectRatioMode,
  PreviewDecoderInfo,
  RenderCacheProgressEvent,
  RenderCacheStatus,
  TextOverlayClip,
  TimelineClip,
  VisualOverlayCue,
} from "../types/editor";

const AUTO_CACHE_STORAGE_KEY = "aishort_auto_smart_cache";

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
    setCurrentTime,
    lockedTracks,
    isGeneratingCut,
    isGeneratingSubtitles,
    isGeneratingVisualSfx,
    isExporting,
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
      setCurrentTime: s.setCurrentTime,
      lockedTracks: s.lockedTracks,
      isGeneratingCut: s.isGeneratingCut,
      isGeneratingSubtitles: s.isGeneratingSubtitles,
      isGeneratingVisualSfx: s.isGeneratingVisualSfx,
      isExporting: s.isExporting,
    }))
  );

  const nativeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const feederARef = useRef<HTMLVideoElement | null>(null);
  const feederBRef = useRef<HTMLVideoElement | null>(null);
  const activeFeederSlotRef = useRef<"A" | "B">("A");
  const feederClipIdRef = useRef<{ A: string | null; B: string | null }>({
    A: null,
    B: null,
  });
  const rustFallbackPathsRef = useRef<Set<string>>(new Set());
  const proxyReqRef = useRef<Set<string>>(new Set());
  const webglRendererRef = useRef<WebglPreviewRenderer | null>(null);
  const slotAReqRef = useRef<{
    inFlight: boolean;
    pending: {
      path: string;
      timeSec: number;
      maxDim: number;
      playing: boolean;
      clipId: string | null;
    } | null;
    lastKey: string;
  }>({ inFlight: false, pending: null, lastKey: "" });
  const slotBReqRef = useRef<{
    inFlight: boolean;
    pending: {
      path: string;
      timeSec: number;
      maxDim: number;
      playing: boolean;
      clipId: string | null;
    } | null;
    lastKey: string;
  }>({ inFlight: false, pending: null, lastKey: "" });
  const nativeSlotClipIdRef = useRef<{ A: string | null; B: string | null }>({
    A: null,
    B: null,
  });
  const nativeActiveDecoderSlotRef = useRef<"A" | "B">("A");
  const previewRootRef = useRef<HTMLElement | null>(null);
  const canvasFrameRef = useRef<HTMLDivElement | null>(null);
  const lastFrameRef = useRef<number>(0);
  const lastClockSyncRef = useRef<number>(0);
  const lastExternalTimeRef = useRef<number>(0);
  const expectedTickTimeRef = useRef<number>(0);
  const wasNativePlayingRef = useRef<boolean>(false);
  const prevGeneratingCutRef = useRef<boolean>(false);
  const stallTimersRef = useRef<{ A: number | null; B: number | null }>({
    A: null,
    B: null,
  });

  const [decoderInfo, setDecoderInfo] = useState<PreviewDecoderInfo | null>(null);
  const [canvasKey, setCanvasKey] = useState(0);
  const [smartCacheStatus, setSmartCacheStatus] = useState<RenderCacheStatus | null>(null);
  const [isPrerenderingCache, setIsPrerenderingCache] = useState(false);
  const [prerenderPercent, setPrerenderPercent] = useState(0);
  const [prerenderMessage, setPrerenderMessage] = useState("");
  const [autoSmartCache, setAutoSmartCache] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(AUTO_CACHE_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [canvasHeight, setCanvasHeight] = useState(400);
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);

  const toggleAutoSmartCache = () => {
    setAutoSmartCache((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTO_CACHE_STORAGE_KEY, next ? "1" : "0");
      } catch {
      }
      return next;
    });
  };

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
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (
        e.key === "Escape" &&
        isPreviewFullscreen &&
        !document.fullscreenElement
      ) {
        setIsPreviewFullscreen(false);
        return;
      }
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f"
      ) {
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

  const rawTargetPath = useMemo(() => {
    if (previewMode === "raw" && activeRawVideo) {
      return activeRawVideo.proxyPath || activeRawVideo.path;
    }
    return "";
  }, [previewMode, activeRawVideo]);

  const usingSmartCachePath =
    previewMode === "timeline" &&
    Boolean(smartCacheStatus?.baseCached && smartCacheStatus.cachedPath)
      ? smartCacheStatus!.cachedPath!
      : null;

  const hasActiveVideoEl =
    (previewMode === "raw" && Boolean(rawTargetPath)) ||
    (previewMode === "timeline" && timelineClips.length > 0);

  useEffect(() => {
    void getPreviewDecoderInfo()
      .then((info) => setDecoderInfo(info))
      .catch(() => {});
  }, [rawVideos.length]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<RenderCacheProgressEvent>("render-cache-progress", (evt) => {
      setPrerenderPercent(Math.round(evt.payload.percent));
      setPrerenderMessage(evt.payload.message || "");
      if (evt.payload.done) {
        setIsPrerenderingCache(false);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    setSmartCacheStatus(null);
    if (
      previewMode !== "timeline" ||
      timelineClips.length === 0 ||
      totalDuration <= 0.1
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void getRenderCacheStatus({
        clips: timelineClips,
        scaleMode,
        aspectRatio,
        targetFps: exportFps,
        transitionMode,
        totalDuration,
      })
        .then((st) => setSmartCacheStatus(st))
        .catch(() => setSmartCacheStatus(null));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [
    previewMode,
    timelineClips,
    scaleMode,
    aspectRatio,
    exportFps,
    transitionMode,
    totalDuration,
  ]);

  const handleTriggerPrerender = async () => {
    if (
      isPrerenderingCache ||
      timelineClips.length === 0 ||
      totalDuration <= 0.1
    ) {
      return;
    }
    setIsPrerenderingCache(true);
    setPrerenderPercent(0);
    setPrerenderMessage("Menyiapkan Smart Pre-render...");
    try {
      const status = await prerenderTimelineCache({
        clips: timelineClips,
        scaleMode,
        aspectRatio,
        targetFps: exportFps,
        transitionMode,
        totalDuration,
      });
      setSmartCacheStatus(status);
    } catch {
      void getRenderCacheStatus({
        clips: timelineClips,
        scaleMode,
        aspectRatio,
        targetFps: exportFps,
        transitionMode,
        totalDuration,
      })
        .then((st) => setSmartCacheStatus(st))
        .catch(() => {});
    } finally {
      setIsPrerenderingCache(false);
    }
  };

  const handleCancelPrerender = async () => {
    try {
      await cancelRenderCache();
    } catch {
    }
  };

  const handleClearSmartCache = async () => {
    try {
      await clearRenderCache();
      setSmartCacheStatus((prev) =>
        prev
          ? {
              ...prev,
              baseCached: false,
              cachedPath: null,
              cachedBytes: 0,
              cachedClipCount: 0,
              totalCacheFiles: 0,
              totalCacheBytes: 0,
            }
          : null
      );
    } catch {
    }
  };

  useEffect(() => {
    const busy =
      isPlaying ||
      isPrerenderingCache ||
      isGeneratingCut ||
      isGeneratingSubtitles ||
      isGeneratingVisualSfx ||
      isExporting;
    if (
      !autoSmartCache ||
      busy ||
      previewMode !== "timeline" ||
      timelineClips.length === 0 ||
      totalDuration <= 0.1 ||
      smartCacheStatus?.baseCached
    ) {
      return;
    }
    const idleTimer = window.setTimeout(() => {
      void handleTriggerPrerender();
    }, 3000);
    return () => window.clearTimeout(idleTimer);
  }, [
    autoSmartCache,
    isPlaying,
    isPrerenderingCache,
    isGeneratingCut,
    isGeneratingSubtitles,
    isGeneratingVisualSfx,
    isExporting,
    previewMode,
    timelineClips,
    scaleMode,
    aspectRatio,
    exportFps,
    transitionMode,
    totalDuration,
    smartCacheStatus?.baseCached,
  ]);

  useEffect(() => {
    const runSync = () => {
      const nativeClips =
        previewMode === "raw"
          ? activeRawVideo
            ? [
                {
                  track: "master",
                  path: activeRawVideo.path,
                  sourceStart: 0,
                  timelineStart: 0,
                  timelineEnd: activeRawVideo.duration,
                  volume: 1,
                  muted: false,
                  fadeIn: 0,
                  fadeOut: 0,
                  speed: 1,
                },
              ]
            : []
          : [
              ...audioClips.map((c) => ({
                track: c.track,
                path: c.path,
                sourceStart: c.sourceStart,
                timelineStart: c.timelineStart,
                timelineEnd: c.timelineEnd,
                volume: c.volume,
                muted: c.muted,
                fadeIn: c.fadeIn ?? 0,
                fadeOut: c.fadeOut ?? 0,
                speed: 1,
              })),
              ...timelineClips
                .filter((vc) => !(vc.muted ?? true) && (vc.volume ?? 1) > 0.01)
                .map((vc) => ({
                  track: "video",
                  path: vc.sourcePath,
                  sourceStart: vc.sourceStart,
                  timelineStart: vc.timelineStart,
                  timelineEnd: vc.timelineEnd,
                  volume: vc.volume ?? 1,
                  muted: false,
                  fadeIn: 0,
                  fadeOut: 0,
                  speed: vc.speed ?? 1,
                })),
            ];

      void syncNativeAudioScene({
        clips: nativeClips,
        masterVolume: masterTrackVolume,
        masterMuted: masterTrackMuted,
        bgmVolume: bgmTrackVolume,
        bgmMuted: bgmTrackMuted,
        sfxVolume: sfxTrackVolume,
        sfxMuted: sfxTrackMuted,
      }).catch(() => {});
    };

    const timer = window.setTimeout(runSync, 55);
    return () => window.clearTimeout(timer);
  }, [
    previewMode,
    activeRawVideo,
    audioClips,
    timelineClips,
    masterTrackVolume,
    masterTrackMuted,
    bgmTrackVolume,
    bgmTrackMuted,
    sfxTrackVolume,
    sfxTrackMuted,
  ]);

  useEffect(() => {
    const pos = Math.max(0, useEditorStore.getState().currentTime);
    lastExternalTimeRef.current = pos;
    expectedTickTimeRef.current = pos;
    void setNativeAudioPlayback(isPlaying, pos, totalDuration).catch(() => {});
  }, [isPlaying, previewMode, totalDuration]);

  useEffect(() => {
    return () => {
      void setNativeAudioPlayback(false, 0, 0).catch(() => {});
    };
  }, []);

  const configRef = useRef({
    previewMode,
    scaleMode,
    transitionMode,
    timelineClips,
    rawVideos,
    rawTargetPath,
    usingSmartCachePath,
    hasActiveVideoEl,
    isPlaying,
    isPreviewFullscreen,
    canvasHeight,
    totalDuration,
  });

  configRef.current = {
    previewMode,
    scaleMode,
    transitionMode,
    timelineClips,
    rawVideos,
    rawTargetPath,
    usingSmartCachePath,
    hasActiveVideoEl,
    isPlaying,
    isPreviewFullscreen,
    canvasHeight,
    totalDuration,
  };

  const renderCanvasAtTimeRef = useRef<(t: number) => void>(() => {});
  const pumpFrameAtTimeRef = useRef<(t: number) => void>(() => {});

  const computeAdaptiveMaxDim = (): number => {
    const cfg = configRef.current;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const target = Math.round(cfg.canvasHeight * dpr);
    return Math.min(720, Math.max(360, target));
  };

  const triggerRustFallbackForPath = (
    mediaPath: string,
    videoId?: string,
    origPath?: string
  ) => {
    if (!mediaPath) return;
    rustFallbackPathsRef.current.add(mediaPath);
    if (videoId && origPath && !proxyReqRef.current.has(videoId)) {
      const existing = configRef.current.rawVideos.find(
        (v) => v.id === videoId
      )?.proxyPath;
      if (!existing) {
        proxyReqRef.current.add(videoId);
        void ensureVideoProxy(videoId, origPath)
          .then((proxyPath) => {
            if (proxyPath) {
              useEditorStore.getState().setVideoProxyPath(videoId, proxyPath);
            }
          })
          .catch(() => {
            proxyReqRef.current.delete(videoId);
          });
      }
    }
    pumpFrameAtTimeRef.current(useEditorStore.getState().currentTime);
  };

  const applyDirectVideoStyle = (
    el: HTMLVideoElement | null,
    clip: TimelineClip | null,
    scale: "crop" | "fit"
  ) => {
    if (!el) return;
    el.style.objectFit = scale === "fit" ? "contain" : "cover";
    if (!clip) {
      el.style.transform = "";
      el.style.filter = "";
      return;
    }
    const zoom = Math.max(1, Math.min(2, clip.zoom ?? 1));
    const panX = Math.max(-1, Math.min(1, clip.panX ?? 0));
    const panY = Math.max(-1, Math.min(1, clip.panY ?? 0));
    const flip = clip.flipH ? -1 : 1;
    const rot = clip.rotation ?? 0;
    const tx = (-panX * 18).toFixed(2);
    const ty = (-panY * 18).toFixed(2);
    el.style.transform = `translate(${tx}%, ${ty}%) scale(${(zoom * flip).toFixed(3)}, ${zoom.toFixed(3)}) rotate(${rot}deg)`;
    el.style.filter =
      buildCssFilterString(clip.colorPreset ?? "none", clip.filterIntensity ?? 1) ?? "";
  };

  const syncSurfaceVisibility = (
    useRustForActive = false,
    useWebglForTransition = false,
    cssCrossfadeProgress = 0
  ) => {
    const canvas = nativeCanvasRef.current;
    const vidA = feederARef.current;
    const vidB = feederBRef.current;
    const renderer = webglRendererRef.current;
    const actSlot = activeFeederSlotRef.current;
    const activeEl = actSlot === "A" ? vidA : vidB;
    const standbyEl = actSlot === "A" ? vidB : vidA;

    const showCanvas =
      Boolean(renderer) &&
      (useRustForActive
        ? Boolean(renderer!.hasActiveFrame())
        : useWebglForTransition &&
          renderer!.isWebGL2() &&
          renderer!.hasActiveFrame());

    if (canvas) {
      canvas.style.opacity = showCanvas ? "1" : "0";
      canvas.style.pointerEvents = showCanvas ? "auto" : "none";
    }
    if (activeEl) {
      activeEl.style.zIndex = "1";
      activeEl.style.pointerEvents = showCanvas ? "none" : "auto";
      if (useRustForActive) {
        activeEl.style.opacity = "0";
      } else if (showCanvas) {
        activeEl.style.opacity = "0.002";
      } else if (cssCrossfadeProgress > 0.001) {
        activeEl.style.opacity = String(
          Math.max(0, Math.min(1, 1 - cssCrossfadeProgress))
        );
      } else {
        activeEl.style.opacity = "1";
      }
    }
    if (standbyEl) {
      standbyEl.style.zIndex = cssCrossfadeProgress > 0.001 && !showCanvas ? "1" : "0";
      standbyEl.style.pointerEvents = "none";
      if (useRustForActive) {
        standbyEl.style.opacity = "0";
      } else if (!showCanvas && cssCrossfadeProgress > 0.001) {
        standbyEl.style.opacity = String(
          Math.max(0, Math.min(1, cssCrossfadeProgress))
        );
      } else {
        standbyEl.style.opacity = "0.002";
      }
    }
  };

  const clearFeederStallTimer = (slot: "A" | "B") => {
    const id = stallTimersRef.current[slot];
    if (id !== null) {
      window.clearTimeout(id);
      stallTimersRef.current[slot] = null;
    }
  };

  const scheduleFeederStallWatchdog = (
    el: HTMLVideoElement,
    mediaPath: string,
    slot: "A" | "B"
  ) => {
    clearFeederStallTimer(slot);
    stallTimersRef.current[slot] = window.setTimeout(() => {
      stallTimersRef.current[slot] = null;
      if (el.getAttribute("data-src") !== mediaPath) return;
      if (el.readyState >= 2 && el.videoWidth >= 2 && el.videoHeight >= 2) {
        uploadFeederAndRender(el);
        return;
      }
      if (el.getAttribute("data-cors-retried") !== "1" && el.crossOrigin) {
        el.setAttribute("data-cors-retried", "1");
        el.removeAttribute("crossorigin");
        el.src = convertFileSrc(mediaPath);
        el.load();
        scheduleFeederStallWatchdog(el, mediaPath, slot);
        syncSurfaceVisibility(false, false, 0);
        return;
      }
      const match = configRef.current.rawVideos.find(
        (v) => v.path === mediaPath || v.proxyPath === mediaPath
      );
      triggerRustFallbackForPath(mediaPath, match?.id, match?.path);
    }, 750);
  };

  const syncFeederElement = (
    el: HTMLVideoElement,
    mediaPath: string,
    seekSec: number,
    speed: number,
    shouldPlay: boolean,
    uploadSlot: "A" | "B"
  ) => {
    const clampedSpeed = Math.max(0.5, Math.min(2, speed || 1));
    if (Math.abs(el.playbackRate - clampedSpeed) > 0.01) {
      el.playbackRate = clampedSpeed;
    }
    const safeSeek = Math.max(0, seekSec);
    el.setAttribute("data-target-seek", String(safeSeek));
    el.setAttribute("data-should-play", shouldPlay ? "1" : "0");
    el.setAttribute("data-upload-slot", uploadSlot);

    if (el.getAttribute("data-src") !== mediaPath) {
      el.setAttribute("data-src", mediaPath);
      el.setAttribute("data-cors-retried", "0");
      el.crossOrigin = "anonymous";
      el.src = convertFileSrc(mediaPath);
      el.load();
      scheduleFeederStallWatchdog(el, mediaPath, uploadSlot);
      return;
    }

    if (el.readyState >= 1) {
      const target =
        Number.isFinite(el.duration) && el.duration > 0.08
          ? Math.min(safeSeek, el.duration - 0.04)
          : safeSeek;
      const drift = Math.abs(el.currentTime - target);
      const maxDrift = shouldPlay ? 0.24 : 0.035;
      if (!el.seeking && drift > maxDrift) {
        el.currentTime = target;
      }
      if (shouldPlay) {
        if (el.paused && el.readyState >= 2) {
          void el.play().catch(() => {});
        }
      } else if (!el.paused) {
        el.pause();
      }
    }
  };

  const uploadFeederAndRender = (el: HTMLVideoElement) => {
    const slotAttr = el.getAttribute("data-upload-slot");
    const slot: "A" | "B" = slotAttr === "B" ? "B" : "A";
    if (el.readyState >= 2 && el.videoWidth >= 2 && el.videoHeight >= 2) {
      clearFeederStallTimer(slot);
    }
    const cfg = configRef.current;
    const curT = useEditorStore.getState().currentTime;
    const inTransition =
      cfg.previewMode === "timeline" &&
      !cfg.usingSmartCachePath &&
      resolveTimelineFrameContext(cfg.timelineClips, cfg.transitionMode, curT)
        .boundaryTransition.progress > 0;
    if (!inTransition) {
      syncSurfaceVisibility(false, false, 0);
      return;
    }
    const renderer = webglRendererRef.current;
    if (!renderer || renderer.isContextLost() || !renderer.isWebGL2()) {
      syncSurfaceVisibility(false, false, 0);
      return;
    }
    const status = renderer.uploadVideoElement(slot, el);
    if (status === "ok") {
      renderCanvasAtTimeRef.current(curT);
      syncSurfaceVisibility(false, true, 0);
    } else {
      syncSurfaceVisibility(false, false, 0);
    }
  };

  const handleFeederLoadedMetadata = (el: HTMLVideoElement) => {
    const loadedPath = el.getAttribute("data-src") ?? "";
    if (!loadedPath) return;
    const slotAttr = el.getAttribute("data-upload-slot");
    const slot: "A" | "B" = slotAttr === "B" ? "B" : "A";
    if (el.videoWidth < 2 || el.videoHeight < 2) {
      clearFeederStallTimer(slot);
      const match = configRef.current.rawVideos.find(
        (v) => v.path === loadedPath || v.proxyPath === loadedPath
      );
      triggerRustFallbackForPath(loadedPath, match?.id, match?.path);
      return;
    }
    const savedSeek = Number(el.getAttribute("data-target-seek") ?? "0");
    const shouldPlay =
      el.getAttribute("data-should-play") === "1" &&
      useEditorStore.getState().isPlaying;
    const rawTarget =
      Number.isFinite(el.duration) && el.duration > 0.08
        ? Math.min(Math.max(0, savedSeek), el.duration - 0.04)
        : Math.max(0, savedSeek);
    const target =
      !shouldPlay && rawTarget < 0.02 && Number.isFinite(el.duration) && el.duration > 0.1
        ? 0.02
        : rawTarget;
    if (!el.seeking && Math.abs(el.currentTime - target) > 0.015) {
      el.currentTime = target;
    }
    if (shouldPlay) {
      void el.play().catch(() => {});
    }
    if (el.readyState >= 2) {
      uploadFeederAndRender(el);
    }
  };

  const handleFeederError = (el: HTMLVideoElement) => {
    const loadedPath = el.getAttribute("data-src") ?? "";
    if (!loadedPath) return;
    const slotAttr = el.getAttribute("data-upload-slot");
    const slot: "A" | "B" = slotAttr === "B" ? "B" : "A";
    if (el.getAttribute("data-cors-retried") !== "1" && el.crossOrigin) {
      el.setAttribute("data-cors-retried", "1");
      el.removeAttribute("crossorigin");
      el.src = convertFileSrc(loadedPath);
      el.load();
      scheduleFeederStallWatchdog(el, loadedPath, slot);
      syncSurfaceVisibility(false);
      return;
    }
    clearFeederStallTimer(slot);
    const match = configRef.current.rawVideos.find(
      (v) => v.path === loadedPath || v.proxyPath === loadedPath
    );
    triggerRustFallbackForPath(loadedPath, match?.id, match?.path);
  };

  const tryPromoteNativeSlotBToA = (curActive: TimelineClip | null) => {
    const renderer = webglRendererRef.current;
    const cfg = configRef.current;
    if (!renderer || cfg.previewMode !== "timeline" || cfg.usingSmartCachePath)
      return;
    if (!curActive) return;
    if (
      nativeSlotClipIdRef.current.A !== curActive.id &&
      nativeSlotClipIdRef.current.B === curActive.id
    ) {
      if (renderer.promoteBToA()) {
        nativeSlotClipIdRef.current = { A: curActive.id, B: null };
        nativeActiveDecoderSlotRef.current =
          nativeActiveDecoderSlotRef.current === "A" ? "B" : "A";
        slotAReqRef.current.lastKey = slotBReqRef.current.lastKey;
        slotAReqRef.current.pending = null;
        slotBReqRef.current.lastKey = "";
        slotBReqRef.current.pending = null;
      }
    }
  };

  const renderCanvasAtTime = (t: number) => {
    const renderer = webglRendererRef.current;
    const cfg = configRef.current;
    if (!renderer) return;
    if (cfg.previewMode === "timeline" && cfg.usingSmartCachePath) {
      renderer.render("fit", IDENTITY_LAYER_SHADER, null, {
        id: "cut",
        progress: 0,
      });
      return;
    }
    if (cfg.previewMode === "raw") {
      renderer.render(cfg.scaleMode, IDENTITY_LAYER_SHADER, null, {
        id: "cut",
        progress: 0,
      });
      return;
    }
    const ctx = resolveTimelineFrameContext(
      cfg.timelineClips,
      cfg.transitionMode,
      t
    );
    tryPromoteNativeSlotBToA(ctx.activeClip);
    const layerA = buildLayerShaderParams(ctx.activeClip);
    const showTrans =
      Boolean(ctx.nextClip) && ctx.boundaryTransition.progress > 0;
    const layerB = showTrans ? buildLayerShaderParams(ctx.nextClip) : null;
    renderer.render(
      cfg.scaleMode,
      layerA,
      layerB,
      showTrans ? ctx.boundaryTransition : { id: "cut", progress: 0 }
    );
  };

  const pumpSlotFrame = (
    slot: "A" | "B",
    path: string,
    timeSec: number,
    maxDim: number,
    playing: boolean,
    clipId: string | null
  ) => {
    const reqState = slot === "A" ? slotAReqRef.current : slotBReqRef.current;
    const bucket = Math.round(Math.max(0, timeSec) * 30);
    const key = `${clipId ?? "raw"}|${path}|${maxDim}|${bucket}`;
    if (reqState.lastKey === key && !reqState.inFlight) {
      renderCanvasAtTime(useEditorStore.getState().currentTime);
      return;
    }
    if (reqState.inFlight) {
      reqState.pending = { path, timeSec, maxDim, playing, clipId };
      return;
    }
    reqState.inFlight = true;
    reqState.lastKey = key;

    const decoderSlot: "A" | "B" =
      slot === "A"
        ? nativeActiveDecoderSlotRef.current
        : nativeActiveDecoderSlotRef.current === "A"
          ? "B"
          : "A";

    void decodePreviewFrame(
      path,
      Math.max(0, timeSec),
      maxDim,
      playing,
      decoderSlot
    )
      .then((buf) => {
        const renderer = webglRendererRef.current;
        const cfg = configRef.current;
        if (!renderer) return;
        const curT = useEditorStore.getState().currentTime;
        if (cfg.previewMode === "timeline" && !cfg.usingSmartCachePath) {
          const ctx = resolveTimelineFrameContext(
            cfg.timelineClips,
            cfg.transitionMode,
            curT
          );
          const expectedClipId =
            slot === "A" ? ctx.activeClip?.id ?? null : ctx.nextClip?.id ?? null;
          if (clipId !== expectedClipId) {
            return;
          }
        }
        const pkt = parsePreviewFramePacket(buf);
        if (pkt) {
          renderer.uploadFrame(slot, pkt);
          if (slot === "A") {
            nativeSlotClipIdRef.current.A = clipId;
          } else {
            nativeSlotClipIdRef.current.B = clipId;
          }
          renderCanvasAtTime(curT);
          syncSurfaceVisibility(true);
        }
      })
      .catch(() => {})
      .finally(() => {
        reqState.inFlight = false;
        const nextReq = reqState.pending;
        reqState.pending = null;
        if (nextReq && webglRendererRef.current) {
          pumpSlotFrame(
            slot,
            nextReq.path,
            nextReq.timeSec,
            nextReq.maxDim,
            nextReq.playing,
            nextReq.clipId
          );
        }
      });
  };

  const pumpFrameAtTime = (t: number) => {
    const cfg = configRef.current;
    const renderer = webglRendererRef.current;
    if (!cfg.hasActiveVideoEl || !renderer) return;
    const maxDim = computeAdaptiveMaxDim();
    const vidA = feederARef.current;
    const vidB = feederBRef.current;

    if (cfg.previewMode === "raw" && cfg.rawTargetPath) {
      renderer.clearSlot("B");
      nativeSlotClipIdRef.current.B = null;
      if (rustFallbackPathsRef.current.has(cfg.rawTargetPath) || !vidA) {
        vidA?.pause();
        vidB?.pause();
        syncSurfaceVisibility(true);
        pumpSlotFrame("A", cfg.rawTargetPath, t, maxDim, cfg.isPlaying, null);
        return;
      }
      vidB?.pause();
      activeFeederSlotRef.current = "A";
      feederClipIdRef.current = { A: "__raw__", B: null };
      applyDirectVideoStyle(vidA, null, cfg.scaleMode);
      syncFeederElement(vidA, cfg.rawTargetPath, t, 1, cfg.isPlaying, "A");
      syncSurfaceVisibility(false, false, 0);
      return;
    }

    if (cfg.previewMode === "timeline" && cfg.usingSmartCachePath) {
      renderer.clearSlot("B");
      nativeSlotClipIdRef.current.B = null;
      slotBReqRef.current.lastKey = "";
      if (rustFallbackPathsRef.current.has(cfg.usingSmartCachePath) || !vidA) {
        vidA?.pause();
        vidB?.pause();
        syncSurfaceVisibility(true, false, 0);
        pumpSlotFrame(
          "A",
          cfg.usingSmartCachePath,
          t,
          maxDim,
          cfg.isPlaying,
          "__smart_cache__"
        );
        return;
      }
      vidB?.pause();
      activeFeederSlotRef.current = "A";
      feederClipIdRef.current = { A: "__smart_cache__", B: null };
      applyDirectVideoStyle(vidA, null, "fit");
      syncFeederElement(
        vidA,
        cfg.usingSmartCachePath,
        t,
        1,
        cfg.isPlaying,
        "A"
      );
      syncSurfaceVisibility(false, false, 0);
      return;
    }

    if (cfg.previewMode === "timeline") {
      const ctx = resolveTimelineFrameContext(
        cfg.timelineClips,
        cfg.transitionMode,
        t
      );
      if (!ctx.activeClip) return;

      const curSlot = activeFeederSlotRef.current;
      const otherSlot: "A" | "B" = curSlot === "A" ? "B" : "A";
      if (
        feederClipIdRef.current[curSlot] !== ctx.activeClip.id &&
        feederClipIdRef.current[otherSlot] === ctx.activeClip.id
      ) {
        activeFeederSlotRef.current = otherSlot;
        renderer.promoteBToA();
        nativeSlotClipIdRef.current = { A: ctx.activeClip.id, B: null };
      }
      tryPromoteNativeSlotBToA(ctx.activeClip);

      const actSlot = activeFeederSlotRef.current;
      const stdSlot: "A" | "B" = actSlot === "A" ? "B" : "A";
      const activeEl = actSlot === "A" ? vidA : vidB;
      const standbyEl = actSlot === "A" ? vidB : vidA;

      const spd = ctx.activeClip.speed ?? 1;
      const offsetA =
        ctx.activeClip.sourceStart +
        Math.max(
          0,
          Math.min(ctx.activeClip.duration, t - ctx.activeClip.timelineStart)
        ) *
          spd;
      const pathA = resolvePreviewMediaPath(
        ctx.activeClip.videoId,
        ctx.activeClip.sourcePath,
        cfg.rawVideos
      );

      const inTransition =
        Boolean(ctx.nextClip) && ctx.boundaryTransition.progress > 0;
      let slotARust = false;
      let uploadedAOk = false;
      if (rustFallbackPathsRef.current.has(pathA) || !activeEl) {
        slotARust = true;
        activeEl?.pause();
        syncSurfaceVisibility(true, false, 0);
        pumpSlotFrame(
          "A",
          pathA,
          offsetA,
          maxDim,
          cfg.isPlaying,
          ctx.activeClip.id
        );
      } else {
        feederClipIdRef.current[actSlot] = ctx.activeClip.id;
        const pastClipEnd = t >= ctx.activeClip.timelineEnd;
        applyDirectVideoStyle(activeEl, ctx.activeClip, cfg.scaleMode);
        syncFeederElement(
          activeEl,
          pathA,
          offsetA,
          spd,
          cfg.isPlaying && !pastClipEnd,
          "A"
        );
        if (inTransition && renderer.isWebGL2() && !renderer.isContextLost()) {
          const resA = renderer.uploadVideoElement("A", activeEl);
          if (resA === "ok") {
            uploadedAOk = true;
            nativeSlotClipIdRef.current.A = ctx.activeClip.id;
          }
        }
      }

      const rem = ctx.activeClip.timelineEnd - t;
      const prewarmWindow = Math.max(0.8, ctx.nextBoundaryMeta.dur + 0.35);
      let uploadedBOk = false;
      if (ctx.nextClip && rem <= prewarmWindow) {
        const nextSpd = ctx.nextClip.speed ?? 1;
        const rawOffsetB =
          ctx.nextClip.sourceStart -
          Math.min(Math.max(0, rem), ctx.nextBoundaryMeta.preRollTimeline) *
            nextSpd;
        const offsetB = Math.max(0, rawOffsetB);
        const pathB = resolvePreviewMediaPath(
          ctx.nextClip.videoId,
          ctx.nextClip.sourcePath,
          cfg.rawVideos
        );

        if (rustFallbackPathsRef.current.has(pathB) || !standbyEl) {
          standbyEl?.pause();
          pumpSlotFrame(
            "B",
            pathB,
            offsetB,
            maxDim,
            cfg.isPlaying,
            ctx.nextClip.id
          );
        } else {
          feederClipIdRef.current[stdSlot] = ctx.nextClip.id;
          applyDirectVideoStyle(standbyEl, ctx.nextClip, cfg.scaleMode);
          const wakeWindow =
            ctx.nextBoundaryMeta.preRollTimeline > 0
              ? ctx.nextBoundaryMeta.preRollTimeline + 0.025
              : 0.04;
          const wakeStandby = cfg.isPlaying && rem >= 0 && rem <= wakeWindow;
          syncFeederElement(
            standbyEl,
            pathB,
            offsetB,
            nextSpd,
            wakeStandby,
            "B"
          );
          if (inTransition && renderer.isWebGL2() && !renderer.isContextLost()) {
            const resB = renderer.uploadVideoElement("B", standbyEl);
            if (resB === "ok") {
              uploadedBOk = true;
              nativeSlotClipIdRef.current.B = ctx.nextClip.id;
            }
          }
        }
      } else {
        standbyEl?.pause();
        renderer.clearSlot("B");
        nativeSlotClipIdRef.current.B = null;
        slotBReqRef.current.lastKey = "";
      }

      const useWebglTrans =
        !slotARust && inTransition && uploadedAOk && uploadedBOk;
      if (slotARust || useWebglTrans) {
        renderCanvasAtTime(t);
      }
      const cssFadeP =
        !slotARust && inTransition && !useWebglTrans
          ? ctx.boundaryTransition.progress
          : 0;
      syncSurfaceVisibility(slotARust, useWebglTrans, cssFadeP);
    }
  };

  renderCanvasAtTimeRef.current = renderCanvasAtTime;
  pumpFrameAtTimeRef.current = pumpFrameAtTime;

  useEffect(() => {
    const canvas = nativeCanvasRef.current;
    if (!canvas || !hasActiveVideoEl) {
      webglRendererRef.current?.dispose();
      webglRendererRef.current = null;
      nativeSlotClipIdRef.current = { A: null, B: null };
      nativeActiveDecoderSlotRef.current = "A";
      clearFeederStallTimer("A");
      clearFeederStallTimer("B");
      return;
    }
    const renderer = new WebglPreviewRenderer(canvas, {
      onContextLost: () => {
        syncSurfaceVisibility(false);
      },
      onContextRestored: () => {
        slotAReqRef.current.lastKey = "";
        slotBReqRef.current.lastKey = "";
        pumpFrameAtTimeRef.current(useEditorStore.getState().currentTime);
      },
    });
    webglRendererRef.current = renderer;
    slotAReqRef.current.lastKey = "";
    slotBReqRef.current.lastKey = "";
    nativeSlotClipIdRef.current = { A: null, B: null };
    nativeActiveDecoderSlotRef.current = "A";
    const curT = useEditorStore.getState().currentTime;
    pumpFrameAtTimeRef.current(curT);
    return () => {
      clearFeederStallTimer("A");
      clearFeederStallTimer("B");
      renderer.dispose();
      if (webglRendererRef.current === renderer) {
        webglRendererRef.current = null;
      }
      nativeSlotClipIdRef.current = { A: null, B: null };
      void stopPreviewDecoders().catch(() => {});
    };
  }, [hasActiveVideoEl, canvasKey]);

  useEffect(() => {
    if (prevGeneratingCutRef.current && !isGeneratingCut && hasActiveVideoEl) {
      rustFallbackPathsRef.current.clear();
      slotAReqRef.current.lastKey = "";
      slotBReqRef.current.lastKey = "";
      const r = webglRendererRef.current;
      if (!r || r.isContextLost() || !r.isWebGL2()) {
        setCanvasKey((k) => k + 1);
      } else {
        pumpFrameAtTimeRef.current(useEditorStore.getState().currentTime);
      }
    }
    prevGeneratingCutRef.current = isGeneratingCut;
  }, [isGeneratingCut, hasActiveVideoEl]);

  useEffect(() => {
    if (isPlaying) {
      wasNativePlayingRef.current = true;
    } else {
      feederARef.current?.pause();
      feederBRef.current?.pause();
      if (wasNativePlayingRef.current) {
        wasNativePlayingRef.current = false;
        void stopPreviewDecoders().catch(() => {});
      }
    }
  }, [isPlaying]);

  useEffect(() => {
    const unsub = useEditorStore.subscribe((state, prev) => {
      if (state.currentTime !== prev.currentTime) {
        pumpFrameAtTimeRef.current(state.currentTime);
        if (state.isPlaying) {
          if (Math.abs(state.currentTime - expectedTickTimeRef.current) > 0.14) {
            expectedTickTimeRef.current = state.currentTime;
            lastExternalTimeRef.current = state.currentTime;
            void setNativeAudioPlayback(
              true,
              state.currentTime,
              configRef.current.totalDuration
            ).catch(() => {});
          }
        } else if (
          Math.abs(state.currentTime - lastExternalTimeRef.current) > 0.02
        ) {
          lastExternalTimeRef.current = state.currentTime;
          expectedTickTimeRef.current = state.currentTime;
          void setNativeAudioPlayback(
            false,
            state.currentTime,
            configRef.current.totalDuration
          ).catch(() => {});
        }
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    const curT = useEditorStore.getState().currentTime;
    pumpFrameAtTimeRef.current(curT);
  }, [
    hasActiveVideoEl,
    previewMode,
    rawTargetPath,
    usingSmartCachePath,
    timelineClips,
    scaleMode,
    aspectRatio,
    transitionMode,
    isPlaying,
    isPreviewFullscreen,
    canvasHeight,
    rawVideos,
  ]);

  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    let alive = true;
    lastFrameRef.current = performance.now();
    lastClockSyncRef.current = performance.now();

    const tick = (now: number) => {
      if (!alive) return;
      const dt = Math.min(0.1, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;

      const state = useEditorStore.getState();
      const nextTime = state.currentTime + dt;

      if (totalDuration > 0 && nextTime >= totalDuration) {
        expectedTickTimeRef.current = totalDuration;
        state.setCurrentTime(totalDuration);
        state.setIsPlaying(false);
        return;
      }

      expectedTickTimeRef.current = nextTime;
      state.setCurrentTime(nextTime);

      if (now - lastClockSyncRef.current >= 140) {
        lastClockSyncRef.current = now;
        void getNativeAudioClock()
          .then((clk) => {
            if (!alive || !clk.audioDeviceReady || !clk.playing) return;
            const cur = useEditorStore.getState();
            if (!cur.isPlaying) return;
            const drift = clk.positionSec - cur.currentTime;
            if (Math.abs(drift) > 0.045 && Math.abs(drift) < 0.6) {
              const corrected = Math.max(
                0,
                Math.min(totalDuration, cur.currentTime + drift * 0.5)
              );
              expectedTickTimeRef.current = corrected;
              cur.setCurrentTime(corrected);
            }
          })
          .catch(() => {});
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
    };
  }, [isPlaying, totalDuration]);

  const handleSeek = (val: number) => {
    const clamped = Math.max(0, Math.min(totalDuration, val));
    lastExternalTimeRef.current = clamped;
    expectedTickTimeRef.current = clamped;
    setCurrentTime(clamped);
    void setNativeAudioPlayback(isPlaying, clamped, totalDuration).catch(
      () => {}
    );
  };

  const handleTextOverlayDrag = (e: React.MouseEvent, tc: TextOverlayClip) => {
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
          const xPct = Math.max(
            8,
            Math.min(92, ((latestEvt.clientX - rect.left) / rect.width) * 100)
          );
          const yPct = Math.max(
            8,
            Math.min(92, ((latestEvt.clientY - rect.top) / rect.height) * 100)
          );
          updateTextClip(
            tc.id,
            {
              xPct: Math.round(xPct * 10) / 10,
              yPct: Math.round(yPct * 10) / 10,
            },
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
          const xPct = Math.max(
            10,
            Math.min(90, ((latestEvt.clientX - rect.left) / rect.width) * 100)
          );
          const yPct = Math.max(
            10,
            Math.min(85, ((latestEvt.clientY - rect.top) / rect.height) * 100)
          );
          updateVisualCue(
            vc.id,
            {
              xPct: Math.round(xPct * 10) / 10,
              yPct: Math.round(yPct * 10) / 10,
            },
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
      const dxPct =
        ((moveEvt.clientX - startX) / Math.max(120, rect.width)) * 180;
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

  const handleVisualCropEdgeDrag = (
    e: React.MouseEvent,
    vc: VisualOverlayCue,
    edge: "top" | "bottom" | "left" | "right"
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedVisualId(vc.id);
    if (lockedTracks.visual) return;
    pushUndoSnapshot();
    const box = (e.currentTarget.parentElement as HTMLElement | null)?.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const refW = Math.max(80, box?.width ?? 220);
    const refH = Math.max(80, box?.height ?? 220);
    const baseTop = vc.cropTop ?? 0;
    const baseBottom = vc.cropBottom ?? 0;
    const baseLeft = vc.cropLeft ?? 0;
    const baseRight = vc.cropRight ?? 0;

    const onMove = (moveEvt: MouseEvent) => {
      if (edge === "left") {
        const deltaPct = ((moveEvt.clientX - startX) / refW) * 100;
        const maxVal = Math.min(45, 85 - baseRight);
        const next = Math.round(Math.max(0, Math.min(maxVal, baseLeft + deltaPct)));
        updateVisualCue(vc.id, { cropLeft: next }, false);
      } else if (edge === "right") {
        const deltaPct = ((startX - moveEvt.clientX) / refW) * 100;
        const maxVal = Math.min(45, 85 - baseLeft);
        const next = Math.round(Math.max(0, Math.min(maxVal, baseRight + deltaPct)));
        updateVisualCue(vc.id, { cropRight: next }, false);
      } else if (edge === "top") {
        const deltaPct = ((moveEvt.clientY - startY) / refH) * 100;
        const maxVal = Math.min(45, 85 - baseBottom);
        const next = Math.round(Math.max(0, Math.min(maxVal, baseTop + deltaPct)));
        updateVisualCue(vc.id, { cropTop: next }, false);
      } else {
        const deltaPct = ((startY - moveEvt.clientY) / refH) * 100;
        const maxVal = Math.min(45, 85 - baseTop);
        const next = Math.round(Math.max(0, Math.min(maxVal, baseBottom + deltaPct)));
        updateVisualCue(vc.id, { cropBottom: next }, false);
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleTextResizeDrag = (e: React.MouseEvent, tc: TextOverlayClip) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedTextClipId(tc.id);
    if (lockedTracks.text) return;
    pushUndoSnapshot();
    const startY = e.clientY;
    const startSize = tc.fontSize;

    const onMove = (moveEvt: MouseEvent) => {
      const dy = moveEvt.clientY - startY;
      const nextSize = Math.round(
        Math.max(20, Math.min(96, startSize + dy * 0.35))
      );
      updateTextClip(tc.id, { fontSize: nextSize }, false);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleSubtitleOverlayDrag = (e: React.MouseEvent, cueId: string) => {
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
            Math.max(
              10,
              Math.min(
                92,
                ((latestEvt.clientY - rect.top) / rect.height) * 100
              )
            )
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
                onChange={(e) =>
                  setAspectRatio(e.target.value as AspectRatioMode)
                }
                title="Rasio Kanvas & Export Video"
                className="rounded border border-[#2c2c32] bg-[#1e1e22] px-1.5 py-0.5 text-[10px] font-semibold text-[#8dbec7] focus:outline-none cursor-pointer shrink-0"
              >
                <option value="9:16" className="bg-[#1b1b1e]">
                  9:16
                </option>
                <option value="4:5" className="bg-[#1b1b1e]">
                  4:5
                </option>
                <option value="1:1" className="bg-[#1b1b1e]">
                  1:1
                </option>
                <option value="16:9" className="bg-[#1b1b1e]">
                  16:9
                </option>
              </select>
              <ActiveClipStatusPill />
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center rounded-md border border-[#2c2c32] bg-[#1e1e22] px-1.5 py-0.5">
            <select
              value={transitionMode}
              onChange={(e) =>
                setTransitionMode(e.target.value as TransitionMode)
              }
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

          <div
            title={
              decoderInfo?.hardwareAccelerated
                ? `WebGL2 Zero-Copy 60fps + Hardware Fallback (${decoderInfo.backend.toUpperCase()}) + Native Rust Audio`
                : "WebGL2 Zero-Copy 60fps + Native Rust Audio"
            }
            className="inline-flex items-center gap-1 rounded-md border border-[#2c3c42] bg-[#172126] px-1.5 py-0.5 text-[10px] font-medium text-[#8dbec7] whitespace-nowrap"
          >
            <Cpu className="h-2.5 w-2.5 shrink-0" />
            <span>
              {decoderInfo?.hardwareAccelerated
                ? `HW ${decoderInfo.backend.toUpperCase()}`
                : "Native"}
            </span>
          </div>

          {previewMode === "timeline" && timelineClips.length > 0 && (
            <div className="flex items-center rounded-md border border-[#2c2c32] bg-[#1e1e22] p-0.5 gap-0.5">
              <button
                type="button"
                onClick={() => {
                  if (isPrerenderingCache) {
                    void handleCancelPrerender();
                  } else if (smartCacheStatus?.baseCached) {
                    void handleClearSmartCache();
                  } else {
                    void handleTriggerPrerender();
                  }
                }}
                title={
                  isPrerenderingCache
                    ? `${prerenderMessage || "Pre-render berjalan..."} — Klik untuk membatalkan`
                    : smartCacheStatus?.baseCached
                      ? `Smart Render Cache aktif (${smartCacheStatus.cachedClipCount}/${smartCacheStatus.totalClipCount} klip). Klik untuk bersihkan cache.`
                      : `Smart Pre-render per-klip (${smartCacheStatus?.cachedClipCount ?? 0}/${timelineClips.length} segmen tersimpan). Klip yang tidak berubah langsung reuse.`
                }
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition ${
                  smartCacheStatus?.baseCached
                    ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                    : isPrerenderingCache
                      ? "bg-amber-500/20 text-amber-300 hover:bg-rose-500/25 hover:text-rose-300"
                      : "text-zinc-300 hover:bg-[#2c2c34] hover:text-[#8dbec7]"
                }`}
              >
                {isPrerenderingCache ? (
                  <>
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    <span className="font-mono">{prerenderPercent}%</span>
                    <X className="h-2.5 w-2.5" />
                  </>
                ) : smartCacheStatus?.baseCached ? (
                  <>
                    <CheckCircle2 className="h-2.5 w-2.5" />
                    <span>Cache Siap</span>
                  </>
                ) : (
                  <>
                    <Zap className="h-2.5 w-2.5" />
                    <span>
                      {smartCacheStatus && smartCacheStatus.cachedClipCount > 0
                        ? `Cache ${smartCacheStatus.cachedClipCount}/${smartCacheStatus.totalClipCount}`
                        : "Pre-render"}
                    </span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={toggleAutoSmartCache}
                title={
                  autoSmartCache
                    ? "Auto Pre-render Idle AKTIF (otomatis pre-render 3 detik setelah berhenti edit)"
                    : "Aktifkan Auto Pre-render otomatis saat idle"
                }
                className={`rounded px-1.5 py-0.5 text-[9px] font-semibold transition ${
                  autoSmartCache
                    ? "bg-[#2b4248] text-[#8dbec7]"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                Auto
              </button>
            </div>
          )}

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
            if (e.target === e.currentTarget) {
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
              <video
                ref={feederARef}
                muted
                playsInline
                preload="auto"
                crossOrigin="anonymous"
                onClick={() => clearTimelineSelection()}
                onLoadedMetadata={(e) =>
                  handleFeederLoadedMetadata(e.currentTarget)
                }
                onLoadedData={(e) => uploadFeederAndRender(e.currentTarget)}
                onSeeked={(e) => uploadFeederAndRender(e.currentTarget)}
                onCanPlay={(e) => uploadFeederAndRender(e.currentTarget)}
                onError={(e) => handleFeederError(e.currentTarget)}
                className="absolute inset-0 z-[1] h-full w-full"
              />
              <video
                ref={feederBRef}
                muted
                playsInline
                preload="auto"
                crossOrigin="anonymous"
                onClick={() => clearTimelineSelection()}
                onLoadedMetadata={(e) =>
                  handleFeederLoadedMetadata(e.currentTarget)
                }
                onLoadedData={(e) => uploadFeederAndRender(e.currentTarget)}
                onSeeked={(e) => uploadFeederAndRender(e.currentTarget)}
                onCanPlay={(e) => uploadFeederAndRender(e.currentTarget)}
                onError={(e) => handleFeederError(e.currentTarget)}
                className="pointer-events-none absolute inset-0 z-[0] h-full w-full opacity-[0.002]"
              />
              <canvas
                key={canvasKey}
                ref={nativeCanvasRef}
                onClick={() => clearTimelineSelection()}
                className="absolute inset-0 z-[2] h-full w-full"
              />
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
                <Scissors
                  className={canvasHeight < 240 ? "h-3.5 w-3.5" : "h-5 w-5"}
                />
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
                  Klik <span className="text-[#8dbec7] font-medium">+</span> /
                  ganda pada video untuk edit manual, atau langsung klik{" "}
                  <span className="text-violet-300 font-medium">
                    Auto Caption
                  </span>{" "}
                  / <span className="text-[#8dbec7] font-medium">Auto-Cut</span>
                  .
                </p>
              )}
            </div>
          )}

          <PreviewStageOverlays
            previewMode={previewMode}
            isPlaying={isPlaying}
            previewScale={previewScale}
            visualCues={visualCues}
            textClips={textClips}
            subtitleCues={subtitleCues}
            subtitleStyle={subtitleStyle}
            selectedVisualId={selectedVisualId}
            selectedTextClipId={selectedTextClipId}
            selectedSubtitleId={selectedSubtitleId}
            onVisualDrag={handleVisualOverlayDrag}
            onVisualResize={handleVisualResizeDrag}
            onVisualCropEdge={handleVisualCropEdgeDrag}
            onTextDrag={handleTextOverlayDrag}
            onTextResize={handleTextResizeDrag}
            onSubtitleDrag={handleSubtitleOverlayDrag}
          />

          {safeZoneMode !== "none" &&
            (() => {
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
          {isPlaying ? (
            <Pause className="h-3.5 w-3.5" />
          ) : (
            <Play className="h-3.5 w-3.5 ml-0.5" />
          )}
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

        <PreviewTransportScrubber
          totalDuration={totalDuration}
          onSeek={handleSeek}
        />

        <button
          type="button"
          onClick={togglePreviewFullscreen}
          title={
            isPreviewFullscreen
              ? "Keluar Layar Penuh Preview (F / Esc)"
              : "Layar Penuh Preview (F)"
          }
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
