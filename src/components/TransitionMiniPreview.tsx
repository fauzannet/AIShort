import React, { useEffect, useState } from "react";
import { computeTransitionPreviewFrame } from "../lib/transitions";

interface TransitionMiniPreviewProps {
  transitionId: string;
  durationSec?: number;
  animate?: boolean;
  sharedProgress?: number;
  className?: string;
}

export const TransitionMiniPreview: React.FC<TransitionMiniPreviewProps> = ({
  transitionId,
  durationSec = 0.4,
  animate = false,
  sharedProgress,
  className = "",
}) => {
  const [localProgress, setLocalProgress] = useState(animate ? 0 : 0.45);

  useEffect(() => {
    if (sharedProgress !== undefined && !animate) {
      return;
    }
    if (!animate) {
      setLocalProgress(transitionId === "cut" ? 0.5 : 0.45);
      return;
    }
    if (transitionId === "cut") {
      let timer = 0;
      let toggle = false;
      const loop = () => {
        toggle = !toggle;
        setLocalProgress(toggle ? 1 : 0);
        timer = window.setTimeout(loop, 550);
      };
      loop();
      return () => window.clearTimeout(timer);
    }

    let rafId = 0;
    const holdBefore = 260;
    const transMs = Math.max(360, Math.min(1100, durationSec * 1000 + 180));
    const holdAfter = 380;
    const totalCycle = holdBefore + transMs + holdAfter;
    const started = performance.now();

    const tick = (now: number) => {
      const elapsed = (now - started) % totalCycle;
      if (elapsed < holdBefore) {
        setLocalProgress(0);
      } else if (elapsed < holdBefore + transMs) {
        setLocalProgress((elapsed - holdBefore) / transMs);
      } else {
        setLocalProgress(1);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [animate, sharedProgress, transitionId, durationSec]);

  const effectiveProgress =
    !animate && sharedProgress !== undefined
      ? transitionId === "cut"
        ? sharedProgress >= 0.5
          ? 1
          : 0
        : sharedProgress
      : localProgress;

  const frame = computeTransitionPreviewFrame(transitionId, effectiveProgress);

  return (
    <div
      className={`relative overflow-hidden rounded bg-[#0c0d10] select-none ${className}`}
    >
      <div style={frame.outgoing} className="absolute inset-0">
        <svg
          viewBox="0 0 160 100"
          preserveAspectRatio="none"
          className="h-full w-full"
        >
          <defs>
            <linearGradient id="trSceneA" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#0891b2" />
              <stop offset="100%" stopColor="#0f172a" />
            </linearGradient>
          </defs>
          <rect width="160" height="100" fill="url(#trSceneA)" />
          <circle cx="122" cy="26" r="13" fill="#fde047" opacity="0.9" />
          <path d="M0 82 L44 42 L84 74 L120 46 L160 76 L160 100 L0 100 Z" fill="#155e75" />
          <path d="M0 90 L38 64 L78 88 L128 60 L160 85 L160 100 L0 100 Z" fill="#0e3a4d" />
        </svg>
        <span className="absolute left-1 top-1 rounded bg-black/55 px-1 text-[8px] font-bold text-cyan-200">
          A
        </span>
      </div>

      <div style={frame.incoming} className="absolute inset-0">
        <svg
          viewBox="0 0 160 100"
          preserveAspectRatio="none"
          className="h-full w-full"
        >
          <defs>
            <linearGradient id="trSceneB" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#7c3aed" />
              <stop offset="100%" stopColor="#f97316" />
            </linearGradient>
          </defs>
          <rect width="160" height="100" fill="url(#trSceneB)" />
          <circle cx="42" cy="28" r="12" fill="#fed7aa" opacity="0.92" />
          <rect x="20" y="54" width="18" height="46" fill="#2e1065" opacity="0.85" />
          <rect x="44" y="42" width="22" height="58" fill="#3b0764" opacity="0.9" />
          <rect x="74" y="50" width="20" height="50" fill="#2e1065" opacity="0.85" />
          <rect x="102" y="36" width="24" height="64" fill="#1e1b4b" opacity="0.92" />
          <rect x="132" y="58" width="16" height="42" fill="#3b0764" opacity="0.85" />
        </svg>
        <span className="absolute right-1 bottom-1 rounded bg-black/55 px-1 text-[8px] font-bold text-amber-200">
          B
        </span>
      </div>

      {frame.overlayOpacity !== undefined && frame.overlayOpacity > 0.01 && (
        <div
          style={{
            backgroundColor: frame.overlayColor ?? "#000000",
            opacity: frame.overlayOpacity,
          }}
          className="pointer-events-none absolute inset-0"
        />
      )}
    </div>
  );
};
