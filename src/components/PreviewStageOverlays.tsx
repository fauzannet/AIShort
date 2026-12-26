import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEditorStore } from "../store/useEditorStore";
import { formatTimecode } from "../lib/formatters";
import { resolveActiveKaraokeWordIndex } from "../lib/previewTimelineMath";
import type {
  SubtitleCue,
  SubtitleStyleSettings,
  TextOverlayClip,
  VisualOverlayCue,
} from "../types/editor";

const IMAGE_ASPECT_CACHE = new Map<string, number>();

const CroppedVisualImage: React.FC<{
  src: string;
  alt: string;
  cropTop?: number;
  cropBottom?: number;
  cropLeft?: number;
  cropRight?: number;
}> = React.memo(({ src, alt, cropTop = 0, cropBottom = 0, cropLeft = 0, cropRight = 0 }) => {
  const [natAr, setNatAr] = useState<number | null>(
    () => IMAGE_ASPECT_CACHE.get(src) ?? null
  );

  useEffect(() => {
    setNatAr(IMAGE_ASPECT_CACHE.get(src) ?? null);
  }, [src]);

  const ct = Math.max(0, Math.min(45, cropTop)) / 100;
  const cb = Math.max(0, Math.min(45, cropBottom)) / 100;
  const cl = Math.max(0, Math.min(45, cropLeft)) / 100;
  const cr = Math.max(0, Math.min(45, cropRight)) / 100;
  const hasCrop = ct > 0.001 || cb > 0.001 || cl > 0.001 || cr > 0.001;

  if (!hasCrop) {
    return (
      <img
        src={src}
        alt={alt}
        draggable={false}
        decoding="async"
        onLoad={(e) => {
          const nw = e.currentTarget.naturalWidth;
          const nh = e.currentTarget.naturalHeight;
          if (nw > 0 && nh > 0) {
            const ar = nw / nh;
            IMAGE_ASPECT_CACHE.set(src, ar);
            setNatAr(ar);
          }
        }}
        className="w-full h-full max-h-full object-contain pointer-events-none"
      />
    );
  }

  let l = cl;
  let r = cr;
  let t = ct;
  let b = cb;
  if (l + r > 0.85) {
    const s = 0.85 / (l + r);
    l *= s;
    r *= s;
  }
  if (t + b > 0.85) {
    const s = 0.85 / (t + b);
    t *= s;
    b *= s;
  }
  const visW = Math.max(0.15, 1 - l - r);
  const visH = Math.max(0.15, 1 - t - b);
  const croppedAr = (natAr ?? 1) * (visW / visH);

  return (
    <div
      style={{ aspectRatio: `${croppedAr.toFixed(4)}` }}
      className="relative mx-auto w-full max-h-full overflow-hidden pointer-events-none"
    >
      <img
        src={src}
        alt={alt}
        draggable={false}
        decoding="async"
        onLoad={(e) => {
          const nw = e.currentTarget.naturalWidth;
          const nh = e.currentTarget.naturalHeight;
          if (nw > 0 && nh > 0) {
            const ar = nw / nh;
            IMAGE_ASPECT_CACHE.set(src, ar);
            setNatAr(ar);
          }
        }}
        style={{
          width: `${(100 / visW).toFixed(3)}%`,
          height: `${(100 / visH).toFixed(3)}%`,
          left: `${(-(l / visW) * 100).toFixed(3)}%`,
          top: `${(-(t / visH) * 100).toFixed(3)}%`,
          maxWidth: "none",
          maxHeight: "none",
        }}
        className="absolute pointer-events-none"
      />
    </div>
  );
});

export const ActiveClipStatusPill: React.FC = React.memo(() => {
  const activeClip = useEditorStore((s) => {
    if (s.previewMode !== "timeline" || s.timelineClips.length === 0) return null;
    const idx = s.timelineClips.findIndex(
      (c) => s.currentTime >= c.timelineStart && s.currentTime < c.timelineEnd
    );
    return s.timelineClips[idx !== -1 ? idx : s.timelineClips.length - 1] ?? null;
  });

  if (!activeClip) return null;
  return (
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
  );
});

