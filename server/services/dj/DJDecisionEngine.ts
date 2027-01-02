import { selectPlaybackRange, type RangeSelectionOutput } from "./PlaybackRangeSelector.ts";
import { buildTransitionPlan } from "./TransitionEngine.ts";
import type {
  DJSelectionDecision,
  DJTrackAnalysis,
  DjCandidateSong,
  ManualRangeOverride,
  TransitionIntensity,
} from "./types.ts";

export interface DJDecisionParams {
  song: DjCandidateSong;
  analysis: DJTrackAnalysis;
  prevSong?: DjCandidateSong | null;
  prevAnalysis?: DJTrackAnalysis | null;
  prevRange?: RangeSelectionOutput | null;
  mode: string;
  phaseLabel?: string;
  trackIndex: number;
  autoRangeEnabled?: boolean;
  avoidTuneEnabled?: boolean;
  avoidStartingEnabled?: boolean;
  transitionIntensity?: TransitionIntensity;
  manualCrossfadeSec?: number | null;
  manualOverride?: ManualRangeOverride | null;
}

/**
 * Unified AI DJ Decision Engine combining Profile rules, Playback Range Selection,
 * and Transition Engine into an explainable DJ cue & transition decision.
 */
export function computeDjTrackDecision(params: DJDecisionParams): {
  decision: DJSelectionDecision;
  range: RangeSelectionOutput;
} {
  const {
    song,
    analysis,
    prevSong,
    prevAnalysis,
    prevRange,
    mode,
    phaseLabel,
    trackIndex,
    autoRangeEnabled = true,
    avoidTuneEnabled = autoRangeEnabled,
    avoidStartingEnabled = autoRangeEnabled,
    transitionIntensity,
    manualCrossfadeSec,
    manualOverride,
  } = params;

  const range = selectPlaybackRange({
    song,
    analysis,
    prevSong,
    prevAnalysis,
    mode,
    phaseLabel,
    trackIndex,
    autoRangeEnabled,
    avoidTuneEnabled,
    avoidStartingEnabled,
    manualOverride,
  });

  const transitionPlan = buildTransitionPlan({
    fromSong: prevSong,
    fromAnalysis: prevAnalysis,
    fromRange: prevRange,
    toSong: song,
    toAnalysis: analysis,
    toRange: range,
    mode,
    transitionIntensity,
    manualCrossfadeSec,
  });

  const decision: DJSelectionDecision = {
    selectedStartSec: range.selectedStartSec,
    selectedEndSec: range.selectedEndSec,
    recommendedDurationSec: range.recommendedDurationSec,
    activeSectionLabel: range.activeSectionLabel,
    activeSectionType: range.activeSectionType,
    activeSectionConfidence: range.activeSectionConfidence,
    activeSectionConfidenceScore: range.activeSectionConfidenceScore,
    transitionType: transitionPlan.transitionStyle,
    transitionDurationSec: transitionPlan.crossfadeDurationSec,
    transitionNote: transitionPlan.explanation,
    aiReason: range.selectionReason,
    isManualOverride: range.isManualOverride,
    avoidSegments: range.avoidSegments,
    transitionPlan,
  };

  return { decision, range };
}
