/**
 * Browser Web Audio analyzer strictly for direct CORS-capable HTML5 audio streams
 * (e.g., Creative Commons Jamendo streams or CORS-enabled previews).
 *
 * YouTube IFrame playback is never downloaded or decoded; this analyzer skips non-direct
 * or non-CORS streams cleanly without errors or fake estimates.
 */

export interface ClientAudioMeasurement {
  trackId: string;
  measuredBpm?: number;
  energyScore: number;
  danceabilityScore: number;
  peakStartSec: number;
  peakEndSec: number;
  durationSec: number;
  waveformPeaks?: number[];
  vocalActivityCurve?: number[];
  beatGridSec?: number[];
}

const analyzedStreamIds = new Set<string>();
const WAVEFORM_BARS = 72;

function estimateTempoFromEnvelope(envelope: Float32Array, frameRateHz: number): number | undefined {
  if (envelope.length < frameRateHz * 12) return undefined;

  const flux = new Float32Array(envelope.length);
  let meanFlux = 0;
  for (let i = 1; i < envelope.length; i += 1) {
    const diff = Math.max(0, envelope[i] - envelope[i - 1]);
    flux[i] = diff;
    meanFlux += diff;
  }
  meanFlux /= flux.length;
  if (meanFlux <= 0.0001) return undefined;

  for (let i = 0; i < flux.length; i += 1) {
    flux[i] = Math.max(0, flux[i] - meanFlux);
  }

  let bestBpm = 0;
  let bestScore = 0;
  let secondScore = 0;

  for (let bpm = 64; bpm <= 168; bpm += 1) {
    const lag = Math.round((60 / bpm) * frameRateHz);
    if (lag <= 1 || lag >= flux.length / 2) continue;
    let sum = 0;
    const len = flux.length - lag;
    for (let i = 0; i < len; i += 1) {
      sum += flux[i] * flux[i + lag];
    }
    const avg = sum / len;
    if (avg > bestScore) {
      secondScore = bestScore;
      bestScore = avg;
      bestBpm = bpm;
    } else if (avg > secondScore) {
      secondScore = avg;
    }
  }

  if (bestBpm > 0 && bestScore > secondScore * 1.015 && bestScore > 0) {
    return bestBpm;
  }
  return undefined;
}

function buildBeatGridFromEnvelope(
  envelope: Float32Array,
  frameRateHz: number,
  bpm: number | undefined,
  durationSec: number
): number[] | undefined {
  if (!bpm || bpm < 50 || durationSec <= 8) return undefined;
  const beatPeriod = 60 / bpm;
  const scanFrames = Math.min(envelope.length - 1, Math.round(frameRateHz * 16));
  let anchorFrame = 0;
  let maxDelta = 0;
  for (let f = 1; f < scanFrames; f += 1) {
    const d = envelope[f] - envelope[f - 1];
    if (d > maxDelta) {
      maxDelta = d;
      anchorFrame = f;
    }
  }
  const anchorSec = (anchorFrame / frameRateHz) % beatPeriod;
  const grid: number[] = [];
  for (let t = anchorSec; t < durationSec && grid.length < 480; t += beatPeriod) {
    grid.push(Number(t.toFixed(2)));
  }
  return grid;
}

