import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeftRight,
  Boxes,
  Captions,
  CheckCircle2,
  Download,
  Film,
  Globe,
  Headphones,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Mic,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  Type,
  Wand2,
  X,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "../store/useEditorStore";
import {
  formatShortDuration,
  resolveWhisperEffectiveDeviceLabel,
} from "../lib/formatters";
import {
  getSingleAudioPreviewStatus,
  previewSingleAudioFile,
  stopSingleAudioPreview,
} from "../lib/tauriApi";
import type {
  MasterAudioAsset,
  RawVideoAsset,
  VisualStylePreset,
  WhisperComputeDevice,
} from "../types/editor";
import {
  getTransitionSpec,
  TRANSITION_CATALOG,
  TRANSITION_CATEGORIES,
  type TransitionCategory,
} from "../lib/transitions";
import {
  buildCssFilterString,
  FILTER_CATALOG,
  FILTER_CATEGORIES,
  type FilterCategory,
} from "../lib/filters";
import { TransitionMiniPreview } from "./TransitionMiniPreview";
import filterPreviewFallbackImg from "../assets/transition-a.jpg";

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

const LivePlayheadBadge: React.FC = React.memo(() => {
  const spanRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const sync = (t: number) => {
      if (spanRef.current) {
        spanRef.current.textContent = `@${t.toFixed(1)}s`;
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
    <span ref={spanRef} className="font-mono text-[10px] text-[#8dbec7]">
      @{useEditorStore.getState().currentTime.toFixed(1)}s
    </span>
  );
});

function foldAccentsLower(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const QUICK_CAP_STOPWORDS = new Set([
  "yang", "dan", "atau", "dari", "untuk", "pada", "dengan", "dalam", "akan",
  "ini", "itu", "juga", "justru", "karena", "adalah", "oleh", "sudah", "belum",
  "tidak", "bukan", "sangat", "lebih", "bisa", "dapat", "sebagai", "seperti",
  "ketika", "saat", "jika", "maka", "tapi", "namun", "serta", "sejak", "zaman",
  "menariknya", "sejarahnya", "termasuk", "terutama", "kemudian", "hingga",
  "kini", "selain", "bahkan", "welcome", "series", "seris", "makanan", "mewah",
  "hidangan", "istimewa", "pusat", "penghasil", "peradaban", "kuno", "elite",
]);

function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);
  if (minLen >= 4 && (a.includes(b) || b.includes(a))) return 0.9;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  let sim = 1 - dp[b.length] / Math.max(1, maxLen);
  let pref = 0;
  while (pref < minLen && a[pref] === b[pref]) pref += 1;
  if (pref >= 3) sim = Math.min(0.95, sim + 0.08);
  return Math.max(0, sim);
}

