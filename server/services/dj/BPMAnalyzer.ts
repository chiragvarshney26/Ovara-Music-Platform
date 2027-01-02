import type { BpmAnalysisResult, TempoStability } from "./types.ts";

function buildOnsetStrength(
  fluxEnvelope: number[],
  rmsEnvelope: number[],
  lowPercussionRatio: number[]
): Float32Array {
  const n = fluxEnvelope.length;
  const onset = new Float32Array(n);
  if (n === 0) return onset;

  let mean = 0;
  for (let i = 0; i < n; i += 1) {
    const rmsDelta = i > 0 ? Math.max(0, (rmsEnvelope[i] - rmsEnvelope[i - 1]) * 18) : 0;
    const percWeight = 0.75 + (lowPercussionRatio[i] || 0) * 0.9;
    const val = (fluxEnvelope[i] + rmsDelta) * percWeight;
    onset[i] = val;
    mean += val;
  }
  mean /= Math.max(1, n);

  // Adaptive local thresholding (mean subtraction over 1s sliding window)
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const start = Math.max(0, i - 12);
    const end = Math.min(n, i + 12);
    let localMean = 0;
    for (let k = start; k < end; k += 1) localMean += onset[k];
    localMean /= Math.max(1, end - start);
    out[i] = Math.max(0, onset[i] - Math.max(localMean, mean * 0.65));
  }
  return out;
}

function estimateSegmentBpm(
  onset: Float32Array,
  frameRateHz: number,
  startIdx: number,
  endIdx: number
): { bpm: number | null; confidence: number } {
  const len = endIdx - startIdx;
  if (len < frameRateHz * 8) {
    return { bpm: null, confidence: 0 };
  }

  let energySum = 0;
  for (let i = startIdx; i < endIdx; i += 1) energySum += onset[i];
  if (energySum <= 0.001) return { bpm: null, confidence: 0 };

  const scores: Array<{ bpm: number; score: number }> = [];
  for (let bpm = 60; bpm <= 176; bpm += 1) {
    const periodFrames = (60 / bpm) * frameRateHz;
    const lag1 = Math.round(periodFrames);
    const lag2 = Math.round(periodFrames * 2);
    const lag4 = Math.round(periodFrames * 4);
    if (lag1 < 2 || lag2 >= len) continue;

    let corr1 = 0;
    const limit1 = endIdx - lag1;
    for (let i = startIdx; i < limit1; i += 1) {
      corr1 += onset[i] * onset[i + lag1];
    }
    corr1 /= Math.max(1, limit1 - startIdx);

    let corr2 = 0;
    const limit2 = endIdx - lag2;
    for (let i = startIdx; i < limit2; i += 1) {
      corr2 += onset[i] * onset[i + lag2];
    }
    corr2 /= Math.max(1, limit2 - startIdx);

    let corr4 = 0;
    if (lag4 < len) {
      const limit4 = endIdx - lag4;
      for (let i = startIdx; i < limit4; i += 1) {
        corr4 += onset[i] * onset[i + lag4];
      }
      corr4 /= Math.max(1, limit4 - startIdx);
    }

    // Gentle human tempo perceptual prior centered near 108 BPM to avoid runaway 175 BPM doubling
    const tempoPrior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 108) / 0.58, 2));
    const combined = (corr1 * 0.52 + corr2 * 0.34 + corr4 * 0.14) * tempoPrior;
    scores.push({ bpm, score: combined });
  }

  if (scores.length === 0) return { bpm: null, confidence: 0 };
  scores.sort((a, b) => b.score - a.score);

  const top = scores[0];
  const median = scores[Math.floor(scores.length / 2)]?.score || 0.0001;
  const ratio = top.score / Math.max(1e-7, median);
  if (ratio < 1.15) return { bpm: null, confidence: 20 };

  // Refine half/double-time ambiguity if strong half/double candidate also exists
  let chosen = top.bpm;
  const halfBpm = Math.round(chosen / 2);
  const doubleBpm = Math.round(chosen * 2);
  const halfCand = scores.find((s) => Math.abs(s.bpm - halfBpm) <= 1);
  const doubleCand = scores.find((s) => Math.abs(s.bpm - doubleBpm) <= 1);

  if (chosen > 152 && halfCand && halfCand.score >= top.score * 0.78) {
    chosen = halfCand.bpm;
  } else if (chosen < 68 && doubleCand && doubleCand.score >= top.score * 0.78) {
    chosen = doubleCand.bpm;
  }

  const confidence = Math.min(96, Math.max(35, Math.round(45 + (ratio - 1.15) * 32)));
  return { bpm: chosen, confidence };
}

/**
 * Analyze global and split-half BPM from onset flux & percussion envelopes.
 * Detects steady, variable, or rubato/free-rhythm tempos (e.g., live concerts / slow bhajans).
 */
export function analyzeBpmFromAudio(params: {
  fluxEnvelope: number[];
  rmsEnvelope: number[];
  lowPercussionRatio: number[];
  frameRateHz: number;
  metadataBpm?: number | null;
}): BpmAnalysisResult {
  const { fluxEnvelope, rmsEnvelope, lowPercussionRatio, frameRateHz, metadataBpm } = params;
  const onset = buildOnsetStrength(fluxEnvelope, rmsEnvelope, lowPercussionRatio);
  const total = onset.length;

  const full = estimateSegmentBpm(onset, frameRateHz, 0, total);
  const mid = Math.floor(total / 2);
  const firstHalf = estimateSegmentBpm(onset, frameRateHz, 0, mid);
  const secondHalf = estimateSegmentBpm(onset, frameRateHz, mid, total);

  let tempoStability: TempoStability = "steady";
  if (!full.bpm || full.confidence < 38) {
    tempoStability = "rubato";
  } else if (firstHalf.bpm && secondHalf.bpm) {
    const diff = Math.abs(firstHalf.bpm - secondHalf.bpm);
    const halfRatioDiff = Math.min(
      diff,
      Math.abs(firstHalf.bpm * 2 - secondHalf.bpm),
      Math.abs(firstHalf.bpm - secondHalf.bpm * 2)
    );
    if (halfRatioDiff >= 6) {
      tempoStability = "variable";
    }
  }

  if (full.bpm !== null) {
    return {
      bpm: full.bpm,
      bpmConfidence: full.confidence,
      bpmSource: "verified_audio",
      tempoStability,
      firstHalfBpm: firstHalf.bpm,
      secondHalfBpm: secondHalf.bpm,
    };
  }

  if (typeof metadataBpm === "number" && metadataBpm >= 45 && metadataBpm <= 220) {
    return {
      bpm: Math.round(metadataBpm),
      bpmConfidence: 68,
      bpmSource: "metadata",
      tempoStability,
      firstHalfBpm: firstHalf.bpm,
      secondHalfBpm: secondHalf.bpm,
    };
  }

  return {
    bpm: null,
    bpmConfidence: 0,
    bpmSource: "unknown",
    tempoStability,
    firstHalfBpm: firstHalf.bpm,
    secondHalfBpm: secondHalf.bpm,
  };
}
