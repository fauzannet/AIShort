import React, { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  Film,
  LayoutGrid,
  List,
  Loader2,
  Mic,
  Music,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../store/useEditorStore";
import { formatShortDuration } from "../lib/formatters";
import type { MasterAudioAsset, RawVideoAsset, VisualStylePreset } from "../types/editor";

const VIDEO_EXTS = new Set(["mp4", "mov", "mkv", "avi", "webm", "m4v"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "aac", "m4a", "ogg", "flac"]);

const PRESET_RULES = [
  {
    label: "Kuliner & Plating",
    text: "Fokus pada adegan memasak yang menggugah selera, jadikan hasil akhir makanan sebagai Hook 3 detik pertama, lalu tampilkan persiapan bahan, proses menumis/memasak cepat, hingga plating akhir.",
  },
  {
    label: "Review Produk / Unboxing",
    text: "Buka dengan Hook close-up produk paling estetis di 3 detik awal, lanjutkan dengan fitur utama dan reaksi pemakaian secara ritmis hingga closing shot.",
  },
  {
    label: "Travel & Sinematik",
    text: "Gunakan pemandangan paling megah sebagai Hook pembuka, susun transisi perjalanan secara berurutan dengan tempo dinamis mengikuti ketukan audio.",
  },
];

function getExt(filePath: string): string {
  const parts = filePath.split(".");
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "";
}

interface ContextMenuState {
  x: number;
  y: number;
  targetVideo?: RawVideoAsset;
  targetAudio?: { asset: MasterAudioAsset; kind: "master" | "bgm" };
}

export const LeftMediaPanel: React.FC = () => {
  const {
    leftTab,
    setLeftTab,
    rawVideos,
    masterAudio,
    bgmLibrary,
    directorRules,
    storylineSummary,
    setDirectorRules,
    addRawVideos,
    removeRawVideo,
    selectedRawVideoIds,
    selectRawVideo,
    removeSelectedRawVideos,
    clearAllRawVideos,
    loadMasterAudio,
    clearMasterAudio,
    addBgmAudioFiles,
    removeBgmFromLibrary,
    addAudioClipToTrack,
    setPreviewRawVideo,
    activeRawPreviewId,
    previewMode,
    runAutoGenerateCut,
    autoIncludeVisualSfx,
    setAutoIncludeVisualSfx,
    visualStylePreset,
    setVisualStylePreset,
    aiImageGenFallback,
    setAiImageGenFallback,
  } = useEditorStore(
    useShallow((s) => ({
      leftTab: s.leftTab,
      setLeftTab: s.setLeftTab,
      rawVideos: s.rawVideos,
      masterAudio: s.masterAudio,
      bgmLibrary: s.bgmLibrary,
      directorRules: s.directorRules,
      storylineSummary: s.storylineSummary,
      setDirectorRules: s.setDirectorRules,
      addRawVideos: s.addRawVideos,
      removeRawVideo: s.removeRawVideo,
      selectedRawVideoIds: s.selectedRawVideoIds,
      selectRawVideo: s.selectRawVideo,
      removeSelectedRawVideos: s.removeSelectedRawVideos,
      clearAllRawVideos: s.clearAllRawVideos,
      loadMasterAudio: s.loadMasterAudio,
      clearMasterAudio: s.clearMasterAudio,
      addBgmAudioFiles: s.addBgmAudioFiles,
      removeBgmFromLibrary: s.removeBgmFromLibrary,
      addAudioClipToTrack: s.addAudioClipToTrack,
      setPreviewRawVideo: s.setPreviewRawVideo,
      activeRawPreviewId: s.activeRawPreviewId,
      previewMode: s.previewMode,
      runAutoGenerateCut: s.runAutoGenerateCut,
      autoIncludeVisualSfx: s.autoIncludeVisualSfx,
      setAutoIncludeVisualSfx: s.setAutoIncludeVisualSfx,
      visualStylePreset: s.visualStylePreset,
      setVisualStylePreset: s.setVisualStylePreset,
      aiImageGenFallback: s.aiImageGenFallback,
      setAiImageGenFallback: s.setAiImageGenFallback,
    }))
  );

  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    window.addEventListener("click", closeMenu);
    return () => window.removeEventListener("click", closeMenu);
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const kind = event.payload.type;
        if (kind === "enter" || kind === "over") {
          setIsDraggingFiles(true);
        } else if (kind === "leave") {
          setIsDraggingFiles(false);
        } else if (kind === "drop") {
          setIsDraggingFiles(false);
          const paths = event.payload.paths ?? [];
          const videos = paths.filter((p) => VIDEO_EXTS.has(getExt(p)));
          const audios = paths.filter((p) => AUDIO_EXTS.has(getExt(p)));
          if (videos.length > 0) {
            void addRawVideos(videos);
          }
          if (audios.length > 0) {
            const state = useEditorStore.getState();
            if (state.leftTab === "audio" && state.masterAudio) {
              void addBgmAudioFiles(audios);
            } else {
              void loadMasterAudio(audios[0]);
              if (audios.length > 1) {
                void addBgmAudioFiles(audios.slice(1));
              }
            }
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [addRawVideos, loadMasterAudio, addBgmAudioFiles]);

  const handleBrowseVideos = async () => {
    const selected = await open({
      multiple: true,
      title: "Pilih Video Mentah",
      filters: [
        {
          name: "Video Files",
          extensions: ["mp4", "mov", "mkv", "avi", "webm", "m4v"],
        },
      ],
    });
    if (Array.isArray(selected) && selected.length > 0) {
      await addRawVideos(selected);
    } else if (typeof selected === "string") {
      await addRawVideos([selected]);
    }
  };

  const handleBrowseMasterAudio = async () => {
    const selected = await open({
      multiple: false,
      title: "Pilih Master Audio (Voiceover / Utama)",
      filters: [
        {
          name: "Audio Files",
          extensions: ["mp3", "wav", "m4a", "aac", "ogg", "flac"],
        },
      ],
    });
    if (typeof selected === "string") {
      await loadMasterAudio(selected);
    }
  };

  const handleBrowseBgm = async () => {
    const selected = await open({
      multiple: true,
      title: "Pilih Music Backsound (BGM)",
      filters: [
        {
          name: "Audio Files",
          extensions: ["mp3", "wav", "m4a", "aac", "ogg", "flac"],
        },
      ],
    });
    if (Array.isArray(selected) && selected.length > 0) {
      await addBgmAudioFiles(selected);
    } else if (typeof selected === "string") {
      await addBgmAudioFiles([selected]);
    }
  };

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rawVideos;
    return rawVideos.filter((v) => v.name.toLowerCase().includes(q));
  }, [rawVideos, searchQuery]);

  const filteredBgm = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bgmLibrary;
    return bgmLibrary.filter((b) => b.name.toLowerCase().includes(q));
  }, [bgmLibrary, searchQuery]);

  const openPanelContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({
      x: Math.min(e.clientX, window.innerWidth - 210),
      y: Math.min(e.clientY, window.innerHeight - 180),
    });
  };

  return (
    <aside
      onContextMenu={openPanelContextMenu}
      className={`relative flex h-full w-full flex-col border-r bg-[#18181b] overflow-hidden transition ${
        isDraggingFiles ? "border-[#74a8b3] ring-1 ring-[#74a8b3] inset-0" : "border-[#26262b]"
      }`}
    >
      <div className="grid grid-cols-3 border-b border-[#26262b] bg-[#141416] p-1 gap-1 shrink-0">
        <button
          onClick={() => setLeftTab("videos")}
          className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-medium transition ${
            leftTab === "videos"
              ? "bg-[#242429] text-[#74a8b3] border border-[#32323a]"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Film className="h-3.5 w-3.5" />
          <span>Media ({rawVideos.length})</span>
        </button>

        <button
          onClick={() => setLeftTab("audio")}
          className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-medium transition ${
            leftTab === "audio"
              ? "bg-[#242429] text-[#74a8b3] border border-[#32323a]"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Music className="h-3.5 w-3.5" />
          <span>Audio</span>
        </button>

        <button
          onClick={() => setLeftTab("rules")}
          className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-medium transition ${
            leftTab === "rules"
              ? "bg-[#242429] text-[#74a8b3] border border-[#32323a]"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>AI Rules</span>
        </button>
      </div>

      {leftTab !== "rules" && (
        <div className="flex items-center gap-1.5 border-b border-[#26262b] bg-[#161618] px-2.5 py-2 shrink-0">
          {leftTab === "videos" ? (
            <button
              onClick={() => void handleBrowseVideos()}
              className="inline-flex items-center gap-1 rounded bg-[#242429] border border-[#32323a] px-2.5 py-1 text-[11px] font-medium text-[#74a8b3] hover:bg-[#2c2c34] transition shrink-0"
            >
              <Plus className="h-3 w-3" />
              Import
            </button>
          ) : (
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => void handleBrowseMasterAudio()}
                className="inline-flex items-center gap-1 rounded bg-[#242429] border border-[#32323a] px-2 py-1 text-[11px] font-medium text-[#74a8b3] hover:bg-[#2c2c34] transition"
              >
                <Plus className="h-3 w-3" />
                Master
              </button>
              <button
                onClick={() => void handleBrowseBgm()}
                className="inline-flex items-center gap-1 rounded bg-[#242429] border border-[#32323a] px-2 py-1 text-[11px] font-medium text-blue-400 hover:bg-[#2c2c34] transition"
              >
                <Plus className="h-3 w-3" />
                BGM
              </button>
            </div>
          )}

          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              className="w-full rounded border border-[#2c2c32] bg-[#121214] pl-6 pr-2 py-1 text-[11px] text-zinc-200 placeholder-zinc-500 focus:border-[#74a8b3] focus:outline-none"
            />
          </div>

          {leftTab === "videos" && (
            <div className="flex items-center rounded border border-[#2c2c32] bg-[#121214] p-0.5 shrink-0">
              <button
                onClick={() => setViewMode("grid")}
                className={`rounded p-1 ${
                  viewMode === "grid" ? "bg-[#242429] text-[#74a8b3]" : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                <LayoutGrid className="h-3 w-3" />
              </button>
              <button
                onClick={() => setViewMode("list")}
                className={`rounded p-1 ${
                  viewMode === "list" ? "bg-[#242429] text-[#74a8b3]" : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                <List className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {leftTab === "videos" && selectedRawVideoIds.length > 1 && (
        <div className="flex items-center justify-between gap-2 border-b border-[#2c343b] bg-[#1a2226] px-2.5 py-1.5 text-[11px] shrink-0">
          <span className="font-medium text-[#7cb0ba]">
            {selectedRawVideoIds.length} video dipilih
          </span>
          <button
            onClick={() => removeSelectedRawVideos()}
            className="inline-flex items-center gap-1 rounded bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[10px] font-medium text-rose-300 hover:bg-rose-500/30 transition"
          >
            <Trash2 className="h-3 w-3" />
            Hapus ({selectedRawVideoIds.length})
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
        {leftTab === "videos" && (
          <>
            {filteredVideos.length === 0 ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-4 text-center text-xs text-zinc-500 gap-1.5">
                <Film className="h-7 w-7 text-zinc-600 mb-1" />
                <span className="text-zinc-300 font-medium">
                  {rawVideos.length === 0 ? "Media Pool Kosong" : "Tidak ditemukan"}
                </span>
                <span className="text-[11px] text-zinc-500 leading-relaxed">
                  Seret &amp; lepas video ke sini, klik kanan, atau tekan tombol{" "}
                  <span className="text-[#74a8b3]">+ Import</span>.
                </span>
              </div>
            ) : viewMode === "grid" ? (
              <div className="grid grid-cols-2 gap-2">
                {filteredVideos.map((video) => {
                  const isPreviewing =
                    previewMode === "raw" && activeRawPreviewId === video.id;
                  const isSelected = selectedRawVideoIds.includes(video.id);
                  return (
                    <div
                      key={video.id}
                      onClick={(e) => {
                        const orderedIds = filteredVideos.map((v) => v.id);
                        selectRawVideo(video.id, {
                          shiftKey: e.shiftKey,
                          ctrlKey: e.ctrlKey || e.metaKey,
                          orderedIds,
                        });
                        if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
                          setPreviewRawVideo(video.id);
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!selectedRawVideoIds.includes(video.id)) {
                          selectRawVideo(video.id, {
                            orderedIds: filteredVideos.map((v) => v.id),
                          });
                        }
                        setContextMenu({
                          x: Math.min(e.clientX, window.innerWidth - 210),
                          y: Math.min(e.clientY, window.innerHeight - 160),
                          targetVideo: video,
                        });
                      }}
                      className={`group flex flex-col rounded-md border overflow-hidden cursor-pointer select-none transition ${
                        isSelected
                          ? "border-[#74a8b3] bg-[#202629] ring-1 ring-[#74a8b3]/75"
                          : isPreviewing
                          ? "border-[#74a8b3]/60 bg-[#1c2023]"
                          : "border-[#26262b] bg-[#141416] hover:border-zinc-500"
                      }`}
                    >
                      <div className="relative aspect-video w-full bg-black overflow-hidden">
                        {video.thumbnailPath ? (
                          <img
                            src={convertFileSrc(video.thumbnailPath)}
                            alt={video.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-zinc-600">
                            <Film className="h-4 w-4" />
                          </div>
                        )}
                        <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 py-0.5 font-mono text-[9px] text-white">
                          {formatShortDuration(video.duration)}
                        </span>

                        {video.aiStatus === "analyzing" && (
                          <span className="absolute top-1 left-1 inline-flex items-center gap-1 rounded bg-black/80 px-1.5 py-0.5 text-[9px] text-[#74a8b3]">
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          </span>
                        )}
                        {video.aiStatus === "analyzed" && (
                          <span className="absolute top-1 left-1 inline-flex items-center gap-0.5 rounded bg-black/80 px-1.5 py-0.5 text-[9px] text-emerald-400">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            {video.sceneCount}
                          </span>
                        )}
                        {video.aiStatus === "error" && (
                          <span className="absolute top-1 left-1 rounded bg-rose-600/90 px-1 py-0.5 text-[9px] text-white">
                            Err
                          </span>
                        )}

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            removeRawVideo(video.id);
                          }}
                          title="Hapus video"
                          className="absolute top-1 right-1 rounded bg-black/75 p-1 text-zinc-300 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="px-2 py-1.5">
                        <div className="truncate text-[11px] font-medium text-zinc-200">
                          {video.name}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-1.5">
                {filteredVideos.map((video) => {
                  const isPreviewing =
                    previewMode === "raw" && activeRawPreviewId === video.id;
                  const isSelected = selectedRawVideoIds.includes(video.id);
                  return (
                    <div
                      key={video.id}
                      onClick={(e) => {
                        const orderedIds = filteredVideos.map((v) => v.id);
                        selectRawVideo(video.id, {
                          shiftKey: e.shiftKey,
                          ctrlKey: e.ctrlKey || e.metaKey,
                          orderedIds,
                        });
                        if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
                          setPreviewRawVideo(video.id);
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!selectedRawVideoIds.includes(video.id)) {
                          selectRawVideo(video.id, {
                            orderedIds: filteredVideos.map((v) => v.id),
                          });
                        }
                        setContextMenu({
                          x: Math.min(e.clientX, window.innerWidth - 210),
                          y: Math.min(e.clientY, window.innerHeight - 160),
                          targetVideo: video,
                        });
                      }}
                      className={`group flex items-center gap-2.5 rounded-md border p-1.5 cursor-pointer select-none transition ${
                        isSelected
                          ? "border-[#74a8b3] bg-[#202629] ring-1 ring-[#74a8b3]/75"
                          : isPreviewing
                          ? "border-[#74a8b3]/60 bg-[#1c2023]"
                          : "border-[#26262b] bg-[#141416] hover:border-zinc-600"
                      }`}
                    >
                      <div className="relative h-10 w-16 shrink-0 overflow-hidden rounded bg-black">
                        {video.thumbnailPath && (
                          <img
                            src={convertFileSrc(video.thumbnailPath)}
                            alt={video.name}
                            className="h-full w-full object-cover"
                          />
                        )}
                        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 font-mono text-[9px] text-white">
                          {formatShortDuration(video.duration)}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-zinc-100">
                          {video.name}
                        </div>
                        <div className="text-[10px] text-zinc-500">
                          {video.width}×{video.height} • {video.fps.toFixed(0)}fps
                          {video.aiStatus === "analyzed" ? ` • ${video.sceneCount} adegan` : ""}
                        </div>
                      </div>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRawVideo(video.id);
                        }}
                        className="rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {leftTab === "audio" && (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-0.5">
                <span className="flex items-center gap-1.5 text-[#74a8b3]">
                  <Mic className="h-3.5 w-3.5" />
                  Master Audio (Voiceover / Utama)
                </span>
              </div>

              {masterAudio ? (
                <div
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setContextMenu({
                      x: Math.min(e.clientX, window.innerWidth - 210),
                      y: Math.min(e.clientY, window.innerHeight - 160),
                      targetAudio: { asset: masterAudio, kind: "master" },
                    });
                  }}
                  className="group rounded-md border border-[#2c2c32] bg-[#141416] p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-zinc-100">
                        {masterAudio.name}
                      </div>
                      <div className="text-[10px] font-mono text-[#74a8b3]">
                        {masterAudio.duration.toFixed(2)}s • {masterAudio.beatTimes.length} beat
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => addAudioClipToTrack(masterAudio, "master")}
                        title="Tambah ke Track Master Audio"
                        className="rounded bg-[#242429] p-1 text-[#74a8b3] hover:bg-[#2c2c34] transition"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={clearMasterAudio}
                        title="Hapus Master Audio"
                        className="rounded p-1 text-zinc-400 hover:text-rose-400 transition"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex h-7 items-end gap-[2px] rounded bg-[#101012] px-1.5 py-1">
                    {masterAudio.waveformPeaks.slice(0, 52).map((peak, idx) => (
                      <div
                        key={idx}
                        className="flex-1 rounded-sm bg-[#5a9ca8]/80"
                        style={{ height: `${Math.round(peak * 100)}%` }}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-md border border-[#26262b] bg-[#141416] p-3 text-[11px] text-zinc-500">
                  Belum ada Master Audio. Klik <span className="text-[#74a8b3]">+ Master</span>, klik kanan, atau seret file audio ke sini.
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-[#26262b] pt-3">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-0.5">
                <span className="flex items-center gap-1.5 text-blue-400">
                  <Music className="h-3.5 w-3.5" />
                  Music Backsound ({filteredBgm.length})
                </span>
              </div>

              {filteredBgm.length === 0 ? (
                <div className="rounded-md border border-[#26262b] bg-[#141416] p-3 text-[11px] text-zinc-500">
                  Belum ada musik BGM. Klik <span className="text-blue-400">+ BGM</span> atau klik kanan untuk menambahkan music backsound.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredBgm.map((bgm) => (
                    <div
                      key={bgm.path}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setContextMenu({
                          x: Math.min(e.clientX, window.innerWidth - 210),
                          y: Math.min(e.clientY, window.innerHeight - 160),
                          targetAudio: { asset: bgm, kind: "bgm" },
                        });
                      }}
                      className="group flex items-center justify-between gap-2 rounded-md border border-[#26262b] bg-[#141416] px-2.5 py-2 hover:border-zinc-600 transition"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-zinc-100">
                          {bgm.name}
                        </div>
                        <div className="text-[10px] font-mono text-zinc-400">
                          {bgm.duration.toFixed(1)}s
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => addAudioClipToTrack(bgm, "bgm")}
                          title="Tambahkan ke Track Backsound"
                          className="inline-flex items-center gap-0.5 rounded bg-[#242429] border border-[#32323a] px-2 py-1 text-[10px] font-medium text-blue-400 hover:border-blue-400 transition"
                        >
                          <Plus className="h-3 w-3" />
                          Track
                        </button>
                        <button
                          onClick={() => removeBgmFromLibrary(bgm.path)}
                          title="Hapus dari library"
                          className="rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {leftTab === "rules" && (
          <div className="space-y-3 p-0.5">
            <div>
              <label className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5 mb-2">
                <Wand2 className="h-3.5 w-3.5 text-[#74a8b3]" />
                Instruksi Gaya Editing AI Director
              </label>
              <textarea
                rows={6}
                value={directorRules}
                onChange={(e) => setDirectorRules(e.target.value)}
                placeholder="Contoh: Fokus pada adegan memasak yang menggugah selera, jadikan hasil akhir makanan sebagai Hook 3 detik pertama..."
                className="w-full rounded-md border border-[#2c2c32] bg-[#141416] p-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#74a8b3] focus:outline-none leading-relaxed resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-zinc-400">
                Preset Cepat:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_RULES.map((preset) => (
                  <button
                    key={preset.label}
                    onClick={() => setDirectorRules(preset.text)}
                    className="rounded border border-[#2c2c32] bg-[#242429] px-2.5 py-1 text-[11px] text-zinc-300 hover:border-[#74a8b3] hover:text-white transition"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-3 flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-medium text-zinc-200">
                  Auto Caption + Gambar &amp; SFX
                </div>
                <p className="text-[11px] text-zinc-400">
                  Otomatis cari gambar referensi (Wikimedia, Stock HD &amp; Web) dan SFX ringan saat Auto-Cut.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAutoIncludeVisualSfx(!autoIncludeVisualSfx)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium shrink-0 transition ${
                  autoIncludeVisualSfx
                    ? "border-[#5a9ca8] bg-[#5a9ca8]/20 text-[#9cc8d1]"
                    : "border-[#2c2c32] bg-[#242429] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {autoIncludeVisualSfx ? "Aktif" : "Mati"}
              </button>
            </div>

            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-200">
                  Gaya Visual Gambar
                </span>
                <select
                  value={visualStylePreset}
                  onChange={(e) => setVisualStylePreset(e.target.value as VisualStylePreset)}
                  className="rounded border border-[#2c2c32] bg-[#1b1b20] px-2 py-1 text-[11px] text-zinc-200 focus:border-[#74a8b3] focus:outline-none cursor-pointer"
                >
                  <option value="auto">Otomatis</option>
                  <option value="editorial">Editorial / Fakta</option>
                  <option value="food">Kuliner / Foto Sajian</option>
                  <option value="history">Sejarah / Arsip</option>
                  <option value="cinematic">Sinematik / Dramatis</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1 border-t border-[#242429]">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-zinc-200">
                    Fallback AI Image Generator
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Pakai OpenAI / 9router (/images/generations) bila web tidak menemukan gambar cocok.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAiImageGenFallback(!aiImageGenFallback)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium shrink-0 transition ${
                    aiImageGenFallback
                      ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-300"
                      : "border-[#2c2c32] bg-[#242429] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {aiImageGenFallback ? "Aktif" : "Mati"}
                </button>
              </div>
            </div>

            {storylineSummary && (
              <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-3 space-y-1">
                <div className="text-[11px] font-semibold text-[#74a8b3]">
                  Ringkasan Storyline AI:
                </div>
                <p className="text-xs text-zinc-200 leading-relaxed">
                  {storylineSummary}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 rounded-md border border-[#32323a] bg-[#1e1e22] py-1 text-xs shadow-xl"
        >
          {contextMenu.targetVideo ? (
            <>
              <button
                onClick={() => {
                  setPreviewRawVideo(contextMenu.targetVideo!.id);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-[#2a2a32]"
              >
                Preview Video
              </button>
              <button
                onClick={() => {
                  if (
                    selectedRawVideoIds.length > 1 &&
                    selectedRawVideoIds.includes(contextMenu.targetVideo!.id)
                  ) {
                    removeSelectedRawVideos();
                  } else {
                    removeRawVideo(contextMenu.targetVideo!.id);
                  }
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-rose-400 hover:bg-[#2a2a32]"
              >
                {selectedRawVideoIds.length > 1 &&
                selectedRawVideoIds.includes(contextMenu.targetVideo!.id)
                  ? `Hapus ${selectedRawVideoIds.length} Video Terpilih`
                  : "Hapus dari Media Pool"}
              </button>
            </>
          ) : contextMenu.targetAudio ? (
            <>
              <button
                onClick={() => {
                  addAudioClipToTrack(contextMenu.targetAudio!.asset, "master");
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-[#2a2a32]"
              >
                Tambah ke Track Master Audio
              </button>
              <button
                onClick={() => {
                  addAudioClipToTrack(contextMenu.targetAudio!.asset, "bgm");
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-[#2a2a32]"
              >
                Tambah ke Track Backsound
              </button>
            </>
          ) : leftTab === "audio" ? (
            <>
              <button
                onClick={() => {
                  setContextMenu(null);
                  void handleBrowseMasterAudio();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[#74a8b3] hover:bg-[#2a2a32]"
              >
                Import Master Audio...
              </button>
              <button
                onClick={() => {
                  setContextMenu(null);
                  void handleBrowseBgm();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-blue-400 hover:bg-[#2a2a32]"
              >
                Import Music Backsound...
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => {
                  setContextMenu(null);
                  void handleBrowseVideos();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[#74a8b3] hover:bg-[#2a2a32]"
              >
                Import Video Mentah...
              </button>
              <button
                onClick={() => {
                  setContextMenu(null);
                  void runAutoGenerateCut();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-[#2a2a32]"
              >
                Auto-Generate Cut
              </button>
              {rawVideos.length > 0 && (
                <button
                  onClick={() => {
                    clearAllRawVideos();
                    setContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-rose-400 hover:bg-[#2a2a32]"
                >
                  Hapus Semua Media
                </button>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
};
