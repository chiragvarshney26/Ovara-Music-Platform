import type { SongDTO } from "../providers/types.ts";
import { computeDjTrackDecision } from "./dj/DJDecisionEngine.ts";
import { hydrateStoredRecordToDjAnalysis } from "./dj/DJAnalysisCache.ts";
import type {
  AvoidTuneSegment,
  DJTrackAnalysis,
  ManualRangeOverride,
  SongSectionType,
  StyleClusterId,
  TransitionIntensity,
  TransitionPlan,
  TransitionStyle,
} from "./dj/types.ts";
import type { SongSectionRecord, StoredSongAnalysisRecord } from "./songStructureAnalyzer.ts";
import { inferProfile, shareSimilarityCluster, type TrackContextProfile } from "./recommendationEngine.ts";

export type TransitionPreset = "short" | "normal" | "extended";

export type TransitionType = TransitionStyle;

export interface DjSectionWindow {
  selectedStartSec: number;
  selectedEndSec: number;
  recommendedDurationSec: number;
  activeSectionLabel: string;
  activeSectionType: SongSectionType;
  activeSectionConfidence: StoredSongAnalysisRecord["confidence"];
  activeSectionConfidenceScore: number;
  transitionType: TransitionType;
  transitionDurationSec: number;
  transitionNote: string;
  aiReason: string;
  isManualOverride: boolean;
  avoidSegments?: AvoidTuneSegment[];
  transitionPlan?: TransitionPlan;
}

export function getTransitionSeconds(preset?: TransitionPreset | string): number {
  if (preset === "short") return 3;
  if (preset === "extended") return 6;
  return 4.5; // Balanced adaptive baseline
}

export function presetToTransitionIntensity(preset?: TransitionPreset | string): TransitionIntensity {
  if (preset === "short") return "energetic";
  if (preset === "extended") return "smooth";
  return "balanced";
}

/**
 * Camelot harmonic key compatibility (1A-12A, 1B-12B).
 * Returns score 0..1 ONLY when both tracks carry reliable key annotations.
 */
export function computeCamelotCompatibility(
  keyA?: string | null,
  keyB?: string | null
): number | null {
  if (!keyA || !keyB) return null;
  const parse = (raw: string): { num: number; mode: "A" | "B" } | null => {
    const m = raw.trim().toUpperCase().match(/^(\d{1,2})([AB])$/);
    if (!m) return null;
    const num = Number(m[1]);
    if (num < 1 || num > 12) return null;
    return { num, mode: m[2] as "A" | "B" };
  };
  const a = parse(keyA);
  const b = parse(keyB);
  if (!a || !b) return null;

  if (a.num === b.num && a.mode === b.mode) return 1.0; // Identical key
  if (a.num === b.num && a.mode !== b.mode) return 0.92; // Relative major/minor
  const diff = Math.min(Math.abs(a.num - b.num), 12 - Math.abs(a.num - b.num));
  if (diff === 1 && a.mode === b.mode) return 0.9; // Adjacent wheel step
  if (diff === 2 && a.mode === b.mode) return 0.65;
  return 0.25;
}