function findWordMatchInCues(
  word: string,
  cues: { text: string; timelineStart: number; timelineEnd: number; words?: { word: string; start: number; end: number }[] }[],
  minStartSec: number
): { status: "matched" | "fuzzy" | "intro" | "pending"; time?: number; matchedWord?: string } {
  const tokens = foldAccentsLower(word)
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0 || cues.length === 0) {
    return { status: "pending" };
  }
  const flat: { tok: string; raw: string; start: number }[] = [];
  for (const cue of cues) {
    if (cue.words && cue.words.length > 0) {
      for (const w of cue.words) {
        const t = foldAccentsLower(w.word).replace(/[^a-z0-9-]/g, "");
        if (t) flat.push({ tok: t, raw: w.word.trim(), start: w.start });
      }
    } else {
      const parts = cue.text.split(/\s+/).filter(Boolean);
      const span = Math.max(0.2, cue.timelineEnd - cue.timelineStart);
      parts.forEach((p, idx) => {
        const t = foldAccentsLower(p).replace(/[^a-z0-9-]/g, "");
        if (t) {
          flat.push({
            tok: t,
            raw: p.trim(),
            start: cue.timelineStart + (span * idx) / Math.max(1, parts.length),
          });
        }
      });
    }
  }
  let introTime: number | undefined;
  for (let i = 0; i <= flat.length - tokens.length; i += 1) {
    let ok = true;
    for (let j = 0; j < tokens.length; j += 1) {
      const wt = flat[i + j].tok;
      const kt = tokens[j];
      if (wt !== kt && !(kt.length >= 4 && wt.includes(kt)) && !(wt.length >= 4 && kt.includes(wt))) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const st = flat[i].start;
      if (st >= minStartSec - 0.15) {
        return { status: "matched", time: Math.max(minStartSec, st) };
      }
      if (introTime === undefined) introTime = st;
    }
  }
  let bestFuzzy: { sim: number; start: number; raw: string } | null = null;
  for (const item of flat) {
    if (item.start < minStartSec - 0.15) continue;
    for (const kt of tokens) {
      if (kt.length < 3) continue;
      const sim = tokenSimilarity(item.tok, kt);
      if (sim >= 0.56 && (!bestFuzzy || sim > bestFuzzy.sim)) {
        bestFuzzy = { sim, start: Math.max(minStartSec, item.start), raw: item.raw };
      }
    }
  }
  if (bestFuzzy) {
    return {
      status: "fuzzy",
      time: bestFuzzy.start,
      matchedWord: bestFuzzy.raw.replace(/^[,.;:!?()"']+|[,.;:!?()"']+$/g, ""),
    };
  }
  if (introTime !== undefined) {
    return { status: "intro", time: introTime };
  }
  return { status: "pending" };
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
    defaultBgmCatalog,
    isDownloadingDefaultBgm,
    defaultBgmProgress,
    downloadDefaultBgm,
    deleteDefaultBgmTrackFromDisk,
    ytAudioCatalog,
    ytAudioOnlineResults,
    ytAudioLoading,
    ytAudioSearchingOnline,
    downloadingYtAudioIds,
    ytAudioError,
    loadYtAudioLibrary,
    searchYtAudioOnline,
    clearYtAudioOnlineResults,
    downloadYtAudioTrackItem,
    addYtAudioToTimeline,
    deleteYtAudioTrackItem,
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
    addRawVideosToTimeline,
    subtitleCues,
    subtitleModelId,
    setSubtitleModelId,
    subtitleLanguage,
    setSubtitleLanguage,
    subtitleDevice,
    setSubtitleDevice,
    envStatus,
    whisperModels,
    isGeneratingSubtitles,
    isDownloadingWhisperModel,
    subtitleProgress,
    runAutoGenerateSubtitles,
    clearSubtitles,
    updateSubtitleCue,
    deleteSubtitleCue,
    setSelectedSubtitleId,
    addTextClip,
    setCurrentTime,
    setModelManagerOpen,
    visualCues,
    isGeneratingVisualSfx,
    visualSfxProgress,
    runAutoGenerateVisualSfx,
    addManualVisualCueWithSearch,
    clearVisualCues,
    setSelectedVisualId,
    suggestedVisualWords,
    addSuggestedVisualWords,
    removeSuggestedVisualWord,
    clearSuggestedVisualWords,
    timelineClips,
    runRemoveSilenceOnClip,
    isRemovingSilence,
    selectedTransitionClipId,
    selectedClipId,
    transitionMode,
    setClipTransition,
    applyTransitionToAllClips,
    applyFilterToAllClips,
    updateClipProps,
    selectTransitionBoundary,
    setDraggedTransitionId,
  } = useEditorStore(
    useShallow((s) => ({
      leftTab: s.leftTab,
      setLeftTab: s.setLeftTab,
      rawVideos: s.rawVideos,
      masterAudio: s.masterAudio,
      bgmLibrary: s.bgmLibrary,
      defaultBgmCatalog: s.defaultBgmCatalog,
      isDownloadingDefaultBgm: s.isDownloadingDefaultBgm,
      defaultBgmProgress: s.defaultBgmProgress,
      downloadDefaultBgm: s.downloadDefaultBgm,
      deleteDefaultBgmTrackFromDisk: s.deleteDefaultBgmTrackFromDisk,
      ytAudioCatalog: s.ytAudioCatalog,
      ytAudioOnlineResults: s.ytAudioOnlineResults,
      ytAudioLoading: s.ytAudioLoading,
      ytAudioSearchingOnline: s.ytAudioSearchingOnline,
      downloadingYtAudioIds: s.downloadingYtAudioIds,
      ytAudioError: s.ytAudioError,
      loadYtAudioLibrary: s.loadYtAudioLibrary,
      searchYtAudioOnline: s.searchYtAudioOnline,
      clearYtAudioOnlineResults: s.clearYtAudioOnlineResults,
      downloadYtAudioTrackItem: s.downloadYtAudioTrackItem,
      addYtAudioToTimeline: s.addYtAudioToTimeline,
      deleteYtAudioTrackItem: s.deleteYtAudioTrackItem,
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
      addRawVideosToTimeline: s.addRawVideosToTimeline,
      subtitleCues: s.subtitleCues,
      subtitleModelId: s.subtitleModelId,
      setSubtitleModelId: s.setSubtitleModelId,
      subtitleLanguage: s.subtitleLanguage,
      setSubtitleLanguage: s.setSubtitleLanguage,
      subtitleDevice: s.subtitleDevice,
      setSubtitleDevice: s.setSubtitleDevice,
      envStatus: s.envStatus,
      whisperModels: s.whisperModels,
      isGeneratingSubtitles: s.isGeneratingSubtitles,
      isDownloadingWhisperModel: s.isDownloadingWhisperModel,
      subtitleProgress: s.subtitleProgress,
      runAutoGenerateSubtitles: s.runAutoGenerateSubtitles,
      clearSubtitles: s.clearSubtitles,
      updateSubtitleCue: s.updateSubtitleCue,
      deleteSubtitleCue: s.deleteSubtitleCue,
      setSelectedSubtitleId: s.setSelectedSubtitleId,
      addTextClip: s.addTextClip,
      setCurrentTime: s.setCurrentTime,
      setModelManagerOpen: s.setModelManagerOpen,
      visualCues: s.visualCues,
      isGeneratingVisualSfx: s.isGeneratingVisualSfx,
      visualSfxProgress: s.visualSfxProgress,
      runAutoGenerateVisualSfx: s.runAutoGenerateVisualSfx,
      addManualVisualCueWithSearch: s.addManualVisualCueWithSearch,
      clearVisualCues: s.clearVisualCues,
      setSelectedVisualId: s.setSelectedVisualId,
      suggestedVisualWords: s.suggestedVisualWords,
      addSuggestedVisualWords: s.addSuggestedVisualWords,
      removeSuggestedVisualWord: s.removeSuggestedVisualWord,
      clearSuggestedVisualWords: s.clearSuggestedVisualWords,
      timelineClips: s.timelineClips,
      runRemoveSilenceOnClip: s.runRemoveSilenceOnClip,
      isRemovingSilence: s.isRemovingSilence,
      selectedTransitionClipId: s.selectedTransitionClipId,
      selectedClipId: s.selectedClipId,
      transitionMode: s.transitionMode,
      setClipTransition: s.setClipTransition,
      applyTransitionToAllClips: s.applyTransitionToAllClips,
      applyFilterToAllClips: s.applyFilterToAllClips,
      updateClipProps: s.updateClipProps,
      selectTransitionBoundary: s.selectTransitionBoundary,
      setDraggedTransitionId: s.setDraggedTransitionId,
    }))
  );

  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [suggestInput, setSuggestInput] = useState("");
  const [manualVisualInput, setManualVisualInput] = useState("");
  const [addingManualVisual, setAddingManualVisual] = useState(false);
  const [manualVisualNote, setManualVisualNote] = useState<string | null>(null);
  const [showBgmPackDrawer, setShowBgmPackDrawer] = useState(false);
  const [transitionCategory, setTransitionCategory] = useState<"Semua" | TransitionCategory>("Semua");
  const [transitionSearch, setTransitionSearch] = useState("");
  const [hoveredTransitionId, setHoveredTransitionId] = useState<string | null>(null);
  const [transitionDefaultDur, setTransitionDefaultDur] = useState(0.35);
  const [filterCategory, setFilterCategory] = useState<"Semua" | FilterCategory>("Semua");
  const [filterSearch, setFilterSearch] = useState("");
  const [filterDefaultIntensity, setFilterDefaultIntensity] = useState(1.0);
  const [ytAudioSearch, setYtAudioSearch] = useState("");
  const [ytAudioGenre, setYtAudioGenre] = useState<string>("Semua");

  useEffect(() => {
    if (leftTab === "yt_audio" && ytAudioCatalog.length === 0 && !ytAudioLoading) {
      void loadYtAudioLibrary();
    }
  }, [leftTab, ytAudioCatalog.length, ytAudioLoading, loadYtAudioLibrary]);

  const ytAudioDownloadedCount = useMemo(
    () => ytAudioCatalog.filter((t) => t.downloaded).length,
    [ytAudioCatalog]
  );

  const ytAudioGenres = useMemo(() => {
    const base = [
      "Semua",
      "Terunduh",
      "Lo-Fi & Chill",
      "Upbeat & Vlog",
      "Sinematik",
      "Hip-Hop & Beat",
      "Akustik & Retro",
      "Emosional",
    ];
    return ytAudioOnlineResults.length > 0 ? [...base, "Hasil Online"] : base;
  }, [ytAudioOnlineResults.length]);

  const displayedYtAudioTracks = useMemo(() => {
    const sourceList =
      ytAudioGenre === "Hasil Online"
        ? ytAudioOnlineResults
        : ytAudioOnlineResults.length > 0 && ytAudioGenre === "Semua" && ytAudioSearch.trim().length > 0
          ? [
              ...ytAudioCatalog.filter((t) => {
                const q = ytAudioSearch.trim().toLowerCase();
                return (
                  t.title.toLowerCase().includes(q) ||
                  t.artist.toLowerCase().includes(q) ||
                  t.genre.toLowerCase().includes(q) ||
                  t.mood.toLowerCase().includes(q)
                );
              }),
              ...ytAudioOnlineResults,
            ]
          : ytAudioCatalog;

    const q = ytAudioSearch.trim().toLowerCase();
    return sourceList.filter((item) => {
      if (ytAudioGenre === "Terunduh") {
        if (!item.downloaded) return false;
      } else if (ytAudioGenre !== "Semua" && ytAudioGenre !== "Hasil Online") {
        if (item.genre !== ytAudioGenre) return false;
      }
      if (!q || ytAudioGenre === "Hasil Online") return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.artist.toLowerCase().includes(q) ||
        item.genre.toLowerCase().includes(q) ||
        item.mood.toLowerCase().includes(q)
      );
    });
  }, [ytAudioCatalog, ytAudioOnlineResults, ytAudioGenre, ytAudioSearch]);

  const filteredFilters = useMemo(() => {
    const q = filterSearch.trim().toLowerCase();
    return FILTER_CATALOG.filter((item) => {
      if (filterCategory !== "Semua" && item.category !== filterCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [filterCategory, filterSearch]);

  const activeFilterCount = useMemo(
    () => timelineClips.filter((c) => (c.colorPreset ?? "none") !== "none").length,
    [timelineClips]
  );

  const targetFilterClip = useMemo(() => {
    if (selectedClipId) {
      const sel = timelineClips.find((c) => c.id === selectedClipId);
      if (sel) return sel;
    }
    const t = useEditorStore.getState().currentTime;
    const atPlayhead = timelineClips.find((c) => t >= c.timelineStart && t < c.timelineEnd);
    return atPlayhead ?? timelineClips[0] ?? null;
  }, [selectedClipId, timelineClips]);

  const filteredTransitions = useMemo(() => {
    const q = transitionSearch.trim().toLowerCase();
    return TRANSITION_CATALOG.filter((item) => {
      if (transitionCategory !== "Semua" && item.category !== transitionCategory) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q);
    });
  }, [transitionCategory, transitionSearch]);

  const activeTransitionCount = useMemo(
    () =>
      timelineClips.filter((c, i) => i > 0 && getTransitionSpec(c.transitionIn ?? transitionMode).id !== "cut")
        .length,
    [timelineClips, transitionMode]
  );

  const targetBoundaryClipId = useMemo(() => {
    if (selectedTransitionClipId && timelineClips.some((c, i) => i > 0 && c.id === selectedTransitionClipId)) {
      return selectedTransitionClipId;
    }
    if (selectedClipId && timelineClips.some((c, i) => i > 0 && c.id === selectedClipId)) {
      return selectedClipId;
    }
    return timelineClips.length >= 2 ? timelineClips[1].id : null;
  }, [selectedTransitionClipId, selectedClipId, timelineClips]);
  const [playingBgmPath, setPlayingBgmPath] = useState<string | null>(null);
  const [bgmPreviewTime, setBgmPreviewTime] = useState(0);

  const stopBgmPreview = () => {
    void stopSingleAudioPreview().catch(() => {});
    setPlayingBgmPath(null);
    setBgmPreviewTime(0);
  };

  const toggleBgmPreview = (filePath: string) => {
    if (!filePath) return;
    if (playingBgmPath === filePath) {
      stopBgmPreview();
      return;
    }
    setPlayingBgmPath(filePath);
    setBgmPreviewTime(0);
    void previewSingleAudioFile(filePath, 0)
      .then((st) => {
        if (!st.playing) {
          stopBgmPreview();
        }
      })
      .catch(() => {
        stopBgmPreview();
      });
  };

  useEffect(() => {
    if (!playingBgmPath) return;
    const timer = window.setInterval(() => {
      void getSingleAudioPreviewStatus()
        .then((st) => {
          if (!st.playing || st.path !== playingBgmPath) {
            setPlayingBgmPath(null);
            setBgmPreviewTime(0);
          } else {
            setBgmPreviewTime(st.positionSec);
          }
        })
        .catch(() => {});
    }, 150);
    return () => window.clearInterval(timer);
  }, [playingBgmPath]);

  useEffect(() => {
    return () => {
      void stopSingleAudioPreview().catch(() => {});
    };
  }, []);

  const missingDefaultBgmCount = useMemo(
    () => defaultBgmCatalog.filter((item) => !item.downloaded).length,
    [defaultBgmCatalog]
  );

  const minVisualIntroSec = useMemo(() => {
    const lastEnd = subtitleCues.length > 0 ? subtitleCues[subtitleCues.length - 1].timelineEnd : 0;
    return lastEnd >= 12 ? 10 : 0;
  }, [subtitleCues]);

  const captionQuickSuggestions = useMemo(() => {
    if (subtitleCues.length === 0) return [];
    const existingSet = new Set(suggestedVisualWords.map((w) => foldAccentsLower(w.trim())));
    const found: string[] = [];
    const seen = new Set<string>();
    const pushCandidate = (raw: string) => {
      const cleaned = raw.trim().replace(/^[,.;:!?()"']+|[,.;:!?()"']+$/g, "");
      const folded = foldAccentsLower(cleaned);
      if (!cleaned || folded.length < 3 || QUICK_CAP_STOPWORDS.has(folded)) return;
      if (existingSet.has(folded) || seen.has(folded)) return;
      seen.add(folded);
      found.push(cleaned);
    };
    const flatTokens: { raw: string; start: number; cueStart: boolean }[] = [];
    for (const cue of subtitleCues) {
      const parts = cue.text.trim().split(/\s+/).filter(Boolean);
      parts.forEach((p, idx) => {
        flatTokens.push({ raw: p, start: cue.timelineStart, cueStart: idx === 0 });
      });
    }
    for (let i = 0; i < flatTokens.length; i += 1) {
      if (flatTokens[i].start < minVisualIntroSec) continue;
      const curClean = flatTokens[i].raw.replace(/^[,.;:!?()"']+|[,.;:!?()"']+$/g, "");
      const curFold = foldAccentsLower(curClean);
      if (i + 1 < flatTokens.length) {
        const nextClean = flatTokens[i + 1].raw.replace(/^[,.;:!?()"']+|[,.;:!?()"']+$/g, "");
        if (
          (curFold === "pohon" || curFold === "wilayah" || curFold === "kota" || curFold === "black") &&
          nextClean.length >= 2
        ) {
          pushCandidate(`${curClean} ${nextClean}`);
          i += 1;
          continue;
        }
      }
      if (/^[A-ZÀ-Ý]/.test(curClean) && curClean.length >= 4 && !flatTokens[i].cueStart) {
        pushCandidate(curClean);
      }
      if (found.length >= 6) break;
    }
    return found.slice(0, 6);
  }, [subtitleCues, suggestedVisualWords, minVisualIntroSec]);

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
      className={`relative flex h-full w-full flex-row border-r bg-[#18181b] overflow-hidden transition ${
        isDraggingFiles ? "border-[#74a8b3] ring-1 ring-[#74a8b3] inset-0" : "border-[#26262b]"
      }`}
    >
      <nav className="flex w-14 shrink-0 flex-col items-center overflow-y-auto border-r border-[#26262b] bg-[#131316] py-1.5 gap-1 select-none">
        {(
          [
            { id: "videos", label: "Media", icon: Film, badge: rawVideos.length > 0 ? String(rawVideos.length) : "" },
            { id: "audio", label: "Audio", icon: Music, badge: "" },
            { id: "yt_audio", label: "YT Audio", icon: Headphones, badge: ytAudioDownloadedCount > 0 ? String(ytAudioDownloadedCount) : "" },
            { id: "captions", label: "Caption", icon: Captions, badge: subtitleCues.length > 0 ? String(subtitleCues.length) : "" },
            { id: "visuals", label: "Gambar", icon: ImageIcon, badge: visualCues.length > 0 ? String(visualCues.length) : "" },
            { id: "filters", label: "Filter", icon: Palette, badge: activeFilterCount > 0 ? String(activeFilterCount) : "" },
            { id: "transitions", label: "Transisi", icon: ArrowLeftRight, badge: activeTransitionCount > 0 ? String(activeTransitionCount) : "" },
            { id: "rules", label: "AI Rules", icon: Sparkles, badge: "" },
          ] as const
        ).map((tab) => {
          const IconComp = tab.icon;
          const active = leftTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setLeftTab(tab.id)}
              className={`relative flex w-12 flex-col items-center justify-center gap-1 rounded-md py-2 text-[10px] font-medium transition ${
                active
                  ? "bg-[#22282d] text-[#74a8b3] border border-[#34494f]"
                  : "text-zinc-400 hover:bg-[#1c1c21] hover:text-zinc-200 border border-transparent"
              }`}
            >
              <IconComp className="h-4 w-4 shrink-0" />
              <span className="leading-none">{tab.label}</span>
              {tab.badge && (
                <span className="absolute right-1 top-1 rounded-full bg-[#5a9ca8]/25 px-1 font-mono text-[8px] leading-tight text-[#8dbec7]">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
      {(leftTab === "videos" || leftTab === "audio") && (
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
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => addRawVideosToTimeline(selectedRawVideoIds)}
              className="inline-flex items-center gap-1 rounded bg-[#5a9ca8]/20 border border-[#5a9ca8]/50 px-2 py-0.5 text-[10px] font-medium text-[#8dbec7] hover:bg-[#5a9ca8]/30 transition"
            >
              <Plus className="h-3 w-3" />
              Timeline
            </button>
            <button
              onClick={() => removeSelectedRawVideos()}
              className="inline-flex items-center gap-1 rounded bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[10px] font-medium text-rose-300 hover:bg-rose-500/30 transition"
            >
              <Trash2 className="h-3 w-3" />
              Hapus
            </button>
          </div>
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
              <div
                className="grid gap-2"
                style={{ gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))" }}
              >
                {filteredVideos.map((video) => {
                  const isPreviewing =
                    previewMode === "raw" && activeRawPreviewId === video.id;
                  const isSelected = selectedRawVideoIds.includes(video.id);
                  return (
                    <div
                      key={video.id}
                      draggable
                      onDragStart={(e) => {
                        const dragIds =
                          isSelected && selectedRawVideoIds.length > 0
                            ? selectedRawVideoIds
                            : [video.id];
                        e.dataTransfer.effectAllowed = "copy";
                        e.dataTransfer.setData(
                          "application/x-aishort-video-ids",
                          JSON.stringify(dragIds)
                        );
                      }}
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
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        addRawVideosToTimeline([video.id]);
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
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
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
                            addRawVideosToTimeline([video.id]);
                          }}
                          title="Masukkan langsung ke Timeline (dengan suara asli)"
                          className="absolute top-1 right-7 rounded bg-[#5a9ca8] p-1 text-[#0d1113] opacity-0 group-hover:opacity-100 hover:bg-[#74a8b3] transition shadow"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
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
                      draggable
                      onDragStart={(e) => {
                        const dragIds =
                          isSelected && selectedRawVideoIds.length > 0
                            ? selectedRawVideoIds
                            : [video.id];
                        e.dataTransfer.effectAllowed = "copy";
                        e.dataTransfer.setData(
                          "application/x-aishort-video-ids",
                          JSON.stringify(dragIds)
                        );
                      }}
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
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        addRawVideosToTimeline([video.id]);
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
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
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
                          addRawVideosToTimeline([video.id]);
                        }}
                        title="Masukkan ke Timeline"
                        className="rounded bg-[#242429] border border-[#32323a] p-1 text-[#74a8b3] opacity-0 group-hover:opacity-100 hover:border-[#74a8b3] transition"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>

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
                {defaultBgmCatalog.length > 0 && (
                  <button
                    onClick={() => setShowBgmPackDrawer((prev) => !prev)}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal border transition ${
                      showBgmPackDrawer
                        ? "border-blue-500/60 bg-blue-500/15 text-blue-300"
                        : "border-[#2f2f38] bg-[#1a1a20] text-zinc-300 hover:border-blue-400/60 hover:text-blue-300"
                    }`}
                  >
                    <Download className="h-3 w-3" />
                    <span>
                      {missingDefaultBgmCount > 0
                        ? `Paket GitHub (${missingDefaultBgmCount})`
                        : "Paket GitHub"}
                    </span>
                  </button>
                )}
              </div>

              {showBgmPackDrawer && defaultBgmCatalog.length > 0 && (
                <div className="rounded-md border border-[#2a3342] bg-[#131720] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-zinc-200">
                        Musik Backsound Default (GitHub)
                      </div>
                      <div className="text-[9px] text-zinc-400 truncate">
                        Disimpan ke folder bawaan aplikasi (default-bgm)
                      </div>
                    </div>
                    {missingDefaultBgmCount > 0 && (
                      <button
                        disabled={isDownloadingDefaultBgm}
                        onClick={() => void downloadDefaultBgm()}
                        className="inline-flex items-center gap-1 rounded bg-blue-500/20 border border-blue-400/50 px-2 py-1 text-[10px] font-semibold text-blue-300 hover:bg-blue-500/30 disabled:opacity-50 shrink-0 transition"
                      >
                        {isDownloadingDefaultBgm ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Download className="h-3 w-3" />
                        )}
                        <span>Unduh Semua ({missingDefaultBgmCount})</span>
                      </button>
                    )}
                  </div>

                  {isDownloadingDefaultBgm && defaultBgmProgress && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-blue-300">
                        <span className="truncate">{defaultBgmProgress.message}</span>
                        <span className="font-mono shrink-0">{defaultBgmProgress.pct}%</span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-[#1e2430]">
                        <div
                          className="h-full bg-blue-400 transition-all duration-200"
                          style={{ width: `${Math.max(4, defaultBgmProgress.pct)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="space-y-1">
                    {defaultBgmCatalog.map((item) => {
                      const activeThis =
                        isDownloadingDefaultBgm && defaultBgmProgress?.currentId === item.id;
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded border border-[#242a36] bg-[#161a23] px-2 py-1.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11px] font-medium text-zinc-100">
                              {item.label}
                            </div>
                            <div className="text-[9px] font-mono text-zinc-400">
                              {item.durationSec.toFixed(1)}s • {item.sizeLabel}
                            </div>
                          </div>
                          {item.downloaded ? (
                            <div className="flex items-center gap-1 shrink-0">
                              {item.localPath && (
                                <button
                                  onClick={() => toggleBgmPreview(item.localPath!)}
                                  title={
                                    playingBgmPath === item.localPath
                                      ? "Hentikan preview"
                                      : "Putar preview"
                                  }
                                  className={`rounded p-1 border transition ${
                                    playingBgmPath === item.localPath
                                      ? "border-blue-400/70 bg-blue-500/20 text-blue-300"
                                      : "border-[#2f3542] bg-[#1b202b] text-zinc-300 hover:border-blue-400/60 hover:text-blue-300"
                                  }`}
                                >
                                  {playingBgmPath === item.localPath ? (
                                    <Pause className="h-3 w-3" />
                                  ) : (
                                    <Play className="h-3 w-3" />
                                  )}
                                </button>
                              )}
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 border border-emerald-500/40 px-1.5 py-0.5 text-[9px] font-medium text-emerald-300">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                Tersimpan
                              </span>
                              <button
                                disabled={isDownloadingDefaultBgm}
                                onClick={() => {
                                  if (item.localPath && playingBgmPath === item.localPath) {
                                    stopBgmPreview();
                                  }
                                  void deleteDefaultBgmTrackFromDisk(item.id, item.localPath);
                                }}
                                title="Hapus file audio dari folder aplikasi"
                                className="rounded p-1 text-zinc-500 hover:text-rose-400 transition"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              disabled={isDownloadingDefaultBgm}
                              onClick={() => void downloadDefaultBgm([item.id])}
                              className="inline-flex items-center gap-1 rounded border border-[#324056] bg-[#1d2534] px-2 py-0.5 text-[10px] font-medium text-blue-300 hover:border-blue-400 disabled:opacity-50 shrink-0 transition"
                            >
                              {activeThis ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              <span>Unduh</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {filteredBgm.length === 0 ? (
                <div className="rounded-md border border-[#26262b] bg-[#141416] p-3 text-[11px] text-zinc-500">
                  Belum ada musik BGM. Klik <span className="text-blue-400">+ BGM</span> atau klik kanan untuk menambahkan music backsound.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredBgm.map((bgm) => {
                    const isPlayingThis = playingBgmPath === bgm.path;
                    const progressPct =
                      isPlayingThis && bgm.duration > 0
                        ? Math.min(100, (bgmPreviewTime / bgm.duration) * 100)
                        : 0;
                    return (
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
                        className={`group relative overflow-hidden flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 transition ${
                          isPlayingThis
                            ? "border-blue-500/70 bg-[#151a24]"
                            : "border-[#26262b] bg-[#141416] hover:border-zinc-600"
                        }`}
                      >
                        <button
                          onClick={() => toggleBgmPreview(bgm.path)}
                          title={isPlayingThis ? "Hentikan musik" : "Putar preview musik"}
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition ${
                            isPlayingThis
                              ? "border-blue-400 bg-blue-500/20 text-blue-300"
                              : "border-[#32323a] bg-[#1d1d22] text-zinc-300 hover:border-blue-400 hover:text-blue-300"
                          }`}
                        >
                          {isPlayingThis ? (
                            <Pause className="h-3.5 w-3.5" />
                          ) : (
                            <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-zinc-100">
                            {bgm.name}
                          </div>
                          <div className="text-[10px] font-mono text-zinc-400">
                            {isPlayingThis
                              ? `${bgmPreviewTime.toFixed(1)}s / ${bgm.duration.toFixed(1)}s`
                              : `${bgm.duration.toFixed(1)}s`}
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
                            onClick={() => {
                              if (isPlayingThis) stopBgmPreview();
                              removeBgmFromLibrary(bgm.path);
                            }}
                            title="Hapus dari library"
                            className="rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 hover:text-rose-400 transition"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        {isPlayingThis && (
                          <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#1e2636]">
                            <div
                              className="h-full bg-blue-400 transition-all duration-150"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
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

        {leftTab === "captions" && (
          <div className="space-y-3 p-0.5">
            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-violet-300">
                  <Captions className="h-4 w-4" />
                  Auto Caption (Whisper)
                </span>
                <button
                  onClick={() => setModelManagerOpen(true, "whisper")}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-violet-300 hover:underline"
                >
                  <Boxes className="h-3 w-3" />
                  Kelola Model
                </button>
              </div>

              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Otomatis membaca suara dari <strong>Video di Timeline / Media Pool</strong> atau <strong>Master Audio</strong>.
              </p>

              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={subtitleModelId}
                  onChange={(e) => setSubtitleModelId(e.target.value)}
                  disabled={isGeneratingSubtitles || isDownloadingWhisperModel}
                  className="w-full rounded border border-[#2c2c32] bg-[#1b1b20] px-2 py-1 text-[11px] text-zinc-100 focus:border-violet-400 focus:outline-none"
                >
                  {(whisperModels.length > 0
                    ? whisperModels
                    : [
                        { id: "tiny", label: "Tiny Float16", sizeLabel: "~75 MB", installed: false },
                        { id: "base", label: "Base Float16", sizeLabel: "~142 MB", installed: false },
                        { id: "small-q5_1", label: "Small Q5_1", sizeLabel: "~190 MB", installed: false },
                        { id: "small-q8_0", label: "Small Q8_0", sizeLabel: "~264 MB", installed: false },
                        { id: "small", label: "Small Float16", sizeLabel: "~466 MB", installed: false },
                        { id: "medium-q5_0", label: "Medium Q5_0", sizeLabel: "~539 MB", installed: false },
                        { id: "medium-q8_0", label: "Medium Q8_0", sizeLabel: "~823 MB", installed: false },
                        { id: "medium", label: "Medium Float16", sizeLabel: "~1.46 GB", installed: false },
                        { id: "large-v3-turbo-q5_0", label: "Large v3 Turbo Q5_0", sizeLabel: "~574 MB", installed: false },
                        { id: "large-v3-turbo-q8_0", label: "Large v3 Turbo Q8_0", sizeLabel: "~874 MB", installed: false },
                        { id: "large-v3-turbo", label: "Large v3 Turbo Float16", sizeLabel: "~1.55 GB", installed: false },
                        { id: "large-v3-q5_0", label: "Large v3 Q5_0", sizeLabel: "~1.08 GB", installed: false },
                        { id: "large-v3", label: "Large v3 Float16", sizeLabel: "~2.95 GB", installed: false },
                      ]
                  ).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} {m.installed ? "(Ready)" : `(${m.sizeLabel})`}
                    </option>
                  ))}
                </select>

                <select
                  value={subtitleLanguage}
                  onChange={(e) => setSubtitleLanguage(e.target.value)}
                  disabled={isGeneratingSubtitles || isDownloadingWhisperModel}
                  className="w-full rounded border border-[#2c2c32] bg-[#1b1b20] px-2 py-1 text-[11px] text-zinc-100 focus:border-violet-400 focus:outline-none"
                >
                  <option value="id">Indonesia</option>
                  <option value="en">English</option>
                  <option value="auto">Auto Detect</option>
                </select>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="text-zinc-400">Engine / Device Whisper</span>
                  <span className="font-mono text-violet-300 truncate">
                    {resolveWhisperEffectiveDeviceLabel(subtitleDevice, envStatus?.hardware)}
                  </span>
                </div>
                <select
                  value={subtitleDevice}
                  onChange={(e) => setSubtitleDevice(e.target.value as WhisperComputeDevice)}
                  disabled={isGeneratingSubtitles || isDownloadingWhisperModel}
                  className="w-full rounded border border-[#2c2c32] bg-[#1b1b20] px-2 py-1 text-[11px] text-zinc-100 focus:border-violet-400 focus:outline-none"
                >
                  <option value="auto">
                    Auto ({envStatus?.hardware?.whisperCudaSupported ? "GPU CUDA → Vulkan → CPU" : envStatus?.hardware?.whisperVulkanSupported ? "GPU Vulkan → CPU" : "CPU"})
                  </option>
                  <option value="cuda">
                    GPU CUDA {envStatus?.hardware?.whisperCudaSupported ? `(${envStatus.hardware.gpuName})` : ""}
                  </option>
                  <option value="vulkan">GPU Vulkan</option>
                  <option value="cpu">
                    CPU Only {envStatus?.hardware?.cpuCores ? `(${envStatus.hardware.cpuCores} core)` : ""}
                  </option>
                </select>
              </div>

              {(isGeneratingSubtitles || isDownloadingWhisperModel) && subtitleProgress && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] text-violet-300">
                    <span className="truncate">{subtitleProgress.message}</span>
                    <span className="font-mono">{subtitleProgress.pct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#24242a]">
                    <div
                      className="h-full bg-violet-400 transition-all"
                      style={{ width: `${subtitleProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void runAutoGenerateSubtitles()}
                  disabled={isGeneratingSubtitles || isDownloadingWhisperModel}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-violet-600/85 hover:bg-violet-500 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white transition"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {isGeneratingSubtitles
                      ? "Mentranskripsi..."
                      : subtitleCues.length > 0
                        ? "Regenerate Caption"
                        : "Generate Auto-Caption"}
                  </span>
                </button>
                {subtitleCues.length > 0 && (
                  <button
                    onClick={clearSubtitles}
                    disabled={isGeneratingSubtitles}
                    title="Hapus semua caption"
                    className="rounded-md border border-[#2c2c32] bg-[#1b1b20] p-1.5 text-zinc-400 hover:text-rose-400 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => addTextClip("Teks Baru", useEditorStore.getState().currentTime)}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#2c2c32] bg-[#1b1b20] px-2.5 py-2 text-[11px] font-medium text-emerald-300 hover:border-emerald-500/50 transition"
              >
                <Type className="h-3.5 w-3.5" />
                <span>+ Tambah Teks</span>
              </button>
              <button
                onClick={() => void runRemoveSilenceOnClip()}
                disabled={timelineClips.length === 0 || isRemovingSilence}
                title="Potong jeda hening panjang (>0.45s) dari klip video aktif"
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#2c2c32] bg-[#1b1b20] px-2.5 py-2 text-[11px] font-medium text-[#8dbec7] hover:border-[#74a8b3]/60 disabled:opacity-40 transition"
              >
                {isRemovingSilence ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Scissors className="h-3.5 w-3.5" />
                )}
                <span>Hapus Jeda</span>
              </button>
            </div>

            {subtitleCues.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-400 px-0.5">
                  <span>Edit Transkrip ({subtitleCues.length})</span>
                  <button
                    onClick={() => setSelectedSubtitleId(subtitleCues[0].id)}
                    className="text-[10px] text-violet-300 hover:underline"
                  >
                    Atur Gaya →
                  </button>
                </div>
                <div className="space-y-1 max-h-[340px] overflow-y-auto pr-0.5">
                  {subtitleCues.map((cue) => (
                    <div
                      key={cue.id}
                      onClick={() => {
                        setCurrentTime(cue.timelineStart);
                        setSelectedSubtitleId(cue.id);
                      }}
                      className="flex items-center gap-1.5 rounded border border-[#26262b] bg-[#141416] p-1.5 hover:border-violet-400/50 transition cursor-pointer"
                    >
                      <span className="font-mono text-[9px] text-violet-300 w-10 shrink-0">
                        {cue.timelineStart.toFixed(1)}s
                      </span>
                      <input
                        type="text"
                        value={cue.text}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateSubtitleCue(cue.id, { text: e.target.value }, false)
                        }
                        className="flex-1 min-w-0 bg-transparent text-[11px] text-zinc-100 focus:outline-none border-b border-transparent focus:border-violet-400/60"
                      />
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteSubtitleCue(cue.id);
                        }}
                        className="p-0.5 text-zinc-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {leftTab === "visuals" && (
          <div className="space-y-3 p-0.5">
            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[#8dbec7]">
                  <ImageIcon className="h-4 w-4" />
                  Auto Gambar &amp; SFX
                </span>
                {visualCues.length > 0 && (
                  <span className="font-mono text-[10px] text-[#8dbec7]">
                    {visualCues.length} item
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Cari gambar referensi relevan (Wikimedia, Pexels/Unsplash, Web) + SFX berdasarkan caption.
              </p>

              {isGeneratingVisualSfx && visualSfxProgress && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] text-[#8dbec7]">
                    <span className="truncate">{visualSfxProgress.message}</span>
                    <span className="font-mono">{visualSfxProgress.pct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#24242a]">
                    <div
                      className="h-full bg-[#5a9ca8] transition-all"
                      style={{ width: `${visualSfxProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void runAutoGenerateVisualSfx()}
                  disabled={isGeneratingVisualSfx || isGeneratingSubtitles}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#5a9ca8] hover:bg-[#6cb0bd] disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-[#0b0d0e] transition"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {isGeneratingVisualSfx
                      ? "Mencari Gambar..."
                      : visualCues.length > 0
                        ? "Regenerate Gambar"
                        : "Generate Gambar & SFX"}
                  </span>
                </button>
                {visualCues.length > 0 && (
                  <button
                    onClick={clearVisualCues}
                    disabled={isGeneratingVisualSfx}
                    className="rounded-md border border-[#2c2c32] bg-[#1b1b20] p-1.5 text-zinc-400 hover:text-rose-400 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-zinc-200">
                  Tambah Gambar Manual (Cari Otomatis)
                </span>
                <LivePlayheadBadge />
              </div>
              <p className="text-[10px] text-zinc-400 leading-relaxed">
                Ketik konteks atau nama objek/tempat, gambar referensi langsung dicarikan dan dipasang di posisi playhead.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!manualVisualInput.trim() || addingManualVisual) return;
                  setAddingManualVisual(true);
                  setManualVisualNote(null);
                  void addManualVisualCueWithSearch(manualVisualInput)
                    .then((res) => {
                      if (res.ok || res.count > 0) {
                        setManualVisualInput("");
                        setManualVisualNote(null);
                      } else {
                        setManualVisualInput("");
                        setManualVisualNote(
                          res.error ?? "Overlay dibuat tanpa kandidat online — edit kata kunci di panel kanan."
                        );
                      }
                    })
                    .finally(() => setAddingManualVisual(false));
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={manualVisualInput}
                  onChange={(e) => setManualVisualInput(e.target.value)}
                  placeholder="mis. Kuil Bhaktapur Nepal"
                  className="min-w-0 flex-1 rounded border border-[#2f2f37] bg-[#1b1b20] px-2 py-1 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-[#5a9ca8] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!manualVisualInput.trim() || addingManualVisual}
                  className="inline-flex items-center gap-1 rounded border border-[#3a6870] bg-[#1d2e32] px-2.5 py-1 text-[11px] font-medium text-[#8dbec7] hover:bg-[#253c42] disabled:opacity-40 transition shrink-0"
                >
                  {addingManualVisual ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Search className="h-3 w-3" />
                  )}
                  <span>{addingManualVisual ? "Mencari..." : "+ Cari"}</span>
                </button>
              </form>
              {manualVisualNote && (
                <p className="text-[10px] text-amber-300 leading-snug">{manualVisualNote}</p>
              )}
            </div>

            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-zinc-200">
                  Suggest Word (Caption &amp; Gambar)
                </span>
                {suggestedVisualWords.length > 0 && (
                  <button
                    type="button"
                    onClick={clearSuggestedVisualWords}
                    className="text-[10px] text-zinc-400 hover:text-rose-400 transition"
                  >
                    Bersihkan ({suggestedVisualWords.length})
                  </button>
                )}
              </div>
              <p className="text-[10px] text-zinc-400 leading-relaxed">
                Ikut menjaga ejaan di Auto Caption (Whisper) dan memprioritaskan kata ini muncul di timestamp VO saat Auto Gambar.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!suggestInput.trim()) return;
                  addSuggestedVisualWords(suggestInput);
                  setSuggestInput("");
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={suggestInput}
                  onChange={(e) => setSuggestInput(e.target.value)}
                  placeholder="pohon ek, hazelnut, Yunani, Romawi, Périgord"
                  className="min-w-0 flex-1 rounded border border-[#2f2f37] bg-[#1b1b20] px-2 py-1 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-[#5a9ca8] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!suggestInput.trim()}
                  className="inline-flex items-center gap-1 rounded border border-[#3a6870] bg-[#1d2e32] px-2 py-1 text-[11px] font-medium text-[#8dbec7] hover:bg-[#253c42] disabled:opacity-40 transition"
                >
                  <Plus className="h-3 w-3" />
                  <span>Tambah</span>
                </button>
              </form>

              {suggestedVisualWords.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {suggestedVisualWords.map((word) => {
                    const match = findWordMatchInCues(word, subtitleCues, minVisualIntroSec);
                    const badgeCls =
                      match.status === "matched"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                        : match.status === "fuzzy"
                          ? "border-sky-500/40 bg-sky-500/10 text-sky-200"
                          : match.status === "intro"
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                            : "border-[#2f2f37] bg-[#1b1b20] text-zinc-200";
                    return (
                      <div
                        key={word}
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${badgeCls}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (match.time !== undefined) {
                              setCurrentTime(match.time);
                            }
                          }}
                          className="inline-flex items-center gap-1 text-left"
                        >
                          <span className="font-medium">{word}</span>
                          {match.status === "matched" && match.time !== undefined && (
                            <span className="font-mono text-[9px] text-emerald-400">
                              {match.time.toFixed(1)}s
                            </span>
                          )}
                          {match.status === "fuzzy" && match.time !== undefined && (
                            <span className="font-mono text-[9px] text-sky-300">
                              ~{match.matchedWord} {match.time.toFixed(1)}s
                            </span>
                          )}
                          {match.status === "intro" && (
                            <span className="text-[9px] text-amber-400">&lt;10s</span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeSuggestedVisualWord(word)}
                          className="text-zinc-400 hover:text-rose-400 transition"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {captionQuickSuggestions.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-[#24242a]">
                  <div className="text-[10px] text-zinc-400">
                    Saran cepat dari Caption VO:
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {captionQuickSuggestions.map((cand) => (
                      <button
                        key={cand}
                        type="button"
                        onClick={() => addSuggestedVisualWords(cand)}
                        className="inline-flex items-center gap-0.5 rounded border border-[#2c2c34] bg-[#19191d] px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-[#5a9ca8] hover:text-[#8dbec7] transition"
                      >
                        <Plus className="h-2.5 w-2.5" />
                        <span>{cand}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {visualCues.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-400 px-0.5">
                  Daftar Gambar Overlay ({visualCues.length})
                </div>
                <div className="space-y-1.5 max-h-[360px] overflow-y-auto pr-0.5">
                  {visualCues.map((vc) => (
                    <div
                      key={vc.id}
                      onClick={() => {
                        setCurrentTime(vc.timelineStart);
                        setSelectedVisualId(vc.id);
                      }}
                      className="flex items-center gap-2 rounded border border-[#26262b] bg-[#141416] p-1.5 hover:border-[#74a8b3]/60 cursor-pointer transition"
                    >
                      {vc.activePath ? (
                        <img
                          src={convertFileSrc(vc.activePath)}
                          alt={vc.keyword}
                          loading="lazy"
                          decoding="async"
                          className="h-9 w-9 rounded object-cover shrink-0 bg-black"
                        />
                      ) : (
                        <div className="h-9 w-9 rounded bg-[#1d1d22] border border-[#2e2e36] flex items-center justify-center shrink-0 text-zinc-500">
                          <ImageIcon className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] font-medium text-zinc-100">
                          {vc.keyword}
                        </div>
                        <div className="text-[10px] font-mono text-zinc-400">
                          {vc.timelineStart.toFixed(1)}s – {vc.timelineEnd.toFixed(1)}s
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {leftTab === "yt_audio" && (
          <div className="space-y-2.5 p-0.5">
            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Headphones className="h-3.5 w-3.5 text-[#74a8b3]" />
                  <span>YouTube Audio Library</span>
                </div>
                <span className="rounded border border-[#2c3f45] bg-[#172428] px-1.5 py-0.5 font-mono text-[9px] text-[#8dbec7]">
                  {ytAudioDownloadedCount} Unduh
                </span>
              </div>
              <p className="text-[10px] text-zinc-400 leading-relaxed">
                Musik bebas hak cipta YouTube Audio Library. Klik ikon unduh terlebih dahulu per lagu agar bisa langsung diputar preview dan dimasukkan ke timeline.
              </p>

              <div className="flex items-center gap-1">
                <div className="relative flex-1 min-w-0">
                  <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-zinc-500" />
                  <input
                    type="text"
                    value={ytAudioSearch}
                    onChange={(e) => setYtAudioSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && ytAudioSearch.trim()) {
                        void searchYtAudioOnline(ytAudioSearch);
                        setYtAudioGenre("Hasil Online");
                      }
                    }}
                    placeholder="Cari judul, artis, mood..."
                    className="w-full rounded border border-[#2c2c32] bg-[#111114] pl-6 pr-6 py-1 text-[11px] text-zinc-200 placeholder-zinc-500 focus:border-[#74a8b3] focus:outline-none"
                  />
                  {ytAudioSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setYtAudioSearch("");
                        if (ytAudioGenre === "Hasil Online") setYtAudioGenre("Semua");
                        clearYtAudioOnlineResults();
                      }}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={ytAudioSearchingOnline || !ytAudioSearch.trim()}
                  onClick={() => {
                    void searchYtAudioOnline(ytAudioSearch);
                    setYtAudioGenre("Hasil Online");
                  }}
                  title="Cari lebih banyak musik YouTube Audio Library secara online"
                  className="inline-flex items-center gap-1 rounded border border-[#34494f] bg-[#1b292e] px-2 py-1 text-[10px] font-medium text-[#8dbec7] hover:bg-[#23363d] disabled:opacity-40 shrink-0 transition"
                >
                  {ytAudioSearchingOnline ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Globe className="h-3 w-3" />
                  )}
                  <span>Online</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1">
                {ytAudioGenres.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setYtAudioGenre(g)}
                    className={`rounded px-2 py-0.5 text-[10px] font-medium border transition ${
                      ytAudioGenre === g
                        ? "border-[#5a9ca8]/70 bg-[#5a9ca8]/20 text-[#8dbec7]"
                        : "border-[#2a2a31] bg-[#1b1b20] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            {ytAudioError && (
              <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[10px] text-rose-300">
                {ytAudioError}
              </div>
            )}

            {ytAudioLoading || ytAudioSearchingOnline ? (
              <div className="flex items-center justify-center gap-2 rounded-md border border-[#26262b] bg-[#141416] py-8 text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-[#74a8b3]" />
                <span>
                  {ytAudioSearchingOnline
                    ? "Mencari katalog YouTube Audio Library online..."
                    : "Memuat katalog audio..."}
                </span>
              </div>
            ) : displayedYtAudioTracks.length === 0 ? (
              <div className="rounded-md border border-[#26262b] bg-[#141416] p-4 text-center space-y-1.5">
                <div className="text-xs font-medium text-zinc-300">
                  {ytAudioGenre === "Terunduh"
                    ? "Belum ada musik yang diunduh"
                    : "Tidak ada musik yang cocok"}
                </div>
                <div className="text-[10px] text-zinc-500">
                  {ytAudioGenre === "Terunduh"
                    ? "Klik ikon unduh pada salah satu lagu di katalog untuk mulai mendengarkan."
                    : "Coba ubah kata kunci atau klik tombol Online untuk mencari dari arsip YouTube Audio Library."}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                {displayedYtAudioTracks.map((track) => {
                  const isDownloading = downloadingYtAudioIds.includes(track.id);
                  const isPlayingThis = Boolean(
                    track.downloaded && track.localPath && playingBgmPath === track.localPath
                  );
                  const progressPct =
                    isPlayingThis && track.durationSec > 0
                      ? Math.min(100, (bgmPreviewTime / track.durationSec) * 100)
                      : 0;
                  return (
                    <div
                      key={track.id}
                      className={`group relative overflow-hidden flex items-center justify-between gap-2 rounded-md border px-2 py-2 transition ${
                        isPlayingThis
                          ? "border-[#5a9ca8] bg-[#152024]"
                          : track.downloaded
                            ? "border-[#2a3338] bg-[#14171a] hover:border-[#4b7c86]"
                            : "border-[#26262b] bg-[#141416] hover:border-zinc-600"
                      }`}
                    >
                      {track.downloaded && track.localPath ? (
                        <button
                          type="button"
                          onClick={() => toggleBgmPreview(track.localPath!)}
                          title={isPlayingThis ? "Hentikan preview" : "Putar preview audio"}
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition ${
                            isPlayingThis
                              ? "border-[#74a8b3] bg-[#5a9ca8]/25 text-[#8dbec7]"
                              : "border-[#365159] bg-[#1b292e] text-[#8dbec7] hover:border-[#74a8b3]"
                          }`}
                        >
                          {isPlayingThis ? (
                            <Pause className="h-3.5 w-3.5" />
                          ) : (
                            <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => void downloadYtAudioTrackItem(track)}
                          title="Unduh dulu untuk preview & pakai di timeline"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#324056] bg-[#1b2230] text-blue-300 hover:border-blue-400 hover:bg-blue-500/20 disabled:opacity-60 transition"
                        >
                          {isDownloading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] font-medium text-zinc-100">
                          {track.title}
                        </div>
                        <div className="flex items-center gap-1.5 text-[9px] text-zinc-400">
                          <span className="truncate max-w-[110px]">{track.artist}</span>
                          <span>•</span>
                          <span className="font-mono shrink-0">
                            {isPlayingThis
                              ? `${formatShortDuration(bgmPreviewTime)} / ${formatShortDuration(track.durationSec)}`
                              : formatShortDuration(track.durationSec)}
                          </span>
                          <span>•</span>
                          <span className="font-mono shrink-0 text-zinc-500">{track.sizeLabel}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1">
                          <span className="rounded bg-[#1e1e24] px-1 py-0.2 text-[8px] text-zinc-400">
                            {track.genre}
                          </span>
                          <span className="rounded bg-[#1b2226] px-1 py-0.2 text-[8px] text-[#7cb0ba]">
                            {track.mood}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {track.downloaded && track.localPath ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void addYtAudioToTimeline(track, "bgm")}
                              title="Tambahkan ke track BGM di timeline"
                              className="inline-flex items-center gap-0.5 rounded border border-[#324a52] bg-[#18262b] px-1.5 py-1 text-[10px] font-medium text-[#8dbec7] hover:bg-[#21353c] transition"
                            >
                              <Plus className="h-2.5 w-2.5" />
                              <span>BGM</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (track.localPath && playingBgmPath === track.localPath) {
                                  stopBgmPreview();
                                }
                                void deleteYtAudioTrackItem(track.id, track.localPath);
                              }}
                              title="Hapus file unduhan dari penyimpanan lokal"
                              className="rounded p-1 text-zinc-500 hover:text-rose-400 transition"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={isDownloading}
                            onClick={() => void downloadYtAudioTrackItem(track)}
                            className="inline-flex items-center gap-1 rounded border border-[#2f3b50] bg-[#1a2230] px-2 py-1 text-[10px] font-medium text-blue-300 hover:border-blue-400 disabled:opacity-50 transition"
                          >
                            {isDownloading ? (
                              <span>Mengunduh...</span>
                            ) : (
                              <>
                                <Download className="h-2.5 w-2.5" />
                                <span>Unduh</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {isPlayingThis && (
                        <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-[2px] bg-[#222830]">
                          <div
                            className="h-full bg-[#74a8b3] transition-all duration-150"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {leftTab === "filters" && (
          <div className="space-y-2.5 p-0.5">
            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Palette className="h-3.5 w-3.5 text-[#74a8b3]" />
                  <span>Galeri Filter ({FILTER_CATALOG.length})</span>
                </div>
                <span className="rounded border border-[#2c2c32] bg-[#1a1a20] px-1.5 py-0.5 text-[9px] text-zinc-400">
                  GPU Fast
                </span>
              </div>
              <p className="text-[10px] text-zinc-400 leading-relaxed">
                Klik filter untuk menerapkan langsung ke klip aktif di preview WebGL2 &amp; export cepat tanpa membebani render.
              </p>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-zinc-500" />
                <input
                  type="text"
                  value={filterSearch}
                  onChange={(e) => setFilterSearch(e.target.value)}
                  placeholder="Cari filter (vintage, film, noir...)"
                  className="w-full rounded border border-[#2c2c32] bg-[#111114] pl-6 pr-2 py-1 text-[11px] text-zinc-200 placeholder-zinc-500 focus:border-[#74a8b3] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {FILTER_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setFilterCategory(cat)}
                    className={`rounded px-2 py-0.5 text-[10px] font-medium border transition ${
                      filterCategory === cat
                        ? "border-[#5a9ca8]/70 bg-[#5a9ca8]/20 text-[#8dbec7]"
                        : "border-[#2a2a31] bg-[#1b1b20] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#222228]">
                <span className="text-[10px] text-zinc-400">
                  Intensitas:{" "}
                  <span className="font-mono text-[#8dbec7]">
                    {Math.round(
                      (targetFilterClip ? targetFilterClip.filterIntensity ?? filterDefaultIntensity : filterDefaultIntensity) *
                        100
                    )}
                    %
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={
                    targetFilterClip
                      ? targetFilterClip.filterIntensity ?? filterDefaultIntensity
                      : filterDefaultIntensity
                  }
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setFilterDefaultIntensity(val);
                    if (targetFilterClip) {
                      updateClipProps(targetFilterClip.id, { filterIntensity: val }, false);
                    }
                  }}
                  className="w-28 accent-[#5a9ca8] cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {filteredFilters.map((spec) => {
                const isApplied =
                  targetFilterClip && (targetFilterClip.colorPreset ?? "none") === spec.id;
                const activeInt = targetFilterClip
                  ? targetFilterClip.filterIntensity ?? filterDefaultIntensity
                  : filterDefaultIntensity;
                const thumbSrc = targetFilterClip?.thumbnailPath
                  ? convertFileSrc(targetFilterClip.thumbnailPath)
                  : filterPreviewFallbackImg;

                return (
                  <button
                    key={spec.id}
                    type="button"
                    disabled={timelineClips.length === 0}
                    onClick={() => {
                      if (!targetFilterClip) return;
                      updateClipProps(targetFilterClip.id, {
                        colorPreset: spec.id,
                        filterIntensity: spec.id === "none" ? 1 : activeInt,
                      });
                    }}
                    className={`group rounded-md border p-1.5 text-left transition select-none disabled:opacity-40 ${
                      isApplied
                        ? "border-[#5a9ca8] bg-[#172328] ring-1 ring-[#5a9ca8]/50"
                        : "border-[#282830] bg-[#141417] hover:border-[#5a9ca8]/60 hover:bg-[#191c22]"
                    }`}
                  >
                    <div className="relative h-14 w-full overflow-hidden rounded border border-[#23262e] bg-black">
                      <img
                        src={thumbSrc}
                        alt={spec.name}
                        loading="lazy"
                        decoding="async"
                        onError={(e) => {
                          if (e.currentTarget.src !== filterPreviewFallbackImg) {
                            e.currentTarget.src = filterPreviewFallbackImg;
                          }
                        }}
                        style={{ filter: buildCssFilterString(spec.id, 1) }}
                        className="h-full w-full object-cover"
                      />
                      <span
                        className={`absolute right-1 top-1 h-2 w-2 rounded-full bg-gradient-to-br ${spec.swatchGradient} ring-1 ring-black/60`}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-1 px-0.5">
                      <span className="truncate text-[10px] font-medium text-zinc-100">
                        {spec.name}
                      </span>
                      <span className="shrink-0 text-[8px] font-mono text-zinc-500">
                        {spec.category.split(" ")[0]}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {timelineClips.length > 0 && targetFilterClip && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const preset = targetFilterClip.colorPreset ?? "none";
                    const intensity = targetFilterClip.filterIntensity ?? filterDefaultIntensity;
                    applyFilterToAllClips(preset, intensity);
                  }}
                  className="flex-1 rounded border border-[#2f454a] bg-[#192629] py-1.5 text-[10px] font-medium text-[#8dbec7] hover:bg-[#213338] transition"
                >
                  Terapkan ke Semua Klip
                </button>
                <button
                  type="button"
                  onClick={() => applyFilterToAllClips("none", 1)}
                  className="rounded border border-[#2c2c34] bg-[#1a1a20] px-2.5 py-1.5 text-[10px] text-zinc-400 hover:text-zinc-200 transition"
                >
                  Reset
                </button>
              </div>
            )}
          </div>
        )}

        {leftTab === "transitions" && (
          <div className="space-y-2.5 p-0.5">
            <div className="rounded-md border border-[#2c2c32] bg-[#141416] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <ArrowLeftRight className="h-3.5 w-3.5 text-[#74a8b3]" />
                  <span>Galeri Transisi ({TRANSITION_CATALOG.length})</span>
                </div>
                <span className="rounded border border-[#2c2c32] bg-[#1a1a20] px-1.5 py-0.5 text-[9px] text-zinc-400">
                  Hover: Preview
                </span>
              </div>
              <p className="text-[10px] text-zinc-400 leading-relaxed">
                Seret kartu transisi ke celah antara 2 klip video di timeline, atau klik untuk memasang pada sambungan terpilih.
              </p>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-zinc-500" />
                <input
                  type="text"
                  value={transitionSearch}
                  onChange={(e) => setTransitionSearch(e.target.value)}
                  placeholder="Cari transisi (slide, circle, blur...)"
                  className="w-full rounded border border-[#2c2c32] bg-[#111114] pl-6 pr-2 py-1 text-[11px] text-zinc-200 placeholder-zinc-500 focus:border-[#74a8b3] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {TRANSITION_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setTransitionCategory(cat)}
                    className={`rounded px-2 py-0.5 text-[10px] font-medium border transition ${
                      transitionCategory === cat
                        ? "border-[#5a9ca8]/70 bg-[#5a9ca8]/20 text-[#8dbec7]"
                        : "border-[#2a2a31] bg-[#1b1b20] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#222228]">
                <span className="text-[10px] text-zinc-400">
                  Durasi Default:{" "}
                  <span className="font-mono text-[#8dbec7]">{transitionDefaultDur.toFixed(2)}s</span>
                </span>
                <input
                  type="range"
                  min={0.15}
                  max={1.0}
                  step={0.05}
                  value={transitionDefaultDur}
                  onChange={(e) => setTransitionDefaultDur(parseFloat(e.target.value))}
                  className="w-24 accent-[#5a9ca8] cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {filteredTransitions.map((spec) => {
                const selectedClipObj = targetBoundaryClipId
                  ? timelineClips.find((c) => c.id === targetBoundaryClipId)
                  : null;
                const isAppliedToTarget =
                  selectedClipObj &&
                  getTransitionSpec(selectedClipObj.transitionIn ?? transitionMode).id === spec.id;
                const animateCard = hoveredTransitionId === spec.id;

                return (
                  <div
                    key={spec.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-transition", spec.id);
                      e.dataTransfer.effectAllowed = "copy";
                      setDraggedTransitionId(spec.id);
                    }}
                    onDragEnd={() => setDraggedTransitionId(null)}
                    onMouseEnter={() => setHoveredTransitionId(spec.id)}
                    onMouseLeave={() => setHoveredTransitionId((cur) => (cur === spec.id ? null : cur))}
                    onClick={() => {
                      if (!targetBoundaryClipId) return;
                      const dur = spec.id === "cut" ? 0 : transitionDefaultDur;
                      setClipTransition(targetBoundaryClipId, spec.id, dur);
                      selectTransitionBoundary(targetBoundaryClipId);
                    }}
                    title="Seret ke antara 2 video di timeline atau klik untuk pasang"
                    className={`group rounded-md border p-1.5 cursor-grab active:cursor-grabbing transition select-none ${
                      isAppliedToTarget
                        ? "border-[#5a9ca8] bg-[#172328] ring-1 ring-[#5a9ca8]/50"
                        : "border-[#282830] bg-[#141417] hover:border-[#5a9ca8]/60 hover:bg-[#191c22]"
                    }`}
                  >
                    <TransitionMiniPreview
                      transitionId={spec.id}
                      durationSec={spec.defaultDuration || transitionDefaultDur}
                      animate={animateCard}
                      className="h-14 w-full border border-[#23262e]"
                    />
                    <div className="mt-1 flex items-center justify-between gap-1 px-0.5">
                      <span className="truncate text-[10px] font-medium text-zinc-100">
                        {spec.name}
                      </span>
                      <span className="shrink-0 text-[8px] font-mono text-zinc-500">
                        {spec.category}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {timelineClips.length >= 2 && targetBoundaryClipId && (
              <button
                onClick={() => {
                  const sel = timelineClips.find((c) => c.id === targetBoundaryClipId);
                  const id = sel?.transitionIn ?? transitionMode;
                  applyTransitionToAllClips(id, id === "cut" ? 0 : transitionDefaultDur);
                }}
                className="w-full rounded border border-[#2f454a] bg-[#192629] py-1.5 text-[10px] font-medium text-[#8dbec7] hover:bg-[#213338] transition"
              >
                Terapkan Transisi Terpilih ke Semua Sambungan
              </button>
            )}
          </div>
        )}
      </div>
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
                  addRawVideosToTimeline([contextMenu.targetVideo!.id]);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-[#74a8b3] hover:bg-[#2a2a32]"
              >
                + Tambahkan ke Timeline
              </button>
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
