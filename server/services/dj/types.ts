import type { SongDTO } from "../../providers/types.ts";

export type DJProfileId =
  | "Wedding"
  | "Party"
  | "Romantic"
  | "Retro"
  | "Devotional"
  | "Chill"
  | "Workout";

export type TransitionIntensity = "smooth" | "balanced" | "energetic";

export type AnalysisProvenance =
  | "verified_audio"
  | "verified_lyrics"
  | "metadata_estimated"
  | "manual_override";

export type AnalysisStatus =
  | "pending"
  | "analyzing"
  | "ready"
  | "fallback"
  | "failed";

export type SongSectionType =
  | "intro"
  | "mukhda"
  | "verse"
  | "pre_chorus"
  | "chorus"
  | "antara"
  | "hook"
  | "instrumental"
  | "drop"
  | "bridge"
  | "outro"
  | "rap"
  | "unverified_segment";

export type TransitionStyle =
  | "smooth"
  | "energetic"
  | "dramatic"
  | "beat_aligned"
  | "phrase_aligned"
  | "hook_to_hook"
  | "outro_to_intro"
  | "energy_matched"
  | "crossfade";

export type FadeCurveType = "equal_power" | "s_curve" | "linear_dip";

export type StyleClusterId =
  | "rap_hiphop"
  | "punjabi_party"
  | "bollywood_dance"
  | "nineties_dance"
  | "nineties_romantic"
  | "retro_classic"
  | "romantic_melody"
  | "emotional_sad"
  | "sufi_indie_chill"
  | "devotional_bhakti"
  | "bollywood_mid";

export type PercussionProfile =
  | "tabla_dhol"
  | "electronic_kick"
  | "acoustic_light"
  | "ambient"
  | "mixed";

export type TempoStability = "steady" | "variable" | "rubato";

export interface DjSongSection {
  id: string;
  type: SongSectionType;
  label: string;
  startSec: number;
  endSec: number;
  energyScore: number; // 0..100
  vocalDensity: number; // 0..1 normalized vocal activity or words/sec proxy
  vocalPresence?: number; // 0..1 probability vocals are active
  percussionScore?: number; // 0..1 tabla/dhol/kick rhythm density
  verified: boolean;
  confidence: "verified_lyrics" | "verified_audio" | "estimated_unverified";
  confidenceScore: number; // 0..100
  lyricPreview?: string;
}

export interface EnergyAnalysisResult {
  frameRateHz: number;
  rmsEnvelope: number[];
  fluxEnvelope: number[];
  waveformPeaks: number[]; // 72 bars normalized 0..1
  vocalActivityCurve: number[]; // 72 bars normalized 0..1
  percussionCurve: number[]; // 72 bars normalized 0..1
  energyScore: number; // 0..100
  danceabilityScore: number; // 0..100
  dynamicRangeScore: number; // 0..1
  meanVocalPresence: number; // 0..1
  meanPercussionScore: number; // 0..1
  percussionProfile: PercussionProfile;
  highEnergyRanges: Array<{ startSec: number; endSec: number; energyScore: number }>;
  instrumentalRanges: Array<{ startSec: number; endSec: number; energyScore: number }>;
}

export interface BpmAnalysisResult {
  bpm: number | null;
  bpmConfidence: number; // 0..100
  bpmSource: "verified_audio" | "metadata" | "estimated" | "unknown";
  tempoStability: TempoStability;
  firstHalfBpm: number | null;
  secondHalfBpm: number | null;
}

export interface BeatTrackingResult {
  beatGridSec: number[];
  downbeatsSec: number[];
  phraseBoundariesSec: number[];
  beatIntervalSec: number | null;
  barDurationSec: number | null;
}

export interface KeyDetectionResult {
  musicalKey: string | null;
  camelotKey: string | null;
  keyConfidence: number; // 0..100
  chromaProfile: number[]; // 12 pitch classes
}

