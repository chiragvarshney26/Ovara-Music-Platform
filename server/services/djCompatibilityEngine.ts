import type { SongDTO } from "../providers/types.ts";
import type {
  SongSectionRecord,
  StoredSongAnalysisRecord,
  StyleClusterId,
} from "./songStructureAnalyzer.ts";
import { inferProfile, shareSimilarityCluster, type TrackContextProfile } from "./recommendationEngine.ts";

export type TransitionPreset = "short" | "normal" | "extended";

export type TransitionType =
  | "crossfade"
  | "beat_aligned"
  | "phrase_aligned"
  | "outro_to_intro"
  | "hook_to_hook"
  | "energy_matched";

export interface DjSectionWindow {
  selectedStartSec: number;
  selectedEndSec: number;
  recommendedDurationSec: number;
  activeSectionLabel: string;
  activeSectionType: SongSectionRecord["type"];
  activeSectionConfidence: StoredSongAnalysisRecord["confidence"];
  transitionType: TransitionType;
  transitionDurationSec: number;
  transitionNote: string;
}

export function getTransitionSeconds(preset?: TransitionPreset | string): number {
  if (preset === "short") return 3;
  if (preset === "extended") return 5;
  return 4; // Smooth 3–5s DJ ending fade window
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
  prevAnalysis: StoredSongAnalysisRecord | null;
  candSong: SongDTO;
  candProfile: TrackContextProfile;
  candAnalysis: StoredSongAnalysisRecord;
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
    // Allow graceful ramp down ONLY if phase explicitly calls for closing/after-party/cooldown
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
      // Sudden unwanted energy drop in the middle of a rising/peak session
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
    // Avoid immediate duplicate singer repetition unless mode is tight
    if (
      prevProfile.primarySinger !== "unknown" &&
      prevProfile.primarySinger === candProfile.primarySinger
    ) {
      contextBonus -= 0.42;
    }
  }

  // 5. Verified Camelot harmonic key bonus (only when both tracks have verified keys)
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

  // Avoid extremely short clips (<75s)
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
 * Pick the exact start timestamp, end timestamp, section label, and transition type
 * for a queued track based on mode, phase, verified sections, and autoMix toggle.
 */
