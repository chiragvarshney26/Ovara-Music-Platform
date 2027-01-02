import type { AvoidTuneSegment, Song, TransitionIntensity } from "../../types/music";
import {
  computeTransitionGains,
  resolveDynamicCrossfadeWindow,
  snapCrossfadeCueToBeatGrid,
  type TransitionCurveType,
} from "./TransitionScheduler";

export interface ResolvedCoreMixWindow {
  startSec: number;
  endSec: number;
  effectiveDurationSec: number;
  isValidCustomWindow: boolean;
  source: "verified_window" | "preview_or_short_fallback" | "unverified_fallback";
}

interface CachedCoreMixEntry {
  startSec: number;
  endSec: number;
  durationSec: number;
  avoidSegments?: AvoidTuneSegment[];
  beatGridSec?: number[];
  cachedAt: number;
}

const MAX_CACHE_ENTRIES = 120;
const coreMixCache = new Map<string, CachedCoreMixEntry>();

export function cacheCoreMixAnalysis(song: Partial<Song> | null | undefined): void {
  if (!song?.id) return;
  const start = song.selectedStartSec;
  const end = song.selectedEndSec ?? song.recommendedTransitionSec;
  const dur = Math.round(song.duration || 0);
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start + 10
  ) {
    return;
  }

  if (coreMixCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = coreMixCache.keys().next().value;
    if (oldestKey) coreMixCache.delete(oldestKey);
  }
  coreMixCache.set(song.id, {
    startSec: Math.round(start),
    endSec: Math.round(end),
    durationSec: dur > 0 ? dur : Math.round(end),
    avoidSegments: Array.isArray(song.avoidSegments) ? song.avoidSegments : undefined,
    beatGridSec: Array.isArray(song.beatGridSec) ? song.beatGridSec : undefined,
    cachedAt: Date.now(),
  });
}

export function clearCoreMixCache(): void {
  coreMixCache.clear();
}

export function getCachedCoreMixAnalysis(trackId?: string | null): CachedCoreMixEntry | null {
  if (!trackId) return null;
  return coreMixCache.get(trackId) || null;
}

/**
 * Resolves, validates, and clamps the active Core Mix Window [IN, OUT]
 * against actual playable track duration, guaranteeing IN < OUT and safe fallbacks
 * for 30s previews, short tracks, or missing/unverified analysis.
 */
export function resolveCoreMixWindow(
  song: Partial<Song> | null | undefined,
  actualDurationSec?: number
): ResolvedCoreMixWindow {
  const fallbackDur = Math.max(
    1,
    Math.round(
      actualDurationSec && Number.isFinite(actualDurationSec) && actualDurationSec > 0
        ? actualDurationSec
        : song?.duration && Number.isFinite(song.duration) && song.duration > 0
          ? song.duration
          : song?.isPreviewOnly || song?.playbackType === "preview"
            ? 30
            : 210
    )
  );

  if (!song) {
    return {
      startSec: 0,
      endSec: fallbackDur,
      effectiveDurationSec: fallbackDur,
      isValidCustomWindow: false,
      source: "unverified_fallback",
    };
  }

  const isPreview =
    Boolean(song.isPreviewOnly) ||
    song.playbackType === "preview" ||
    song.playbackSource === "itunes_preview";

  if (isPreview || fallbackDur <= 45) {
    return {
      startSec: 0,
      endSec: fallbackDur,
      effectiveDurationSec: fallbackDur,
      isValidCustomWindow: false,
      source: "preview_or_short_fallback",
    };
  }

  const cached = getCachedCoreMixAnalysis(song.id);
  const rawStart =
    typeof song.selectedStartSec === "number" && Number.isFinite(song.selectedStartSec)
      ? song.selectedStartSec
      : cached?.startSec;
  const rawEnd =
    typeof song.selectedEndSec === "number" && Number.isFinite(song.selectedEndSec)
      ? song.selectedEndSec
      : typeof song.recommendedTransitionSec === "number" &&
          Number.isFinite(song.recommendedTransitionSec)
        ? song.recommendedTransitionSec
        : cached?.endSec;

  if (
    typeof rawStart !== "number" ||
    typeof rawEnd !== "number" ||
    !Number.isFinite(rawStart) ||
    !Number.isFinite(rawEnd) ||
    rawStart < 0 ||
    rawEnd <= rawStart + 12
  ) {
    return {
      startSec: 0,
      endSec: fallbackDur,
      effectiveDurationSec: fallbackDur,
      isValidCustomWindow: false,
      source: "unverified_fallback",
    };
  }

  // If analysis is explicitly unverified AND the window starts at a fabricated mid-track offset,
  // respect safe unverified playback unless verified lyrics/audio confirmed the window.
  if (
    song.activeSectionConfidence === "estimated_unverified" &&
    rawStart > 1 &&
    song.analysisProvenance !== "verified_audio" &&
    song.analysisProvenance !== "verified_lyrics" &&
    song.analysisProvenance !== "manual_override"
  ) {
    return {
      startSec: 0,
      endSec: fallbackDur,
      effectiveDurationSec: fallbackDur,
      isValidCustomWindow: false,
      source: "unverified_fallback",
    };
  }

  // Clamp cleanly within actual playable duration while ensuring IN < OUT with >= 12s play span
  const maxAllowedStart = Math.max(0, fallbackDur - 14);
  const startSec = Math.max(0, Math.min(maxAllowedStart, Math.round(rawStart)));
  const clampedEnd = Math.min(fallbackDur, Math.round(rawEnd));

  if (clampedEnd <= startSec + 11) {
    // Provided window doesn't fit inside actual audio duration cleanly -> safe fallback from 0
    return {
      startSec: 0,
      endSec: fallbackDur,
      effectiveDurationSec: fallbackDur,
      isValidCustomWindow: false,
      source: "unverified_fallback",
    };
  }

  cacheCoreMixAnalysis({
    ...song,
    duration: fallbackDur,
    selectedStartSec: startSec,
    selectedEndSec: clampedEnd,
  });

  return {
    startSec,
    endSec: clampedEnd,
    effectiveDurationSec: fallbackDur,
    isValidCustomWindow: startSec > 0 || clampedEnd < fallbackDur - 2,
    source: "verified_window",
  };
}

