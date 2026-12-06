import React from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  Cpu,
  Download,
  Film,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../store/useEditorStore";
import { formatBytes, formatDownloadSpeed } from "../lib/formatters";

export const SetupWizardModal: React.FC = () => {
  const {
    setupWizardOpen,
    setSetupWizardOpen,
    envStatus,
    checkingEnv,
    installingEngines,
    setupProgress,
    setupError,
    cacheSizeBytes,
    refreshEnvironment,
    changeStorageDirectory,
    clearAppCache,
    runAutoInstallEngines,
    cancelAutoInstallEngines,
  } = useEditorStore(
    useShallow((s) => ({
      setupWizardOpen: s.setupWizardOpen,
      setSetupWizardOpen: s.setSetupWizardOpen,
      envStatus: s.envStatus,
      checkingEnv: s.checkingEnv,
      installingEngines: s.installingEngines,
      setupProgress: s.setupProgress,
      setupError: s.setupError,
      cacheSizeBytes: s.cacheSizeBytes,
      refreshEnvironment: s.refreshEnvironment,
      changeStorageDirectory: s.changeStorageDirectory,
      clearAppCache: s.clearAppCache,
      runAutoInstallEngines: s.runAutoInstallEngines,
      cancelAutoInstallEngines: s.cancelAutoInstallEngines,
    }))
  );

  if (!setupWizardOpen) return null;

  const handleChooseFolder = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Pilih Folder Penyimpanan Engine, Model AI & Cache",
      defaultPath: envStatus?.storageDir,
    });
    if (typeof selected === "string" && selected.trim()) {
      await changeStorageDirectory(selected);
    }
  };

  const missingEngine =
    !envStatus?.ffmpegInstalled ||
    !envStatus?.ffprobeInstalled ||
    !envStatus?.ollamaInstalled ||
    !envStatus?.ollamaRunning;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-[#2c2c32] bg-[#1b1b1e] overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#2c2c32] px-5 py-3.5 bg-[#161618] shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#242429] border border-[#32323a] text-[#74a8b3]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Zero-Config Environment Setup
              </h2>
              <p className="text-xs text-zinc-400">
                Pemeriksaan otomatis FFmpeg, Ollama Local AI Engine, dan akselerasi GPU
              </p>
            </div>
          </div>

          <button
            onClick={() => setSetupWizardOpen(false)}
            title="Tutup jendela setup"
            className="rounded-md border border-[#2c2c32] bg-[#242429] p-1.5 text-zinc-400 hover:text-white hover:border-zinc-500 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {checkingEnv && !envStatus ? (
            <div className="flex flex-col items-center justify-center py-10 gap-3 text-zinc-400">
              <Loader2 className="h-7 w-7 animate-spin text-[#74a8b3]" />
              <p className="text-xs">Mendeteksi sistem, GPU, FFmpeg, dan Ollama...</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-lg border border-[#2c2c32] bg-[#141416] p-3.5 flex items-start gap-3">
                  <div className="mt-0.5 text-[#74a8b3]">
                    <Film className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100">
                        FFmpeg &amp; FFprobe
                      </span>
                      {envStatus?.ffmpegInstalled && envStatus?.ffprobeInstalled ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" /> Siap
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-400">
                          <XCircle className="h-3 w-3" /> Belum Ada
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400 truncate">
                      {envStatus?.ffmpegPath ?? "Akan diunduh ke folder penyimpanan"}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-[#2c2c32] bg-[#141416] p-3.5 flex items-start gap-3">
                  <div className="mt-0.5 text-zinc-300">
                    <Server className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100">
                        Ollama AI Engine
                      </span>
                      {envStatus?.ollamaRunning ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" /> Online
                        </span>
                      ) : envStatus?.ollamaInstalled ? (
                        <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-400">
                          Terinstal (Offline)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-400">
                          <XCircle className="h-3 w-3" /> Belum Ada
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400 truncate">
                      {envStatus?.ollamaPath ?? "Akan diunduh ke folder penyimpanan"}
                    </p>
                  </div>
                </div>
              </div>

              {envStatus?.hardware && (
                <div className="rounded-lg border border-[#2c2c32] bg-[#141416] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                      <Cpu className="h-3.5 w-3.5 text-[#74a8b3]" />
                      Spesifikasi Hardware ({envStatus.hardware.deviceTier})
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        envStatus.hardware.isGpuAccelerated
                          ? "bg-[#5a9ca8]/15 text-[#74a8b3] border border-[#74a8b3]/30"
                          : "bg-[#242429] text-zinc-300 border border-[#32323a]"
                      }`}
                    >
                      {envStatus.hardware.encoderBadge}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div className="rounded-md bg-[#1b1b1e] border border-[#28282f] px-3 py-2">
                      <div className="text-[11px] text-zinc-500">GPU / VRAM</div>
                      <div className="mt-0.5 font-medium text-zinc-200 truncate">
                        {envStatus.hardware.gpuName}
                        {envStatus.hardware.gpuVramGb
                          ? ` (${envStatus.hardware.gpuVramGb.toFixed(1)} GB)`
                          : ""}
                      </div>
                    </div>
                    <div className="rounded-md bg-[#1b1b1e] border border-[#28282f] px-3 py-2">
                      <div className="text-[11px] text-zinc-500">Prosesor</div>
                      <div className="mt-0.5 font-medium text-zinc-200 truncate">
                        {envStatus.hardware.cpuBrand} ({envStatus.hardware.cpuCores} Threads)
                      </div>
                    </div>
                    <div className="rounded-md bg-[#1b1b1e] border border-[#28282f] px-3 py-2">
                      <div className="text-[11px] text-zinc-500">Memori &amp; OS</div>
                      <div className="mt-0.5 font-medium text-zinc-200">
                        {envStatus.hardware.ramGb.toFixed(1)} GB RAM • {envStatus.hardware.os}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-md border border-[#28282f] bg-[#18181b] px-3 py-2 text-[11px] text-zinc-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Rekomendasi Model:{" "}
                      <strong className="text-[#74a8b3]">
                        {envStatus.hardware.recommendedVisionModel}
                      </strong>{" "}
                      (Vision) +{" "}
                      <strong className="text-zinc-100">
                        {envStatus.hardware.recommendedDirectorModel}
                      </strong>{" "}
                      (Director)
                    </span>
                  </div>
                </div>
              )}

              {envStatus && (
                <div className="rounded-lg border border-[#2c2c32] bg-[#141416] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
                      <HardDrive className="h-3.5 w-3.5 text-[#74a8b3]" />
                      Lokasi Download Engine, Model AI &amp; Cache
                    </span>
                    <div className="flex items-center gap-2">
                      {!envStatus.isPortableMode && (
                        <button
                          onClick={() =>
                            void changeStorageDirectory(envStatus.portableDir)
                          }
                          disabled={checkingEnv || installingEngines}
                          className="rounded-md border border-[#2c2c32] bg-[#242429] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:text-white hover:border-zinc-500 disabled:opacity-50 transition"
                        >
                          Mode Portable (Sebelah .exe)
                        </button>
                      )}
                      <button
                        onClick={() => void handleChooseFolder()}
                        disabled={checkingEnv || installingEngines}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#32323a] bg-[#242429] px-2.5 py-1 text-[11px] font-medium text-zinc-100 hover:border-[#74a8b3] hover:text-[#74a8b3] disabled:opacity-50 transition"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Pilih Folder...
                      </button>
                    </div>
                  </div>

                  <div className="rounded-md bg-[#1b1b1e] border border-[#28282f] px-3 py-2 text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-400">Folder Utama:</span>
                      <span className="font-mono text-zinc-200 truncate">
                        {envStatus.storageDir}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-400">Model AI (Ollama):</span>
                      <span className="font-mono text-[#74a8b3] truncate">
                        {envStatus.modelsDir}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#26262d]">
                      <span className="text-zinc-400">
                        Cache Thumbnail &amp; Frame ({formatBytes(cacheSizeBytes)})
                      </span>
                      <button
                        onClick={() => void clearAppCache()}
                        disabled={checkingEnv || installingEngines}
                        className="inline-flex items-center gap-1 rounded bg-[#242429] px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:text-rose-300 disabled:opacity-50 transition"
                      >
                        <Trash2 className="h-3 w-3" />
                        Bersihkan Cache
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {(installingEngines || setupProgress || setupError) && (
          <div className="border-t border-[#2c2c32] bg-[#161618] px-5 py-3 space-y-2.5 shrink-0">
            {(installingEngines || setupProgress) && (
              <div className="rounded-lg border border-[#2c2c32] bg-[#141416] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-100 flex items-center gap-2">
                    {installingEngines && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#74a8b3]" />
                    )}
                    {setupProgress?.message ?? "Menyiapkan komponen..."}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[#74a8b3]">
                      {(setupProgress?.percent ?? 0).toFixed(1)}%
                      {formatDownloadSpeed(setupProgress?.speedMbps)
                        ? ` • ${formatDownloadSpeed(setupProgress?.speedMbps)}`
                        : ""}
                    </span>
                    {installingEngines && (
                      <button
                        type="button"
                        onClick={() => void cancelAutoInstallEngines()}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 transition"
                      >
                        <XCircle className="h-3 w-3" />
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#242429]">
                  <div
                    className="h-full rounded-full bg-[#5a9ca8] transition-all duration-150"
                    style={{
                      width: `${Math.min(100, Math.max(2, setupProgress?.percent ?? 0))}%`,
                    }}
                  />
                </div>
                {setupProgress && setupProgress.totalBytes && (
                  <div className="text-[11px] text-zinc-400 font-mono">
                    {formatBytes(setupProgress.downloadedBytes)} /{" "}
                    {formatBytes(setupProgress.totalBytes)}
                  </div>
                )}
              </div>
            )}

            {setupError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
                {setupError}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-[#2c2c32] bg-[#161618] px-5 py-3.5 shrink-0">
          <button
            onClick={() => void refreshEnvironment()}
            disabled={checkingEnv || installingEngines}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2c2c32] bg-[#242429] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:text-white hover:border-zinc-500 disabled:opacity-50 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingEnv ? "animate-spin" : ""}`} />
            Cek Ulang Sistem
          </button>

          <div className="flex items-center gap-2">
            {missingEngine ? (
              <button
                onClick={() => void runAutoInstallEngines()}
                disabled={installingEngines || checkingEnv}
                className="inline-flex items-center gap-2 rounded-md bg-[#5a9ca8] px-4 py-2 text-xs font-semibold text-[#0b0c0e] hover:bg-[#6cb0bd] disabled:opacity-50 transition"
              >
                {installingEngines ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                {installingEngines ? "Menginstal Engine..." : "Install Engine Otomatis"}
              </button>
            ) : (
              <button
                onClick={() => setSetupWizardOpen(false)}
                className="inline-flex items-center gap-2 rounded-md bg-[#5a9ca8] px-5 py-2 text-xs font-semibold text-[#0b0c0e] hover:bg-[#6cb0bd] transition"
              >
                <ShieldCheck className="h-4 w-4" />
                Masuk ke Studio
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