export const PreviewTransportScrubber: React.FC<{
  totalDuration: number;
  onSeek: (val: number) => void;
}> = React.memo(({ totalDuration, onSeek }) => {
  const timeTextRef = useRef<HTMLSpanElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const durRef = useRef(totalDuration);
  durRef.current = totalDuration;

  useEffect(() => {
    const sync = (t: number) => {
      if (timeTextRef.current) {
        timeTextRef.current.textContent = formatTimecode(t);
      }
      if (inputRef.current) {
        inputRef.current.value = String(Math.min(t, durRef.current || 1));
      }
    };
    sync(useEditorStore.getState().currentTime);
    return useEditorStore.subscribe((state, prev) => {
      if (state.currentTime !== prev.currentTime) {
        sync(state.currentTime);
      }
    });
  }, [totalDuration]);

  const initialT = useEditorStore.getState().currentTime;

  return (
    <>
      <span className="font-mono text-xs text-zinc-300 shrink-0 w-28">
        <span ref={timeTextRef} className="text-[#8dbec7]">
          {formatTimecode(initialT)}
        </span>{" "}
        / {formatTimecode(totalDuration)}
      </span>

      <input
        ref={inputRef}
        type="range"
        min={0}
        max={totalDuration || 1}
        step={0.05}
        defaultValue={Math.min(initialT, totalDuration || 1)}
        onChange={(e) => onSeek(parseFloat(e.target.value))}
        disabled={totalDuration <= 0}
        className="flex-1 accent-[#5a9ca8] cursor-pointer"
      />
    </>
  );
});

export interface PreviewStageOverlaysProps {
  previewMode: "timeline" | "raw";
  isPlaying: boolean;
  previewScale: number;
  visualCues: VisualOverlayCue[];
  textClips: TextOverlayClip[];
  subtitleCues: SubtitleCue[];
  subtitleStyle: SubtitleStyleSettings;
  selectedVisualId: string | null;
  selectedTextClipId: string | null;
  selectedSubtitleId: string | null;
  onVisualDrag: (e: React.MouseEvent, vc: VisualOverlayCue) => void;
  onVisualResize: (e: React.MouseEvent, vc: VisualOverlayCue) => void;
  onVisualCropEdge: (
    e: React.MouseEvent,
    vc: VisualOverlayCue,
    edge: "top" | "bottom" | "left" | "right"
  ) => void;
  onTextDrag: (e: React.MouseEvent, tc: TextOverlayClip) => void;
  onTextResize: (e: React.MouseEvent, tc: TextOverlayClip) => void;
  onSubtitleDrag: (e: React.MouseEvent, cueId: string) => void;
}

