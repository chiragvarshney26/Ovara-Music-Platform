import type { EnergyAnalysisResult, PercussionProfile } from "./types.ts";

/**
 * Lightweight Cooley-Tukey Radix-2 in-place FFT for real-valued windowed audio frames.
 */
export function computeMagnitudeSpectrum(frame: Float32Array): Float32Array {
  const n = frame.length;
  const real = new Float32Array(n);
  const imag = new Float32Array(n);

  // Apply Hann window
  for (let i = 0; i < n; i += 1) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    real[i] = frame[i] * w;
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 0; i < n; i += 1) {
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  // Butterfly stages
  for (let size = 2; size <= n; size <<= 1) {
    const halfSize = size >> 1;
    const angleStep = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < halfSize; k += 1) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const oddIdx = start + k + halfSize;
        const evenIdx = start + k;
        const tReal = wr * real[oddIdx] - wi * imag[oddIdx];
        const tImag = wr * imag[oddIdx] + wi * real[oddIdx];
        real[oddIdx] = real[evenIdx] - tReal;
        imag[oddIdx] = imag[evenIdx] - tImag;
        real[evenIdx] += tReal;
        imag[evenIdx] += tImag;
      }
    }
  }

  const half = n >> 1;
  const mags = new Float32Array(half);
  for (let i = 0; i < half; i += 1) {
    mags[i] = Math.hypot(real[i], imag[i]);
  }
  return mags;
}

function resampleCurve(values: number[], targetBins: number): number[] {
  if (values.length === 0) return Array(targetBins).fill(0.25);
  const out: number[] = [];
  const maxVal = Math.max(0.0001, ...values);
  for (let b = 0; b < targetBins; b += 1) {
    const startIdx = Math.floor((b / targetBins) * values.length);
    const endIdx = Math.max(startIdx + 1, Math.floor(((b + 1) / targetBins) * values.length));
    let peak = 0;
    for (let i = startIdx; i < endIdx && i < values.length; i += 1) {
      if (values[i] > peak) peak = values[i];
    }
    out.push(Number(Math.min(1, Math.max(0.04, peak / maxVal)).toFixed(3)));
  }
  return out;
}

export interface FrameSpectralFeatures {
  frameRateHz: number;
  rmsEnvelope: number[];
  fluxEnvelope: number[];
  vocalBandRatio: number[];
  lowPercussionRatio: number[];
  spectralCentroidHz: number[];
  chromaFrames: number[][]; // N x 12 chromagram
}

/**
 * Extract 25 Hz frame-by-frame RMS, spectral flux, vocal presence,
 * low-end tabla/dhol/kick activity, spectral centroid, and 12-bin chroma.
 */
