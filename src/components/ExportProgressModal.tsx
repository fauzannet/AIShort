import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, Cpu, Film, FolderOpen, Loader2, Play, X, XCircle } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../store/useEditorStore";
import { formatElapsedClock, formatTimecode } from "../lib/formatters";
import { openMediaFile, openPathInExplorer } from "../lib/tauriApi";

export const ExportProgressModal: React.FC = () => {
  const {
    exportModalOpen,
    setExportModalOpen,
    exportFps,
    isExporting,
    exportProgress,
    lastExportResult,
    exportError,
    cancelCurrentExport,
  } = useEditorStore(
    useShallow((s) => ({
      exportModalOpen: s.exportModalOpen,
      setExportModalOpen: s.setExportModalOpen,
      exportFps: s.exportFps,
      isExporting: s.isExporting,
      exportProgress: s.exportProgress,
      lastExportResult: s.lastExportResult,
      exportError: s.exportError,
      cancelCurrentExport: s.cancelCurrentExport,
    }))
  );

  const [exportStartedAt, setExportStartedAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [cancelling, setCancelling] = useState(false);
  const etaTrackRef = useRef<{
    firstFrameAt: number | null;
    firstOutSec: number;
    lastAt: number;
    lastOutSec: number;
    emaSpeed: number;
  }>({
    firstFrameAt: null,
    firstOutSec: 0,
    lastAt: 0,
    lastOutSec: 0,
    emaSpeed: 0,
  });

  useEffect(() => {
    if (isExporting) {
      setExportStartedAt((prev) => prev ?? Date.now());
      setNowMs(Date.now());
      setCancelling(false);
      etaTrackRef.current = {
        firstFrameAt: null,
        firstOutSec: 0,
        lastAt: 0,
        lastOutSec: 0,
        emaSpeed: 0,
      };
      const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
      return () => window.clearInterval(timer);
    } else {
      setExportStartedAt(null);
      setCancelling(false);
    }
  }, [isExporting]);

  useEffect(() => {
    if (!isExporting || !exportProgress) return;
    const outSec = exportProgress.outTimeSeconds;
    if (outSec < 0.25) return;
    const now = Date.now();
    const tr = etaTrackRef.current;
    if (tr.firstFrameAt === null || outSec < tr.lastOutSec) {
      tr.firstFrameAt = now;
      tr.firstOutSec = outSec;
      tr.lastAt = now;
      tr.lastOutSec = outSec;
      tr.emaSpeed = 0;
      return;
    }
    const dtWall = (now - tr.lastAt) / 1000;
    const dtOut = outSec - tr.lastOutSec;
    if (dtWall >= 0.4 && dtOut > 0.01) {
      const instSpeed = dtOut / dtWall;
      tr.emaSpeed = tr.emaSpeed > 0 ? tr.emaSpeed * 0.72 + instSpeed * 0.28 : instSpeed;
      tr.lastAt = now;
      tr.lastOutSec = outSec;
    }
  }, [isExporting, exportProgress]);

  if (!exportModalOpen) return null;

  const elapsedSecTotal = exportStartedAt ? Math.max(0, (nowMs - exportStartedAt) / 1000) : 0;
  let etaLabel = "";
  if (isExporting && exportStartedAt && exportProgress && exportProgress.outTimeSeconds >= 0.5) {
    const tr = etaTrackRef.current;
    const remOut = Math.max(0, exportProgress.totalSeconds - exportProgress.outTimeSeconds);
    let speed = tr.emaSpeed;
    if (speed <= 0.01 && tr.firstFrameAt !== null) {
      const encodeWall = Math.max(0.5, (nowMs - tr.firstFrameAt) / 1000);
      const encodedOut = Math.max(0.1, exportProgress.outTimeSeconds - tr.firstOutSec);
      speed = encodedOut / encodeWall;
    }
    if (speed > 0.01) {
      const rem = Math.max(0, Math.round(remOut / speed));
      etaLabel = rem >= 60 ? `~${Math.floor(rem / 60)}m ${rem % 60}s tersisa` : `~${rem}s tersisa`;
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-lg rounded-xl border border-[#2c2c32] bg-[#1b1b1e] overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#2c2c32] bg-[#161618] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Film className="h-4 w-4 text-[#7cb0ba]" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Render &amp; Ekspor Video 9:16 (1080×1920 • {exportFps}fps)
            </h3>
          </div>
          {!isExporting && (
            <button
              onClick={() => setExportModalOpen(false)}
              className="rounded p-1 text-zinc-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="p-5 space-y-4">
          {isExporting && exportProgress && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="flex items-center gap-2 text-zinc-200 font-medium min-w-0 truncate">
                  <Loader2 className="h-4 w-4 animate-spin text-[#7cb0ba] shrink-0" />
                  <span className="truncate">{exportProgress.message}</span>
                </span>
                <span className="font-mono text-[#8dbec7] shrink-0">
                  {exportProgress.percent.toFixed(1)}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#242429]">
                <div
                  className="h-full rounded-full bg-[#5a9ca8] transition-all duration-150"
                  style={{ width: `${Math.min(100, Math.max(2, exportProgress.percent))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-400 gap-2">
                <span className="inline-flex items-center gap-1 truncate">
                  <Cpu className="h-3.5 w-3.5 text-[#7cb0ba] shrink-0" />
                  <span className="truncate">
                    Encoder: {exportProgress.encoderUsed}
                    {exportProgress.fallbackTriggered ? " (Auto CPU Fallback)" : ""}
                  </span>
                </span>
                <span className="font-mono shrink-0">
                  {formatElapsedClock(elapsedSecTotal)} •{" "}
                  {formatTimecode(exportProgress.outTimeSeconds)} /{" "}
                  {formatTimecode(exportProgress.totalSeconds)}
                  {etaLabel ? ` • ${etaLabel}` : ""}
                </span>
              </div>
            </div>
          )}

          {!isExporting && lastExportResult && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
                <CheckCircle2 className="h-5 w-5" />
                Video 9:16 Berhasil Diekspor!
              </div>
              <p className="text-xs text-zinc-300 break-all">
                Lokasi: {lastExportResult.outputPath}
              </p>
              <div className="text-[11px] text-zinc-400">
                Encoder: {lastExportResult.encoderUsed} • {lastExportResult.fps}fps • Durasi eksak:{" "}
                {lastExportResult.duration.toFixed(2)}s
              </div>
            </div>
          )}

          {!isExporting && exportError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-300">
              {exportError}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#2c2c32] bg-[#161618] px-5 py-3">
          {isExporting ? (
            <button
              onClick={() => {
                setCancelling(true);
                void cancelCurrentExport();
              }}
              disabled={cancelling}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/45 bg-rose-500/15 px-3.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50 transition"
            >
              <XCircle className="h-3.5 w-3.5" />
              <span>{cancelling ? "Membatalkan..." : "Batalkan Render"}</span>
            </button>
          ) : (
            <>
              {lastExportResult && (
                <>
                  <button
                    onClick={() => void openPathInExplorer(lastExportResult.outputPath)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#32323a] bg-[#222228] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#2a2a32] transition"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-[#7cb0ba]" />
                    <span>Buka Folder</span>
                  </button>
                  <button
                    onClick={() => void openMediaFile(lastExportResult.outputPath)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#5a9ca8] px-3.5 py-1.5 text-xs font-semibold text-[#0b0c0e] hover:bg-[#6cb0bd] transition"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>Putar Video</span>
                  </button>
                </>
              )}
              <button
                onClick={() => setExportModalOpen(false)}
                className="rounded-md bg-[#242429] border border-[#32323a] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#2c2c32] transition"
              >
                Selesai
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