const STYLE_TRANSITION_MATRIX: Record<StyleClusterId, Partial<Record<StyleClusterId, number>>> = {
  rap_hiphop: {
    rap_hiphop: 0.48,
    bollywood_dance: 0.36,
    punjabi_party: 0.36,
    nineties_dance: 0.08,
    bollywood_mid: 0.05,
    nineties_romantic: -1.1,
    romantic_melody: -1.25,
    sufi_indie_chill: -1.35,
    emotional_sad: -1.9,
    retro_classic: -1.4,
    devotional_bhakti: -2.5,
  },
  punjabi_party: {
    punjabi_party: 0.5,
    bollywood_dance: 0.4,
    rap_hiphop: 0.32,
    nineties_dance: 0.14,
    bollywood_mid: 0.12,
    nineties_romantic: -0.95,
    romantic_melody: -1.15,
    sufi_indie_chill: -1.25,
    emotional_sad: -1.85,
    retro_classic: -1.2,
    devotional_bhakti: -2.5,
  },
  bollywood_dance: {
    bollywood_dance: 0.46,
    punjabi_party: 0.4,
    rap_hiphop: 0.32,
    nineties_dance: 0.26,
    bollywood_mid: 0.16,
    nineties_romantic: -0.75,
    romantic_melody: -0.95,
    sufi_indie_chill: -1.2,
    emotional_sad: -1.8,
    retro_classic: -0.9,
    devotional_bhakti: -2.5,
  },
  nineties_dance: {
    nineties_dance: 0.5,
    bollywood_dance: 0.3,
    retro_classic: 0.22,
    nineties_romantic: 0.16,
    punjabi_party: 0.18,
    bollywood_mid: 0.12,
    emotional_sad: -1.1,
    rap_hiphop: -0.45,
    devotional_bhakti: -2.5,
  },
  nineties_romantic: {
    nineties_romantic: 0.5,
    romantic_melody: 0.38,
    retro_classic: 0.26,
    sufi_indie_chill: 0.22,
    emotional_sad: 0.16,
    nineties_dance: 0.08,
    bollywood_mid: 0.16,
    rap_hiphop: -1.3,
    punjabi_party: -0.9,
    bollywood_dance: -0.8,
    devotional_bhakti: -2.2,
  },
  retro_classic: {
    retro_classic: 0.52,
    nineties_romantic: 0.32,
    nineties_dance: 0.24,
    romantic_melody: 0.2,
    sufi_indie_chill: 0.14,
    emotional_sad: 0.05,
    rap_hiphop: -1.5,
    punjabi_party: -1.2,
    devotional_bhakti: -2.0,
  },
  romantic_melody: {
    romantic_melody: 0.5,
    nineties_romantic: 0.36,
    sufi_indie_chill: 0.32,
    emotional_sad: 0.2,
    bollywood_mid: 0.18,
    retro_classic: 0.1,
    rap_hiphop: -1.35,
    punjabi_party: -1.0,
    bollywood_dance: -0.85,
    devotional_bhakti: -2.2,
  },
  emotional_sad: {
    emotional_sad: 0.52,
    sufi_indie_chill: 0.34,
    romantic_melody: 0.28,
    nineties_romantic: 0.24,
    retro_classic: 0.12,
    bollywood_mid: 0.02,
    rap_hiphop: -2.0,
    punjabi_party: -1.85,
    bollywood_dance: -1.75,
    nineties_dance: -1.4,
    devotional_bhakti: -2.2,
  },
  sufi_indie_chill: {
    sufi_indie_chill: 0.5,
    romantic_melody: 0.34,
    emotional_sad: 0.22,
    nineties_romantic: 0.22,
    retro_classic: 0.14,
    bollywood_mid: 0.15,
    rap_hiphop: -1.4,
    punjabi_party: -1.1,
    bollywood_dance: -1.0,
    devotional_bhakti: -1.8,
  },
  devotional_bhakti: {
    devotional_bhakti: 0.65,
    sufi_indie_chill: -1.5,
    romantic_melody: -2.0,
    emotional_sad: -2.0,
    rap_hiphop: -3.0,
    bollywood_dance: -3.0,
    punjabi_party: -3.0,
  },
  bollywood_mid: {
    bollywood_mid: 0.34,
    bollywood_dance: 0.28,
    romantic_melody: 0.26,
    punjabi_party: 0.22,
    nineties_romantic: 0.18,
    nineties_dance: 0.16,
    sufi_indie_chill: 0.12,
    emotional_sad: -0.25,
    rap_hiphop: 0.1,
    devotional_bhakti: -2.2,
  },
};

export interface TransitionScoreInput {
  prevSong: Partial<SongDTO> | null;
  prevProfile: TrackContextProfile | null;
  prevAnalysis: DJTrackAnalysis | StoredSongAnalysisRecord | null;
  candSong: SongDTO;
  candProfile: TrackContextProfile;
  candAnalysis: DJTrackAnalysis | StoredSongAnalysisRecord;
  modeNorm: string;
  phaseLabel: string;
  targetEnergy: "high" | "medium" | "calm" | "unknown";
  isIntentionalStepDown: boolean;
}

/**
 * Compute continuous transition compatibility score & breakdown between prev track and candidate track.
 */
