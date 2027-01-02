import { snapTimestampToNearestGrid } from "./BeatTrackingEngine.ts";
import type { FrameSpectralFeatures } from "./EnergyAnalyzer.ts";
import type { SyncedLyricLine } from "../lyricsService.ts";
import type {
  BeatTrackingResult,
  DjSongSection,
  EnergyAnalysisResult,
  StyleClusterId,
} from "./types.ts";

export interface RawDetectedSegment {
  startSec: number;
  endSec: number;
  energyScore: number; // 0..100
  vocalPresence: number; // 0..1
  percussionScore: number; // 0..1
  repeatSimilarity: number; // 0..1 similarity to other segments in song
  energyDeltaFromPrev: number;
  lyricLines?: SyncedLyricLine[];
  lyricRepeatRatio?: number;
  titleHitCount?: number;
  source: "verified_audio" | "verified_lyrics" | "estimated_unverified";
  baseConfidenceScore: number; // 0..100
}

function cosineSim(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 1e-8 ? dot / denom : 0;
}

function normalizeLyricToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\u0a00-\u0a7f\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Segment direct decoded audio into musical sections using a Chromagram + Spectral Energy
 * Self-Similarity Matrix and Foote Checkerboard Novelty curve, snapped to beat/phrase grids.
 */
