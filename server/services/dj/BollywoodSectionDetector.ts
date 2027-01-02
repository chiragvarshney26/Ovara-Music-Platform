import type { RawDetectedSegment } from "./SongStructureDetector.ts";
import type { DjSongSection, PercussionProfile, SongSectionType, StyleClusterId } from "./types.ts";

export interface BollywoodClassificationInput {
  rawSegments: RawDetectedSegment[];
  durationSec: number;
  styleCluster: StyleClusterId;
  percussionProfile: PercussionProfile;
  isLiveRecording: boolean;
  isDevotional: boolean;
  title: string;
}

/**
 * Specialized Bollywood & Indian Music Section Detector.
 * Classifies verified segments into Mukhda, Antara 1/2/3, Repeated Hook/Chorus,
 * Pre-Chorus, Tabla/Dhol Groove Drop, Instrumental Interlude, Bhakti Refrain, Bridge, Intro, Outro,
 * assigning calibrated confidence scores (0..100%).
 */
export function classifyBollywoodSections(input: BollywoodClassificationInput): {
  sections: DjSongSection[];
  bestHookStartSec: number | null;
  bestHookEndSec: number | null;
  overallConfidenceScore: number;
} {
  const {
    rawSegments,
    durationSec,
    styleCluster,
    percussionProfile,
    isLiveRecording,
    isDevotional,
  } = input;

  const isDanceOrPunjabi =
    styleCluster === "bollywood_dance" ||
    styleCluster === "punjabi_party" ||
    styleCluster === "nineties_dance";
  const isRomanticOrRetro =
    styleCluster === "romantic_melody" ||
    styleCluster === "nineties_romantic" ||
    styleCluster === "retro_classic" ||
    styleCluster === "emotional_sad" ||
    styleCluster === "sufi_indie_chill";

  const sections: DjSongSection[] = [];
  let seenMukhda = false;
  let seenPrimaryHook = false;
  let antaraCount = 0;
  let interludeCount = 0;

  for (let i = 0; i < rawSegments.length; i += 1) {
    const seg = rawSegments[i];
    const span = Math.max(1, seg.endSec - seg.startSec);
    const isFirst = i === 0;
    const isLast = i === rawSegments.length - 1;
    const ratioStart = durationSec > 0 ? seg.startSec / durationSec : 0;

    // Word speed metric for rap detection when LRC lines exist
    const words = seg.lyricLines
      ? seg.lyricLines.reduce((sum, l) => sum + l.text.trim().split(/\s+/).filter(Boolean).length, 0)
      : 0;
    const wps = words / span;
    const isRap =
      (styleCluster === "rap_hiphop" || (wps >= 2.35 && words >= 24)) &&
      (seg.lyricRepeatRatio ?? 0) < 0.45;

    const isLowVocal = seg.vocalPresence < 0.24;
    const isHookRepeated =
      seg.source === "verified_lyrics"
        ? (seg.lyricRepeatRatio ?? 0) >= 0.36 ||
          ((seg.titleHitCount ?? 0) >= 1 && (seg.lyricLines?.length ?? 0) <= 6)
        : seg.repeatSimilarity >= 0.84 && seg.vocalPresence >= 0.3;

    let type: SongSectionType;
    let label: string;
    let confidenceScore = seg.baseConfidenceScore;

    if (isFirst && isLowVocal && seg.startSec <= 5 && seg.endSec <= 48) {
      type = "intro";
      label = seg.energyScore < 42 ? "Atmospheric Intro" : "Rhythmic Intro";
      confidenceScore = Math.min(96, confidenceScore + 2);
    } else if (isLast && (isLowVocal || ratioStart >= 0.82) && seg.energyScore <= 64 && rawSegments.length >= 3) {
      type = "outro";
      label = isLowVocal ? "Instrumental Outro" : "Closing Outro";
    } else if (isLowVocal && i > 0 && !isLast) {
      interludeCount += 1;
      type = "instrumental";
      if (percussionProfile === "tabla_dhol" && seg.percussionScore >= 0.48) {
        label = `Tabla / Dhol Interlude ${interludeCount > 1 ? interludeCount : ""}`.trim();
      } else {
        label = interludeCount > 1 ? `Musical Interlude ${interludeCount}` : "Instrumental Break";
      }
      confidenceScore = Math.min(94, confidenceScore);
    } else if (isRap) {
      type = "rap";
      label = "Rap Verse";
      confidenceScore = Math.min(94, confidenceScore);
    } else if (isDevotional && isHookRepeated) {
      if (!seenPrimaryHook) {
        seenPrimaryHook = true;
        type = "chorus";
        label = "Bhakti Refrain (Mukhda)";
      } else {
        type = "hook";
        label = "Sacred Refrain Reprise";
      }
      confidenceScore = Math.min(94, confidenceScore + 2);
    } else if (isHookRepeated) {
      const hasStrongVerifiedDrop =
        seg.source === "verified_audio" &&
        (seg.percussionScore >= 0.52 || (seg.energyDeltaFromPrev >= 12 && seg.vocalPresence < 0.72));
      if (!seenPrimaryHook) {
        seenPrimaryHook = true;
        if (isDanceOrPunjabi && hasStrongVerifiedDrop) {
          type = "drop";
          label = percussionProfile === "tabla_dhol" ? "Dhol / Hook Drop" : "Dance Chorus Drop";
        } else {
          type = "chorus";
          label = isDanceOrPunjabi ? "Mukhda / Dance Hook" : "Mukhda / Main Hook";
        }
      } else {
        type = isDanceOrPunjabi && (hasStrongVerifiedDrop || seg.energyScore >= 84) ? "drop" : "hook";
        label = type === "drop" ? "Peak Hook Drop" : "Chorus Reprise";
      }
      confidenceScore = Math.min(96, confidenceScore + 3);
    } else if (!seenMukhda && !seenPrimaryHook && seg.startSec <= 55 && seg.vocalPresence >= 0.25) {
      seenMukhda = true;
      type = "mukhda";
      label = isDevotional ? "Opening Stanza (Mukhda)" : "Mukhda (Main Theme)";
      confidenceScore = Math.min(92, confidenceScore);
    } else if (!seenPrimaryHook && i > 0 && span <= 20 && seg.energyDeltaFromPrev >= 4) {
      type = "pre_chorus";
      label = "Pre-Chorus Build";
      confidenceScore = Math.max(66, confidenceScore - 4);
    } else if (
      i >= rawSegments.length - 2 &&
      ratioStart >= 0.72 &&
      antaraCount >= 1 &&
      seg.energyScore < 75
    ) {
      type = "bridge";
      label = "Bridge / Transition";
      confidenceScore = Math.max(68, confidenceScore - 3);
    } else if (seg.vocalPresence >= 0.28 || seg.source === "verified_lyrics") {
      antaraCount += 1;
      type = "antara";
      label = `Antara ${antaraCount}`;
      // Pure audio segmentation without lyrics is slightly less certain between Verse vs Antara
      if (seg.source === "verified_audio") {
        confidenceScore = Math.max(68, confidenceScore - 6);
      }
    } else {
      type = "verse";
      label = "Verse Section";
      confidenceScore = Math.max(64, confidenceScore - 8);
    }

    if (isLiveRecording) {
      confidenceScore = Math.max(58, confidenceScore - 7);
    }

    const lyricPreview = seg.lyricLines
      ? seg.lyricLines
          .slice(0, 2)
          .map((l) => l.text)
          .join(" / ")
      : type === "instrumental"
        ? "Instrumental groove without lead vocals"
        : type === "intro"
          ? "Opening buildup before vocals"
          : type === "outro"
            ? "Smooth rhythmic outro tail"
            : `${percussionProfile === "tabla_dhol" ? "Tabla/Dhol" : "Melodic"} section (${seg.energyScore}% energy)`;

    sections.push({
      id: `sec-${i}-${type}`,
      type,
      label,
      startSec: Math.round(seg.startSec),
      endSec: Math.round(seg.endSec),
      energyScore: Math.round(seg.energyScore),
      vocalDensity: Number(seg.vocalPresence.toFixed(2)),
      vocalPresence: Number(seg.vocalPresence.toFixed(2)),
      percussionScore: Number(seg.percussionScore.toFixed(2)),
      verified: true,
      confidence: seg.source === "verified_audio" ? "verified_audio" : "verified_lyrics",
      confidenceScore: Math.round(confidenceScore),
      lyricPreview,
    });
  }

  // Determine signature Hook / Antara window
  const midDrop = sections.find((s) => s.type === "drop" && s.startSec >= 8);
  const midHook = sections.find((s) => (s.type === "chorus" || s.type === "hook") && s.startSec >= 8);
  const midAntara = sections.find((s) => s.type === "antara" && s.startSec >= 10);
  const midRap = sections.find((s) => s.type === "rap" && s.startSec >= 8);

  const preferred =
    (isDanceOrPunjabi ? midDrop || midHook || midRap || midAntara : undefined) ||
    (isRomanticOrRetro ? midAntara || midHook || sections.find((s) => s.type === "mukhda") : undefined) ||
    midHook ||
    midDrop ||
    midAntara ||
    midRap ||
    sections.find((s) => s.type === "mukhda") ||
    sections[0];

  let bestHookStartSec = preferred ? preferred.startSec : null;
  let bestHookEndSec = preferred ? preferred.endSec : null;

  if (preferred && bestHookStartSec !== null && bestHookEndSec !== null) {
    const idx = sections.findIndex((s) => s.id === preferred.id);
    if (bestHookEndSec - bestHookStartSec < 36 && idx >= 0 && sections[idx + 1]) {
      bestHookEndSec = Math.min(Math.round(durationSec), sections[idx + 1].endSec);
    }
  }

  const overallConfidenceScore =
    sections.length > 0
      ? Math.round(sections.reduce((sum, s) => sum + s.confidenceScore, 0) / sections.length)
      : 45;

  return {
    sections,
    bestHookStartSec,
    bestHookEndSec,
    overallConfidenceScore,
  };
}