export function scoreMusicalCompatibility(input: TransitionScoreInput): {
  score: number;
  bpmCompatibility: number;
  energyCompatibility: number;
  styleCompatibility: number;
  keyCompatibility: number | null;
} {
  const {
    prevProfile,
    prevAnalysis,
    candSong,
    candProfile,
    candAnalysis,
    modeNorm,
    targetEnergy,
    isIntentionalStepDown,
  } = input;

  const candCluster = candAnalysis.styleCluster as StyleClusterId;

  // 1. Style cluster compatibility + hard incompatibility guards
  let styleCompatibility = 0.2;
  if (prevAnalysis) {
    const prevCluster = prevAnalysis.styleCluster as StyleClusterId;
    styleCompatibility = STYLE_TRANSITION_MATRIX[prevCluster]?.[candCluster] ?? 0;
    if (isIntentionalStepDown && styleCompatibility < -0.5 && candCluster !== "devotional_bhakti") {
      styleCompatibility = Math.max(-0.2, styleCompatibility * 0.25);
    }
  }

  // 2. BPM / Tempo compatibility (handles direct match + DJ half/double-time compatibility)
  const prevBpm = prevAnalysis ? prevAnalysis.bpm ?? prevAnalysis.estimatedTempoBpm : null;
  const candBpm = candAnalysis.bpm ?? candAnalysis.estimatedTempoBpm;
  let bpmCompatibility = 0.1;

  if (prevBpm && candBpm) {
    const directDiff = Math.abs(prevBpm - candBpm);
    const halfDiff = Math.abs(prevBpm - candBpm * 2);
    const doubleDiff = Math.abs(prevBpm * 2 - candBpm);
    const effectiveDiff = Math.min(directDiff, halfDiff + 4, doubleDiff + 4);

    if (effectiveDiff <= 5) bpmCompatibility = 0.36;
    else if (effectiveDiff <= 11) bpmCompatibility = 0.24;
    else if (effectiveDiff <= 18) bpmCompatibility = 0.1;
    else if (effectiveDiff <= 28) bpmCompatibility = -0.14;
    else bpmCompatibility = -0.34;
  }

  // 3. Energy progression compatibility (0..100 scale, prevents abrupt drops)
  const targetScore =
    targetEnergy === "high" ? 84 : targetEnergy === "calm" ? 38 : 58;
  const energyDeltaFromTarget = Math.abs(candAnalysis.energyScore - targetScore);
  let energyCompatibility = Math.max(-0.35, 0.32 - energyDeltaFromTarget / 110);

  if (prevAnalysis && !isIntentionalStepDown) {
    const stepDiff = candAnalysis.energyScore - prevAnalysis.energyScore;
    if (stepDiff < -28) {
      energyCompatibility -= 0.55;
    } else if (Math.abs(stepDiff) <= 14) {
      energyCompatibility += 0.18;
    }
  }

  // 4. Language, Era, Singer continuity
  let contextBonus = 0;
  if (prevProfile) {
    if (prevProfile.language === candProfile.language) contextBonus += 0.16;
    else if (
      /hindi|punjabi/i.test(prevProfile.language) &&
      /hindi|punjabi/i.test(candProfile.language) &&
      (modeNorm.toLowerCase().includes("party") || modeNorm.toLowerCase().includes("wedding"))
    ) {
      contextBonus += 0.1;
    } else if (prevProfile.isBollywoodHindi !== candProfile.isBollywoodHindi) {
      contextBonus -= 0.7;
    }

    if (prevProfile.musicalEra !== "unknown" && prevProfile.musicalEra === candProfile.musicalEra) {
      contextBonus += 0.18;
    }
    if (
      prevProfile.primarySinger !== "unknown" &&
      shareSimilarityCluster(prevProfile.primarySinger, candProfile.primarySinger)
    ) {
      contextBonus += 0.2;
    }
    if (
      prevProfile.primarySinger !== "unknown" &&
      prevProfile.primarySinger === candProfile.primarySinger
    ) {
      contextBonus -= 0.42;
    }
  }

  // 5. Verified Camelot harmonic key bonus
  const keyCompatibility = computeCamelotCompatibility(
    prevAnalysis?.camelotKey,
    candAnalysis.camelotKey
  );
  const keyBonus = keyCompatibility !== null ? (keyCompatibility - 0.5) * 0.28 : 0;

  // Prefer verified-structure tracks gently so DJ cues are ultra-reliable
  const structureBonus =
    candAnalysis.confidence === "verified_lyrics" || candAnalysis.confidence === "verified_audio"
      ? 0.08
      : 0;

  const durationAdj = candSong.duration >= 110 && candSong.duration <= 460 ? 0.06 : -0.15;

  const total =
    styleCompatibility + bpmCompatibility + energyCompatibility + contextBonus + keyBonus + structureBonus + durationAdj;

  return {
    score: total,
    bpmCompatibility,
    energyCompatibility,
    styleCompatibility,
    keyCompatibility,
  };
}

