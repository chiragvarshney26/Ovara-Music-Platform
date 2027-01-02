import { computeCamelotCompatibility } from "../djCompatibilityEngine.ts";
import { adjustFadeSecondsForIntensity, resolveDjProfile } from "./DJProfileManager.ts";
import type { RangeSelectionOutput } from "./PlaybackRangeSelector.ts";
import type {
  DJTrackAnalysis,
  DjCandidateSong,
  DjSongSection,
  TransitionIntensity,
  TransitionPlan,
  TransitionStyle,
} from "./types.ts";

function findSectionAtTimestamp(sections: DjSongSection[], sec: number): DjSongSection | undefined {
  return sections.find((s) => sec >= s.startSec && sec <= s.endSec) || sections[sections.length - 1];
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface TransitionPlanInput {
  fromSong?: DjCandidateSong | null;
  fromAnalysis?: DJTrackAnalysis | null;
  fromRange?: RangeSelectionOutput | null;
  toSong: DjCandidateSong;
  toAnalysis: DJTrackAnalysis;
  toRange: RangeSelectionOutput;
  mode: string;
  transitionIntensity?: TransitionIntensity;
  manualCrossfadeSec?: number | null;
}

/**
 * Computes an adaptive professional transition plan from Track A -> Track B.
 * Evaluates BPM difference (incl. half/double time), Camelot harmonic match,
 * vocal overlap clash risk, instrumental exits/entries, and DJ profile style.
 */
export function buildTransitionPlan(input: TransitionPlanInput): TransitionPlan {
  const {
    fromSong,
    fromAnalysis,
    fromRange,
    toSong,
    toAnalysis,
    toRange,
    mode,
    transitionIntensity,
    manualCrossfadeSec,
  } = input;

  const profile = resolveDjProfile(mode);
  const intensity = transitionIntensity || profile.defaultTransitionIntensity;

  const toEntrySec = toRange.selectedStartSec;
  const toEntrySection = findSectionAtTimestamp(toAnalysis.sections || [], toEntrySec);
  const toEntryVocal = toEntrySection?.vocalPresence ?? (toEntrySection?.type === "intro" || toEntrySection?.type === "instrumental" ? 0.1 : 0.58);

  if (!fromSong || !fromAnalysis || !fromRange) {
    const baseDur =
      typeof manualCrossfadeSec === "number" && manualCrossfadeSec >= 2 && manualCrossfadeSec <= 12
        ? manualCrossfadeSec
        : adjustFadeSecondsForIntensity(
            profile.baseCrossfadeSec,
            intensity,
            profile.minCrossfadeSec,
            profile.maxCrossfadeSec
          );
    return {
      toTrackId: toSong.id,
      toTitle: toSong.title,
      toSectionLabel: toRange.activeSectionLabel,
      exitPointSec: 0,
      entryPointSec: toEntrySec,
      crossfadeDurationSec: baseDur,
      transitionStyle: toEntrySec <= 4 ? "outro_to_intro" : "energy_matched",
      fadeCurve: profile.fadeCurve,
      bpmDelta: null,
      harmonicScore: null,
      vocalClashRisk: 0,
      instrumentalOverlap: toEntryVocal < 0.25,
      explanation: `Opening ${profile.displayName} set cleanly at ${toRange.activeSectionLabel} (${formatClock(toEntrySec)}).`,
    };
  }

  const fromExitSec = fromRange.selectedEndSec;
  const fromExitSection = findSectionAtTimestamp(fromAnalysis.sections || [], Math.max(0, fromExitSec - 3));
  const fromExitVocal =
    fromExitSection?.vocalPresence ??
    (fromExitSection?.type === "outro" || fromExitSection?.type === "instrumental" ? 0.12 : 0.55);

  const bpmA = fromAnalysis.bpm ?? fromAnalysis.estimatedTempoBpm;
  const bpmB = toAnalysis.bpm ?? toAnalysis.estimatedTempoBpm;
  let bpmDelta: number | null = null;
  let bpmRatioMatch = false;

  if (bpmA && bpmB) {
    const direct = Math.abs(bpmA - bpmB);
    const half = Math.abs(bpmA - bpmB * 2);
    const dbl = Math.abs(bpmA * 2 - bpmB);
    bpmDelta = Math.round(Math.min(direct, half + 4, dbl + 4));
    bpmRatioMatch = bpmDelta <= 7;
  }

  const harmonicScore = computeCamelotCompatibility(fromAnalysis.camelotKey, toAnalysis.camelotKey);
  const vocalClashRisk = Number(Math.min(1, fromExitVocal * toEntryVocal * 1.25).toFixed(2));
  const instrumentalOverlap =
    fromExitVocal < 0.28 ||
    toEntryVocal < 0.28 ||
    fromExitSection?.type === "instrumental" ||
    fromExitSection?.type === "outro" ||
    toEntrySection?.type === "intro" ||
    toEntrySection?.type === "instrumental";

  // Determine dynamic crossfade duration cleanly per track pair + profile + intensity
  let computedFade = adjustFadeSecondsForIntensity(
    profile.baseCrossfadeSec,
    intensity,
    profile.minCrossfadeSec,
    profile.maxCrossfadeSec
  );

  if (instrumentalOverlap && bpmRatioMatch) {
    computedFade += 1.4; // Long silky instrumental + beat blend
  } else if (vocalClashRisk >= 0.55 && profile.vocalClashSensitivity >= 0.75) {
    computedFade -= 1.6; // Crisp short crossover so two singers never talk over each other
  } else if (bpmDelta !== null && bpmDelta > 20) {
    computedFade -= 1.1; // Large tempo shift sounds tighter with crisp transition
  }

  if (toAnalysis.energyScore - fromAnalysis.energyScore >= 24) {
    computedFade -= 0.7; // Dramatic lift transition into high-energy track
  }

  const crossfadeDurationSec =
    typeof manualCrossfadeSec === "number" && Number.isFinite(manualCrossfadeSec)
      ? Number(Math.max(2, Math.min(12, manualCrossfadeSec)).toFixed(1))
      : Number(
          Math.max(profile.minCrossfadeSec, Math.min(profile.maxCrossfadeSec, computedFade)).toFixed(1)
        );

  // Pick honest musical transition style
  const bothDirect =
    fromSong.playbackSource === "jamendo_stream" && toSong.playbackSource === "jamendo_stream";
  let transitionStyle: TransitionStyle = "crossfade";
  if (bothDirect && bpmRatioMatch) {
    transitionStyle = "beat_aligned";
  } else if (toAnalysis.energyScore - fromAnalysis.energyScore >= 22 || toRange.activeSectionType === "drop") {
    transitionStyle = intensity === "energetic" ? "energetic" : "dramatic";
  } else if (instrumentalOverlap) {
    transitionStyle = fromExitSection?.type === "outro" || toEntrySection?.type === "intro" ? "outro_to_intro" : "smooth";
  } else if (
    toRange.activeSectionType === "chorus" ||
    toRange.activeSectionType === "hook"
  ) {
    transitionStyle = "hook_to_hook";
  } else if (fromAnalysis.confidence !== "estimated_unverified") {
    transitionStyle = "phrase_aligned";
  } else {
    transitionStyle = "energy_matched";
  }

  // Choose fade curve to protect vocals when overlap risk exists
  const fadeCurve =
    vocalClashRisk >= 0.5
      ? "linear_dip"
      : profile.fadeCurve;

  const reasons: string[] = [];
  if (bpmDelta !== null) {
    reasons.push(
      bpmRatioMatch
        ? `tight BPM match (${bpmA} -> ${bpmB} BPM, Δ${bpmDelta})`
        : `tempo shift (${bpmA} -> ${bpmB} BPM)`
    );
  }
  if (harmonicScore !== null && harmonicScore >= 0.85) {
    reasons.push(`harmonic key lock (${fromAnalysis.camelotKey} -> ${toAnalysis.camelotKey})`);
  }
  if (instrumentalOverlap) {
    reasons.push("clean instrumental overlap window");
  } else if (vocalClashRisk >= 0.5) {
    reasons.push("vocal-protection dip to prevent singing clash");
  }

  const explanation = `${crossfadeDurationSec}s ${transitionStyle.replace(/_/g, " ")} from "${fromSong.title}" (${fromRange.activeSectionLabel} out @ ${formatClock(fromExitSec)}) into "${toSong.title}" (${toRange.activeSectionLabel} in @ ${formatClock(toEntrySec)})${
    reasons.length > 0 ? ` — ${reasons.join(", ")}.` : "."
  }`;

  return {
    fromTrackId: fromSong.id,
    toTrackId: toSong.id,
    fromTitle: fromSong.title,
    toTitle: toSong.title,
    fromSectionLabel: fromRange.activeSectionLabel,
    toSectionLabel: toRange.activeSectionLabel,
    exitPointSec: fromExitSec,
    entryPointSec: toEntrySec,
    crossfadeDurationSec,
    transitionStyle,
    fadeCurve,
    bpmDelta,
    harmonicScore,
    vocalClashRisk,
    instrumentalOverlap,
    explanation,
  };
}
