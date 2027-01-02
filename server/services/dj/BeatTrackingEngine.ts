import type { BeatTrackingResult } from "./types.ts";

/**
 * Dynamic programming beat & musical phrase tracker.
 * Aligns beat positions to actual percussive/spectral peaks near the track's detected BPM
 * and extracts 4-beat downbeats and 16-beat / 32-beat musical phrase boundaries.
 */
export function trackBeatsAndPhrases(params: {
  fluxEnvelope: number[];
  rmsEnvelope: number[];
  lowPercussionRatio: number[];
  frameRateHz: number;
  bpm: number | null;
  durationSec: number;
}): BeatTrackingResult {
  const { fluxEnvelope, rmsEnvelope, lowPercussionRatio, frameRateHz, bpm, durationSec } = params;
  if (!bpm || bpm < 45 || bpm > 220 || durationSec < 8) {
    return {
      beatGridSec: [],
      downbeatsSec: [],
      phraseBoundariesSec: [],
      beatIntervalSec: null,
      barDurationSec: null,
    };
  }

  const beatIntervalSec = 60 / bpm;
  const barDurationSec = beatIntervalSec * 4;
  const n = fluxEnvelope.length;

  // Fallback regular grid if envelope absent
  if (n < frameRateHz * 4) {
    const beats: number[] = [];
    for (let t = 0; t < durationSec; t += beatIntervalSec) {
      beats.push(Number(t.toFixed(2)));
    }
    const downbeats = beats.filter((_, idx) => idx % 4 === 0);
    const phrases = downbeats.filter((_, idx) => idx % 4 === 0);
    return {
      beatGridSec: beats,
      downbeatsSec: downbeats,
      phraseBoundariesSec: phrases,
      beatIntervalSec: Number(beatIntervalSec.toFixed(3)),
      barDurationSec: Number(barDurationSec.toFixed(3)),
    };
  }

  // Build composite beat onset function
  const onset = new Float32Array(n);
  let maxOnset = 0.0001;
  for (let i = 0; i < n; i += 1) {
    const rmsJump = i > 0 ? Math.max(0, rmsEnvelope[i] - rmsEnvelope[i - 1]) * 12 : 0;
    const score = (fluxEnvelope[i] + rmsJump) * (0.7 + (lowPercussionRatio[i] || 0));
    onset[i] = score;
    if (score > maxOnset) maxOnset = score;
  }
  for (let i = 0; i < n; i += 1) onset[i] /= maxOnset;

  // Find optimal phase offset within the first beat period
  const periodFrames = beatIntervalSec * frameRateHz;
  const phaseSteps = Math.max(4, Math.round(periodFrames));
  let bestPhaseFrame = 0;
  let bestPhaseScore = -1;

  for (let p = 0; p < phaseSteps; p += 1) {
    let score = 0;
    for (let idx = p; idx < n; idx += periodFrames) {
      const f = Math.round(idx);
      if (f >= 0 && f < n) score += onset[f];
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestPhaseFrame = p;
    }
  }

  // Refine each beat slightly (+/- 12% of period) to snap to local percussive attack
  const beatGridSec: number[] = [];
  const searchRadiusFrames = Math.max(1, Math.round(periodFrames * 0.12));
  for (let cursor = bestPhaseFrame; cursor < n; cursor += periodFrames) {
    const center = Math.round(cursor);
    let localBest = center;
    let localMax = -1;
    const start = Math.max(0, center - searchRadiusFrames);
    const end = Math.min(n - 1, center + searchRadiusFrames);
    for (let f = start; f <= end; f += 1) {
      if (onset[f] > localMax) {
        localMax = onset[f];
        localBest = f;
      }
    }
    const sec = Number((localBest / frameRateHz).toFixed(2));
    if (sec <= durationSec && (beatGridSec.length === 0 || sec - beatGridSec[beatGridSec.length - 1] > beatIntervalSec * 0.55)) {
      beatGridSec.push(sec);
    }
  }

  // Determine strongest downbeat phase (0..3) using energy/accent sum every 4th beat
  let bestDownbeatOffset = 0;
  let bestDownbeatEnergy = -1;
  for (let offset = 0; offset < 4; offset += 1) {
    let energySum = 0;
    for (let b = offset; b < beatGridSec.length; b += 4) {
      const f = Math.min(n - 1, Math.max(0, Math.round(beatGridSec[b] * frameRateHz)));
      energySum += onset[f] * 0.6 + (lowPercussionRatio[f] || 0) * 0.4;
    }
    if (energySum > bestDownbeatEnergy) {
      bestDownbeatEnergy = energySum;
      bestDownbeatOffset = offset;
    }
  }

  const downbeatsSec = beatGridSec.filter((_, idx) => idx >= bestDownbeatOffset && (idx - bestDownbeatOffset) % 4 === 0);
  // Musical phrase boundaries every 4 bars (16 beats) for tight Bollywood/pop phrasing
  const phraseBoundariesSec = downbeatsSec.filter((_, barIdx) => barIdx % 4 === 0);

  return {
    beatGridSec,
    downbeatsSec,
    phraseBoundariesSec,
    beatIntervalSec: Number(beatIntervalSec.toFixed(3)),
    barDurationSec: Number(barDurationSec.toFixed(3)),
  };
}

export function snapTimestampToNearestGrid(
  targetSec: number,
  gridSec: number[],
  maxSnapDeltaSec = 1.8
): number {
  if (!Array.isArray(gridSec) || gridSec.length === 0) return Math.round(targetSec);
  let nearest = gridSec[0];
  let bestDist = Math.abs(targetSec - nearest);
  for (let i = 1; i < gridSec.length; i += 1) {
    const d = Math.abs(targetSec - gridSec[i]);
    if (d < bestDist) {
      bestDist = d;
      nearest = gridSec[i];
    }
  }
  return bestDist <= maxSnapDeltaSec ? Number(nearest.toFixed(1)) : Math.round(targetSec);
}
