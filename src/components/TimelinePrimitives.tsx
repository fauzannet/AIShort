import React, { useEffect, useRef } from "react";
import { useEditorStore } from "../store/useEditorStore";
import { formatTimecode } from "../lib/formatters";

export interface WaveformCanvasProps {
  peaks: number[];
  sourceStart: number;
  duration: number;
  maxDuration: number;
  widthPx: number;
  color: string;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = React.memo(
  ({ peaks, sourceStart, duration, maxDuration, widthPx, color }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
      const raf = requestAnimationFrame(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const w = Math.min(2048, Math.max(24, Math.floor(widthPx)));
        const h = 36;
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.clearRect(0, 0, w, h);

        const safeMax = Math.max(0.1, maxDuration);
        const startRatio = Math.max(0, Math.min(1, sourceStart / safeMax));
        const endRatio = Math.max(
          startRatio + 0.01,
          Math.min(1, (sourceStart + duration) / safeMax)
        );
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

export function bindRafDrag(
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

export const LiveTimelineTimecode: React.FC = React.memo(() => {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const sync = (t: number) => {
      if (spanRef.current) {
        spanRef.current.textContent = formatTimecode(t);
      }
    };
    sync(useEditorStore.getState().currentTime);
    return useEditorStore.subscribe((state, prev) => {
      if (state.currentTime !== prev.currentTime) {
        sync(state.currentTime);
      }
    });
  }, []);

  return (
    <span
      ref={spanRef}
      className="font-mono text-[11px] font-semibold tracking-tight text-[#74a8b3]"
    >
      {formatTimecode(useEditorStore.getState().currentTime)}
    </span>
  );
});

export interface TimelinePlayheadProps {
  pxPerSecond: number;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  showHead?: boolean;
}

export const TimelinePlayhead: React.FC<TimelinePlayheadProps> = React.memo(
  ({ pxPerSecond, onMouseDown, showHead = true }) => {
    const headRef = useRef<HTMLDivElement | null>(null);
    const pxRef = useRef(pxPerSecond);
    pxRef.current = pxPerSecond;

    useEffect(() => {
      const sync = (t: number) => {
        if (headRef.current) {
          headRef.current.style.transform = `translate3d(${t * pxRef.current}px, 0, 0)`;
        }
      };
      sync(useEditorStore.getState().currentTime);
      return useEditorStore.subscribe((state, prev) => {
        if (state.currentTime !== prev.currentTime) {
          sync(state.currentTime);
        }
      });
    }, [pxPerSecond]);

    return (
      <div
        ref={headRef}
        onMouseDown={onMouseDown}
        style={{
          transform: `translate3d(${useEditorStore.getState().currentTime * pxPerSecond}px, 0, 0)`,
        }}
        className="will-change-transform absolute left-0 top-0 bottom-0 z-30 w-4 -ml-2 cursor-ew-resize flex justify-center"
      >
        <div className="relative h-full w-[1.5px] bg-[#7cb0ba]">
          {showHead && (
            <div className="absolute top-0 -left-[5px] h-3 w-3 rounded-b-sm bg-[#7cb0ba]" />
          )}
        </div>
      </div>
    );
  }
);

export interface TimelineAutoFollowProps {
  pxPerSecond: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}

export const TimelineAutoFollow: React.FC<TimelineAutoFollowProps> = React.memo(
  ({ pxPerSecond, scrollRef }) => {
    const pxRef = useRef(pxPerSecond);
    pxRef.current = pxPerSecond;

    useEffect(() => {
      let lastCheckAt = 0;
      return useEditorStore.subscribe((state, prev) => {
        if (!state.isPlaying || state.currentTime === prev.currentTime) return;
        const now = performance.now();
        if (now - lastCheckAt < 120) return;
        lastCheckAt = now;
        const el = scrollRef.current;
        if (!el) return;
        const x = state.currentTime * pxRef.current;
        const viewStart = el.scrollLeft;
        const viewEnd = viewStart + el.clientWidth;
        if (x > viewEnd - 32) {
          el.scrollLeft = Math.max(0, x - 48);
        } else if (x < viewStart) {
          el.scrollLeft = Math.max(0, x - 48);
        }
      });
    }, [scrollRef]);

    return null;
  }
);

export function formatRulerSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