/**
 * Pick the exact start timestamp, end timestamp, section label, and transition plan
 * using the upgraded DJDecisionEngine.
 */
export function selectOptimalSectionWindow(params: {
  song: SongDTO;
  analysis: StoredSongAnalysisRecord | DJTrackAnalysis;
  prevSong?: SongDTO | null;
  prevAnalysis?: StoredSongAnalysisRecord | DJTrackAnalysis | null;
  mode: string;
  phaseLabel: string;
  trackIndex: number;
  totalTracks: number;
  transitionPreset?: TransitionPreset;
  transitionIntensity?: TransitionIntensity;
  manualCrossfadeSec?: number | null;
  playBestSection?: boolean;
  avoidTuneEnabled?: boolean;
  avoidStartingEnabled?: boolean;
  manualOverride?: ManualRangeOverride | null;
}): DjSectionWindow {
  const {
    song,
    analysis,
    prevSong,
    prevAnalysis,
    mode,
    phaseLabel,
    trackIndex,
    transitionPreset = "normal",
    transitionIntensity,
    manualCrossfadeSec,
    playBestSection = true,
    avoidTuneEnabled,
    avoidStartingEnabled,
    manualOverride,
  } = params;

  const fullAnalysis: DJTrackAnalysis =
    "analysisVersion" in analysis
      ? analysis
      : hydrateStoredRecordToDjAnalysis(analysis);

  const prevFullAnalysis: DJTrackAnalysis | null = prevAnalysis
    ? "analysisVersion" in prevAnalysis
      ? prevAnalysis
      : hydrateStoredRecordToDjAnalysis(prevAnalysis)
    : null;

  const prevRange =
    prevSong && prevFullAnalysis
      ? {
          selectedStartSec: prevSong.selectedStartSec ?? 0,
          selectedEndSec: prevSong.selectedEndSec ?? Math.max(25, prevFullAnalysis.durationSec),
          recommendedDurationSec:
            (prevSong.selectedEndSec ?? prevFullAnalysis.durationSec) - (prevSong.selectedStartSec ?? 0),
          chosenSection: prevFullAnalysis.sections?.[0],
          activeSectionLabel: prevSong.activeSectionLabel || "Previous Track",
          activeSectionType: (prevSong.activeSectionType || "mukhda") as SongSectionType,
          activeSectionConfidence: prevFullAnalysis.confidence,
          activeSectionConfidenceScore: prevFullAnalysis.overallConfidenceScore,
          isManualOverride: false,
          avoidSegments: prevSong.avoidSegments || [],
          selectionReason: "",
        }
      : null;

  const effectiveAvoidTune =
    typeof avoidTuneEnabled === "boolean" ? avoidTuneEnabled : playBestSection;
  const effectiveAvoidStarting =
    typeof avoidStartingEnabled === "boolean" ? avoidStartingEnabled : playBestSection;

  const { decision } = computeDjTrackDecision({
    song,
    analysis: fullAnalysis,
    prevSong: prevSong || null,
    prevAnalysis: prevFullAnalysis,
    prevRange,
    mode,
    phaseLabel,
    trackIndex,
    autoRangeEnabled: effectiveAvoidTune || effectiveAvoidStarting,
    avoidTuneEnabled: effectiveAvoidTune,
    avoidStartingEnabled: effectiveAvoidStarting,
    transitionIntensity: transitionIntensity || presetToTransitionIntensity(transitionPreset),
    manualCrossfadeSec,
    manualOverride,
  });

  return {
    selectedStartSec: decision.selectedStartSec,
    selectedEndSec: decision.selectedEndSec,
    recommendedDurationSec: decision.recommendedDurationSec,
    activeSectionLabel: decision.activeSectionLabel,
    activeSectionType: decision.activeSectionType,
    activeSectionConfidence: decision.activeSectionConfidence,
    activeSectionConfidenceScore: decision.activeSectionConfidenceScore,
    transitionType: decision.transitionType,
    transitionDurationSec: decision.transitionDurationSec,
    transitionNote: decision.transitionNote,
    aiReason: decision.aiReason,
    isManualOverride: decision.isManualOverride,
    avoidSegments: decision.avoidSegments || [],
    transitionPlan: decision.transitionPlan,
  };
}

