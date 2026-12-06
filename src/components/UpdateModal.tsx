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
  const pkgName = useDirectZip
    ? updateInfo?.portableName || (updateInfo ? `AIShort_${updateInfo.latestVersion}_Portable.zip` : "")
    : updateInfo?.installerName;
  const pkgBytes = useDirectZip
    ? updateInfo?.portableSizeBytes ?? 0
    : updateInfo?.installerSizeBytes ?? 0;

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
                Pembaruan Aplikasi (GitHub Releases)
              </h2>
              <p className="text-xs text-zinc-400">
                Fauzannet/AIShort • Sinkronisasi versi otomatis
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
              <span className="text-xs">Memeriksa pembaruan terbaru di GitHub...</span>
            </div>
          ) : (
            <>
              {updateInfo && (
                <div
                  className={`rounded-lg border p-4 space-y-2 ${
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
                      Terpasang: v{updateInfo.currentVersion} → GitHub: v{updateInfo.latestVersion}
                    </span>
                  </div>

                  {pkgName && (
                    <div className="text-[11px] text-zinc-400">
                      {useDirectZip ? "Update Langsung (Tanpa Setup):" : "Paket Installer:"}{" "}
                      <span className="font-mono text-zinc-200">{pkgName}</span>
                      {pkgBytes > 0 ? ` (${formatBytes(pkgBytes)})` : ""}
                    </div>
                  )}
                </div>
              )}

              {updateInfo?.releaseNotes && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Catatan Pembaruan / LOG ({updateInfo.releaseTitle})
                  </div>
                  <div className="max-h-56 overflow-y-auto rounded-lg border border-[#2a2a31] bg-[#131316] p-3.5 text-xs text-zinc-200 whitespace-pre-wrap leading-relaxed font-sans">
                    {updateInfo.releaseNotes}
                  </div>
                </div>
              )}

              {updateInfo?.releaseUrl && (
                <div className="rounded-md border border-[#282830] bg-[#141417] px-3 py-2 text-[11px] text-zinc-400 flex items-center justify-between gap-2">
                  <span>Halaman Release:</span>
                  <span className="font-mono text-[10px] text-zinc-300 select-all truncate">
                    {updateInfo.releaseUrl}
                  </span>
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
