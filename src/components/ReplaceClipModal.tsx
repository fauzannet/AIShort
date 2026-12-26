import React from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Film, RefreshCw, Sparkles, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../store/useEditorStore";

export const ReplaceClipModal: React.FC = () => {
  const {
    replaceTargetClipId,
    setReplaceTargetClipId,
    timelineClips,
    candidateScenes,
    replaceClipWithCandidate,
  } = useEditorStore(
    useShallow((s) => ({
      replaceTargetClipId: s.replaceTargetClipId,
      setReplaceTargetClipId: s.setReplaceTargetClipId,
      timelineClips: s.timelineClips,
      candidateScenes: s.candidateScenes,
      replaceClipWithCandidate: s.replaceClipWithCandidate,
    }))
  );

  if (!replaceTargetClipId) return null;

  const targetClip = timelineClips.find((c) => c.id === replaceTargetClipId);
  if (!targetClip) return null;

  const currentClipSources = new Set(
    timelineClips.map((c) => `${c.sourcePath}::${c.sourceStart.toFixed(2)}`)
  );

  const sortedCandidates = [...candidateScenes].sort((a, b) => {
    const sa = a.clipScore ?? a.visualScore * 10;
    const sb = b.clipScore ?? b.visualScore * 10;
    return sb - sa;
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl border border-[#2c2c32] bg-[#1b1b1e] overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#2c2c32] bg-[#161618] px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2.5">
            <RefreshCw className="h-4 w-4 text-[#7cb0ba]" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Ganti Klip: [{targetClip.role}] {targetClip.label}
              </h3>
              <p className="text-[11px] text-zinc-400">
                Pilih adegan lain dari hasil analisis AI (frame gelap/teks logo otomatis disaring)
              </p>
            </div>
          </div>
          <button
            onClick={() => setReplaceTargetClipId(null)}
            className="rounded-md border border-[#2c2c32] bg-[#242429] p-1.5 text-zinc-400 hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {sortedCandidates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#2c2c32] py-10 text-center text-xs text-zinc-400">
              Belum ada daftar kandidat adegan tersimpan. Jalankan Auto-Generate Cut terlebih dahulu.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {sortedCandidates.map((cand) => {
                const isSameAsTarget =
                  cand.sourcePath === targetClip.sourcePath &&
                  Math.abs(cand.sourceStart - targetClip.sourceStart) < 0.1;
                const alreadyUsedElsewhere =
                  !isSameAsTarget &&
                  currentClipSources.has(
                    `${cand.sourcePath}::${cand.sourceStart.toFixed(2)}`
                  );
                const lunaScore = Math.round(cand.clipScore ?? cand.visualScore * 10);
                const signals = cand.signalTags ?? [];

                return (
                  <div
                    key={cand.segmentId}
                    onClick={() => replaceClipWithCandidate(targetClip.id, cand)}
                    className={`flex items-start gap-3 rounded-lg border p-2.5 cursor-pointer transition ${
                      isSameAsTarget
                        ? "border-[#5a9ca8] bg-[#1c2629]"
                        : "border-[#2c2c32] bg-[#141416] hover:border-[#5a9ca8]/60"
                    }`}
                  >
                    <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded bg-black border border-[#2c2c32]">
                      {cand.thumbnailPath ? (
                        <img
                          src={convertFileSrc(cand.thumbnailPath)}
                          alt={cand.shortTag}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-zinc-600">
                          <Film className="h-4 w-4" />
                        </div>
                      )}
                      <span className="absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 py-0.5 font-mono text-[9px] text-white">
                        {cand.sourceStart.toFixed(1)}s
                      </span>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-semibold text-zinc-100">
                          {cand.shortTag}
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold shrink-0 ${
                            lunaScore >= 85
                              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                              : "bg-[#5a9ca8]/15 text-[#8dbec7]"
                          }`}
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          {lunaScore}/100
                        </span>
                      </div>
                      <div className="truncate text-[10px] text-zinc-400">
                        {cand.videoName} • maks {cand.maxDuration.toFixed(1)}s
                        {alreadyUsedElsewhere ? " • Sedang dipakai" : ""}
                      </div>
                      {signals.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {signals.map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-[#222229] border border-[#30303a] px-1.5 py-0.5 text-[9px] font-medium text-zinc-300"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                      <p className="line-clamp-2 text-[11px] text-zinc-400 leading-snug">
                        {cand.actionDescription}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
