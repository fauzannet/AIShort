import React from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../store/useEditorStore";
import { formatBytes } from "../lib/formatters";

export const UpdateModal: React.FC = () => {
  const {
    updateModalOpen,
    setUpdateModalOpen,
    checkingUpdate,
    downloadingUpdate,
    updateInfo,
    updateProgress,
    updateError,
    checkForUpdates,
    runInstallUpdate,
  } = useEditorStore(
    useShallow((s) => ({
      updateModalOpen: s.updateModalOpen,
      setUpdateModalOpen: s.setUpdateModalOpen,
      checkingUpdate: s.checkingUpdate,
      downloadingUpdate: s.downloadingUpdate,
      updateInfo: s.updateInfo,
      updateProgress: s.updateProgress,
      updateError: s.updateError,
      checkForUpdates: s.checkForUpdates,
      runInstallUpdate: s.runInstallUpdate,
    }))
  );

  if (!updateModalOpen) return null;

  const hasUpdate = Boolean(updateInfo?.hasUpdate);
  const canDownload =
    Boolean(updateInfo?.portableUrl || updateInfo?.installerUrl) &&
    !downloadingUpdate &&
    !checkingUpdate;
  const useDirectZip = Boolean(updateInfo?.canDirectUpdate !== false && updateInfo?.portableUrl);
  const pkgBytes = useDirectZip
    ? updateInfo?.portableSizeBytes ?? 0
    : updateInfo?.installerSizeBytes ?? 0;

  const formatPublishedDate = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  const renderInlineTokens = (text: string) => {
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((part, idx) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return (
          <strong key={idx} className="font-semibold text-zinc-100">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
        return (
          <span
            key={idx}
            className="mx-0.5 inline-block rounded border border-[#2d323b] bg-[#1e2229] px-1.5 py-0.5 font-mono text-[10px] text-[#8dbec7]"
          >
            {part.slice(1, -1)}
          </span>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  const renderReleaseNotesBody = (raw: string) => {
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    const blocks: React.ReactNode[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (/^#{1,3}\s*commit log$/i.test(line)) {
        break;
      }
      if (line.startsWith("### ") || line.startsWith("## ")) {
        const heading = line.replace(/^#{2,3}\s+/, "");
        blocks.push(
          <div
            key={`h-${i}`}
            className="pt-2 first:pt-0 text-[11px] font-semibold uppercase tracking-wider text-[#74a8b3]"
          >
            {heading}
          </div>
        );
        continue;
      }
      if (line.startsWith("- ") || line.startsWith("* ")) {
        const content = line.slice(2).trim();
        blocks.push(
          <div
            key={`b-${i}`}
            className="flex items-start gap-2 rounded-md border border-[#222228] bg-[#16161a] px-3 py-2 text-xs text-zinc-300 leading-relaxed"
          >
            <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#5a9ca8] shrink-0" />
            <div className="min-w-0 flex-1">{renderInlineTokens(content)}</div>
          </div>
        );
        continue;
      }
      blocks.push(
        <p key={`p-${i}`} className="text-xs text-zinc-300 leading-relaxed">
          {renderInlineTokens(line)}
        </p>
      );
    }

    return blocks;
  };

  const publishedDateLabel = formatPublishedDate(updateInfo?.publishedAt);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="flex max-h-[86vh] w-full max-w-xl flex-col rounded-xl border border-[#2c2c32] bg-[#1b1b1e] overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2c2c32] bg-[#161618] px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#202c30] border border-[#345058] text-[#74a8b3]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Pembaruan Aplikasi
              </h2>
              <p className="text-xs text-zinc-400">
                AIShort • Sinkronisasi versi otomatis
              </p>
            </div>
          </div>

          <button
            onClick={() => setUpdateModalOpen(false)}
            disabled={downloadingUpdate}
            className="rounded-md border border-[#2c2c32] bg-[#242429] p-1.5 text-zinc-400 hover:text-white disabled:opacity-40 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {checkingUpdate && !updateInfo ? (
            <div className="flex flex-col items-center justify-center py-8 gap-3 text-zinc-400">
              <Loader2 className="h-6 w-6 animate-spin text-[#74a8b3]" />
              <span className="text-xs">Memeriksa pembaruan terbaru...</span>
            </div>
          ) : (
            <>
              {updateInfo && (
                <div
                  className={`rounded-lg border p-4 space-y-1.5 ${
                    hasUpdate
                      ? "border-emerald-500/40 bg-emerald-500/10"
                      : "border-[#2c2c32] bg-[#141416]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {hasUpdate ? (
                        <ArrowDownToLine className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-[#74a8b3]" />
                      )}
                      <span className="text-xs font-semibold text-zinc-100">
                        {hasUpdate
                          ? `Versi Baru Tersedia: v${updateInfo.latestVersion}`
                          : `Aplikasi Sudah Versi Terbaru (v${updateInfo.currentVersion})`}
                      </span>
                    </div>
                    <span className="rounded bg-[#222228] border border-[#32323a] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                      Terpasang: v{updateInfo.currentVersion} → Terbaru: v{updateInfo.latestVersion}
                    </span>
                  </div>

                  {hasUpdate && pkgBytes > 0 && (
                    <div className="text-[11px] text-zinc-400">
                      Ukuran paket pembaruan:{" "}
                      <span className="font-mono text-zinc-200">{formatBytes(pkgBytes)}</span>
                    </div>
                  )}
                </div>
              )}

              {updateInfo?.releaseNotes && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      Catatan Pembaruan • v{updateInfo.latestVersion}
                    </span>
                    {publishedDateLabel && (
                      <span className="text-[11px] text-zinc-500">
                        {publishedDateLabel}
                      </span>
                    )}
                  </div>
                  <div className="max-h-64 overflow-y-auto rounded-lg border border-[#2a2a31] bg-[#131316] p-3 space-y-2">
                    {renderReleaseNotesBody(updateInfo.releaseNotes)}
                  </div>
                </div>
              )}

              {downloadingUpdate && updateProgress && (
                <div className="rounded-lg border border-[#32464b] bg-[#141a1c] p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 font-medium text-zinc-100">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#74a8b3]" />
                      {updateProgress.status}
                    </span>
                    <span className="font-mono text-[#74a8b3]">
                      {updateProgress.percent.toFixed(0)}%
                      {updateProgress.speedMbps > 0
                        ? ` • ${updateProgress.speedMbps.toFixed(1)} MB/s`
                        : ""}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#242429]">
                    <div
                      className="h-full rounded-full bg-[#5a9ca8] transition-all duration-150"
                      style={{ width: `${Math.min(100, Math.max(3, updateProgress.percent))}%` }}
                    />
                  </div>
                  {updateProgress.totalBytes > 0 && (
                    <div className="text-[11px] font-mono text-zinc-400">
                      {formatBytes(updateProgress.downloadedBytes)} /{" "}
                      {formatBytes(updateProgress.totalBytes)}
                    </div>
                  )}
                </div>
              )}

              {updateError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                  {updateError}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#26262b] bg-[#151518] px-5 py-3 shrink-0">
          <button
            onClick={() => void checkForUpdates(false)}
            disabled={checkingUpdate || downloadingUpdate}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2e2e36] bg-[#222228] px-3 py-1.5 text-xs text-zinc-200 hover:bg-[#2a2a32] disabled:opacity-40 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
            <span>Cek Ulang</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setUpdateModalOpen(false)}
              disabled={downloadingUpdate}
              className="rounded-md border border-[#2e2e36] bg-[#222228] px-3.5 py-1.5 text-xs text-zinc-300 hover:text-white disabled:opacity-40 transition"
            >
              {hasUpdate ? "Nanti Saja" : "Tutup"}
            </button>

            {hasUpdate && (
              <button
                onClick={() => void runInstallUpdate()}
                disabled={!canDownload}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-[#08120e] hover:bg-emerald-400 disabled:opacity-50 transition"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span>Download &amp; Install Update</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
