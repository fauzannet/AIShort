import type {
  AiSpeedTelemetryEvent,
  HardwareInfo,
  WhisperComputeDevice,
} from "../types/editor";

export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export function formatShortDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return `${safe.toFixed(1)}s`;
}

export function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatProcessDurationId(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  if (safe < 1) {
    return "<1 detik";
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) {
    return `${secs} detik`;
  }
  if (secs === 0) {
    return `${mins} menit`;
  }
  return `${mins} menit ${secs} detik`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 MB";
  }
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return `${gb.toFixed(2)} GB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

export function formatDownloadSpeed(speedMbps?: number | null): string {
  if (!speedMbps || !Number.isFinite(speedMbps) || speedMbps <= 0.005) {
    return "";
  }
  if (speedMbps >= 1) {
    return `${speedMbps.toFixed(1)} MB/s`;
  }
  return `${Math.round(speedMbps * 1024)} KB/s`;
}

export function resolveWhisperEffectiveDeviceLabel(
  device: WhisperComputeDevice,
  hw?: HardwareInfo | null
): string {
  const cpuInfo = hw?.cpuCores ? `CPU (${hw.cpuCores} core)` : "CPU";
  const gpuLabel = hw?.gpuName && hw.gpuName !== "Unknown GPU" ? hw.gpuName : "GPU";
  if (device === "cpu") {
    return cpuInfo;
  }
  if (device === "vulkan") {
    return hw?.whisperVulkanSupported === false
      ? "GPU Vulkan (Fallback CPU)"
      : `GPU Vulkan (${gpuLabel})`;
  }
  if (device === "cuda") {
    if (hw?.whisperCudaSupported) {
      return `GPU CUDA (${hw.gpuName})`;
    }
    return hw?.whisperVulkanSupported ? "GPU CUDA → Vulkan" : "GPU CUDA";
  }
  if (hw?.whisperCudaSupported) {
    return `Auto → CUDA (${hw.gpuName})`;
  }
  if (hw?.whisperVulkanSupported) {
    return `Auto → Vulkan (${gpuLabel})`;
  }
  return hw ? `Auto → ${cpuInfo}` : "Auto (CUDA → Vulkan → CPU)";
}

export function formatTelemetrySpeedSummary(evt: AiSpeedTelemetryEvent): string {
  const isTransientWait =
    evt.tokensPerSec == null &&
    evt.realtimeFactor == null &&
    (evt.evalTokens ?? 0) === 0;
  if (isTransientWait) {
    const label = evt.speedTier.includes("Membaca") ? "Membaca Input" : "Memuat";
    return `${label} • ${(evt.latencyMs / 1000).toFixed(1)}s`;
  }
  const parts: string[] = [];
  if (evt.realtimeFactor != null) {
    parts.push(`${evt.realtimeFactor.toFixed(1)}x speed`);
  }
  if (evt.tokensPerSec != null) {
    parts.push(`${evt.tokensPerSec.toFixed(1)} tok/s`);
  }
  if (parts.length > 0) {
    return parts.join(" • ");
  }
  return `${(evt.latencyMs / 1000).toFixed(1)}s`;
}