export function extractSpectralFrames(
  pcm: Float32Array,
  sampleRate = 22050
): FrameSpectralFeatures {
  const fftSize = 1024;
  const hopSize = Math.max(256, Math.round(sampleRate / 25)); // ~25 Hz (882 samples at 22050 Hz)
  const frameRateHz = sampleRate / hopSize;
  const frameCount = Math.max(1, Math.floor((pcm.length - fftSize) / hopSize));

  const rmsEnvelope: number[] = [];
  const fluxEnvelope: number[] = [];
  const vocalBandRatio: number[] = [];
  const lowPercussionRatio: number[] = [];
  const spectralCentroidHz: number[] = [];
  const chromaFrames: number[][] = [];

  const binHz = sampleRate / fftSize;
  const lowMinBin = Math.max(1, Math.floor(45 / binHz));
  const lowMaxBin = Math.min((fftSize >> 1) - 1, Math.ceil(230 / binHz));
  const vocalMinBin = Math.max(1, Math.floor(300 / binHz));
  const vocalMaxBin = Math.min((fftSize >> 1) - 1, Math.ceil(3400 / binHz));

  const frameBuf = new Float32Array(fftSize);
  let prevMags: Float32Array | null = null;

  for (let f = 0; f < frameCount; f += 1) {
    const offset = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < fftSize; i += 1) {
      const s = pcm[offset + i] || 0;
      frameBuf[i] = s;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / fftSize);
    rmsEnvelope.push(rms);

    const mags = computeMagnitudeSpectrum(frameBuf);
    let totalMag = 0;
    let weightedFreq = 0;
    let lowEnergy = 0;
    let vocalEnergy = 0;
    let flux = 0;
    const chroma = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    for (let b = 1; b < mags.length; b += 1) {
      const m = mags[b];
      const freq = b * binHz;
      totalMag += m;
      weightedFreq += freq * m;

      if (b >= lowMinBin && b <= lowMaxBin) lowEnergy += m;
      if (b >= vocalMinBin && b <= vocalMaxBin) vocalEnergy += m;

      if (prevMags) {
        const diff = m - prevMags[b];
        if (diff > 0) flux += diff;
      }

      if (freq >= 65 && freq <= 2200 && m > 0) {
        const midi = Math.round(69 + 12 * Math.log2(freq / 440));
        const pitchClass = ((midi % 12) + 12) % 12;
        chroma[pitchClass] += m * m;
      }
    }

    const chromaSum = chroma.reduce((a, b) => a + b, 0);
    if (chromaSum > 0) {
      for (let c = 0; c < 12; c += 1) chroma[c] /= chromaSum;
    }

    fluxEnvelope.push(flux);
    vocalBandRatio.push(totalMag > 1e-6 ? Math.min(1, (vocalEnergy / totalMag) * 1.45) : 0);
    lowPercussionRatio.push(totalMag > 1e-6 ? Math.min(1, (lowEnergy / totalMag) * 2.1) : 0);
    spectralCentroidHz.push(totalMag > 1e-6 ? weightedFreq / totalMag : 0);
    chromaFrames.push(chroma);
    prevMags = mags;
  }

  return {
    frameRateHz,
    rmsEnvelope,
    fluxEnvelope,
    vocalBandRatio,
    lowPercussionRatio,
    spectralCentroidHz,
    chromaFrames,
  };
}

/**
 * Analyze RMS dynamics, spectral vocal vs instrumental energy, waveform peaks,
 * and percussion profile from extracted spectral frames.
 */
