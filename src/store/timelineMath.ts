import type {
  AudioTimelineClip,
  AudioTrackKind,
  MasterAudioAsset,
  TimelineClip,
} from "../types/editor";

export function makeAudioClip(
  asset: MasterAudioAsset,
  track: AudioTrackKind,
  timelineStart: number,
  targetDuration?: number
): AudioTimelineClip {
  const dur = Math.max(
    0.5,
    Math.min(asset.duration, targetDuration ?? asset.duration)
  );
  const roundedStart = Math.round(timelineStart * 1000) / 1000;
  const roundedDur = Math.round(dur * 1000) / 1000;
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `aud_${Date.now()}_${Math.random()}`,
    track,
    name: asset.name,
    path: asset.path,
    sourceStart: 0,
    duration: roundedDur,
    maxDuration: asset.duration,
    timelineStart: roundedStart,
    timelineEnd: Math.round((roundedStart + roundedDur) * 1000) / 1000,
    volume: track === "bgm" ? 0.35 : 1.0,
    muted: false,
    waveformPeaks: asset.waveformPeaks,
  };
}

export function recalculateTimeline(
  clips: TimelineClip[],
  audioDuration: number,
  lockToAudio: boolean
): TimelineClip[] {
  if (clips.length === 0) {
    return [];
  }
  const cloned = clips.map((c) => {
    const hardLimit =
      c.sourceDuration && c.sourceDuration > 0.1
        ? Math.max(0.5, c.sourceDuration - c.sourceStart - 0.04)
        : Math.max(0.5, c.maxDuration);
    return {
      ...c,
      maxDuration: Math.min(c.maxDuration, hardLimit),
    };
  });

  if (lockToAudio && audioDuration > 0) {
    for (let pass = 0; pass < 6; pass++) {
      const sum = cloned.reduce((acc, c) => acc + c.duration, 0);
      const diff = audioDuration - sum;
      if (Math.abs(diff) <= 0.002) break;
      if (diff > 0) {
        const slack = cloned.reduce(
          (acc, c) => acc + Math.max(0, c.maxDuration - c.duration),
          0
        );
        if (slack > 0.002) {
          for (const item of cloned) {
            const avail = Math.max(0, item.maxDuration - item.duration);
            item.duration += diff * (avail / slack);
          }
        } else if (sum > 0) {
          const factor = audioDuration / sum;
          for (const item of cloned) {
            item.duration = Math.max(0.5, item.duration * factor);
          }
          break;
        }
      } else {
        const reducible = cloned.reduce(
          (acc, c) => acc + Math.max(0, c.duration - 0.5),
          0
        );
        if (reducible > 0.002) {
          for (const item of cloned) {
            const avail = Math.max(0, item.duration - 0.5);
            item.duration += diff * (avail / reducible);
          }
        } else if (sum > 0) {
          const factor = audioDuration / sum;
          for (const item of cloned) {
            item.duration = Math.max(0.4, item.duration * factor);
          }
          break;
        }
      }
    }
  }

  let cursor = 0;
  for (let i = 0; i < cloned.length; i++) {
    const isLast = i === cloned.length - 1;
    const dur =
      isLast && lockToAudio && audioDuration > 0
        ? Math.max(0.4, audioDuration - cursor)
        : Math.round(cloned[i].duration * 1000) / 1000;
    cloned[i].duration = dur;
    cloned[i].timelineStart = Math.round(cursor * 1000) / 1000;
    cursor += dur;
    cloned[i].timelineEnd =
      isLast && lockToAudio && audioDuration > 0
        ? audioDuration
        : Math.round(cursor * 1000) / 1000;
  }

  return cloned;
}

export function getEffectiveMasterDuration(
  masterAudio: MasterAudioAsset | null,
  audioClips: AudioTimelineClip[],
  timelineClips: TimelineClip[]
): number {
  const masterClips = audioClips.filter((c) => c.track === "master");
  if (masterClips.length > 0) {
    return masterClips.reduce((max, c) => Math.max(max, c.timelineEnd), 0);
  }
  if (audioClips.length === 0 && masterAudio && masterAudio.duration > 0.2) {
    return masterAudio.duration;
  }
  const anyAudioEnd = audioClips.reduce((max, c) => Math.max(max, c.timelineEnd), 0);
  if (anyAudioEnd > 0.2) return anyAudioEnd;
  if (timelineClips.length > 0) return timelineClips[timelineClips.length - 1].timelineEnd;
  return 0;
}

export function getTimelineTotalDuration(
  masterAudio: MasterAudioAsset | null,
  audioClips: AudioTimelineClip[],
  timelineClips: TimelineClip[]
): number {
  const hasMasterClips = audioClips.some((c) => c.track === "master");
  const masterTrackEnd = audioClips
    .filter((c) => c.track === "master")
    .reduce((max, c) => Math.max(max, c.timelineEnd), 0);
  const anyAudioEnd = audioClips.reduce((max, c) => Math.max(max, c.timelineEnd), 0);
  const videoEnd =
    timelineClips.length > 0 ? timelineClips[timelineClips.length - 1].timelineEnd : 0;
  const fallbackMaster =
    !hasMasterClips && audioClips.length === 0 ? (masterAudio?.duration ?? 0) : 0;
  return Math.max(masterTrackEnd, anyAudioEnd, videoEnd, fallbackMaster);
}