export interface DJTrackAnalysis {
  trackId: string;
  title: string;
  artist: string;
  durationSec: number;
  analysisVersion: number;
  analysisStatus: AnalysisStatus;
  analysisProvenance: AnalysisProvenance;
  bpm: number | null;
  bpmSource: "verified_audio" | "metadata" | "estimated" | "unknown";
  bpmConfidence: number; // 0..100
  estimatedTempoBpm: number;
  tempoStability: TempoStability;
  musicalKey: string | null;
  camelotKey: string | null;
  energyScore: number; // 0..100
  danceabilityScore: number; // 0..100
  dynamicRangeScore: number; // 0..1
  percussionProfile: PercussionProfile;
  isLiveRecording: boolean;
  styleCluster: StyleClusterId;
  sections: DjSongSection[];
  bestHookStartSec: number | null;
  bestHookEndSec: number | null;
  bestEntryPointSec: number;
  bestExitPointSec: number;
  waveformPeaks: number[];
  vocalActivityCurve: number[];
  beatGridSec: number[];
  phraseBoundariesSec: number[];
  confidence: "verified_lyrics" | "verified_audio" | "estimated_unverified";
  overallConfidenceScore: number; // 0..100
  analysisSource: string;
  lyricLineCount: number;
  errorReason?: string;
  updatedAt: string;
}

export interface ManualRangeOverride {
  startSec: number;
  endSec: number;
}

export interface TransitionPlan {
  fromTrackId?: string;
  toTrackId: string;
  fromTitle?: string;
  toTitle: string;
  fromSectionLabel?: string;
  toSectionLabel: string;
  exitPointSec: number;
  entryPointSec: number;
  crossfadeDurationSec: number;
  transitionStyle: TransitionStyle;
  fadeCurve: FadeCurveType;
  bpmDelta: number | null;
  harmonicScore: number | null;
  vocalClashRisk: number; // 0..1
  instrumentalOverlap: boolean;
  explanation: string;
}

export interface AvoidTuneSegment {
  id: string;
  startSec: number;
  endSec: number;
  sectionType: SongSectionType;
  label: string;
  reason: string;
  energyScore: number;
  vocalPresence: number;
}

export interface DJSelectionDecision {
  selectedStartSec: number;
  selectedEndSec: number;
  recommendedDurationSec: number;
  activeSectionLabel: string;
  activeSectionType: SongSectionType;
  activeSectionConfidence: "verified_lyrics" | "verified_audio" | "estimated_unverified";
  activeSectionConfidenceScore: number;
  transitionType: TransitionStyle;
  transitionDurationSec: number;
  transitionNote: string;
  aiReason: string;
  isManualOverride: boolean;
  avoidSegments?: AvoidTuneSegment[];
  transitionPlan?: TransitionPlan;
}

export interface DJProfileConfig {
  id: DJProfileId;
  displayName: string;
  description: string;
  sectionPriority: SongSectionType[];
  minClipSec: number;
  maxClipSec: number;
  idealClipSec: number;
  defaultTransitionIntensity: TransitionIntensity;
  baseCrossfadeSec: number;
  minCrossfadeSec: number;
  maxCrossfadeSec: number;
  avoidLongIntros: boolean;
  protectLyricEndings: boolean;
  vocalClashSensitivity: number; // 0..1 (1 = avoid overlapping vocals strictly)
  preferHighEnergySections: boolean;
  preferEmotionalAntara: boolean;
  fadeCurve: FadeCurveType;
}

export interface DJWorkerAnalysisPayload {
  trackId: string;
  audioUrl: string;
  title?: string;
  artist?: string;
  durationSec?: number;
}

export interface DJWorkerAnalysisResponse {
  bpm?: number | null;
  bpmConfidence?: number;
  musicalKey?: string | null;
  camelotKey?: string | null;
  energyScore?: number;
  danceabilityScore?: number;
  beatGridSec?: number[];
  phraseBoundariesSec?: number[];
  waveformPeaks?: number[];
  vocalActivityCurve?: number[];
  sections?: Array<{
    type?: SongSectionType;
    label?: string;
    startSec: number;
    endSec: number;
    energyScore?: number;
    vocalPresence?: number;
    confidenceScore?: number;
  }>;
  source?: string;
}

export type DjCandidateSong = Partial<SongDTO> & {
  id: string;
  title: string;
  artist: string;
};