export function analyzeEnergyFromFrames(
  frames: FrameSpectralFeatures,
  durationSec: number
): EnergyAnalysisResult {
  const { frameRateHz, rmsEnvelope, fluxEnvelope, vocalBandRatio, lowPercussionRatio } = frames;
  const n = Math.max(1, rmsEnvelope.length);

  let sumRms = 0;
  let peakRms = 0;
  let sumVocal = 0;
  let sumPerc = 0;
  for (let i = 0; i < n; i += 1) {
    const r = rmsEnvelope[i];
    sumRms += r;
    if (r > peakRms) peakRms = r;
    sumVocal += vocalBandRatio[i] || 0;
    sumPerc += lowPercussionRatio[i] || 0;
  }

  const meanRms = sumRms / n;
  const meanVocalPresence = Number(Math.min(1, sumVocal / n).toFixed(2));
  const meanPercussionScore = Number(Math.min(1, sumPerc / n).toFixed(2));
  const dynamicRangeScore = Number(
    (peakRms > 1e-5 ? Math.max(0.05, Math.min(1, 1 - meanRms / peakRms)) : 0.4).toFixed(2)
  );

  // Energy score calibrated across acoustic (-24 dBFS) to mastered pop (-8 dBFS)
  const rawEnergy = Math.min(100, Math.max(12, Math.round(meanRms * 315 + meanPercussionScore * 16)));
  const fluxMean = fluxEnvelope.reduce((a, b) => a + b, 0) / Math.max(1, fluxEnvelope.length);
  const fluxVariance =
    fluxEnvelope.reduce((a, b) => a + (b - fluxMean) * (b - fluxMean), 0) /
    Math.max(1, fluxEnvelope.length);
  const rhythmPunch = Math.min(1, Math.sqrt(fluxVariance) / Math.max(0.001, fluxMean * 1.4));
  const danceabilityScore = Math.min(
    98,
    Math.max(16, Math.round(rawEnergy * 0.52 + meanPercussionScore * 30 + rhythmPunch * 20))
  );

  let percussionProfile: PercussionProfile = "mixed";
  if (meanPercussionScore >= 0.48 && rhythmPunch >= 0.52) {
    percussionProfile = meanVocalPresence > 0.34 ? "tabla_dhol" : "electronic_kick";
  } else if (meanPercussionScore < 0.22 && rawEnergy < 42) {
    percussionProfile = "ambient";
  } else if (meanPercussionScore < 0.34) {
    percussionProfile = "acoustic_light";
  }

  const waveformPeaks = resampleCurve(rmsEnvelope, 72);
  const vocalActivityCurve = resampleCurve(
    rmsEnvelope.map((r, i) => r * (vocalBandRatio[i] || 0)),
    72
  );
  const percussionCurve = resampleCurve(
    rmsEnvelope.map((r, i) => r * (lowPercussionRatio[i] || 0)),
    72
  );

  // Find high-energy sustained windows & quiet instrumental windows using 2s blocks
  const blockFrames = Math.max(1, Math.round(frameRateHz * 2));
  const blocks: Array<{ startSec: number; endSec: number; energy: number; vocal: number }> = [];
  for (let start = 0; start < n; start += blockFrames) {
    const end = Math.min(n, start + blockFrames);
    let rSum = 0;
    let vSum = 0;
    for (let i = start; i < end; i += 1) {
      rSum += rmsEnvelope[i];
      vSum += vocalBandRatio[i] || 0;
    }
    const len = Math.max(1, end - start);
    const eNorm = peakRms > 1e-6 ? Math.round(((rSum / len) / peakRms) * 100) : 50;
    blocks.push({
      startSec: Number((start / frameRateHz).toFixed(1)),
      endSec: Number(Math.min(durationSec, end / frameRateHz).toFixed(1)),
      energy: eNorm,
      vocal: vSum / len,
    });
  }

  const highEnergyRanges: Array<{ startSec: number; endSec: number; energyScore: number }> = [];
  const instrumentalRanges: Array<{ startSec: number; endSec: number; energyScore: number }> = [];

  for (const b of blocks) {
    if (b.energy >= 66) {
      const prev = highEnergyRanges[highEnergyRanges.length - 1];
      if (prev && b.startSec - prev.endSec <= 2.5) {
        prev.endSec = b.endSec;
        prev.energyScore = Math.round((prev.energyScore + b.energy) / 2);
      } else {
        highEnergyRanges.push({ startSec: b.startSec, endSec: b.endSec, energyScore: b.energy });
      }
    }
    if (b.vocal < 0.28 && b.energy >= 18) {
      const prev = instrumentalRanges[instrumentalRanges.length - 1];
      if (prev && b.startSec - prev.endSec <= 2.5) {
        prev.endSec = b.endSec;
        prev.energyScore = Math.round((prev.energyScore + b.energy) / 2);
      } else {
        instrumentalRanges.push({ startSec: b.startSec, endSec: b.endSec, energyScore: b.energy });
      }
    }
  }

  return {
    frameRateHz,
    rmsEnvelope,
    fluxEnvelope,
    waveformPeaks,
    vocalActivityCurve,
    percussionCurve,
    energyScore: rawEnergy,
    danceabilityScore,
    dynamicRangeScore,
    meanVocalPresence,
    meanPercussionScore,
    percussionProfile,
    highEnergyRanges: highEnergyRanges.filter((r) => r.endSec - r.startSec >= 6),
    instrumentalRanges: instrumentalRanges.filter((r) => r.endSec - r.startSec >= 5),
  };
}
