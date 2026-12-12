import type { CSSProperties } from "react";

export type TransitionCategory =
  | "Dasar"
  | "Geser"
  | "Usap"
  | "Zoom & Bulat"
  | "Efek";

export interface TransitionSpec {
  id: string;
  name: string;
  category: TransitionCategory;
  defaultDuration: number;
  accent: string;
}

export const TRANSITION_CATEGORIES: ("Semua" | TransitionCategory)[] = [
  "Semua",
  "Dasar",
  "Geser",
  "Usap",
  "Zoom & Bulat",
  "Efek",
];

export const TRANSITION_CATALOG: TransitionSpec[] = [
  { id: "cut", name: "Hard Cut", category: "Dasar", defaultDuration: 0, accent: "#71717a" },
  { id: "fade", name: "Cross Fade", category: "Dasar", defaultDuration: 0.35, accent: "#5a9ca8" },
  { id: "fadefast", name: "Fast Fade", category: "Dasar", defaultDuration: 0.2, accent: "#38bdf8" },
  { id: "fadeslow", name: "Slow Fade", category: "Dasar", defaultDuration: 0.65, accent: "#60a5fa" },
  { id: "fadeblack", name: "Fade Black", category: "Dasar", defaultDuration: 0.4, accent: "#a1a1aa" },
  { id: "fadewhite", name: "Flash White", category: "Dasar", defaultDuration: 0.25, accent: "#f4f4f5" },
  { id: "fadegrays", name: "B&W Fade", category: "Dasar", defaultDuration: 0.45, accent: "#9ca3af" },
  { id: "dissolve", name: "Dissolve", category: "Dasar", defaultDuration: 0.4, accent: "#818cf8" },

  { id: "slideleft", name: "Slide Left", category: "Geser", defaultDuration: 0.35, accent: "#22d3ee" },
  { id: "slideright", name: "Slide Right", category: "Geser", defaultDuration: 0.35, accent: "#22d3ee" },
  { id: "slideup", name: "Slide Up", category: "Geser", defaultDuration: 0.35, accent: "#22d3ee" },
  { id: "slidedown", name: "Slide Down", category: "Geser", defaultDuration: 0.35, accent: "#22d3ee" },
  { id: "smoothleft", name: "Smooth Left", category: "Geser", defaultDuration: 0.4, accent: "#34d399" },
  { id: "smoothright", name: "Smooth Right", category: "Geser", defaultDuration: 0.4, accent: "#34d399" },
  { id: "smoothup", name: "Smooth Up", category: "Geser", defaultDuration: 0.4, accent: "#34d399" },
  { id: "smoothdown", name: "Smooth Down", category: "Geser", defaultDuration: 0.4, accent: "#34d399" },
  { id: "coverleft", name: "Cover Left", category: "Geser", defaultDuration: 0.35, accent: "#fb923c" },
  { id: "coverright", name: "Cover Right", category: "Geser", defaultDuration: 0.35, accent: "#fb923c" },
  { id: "revealleft", name: "Reveal Left", category: "Geser", defaultDuration: 0.35, accent: "#f472b6" },
  { id: "revealright", name: "Reveal Right", category: "Geser", defaultDuration: 0.35, accent: "#f472b6" },

  { id: "wipeleft", name: "Wipe Left", category: "Usap", defaultDuration: 0.35, accent: "#a78bfa" },
  { id: "wiperight", name: "Wipe Right", category: "Usap", defaultDuration: 0.35, accent: "#a78bfa" },
  { id: "wipeup", name: "Wipe Up", category: "Usap", defaultDuration: 0.35, accent: "#a78bfa" },
  { id: "wipedown", name: "Wipe Down", category: "Usap", defaultDuration: 0.35, accent: "#a78bfa" },
  { id: "diagtl", name: "Diagonal TL", category: "Usap", defaultDuration: 0.4, accent: "#c084fc" },
  { id: "diagbr", name: "Diagonal BR", category: "Usap", defaultDuration: 0.4, accent: "#c084fc" },
  { id: "hlslice", name: "Slice Horiz", category: "Usap", defaultDuration: 0.4, accent: "#facc15" },
  { id: "vuslice", name: "Slice Vert", category: "Usap", defaultDuration: 0.4, accent: "#facc15" },

  { id: "zoomin", name: "Zoom In", category: "Zoom & Bulat", defaultDuration: 0.35, accent: "#2dd4bf" },
  { id: "circleopen", name: "Circle Open", category: "Zoom & Bulat", defaultDuration: 0.45, accent: "#fb7185" },
  { id: "circleclose", name: "Circle Close", category: "Zoom & Bulat", defaultDuration: 0.45, accent: "#fb7185" },
  { id: "circlecrop", name: "Circle Iris", category: "Zoom & Bulat", defaultDuration: 0.45, accent: "#f43f5e" },
  { id: "radial", name: "Radial Spin", category: "Zoom & Bulat", defaultDuration: 0.45, accent: "#e879f9" },
  { id: "horzopen", name: "Shutter Horiz", category: "Zoom & Bulat", defaultDuration: 0.4, accent: "#38bdf8" },
  { id: "vertopen", name: "Shutter Vert", category: "Zoom & Bulat", defaultDuration: 0.4, accent: "#38bdf8" },

  { id: "hblur", name: "Blur Whip", category: "Efek", defaultDuration: 0.3, accent: "#22d3ee" },
  { id: "pixelize", name: "Pixel Glitch", category: "Efek", defaultDuration: 0.35, accent: "#a3e635" },
  { id: "squeezeh", name: "Squeeze H", category: "Efek", defaultDuration: 0.35, accent: "#fbbf24" },
  { id: "squeezev", name: "Squeeze V", category: "Efek", defaultDuration: 0.35, accent: "#fbbf24" },
  { id: "hlwind", name: "Wind Streak", category: "Efek", defaultDuration: 0.35, accent: "#67e8f9" },
];