export function detectRawSegmentsFromAudio(params: {
  frames: FrameSpectralFeatures;
  energy: EnergyAnalysisResult;
  beats: BeatTrackingResult;
  durationSec: number;
}): RawDetectedSegment[] {
  const { frames, energy, beats, durationSec } = params;
  const { frameRateHz, rmsEnvelope, vocalBandRatio, lowPercussionRatio, chromaFrames, spectralCentroidHz } = frames;
  const totalFrames = rmsEnvelope.length;
  const blockDurationSec = 3;
  const blockFrames = Math.max(1, Math.round(frameRateHz * blockDurationSec));
  const blockCount = Math.floor(totalFrames / blockFrames);

  if (blockCount < 4 || durationSec < 18) {
    return [
      {
        startSec: 0,
        endSec: Math.max(10, Math.round(durationSec)),
        energyScore: energy.energyScore,
        vocalPresence: energy.meanVocalPresence,
        percussionScore: energy.meanPercussionScore,
        repeatSimilarity: 0.5,
        energyDeltaFromPrev: 0,
        source: "verified_audio",
        baseConfidenceScore: 76,
      },
    ];
  }

  // Build 16-dim feature vector per 3s block: [12 chroma..., rmsNorm, vocal, perc, brightness]
  const peakRms = Math.max(0.001, ...rmsEnvelope);
  const peakCentroid = Math.max(500, ...spectralCentroidHz);
  const vectors: number[][] = [];
  const blockStats: Array<{ rmsNorm: number; vocal: number; perc: number }> = [];

  for (let b = 0; b < blockCount; b += 1) {
    const start = b * blockFrames;
    const end = Math.min(totalFrames, (b + 1) * blockFrames);
    const len = Math.max(1, end - start);
    const vec = new Array(16).fill(0);

    let rSum = 0;
    let vSum = 0;
    let pSum = 0;
    let cSum = 0;
    for (let i = start; i < end; i += 1) {
      rSum += rmsEnvelope[i] || 0;
      vSum += vocalBandRatio[i] || 0;
      pSum += lowPercussionRatio[i] || 0;
      cSum += spectralCentroidHz[i] || 0;
      const ch = chromaFrames[i];
      if (ch) {
        for (let k = 0; k < 12; k += 1) vec[k] += ch[k] || 0;
      }
    }

    for (let k = 0; k < 12; k += 1) vec[k] /= len;
    const rmsNorm = Math.min(1, (rSum / len) / peakRms);
    const vocal = vSum / len;
    const perc = pSum / len;
    const bright = Math.min(1, (cSum / len) / peakCentroid);

    vec[12] = rmsNorm * 0.85;
    vec[13] = vocal * 0.65;
    vec[14] = perc * 0.65;
    vec[15] = bright * 0.45;
    vectors.push(vec);
    blockStats.push({ rmsNorm, vocal, perc });
  }

  // Self-similarity matrix
  const simMatrix: number[][] = Array.from({ length: blockCount }, () => new Array(blockCount).fill(0));
  for (let i = 0; i < blockCount; i += 1) {
    simMatrix[i][i] = 1;
    for (let j = i + 1; j < blockCount; j += 1) {
      const sim = cosineSim(vectors[i], vectors[j]);
      simMatrix[i][j] = sim;
      simMatrix[j][i] = sim;
    }
  }

  // Checkerboard Foote novelty (kernel half-width L=3 -> 9s window each side)
  const kernelRadius = Math.min(4, Math.max(2, Math.floor(blockCount / 6)));
  const novelty: number[] = new Array(blockCount).fill(0);
  for (let i = kernelRadius; i < blockCount - kernelRadius; i += 1) {
    let same = 0;
    let cross = 0;
    let countSame = 0;
    let countCross = 0;
    for (let a = -kernelRadius; a < kernelRadius; a += 1) {
      for (let b = -kernelRadius; b < kernelRadius; b += 1) {
        const sameSide = (a < 0 && b < 0) || (a >= 0 && b >= 0);
        const s = simMatrix[i + a][i + b];
        if (sameSide) {
          same += s;
          countSame += 1;
        } else {
          cross += s;
          countCross += 1;
        }
      }
    }
    const nov = Math.max(0, same / Math.max(1, countSame) - cross / Math.max(1, countCross));
    // Boost novelty where RMS energy shifts strongly (intro->beat or breakdown->drop)
    const prevRms = blockStats[i - 1]?.rmsNorm ?? 0;
    const currRms = blockStats[i]?.rmsNorm ?? 0;
    novelty[i] = nov + Math.abs(currRms - prevRms) * 0.45;
  }

  // Pick local maxima in novelty spaced >= 12s apart
  const meanNov = novelty.reduce((a, b) => a + b, 0) / Math.max(1, novelty.length);
  const stdNov = Math.sqrt(
    novelty.reduce((a, b) => a + Math.pow(b - meanNov, 2), 0) / Math.max(1, novelty.length)
  );
  const threshold = meanNov + stdNov * 0.45;

  const boundarySeconds: number[] = [0];
  const minSectionSec = durationSec <= 45 ? 8 : 14;
  const snapGrid = beats.phraseBoundariesSec.length >= 3 ? beats.phraseBoundariesSec : beats.beatGridSec;

  for (let i = 2; i < blockCount - 2; i += 1) {
    const isPeak = novelty[i] >= novelty[i - 1] && novelty[i] > novelty[i + 1] && novelty[i] >= threshold;
    if (!isPeak) continue;
    const rawSec = i * blockDurationSec;
    const snappedSec = snapGrid.length > 0 ? snapTimestampToNearestGrid(rawSec, snapGrid, 2.5) : rawSec;
    const lastSec = boundarySeconds[boundarySeconds.length - 1];
    if (snappedSec - lastSec >= minSectionSec && durationSec - snappedSec >= 8) {
      boundarySeconds.push(Math.round(snappedSec));
    }
  }
  boundarySeconds.push(Math.round(durationSec));

  // Build segments and compute chroma repetition similarity across distant blocks
  const segments: RawDetectedSegment[] = [];
  for (let s = 0; s < boundarySeconds.length - 1; s += 1) {
    const startSec = boundarySeconds[s];
    const endSec = boundarySeconds[s + 1];
    const bStart = Math.max(0, Math.floor(startSec / blockDurationSec));
    const bEnd = Math.min(blockCount, Math.max(bStart + 1, Math.ceil(endSec / blockDurationSec)));

    let rmsSum = 0;
    let vocSum = 0;
    let percSum = 0;
    const meanChroma = new Array(12).fill(0);
    for (let b = bStart; b < bEnd; b += 1) {
      rmsSum += blockStats[b].rmsNorm;
      vocSum += blockStats[b].vocal;
      percSum += blockStats[b].perc;
      for (let c = 0; c < 12; c += 1) meanChroma[c] += vectors[b][c];
    }
    const len = Math.max(1, bEnd - bStart);
    const segEnergy = Math.min(100, Math.max(10, Math.round((rmsSum / len) * 100)));
    const vocalPresence = Number(Math.min(1, vocSum / len).toFixed(2));
    const percussionScore = Number(Math.min(1, percSum / len).toFixed(2));

    // Similarity against blocks outside this segment (measures chorus/mukhda repetition)
    let bestDistantSim = 0;
    for (let other = 0; other < blockCount; other += 1) {
      if (other >= bStart && other < bEnd) continue;
      const sim = cosineSim(meanChroma, vectors[other].slice(0, 12));
      if (sim > bestDistantSim) bestDistantSim = sim;
    }

    const prevEnergy = segments[segments.length - 1]?.energyScore ?? segEnergy;
    const novStrength = Math.min(1, (novelty[bStart] || meanNov) / Math.max(0.01, meanNov + stdNov));
    const baseConfidenceScore = Math.min(96, Math.max(72, Math.round(74 + novStrength * 18)));

    segments.push({
      startSec,
      endSec,
      energyScore: segEnergy,
      vocalPresence,
      percussionScore,
      repeatSimilarity: Number(bestDistantSim.toFixed(2)),
      energyDeltaFromPrev: segEnergy - prevEnergy,
      source: "verified_audio",
      baseConfidenceScore,
    });
  }

  return segments;
}