export interface CoreMixTickInput {
  track: Song;
  currentTimeSec: number;
  durationSec: number;
  nextTrack: Song | null;
  hasEnteredWindow: boolean;
  alreadyTriggered: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  isSeeking: boolean;
  isTransitionFading: boolean;
  lastAvoidSkipMs: number;
  nowMs: number;
  skippedAvoidIds: ReadonlySet<string>;
  crossfadeMode: "auto" | "manual";
  manualCrossfadeSec: number;
  intensity: TransitionIntensity;
}

export type CoreMixTickDecision =
  | { action: "noop"; window: ResolvedCoreMixWindow; targetEndSec: number }
  | {
      action: "enforce_in_boundary";
      seekToSec: number;
      window: ResolvedCoreMixWindow;
      targetEndSec: number;
    }
  | {
      action: "skip_avoid_segment";
      segmentId: string;
      jumpToSec: number;
      window: ResolvedCoreMixWindow;
      targetEndSec: number;
    }
  | {
      action: "prepare_next";
      nextStartSec: number;
      window: ResolvedCoreMixWindow;
      targetEndSec: number;
      fadeStartSec: number;
    }
  | {
      action: "crossfade";
      progress: number;
      deckAGain: number;
      deckBGain: number;
      fadeCurve: TransitionCurveType;
      nextStartSec: number;
      window: ResolvedCoreMixWindow;
      targetEndSec: number;
    }
  | {
      action: "complete_transition";
      nextStartSec: number;
      window: ResolvedCoreMixWindow;
      targetEndSec: number;
    }
  | {
      action: "complete_queue_end";
      window: ResolvedCoreMixWindow;
      targetEndSec: number;
    }
  | {
      action: "reset_idle";
      window: ResolvedCoreMixWindow;
      targetEndSec: number;
    };

/**
 * Pure deterministic playback tick evaluator for DJ Mode's Core Mix Window.
 * Guarantees playback enters at Core Mix IN, respects internal Avoid segments,
 * prepares Deck B ahead of Core Mix OUT, crossfades seamlessly, and transitions
 * cleanly into Deck B's Core Mix IN without duplicate triggers.
 */