export async function analyzeDirectAudioStream(
  trackId: string,
  streamUrl: string
): Promise<ClientAudioMeasurement | null> {
  if (!trackId || !streamUrl || analyzedStreamIds.has(trackId)) {
    return null;
  }
  if (typeof window === "undefined" || typeof fetch === "undefined") {
    return null;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  analyzedStreamIds.add(trackId);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);

  let audioCtx: AudioContext | null = null;
  try {
    const res = await fetch(streamUrl, {
      mode: "cors",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const arrayBuffer = await res.arrayBuffer();
    if (arrayBuffer.byteLength < 8192) return null;

    audioCtx = new AudioCtx();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const channelData = audioBuffer.getChannelData(0);
    const sampleRate = audioBuffer.sampleRate;
    const durationSec = Math.round(audioBuffer.duration);
    if (durationSec < 18) return null;

    // 10 Hz RMS envelope (0.1s resolution) + zero-crossing density proxy for vocal/harmonic activity
    const frameRateHz = 10;
    const samplesPerFrame = Math.max(1, Math.floor(sampleRate / frameRateHz));
    const frameCount = Math.floor(channelData.length / samplesPerFrame);
    const envelope = new Float32Array(frameCount);
    const zcrEnvelope = new Float32Array(frameCount);

    let totalRms = 0;
    let peakRms = 0;
    for (let f = 0; f < frameCount; f += 1) {
      const start = f * samplesPerFrame;
      let sumSq = 0;
      let prev = channelData[start] || 0;
      let crossings = 0;
      let count = 0;
      for (let s = 0; s < samplesPerFrame; s += 4) {
        const v = channelData[start + s] || 0;
        sumSq += v * v;
        if ((v >= 0 && prev < 0) || (v < 0 && prev >= 0)) {
          crossings += 1;
        }
        prev = v;
        count += 1;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, count));
      envelope[f] = rms;
      zcrEnvelope[f] = crossings / Math.max(1, count);
      totalRms += rms;
      if (rms > peakRms) peakRms = rms;
    }

    const avgRms = totalRms / Math.max(1, frameCount);
    const normalizedEnergy = Math.max(0.15, Math.min(0.98, Number((avgRms * 3.1).toFixed(2))));

    // Downsample to 72-bar waveformPeaks & vocalActivityCurve
    const waveformPeaks: number[] = [];
    const vocalActivityCurve: number[] = [];
    const denom = Math.max(0.04, peakRms * 0.92);
    for (let b = 0; b < WAVEFORM_BARS; b += 1) {
      const s = Math.floor((b / WAVEFORM_BARS) * frameCount);
      const e = Math.max(s + 1, Math.floor(((b + 1) / WAVEFORM_BARS) * frameCount));
      let rmsSum = 0;
      let zcrSum = 0;
      let n = 0;
      for (let f = s; f < e && f < frameCount; f += 1) {
        rmsSum += envelope[f];
        zcrSum += zcrEnvelope[f];
        n += 1;
      }
      const avgBarRms = rmsSum / Math.max(1, n);
      const avgBarZcr = zcrSum / Math.max(1, n);
      waveformPeaks.push(
        Number(Math.max(0.08, Math.min(1, avgBarRms / denom)).toFixed(3))
      );
      // Mid-band vocal presence proxy: clear RMS combined with mid-range zero-crossing density
      const zcrVocalAffinity = 1 - Math.min(1, Math.abs(avgBarZcr - 0.18) / 0.25);
      const vocalEst = Math.max(
        0.05,
        Math.min(0.98, (avgBarRms / denom) * 0.65 + zcrVocalAffinity * 0.35)
      );
      vocalActivityCurve.push(Number(vocalEst.toFixed(3)));
    }

    // Find highest-energy sustained window after the opening 10%
    const windowSec = Math.min(45, Math.max(14, Math.floor(durationSec * 0.45)));
    const windowFrames = Math.min(frameCount - 1, windowSec * frameRateHz);
    const minStartFrame = Math.floor(frameCount * 0.08);
    const maxStartFrame = Math.max(minStartFrame + 1, frameCount - windowFrames - frameRateHz * 2);

    let bestFrame = minStartFrame;
    let bestWindowEnergy = -1;
    let runningSum = 0;

    for (let f = minStartFrame; f < minStartFrame + windowFrames && f < frameCount; f += 1) {
      runningSum += envelope[f];
    }
    bestWindowEnergy = runningSum;

    for (let f = minStartFrame + 1; f <= maxStartFrame; f += 1) {
      runningSum -= envelope[f - 1];
      runningSum += envelope[f + windowFrames - 1] || 0;
      if (runningSum > bestWindowEnergy) {
        bestWindowEnergy = runningSum;
        bestFrame = f;
      }
    }

    const peakStartSec = Math.max(durationSec <= 40 ? 0 : 8, Math.round(bestFrame / frameRateHz));
    const peakEndSec = Math.min(
      durationSec,
      Math.max(peakStartSec + 16, Math.round((bestFrame + windowFrames) / frameRateHz))
    );

    const measuredBpm = estimateTempoFromEnvelope(envelope, frameRateHz);
    const beatGridSec = buildBeatGridFromEnvelope(envelope, frameRateHz, measuredBpm, durationSec);
    const dynamicRange = peakRms > 0 ? Math.min(1, avgRms / peakRms) : 0.5;
    const danceabilityScore = Number(
      Math.max(0.2, Math.min(0.96, normalizedEnergy * 0.72 + (1 - dynamicRange) * 0.25)).toFixed(2)
    );

    return {
      trackId,
      measuredBpm,
      energyScore: normalizedEnergy,
      danceabilityScore,
      peakStartSec,
      peakEndSec,
      durationSec,
      waveformPeaks,
      vocalActivityCurve,
      beatGridSec,
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
    }
  }
}