/**
 * Segment synced LRC lyric timestamps into vocal stanzas and instrumental gaps.
 */
export function detectRawSegmentsFromLyrics(params: {
  lines: SyncedLyricLine[];
  title: string;
  durationSec: number;
  baseEnergyScore: number;
}): RawDetectedSegment[] {
  const { lines, title, durationSec, baseEnergyScore } = params;
  const totalDur = Math.max(
    Math.round(durationSec || 0),
    Math.ceil((lines[lines.length - 1]?.timeSec || 0) + 12)
  );

  const cleanTitleTokens = normalizeLyricToken(title.replace(/\([^)]*\)|\[[^\]]*\]/g, " "))
    .split(" ")
    .filter((w) => w.length >= 3);

  const lineFreq = new Map<string, number>();
  for (const l of lines) {
    const norm = normalizeLyricToken(l.text);
    if (norm.length >= 6) {
      lineFreq.set(norm, (lineFreq.get(norm) || 0) + 1);
    }
  }

  interface Stanza {
    lines: SyncedLyricLine[];
    startSec: number;
    endSec: number;
  }

  const stanzas: Stanza[] = [];
  let current: SyncedLyricLine[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prev = current[current.length - 1];
    const gap = prev ? line.timeSec - prev.timeSec : 0;

    if (
      prev &&
      (gap >= 8.5 ||
        (current.length >= 6 && gap >= 3.5) ||
        current.length >= 10)
    ) {
      const startSec = Math.max(0, Math.floor(current[0].timeSec));
      const estimatedSungEnd = Math.ceil(prev.timeSec + 5);
      const nextLineLimit = Math.floor(line.timeSec - 0.5);
      const endSec = Math.max(startSec + 5, Math.min(nextLineLimit, estimatedSungEnd));
      stanzas.push({ lines: current, startSec, endSec });
      current = [line];
    } else {
      current.push(line);
    }
  }

  if (current.length > 0) {
    const startSec = Math.max(0, Math.floor(current[0].timeSec));
    const tailCandidate = Math.min(totalDur, Math.ceil(current[current.length - 1].timeSec + 5));
    stanzas.push({ lines: current, startSec, endSec: Math.max(startSec + 5, tailCandidate) });
  }

  const rawSegments: RawDetectedSegment[] = [];
  const firstVocalStart = stanzas[0]?.startSec ?? 0;

  if (firstVocalStart >= 5) {
    rawSegments.push({
      startSec: 0,
      endSec: firstVocalStart,
      energyScore: Math.max(20, baseEnergyScore - 22),
      vocalPresence: 0,
      percussionScore: 0.3,
      repeatSimilarity: 0,
      energyDeltaFromPrev: 0,
      source: "verified_lyrics",
      baseConfidenceScore: 88,
    });
  }

  for (let i = 0; i < stanzas.length; i += 1) {
    const st = stanzas[i];
    const nextSt = stanzas[i + 1];
    let reps = 0;
    let titleHits = 0;
    let words = 0;
    for (const l of st.lines) {
      const norm = normalizeLyricToken(l.text);
      if ((lineFreq.get(norm) || 0) >= 2) reps += 1;
      if (cleanTitleTokens.some((tok) => norm.includes(tok))) titleHits += 1;
      words += l.text.trim().split(/\s+/).filter(Boolean).length;
    }

    const repeatRatio = st.lines.length > 0 ? reps / st.lines.length : 0;
    const dur = Math.max(1, st.endSec - st.startSec);
    const vocalDensity = Math.min(1, Number(((words / dur) / 2.8).toFixed(2)));
    const segEnergy = Math.min(
      98,
      Math.max(24, Math.round(baseEnergyScore + (repeatRatio >= 0.36 ? 7 : -3)))
    );
    const prevEnergy = rawSegments[rawSegments.length - 1]?.energyScore ?? segEnergy;

    rawSegments.push({
      startSec: st.startSec,
      endSec: st.endSec,
      energyScore: segEnergy,
      vocalPresence: Math.max(0.4, vocalDensity),
      percussionScore: 0.45,
      repeatSimilarity: Number(repeatRatio.toFixed(2)),
      energyDeltaFromPrev: segEnergy - prevEnergy,
      lyricLines: st.lines,
      lyricRepeatRatio: repeatRatio,
      titleHitCount: titleHits,
      source: "verified_lyrics",
      baseConfidenceScore: repeatRatio >= 0.36 || titleHits > 0 ? 90 : 84,
    });

    if (nextSt && nextSt.startSec - st.endSec >= 6) {
      rawSegments.push({
        startSec: st.endSec,
        endSec: nextSt.startSec,
        energyScore: Math.max(22, baseEnergyScore - 12),
        vocalPresence: 0.05,
        percussionScore: 0.48,
        repeatSimilarity: 0.25,
        energyDeltaFromPrev: -12,
        source: "verified_lyrics",
        baseConfidenceScore: 86,
      });
    }
  }

  const lastEnd = rawSegments[rawSegments.length - 1]?.endSec ?? 0;
  if (totalDur > lastEnd + 7) {
    rawSegments.push({
      startSec: lastEnd,
      endSec: totalDur,
      energyScore: Math.max(18, baseEnergyScore - 20),
      vocalPresence: 0.05,
      percussionScore: 0.25,
      repeatSimilarity: 0,
      energyDeltaFromPrev: -15,
      source: "verified_lyrics",
      baseConfidenceScore: 85,
    });
  }

  return rawSegments;
}

