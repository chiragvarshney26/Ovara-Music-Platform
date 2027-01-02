import { snapTimestampToNearestGrid } from "./BeatTrackingEngine.ts";
import { resolveDjProfile } from "./DJProfileManager.ts";
import type {
  AvoidTuneSegment,
  DJProfileConfig,
  DJTrackAnalysis,
  DjCandidateSong,
  DjSongSection,
  ManualRangeOverride,
  SongSectionType,
} from "./types.ts";

export interface RangeSelectionInput {
  song: DjCandidateSong;
  analysis: DJTrackAnalysis;
  prevSong?: DjCandidateSong | null;
  prevAnalysis?: DJTrackAnalysis | null;
  mode: string;
  phaseLabel?: string;
  trackIndex: number;
  autoRangeEnabled?: boolean;
  avoidTuneEnabled?: boolean;
  avoidStartingEnabled?: boolean;
  manualOverride?: ManualRangeOverride | null;
}

export interface RangeSelectionOutput {
  selectedStartSec: number;
  selectedEndSec: number;
  recommendedDurationSec: number;
  chosenSection: DjSongSection | undefined;
  activeSectionLabel: string;
  activeSectionType: SongSectionType;
  activeSectionConfidence: DJTrackAnalysis["confidence"];
  activeSectionConfidenceScore: number;
  isManualOverride: boolean;
  avoidSegments: AvoidTuneSegment[];
  selectionReason: string;
}