export const PreviewStageOverlays: React.FC<PreviewStageOverlaysProps> = React.memo(
  ({
    previewMode,
    isPlaying,
    previewScale,
    visualCues,
    textClips,
    subtitleCues,
    subtitleStyle,
    selectedVisualId,
    selectedTextClipId,
    selectedSubtitleId,
    onVisualDrag,
    onVisualResize,
    onVisualCropEdge,
    onTextDrag,
    onTextResize,
    onSubtitleDrag,
  }) => {
    const currentTime = useEditorStore((s) => s.currentTime);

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
              (t) =>
                currentTime >= t.timelineStart && currentTime <= t.timelineEnd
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
                (currentTime < c.timelineEnd ||
                  (isLast && currentTime <= c.timelineEnd))
              );
            }) ?? null
          : null,
      [previewMode, subtitleCues, currentTime]
    );

    return (
      <>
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
              onMouseDown={(e) => onVisualDrag(e, vc)}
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
                <CroppedVisualImage
                  src={convertFileSrc(vc.activePath)}
                  alt={vc.keyword}
                  cropTop={vc.cropTop}
                  cropBottom={vc.cropBottom}
                  cropLeft={vc.cropLeft}
                  cropRight={vc.cropRight}
                />
              ) : (
                <div className="flex flex-col items-center justify-center rounded border border-dashed border-[#5a9ca8]/70 bg-black/75 px-3 py-4 text-center text-[11px] text-[#8dbec7] pointer-events-none">
                  <span className="font-semibold truncate max-w-full">
                    {vc.keyword || "Gambar Manual"}
                  </span>
                  <span className="text-[9px] text-zinc-400">
                    Cari / pilih gambar di panel kanan
                  </span>
                </div>
              )}
              {isVisSel && vc.activePath && (
                <>
                  <div
                    onMouseDown={(e) => onVisualCropEdge(e, vc, "top")}
                    title="Seret untuk crop sisi atas"
                    className="absolute -top-1 left-1/2 -translate-x-1/2 h-1.5 w-7 rounded-full border border-[#0b0d0e] bg-[#8dbec7] cursor-ns-resize shadow"
                  />
                  <div
                    onMouseDown={(e) => onVisualCropEdge(e, vc, "bottom")}
                    title="Seret untuk crop sisi bawah"
                    className="absolute -bottom-1 left-1/2 -translate-x-1/2 h-1.5 w-7 rounded-full border border-[#0b0d0e] bg-[#8dbec7] cursor-ns-resize shadow"
                  />
                  <div
                    onMouseDown={(e) => onVisualCropEdge(e, vc, "left")}
                    title="Seret untuk crop sisi kiri"
                    className="absolute top-1/2 -left-1 -translate-y-1/2 w-1.5 h-7 rounded-full border border-[#0b0d0e] bg-[#8dbec7] cursor-ew-resize shadow"
                  />
                  <div
                    onMouseDown={(e) => onVisualCropEdge(e, vc, "right")}
                    title="Seret untuk crop sisi kanan"
                    className="absolute top-1/2 -right-1 -translate-y-1/2 w-1.5 h-7 rounded-full border border-[#0b0d0e] bg-[#8dbec7] cursor-ew-resize shadow"
                  />
                </>
              )}
              {isVisSel && (
                <div
                  onMouseDown={(e) => onVisualResize(e, vc)}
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
          const clampedFontPx =
            Math.min(96, Math.max(20, Math.round(tc.fontSize))) * previewScale;
          const bgHex = (tc.bgColor || "#000000").replace("#", "");
          const bgAlpha = Math.max(0.1, Math.min(1, tc.bgOpacity ?? 0.72));
          const r = parseInt(bgHex.slice(0, 2) || "00", 16) || 0;
          const g = parseInt(bgHex.slice(2, 4) || "00", 16) || 0;
          const b = parseInt(bgHex.slice(4, 6) || "00", 16) || 0;
          const resolvedBgRgba = `rgba(${r},${g},${b},${bgAlpha.toFixed(2)})`;
          const strokeHex =
            tc.bgStyle === "outline" ? tc.bgColor || "#000000" : "#000000";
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
              onMouseDown={(e) => onTextDrag(e, tc)}
              style={{
                left: `${xPct}%`,
                top: `${yPct}%`,
                transform: "translate(-50%, -50%)",
                fontFamily: resolvedFont,
                fontSize: `${Math.max(5, clampedFontPx)}px`,
                fontWeight: tc.bold === false ? 500 : 800,
                fontStyle: tc.italic ? "italic" : "normal",
                letterSpacing:
                  letterSp > 0 ? `${letterSp.toFixed(2)}px` : undefined,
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
                  onMouseDown={(e) => onTextResize(e, tc)}
                  title="Seret naik/turun untuk ubah ukuran teks"
                  className="absolute -bottom-1.5 -right-1.5 h-3 w-3 rounded-full border border-[#0b0d0e] bg-emerald-400 cursor-ns-resize shadow"
                />
              )}
            </div>
          );
        })}

        {activeSubtitleCue &&
          (() => {
            const isSubSel =
              !isPlaying && selectedSubtitleId === activeSubtitleCue.id;
            const colorMap: Record<string, string> = {
              yellow: "#ffe500",
              white: "#ffffff",
              cyan: "#00ffff",
              green: "#00ff00",
            };
            const activeColor =
              colorMap[subtitleStyle.color.toLowerCase()] ??
              subtitleStyle.color;
            const safeFont = Math.min(48, Math.max(8, subtitleStyle.fontSize));
            const previewFontPx = safeFont * 4.5 * previewScale;
            const safeOutline = Math.min(
              12,
              Math.max(0, subtitleStyle.outline)
            );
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
            const activeWordIdx = resolveActiveKaraokeWordIndex(
              words,
              currentTime
            );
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
                onMouseDown={(e) => onSubtitleDrag(e, activeSubtitleCue.id)}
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
                    subtitleStyle.bgStyle === "box"
                      ? "rgba(0,0,0,0.67)"
                      : undefined,
                  padding:
                    subtitleStyle.bgStyle === "box"
                      ? `${boxPadY.toFixed(2)}px ${boxPadX.toFixed(2)}px`
                      : undefined,
                }}
                className={`absolute z-20 cursor-ns-resize select-none text-center max-w-[92%] break-words ${
                  isSubSel
                    ? "outline outline-1 outline-dashed outline-violet-300/75"
                    : ""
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
      </>
    );
  }
);