/**
 * Honest unverified segmentation when neither decoded audio nor synced lyrics are available.
 */
export function buildUnverifiedFallbackSections(
  durationSec: number,
  baseEnergyScore: number
): DjSongSection[] {
  const totalDur = Math.max(30, Math.round(durationSec || 210));
  if (totalDur <= 45) {
    return [
      {
        id: "unv-preview",
        type: "unverified_segment",
        label: "Full Clip (Metadata Estimated)",
        startSec: 0,
        endSec: totalDur,
        energyScore: baseEnergyScore,
        vocalDensity: 0.5,
        vocalPresence: 0.5,
        percussionScore: 0.4,
        verified: false,
        confidence: "estimated_unverified",
        confidenceScore: 34,
        lyricPreview: "No synced lyrics or full-track audio spectrum available",
      },
    ];
  }

  const introEnd = Math.min(20, Math.round(totalDur * 0.08));
  const midStart = Math.round(totalDur * 0.24);
  const midEnd = Math.min(totalDur - 12, Math.max(midStart + 45, Math.round(totalDur * 0.62)));
  const lateEnd = Math.max(midEnd + 15, totalDur);

  return [
    {
      id: "unv-open",
      type: "unverified_segment",
      label: "Opening Window (Estimated)",
      startSec: 0,
      endSec: introEnd,
      energyScore: Math.max(22, baseEnergyScore - 15),
      vocalDensity: 0.2,
      vocalPresence: 0.25,
      percussionScore: 0.35,
      verified: false,
      confidence: "estimated_unverified",
      confidenceScore: 30,
      lyricPreview: "Unverified opening window — synced LRC or direct audio unavailable",
    },
    {
      id: "unv-core",
      type: "unverified_segment",
      label: "Core Mix Window (Estimated)",
      startSec: midStart,
      endSec: midEnd,
      energyScore: baseEnergyScore,
      vocalDensity: 0.6,
      vocalPresence: 0.65,
      percussionScore: 0.5,
      verified: false,
      confidence: "estimated_unverified",
      confidenceScore: 36,
      lyricPreview: "Estimated main body window (awaiting verified lyrics/audio)",
    },
    {
      id: "unv-tail",
      type: "unverified_segment",
      label: "Late Mix Window (Estimated)",
      startSec: midEnd,
      endSec: lateEnd,
      energyScore: Math.max(25, baseEnergyScore - 10),
      vocalDensity: 0.4,
      vocalPresence: 0.45,
      percussionScore: 0.35,
      verified: false,
      confidence: "estimated_unverified",
      confidenceScore: 30,
      lyricPreview: "Unverified closing window",
    },
  ];
}

export function deriveBestEntryExitFromSections(
  sections: DjSongSection[],
  durationSec: number,
  _styleCluster: StyleClusterId
): { bestEntryPointSec: number; bestExitPointSec: number } {
  if (sections.length === 0) {
    return { bestEntryPointSec: 0, bestExitPointSec: Math.max(25, Math.round(durationSec)) };
  }
  const verifiedVocals = sections.filter(
    (s) => s.verified && s.type !== "intro" && s.type !== "outro" && s.type !== "unverified_segment"
  );
  const entry =
    verifiedVocals.find((s) => s.type === "mukhda" || s.type === "chorus" || s.type === "hook" || s.type === "drop") ||
    verifiedVocals[0] ||
    sections[0];

  const tailOutro = [...sections].reverse().find((s) => s.type === "outro" || s.type === "instrumental");
  const bestExitPointSec = tailOutro
    ? Math.max(entry.startSec + 20, Math.min(durationSec, tailOutro.startSec + 4))
    : Math.max(entry.startSec + 20, Math.round(durationSec - 4));

  return {
    bestEntryPointSec: Math.max(0, Math.round(entry.startSec)),
    bestExitPointSec: Math.min(Math.round(durationSec), Math.round(bestExitPointSec)),
  };
}