function getEffectivePriorityOrder(
  profile: DJProfileConfig,
  phaseLabel: string,
  trackIndex: number
): SongSectionType[] {
  const p = phaseLabel.toLowerCase();
  if (
    (trackIndex === 0 && (p.includes("initial") || p.includes("warm"))) ||
    p.includes("after") ||
    p.includes("closing") ||
    p.includes("cool")
  ) {
    return ["antara", "mukhda", "chorus", "hook", "verse", "intro", "instrumental", "bridge"];
  }
  if (p.includes("peak") || p.includes("banger") || p.includes("high") || p.includes("build")) {
    return ["drop", "hook", "chorus", "rap", "pre_chorus", "antara", "mukhda"];
  }
  return profile.sectionPriority;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function computeBarSliceStats(
  curve: number[] | undefined,
  startSec: number,
  endSec: number,
  durSec: number
): { mean: number; stdDev: number } {
  if (!curve || curve.length === 0 || durSec <= 0) {
    return { mean: 0.5, stdDev: 0.2 };
  }
  const n = curve.length;
  const idx0 = Math.max(0, Math.min(n - 1, Math.floor((startSec / durSec) * n)));
  const idx1 = Math.max(idx0, Math.min(n - 1, Math.ceil((endSec / durSec) * n) - 1));
  const slice = curve.slice(idx0, idx1 + 1);
  if (slice.length === 0) return { mean: 0.5, stdDev: 0.2 };
  const mean = slice.reduce((acc, v) => acc + v, 0) / slice.length;
  const variance = slice.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / slice.length;
  return { mean, stdDev: Math.sqrt(variance) };
}

function trimEdgesAgainstVocals(
  rawStart: number,
  rawEnd: number,
  vocalCurve: number[] | undefined,
  durSec: number
): { start: number; end: number } {
  if (!vocalCurve || vocalCurve.length < 8 || durSec <= 0) {
    return { start: rawStart, end: rawEnd };
  }
  const n = vocalCurve.length;
  const secPerBin = durSec / n;
  let start = rawStart;
  let end = rawEnd;

  // Shrink inward if boundary bins show active vocal syllables (>= 0.34)
  for (let pass = 0; pass < 4 && end - start > 7; pass += 1) {
    const startBin = Math.max(0, Math.min(n - 1, Math.floor((start / durSec) * n)));
    if ((vocalCurve[startBin] ?? 0) >= 0.34) {
      start += Math.max(1.2, secPerBin);
    } else {
      break;
    }
  }
  for (let pass = 0; pass < 4 && end - start > 7; pass += 1) {
    const endBin = Math.max(0, Math.min(n - 1, Math.floor(((end - 0.5) / durSec) * n)));
    if ((vocalCurve[endBin] ?? 0) >= 0.34) {
      end -= Math.max(1.2, secPerBin);
    } else {
      break;
    }
  }
  return { start, end };
}

/**
 * Selects best musical entry section when Avoid Starting is ON.
 * Uses profile priorities, vocal presence, energy continuity with previous track,
 * and avoids starting every track at 0:00 while respecting lyrical/phrase boundaries.
 */
function selectIntelligentEntrySection(params: {
  sections: DjSongSection[];
  profile: DJProfileConfig;
  phaseLabel: string;
  trackIndex: number;
  dur: number;
  analysis: DJTrackAnalysis;
  prevAnalysis?: DJTrackAnalysis | null;
}): DjSongSection | undefined {
  const { sections, profile, phaseLabel, trackIndex, dur, analysis, prevAnalysis } = params;
  const priority = getEffectivePriorityOrder(profile, phaseLabel, trackIndex);
  const maxAllowedStart = Math.max(12, dur - Math.max(26, profile.minClipSec * 0.65));

  const eligible = sections.filter(
    (s) =>
      s.verified &&
      s.type !== "outro" &&
      s.endSec - s.startSec >= 9 &&
      s.startSec <= maxAllowedStart
  );

  if (eligible.length === 0) {
    return sections.find((s) => s.verified && s.type !== "outro") || sections[0];
  }

  // Filter out pure instrumental / long intros when vocal core candidates exist
  const vocalOrHookCandidates = eligible.filter(
    (s) =>
      s.type !== "intro" &&
      (s.type !== "instrumental" || (s.vocalPresence ?? 0) >= 0.25)
  );
  const pool = vocalOrHookCandidates.length > 0 ? vocalOrHookCandidates : eligible;

  const prevEnergy = prevAnalysis?.energyScore ?? null;
  let bestSec = pool[0];
  let bestScore = -Infinity;

  for (const s of pool) {
    const pIdx = priority.indexOf(s.type);
    const priorityScore = pIdx >= 0 ? (priority.length - pIdx) * 10 : 12;
    const vp = s.vocalPresence ?? (s.type === "intro" || s.type === "instrumental" ? 0.12 : 0.62);

    let score = priorityScore;

    // Reward strong vocal presence & memorable sections
    score += vp * 28;
    if (s.type === "mukhda" || s.type === "chorus" || s.type === "hook" || s.type === "drop") {
      score += 14;
    }

    // Energy alignment with DJ profile
    if (profile.preferHighEnergySections) {
      score += s.energyScore * 0.35;
    } else if (profile.preferEmotionalAntara && s.type === "antara") {
      score += 18;
    }

    // Transition context from previous track (BPM / energy handoff)
    if (prevEnergy !== null) {
      const eDelta = Math.abs(s.energyScore - prevEnergy);
      score += Math.max(-14, 16 - eDelta * 0.35);
      if (prevEnergy >= 72 && (s.type === "chorus" || s.type === "hook" || s.type === "drop")) {
        score += 10;
      }
      if (prevEnergy <= 48 && (s.type === "mukhda" || s.type === "antara")) {
        score += 10;
      }
    }

    // Strongly nudge away from 0:00 whenever a later verified vocal boundary exists
    if (s.startSec >= 6) {
      score += 16;
    } else if (s.type === "intro") {
      score -= 40;
    }

    // Slight preference for first strong recognizable section vs ultra-late bridge
    if (s.startSec > dur * 0.68) {
      score -= 18;
    }

    // Confidence boost
    score += (s.confidenceScore || analysis.overallConfidenceScore) * 0.12;

    if (score > bestScore) {
      bestScore = score;
      bestSec = s;
    }
  }

  return bestSec;
}

/**
 * Evaluates sections inside [selectedStartSec, selectedEndSec] to detect unsuitable
 * instrumental breaks / repetitive fillers / long flat intros while protecting vocals
 * and iconic tabla/dhol/melodic hooks.
 */
function evaluateAvoidTuneSections(params: {
  sections: DjSongSection[];
  analysis: DJTrackAnalysis;
  profile: DJProfileConfig;
  selectedStartSec: number;
  selectedEndSec: number;
  dur: number;
  avoidStartingEnabled: boolean;
}): AvoidTuneSegment[] {
  const {
    sections,
    analysis,
    profile,
    selectedStartSec,
    selectedEndSec,
    dur,
    avoidStartingEnabled,
  } = params;

  const vocalSections = sections.filter(
    (s) =>
      s.type === "mukhda" ||
      s.type === "antara" ||
      s.type === "chorus" ||
      s.type === "hook" ||
      s.type === "verse" ||
      s.type === "rap"
  );
  const avgCoreEnergy =
    vocalSections.length > 0
      ? vocalSections.reduce((acc, s) => acc + s.energyScore, 0) / vocalSections.length
      : analysis.energyScore;

  const highTempoProfile =
    profile.id === "Party" || profile.id === "Workout" || profile.id === "Wedding";

  const allInstrumentalCount = sections.filter(
    (s) =>
      (s.type === "instrumental" || s.type === "intro") &&
      s.endSec > selectedStartSec &&
      s.startSec < selectedEndSec
  ).length;

  const candidates: Array<AvoidTuneSegment & { severity: number }> = [];

  for (const sec of sections) {
    // Only inspect sections overlapping the chosen playback window
    if (sec.endSec <= selectedStartSec + 3 || sec.startSec >= selectedEndSec - 4) continue;

    const vp = sec.vocalPresence ?? (sec.type === "intro" || sec.type === "instrumental" ? 0.12 : 0.6);
    // Strict vocal protection: never cut or skip vocal-heavy portions
    if (vp >= 0.34 || sec.vocalDensity >= 0.3) continue;

    const overlapStart = Math.max(selectedStartSec, sec.startSec);
    const overlapEnd = Math.min(selectedEndSec, sec.endSec);
    const secLen = overlapEnd - overlapStart;
    if (secLen < 8) continue;

    const peakStats = computeBarSliceStats(analysis.waveformPeaks, overlapStart, overlapEnd, dur);
    const perc = sec.percussionScore ?? (analysis.percussionProfile === "tabla_dhol" ? 0.62 : 0.42);

    // Preserve short iconic percussion or hook moments
    const isIconicHook =
      (sec.type === "hook" || sec.type === "drop") ||
      (sec.type === "instrumental" &&
        secLen <= 13 &&
        perc >= 0.6 &&
        sec.energyScore >= Math.max(58, avgCoreEnergy - 8));
    if (isIconicHook) continue;

    // 1. Long low-energy / flat intro when Avoid Starting is OFF (preserve opening 4s musical hit)
    if (sec.type === "intro" && !avoidStartingEnabled) {
      const isLongFlatIntro =
        secLen >= 16 || (highTempoProfile && secLen >= 12 && sec.energyScore < avgCoreEnergy - 6);
      if (!isLongFlatIntro) continue; // Keep short meaningful intros intact!

      let rawStart = Math.max(selectedStartSec + 4, overlapStart + 4);
      let rawEnd = overlapEnd;
      const trimmed = trimEdgesAgainstVocals(rawStart, rawEnd, analysis.vocalActivityCurve, dur);
      rawStart = trimmed.start;
      rawEnd = trimmed.end;

      const grid =
        analysis.phraseBoundariesSec.length >= 3 ? analysis.phraseBoundariesSec : analysis.beatGridSec;
      if (analysis.confidence === "verified_audio" && grid.length > 0) {
        rawStart = snapTimestampToNearestGrid(rawStart, grid, 1.5);
        rawEnd = snapTimestampToNearestGrid(rawEnd, grid, 1.6);
      }

      const startSec = Math.round(rawStart);
      const endSec = Math.round(rawEnd);
      if (endSec - startSec >= 7 && startSec > selectedStartSec + 2 && endSec < selectedEndSec - 4) {
        candidates.push({
          id: `avoid-${sec.id}`,
          startSec,
          endSec,
          sectionType: sec.type,
          label: `Long Intro (${formatClock(startSec)}–${formatClock(endSec)})`,
          reason: "Trimmed extended low-vocal intro while keeping opening musical establisher.",
          energyScore: sec.energyScore,
          vocalPresence: vp,
          severity: (endSec - startSec) + (highTempoProfile ? 10 : 4),
        });
      }
      continue;
    }

    // 2. Mid-song instrumental / low-vocal bridge fillers
    if (sec.type === "instrumental" || sec.type === "bridge") {
      const isLowVariance = peakStats.stdDev < 0.115;
      const isLowEnergy = sec.energyScore < avgCoreEnergy - 8 || sec.energyScore < 50;
      const isExtendedFiller = secLen >= (highTempoProfile ? 10 : 14);
      const isMomentumDrop = highTempoProfile && sec.energyScore < 64 && vp < 0.22;

      if (!isLowVariance && !isLowEnergy && !isExtendedFiller && !isMomentumDrop) {
        continue;
      }

      // Leave 2s musical breathing room on entrance so the cut sounds musical, never abrupt
      let rawStart = overlapStart + 2;
      let rawEnd = overlapEnd;
      const trimmed = trimEdgesAgainstVocals(rawStart, rawEnd, analysis.vocalActivityCurve, dur);
      rawStart = trimmed.start;
      rawEnd = trimmed.end;

      const grid =
        analysis.phraseBoundariesSec.length >= 3 ? analysis.phraseBoundariesSec : analysis.beatGridSec;
      if (analysis.confidence === "verified_audio" && grid.length > 0) {
        rawStart = snapTimestampToNearestGrid(rawStart, grid, 1.5);
        rawEnd = snapTimestampToNearestGrid(rawEnd, grid, 1.6);
      }

      const startSec = Math.round(rawStart);
      const endSec = Math.round(rawEnd);
      if (endSec - startSec >= 7 && startSec > selectedStartSec + 3 && endSec < selectedEndSec - 4) {
        const why = isLowEnergy
          ? `Low-energy instrumental filler (${sec.energyScore}% vs ${Math.round(avgCoreEnergy)}% vocal core)`
          : isLowVariance
            ? "Repetitive instrumental loop skipped cleanly on phrase boundary"
            : `Extended ${endSec - startSec}s instrumental break bypassed to keep ${profile.displayName} momentum`;
        candidates.push({
          id: `avoid-${sec.id}`,
          startSec,
          endSec,
          sectionType: sec.type,
          label: `${sec.label} (${formatClock(startSec)}–${formatClock(endSec)})`,
          reason: why,
          energyScore: sec.energyScore,
          vocalPresence: vp,
          severity:
            (endSec - startSec) +
            (isLowEnergy ? 12 : 0) +
            (isLowVariance ? 8 : 0) +
            (isMomentumDrop ? 10 : 0),
        });
      }
    }
  }

  // Sort by severity descending, cap at 3, keep non-overlapping, never strip 100% of breaks if >= 2 exist
  candidates.sort((a, b) => b.severity - a.severity);
  const selected: AvoidTuneSegment[] = [];
  const totalWindowSpan = Math.max(0, selectedEndSec - selectedStartSec);
  let totalSkippedSec = 0;

  for (const cand of candidates) {
    if (selected.length >= 3) break;
    // Never leave fewer than 26 seconds of playable audio
    if (totalWindowSpan - (totalSkippedSec + (cand.endSec - cand.startSec)) < 26) continue;
    // Protect at least 1 instrumental moment when multiple breaks exist
    if (
      allInstrumentalCount >= 2 &&
      selected.length >= allInstrumentalCount - 1 &&
      candidates.length >= allInstrumentalCount
    ) {
      continue;
    }
    const overlapsExisting = selected.some(
      (s) => cand.startSec < s.endSec + 4 && cand.endSec > s.startSec - 4
    );
    if (overlapsExisting) continue;

    selected.push({
      id: cand.id,
      startSec: cand.startSec,
      endSec: cand.endSec,
      sectionType: cand.sectionType,
      label: cand.label,
      reason: cand.reason,
      energyScore: cand.energyScore,
      vocalPresence: cand.vocalPresence,
    });
    totalSkippedSec += cand.endSec - cand.startSec;
  }

  selected.sort((a, b) => a.startSec - b.startSec);
  return selected;
}

/**
 * Selects musical entry/exit timestamps & mid-track Avoid Tune skip spans aligned
 * cleanly with Bollywood sections, beat/phrase grids, profile goals, and manual overrides.
 */
export function selectPlaybackRange(input: RangeSelectionInput): RangeSelectionOutput {
  const {
    song,
    analysis,
    prevAnalysis = null,
    mode,
    phaseLabel = "",
    trackIndex,
    autoRangeEnabled = true,
    avoidTuneEnabled = autoRangeEnabled,
    avoidStartingEnabled = autoRangeEnabled,
    manualOverride,
  } = input;

  const isPreview =
    song.playbackType === "preview" || song.playbackSource === "itunes_preview" || Boolean(song.isPreviewOnly);
  const rawDur = Math.round(song.duration || analysis.durationSec || (isPreview ? 30 : 210));
  const dur = Math.max(20, rawDur);
  const profile = resolveDjProfile(mode);
  const sections = analysis.sections || [];

  // 1. User Manual Override always takes strict precedence & clears AI skip spans
  if (
    manualOverride &&
    Number.isFinite(manualOverride.startSec) &&
    Number.isFinite(manualOverride.endSec) &&
    manualOverride.endSec > manualOverride.startSec + 8
  ) {
    const startSec = Math.max(0, Math.min(dur - 12, Math.round(manualOverride.startSec)));
    const endSec = Math.max(startSec + 10, Math.min(dur, Math.round(manualOverride.endSec)));
    const matchingSection =
      sections.find((s) => startSec >= s.startSec && startSec < s.endSec) || sections[0];
    return {
      selectedStartSec: startSec,
      selectedEndSec: endSec,
      recommendedDurationSec: endSec - startSec,
      chosenSection: matchingSection,
      activeSectionLabel: `Manual Cue (${formatClock(startSec)}–${formatClock(endSec)})`,
      activeSectionType: matchingSection?.type || "unverified_segment",
      activeSectionConfidence: analysis.confidence,
      activeSectionConfidenceScore: 100,
      isManualOverride: true,
      avoidSegments: [],
      selectionReason: `Using your custom manual DJ cue (${formatClock(startSec)}–${formatClock(endSec)}).`,
    };
  }

  // 2. Both Avoid Tune & Avoid Starting OFF, or 30s preview, or ultra-short track -> Play full naturally
  if ((!avoidTuneEnabled && !avoidStartingEnabled) || isPreview || dur <= 45) {
    const firstSec = sections[0];
    return {
      selectedStartSec: 0,
      selectedEndSec: dur,
      recommendedDurationSec: dur,
      chosenSection: firstSec,
      activeSectionLabel: isPreview
        ? "Full 30s Preview"
        : firstSec?.verified
          ? `Full Track (${firstSec.label} start)`
          : "Full Track",
      activeSectionType: firstSec?.type || "unverified_segment",
      activeSectionConfidence: analysis.confidence,
      activeSectionConfidenceScore: analysis.overallConfidenceScore,
      isManualOverride: false,
      avoidSegments: [],
      selectionReason:
        !avoidTuneEnabled && !avoidStartingEnabled
          ? `Avoid Tune & Avoid Starting are OFF — playing complete track (0:00–${formatClock(dur)}) with smart DJ transitions.`
          : isPreview
            ? `Licensed 30s preview stream — playing full available preview without trimming.`
            : `Short track (${dur}s) — playing full duration without cutting musical phrasing.`,
    };
  }

  // 3. Unverified fallback when neither decoded PCM nor synced lyrics exist
  if (analysis.confidence === "estimated_unverified") {
    const core = sections.find((s) => s.id === "unv-core") || sections[0];
    return {
      selectedStartSec: 0,
      selectedEndSec: dur,
      recommendedDurationSec: dur,
      chosenSection: core,
      activeSectionLabel: "Full Track (Metadata Estimated)",
      activeSectionType: "unverified_segment",
      activeSectionConfidence: "estimated_unverified",
      activeSectionConfidenceScore: analysis.overallConfidenceScore,
      isManualOverride: false,
      avoidSegments: [],
      selectionReason:
        "Audio/LRC section timestamps are not verified for this track yet — playing full track safely to avoid mis-cuing lyrics.",
    };
  }

  // 4. Verified Audio or Verified Lyrics Intelligent Range + Avoid Evaluation
  const minWindow = Math.min(dur - 8, profile.minClipSec);
  // Allow slightly wider arc when starting from 0:00 so mid-song breaks & chorus can both breathe
  const maxWindow = avoidStartingEnabled
    ? Math.min(dur, profile.maxClipSec)
    : Math.min(dur, profile.maxClipSec + 45);

  const chosenSection = avoidStartingEnabled
    ? selectIntelligentEntrySection({
        sections,
        profile,
        phaseLabel,
        trackIndex,
        dur,
        analysis,
        prevAnalysis,
      })
    : sections[0];

  const startIdx = chosenSection
    ? Math.max(0, sections.findIndex((s) => s.id === chosenSection.id))
    : 0;

  let rawStartSec = avoidStartingEnabled
    ? chosenSection
      ? chosenSection.startSec
      : analysis.bestEntryPointSec
    : 0;
  let rawEndSec = chosenSection ? chosenSection.endSec : dur;

  // Walk consecutive sections forward to build complete musical phrasing
  for (let i = startIdx + 1; i < sections.length; i += 1) {
    const nextSec = sections[i];
    const currentSpan = rawEndSec - rawStartSec;
    const nextSpan = nextSec.endSec - rawStartSec;

    // Exit before extended outro ONLY when Avoid Tune is ON (or clip already reached minWindow)
    if (nextSec.type === "outro") {
      if (avoidTuneEnabled) {
        const outroLen = nextSec.endSec - nextSec.startSec;
        const outroVp = nextSec.vocalPresence ?? 0.1;
        if (currentSpan >= minWindow) {
          // Keep 4s bed for clean DJ crossfade unless outro is dead quiet/extended
          rawEndSec = outroLen >= 16 && outroVp < 0.16 ? nextSec.startSec : Math.min(dur, nextSec.startSec + 4);
          break;
        }
      } else if (nextSpan <= maxWindow + 20) {
        rawEndSec = nextSec.endSec;
        continue;
      }
    }

    if (currentSpan < minWindow && nextSpan <= maxWindow + 18) {
      rawEndSec = nextSec.endSec;
    } else if (
      profile.protectLyricEndings &&
      nextSec.vocalPresence &&
      nextSec.vocalPresence > 0.35 &&
      currentSpan < (avoidStartingEnabled ? profile.idealClipSec : profile.idealClipSec + 30) &&
      nextSpan <= maxWindow + 14
    ) {
      rawEndSec = nextSec.endSec;
    } else if (
      (nextSec.type === "chorus" || nextSec.type === "hook" || nextSec.type === "drop") &&
      nextSpan <= maxWindow
    ) {
      rawEndSec = nextSec.endSec;
    } else if (!avoidTuneEnabled && nextSpan <= maxWindow + 12) {
      // Keep natural mid-song progression intact when Avoid Tune is OFF
      rawEndSec = nextSec.endSec;
    } else {
      break;
    }
  }

  // Cap overly long spans cleanly to nearest section boundary
  if (rawEndSec - rawStartSec > maxWindow + 16) {
    const fitting = sections
      .slice(startIdx)
      .find(
        (s) =>
          s.endSec - rawStartSec >= minWindow &&
          s.endSec - rawStartSec <= maxWindow + 12
      );
    if (fitting) {
      rawEndSec = fitting.endSec;
    } else {
      rawEndSec = rawStartSec + maxWindow;
    }
  }

  // Snap boundaries gently to detected phrase/beat grid when verified audio beats exist
  const grid =
    analysis.phraseBoundariesSec.length >= 3 ? analysis.phraseBoundariesSec : analysis.beatGridSec;
  if (analysis.confidence === "verified_audio" && grid.length > 0) {
    if (avoidStartingEnabled && rawStartSec > 2) {
      rawStartSec = snapTimestampToNearestGrid(rawStartSec, grid, 2.0);
    }
    rawEndSec = snapTimestampToNearestGrid(rawEndSec, grid, 2.2);
  }

  const selectedStartSec = avoidStartingEnabled
    ? Math.max(0, Math.min(dur - 22, Math.round(rawStartSec)))
    : 0;
  const selectedEndSec = Math.max(selectedStartSec + 20, Math.min(dur, Math.round(rawEndSec)));
  const recommendedDurationSec = selectedEndSec - selectedStartSec;

  // Evaluate mid-track Avoid Tune segments only when Avoid Tune is ON
  const avoidSegments = avoidTuneEnabled
    ? evaluateAvoidTuneSections({
        sections,
        analysis,
        profile,
        selectedStartSec,
        selectedEndSec,
        dur,
        avoidStartingEnabled,
      })
    : [];

  const provenanceText =
    analysis.analysisProvenance === "verified_audio"
      ? "audio spectrum & beat analysis"
      : "synced lyric phrase analysis";
  const activeLabel = avoidStartingEnabled
    ? chosenSection?.label || "Core Section"
    : chosenSection?.type === "intro"
      ? "Opening Intro"
      : chosenSection?.label || "Opening Start";
  const activeConfScore = chosenSection?.confidenceScore ?? analysis.overallConfidenceScore;

  const reasonNotes: string[] = [];
  if (avoidStartingEnabled && selectedStartSec >= 6) {
    reasonNotes.push(
      `Jumped to ${activeLabel} (${formatClock(selectedStartSec)}) for immediate ${profile.displayName} energy`
    );
  } else if (!avoidStartingEnabled) {
    reasonNotes.push(`Started cleanly at 0:00 (Avoid Starting OFF)`);
  }
  if (avoidTuneEnabled) {
    if (avoidSegments.length > 0) {
      const skippedTotal = avoidSegments.reduce((acc, s) => acc + (s.endSec - s.startSec), 0);
      reasonNotes.push(
        `avoiding ${avoidSegments.length} instrumental filler${avoidSegments.length > 1 ? "s" : ""} (${skippedTotal}s saved)`
      );
    } else if (selectedEndSec < dur - 8) {
      reasonNotes.push(`exiting cleanly before extended outro (${formatClock(selectedEndSec)})`);
    } else {
      reasonNotes.push("all present instrumental hooks verified meaningful");
    }
  } else {
    reasonNotes.push("full instrumental breaks preserved (Avoid Tune OFF)");
  }

  return {
    selectedStartSec,
    selectedEndSec,
    recommendedDurationSec,
    chosenSection,
    activeSectionLabel: activeLabel,
    activeSectionType: chosenSection?.type || "mukhda",
    activeSectionConfidence: analysis.confidence,
    activeSectionConfidenceScore: activeConfScore,
    isManualOverride: false,
    avoidSegments,
    selectionReason: `${activeLabel} (${formatClock(selectedStartSec)}–${formatClock(selectedEndSec)}, ${activeConfScore}% via ${provenanceText}): ${reasonNotes.join("; ")}.`,
  };
}

