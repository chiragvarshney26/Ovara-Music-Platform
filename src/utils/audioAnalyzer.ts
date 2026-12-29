/**
 * Browser Web Audio analyzer strictly for direct CORS-capable HTML5 audio streams
 * (e.g., Creative Commons Jamendo streams).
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
}

const analyzedStreamIds = new Set<string>();

function estimateTempoFromEnvelope(envelope: Float32Array, frameRateHz: number): number | undefined {
  if (envelope.length < frameRateHz * 12) return undefined;

  // Compute positive onset flux differences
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

  for (let bpm = 68; bpm <= 160; bpm += 1) {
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

  // Only return a measured BPM when autocorrelation shows a clear rhythmic peak
  if (bestBpm > 0 && bestScore > secondScore * 1.015 && bestScore > 0) {
    return bestBpm;
  }
  return undefined;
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
  const timeout = window.setTimeout(() => controller.abort(), 4500);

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
    if (durationSec < 25) return null;

    // 10 Hz RMS envelope (0.1s resolution)
    const frameRateHz = 10;
    const samplesPerFrame = Math.max(1, Math.floor(sampleRate / frameRateHz));
    const frameCount = Math.floor(channelData.length / samplesPerFrame);
    const envelope = new Float32Array(frameCount);

    let totalRms = 0;
    let peakRms = 0;
    for (let f = 0; f < frameCount; f += 1) {
      const start = f * samplesPerFrame;
      let sumSq = 0;
      for (let s = 0; s < samplesPerFrame; s += 4) {
        const v = channelData[start + s] || 0;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / (samplesPerFrame / 4));
      envelope[f] = rms;
      totalRms += rms;
      if (rms > peakRms) peakRms = rms;
    }

    const avgRms = totalRms / Math.max(1, frameCount);
    const normalizedEnergy = Math.max(0.15, Math.min(0.98, Number((avgRms * 3.1).toFixed(2))));

    // Find highest-energy sustained 45s window after the opening 10%
    const windowFrames = Math.min(frameCount - 1, 45 * frameRateHz);
    const minStartFrame = Math.floor(frameCount * 0.1);
    const maxStartFrame = Math.max(minStartFrame + 1, frameCount - windowFrames - frameRateHz * 5);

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

    const peakStartSec = Math.max(8, Math.round(bestFrame / frameRateHz));
    const peakEndSec = Math.min(
      Math.max(peakStartSec + 30, durationSec - 5),
      Math.round((bestFrame + windowFrames) / frameRateHz)
    );

    const measuredBpm = estimateTempoFromEnvelope(envelope, frameRateHz);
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
