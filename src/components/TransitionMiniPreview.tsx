import React, { memo, useEffect, useState } from "react";
import { computeTransitionPreviewFrame } from "../lib/transitions";
import sceneAImg from "../assets/transition-a.jpg";
import sceneBImg from "../assets/transition-b.jpg";

interface TransitionMiniPreviewProps {
  transitionId: string;
  durationSec?: number;
  animate?: boolean;
  className?: string;
}

const TransitionMiniPreviewBase: React.FC<TransitionMiniPreviewProps> = ({
  transitionId,
  durationSec = 0.4,
  animate = false,
  className = "",
}) => {
  const restProgress = transitionId === "cut" ? 0 : 0.42;
  const [localProgress, setLocalProgress] = useState(animate ? 0 : restProgress);

  useEffect(() => {
    if (!animate) {
      setLocalProgress(transitionId === "cut" ? 0 : 0.42);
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
    const holdBefore = 200;
    const transMs = Math.max(380, Math.min(1050, durationSec * 1000 + 200));
    const holdAfter = 340;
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
  }, [animate, transitionId, durationSec]);

  const frame = computeTransitionPreviewFrame(transitionId, localProgress);

  return (
    <div
      className={`relative overflow-hidden rounded bg-[#0c0d10] select-none ${className}`}
    >
      <div style={frame.outgoing} className="absolute inset-0">
        <img
          src={sceneAImg}
          alt=""
          draggable={false}
          decoding="async"
          className="h-full w-full object-cover"
        />
        <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[8px] font-bold text-zinc-100">
          A
        </span>
      </div>

      <div style={frame.incoming} className="absolute inset-0">
        <img
          src={sceneBImg}
          alt=""
          draggable={false}
          decoding="async"
          className="h-full w-full object-cover"
        />
        <span className="absolute right-1 bottom-1 rounded bg-black/60 px-1 text-[8px] font-bold text-[#8dbec7]">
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

export const TransitionMiniPreview = memo(TransitionMiniPreviewBase);
