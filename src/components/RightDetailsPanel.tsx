import React, { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  ArrowLeftRight,
  BookmarkPlus,
  Boxes,
  Captions,
  CheckCircle2,
  Copy,
  Cpu,
  Film,
  FlipHorizontal2,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  Lock,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { getTimelineTotalDuration, useEditorStore, type TransitionMode } from "../store/useEditorStore";
import type {
  AspectRatioMode,
  ColorPreset,
  SfxKind,
  SubtitleAnimMode,
  SubtitleBgStyle,
  TextBgStyle,
  VisualAnimMode,
} from "../types/editor";
import { formatBytes, formatShortDuration } from "../lib/formatters";
import { EditableNumber } from "./EditableNumber";
import { getTransitionSpec, TRANSITION_CATALOG } from "../lib/transitions";
import { FILTER_CATALOG } from "../lib/filters";
import { TransitionMiniPreview } from "./TransitionMiniPreview";

export const RightDetailsPanel: React.FC = () => {
  const {
    envStatus,
    rawVideos,
    masterAudio,
    timelineClips,
    audioClips,
    visualCues,
    textClips,
    subtitleCues,
    selectedClipId,
    selectedClipIds,
    selectedAudioClipId,
    selectedAudioClipIds,
    selectedVisualId,
    selectedVisualIds,
    selectedTextClipId,
    selectedTextClipIds,
    selectedSubtitleId,
    selectedSubtitleIds,
    selectedTransitionClipId,
    setSelectedSubtitleId,
    setClipTransition,
    applyTransitionToAllClips,
    applyFilterToAllClips,
    previewTransitionBoundary,
    setLeftTab,
    clearTimelineSelection,
    lockedTracks,
    subtitleStyle,
    subtitlePresets,
    saveSubtitlePreset,
    applySubtitlePreset,
    deleteSubtitlePreset,
    subtitleModelId,
    subtitleLanguage,
    whisperModels,
    isGeneratingSubtitles,
    isDownloadingWhisperModel,
    subtitleProgress,
    isGeneratingVisualSfx,
    visualSfxProgress,
    setSubtitleModelId,
    setSubtitleLanguage,
    setModelManagerOpen,
    runAutoGenerateSubtitles,
    runAutoGenerateVisualSfx,
    addManualVisualCueWithSearch,
    searchAndUpdateVisualCandidates,
    changeVisualSfxType,
    updateVisualCue,
    deleteVisualCue,
    clearVisualCues,
    updateSubtitleStyle,
    updateSubtitleCue,
    deleteSubtitleCue,
    clearSubtitles,
    setReplaceTargetClipId,
    scaleMode,
    aspectRatio,
    setAspectRatio,
    exportFps,
    setExportFps,
    transitionMode,
    setTransitionMode,
    isRemovingSilence,
    runRemoveSilenceOnClip,
    storylineSummary,
    autoSyncAudioLock,
    cacheSizeBytes,
    clearAppCache,
    masterTrackVolume,
    masterTrackMuted,
    bgmTrackVolume,
    bgmTrackMuted,
    sfxTrackVolume,
    sfxTrackMuted,
    setMasterTrackVolume,
    setMasterTrackMuted,
    setBgmTrackVolume,
    setBgmTrackMuted,
    setSfxTrackVolume,
    setSfxTrackMuted,
    updateAudioClipVolume,
    updateAudioClipFade,
    toggleAudioClipMute,
    deleteAudioClip,
    slipClipSourceStart,
    updateClipProps,
    duplicateClip,
    updateTextClip,
    deleteTextClip,
    bulkUpdateSelectedVideoClips,
    bulkUpdateSelectedVisualCues,
    bulkUpdateSelectedAudioClips,
    bulkUpdateSelectedTextClips,
    deleteSelectedClip,
    pushUndoSnapshot,
    setCurrentTime,
  } = useEditorStore(
    useShallow((s) => ({
      envStatus: s.envStatus,
      rawVideos: s.rawVideos,
      masterAudio: s.masterAudio,
      timelineClips: s.timelineClips,
      audioClips: s.audioClips,
      visualCues: s.visualCues,
      textClips: s.textClips,
      subtitleCues: s.subtitleCues,
      selectedClipId: s.selectedClipId,
      selectedClipIds: s.selectedClipIds,
      selectedAudioClipId: s.selectedAudioClipId,
      selectedAudioClipIds: s.selectedAudioClipIds,
      selectedVisualId: s.selectedVisualId,
      selectedVisualIds: s.selectedVisualIds,
      selectedTextClipId: s.selectedTextClipId,
      selectedTextClipIds: s.selectedTextClipIds,
      selectedSubtitleId: s.selectedSubtitleId,
      selectedSubtitleIds: s.selectedSubtitleIds,
      selectedTransitionClipId: s.selectedTransitionClipId,
      setSelectedSubtitleId: s.setSelectedSubtitleId,
      setClipTransition: s.setClipTransition,
      applyTransitionToAllClips: s.applyTransitionToAllClips,
      applyFilterToAllClips: s.applyFilterToAllClips,
      previewTransitionBoundary: s.previewTransitionBoundary,
      setLeftTab: s.setLeftTab,
      clearTimelineSelection: s.clearTimelineSelection,
      lockedTracks: s.lockedTracks,
      subtitleStyle: s.subtitleStyle,
      subtitlePresets: s.subtitlePresets,
      saveSubtitlePreset: s.saveSubtitlePreset,
      applySubtitlePreset: s.applySubtitlePreset,
      deleteSubtitlePreset: s.deleteSubtitlePreset,
      subtitleModelId: s.subtitleModelId,
      subtitleLanguage: s.subtitleLanguage,
      whisperModels: s.whisperModels,
      isGeneratingSubtitles: s.isGeneratingSubtitles,
      isDownloadingWhisperModel: s.isDownloadingWhisperModel,
      subtitleProgress: s.subtitleProgress,
      isGeneratingVisualSfx: s.isGeneratingVisualSfx,
      visualSfxProgress: s.visualSfxProgress,
      setSubtitleModelId: s.setSubtitleModelId,
      setSubtitleLanguage: s.setSubtitleLanguage,
      setModelManagerOpen: s.setModelManagerOpen,
      runAutoGenerateSubtitles: s.runAutoGenerateSubtitles,
      runAutoGenerateVisualSfx: s.runAutoGenerateVisualSfx,
      addManualVisualCueWithSearch: s.addManualVisualCueWithSearch,
      searchAndUpdateVisualCandidates: s.searchAndUpdateVisualCandidates,
      changeVisualSfxType: s.changeVisualSfxType,
      updateVisualCue: s.updateVisualCue,
      deleteVisualCue: s.deleteVisualCue,
      clearVisualCues: s.clearVisualCues,
      updateSubtitleStyle: s.updateSubtitleStyle,
      updateSubtitleCue: s.updateSubtitleCue,
      deleteSubtitleCue: s.deleteSubtitleCue,
      clearSubtitles: s.clearSubtitles,
      setReplaceTargetClipId: s.setReplaceTargetClipId,
      scaleMode: s.scaleMode,
      aspectRatio: s.aspectRatio,
      setAspectRatio: s.setAspectRatio,
      exportFps: s.exportFps,
      setExportFps: s.setExportFps,
      transitionMode: s.transitionMode,
      setTransitionMode: s.setTransitionMode,
      isRemovingSilence: s.isRemovingSilence,
      runRemoveSilenceOnClip: s.runRemoveSilenceOnClip,
      storylineSummary: s.storylineSummary,
      autoSyncAudioLock: s.autoSyncAudioLock,
      cacheSizeBytes: s.cacheSizeBytes,
      clearAppCache: s.clearAppCache,
      masterTrackVolume: s.masterTrackVolume,
      masterTrackMuted: s.masterTrackMuted,
      bgmTrackVolume: s.bgmTrackVolume,
      bgmTrackMuted: s.bgmTrackMuted,
      sfxTrackVolume: s.sfxTrackVolume,
      sfxTrackMuted: s.sfxTrackMuted,
      setMasterTrackVolume: s.setMasterTrackVolume,
      setMasterTrackMuted: s.setMasterTrackMuted,
      setBgmTrackVolume: s.setBgmTrackVolume,
      setBgmTrackMuted: s.setBgmTrackMuted,
      setSfxTrackVolume: s.setSfxTrackVolume,
      setSfxTrackMuted: s.setSfxTrackMuted,
      updateAudioClipVolume: s.updateAudioClipVolume,
      updateAudioClipFade: s.updateAudioClipFade,
      toggleAudioClipMute: s.toggleAudioClipMute,
      deleteAudioClip: s.deleteAudioClip,
      slipClipSourceStart: s.slipClipSourceStart,
      updateClipProps: s.updateClipProps,
      duplicateClip: s.duplicateClip,
      updateTextClip: s.updateTextClip,
      deleteTextClip: s.deleteTextClip,
      bulkUpdateSelectedVideoClips: s.bulkUpdateSelectedVideoClips,
      bulkUpdateSelectedVisualCues: s.bulkUpdateSelectedVisualCues,
      bulkUpdateSelectedAudioClips: s.bulkUpdateSelectedAudioClips,
      bulkUpdateSelectedTextClips: s.bulkUpdateSelectedTextClips,
      deleteSelectedClip: s.deleteSelectedClip,
      pushUndoSnapshot: s.pushUndoSnapshot,
      setCurrentTime: s.setCurrentTime,
    }))
  );

  const selectedClip = timelineClips.find((c) => c.id === selectedClipId) ?? null;
  const selectedAudioClip =
    audioClips.find((c) => c.id === selectedAudioClipId) ?? null;
  const selectedVisual =
    visualCues.find((v) => v.id === selectedVisualId) ?? null;
  const selectedTextClip =
    textClips.find((t) => t.id === selectedTextClipId) ?? null;
  const selectedSubtitle =
    subtitleCues.find((s) => s.id === selectedSubtitleId) ?? null;
  const selectedTransitionIdx = selectedTransitionClipId
    ? timelineClips.findIndex((c) => c.id === selectedTransitionClipId)
    : -1;
  const selectedTransitionClip =
    selectedTransitionIdx > 0 ? timelineClips[selectedTransitionIdx] : null;

  const totalSelectedCount =
    selectedClipIds.length +
    selectedAudioClipIds.length +
    selectedVisualIds.length +
    selectedTextClipIds.length +
    selectedSubtitleIds.length;
  const isBulkMode = totalSelectedCount > 1;

  const [searchingVisual, setSearchingVisual] = useState(false);
  const [visualSearchMsg, setVisualSearchMsg] = useState<string | null>(null);
  const [manualVisualInput, setManualVisualInput] = useState("");
  const [addingManualVisual, setAddingManualVisual] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState("");

  useEffect(() => {
    setVisualSearchMsg(null);
  }, [selectedVisual?.id]);

  const runSelectedVisualSearch = () => {
    if (!selectedVisual || searchingVisual) return;
    const targetId = selectedVisual.id;
    const rawQuery = selectedVisual.query ?? selectedVisual.keyword ?? "";
    const effectiveQuery = rawQuery.trim() || selectedVisual.keyword.trim();
    if (!effectiveQuery) {
      setVisualSearchMsg("Masukkan kata kunci pencarian gambar terlebih dahulu.");
      return;
    }
    setSearchingVisual(true);
    setVisualSearchMsg(null);
    void searchAndUpdateVisualCandidates(targetId, effectiveQuery)
      .then((res) => {
        if (!res.ok) {
          setVisualSearchMsg(res.error ?? "Gagal mencari gambar.");
        } else {
          setVisualSearchMsg(null);
        }
      })
      .finally(() => setSearchingVisual(false));
  };

  const hasSelection = Boolean(
    isBulkMode ||
      selectedClip ||
      selectedAudioClip ||
      selectedVisual ||
      selectedTextClip ||
      selectedSubtitle ||
      selectedTransitionClip
  );
  const inspectorTitle = isBulkMode
    ? `Bulk Edit (${totalSelectedCount} Item)`
    : selectedTransitionClip
      ? "Pengaturan Transisi"
      : selectedClip
        ? "Pengaturan Klip Video"
      : selectedAudioClip
        ? "Pengaturan Audio Klip"
        : selectedVisual
          ? "Pengaturan Gambar Referensi"
          : selectedTextClip
            ? "Pengaturan Teks"
            : selectedSubtitle
              ? "Pengaturan Subtitle"
              : "Details";
  const totalDuration = getTimelineTotalDuration(
    masterAudio,
    audioClips,
    timelineClips
  );

  return (
    <aside className="flex h-full w-full flex-col bg-[#18181b] overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-[#26262b] bg-[#141416] px-4 py-2.5 shrink-0">
        <span className="text-xs font-semibold text-[#74a8b3]">
          {inspectorTitle}
        </span>
        {hasSelection && (
          <button
            onClick={clearTimelineSelection}
            title="Unselect item & kembali ke Project Details"
            className="inline-flex items-center gap-1 rounded border border-[#2c2c32] bg-[#1d1d22] px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:border-[#74a8b3]/60 hover:text-white transition"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Details</span>
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {!hasSelection && (
          <>
            <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-400">Aspect ratio</span>
            <div className="flex items-center gap-0.5 rounded border border-[#2c2c32] bg-[#141416] p-0.5">
              {(["9:16", "4:5", "1:1", "16:9"] as AspectRatioMode[]).map((ar) => (
                <button
                  key={ar}
                  onClick={() => setAspectRatio(ar)}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                    aspectRatio === ar
                      ? "bg-[#2c2c34] text-[#74a8b3]"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-400">Resolution</span>
            <span className="font-mono text-[11px] font-medium text-zinc-200">
              {aspectRatio === "16:9"
                ? "1920×1080"
                : aspectRatio === "1:1"
                  ? "1080×1080"
                  : aspectRatio === "4:5"
                    ? "1080×1350"
                    : "1080×1920"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-400">Frame rate</span>
            <div className="flex items-center gap-1 rounded border border-[#2c2c32] bg-[#141416] p-0.5">
              <button
                onClick={() => setExportFps(30)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                  exportFps === 30
                    ? "bg-[#2c2c34] text-[#74a8b3]"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                30fps
              </button>
              <button
                onClick={() => setExportFps(60)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                  exportFps === 60
                    ? "bg-[#2c2c34] text-[#74a8b3]"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                60fps
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-400">Transition</span>
            <div className="flex items-center gap-1">
              <select
                value={transitionMode}
                onChange={(e) => setTransitionMode(e.target.value as TransitionMode)}
                className="max-w-[115px] rounded border border-[#2c2c32] bg-[#141416] px-1.5 py-0.5 text-[10px] font-medium text-[#74a8b3] focus:outline-none cursor-pointer"
              >
                {TRANSITION_CATALOG.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button
                onClick={() => setLeftTab("transitions")}
                title="Buka Galeri Transisi"
                className="rounded border border-[#2c2c32] bg-[#141416] px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-[#74a8b3] hover:text-[#74a8b3]"
              >
                Galeri
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-400">Scale mode</span>
            <span className="font-medium text-zinc-200">
              {scaleMode === "crop" ? "Auto-Crop Center" : "Fit"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-400">Duration</span>
            <span className="font-mono font-medium text-[#74a8b3]">
              {formatShortDuration(totalDuration)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-400">Audio sync</span>
            <span className="inline-flex items-center gap-1 font-medium text-zinc-200">
              {autoSyncAudioLock && <Lock className="h-3 w-3 text-[#74a8b3]" />}
              {autoSyncAudioLock ? "Locked 100%" : "Free"}
            </span>
          </div>
        </div>

        <div className="border-t border-[#26262b] pt-3 space-y-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <Volume2 className="h-3.5 w-3.5 text-[#74a8b3]" />
            <span>Audio Mixer</span>
          </div>
          <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2.5 text-[11px]">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-zinc-300 font-medium">Master Audio</span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setMasterTrackMuted(!masterTrackMuted)}
                    className="text-zinc-300 hover:text-white"
                  >
                    {masterTrackMuted ? (
                      <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5 text-[#74a8b3]" />
                    )}
                  </button>
                  <EditableNumber
                    value={masterTrackMuted ? 0 : masterTrackVolume}
                    min={0}
                    max={2}
                    multiplier={100}
                    suffix="%"
                    onCommit={(v) => {
                      if (masterTrackMuted && v > 0) setMasterTrackMuted(false);
                      setMasterTrackVolume(v);
                    }}
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={masterTrackMuted ? 0 : masterTrackVolume}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (masterTrackMuted && v > 0) setMasterTrackMuted(false);
                  setMasterTrackVolume(v);
                }}
                className="w-full accent-[#5a9ca8] cursor-pointer"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-zinc-300 font-medium">Backsound (BGM)</span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setBgmTrackMuted(!bgmTrackMuted)}
                    className="text-zinc-300 hover:text-white"
                  >
                    {bgmTrackMuted ? (
                      <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5 text-blue-400" />
                    )}
                  </button>
                  <EditableNumber
                    value={bgmTrackMuted ? 0 : bgmTrackVolume}
                    min={0}
                    max={2}
                    multiplier={100}
                    suffix="%"
                    onCommit={(v) => {
                      if (bgmTrackMuted && v > 0) setBgmTrackMuted(false);
                      setBgmTrackVolume(v);
                    }}
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={bgmTrackMuted ? 0 : bgmTrackVolume}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (bgmTrackMuted && v > 0) setBgmTrackMuted(false);
                  setBgmTrackVolume(v);
                }}
                className="w-full accent-blue-400 cursor-pointer"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-zinc-300 font-medium">Efek Suara (SFX)</span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setSfxTrackMuted(!sfxTrackMuted)}
                    className="text-zinc-300 hover:text-white"
                  >
                    {sfxTrackMuted ? (
                      <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5 text-[#b09b6c]" />
                    )}
                  </button>
                  <EditableNumber
                    value={sfxTrackMuted ? 0 : sfxTrackVolume}
                    min={0}
                    max={2}
                    multiplier={100}
                    suffix="%"
                    onCommit={(v) => {
                      if (sfxTrackMuted && v > 0) setSfxTrackMuted(false);
                      setSfxTrackVolume(v);
                    }}
                  />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={sfxTrackMuted ? 0 : sfxTrackVolume}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (sfxTrackMuted && v > 0) setSfxTrackMuted(false);
                  setSfxTrackVolume(v);
                }}
                className="w-full accent-[#b09b6c] cursor-pointer"
              />
            </div>
          </div>
        </div>
          </>
        )}

        {isBulkMode && (
          <div className="space-y-3">
            <div className="rounded-md border border-[#324249] bg-[#161e22] p-2.5 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#8dbec7]">
                  {totalSelectedCount} Item Terpilih
                </span>
                <button
                  onClick={deleteSelectedClip}
                  className="inline-flex items-center gap-1 rounded bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[10px] font-medium text-rose-300 hover:bg-rose-500/30 transition"
                >
                  <Trash2 className="h-3 w-3" />
                  Hapus Terpilih
                </button>
              </div>
              <div className="flex flex-wrap gap-1 text-[10px] text-zinc-400">
                {selectedClipIds.length > 0 && <span>Video: {selectedClipIds.length}</span>}
                {selectedAudioClipIds.length > 0 && <span>Audio: {selectedAudioClipIds.length}</span>}
                {selectedVisualIds.length > 0 && <span>Gambar: {selectedVisualIds.length}</span>}
                {selectedTextClipIds.length > 0 && <span>Teks: {selectedTextClipIds.length}</span>}
                {selectedSubtitleIds.length > 0 && <span>Subtitle: {selectedSubtitleIds.length}</span>}
              </div>
            </div>

            {selectedClipIds.length > 0 && (
              <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#74a8b3]">
                    Bulk Klip Video ({selectedClipIds.length})
                  </span>
                  {lockedTracks.video && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-300">
                      <Lock className="h-3 w-3" /> Terkunci
                    </span>
                  )}
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-zinc-400">Speed Serentak</span>
                  <div className="grid grid-cols-5 gap-1">
                    {[0.5, 0.75, 1, 1.5, 2].map((sp) => (
                      <button
                        key={sp}
                        disabled={lockedTracks.video}
                        onClick={() => bulkUpdateSelectedVideoClips({ speed: sp })}
                        className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-300 hover:border-[#74a8b3] hover:text-white disabled:opacity-40 transition"
                      >
                        {sp}x
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-zinc-400">Filter Warna Serentak</span>
                  <div className="grid grid-cols-3 gap-1 max-h-36 overflow-y-auto pr-0.5">
                    {FILTER_CATALOG.map((f) => (
                      <button
                        key={f.id}
                        disabled={lockedTracks.video}
                        onClick={() => bulkUpdateSelectedVideoClips({ colorPreset: f.id, filterIntensity: 1 })}
                        className="inline-flex items-center justify-center gap-1 rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 px-1 text-[10px] text-zinc-300 hover:border-[#74a8b3] hover:text-white disabled:opacity-40 transition truncate"
                      >
                        <span className={`h-1.5 w-1.5 rounded-full bg-gradient-to-br ${f.swatchGradient} shrink-0`} />
                        <span className="truncate">{f.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    disabled={lockedTracks.video}
                    onClick={() => bulkUpdateSelectedVideoClips({ muted: true })}
                    className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-300 hover:text-white disabled:opacity-40"
                  >
                    Mute Audio Klip
                  </button>
                  <button
                    disabled={lockedTracks.video}
                    onClick={() => bulkUpdateSelectedVideoClips({ muted: false, volume: 1 })}
                    className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-300 hover:text-white disabled:opacity-40"
                  >
                    Unmute Klip
                  </button>
                </div>
              </div>
            )}

            {selectedVisualIds.length > 0 && (
              <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#8dbec7]">
                    Bulk Gambar ({selectedVisualIds.length})
                  </span>
                  {lockedTracks.visual && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-300">
                      <Lock className="h-3 w-3" /> Terkunci
                    </span>
                  )}
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-zinc-400">Animasi Overlay</span>
                  <div className="grid grid-cols-4 gap-1">
                    {(["pop", "slide", "fade", "none"] as const).map((am) => (
                      <button
                        key={am}
                        disabled={lockedTracks.visual}
                        onClick={() => bulkUpdateSelectedVisualCues({ animMode: am })}
                        className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] uppercase text-zinc-300 hover:border-[#74a8b3] hover:text-white disabled:opacity-40"
                      >
                        {am}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-zinc-400">Ukuran Lebar</span>
                  <div className="grid grid-cols-4 gap-1">
                    {[52, 66, 76, 84].map((w) => (
                      <button
                        key={w}
                        disabled={lockedTracks.visual}
                        onClick={() => bulkUpdateSelectedVisualCues({ widthPct: w })}
                        className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-300 hover:border-[#74a8b3] hover:text-white disabled:opacity-40"
                      >
                        {w}%
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {selectedAudioClipIds.length > 0 && (
              <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2 text-[11px]">
                <span className="font-semibold text-[#74a8b3]">
                  Bulk Audio ({selectedAudioClipIds.length})
                </span>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    onClick={() => bulkUpdateSelectedAudioClips({ muted: true })}
                    className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-300 hover:text-white"
                  >
                    Mute
                  </button>
                  <button
                    onClick={() => bulkUpdateSelectedAudioClips({ muted: false })}
                    className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-300 hover:text-white"
                  >
                    Unmute
                  </button>
                  <button
                    onClick={() => bulkUpdateSelectedAudioClips({ fadeIn: 0.5, fadeOut: 0.8 })}
                    className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-300 hover:text-white"
                  >
                    Fade In/Out
                  </button>
                </div>
              </div>
            )}

            {selectedTextClipIds.length > 0 && (
              <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2 text-[11px]">
                <span className="font-semibold text-emerald-300">
                  Bulk Teks ({selectedTextClipIds.length})
                </span>
                <div className="flex items-center gap-1.5">
                  {["#ffffff", "#facc15", "#22d3ee", "#4ade80", "#fb7185"].map((col) => (
                    <button
                      key={col}
                      disabled={lockedTracks.text}
                      onClick={() => bulkUpdateSelectedTextClips({ color: col })}
                      style={{ backgroundColor: col }}
                      className="h-4 w-4 rounded-full border border-zinc-600 disabled:opacity-40"
                    />
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "pill", label: "Pill" },
                      { id: "outline", label: "Outline" },
                      { id: "clean", label: "Shadow" },
                    ] as { id: TextBgStyle; label: string }[]
                  ).map((st) => (
                    <button
                      key={st.id}
                      disabled={lockedTracks.text}
                      onClick={() => bulkUpdateSelectedTextClips({ bgStyle: st.id })}
                      className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-300 hover:text-white disabled:opacity-40"
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selectedSubtitleIds.length > 0 && (
              <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2 text-[11px]">
                <span className="font-semibold text-violet-300">
                  Gaya Global Subtitle ({selectedSubtitleIds.length} terpilih)
                </span>
                <div className="grid grid-cols-2 gap-1">
                  {subtitlePresets.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => applySubtitlePreset(p.id)}
                      className="truncate rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-1 text-[10px] text-zinc-200 hover:border-violet-400/60 transition"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {!isBulkMode && selectedTransitionClip && (() => {
          const prevClip = timelineClips[selectedTransitionIdx - 1];
          const curSpec = getTransitionSpec(
            selectedTransitionClip.transitionIn ?? transitionMode
          );
          const curDur =
            curSpec.id === "cut"
              ? 0
              : (selectedTransitionClip.transitionDuration ?? 0.35);
          const maxDur = prevClip
            ? Math.max(
                0.2,
                Math.min(
                  1.2,
                  Number(
                    (
                      Math.min(prevClip.duration, selectedTransitionClip.duration) *
                      0.45
                    ).toFixed(2)
                  )
                )
              )
            : 1.0;

          return (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#74a8b3]">
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Klip #{selectedTransitionIdx} ↔ Klip #{selectedTransitionIdx + 1}
                </span>
                <button
                  onClick={() => setClipTransition(selectedTransitionClip.id, "cut", 0)}
                  disabled={lockedTracks.video || curSpec.id === "cut"}
                  title="Reset ke Hard Cut"
                  className="rounded bg-[#242429] p-1 text-zinc-400 hover:text-rose-400 disabled:opacity-40"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>

              <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2.5 text-[11px]">
                <TransitionMiniPreview
                  transitionId={curSpec.id}
                  durationSec={curDur || 0.35}
                  animate
                  className="h-24 w-full border border-[#282b34]"
                />

                <div className="space-y-1">
                  <span className="text-[10px] text-zinc-400">Jenis Efek Transisi</span>
                  <select
                    value={curSpec.id}
                    disabled={lockedTracks.video}
                    onChange={(e) => {
                      const nextSpec = getTransitionSpec(e.target.value);
                      setClipTransition(
                        selectedTransitionClip.id,
                        nextSpec.id,
                        nextSpec.id === "cut" ? 0 : curDur || nextSpec.defaultDuration || 0.35
                      );
                    }}
                    className="w-full rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-1 text-xs text-white focus:border-[#5a9ca8] focus:outline-none cursor-pointer"
                  >
                    {TRANSITION_CATALOG.map((t) => (
                      <option key={t.id} value={t.id}>
                        [{t.category}] {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                {curSpec.id !== "cut" && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Durasi Transisi</span>
                      <EditableNumber
                        value={curDur}
                        min={0.15}
                        max={maxDur}
                        decimals={2}
                        suffix="s"
                        onCommit={(v) =>
                          setClipTransition(selectedTransitionClip.id, curSpec.id, v)
                        }
                      />
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={maxDur}
                      step={0.05}
                      disabled={lockedTracks.video}
                      value={Math.min(maxDur, curDur)}
                      onMouseDown={() => pushUndoSnapshot()}
                      onChange={(e) =>
                        setClipTransition(
                          selectedTransitionClip.id,
                          curSpec.id,
                          parseFloat(e.target.value),
                          false
                        )
                      }
                      className="w-full accent-[#5a9ca8] cursor-pointer"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 gap-1.5 pt-1 border-t border-[#222228]">
                  <button
                    onClick={() => previewTransitionBoundary(selectedTransitionClip.id)}
                    className="inline-flex items-center justify-center gap-1.5 rounded border border-[#3a6870] bg-[#1d2e32] py-1.5 text-[11px] font-medium text-[#8dbec7] hover:bg-[#253c42] transition"
                  >
                    <Play className="h-3 w-3" />
                    Putar Pratinjau di Kanvas
                  </button>
                  <button
                    disabled={lockedTracks.video}
                    onClick={() =>
                      applyTransitionToAllClips(curSpec.id, curSpec.id === "cut" ? 0 : curDur)
                    }
                    className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-200 hover:border-[#74a8b3] hover:text-[#74a8b3] disabled:opacity-40 transition"
                  >
                    Terapkan ke Semua Sambungan Klip
                  </button>
                  <button
                    onClick={() => setLeftTab("transitions")}
                    className="rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] text-zinc-400 hover:text-zinc-200 transition"
                  >
                    Buka Galeri Transisi Lengkap
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {!isBulkMode && selectedAudioClip && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#74a8b3]">
                Audio Klip (
                {selectedAudioClip.track === "master"
                  ? "Master"
                  : selectedAudioClip.track === "sfx"
                    ? "SFX"
                    : "BGM"}
                )
              </span>
              <button
                onClick={() => deleteAudioClip(selectedAudioClip.id)}
                className="rounded bg-[#242429] p-1 text-zinc-400 hover:text-rose-400"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
            <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2 text-[11px]">
              <div className="truncate font-medium text-zinc-100">
                {selectedAudioClip.name}
              </div>
              <div className="flex justify-between text-zinc-400 font-mono">
                <span>Start: {selectedAudioClip.timelineStart.toFixed(2)}s</span>
                <span>Dur: {selectedAudioClip.duration.toFixed(2)}s</span>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Volume Klip</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => toggleAudioClipMute(selectedAudioClip.id)}
                      className="text-zinc-300 hover:text-white"
                    >
                      {selectedAudioClip.muted ? (
                        <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-[#74a8b3]" />
                      )}
                    </button>
                    <EditableNumber
                      value={selectedAudioClip.muted ? 0 : selectedAudioClip.volume}
                      min={0}
                      max={2}
                      multiplier={100}
                      suffix="%"
                      onCommit={(v) => updateAudioClipVolume(selectedAudioClip.id, v)}
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={selectedAudioClip.muted ? 0 : selectedAudioClip.volume}
                  onChange={(e) =>
                    updateAudioClipVolume(
                      selectedAudioClip.id,
                      parseFloat(e.target.value)
                    )
                  }
                  className="w-full accent-[#5a9ca8] cursor-pointer"
                />
              </div>

              <div className="pt-2 border-t border-[#24242a] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Fade Audio
                  </span>
                  <div className="flex items-center gap-1">
                    {[0, 0.5, 1.0, 2.0].map((val) => (
                      <button
                        key={val}
                        onClick={() =>
                          updateAudioClipFade(selectedAudioClip.id, {
                            fadeIn: val,
                            fadeOut: val,
                          })
                        }
                        className="rounded border border-[#2c2c32] bg-[#1b1b1f] px-1.5 py-0.5 text-[9px] text-zinc-300 hover:border-[#74a8b3] hover:text-white transition"
                      >
                        {val === 0 ? "Off" : `${val}s`}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Fade In</span>
                    <EditableNumber
                      value={selectedAudioClip.fadeIn ?? 0}
                      min={0}
                      max={Math.max(0, selectedAudioClip.duration - 0.1)}
                      decimals={2}
                      suffix="s"
                      onCommit={(v) =>
                        updateAudioClipFade(selectedAudioClip.id, { fadeIn: v })
                      }
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.min(5, Math.max(0.2, selectedAudioClip.duration / 2))}
                    step={0.05}
                    value={selectedAudioClip.fadeIn ?? 0}
                    onMouseDown={() => pushUndoSnapshot()}
                    onChange={(e) =>
                      updateAudioClipFade(
                        selectedAudioClip.id,
                        { fadeIn: parseFloat(e.target.value) },
                        false
                      )
                    }
                    className="w-full accent-[#5a9ca8] cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Fade Out</span>
                    <EditableNumber
                      value={selectedAudioClip.fadeOut ?? 0}
                      min={0}
                      max={Math.max(0, selectedAudioClip.duration - 0.1)}
                      decimals={2}
                      suffix="s"
                      onCommit={(v) =>
                        updateAudioClipFade(selectedAudioClip.id, { fadeOut: v })
                      }
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.min(5, Math.max(0.2, selectedAudioClip.duration / 2))}
                    step={0.05}
                    value={selectedAudioClip.fadeOut ?? 0}
                    onMouseDown={() => pushUndoSnapshot()}
                    onChange={(e) =>
                      updateAudioClipFade(
                        selectedAudioClip.id,
                        { fadeOut: parseFloat(e.target.value) },
                        false
                      )
                    }
                    className="w-full accent-[#5a9ca8] cursor-pointer"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {!hasSelection && (
          <>
            <div className="border-t border-[#26262b] pt-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Cpu className="h-3.5 w-3.5 text-[#74a8b3]" />
                <span>Hardware &amp; Encoder</span>
              </div>
              <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500">Encoder</span>
                  <span className="font-mono text-zinc-200">
                    {envStatus?.hardware.selectedEncoder ?? "libx264"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500">GPU</span>
                  <span className="truncate text-zinc-200 text-right">
                    {envStatus?.hardware.gpuName ?? "-"}
                  </span>
                </div>
                {envStatus?.hardware.gpuVramGb && (
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">VRAM</span>
                    <span className="font-mono text-zinc-200">
                      {envStatus.hardware.gpuVramGb.toFixed(1)} GB
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-[#26262b] pt-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                  <HardDrive className="h-3.5 w-3.5 text-[#74a8b3]" />
                  Cache
                </span>
                <span className="font-mono text-zinc-300">
                  {formatBytes(cacheSizeBytes)}
                </span>
              </div>
              <button
                onClick={() => void clearAppCache()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-[#2c2c32] bg-[#242429] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 hover:border-rose-500/50 hover:text-rose-300 transition"
              >
                <Trash2 className="h-3 w-3" />
                Bersihkan Cache Lama
              </button>
            </div>
          </>
        )}

        {!isBulkMode && selectedClip ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Film className="h-3.5 w-3.5 text-[#74a8b3]" />
                <span>Klip Terpilih</span>
              </div>
              <button
                onClick={() => setReplaceTargetClipId(selectedClip.id)}
                className="inline-flex items-center gap-1 rounded bg-[#242429] border border-[#32323a] px-2 py-0.5 text-[10px] font-medium text-[#74a8b3] hover:border-[#74a8b3] transition"
              >
                <RefreshCw className="h-2.5 w-2.5" />
                Ganti
              </button>
            </div>
            <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-1.5 text-[11px]">
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Role</span>
                <span className="font-semibold text-[#74a8b3]">{selectedClip.role}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Label</span>
                <span className="text-zinc-200 truncate">{selectedClip.label}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Durasi</span>
                <span className="font-mono text-zinc-200">
                  {selectedClip.duration.toFixed(2)}s
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Skor Klip</span>
                <span className="font-mono font-semibold text-[#74a8b3]">
                  {Math.round(selectedClip.clipScore ?? selectedClip.visualScore * 10)}/100
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Skor Visual</span>
                <span className="font-mono text-zinc-200">
                  {selectedClip.visualScore.toFixed(1)}/10
                </span>
              </div>
              {selectedClip.signalTags && selectedClip.signalTags.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {selectedClip.signalTags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded bg-[#1f2428] border border-[#2d363c] px-1.5 py-0.5 text-[9px] font-medium text-[#8dbec7]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {(() => {
                const parentRaw = rawVideos.find((v) => v.id === selectedClip.videoId);
                const totalRawDur =
                  parentRaw?.duration ??
                  selectedClip.sourceStart + selectedClip.maxDuration;
                const maxStart = Math.max(0, totalRawDur - selectedClip.duration);
                const startPct =
                  totalRawDur > 0 ? (selectedClip.sourceStart / totalRawDur) * 100 : 0;
                const widthPct =
                  totalRawDur > 0 ? (selectedClip.duration / totalRawDur) * 100 : 100;

                const applySlip = (nextStart: number, recordHist: boolean) => {
                  slipClipSourceStart(selectedClip.id, nextStart, recordHist);
                  const curTime = useEditorStore.getState().currentTime;
                  if (
                    curTime < selectedClip.timelineStart ||
                    curTime >= selectedClip.timelineEnd
                  ) {
                    setCurrentTime(selectedClip.timelineStart);
                  }
                };

                return (
                  <div className="pt-2 border-t border-[#24242a] space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-zinc-300 font-medium">
                        Slip Edit (Titik Mulai)
                      </span>
                      <span className="font-mono text-[10px] text-[#74a8b3]">
                        {selectedClip.sourceStart.toFixed(2)}s –{" "}
                        {(selectedClip.sourceStart + selectedClip.duration).toFixed(2)}s
                      </span>
                    </div>

                    <div className="relative h-2 w-full rounded bg-[#23232a] overflow-hidden">
                      <div
                        style={{
                          left: `${Math.min(100, startPct)}%`,
                          width: `${Math.min(100 - startPct, Math.max(4, widthPct))}%`,
                        }}
                        className="absolute top-0 bottom-0 rounded bg-[#5a9ca8]"
                      />
                    </div>

                    <input
                      type="range"
                      min={0}
                      max={maxStart}
                      step={0.05}
                      disabled={maxStart <= 0.05}
                      value={Math.min(selectedClip.sourceStart, maxStart)}
                      onMouseDown={() => pushUndoSnapshot()}
                      onChange={(e) => applySlip(parseFloat(e.target.value), false)}
                      className="w-full accent-[#5a9ca8] cursor-pointer disabled:opacity-40"
                    />

                    <div className="flex items-center justify-between gap-1">
                      <button
                        onClick={() => applySlip(selectedClip.sourceStart - 0.25, true)}
                        disabled={selectedClip.sourceStart <= 0.01}
                        className="rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-0.5 text-[10px] text-zinc-300 hover:border-[#74a8b3] hover:text-[#74a8b3] disabled:opacity-35 transition"
                      >
                        ← -0.25s
                      </button>
                      <span className="font-mono text-[10px] text-zinc-500">
                        Total {totalRawDur.toFixed(1)}s
                      </span>
                      <button
                        onClick={() => applySlip(selectedClip.sourceStart + 0.25, true)}
                        disabled={selectedClip.sourceStart >= maxStart - 0.01}
                        className="rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-0.5 text-[10px] text-zinc-300 hover:border-[#74a8b3] hover:text-[#74a8b3] disabled:opacity-35 transition"
                      >
                        +0.25s →
                      </button>
                    </div>
                  </div>
                );
              })()}

              <p className="pt-1 border-t border-[#24242a] text-zinc-400 leading-relaxed">
                {selectedClip.actionDescription}
              </p>

              <div className="pt-2 border-t border-[#24242a] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-300 font-medium">Speed Klip</span>
                  <EditableNumber
                    value={selectedClip.speed ?? 1}
                    min={0.5}
                    max={2}
                    decimals={2}
                    suffix="x"
                    onCommit={(v) => updateClipProps(selectedClip.id, { speed: v })}
                  />
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {[0.5, 0.75, 1, 1.5, 2].map((sp) => (
                    <button
                      key={sp}
                      onClick={() => updateClipProps(selectedClip.id, { speed: sp })}
                      className={`rounded py-0.5 text-[10px] font-medium border transition ${
                        Math.abs((selectedClip.speed ?? 1) - sp) < 0.03
                          ? "border-[#74a8b3]/60 bg-[#5a9ca8]/15 text-[#74a8b3]"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.05}
                  value={selectedClip.speed ?? 1}
                  onMouseDown={() => pushUndoSnapshot()}
                  onChange={(e) =>
                    updateClipProps(
                      selectedClip.id,
                      { speed: parseFloat(e.target.value) },
                      false
                    )
                  }
                  className="w-full accent-[#5a9ca8] cursor-pointer"
                />
              </div>

              <div className="pt-2 border-t border-[#24242a] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-300 font-medium">Suara Asli Klip</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        updateClipProps(selectedClip.id, {
                          muted: !(selectedClip.muted ?? true),
                        })
                      }
                      className="text-zinc-300 hover:text-white"
                    >
                      {selectedClip.muted ?? true ? (
                        <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                    </button>
                    <EditableNumber
                      value={selectedClip.muted ?? true ? 0 : selectedClip.volume ?? 1}
                      min={0}
                      max={2}
                      multiplier={100}
                      suffix="%"
                      onCommit={(v) =>
                        updateClipProps(selectedClip.id, {
                          volume: v,
                          muted: v <= 0.01,
                        })
                      }
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={selectedClip.muted ?? true ? 0 : selectedClip.volume ?? 1}
                  onMouseDown={() => pushUndoSnapshot()}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    updateClipProps(
                      selectedClip.id,
                      { volume: v, muted: v <= 0.01 },
                      false
                    );
                  }}
                  className="w-full accent-emerald-400 cursor-pointer"
                />
                <button
                  onClick={() => void runRemoveSilenceOnClip(selectedClip.id)}
                  disabled={lockedTracks.video || isRemovingSilence}
                  className="w-full mt-1.5 inline-flex items-center justify-center gap-1.5 rounded border border-[#2c383d] bg-[#192124] py-1 text-[10px] font-medium text-[#8dbec7] hover:border-[#74a8b3]/60 disabled:opacity-40 transition"
                >
                  <Scissors className="h-3 w-3" />
                  <span>
                    {isRemovingSilence ? "Mendeteksi Hening..." : "Hapus Jeda Diam Otomatis"}
                  </span>
                </button>
              </div>

              <div className="pt-2 border-t border-[#24242a] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-300 font-medium">Posisi &amp; Zoom</span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        updateClipProps(selectedClip.id, {
                          flipH: !(selectedClip.flipH ?? false),
                        })
                      }
                      title="Flip Horizontal"
                      className={`rounded border p-1 transition ${
                        selectedClip.flipH
                          ? "border-[#74a8b3] text-[#74a8b3] bg-[#5a9ca8]/10"
                          : "border-[#2c2c32] text-zinc-400 hover:text-white"
                      }`}
                    >
                      <FlipHorizontal2 className="h-3 w-3" />
                    </button>
                    <button
                      onClick={() =>
                        updateClipProps(selectedClip.id, {
                          rotation: (((selectedClip.rotation ?? 0) + 90) % 360) as
                            | 0
                            | 90
                            | 180
                            | 270,
                        })
                      }
                      title="Putar 90°"
                      className="rounded border border-[#2c2c32] p-1 text-zinc-400 hover:text-white"
                    >
                      <RotateCw className="h-3 w-3" />
                    </button>
                    <button
                      onClick={() => duplicateClip(selectedClip.id)}
                      title="Duplikat Klip"
                      className="rounded border border-[#2c2c32] p-1 text-zinc-400 hover:text-[#74a8b3]"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Zoom</span>
                    <EditableNumber
                      value={selectedClip.zoom ?? 1}
                      min={1}
                      max={2}
                      decimals={2}
                      suffix="x"
                      onCommit={(v) => updateClipProps(selectedClip.id, { zoom: v })}
                    />
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={2}
                    step={0.05}
                    value={selectedClip.zoom ?? 1}
                    onMouseDown={() => pushUndoSnapshot()}
                    onChange={(e) =>
                      updateClipProps(
                        selectedClip.id,
                        { zoom: parseFloat(e.target.value) },
                        false
                      )
                    }
                    className="w-full accent-[#5a9ca8] cursor-pointer"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Pan X</span>
                      <EditableNumber
                        value={selectedClip.panX ?? 0}
                        min={-1}
                        max={1}
                        multiplier={100}
                        suffix="%"
                        onCommit={(v) => updateClipProps(selectedClip.id, { panX: v })}
                      />
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={selectedClip.panX ?? 0}
                      onMouseDown={() => pushUndoSnapshot()}
                      onChange={(e) =>
                        updateClipProps(
                          selectedClip.id,
                          { panX: parseFloat(e.target.value) },
                          false
                        )
                      }
                      className="w-full accent-[#5a9ca8] cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Pan Y</span>
                      <EditableNumber
                        value={selectedClip.panY ?? 0}
                        min={-1}
                        max={1}
                        multiplier={100}
                        suffix="%"
                        onCommit={(v) => updateClipProps(selectedClip.id, { panY: v })}
                      />
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={selectedClip.panY ?? 0}
                      onMouseDown={() => pushUndoSnapshot()}
                      onChange={(e) =>
                        updateClipProps(
                          selectedClip.id,
                          { panY: parseFloat(e.target.value) },
                          false
                        )
                      }
                      className="w-full accent-[#5a9ca8] cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[#24242a] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-zinc-300 font-medium">
                    <Palette className="h-3.5 w-3.5 text-[#74a8b3]" />
                    <span>Filter Warna</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      applyFilterToAllClips(
                        (selectedClip.colorPreset ?? "none") as ColorPreset,
                        selectedClip.filterIntensity ?? 1
                      )
                    }
                    className="text-[10px] text-[#74a8b3] hover:text-[#9bd0da] transition"
                  >
                    Ke Semua Klip
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1 max-h-40 overflow-y-auto pr-0.5">
                  {FILTER_CATALOG.map((f) => (
                    <button
                      key={f.id}
                      onClick={() =>
                        updateClipProps(selectedClip.id, {
                          colorPreset: f.id,
                          filterIntensity:
                            f.id === "none" ? 1 : selectedClip.filterIntensity ?? 1,
                        })
                      }
                      className={`inline-flex items-center justify-center gap-1 rounded py-1 px-1 text-[10px] font-medium border transition truncate ${
                        (selectedClip.colorPreset ?? "none") === f.id
                          ? "border-[#74a8b3]/60 bg-[#5a9ca8]/15 text-[#74a8b3]"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full bg-gradient-to-br ${f.swatchGradient} shrink-0`} />
                      <span className="truncate">{f.name}</span>
                    </button>
                  ))}
                </div>
                {(selectedClip.colorPreset ?? "none") !== "none" && (
                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Intensitas Filter</span>
                      <span className="font-mono text-[#74a8b3]">
                        {Math.round((selectedClip.filterIntensity ?? 1) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedClip.filterIntensity ?? 1}
                      onChange={(e) =>
                        updateClipProps(
                          selectedClip.id,
                          { filterIntensity: parseFloat(e.target.value) },
                          false
                        )
                      }
                      className="w-full accent-[#5a9ca8] cursor-pointer"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : selectedTextClip ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                <Type className="h-3.5 w-3.5" />
                <span>Teks Overlay</span>
              </div>
              <div className="flex items-center gap-1">
                <span className="rounded bg-[#1d2824] border border-emerald-500/25 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                  {selectedTextClip.timelineStart.toFixed(1)}s – {selectedTextClip.timelineEnd.toFixed(1)}s
                </span>
                <button
                  onClick={() => deleteTextClip(selectedTextClip.id)}
                  title="Hapus teks overlay"
                  className="rounded bg-[#242429] p-1 text-zinc-400 hover:text-rose-400 transition"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-[#26262b] bg-[#141416] p-2.5 space-y-3 text-[11px]">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-medium text-zinc-400">Isi Teks</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        updateTextClip(selectedTextClip.id, {
                          bold: selectedTextClip.bold === false,
                        })
                      }
                      title="Tebal (Bold)"
                      className={`h-5 w-5 rounded border text-[10px] font-bold transition ${
                        selectedTextClip.bold !== false
                          ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-200"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateTextClip(selectedTextClip.id, {
                          italic: !selectedTextClip.italic,
                        })
                      }
                      title="Miring (Italic)"
                      className={`h-5 w-5 rounded border text-[10px] italic font-serif transition ${
                        selectedTextClip.italic
                          ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-200"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      I
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateTextClip(selectedTextClip.id, {
                          uppercase: !selectedTextClip.uppercase,
                        })
                      }
                      title="Huruf Kapital Semua"
                      className={`h-5 px-1.5 rounded border text-[9px] font-semibold transition ${
                        selectedTextClip.uppercase
                          ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-200"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      AA
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={selectedTextClip.text}
                  onFocus={() => pushUndoSnapshot()}
                  onChange={(e) =>
                    updateTextClip(selectedTextClip.id, { text: e.target.value }, false)
                  }
                  placeholder="Ketik teks overlay..."
                  className="w-full rounded-md border border-[#2c2c32] bg-[#1b1b1f] px-2.5 py-1.5 text-xs text-white focus:border-emerald-400 focus:outline-none resize-none leading-snug"
                />
              </div>

              <div className="space-y-2 pt-2 border-t border-[#222228]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-medium text-zinc-400 shrink-0">Jenis Font</span>
                  <select
                    value={selectedTextClip.fontFamily ?? "Arial"}
                    onChange={(e) =>
                      updateTextClip(selectedTextClip.id, { fontFamily: e.target.value })
                    }
                    className="flex-1 min-w-0 rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-1 text-[11px] text-zinc-100 focus:border-emerald-400 focus:outline-none"
                  >
                    <option value="Arial">Arial Modern</option>
                    <option value="Segoe UI">Segoe UI Clean</option>
                    <option value="Impact">Impact Tebal</option>
                    <option value="Trebuchet MS">Trebuchet Dinamis</option>
                    <option value="Georgia">Georgia Serif</option>
                    <option value="Courier New">Courier Mono</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Ukuran Font</span>
                    <div className="flex items-center gap-1">
                      {[
                        { label: "S", size: 32 },
                        { label: "M", size: 44 },
                        { label: "L", size: 58 },
                        { label: "XL", size: 72 },
                      ].map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() =>
                            updateTextClip(selectedTextClip.id, { fontSize: p.size })
                          }
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold border transition ${
                            Math.abs(selectedTextClip.fontSize - p.size) <= 2
                              ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-200"
                              : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      <EditableNumber
                        value={selectedTextClip.fontSize}
                        min={20}
                        max={96}
                        suffix="px"
                        onCommit={(v) =>
                          updateTextClip(selectedTextClip.id, { fontSize: Math.round(v) })
                        }
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={96}
                    step={2}
                    value={selectedTextClip.fontSize}
                    onMouseDown={() => pushUndoSnapshot()}
                    onChange={(e) =>
                      updateTextClip(
                        selectedTextClip.id,
                        { fontSize: parseInt(e.target.value, 10) },
                        false
                      )
                    }
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Jarak Huruf</span>
                    <EditableNumber
                      value={selectedTextClip.letterSpacing ?? 0}
                      min={0}
                      max={10}
                      suffix="px"
                      onCommit={(v) =>
                        updateTextClip(selectedTextClip.id, { letterSpacing: Math.round(v) })
                      }
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={selectedTextClip.letterSpacing ?? 0}
                    onMouseDown={() => pushUndoSnapshot()}
                    onChange={(e) =>
                      updateTextClip(
                        selectedTextClip.id,
                        { letterSpacing: parseInt(e.target.value, 10) },
                        false
                      )
                    }
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-[#222228]">
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="font-medium">Warna Teks</span>
                  <span className="font-mono uppercase text-[9px] text-zinc-300">
                    {selectedTextClip.color || "#ffffff"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    "#ffffff",
                    "#facc15",
                    "#22d3ee",
                    "#fb7185",
                    "#4ade80",
                    "#f97316",
                    "#a78bfa",
                    "#18181b",
                  ].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateTextClip(selectedTextClip.id, { color: c })}
                      style={{ backgroundColor: c }}
                      className={`h-5 w-5 rounded-full border transition ${
                        selectedTextClip.color.toLowerCase() === c
                          ? "border-white ring-2 ring-emerald-400/70 scale-110"
                          : "border-zinc-600 hover:scale-105"
                      }`}
                    />
                  ))}
                  <label
                    title="Pilih warna kustom"
                    className="relative inline-flex h-5 w-6 cursor-pointer items-center justify-center rounded-md border border-[#32323a] bg-[#1b1b1f] text-[9px] text-zinc-300 hover:border-emerald-400 overflow-hidden"
                  >
                    <Palette className="h-3 w-3" />
                    <input
                      type="color"
                      value={selectedTextClip.color || "#ffffff"}
                      onChange={(e) =>
                        updateTextClip(selectedTextClip.id, { color: e.target.value }, false)
                      }
                      className="absolute inset-0 opacity-0 cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-[#222228]">
                <span className="text-[10px] font-medium text-zinc-400">Gaya Latar &amp; Tepi</span>
                <div className="grid grid-cols-3 gap-1 rounded-md bg-[#101012] p-1 border border-[#24242a]">
                  {(
                    [
                      { id: "pill", label: "Pill Box" },
                      { id: "outline", label: "Outline" },
                      { id: "clean", label: "Shadow" },
                    ] as { id: TextBgStyle; label: string }[]
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() =>
                        updateTextClip(selectedTextClip.id, { bgStyle: st.id })
                      }
                      className={`rounded py-1 text-[10px] font-semibold transition ${
                        selectedTextClip.bgStyle === st.id
                          ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/50 shadow-sm"
                          : "text-zinc-400 hover:text-white border border-transparent"
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                {(selectedTextClip.bgStyle === "pill" || selectedTextClip.bgStyle === "outline") && (
                  <div className="space-y-2 rounded-md border border-[#24242a] bg-[#111114] p-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-zinc-400">
                        {selectedTextClip.bgStyle === "pill" ? "Warna Kotak" : "Warna Outline"}
                      </span>
                      <div className="flex items-center gap-1">
                        {["#000000", "#ffffff", "#0f172a", "#0d9488", "#dc2626", "#2563eb"].map((bc) => (
                          <button
                            key={bc}
                            type="button"
                            onClick={() =>
                              updateTextClip(selectedTextClip.id, { bgColor: bc })
                            }
                            style={{ backgroundColor: bc }}
                            className={`h-4 w-4 rounded border transition ${
                              (selectedTextClip.bgColor ?? "#000000").toLowerCase() === bc
                                ? "border-white ring-1 ring-emerald-400"
                                : "border-zinc-600"
                            }`}
                          />
                        ))}
                        <label
                          title="Warna latar kustom"
                          className="relative inline-flex h-4 w-5 cursor-pointer items-center justify-center rounded border border-[#32323a] bg-[#1b1b1f] text-zinc-300 overflow-hidden"
                        >
                          <Palette className="h-2.5 w-2.5" />
                          <input
                            type="color"
                            value={selectedTextClip.bgColor ?? "#000000"}
                            onChange={(e) =>
                              updateTextClip(selectedTextClip.id, { bgColor: e.target.value }, false)
                            }
                            className="absolute inset-0 opacity-0 cursor-pointer"
                          />
                        </label>
                      </div>
                    </div>

                    {selectedTextClip.bgStyle === "pill" ? (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span>Opasitas Kotak</span>
                          <span className="font-mono text-zinc-300">
                            {Math.round((selectedTextClip.bgOpacity ?? 0.72) * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={20}
                          max={95}
                          step={5}
                          value={Math.round((selectedTextClip.bgOpacity ?? 0.72) * 100)}
                          onMouseDown={() => pushUndoSnapshot()}
                          onChange={(e) =>
                            updateTextClip(
                              selectedTextClip.id,
                              { bgOpacity: parseInt(e.target.value, 10) / 100 },
                              false
                            )
                          }
                          className="w-full accent-emerald-400 cursor-pointer"
                        />
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span>Ketebalan Outline</span>
                          <EditableNumber
                            value={selectedTextClip.outlineWidth ?? 4}
                            min={1}
                            max={10}
                            suffix="px"
                            onCommit={(v) =>
                              updateTextClip(selectedTextClip.id, { outlineWidth: Math.round(v) })
                            }
                          />
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={10}
                          step={1}
                          value={selectedTextClip.outlineWidth ?? 4}
                          onMouseDown={() => pushUndoSnapshot()}
                          onChange={(e) =>
                            updateTextClip(
                              selectedTextClip.id,
                              { outlineWidth: parseInt(e.target.value, 10) },
                              false
                            )
                          }
                          className="w-full accent-emerald-400 cursor-pointer"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-[#222228]">
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="font-medium">Posisi Layar</span>
                  <div className="flex items-center gap-1">
                    {[
                      { label: "Atas", y: 18 },
                      { label: "Tengah", y: 50 },
                      { label: "Bawah", y: 74 },
                    ].map((pos) => (
                      <button
                        key={pos.label}
                        type="button"
                        onClick={() =>
                          updateTextClip(selectedTextClip.id, { xPct: 50, yPct: pos.y })
                        }
                        className={`rounded border px-1.5 py-0.5 text-[9px] transition ${
                          Math.abs(selectedTextClip.yPct - pos.y) <= 4 &&
                          Math.abs(selectedTextClip.xPct - 50) <= 4
                            ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-200"
                            : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>X</span>
                      <EditableNumber
                        value={selectedTextClip.xPct}
                        min={5}
                        max={95}
                        suffix="%"
                        onCommit={(v) =>
                          updateTextClip(selectedTextClip.id, { xPct: Math.round(v) })
                        }
                      />
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={95}
                      step={1}
                      value={selectedTextClip.xPct}
                      onMouseDown={() => pushUndoSnapshot()}
                      onChange={(e) =>
                        updateTextClip(
                          selectedTextClip.id,
                          { xPct: parseInt(e.target.value, 10) },
                          false
                        )
                      }
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Y</span>
                      <EditableNumber
                        value={selectedTextClip.yPct}
                        min={5}
                        max={95}
                        suffix="%"
                        onCommit={(v) =>
                          updateTextClip(selectedTextClip.id, { yPct: Math.round(v) })
                        }
                      />
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={95}
                      step={1}
                      value={selectedTextClip.yPct}
                      onMouseDown={() => pushUndoSnapshot()}
                      onChange={(e) =>
                        updateTextClip(
                          selectedTextClip.id,
                          { yPct: parseInt(e.target.value, 10) },
                          false
                        )
                      }
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : selectedSubtitle ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-violet-300">
                <Captions className="h-3.5 w-3.5" />
                <span>Cue Terpilih</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => deleteSubtitleCue(selectedSubtitle.id)}
                  title="Hapus cue subtitle ini"
                  className="rounded bg-[#242429] p-1 text-zinc-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="rounded-md border border-violet-500/30 bg-[#141416] p-2.5 space-y-2.5 text-[11px]">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span>Teks Subtitle</span>
                  <button
                    onClick={() => setCurrentTime(selectedSubtitle.timelineStart)}
                    className="font-mono text-violet-300 hover:underline"
                  >
                    {selectedSubtitle.timelineStart.toFixed(2)}s –{" "}
                    {selectedSubtitle.timelineEnd.toFixed(2)}s
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={selectedSubtitle.text}
                  onFocus={() => pushUndoSnapshot()}
                  onChange={(e) =>
                    updateSubtitleCue(selectedSubtitle.id, { text: e.target.value }, false)
                  }
                  className="w-full rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-1 text-xs text-white focus:border-violet-400 focus:outline-none resize-none"
                />
              </div>

              <div className="pt-2 border-t border-[#24242a] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Preset Gaya
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1">
                  {subtitlePresets.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center rounded border border-[#2c2c32] bg-[#1b1b1f] overflow-hidden hover:border-violet-400/60 transition"
                    >
                      <button
                        onClick={() => applySubtitlePreset(p.id)}
                        className="flex-1 truncate px-2 py-1 text-left text-[10px] font-medium text-zinc-200 hover:text-white"
                      >
                        {p.name}
                      </button>
                      {!p.isBuiltIn && (
                        <button
                          onClick={() => deleteSubtitlePreset(p.id)}
                          title="Hapus preset custom"
                          className="px-1.5 py-1 text-zinc-500 hover:text-rose-400 transition"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={presetNameInput}
                    onChange={(e) => setPresetNameInput(e.target.value)}
                    placeholder="Simpan gaya jadi preset..."
                    className="flex-1 min-w-0 rounded border border-[#2c2c32] bg-[#19191d] px-2 py-1 text-[10px] text-zinc-100 placeholder-zinc-500 focus:border-violet-400 focus:outline-none"
                  />
                  <button
                    onClick={() => {
                      if (!presetNameInput.trim()) return;
                      saveSubtitlePreset(presetNameInput);
                      setPresetNameInput("");
                    }}
                    disabled={!presetNameInput.trim()}
                    title="Simpan preset gaya subtitle"
                    className="inline-flex items-center gap-1 rounded border border-violet-400/40 bg-violet-500/20 px-2 py-1 text-[10px] font-medium text-violet-200 hover:bg-violet-500/30 disabled:opacity-40 transition"
                  >
                    <BookmarkPlus className="h-3 w-3" />
                    Simpan
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "karaoke", label: "Karaoke" },
                      { id: "single", label: "1 Kata" },
                      { id: "sentence", label: "Kalimat" },
                    ] as { id: SubtitleAnimMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      onClick={() => updateSubtitleStyle({ animMode: m.id })}
                      className={`rounded py-1 text-[10px] font-medium border transition ${
                        subtitleStyle.animMode === m.id
                          ? "border-violet-400/70 bg-violet-500/20 text-violet-200"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-zinc-400">Font</span>
                  <div className="flex items-center gap-1">
                    <select
                      value={subtitleStyle.fontFamily}
                      onChange={(e) =>
                        updateSubtitleStyle({ fontFamily: e.target.value })
                      }
                      className="rounded border border-[#2c2c32] bg-[#1b1b1f] px-1.5 py-0.5 text-[10px] text-zinc-100 focus:border-violet-400 focus:outline-none"
                    >
                      <option value="Arial">Arial</option>
                      <option value="Impact">Impact</option>
                      <option value="Montserrat">Montserrat</option>
                      <option value="Segoe UI">Segoe UI</option>
                      <option value="Trebuchet MS">Trebuchet MS</option>
                      <option value="Verdana">Verdana</option>
                      <option value="Tahoma">Tahoma</option>
                    </select>
                    <button
                      onClick={() =>
                        updateSubtitleStyle({ bold: !subtitleStyle.bold })
                      }
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold transition ${
                        subtitleStyle.bold
                          ? "border-violet-400/70 bg-violet-500/20 text-violet-200"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400"
                      }`}
                    >
                      B
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Ukuran Font</span>
                    <EditableNumber
                      value={subtitleStyle.fontSize}
                      min={8}
                      max={36}
                      suffix="px"
                      onCommit={(v) =>
                        updateSubtitleStyle({ fontSize: Math.round(v) })
                      }
                    />
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={36}
                    step={1}
                    value={subtitleStyle.fontSize}
                    onChange={(e) =>
                      updateSubtitleStyle({ fontSize: parseInt(e.target.value, 10) })
                    }
                    className="w-full accent-violet-400 cursor-pointer"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Outline</span>
                      <EditableNumber
                        value={subtitleStyle.outline}
                        min={0}
                        max={8}
                        decimals={1}
                        suffix="px"
                        onCommit={(v) => updateSubtitleStyle({ outline: v })}
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={0.5}
                      value={subtitleStyle.outline}
                      onChange={(e) =>
                        updateSubtitleStyle({ outline: parseFloat(e.target.value) })
                      }
                      className="w-full accent-violet-400 cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Posisi Y</span>
                      <EditableNumber
                        value={subtitleStyle.yPct}
                        min={15}
                        max={90}
                        suffix="%"
                        onCommit={(v) => updateSubtitleStyle({ yPct: Math.round(v) })}
                      />
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={90}
                      step={1}
                      value={subtitleStyle.yPct}
                      onChange={(e) =>
                        updateSubtitleStyle({ yPct: parseInt(e.target.value, 10) })
                      }
                      className="w-full accent-violet-400 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-zinc-400">Warna Highlight</span>
                  <div className="flex items-center gap-1.5">
                    {[
                      { id: "yellow", hex: "#facc15" },
                      { id: "white", hex: "#ffffff" },
                      { id: "cyan", hex: "#22d3ee" },
                      { id: "green", hex: "#4ade80" },
                      { id: "#fb7185", hex: "#fb7185" },
                    ].map((c) => {
                      const active =
                        subtitleStyle.color === c.id || subtitleStyle.color === c.hex;
                      return (
                        <button
                          key={c.id}
                          onClick={() => updateSubtitleStyle({ color: c.id })}
                          style={{ backgroundColor: c.hex }}
                          className={`h-4 w-4 rounded-full border ${
                            active
                              ? "border-white ring-1 ring-violet-400"
                              : "border-zinc-600"
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "outline", label: "Outline" },
                      { id: "box", label: "Box Gelap" },
                      { id: "shadow", label: "Shadow" },
                    ] as { id: SubtitleBgStyle; label: string }[]
                  ).map((st) => (
                    <button
                      key={st.id}
                      onClick={() => updateSubtitleStyle({ bgStyle: st.id })}
                      className={`rounded py-1 text-[10px] font-medium border transition ${
                        subtitleStyle.bgStyle === st.id
                          ? "border-violet-400/70 bg-violet-500/20 text-violet-200"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : selectedVisual ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8dbec7] min-w-0">
                <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{selectedVisual.keyword || "Gambar Overlay"}</span>
              </div>
              <button
                onClick={() => deleteVisualCue(selectedVisual.id)}
                title="Hapus gambar & SFX terkait"
                className="rounded bg-[#242429] p-1 text-zinc-400 hover:text-rose-400 shrink-0"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>

            <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2.5 text-[11px]">
              <div className="space-y-1">
                <span className="text-[10px] text-zinc-400">Konteks / Label</span>
                <input
                  type="text"
                  value={selectedVisual.keyword}
                  onFocus={() => pushUndoSnapshot()}
                  onChange={(e) =>
                    updateVisualCue(selectedVisual.id, { keyword: e.target.value }, false)
                  }
                  placeholder="Label konteks overlay..."
                  className="w-full rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-1 text-xs text-white focus:border-[#5a9ca8] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-zinc-400">
                  Cari Gambar (Wikimedia &amp; Web Search)
                </span>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={selectedVisual.query ?? ""}
                    onFocus={() => pushUndoSnapshot()}
                    onChange={(e) =>
                      updateVisualCue(selectedVisual.id, { query: e.target.value }, false)
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !searchingVisual) {
                        e.preventDefault();
                        runSelectedVisualSearch();
                      }
                    }}
                    placeholder="Kata kunci gambar..."
                    className="flex-1 min-w-0 rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-1 text-xs text-white focus:border-[#5a9ca8] focus:outline-none"
                  />
                  <button
                    disabled={searchingVisual}
                    onClick={runSelectedVisualSearch}
                    className="inline-flex items-center gap-1 rounded bg-[#5a9ca8] hover:bg-[#6cb0bd] disabled:opacity-50 px-2 py-1 text-[10px] font-semibold text-[#0f1315] transition shrink-0"
                  >
                    {searchingVisual ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Search className="h-3 w-3" />
                    )}
                    <span>{searchingVisual ? "..." : "Cari"}</span>
                  </button>
                </div>
                {visualSearchMsg && (
                  <p className="text-[10px] text-amber-300 leading-snug">{visualSearchMsg}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span>Pilih Kandidat (Grid 3×3)</span>
                  <span className="text-zinc-500">
                    {Math.min(selectedVisual.candidates.length, 9)}/9 gambar
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {Array.from({ length: 9 }, (_, idx) => {
                    const cand = selectedVisual.candidates[idx];
                    if (!cand) {
                      return (
                        <div
                          key={`empty-slot-${idx}`}
                          className="relative aspect-square rounded border border-dashed border-[#26262c] bg-[#101013] flex items-center justify-center text-[9px] text-zinc-600"
                        >
                          <span className="absolute left-1 top-1 text-[8px] text-zinc-700">
                            {idx + 1}
                          </span>
                          <span>—</span>
                        </div>
                      );
                    }
                    const active = selectedVisual.activePath === cand.localPath;
                    return (
                      <button
                        key={cand.id}
                        onClick={() =>
                          updateVisualCue(selectedVisual.id, {
                            activePath: cand.localPath,
                          })
                        }
                        title={`${cand.sourceName}: ${cand.title}`}
                        className={`group relative aspect-square overflow-hidden rounded border bg-black ${
                          active
                            ? "border-[#5a9ca8] ring-1 ring-[#5a9ca8]"
                            : "border-[#2c2c32] hover:border-zinc-500"
                        }`}
                      >
                        <img
                          src={convertFileSrc(cand.localPath)}
                          alt={cand.title}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute left-1 top-1 rounded bg-black/75 px-1 text-[8px] font-semibold text-zinc-200">
                          {idx + 1}
                        </span>
                        <span className="absolute bottom-0 left-0 right-0 truncate bg-black/75 px-1 py-0.5 text-[8px] text-zinc-300">
                          {cand.sourceName}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                onClick={async () => {
                  const picked = await open({
                    multiple: false,
                    filters: [
                      {
                        name: "Image",
                        extensions: ["png", "jpg", "jpeg", "webp"],
                      },
                    ],
                  });
                  if (typeof picked === "string" && picked) {
                    updateVisualCue(selectedVisual.id, {
                      activePath: picked,
                      cropTop: 0,
                      cropBottom: 0,
                      cropLeft: 0,
                      cropRight: 0,
                    });
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded border border-[#2c2c32] bg-[#1b1b1f] py-1 text-[10px] font-medium text-zinc-300 hover:border-zinc-500 hover:text-white transition"
              >
                <FolderOpen className="h-3 w-3" />
                <span>Pilih Gambar dari Komputer</span>
              </button>

              <div className="space-y-1 pt-1 border-t border-[#24242a]">
                <span className="text-[10px] text-zinc-400">
                  Efek Suara Saat Muncul (SFX)
                </span>
                <div className="grid grid-cols-5 gap-1">
                  {(
                    [
                      { id: "pop", label: "Pop" },
                      { id: "ding", label: "Ding" },
                      { id: "whoosh", label: "Whoosh" },
                      { id: "swing", label: "Swing" },
                      { id: "none", label: "Mati" },
                    ] as { id: SfxKind; label: string }[]
                  ).map((sf) => (
                    <button
                      key={sf.id}
                      onClick={() =>
                        void changeVisualSfxType(selectedVisual.id, sf.id)
                      }
                      className={`rounded py-1 text-[10px] font-medium border transition ${
                        selectedVisual.sfxType === sf.id
                          ? "border-[#b09b6c] bg-[#2e291d] text-[#d4c298]"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      {sf.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span>Lebar Gambar</span>
                  <EditableNumber
                    value={selectedVisual.widthPct}
                    min={16}
                    max={88}
                    suffix="%"
                    onCommit={(v) =>
                      updateVisualCue(selectedVisual.id, {
                        widthPct: Math.round(v),
                      })
                    }
                  />
                </div>
                <input
                  type="range"
                  min={16}
                  max={88}
                  step={1}
                  value={selectedVisual.widthPct}
                  onChange={(e) =>
                    updateVisualCue(
                      selectedVisual.id,
                      { widthPct: parseInt(e.target.value, 10) },
                      false
                    )
                  }
                  className="w-full accent-[#5a9ca8] cursor-pointer"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Posisi X</span>
                    <EditableNumber
                      value={selectedVisual.xPct}
                      min={10}
                      max={90}
                      suffix="%"
                      onCommit={(v) =>
                        updateVisualCue(selectedVisual.id, {
                          xPct: Math.round(v),
                        })
                      }
                    />
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={1}
                    value={selectedVisual.xPct}
                    onChange={(e) =>
                      updateVisualCue(
                        selectedVisual.id,
                        { xPct: parseInt(e.target.value, 10) },
                        false
                      )
                    }
                    className="w-full accent-[#5a9ca8] cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span>Posisi Y</span>
                    <EditableNumber
                      value={selectedVisual.yPct}
                      min={10}
                      max={85}
                      suffix="%"
                      onCommit={(v) =>
                        updateVisualCue(selectedVisual.id, {
                          yPct: Math.round(v),
                        })
                      }
                    />
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={85}
                    step={1}
                    value={selectedVisual.yPct}
                    onChange={(e) =>
                      updateVisualCue(
                        selectedVisual.id,
                        { yPct: parseInt(e.target.value, 10) },
                        false
                      )
                    }
                    className="w-full accent-[#5a9ca8] cursor-pointer"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1.5 border-t border-[#24242a]">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-medium text-zinc-300">
                    Crop Gambar
                  </span>
                  {(selectedVisual.cropTop ||
                    selectedVisual.cropBottom ||
                    selectedVisual.cropLeft ||
                    selectedVisual.cropRight) ? (
                    <button
                      type="button"
                      onClick={() =>
                        updateVisualCue(selectedVisual.id, {
                          cropTop: 0,
                          cropBottom: 0,
                          cropLeft: 0,
                          cropRight: 0,
                        })
                      }
                      className="rounded px-1.5 py-0.5 text-[9px] font-medium text-[#8dbec7] bg-[#1a282c] border border-[#32515a] hover:bg-[#23373d] transition"
                    >
                      Reset Crop
                    </button>
                  ) : (
                    <span className="text-[9px] text-zinc-500">
                      Seret tepi di preview
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateVisualCue(selectedVisual.id, {
                        cropLeft: 18,
                        cropRight: 18,
                        cropTop: 0,
                        cropBottom: 0,
                      })
                    }
                    className="rounded border border-[#2c2c32] bg-[#18181c] py-1 text-[9px] font-medium text-zinc-300 hover:border-[#5a9ca8] hover:text-white transition"
                  >
                    Potong Samping
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateVisualCue(selectedVisual.id, {
                        cropTop: 15,
                        cropBottom: 15,
                        cropLeft: 0,
                        cropRight: 0,
                      })
                    }
                    className="rounded border border-[#2c2c32] bg-[#18181c] py-1 text-[9px] font-medium text-zinc-300 hover:border-[#5a9ca8] hover:text-white transition"
                  >
                    Potong Atas/Bawah
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateVisualCue(selectedVisual.id, {
                        cropLeft: 24,
                        cropRight: 24,
                        cropTop: 10,
                        cropBottom: 10,
                      })
                    }
                    className="rounded border border-[#2c2c32] bg-[#18181c] py-1 text-[9px] font-medium text-zinc-300 hover:border-[#5a9ca8] hover:text-white transition"
                  >
                    Fokus Tengah
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Kiri</span>
                      <EditableNumber
                        value={selectedVisual.cropLeft ?? 0}
                        min={0}
                        max={45}
                        suffix="%"
                        onCommit={(v) =>
                          updateVisualCue(selectedVisual.id, {
                            cropLeft: Math.round(v),
                          })
                        }
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={45}
                      step={1}
                      value={selectedVisual.cropLeft ?? 0}
                      onChange={(e) =>
                        updateVisualCue(
                          selectedVisual.id,
                          { cropLeft: parseInt(e.target.value, 10) },
                          false
                        )
                      }
                      className="w-full accent-[#5a9ca8] cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Kanan</span>
                      <EditableNumber
                        value={selectedVisual.cropRight ?? 0}
                        min={0}
                        max={45}
                        suffix="%"
                        onCommit={(v) =>
                          updateVisualCue(selectedVisual.id, {
                            cropRight: Math.round(v),
                          })
                        }
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={45}
                      step={1}
                      value={selectedVisual.cropRight ?? 0}
                      onChange={(e) =>
                        updateVisualCue(
                          selectedVisual.id,
                          { cropRight: parseInt(e.target.value, 10) },
                          false
                        )
                      }
                      className="w-full accent-[#5a9ca8] cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Atas</span>
                      <EditableNumber
                        value={selectedVisual.cropTop ?? 0}
                        min={0}
                        max={45}
                        suffix="%"
                        onCommit={(v) =>
                          updateVisualCue(selectedVisual.id, {
                            cropTop: Math.round(v),
                          })
                        }
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={45}
                      step={1}
                      value={selectedVisual.cropTop ?? 0}
                      onChange={(e) =>
                        updateVisualCue(
                          selectedVisual.id,
                          { cropTop: parseInt(e.target.value, 10) },
                          false
                        )
                      }
                      className="w-full accent-[#5a9ca8] cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>Bawah</span>
                      <EditableNumber
                        value={selectedVisual.cropBottom ?? 0}
                        min={0}
                        max={45}
                        suffix="%"
                        onCommit={(v) =>
                          updateVisualCue(selectedVisual.id, {
                            cropBottom: Math.round(v),
                          })
                        }
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={45}
                      step={1}
                      value={selectedVisual.cropBottom ?? 0}
                      onChange={(e) =>
                        updateVisualCue(
                          selectedVisual.id,
                          { cropBottom: parseInt(e.target.value, 10) },
                          false
                        )
                      }
                      className="w-full accent-[#5a9ca8] cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 pt-1 border-t border-[#24242a]">
                <span className="text-[10px] text-zinc-400">Animasi Masuk</span>
                <div className="grid grid-cols-4 gap-1 rounded-md bg-[#101012] p-1 border border-[#24242a]">
                  {(
                    [
                      { id: "pop", label: "Pop" },
                      { id: "fade", label: "Fade" },
                      { id: "slide", label: "Slide" },
                      { id: "none", label: "Statis" },
                    ] as { id: VisualAnimMode; label: string }[]
                  ).map((an) => (
                    <button
                      key={an.id}
                      type="button"
                      onClick={() =>
                        updateVisualCue(selectedVisual.id, { animMode: an.id })
                      }
                      className={`rounded py-1 text-[10px] font-medium transition ${
                        selectedVisual.animMode === an.id
                          ? "border border-[#5a9ca8]/70 bg-[#1d2e32] text-[#8dbec7]"
                          : "border border-transparent text-zinc-400 hover:text-white"
                      }`}
                    >
                      {an.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-[#24242a] text-[10px] text-zinc-400">
                <span className="font-mono">
                  {selectedVisual.timelineStart.toFixed(1)}s –{" "}
                  {selectedVisual.timelineEnd.toFixed(1)}s
                </span>
                <div className="flex items-center gap-1">
                  {[
                    { label: "Atas", y: 24 },
                    { label: "Tengah", y: 38 },
                    { label: "Bawah", y: 60 },
                  ].map((pos) => (
                    <button
                      key={pos.label}
                      type="button"
                      onClick={() =>
                        updateVisualCue(selectedVisual.id, { xPct: 50, yPct: pos.y })
                      }
                      className={`rounded border px-1.5 py-0.5 text-[9px] transition ${
                        Math.abs(selectedVisual.yPct - pos.y) <= 4 &&
                        Math.abs(selectedVisual.xPct - 50) <= 4
                          ? "border-[#5a9ca8]/70 bg-[#1d2e32] text-[#8dbec7]"
                          : "border-[#2c2c32] bg-[#1b1b1f] text-zinc-400 hover:text-white"
                      }`}
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : (
          !hasSelection &&
          storylineSummary && (
            <div className="border-t border-[#26262b] pt-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Layers className="h-3.5 w-3.5 text-[#74a8b3]" />
                <span>Storyline AI</span>
              </div>
              <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 text-[11px] text-zinc-300 leading-relaxed">
                {storylineSummary}
              </div>
            </div>
          )
        )}

        {!hasSelection && (
          <div className="border-t border-[#26262b] pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-violet-300">
              <Captions className="h-3.5 w-3.5" />
              <span>Auto Caption (Whisper)</span>
            </div>
            {subtitleCues.length > 0 && (
              <span className="font-mono text-[10px] text-violet-300">
                {subtitleCues.length} cue
              </span>
            )}
          </div>
          <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2 text-[11px]">
            {(() => {
              const modelsCatalog =
                whisperModels.length > 0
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
                    ];
              const activeModel =
                modelsCatalog.find((m) => m.id === subtitleModelId) ??
                modelsCatalog.find((m) => m.id === "small") ??
                modelsCatalog[0];
              const busy = isGeneratingSubtitles || isDownloadingWhisperModel;

              return (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <span className="block text-[9px] text-zinc-500 mb-0.5">
                        Model Whisper (Float16)
                      </span>
                      <select
                        value={subtitleModelId}
                        onChange={(e) => setSubtitleModelId(e.target.value)}
                        disabled={busy}
                        className="w-full rounded border border-[#2c2c32] bg-[#1b1b1f] px-1.5 py-1 text-[10px] text-zinc-100 focus:border-violet-400 focus:outline-none"
                      >
                        {modelsCatalog.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} {m.installed ? "(Ready)" : `(${m.sizeLabel})`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="block text-[9px] text-zinc-500 mb-0.5">Bahasa</span>
                      <select
                        value={subtitleLanguage}
                        onChange={(e) => setSubtitleLanguage(e.target.value)}
                        disabled={busy}
                        className="w-full rounded border border-[#2c2c32] bg-[#1b1b1f] px-1.5 py-1 text-[10px] text-zinc-100 focus:border-violet-400 focus:outline-none"
                      >
                        <option value="id">Indonesia</option>
                        <option value="en">English</option>
                        <option value="auto">Auto Detect</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 rounded border border-[#24242a] bg-[#18181d] px-2 py-1 text-[10px]">
                    {activeModel?.installed ? (
                      <span className="inline-flex items-center gap-1 text-emerald-300 font-medium truncate">
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                        <span>Siap ({activeModel.sizeLabel})</span>
                      </span>
                    ) : (
                      <span className="text-zinc-400 truncate">
                        Auto-download saat generate ({activeModel?.sizeLabel})
                      </span>
                    )}
                    <button
                      onClick={() => setModelManagerOpen(true, "whisper")}
                      title="Kelola, pilih & unduh model Whisper Float16 di AI Model Manager"
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-violet-300 hover:text-violet-200 hover:underline shrink-0"
                    >
                      <Boxes className="h-3 w-3" />
                      <span>Kelola Model</span>
                    </button>
                  </div>

                  {(isGeneratingSubtitles || isDownloadingWhisperModel) &&
                    subtitleProgress && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] text-violet-300">
                          <span className="truncate">{subtitleProgress.message}</span>
                          <span className="font-mono shrink-0">
                            {subtitleProgress.pct}%
                          </span>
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
                      onClick={runAutoGenerateSubtitles}
                      disabled={busy}
                      className="flex-1 flex items-center justify-center gap-1.5 rounded bg-violet-600/80 hover:bg-violet-500 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-medium text-white transition"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>
                        {isGeneratingSubtitles
                          ? "Memproses..."
                          : isDownloadingWhisperModel
                            ? "Mengunduh Model..."
                            : subtitleCues.length > 0
                              ? "Regenerate Caption"
                              : "Generate Auto-Caption"}
                      </span>
                    </button>
                    {subtitleCues.length > 0 && (
                      <button
                        onClick={clearSubtitles}
                        disabled={busy}
                        title="Hapus semua subtitle"
                        className="rounded border border-[#2c2c32] bg-[#1b1b1f] p-1.5 text-zinc-400 hover:text-rose-400 transition"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </>
              );
            })()}

            {subtitleCues.length > 0 && !selectedSubtitle && (
              <button
                onClick={() => setSelectedSubtitleId(subtitleCues[0].id)}
                className="w-full rounded border border-violet-500/30 bg-violet-500/10 py-1 text-[10px] font-medium text-violet-300 hover:bg-violet-500/20 transition"
              >
                Buka Pengaturan Gaya &amp; Edit Cue ({subtitleCues.length})
              </button>
            )}
          </div>
        </div>
        )}

        {!hasSelection && (
          <div className="border-t border-[#26262b] pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8dbec7]">
                <ImageIcon className="h-3.5 w-3.5" />
                <span>Auto Gambar &amp; SFX</span>
              </div>
              {visualCues.length > 0 && (
                <span className="font-mono text-[10px] text-[#8dbec7]">
                  {visualCues.length} gambar
                </span>
              )}
            </div>
            <div className="rounded-md border border-[#26262b] bg-[#141416] p-2.5 space-y-2 text-[11px]">
              <p className="text-[10px] text-zinc-400 leading-relaxed">
                Cari gambar referensi otomatis dari Wikimedia &amp; Web Search berdasarkan kata kunci caption, lengkap dengan SFX pelan (Pop, Ding, Whoosh, Swing).
              </p>
              {isGeneratingVisualSfx && visualSfxProgress && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] text-[#8dbec7]">
                    <span className="truncate">{visualSfxProgress.message}</span>
                    <span className="font-mono shrink-0">{visualSfxProgress.pct}%</span>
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
                  className="flex-1 flex items-center justify-center gap-1.5 rounded bg-[#5a9ca8] hover:bg-[#6cb0bd] disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#0f1315] transition"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>
                    {isGeneratingVisualSfx
                      ? "Mencari Gambar..."
                      : visualCues.length > 0
                        ? "Regenerate Gambar & SFX"
                        : "Generate Gambar & SFX"}
                  </span>
                </button>
                {visualCues.length > 0 && (
                  <button
                    onClick={clearVisualCues}
                    disabled={isGeneratingVisualSfx}
                    title="Hapus semua gambar & SFX"
                    className="rounded border border-[#2c2c32] bg-[#1b1b1f] p-1.5 text-zinc-400 hover:text-rose-400 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!manualVisualInput.trim() || addingManualVisual) return;
                  setAddingManualVisual(true);
                  void addManualVisualCueWithSearch(manualVisualInput)
                    .then((res) => {
                      if (res.ok || res.count > 0) {
                        setManualVisualInput("");
                      }
                    })
                    .finally(() => setAddingManualVisual(false));
                }}
                className="flex items-center gap-1 pt-1 border-t border-[#24242a]"
              >
                <input
                  type="text"
                  value={manualVisualInput}
                  onChange={(e) => setManualVisualInput(e.target.value)}
                  placeholder="Tambah manual & cari gambar..."
                  className="min-w-0 flex-1 rounded border border-[#2c2c32] bg-[#1b1b1f] px-2 py-1 text-[11px] text-white placeholder:text-zinc-500 focus:border-[#5a9ca8] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!manualVisualInput.trim() || addingManualVisual}
                  className="inline-flex items-center gap-1 rounded border border-[#3a6870] bg-[#1d2e32] px-2 py-1 text-[10px] font-semibold text-[#8dbec7] hover:bg-[#253c42] disabled:opacity-40 transition shrink-0"
                >
                  {addingManualVisual ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Plus className="h-3 w-3" />
                  )}
                  <span>{addingManualVisual ? "Cari..." : "Tambah"}</span>
                </button>
              </form>
            </div>
          </div>
        )}

        {!isBulkMode &&
          !selectedClip &&
          !selectedAudioClip &&
          !selectedVisual &&
          !selectedTextClip &&
          !selectedSubtitle &&
          !storylineSummary && (
            <div className="rounded-md border border-[#26262b] bg-[#141416] p-3 text-[11px] text-zinc-500 flex items-start gap-2">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-zinc-400" />
              <span>
                Pilih klip video, audio, teks, atau subtitle di timeline untuk
                melihat detail dan pengaturan.
              </span>
            </div>
          )}
      </div>
    </aside>
  );
};