export function getTransitionSpec(id?: string | null): TransitionSpec {
  const clean = (id ?? "cut").trim().toLowerCase();
  if (clean === "slide") {
    return TRANSITION_CATALOG.find((t) => t.id === "slideleft")!;
  }
  if (clean === "zoom") {
    return TRANSITION_CATALOG.find((t) => t.id === "zoomin")!;
  }
  return (
    TRANSITION_CATALOG.find((t) => t.id === clean) ?? TRANSITION_CATALOG[0]
  );
}

export interface TransitionPreviewFrame {
  outgoing: CSSProperties;
  incoming: CSSProperties;
  overlayColor?: string;
  overlayOpacity?: number;
}

export function computeTransitionPreviewFrame(
  transitionId: string,
  rawProgress: number
): TransitionPreviewFrame {
  const p = Math.max(0, Math.min(1, rawProgress));
  const id = getTransitionSpec(transitionId).id;

  if (id === "cut" || p <= 0) {
    return {
      outgoing: { opacity: 1 },
      incoming: { opacity: 0 },
    };
  }

  switch (id) {
    case "fade":
    case "fadefast":
    case "fadeslow":
    case "dissolve":
      return {
        outgoing: { opacity: 1 - p },
        incoming: { opacity: p },
      };
    case "fadeblack": {
      const firstHalf = p < 0.5;
      const darkAlpha = firstHalf ? p * 2 : (1 - p) * 2;
      return {
        outgoing: { opacity: firstHalf ? 1 : 0 },
        incoming: { opacity: firstHalf ? 0 : 1 },
        overlayColor: "#000000",
        overlayOpacity: Math.min(1, Math.max(0, darkAlpha)),
      };
    }
    case "fadewhite": {
      const firstHalf = p < 0.5;
      const whiteAlpha = firstHalf ? p * 2 : (1 - p) * 2;
      return {
        outgoing: { opacity: firstHalf ? 1 : 0 },
        incoming: { opacity: firstHalf ? 0 : 1 },
        overlayColor: "#ffffff",
        overlayOpacity: Math.min(1, Math.max(0, whiteAlpha)),
      };
    }
    case "fadegrays":
      return {
        outgoing: { opacity: 1 - p, filter: `grayscale(${Math.round(p * 100)}%)` },
        incoming: { opacity: p, filter: `grayscale(${Math.round((1 - p) * 100)}%)` },
      };
    case "slideleft":
    case "smoothleft":
      return {
        outgoing: { opacity: 1, transform: `translate3d(${(-p * 100).toFixed(2)}%, 0, 0)` },
        incoming: { opacity: 1, transform: `translate3d(${((1 - p) * 100).toFixed(2)}%, 0, 0)` },
      };
    case "slideright":
    case "smoothright":
      return {
        outgoing: { opacity: 1, transform: `translate3d(${(p * 100).toFixed(2)}%, 0, 0)` },
        incoming: { opacity: 1, transform: `translate3d(${(-(1 - p) * 100).toFixed(2)}%, 0, 0)` },
      };
    case "slideup":
    case "smoothup":
      return {
        outgoing: { opacity: 1, transform: `translate3d(0, ${(-p * 100).toFixed(2)}%, 0)` },
        incoming: { opacity: 1, transform: `translate3d(0, ${((1 - p) * 100).toFixed(2)}%, 0)` },
      };
    case "slidedown":
    case "smoothdown":
      return {
        outgoing: { opacity: 1, transform: `translate3d(0, ${(p * 100).toFixed(2)}%, 0)` },
        incoming: { opacity: 1, transform: `translate3d(0, ${(-(1 - p) * 100).toFixed(2)}%, 0)` },
      };
    case "coverleft":
      return {
        outgoing: { opacity: 1 },
        incoming: { opacity: 1, transform: `translate3d(${((1 - p) * 100).toFixed(2)}%, 0, 0)` },
      };
    case "coverright":
      return {
        outgoing: { opacity: 1 },
        incoming: { opacity: 1, transform: `translate3d(${(-(1 - p) * 100).toFixed(2)}%, 0, 0)` },
      };
    case "revealleft":
      return {
        outgoing: { opacity: 1, transform: `translate3d(${(-p * 100).toFixed(2)}%, 0, 0)` },
        incoming: { opacity: 1 },
      };
    case "revealright":
      return {
        outgoing: { opacity: 1, transform: `translate3d(${(p * 100).toFixed(2)}%, 0, 0)` },
        incoming: { opacity: 1 },
      };
    case "wipeleft":
    case "hlwind":
    case "hlslice":
      return {
        outgoing: { opacity: 1 },
        incoming: { opacity: 1, clipPath: `inset(0 0 0 ${((1 - p) * 100).toFixed(2)}%)` },
      };
    case "wiperight":
      return {
        outgoing: { opacity: 1 },
        incoming: { opacity: 1, clipPath: `inset(0 ${((1 - p) * 100).toFixed(2)}% 0 0)` },
      };
    case "wipeup":
    case "vuslice":
      return {
        outgoing: { opacity: 1 },
        incoming: { opacity: 1, clipPath: `inset(${((1 - p) * 100).toFixed(2)}% 0 0 0)` },
      };
    case "wipedown":
      return {
        outgoing: { opacity: 1 },
        incoming: { opacity: 1, clipPath: `inset(0 0 ${((1 - p) * 100).toFixed(2)}% 0)` },
      };
    case "diagtl":
      return {
        outgoing: { opacity: 1 },
        incoming: {
          opacity: 1,
          clipPath: `polygon(0 0, ${(p * 200).toFixed(1)}% 0, 0 ${(p * 200).toFixed(1)}%)`,
        },
      };
    case "diagbr":
      return {
        outgoing: { opacity: 1 },
        incoming: {
          opacity: 1,
          clipPath: `polygon(100% 100%, ${(100 - p * 200).toFixed(1)}% 100%, 100% ${(100 - p * 200).toFixed(1)}%)`,
        },
      };
    case "zoomin":
      return {
        outgoing: {
          opacity: Math.max(0, 1 - p * 1.15),
          transform: `scale(${(1 + p * 0.45).toFixed(3)})`,
        },
        incoming: {
          opacity: Math.min(1, p * 1.25),
          transform: `scale(${(0.85 + p * 0.15).toFixed(3)})`,
        },
      };
    case "circleopen":
    case "circlecrop":
      return {
        outgoing: { opacity: 1 },
        incoming: {
          opacity: 1,
          clipPath: `circle(${(p * 80).toFixed(1)}% at 50% 50%)`,
        },
      };
    case "circleclose":
      return {
        outgoing: {
          opacity: 1,
          clipPath: `circle(${((1 - p) * 80).toFixed(1)}% at 50% 50%)`,
        },
        incoming: { opacity: 1 },
      };
    case "radial":
      return {
        outgoing: { opacity: 1 - p, transform: `rotate(${(p * 12).toFixed(1)}deg)` },
        incoming: {
          opacity: p,
          clipPath: `circle(${(p * 85).toFixed(1)}% at 50% 50%)`,
        },
      };
    case "horzopen": {
      const half = ((1 - p) * 50).toFixed(2);
      return {
        outgoing: { opacity: 1 },
        incoming: { opacity: 1, clipPath: `inset(0 ${half}% 0 ${half}%)` },
      };
    }
    case "vertopen": {
      const half = ((1 - p) * 50).toFixed(2);
      return {
        outgoing: { opacity: 1 },
        incoming: { opacity: 1, clipPath: `inset(${half}% 0 ${half}% 0)` },
      };
    }
    case "hblur": {
      const blurPx = (Math.sin(p * Math.PI) * 10).toFixed(1);
      return {
        outgoing: { opacity: 1 - p, filter: `blur(${blurPx}px)` },
        incoming: { opacity: p, filter: `blur(${blurPx}px)` },
      };
    }
    case "pixelize": {
      const contrastBoost = 100 + Math.round(Math.sin(p * Math.PI) * 45);
      const blurPx = (Math.sin(p * Math.PI) * 4).toFixed(1);
      return {
        outgoing: { opacity: 1 - p, filter: `blur(${blurPx}px) contrast(${contrastBoost}%)` },
        incoming: { opacity: p, filter: `blur(${blurPx}px) contrast(${contrastBoost}%)` },
      };
    }
    case "squeezeh":
      return {
        outgoing: { opacity: 1 - p, transform: `scaleX(${Math.max(0.05, 1 - p).toFixed(3)})` },
        incoming: { opacity: p, transform: `scaleX(${Math.max(0.05, p).toFixed(3)})` },
      };
    case "squeezev":
      return {
        outgoing: { opacity: 1 - p, transform: `scaleY(${Math.max(0.05, 1 - p).toFixed(3)})` },
        incoming: { opacity: p, transform: `scaleY(${Math.max(0.05, p).toFixed(3)})` },
      };
    default:
      return {
        outgoing: { opacity: 1 - p },
        incoming: { opacity: p },
      };
  }
}