export function evaluateCoreMixPlaybackTick(input: CoreMixTickInput): CoreMixTickDecision {
  const {
    track,
    currentTimeSec,
    durationSec,
    nextTrack,
    hasEnteredWindow,
    alreadyTriggered,
    isPlaying,
    isBuffering,
    isSeeking,
    isTransitionFading,
    lastAvoidSkipMs,
    nowMs,
    skippedAvoidIds,
    crossfadeMode,
    manualCrossfadeSec,
    intensity,
  } = input;

  const window = resolveCoreMixWindow(track, durationSec);
  const effDur = window.effectiveDurationSec;

  const beatGrid = track.beatGridSec ?? getCachedCoreMixAnalysis(track.id)?.beatGridSec;
  const maxSafeOut = window.endSec >= effDur - 0.5 ? Math.max(window.startSec + 8, effDur - 0.45) : window.endSec;
  const snappedEnd = snapCrossfadeCueToBeatGrid(maxSafeOut, beatGrid, 0.55);
  const targetEndSec = Math.max(
    window.startSec + 8,
    Math.min(effDur - 0.4, snappedEnd)
  );

  if (!isPlaying || isBuffering || isSeeking || alreadyTriggered) {
    return { action: "noop", window, targetEndSec };
  }

  // Enforce entry strictly at Core Mix IN if browser audio/iframe started near 0:00 prior to landing at IN
  if (!hasEnteredWindow && window.startSec > 2 && currentTimeSec < window.startSec - 1.8) {
    return {
      action: "enforce_in_boundary",
      seekToSec: window.startSec,
      window,
      targetEndSec,
    };
  }

  // Skip unsuitable internal tune fillers silently when playback enters an Avoid segment within [IN, OUT]
  const avoidSegs = track.avoidSegments ?? getCachedCoreMixAnalysis(track.id)?.avoidSegments;
  if (
    !isTransitionFading &&
    Array.isArray(avoidSegs) &&
    avoidSegs.length > 0 &&
    nowMs - lastAvoidSkipMs > 1400
  ) {
    const hitSeg = avoidSegs.find(
      (seg) =>
        !skippedAvoidIds.has(seg.id) &&
        seg.endSec > seg.startSec + 3 &&
        seg.endSec < targetEndSec - 3 &&
        currentTimeSec >= seg.startSec &&
        currentTimeSec < Math.min(seg.endSec - 1.5, seg.startSec + 3.5)
    );
    if (hitSeg) {
      const jumpToSec = Math.max(hitSeg.endSec, Math.min(targetEndSec - 3, hitSeg.endSec));
      return {
        action: "skip_avoid_segment",
        segmentId: hitSeg.id,
        jumpToSec,
        window,
        targetEndSec,
      };
    }
  }

  const nextWindow = nextTrack ? resolveCoreMixWindow(nextTrack, nextTrack.duration) : null;
  const nextStartSec = nextWindow ? nextWindow.startSec : 0;

  if (!nextTrack) {
    // Final track in a non-repeating DJ queue must STILL stop cleanly at its own Core Mix OUT
    if (currentTimeSec >= targetEndSec) {
      return { action: "complete_queue_end", window, targetEndSec };
    }
    return { action: "reset_idle", window, targetEndSec };
  }

  const playWindowSec = Math.max(10, targetEndSec - window.startSec);
  const { durationSec: fadeWindowSec, fadeCurve } = resolveDynamicCrossfadeWindow({
    currentTrack: track,
    nextTrack,
    crossfadeMode,
    manualCrossfadeSec,
    intensity,
    playWindowSec,
  });

  const fadeStartSec = Math.max(window.startSec + 3, targetEndSec - fadeWindowSec);
  const prepareStartSec = Math.max(window.startSec + 1, fadeStartSec - 5);

  if (currentTimeSec >= targetEndSec) {
    return {
      action: "complete_transition",
      nextStartSec,
      window,
      targetEndSec,
    };
  }

  if (currentTimeSec >= fadeStartSec && currentTimeSec < targetEndSec) {
    const progress = Math.max(
      0,
      Math.min(1, (currentTimeSec - fadeStartSec) / Math.max(0.5, targetEndSec - fadeStartSec))
    );
    const { deckAGain, deckBGain } = computeTransitionGains(progress, fadeCurve);
    return {
      action: "crossfade",
      progress: Number(progress.toFixed(3)),
      deckAGain,
      deckBGain,
      fadeCurve,
      nextStartSec,
      window,
      targetEndSec,
    };
  }

  if (currentTimeSec >= prepareStartSec && currentTimeSec < fadeStartSec) {
    return {
      action: "prepare_next",
      nextStartSec,
      window,
      targetEndSec,
      fadeStartSec,
    };
  }

  return { action: "reset_idle", window, targetEndSec };
}