export function selectOptimalSectionWindow(params: {
  song: SongDTO;
  analysis: StoredSongAnalysisRecord;
  prevSong?: SongDTO | null;
  prevAnalysis?: StoredSongAnalysisRecord | null;
  mode: string;
  phaseLabel: string;
  trackIndex: number;
  totalTracks: number;
  transitionPreset?: TransitionPreset;
  playBestSection?: boolean;
}): DjSectionWindow {
  const {
    song,
    analysis,
    prevSong,
    prevAnalysis,
    mode,
    phaseLabel,
    trackIndex,
    totalTracks,
    transitionPreset = "normal",
    playBestSection = true,
  } = params;

  const dur = Math.max(45, Math.round(song.duration || analysis.durationSec || 210));
  const transitionDurationSec = getTransitionSeconds(transitionPreset);
  const sections = analysis.sections || [];
  const modeLower = mode.toLowerCase();
  const phaseLower = phaseLabel.toLowerCase();
  const style = analysis.styleCluster as StyleClusterId;

  const isPeakDancePhase =
    modeLower.includes("party") ||
    modeLower.includes("workout") ||
    phaseLower.includes("banger") ||
    phaseLower.includes("peak") ||
    phaseLower.includes("build") ||
    phaseLower.includes("high");

  const isOpeningOrClosing =
    trackIndex === 0 && (phaseLower.includes("initial") || phaseLower.includes("warm")) ||
    phaseLower.includes("after") ||
    phaseLower.includes("closing") ||
    phaseLower.includes("cool");

  // Pick priority section order by style & DJ phase
  let priorityTypes: SongSectionRecord["type"][];
  if (!playBestSection) {
    priorityTypes = ["intro", "mukhda", "verse", "chorus"];
  } else if (style === "rap_hiphop") {
    priorityTypes = ["rap", "drop", "chorus", "antara", "pre_chorus", "mukhda", "unverified_segment"];
  } else if (isPeakDancePhase || style === "bollywood_dance" || style === "punjabi_party") {
    priorityTypes = ["drop", "chorus", "rap", "pre_chorus", "antara", "mukhda", "unverified_segment"];
  } else if (
    style === "romantic_melody" ||
    style === "nineties_romantic" ||
    style === "retro_classic" ||
    style === "emotional_sad" ||
    style === "sufi_indie_chill"
  ) {
    priorityTypes = ["antara", "chorus", "pre_chorus", "mukhda", "unverified_segment"];
  } else if (isOpeningOrClosing) {
    priorityTypes = ["antara", "chorus", "mukhda", "intro", "verse", "unverified_segment"];
  } else {
    priorityTypes = ["chorus", "antara", "drop", "pre_chorus", "mukhda", "unverified_segment"];
  }

  let chosenSection: SongSectionRecord | undefined;
  if (playBestSection) {
    // Pass 1: strongly prefer verified mid-track Antara / Hook / Drop / Rap (avoid blind 0:00 start)
    for (const t of priorityTypes) {
      if (t === "unverified_segment" || t === "intro" || t === "outro") continue;
      const midMatch = sections.find(
        (s) =>
          s.type === t &&
          s.confidence !== "estimated_unverified" &&
          s.startSec >= 10 &&
          s.endSec - s.startSec >= 12
      );
      if (midMatch) {
        chosenSection = midMatch;
        break;
      }
    }
  }
  if (!chosenSection) {
    for (const t of priorityTypes) {
      const found = sections.find((s) => s.type === t && (s.endSec - s.startSec >= 12 || s.type === "intro"));
      if (found) {
        chosenSection = found;
        break;
      }
    }
  }
  if (!chosenSection) {
    chosenSection = sections[0];
  }

  let selectedStartSec = 0;
  let selectedEndSec = dur;

  if (playBestSection && chosenSection) {
    if (chosenSection.confidence === "estimated_unverified") {
      // Safe full-track playback fallback when reliable sections cannot be detected
      selectedStartSec = 0;
      selectedEndSec = dur;
    } else {
      // Verified section boundaries aligned strictly to lyric phrase boundaries!
      selectedStartSec = Math.max(0, chosenSection.startSec);
      const minWindow = isPeakDancePhase ? 48 : 65;
      const maxWindow = isPeakDancePhase ? 82 : 115;

      // Walk consecutive verified sections forward until window hits ideal phrase-aligned length
      const startIdx = Math.max(0, sections.findIndex((s) => s.id === chosenSection!.id));
      let accEnd = chosenSection.endSec;
      for (let i = startIdx + 1; i < sections.length; i += 1) {
        const nextSec = sections[i];
        const candidateSpan = nextSec.endSec - selectedStartSec;
        if (accEnd - selectedStartSec < minWindow && candidateSpan <= maxWindow + 20) {
          accEnd = nextSec.endSec;
        } else if (
          (nextSec.type === "chorus" || nextSec.type === "drop") &&
          candidateSpan <= maxWindow
        ) {
          accEnd = nextSec.endSec;
        } else {
          break;
        }
      }

      selectedEndSec = Math.min(dur - 2, Math.max(selectedStartSec + 32, accEnd));
      if (selectedEndSec - selectedStartSec > maxWindow + 15) {
        // Snap cleanly to intermediate section boundary instead of slicing mid-phrase
        const fitSection = sections
          .slice(startIdx)
          .find((s) => s.endSec - selectedStartSec >= minWindow && s.endSec - selectedStartSec <= maxWindow + 12);
        if (fitSection) {
          selectedEndSec = fitSection.endSec;
        }
      }
    }
  }

  selectedStartSec = Math.max(0, Math.min(dur - 25, Math.round(selectedStartSec)));
  selectedEndSec = Math.max(selectedStartSec + 25, Math.min(dur, Math.round(selectedEndSec)));
  const recommendedDurationSec = Math.max(25, selectedEndSec - selectedStartSec);

  // Pick honest Transition Type based on providers + structures
  const isDirectStream = (s?: Partial<SongDTO> | null) => s?.playbackSource === "jamendo_stream";
  const bothDirectStreams = isDirectStream(prevSong) && isDirectStream(song);
  const prevBpm = prevAnalysis ? prevAnalysis.bpm ?? prevAnalysis.estimatedTempoBpm : null;
  const currBpm = analysis.bpm ?? analysis.estimatedTempoBpm;
  const bpmClose = prevBpm && currBpm ? Math.abs(prevBpm - currBpm) <= 8 : false;

  let transitionType: TransitionType = "phrase_aligned";
  if (trackIndex === 0) {
    transitionType = selectedStartSec <= 4 ? "outro_to_intro" : "energy_matched";
  } else if (bothDirectStreams && bpmClose) {
    transitionType = "beat_aligned";
  } else if (bothDirectStreams) {
    transitionType = "crossfade";
  } else if (
    (chosenSection?.type === "chorus" || chosenSection?.type === "drop" || chosenSection?.type === "rap") &&
    selectedStartSec >= 10
  ) {
    transitionType = "hook_to_hook";
  } else if (selectedStartSec <= 5) {
    transitionType = "outro_to_intro";
  } else if (chosenSection?.confidence === "verified_lyrics") {
    transitionType = "phrase_aligned";
  } else {
    transitionType = "energy_matched";
  }

  const transitionReadable: Record<TransitionType, string> = {
    beat_aligned: `Beat-aligned ${transitionDurationSec}s stream mix`,
    crossfade: `Dual-deck ${transitionDurationSec}s smooth crossfade`,
    hook_to_hook: `Hook-to-hook cue (${transitionDurationSec}s handoff at phrase end)`,
    outro_to_intro: `Outro-to-intro flow (${transitionDurationSec}s fade handoff)`,
    phrase_aligned: `Phrase-aligned cut protecting vocals (${transitionDurationSec}s fade)`,
    energy_matched: `Energy-matched section transition (${transitionDurationSec}s fade)`,
  };

  const label =
    chosenSection?.confidence === "estimated_unverified"
      ? "Full Track (Unverified Sections)"
      : chosenSection
        ? chosenSection.label
        : selectedStartSec === 0
          ? "Opening Section"
          : "Core Section";

  // Check if previous track profile hints at extra continuity note
  const prevSigner = prevSong ? inferProfile(prevSong).primarySinger : "";
  const extraHint =
    trackIndex === totalTracks - 1
      ? " · Set finale window"
      : prevSigner && prevSigner !== "unknown"
        ? ` · Sequenced after ${prevSong?.singer || prevSong?.artist}`
        : "";

  return {
    selectedStartSec,
    selectedEndSec,
    recommendedDurationSec,
    activeSectionLabel: label,
    activeSectionType: chosenSection?.type || "unverified_segment",
    activeSectionConfidence: analysis.confidence,
    transitionType,
    transitionDurationSec,
    transitionNote: `${transitionReadable[transitionType]}${extraHint}`,
  };
}
