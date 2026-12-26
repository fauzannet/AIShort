import type { SafeZoneMode } from "../store/useEditorStore";
import type { ColorPreset, RawVideoAsset, TimelineClip } from "../types/editor";
import { getTransitionSpec } from "./transitions";
import type { LayerShaderParams } from "./webglPreviewRenderer";

export const SAFE_ZONE_CONFIG: Record<
  Exclude<SafeZoneMode, "none">,
  { label: string; topPct: number; bottomPct: number; rightPct: number }
> = {
  tiktok: { label: "TikTok Safe Zone", topPct: 11, bottomPct: 25, rightPct: 16 },
  reels: { label: "IG Reels Safe Zone", topPct: 10, bottomPct: 24, rightPct: 15 },
  shorts: { label: "YT Shorts Safe Zone", topPct: 9, bottomPct: 22, rightPct: 15 },
};

export const IDENTITY_LAYER_SHADER: LayerShaderParams = {
  zoom: 1,
  panX: 0,
  panY: 0,
  flipH: false,
  rotationDeg: 0,
  colorPreset: "none",
  filterIntensity: 1,
};

export function resolvePreviewMediaPath(
  videoId: string,
  fallbackPath: string,
  rawVideos: RawVideoAsset[]
): string {
  const found = rawVideos.find(
    (v) => v.id === videoId || v.path === fallbackPath
  );
  return found?.proxyPath || fallbackPath;
}

export function buildLayerShaderParams(clip: TimelineClip | null): LayerShaderParams {
  return {
    zoom: clip?.zoom ?? 1,
    panX: clip?.panX ?? 0,
    panY: clip?.panY ?? 0,
    flipH: Boolean(clip?.flipH),
    rotationDeg: clip?.rotation ?? 0,
    colorPreset: (clip?.colorPreset ?? "none") as ColorPreset,
    filterIntensity: clip?.filterIntensity ?? 1,
  };
}

export interface TimelineFrameContext {
  activeClip: TimelineClip | null;
  nextClip: TimelineClip | null;
  nextBoundaryMeta: { transId: string; dur: number; preRollTimeline: number };
  boundaryTransition: { id: string; progress: number };
}

export function resolveTimelineFrameContext(
  timelineClips: TimelineClip[],
  transitionMode: string,
  t: number
): TimelineFrameContext {
  if (timelineClips.length === 0) {
    return {
      activeClip: null,
      nextClip: null,
      nextBoundaryMeta: { transId: "cut", dur: 0, preRollTimeline: 0 },
      boundaryTransition: { id: "cut", progress: 0 },
    };
  }
  const idx = timelineClips.findIndex(
    (c) => t >= c.timelineStart && t < c.timelineEnd
  );
  const activeIdx = idx !== -1 ? idx : timelineClips.length - 1;
  const activeClip = timelineClips[activeIdx] ?? null;
  const nextClip =
    activeIdx + 1 < timelineClips.length ? timelineClips[activeIdx + 1] : null;

  if (!activeClip || !nextClip) {
    return {
      activeClip,
      nextClip,
      nextBoundaryMeta: { transId: "cut", dur: 0, preRollTimeline: 0 },
      boundaryTransition: { id: "cut", progress: 0 },
    };
  }

  const nextSpeed = nextClip.speed ?? 1;
  const spec = getTransitionSpec(nextClip.transitionIn ?? transitionMode);
  if (spec.id === "cut") {
    const cutPreRoll = nextClip.sourceStart >= 0.06 * nextSpeed ? 0.06 : 0;
    return {
      activeClip,
      nextClip,
      nextBoundaryMeta: { transId: "cut", dur: 0, preRollTimeline: cutPreRoll },
      boundaryTransition: { id: "cut", progress: 0 },
    };
  }
  const maxSafe = Math.min(activeClip.duration, nextClip.duration) * 0.45;
  if (maxSafe < 0.12) {
    const cutPreRoll = nextClip.sourceStart >= 0.06 * nextSpeed ? 0.06 : 0;
    return {
      activeClip,
      nextClip,
      nextBoundaryMeta: { transId: "cut", dur: 0, preRollTimeline: cutPreRoll },
      boundaryTransition: { id: "cut", progress: 0 },
    };
  }
  const dur = Math.max(
    0.12,
    Math.min(maxSafe, nextClip.transitionDuration ?? 0.35)
  );
  const maxSourcePreRoll = Math.max(0, nextClip.sourceStart / nextSpeed);
  const preRollTimeline = Math.min(dur, maxSourcePreRoll);
  const remaining = activeClip.timelineEnd - t;
  const progress =
    remaining >= 0 && remaining < dur
      ? Math.min(1, Math.max(0, (dur - remaining) / dur))
      : 0;
  return {
    activeClip,
    nextClip,
    nextBoundaryMeta: { transId: spec.id, dur, preRollTimeline },
    boundaryTransition: { id: spec.id, progress },
  };
}

export function resolveActiveKaraokeWordIndex(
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
    if (
      t >= w.start &&
      (t < effectiveEnd || (isLast && t <= effectiveEnd + 0.04))
    ) {
      return i;
    }
  }
  return -1;
}
