import type { DjTransitionPlan, Song, TransitionIntensity } from "../../types/music";

export type TransitionCurveType = NonNullable<DjTransitionPlan["fadeCurve"]>;
export type TransitionStage = "idle" | "preparing" | "crossfading" | "completing";

export interface TransitionGainPair {
  deckAGain: number;
  deckBGain: number;
}

/**
 * Computes smooth dual-deck crossfade gains in [0, 1] for transition progress t ∈ [0, 1].
 * - equal_power: preserves perceived loudness (cos² + sin² = 1)
 * - s_curve: eased smoothstep equal-power curve for dramatic / energetic beat blends
 * - linear_dip: attenuates outgoing vocal early & delays incoming peak to reduce vocal clash
 */
export function computeTransitionGains(
  progress: number,
  curveType: TransitionCurveType = "equal_power"
): TransitionGainPair {
  const t = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));

  if (curveType === "linear_dip") {
    const deckAGain = t < 0.78 ? Math.max(0, 1 - (t / 0.78) * 0.94) : Math.max(0, (1 - t) * 0.28);
    const deckBGain = t < 0.22 ? (t / 0.22) * 0.18 : 0.18 + ((t - 0.22) / 0.78) * 0.82;
    return {
      deckAGain: Number(deckAGain.toFixed(4)),
      deckBGain: Number(Math.min(1, deckBGain).toFixed(4)),
    };
  }

  if (curveType === "s_curve") {
    const s = t * t * (3 - 2 * t);
    return {
      deckAGain: Number(Math.cos(s * Math.PI * 0.5).toFixed(4)),
      deckBGain: Number(Math.sin(s * Math.PI * 0.5).toFixed(4)),
    };
  }

  return {
    deckAGain: Number(Math.cos(t * Math.PI * 0.5).toFixed(4)),
    deckBGain: Number(Math.sin(t * Math.PI * 0.5).toFixed(4)),
  };
}

/**
 * Resolves the active crossfade duration (clamped strictly to 2s–12s and <= 35% of
 * available play window) from either manual user control or the AI TransitionPlan.
 */
export function resolveDynamicCrossfadeWindow(params: {
  currentTrack: Song | null;
  nextTrack?: Song | null;
  crossfadeMode: "auto" | "manual";
  manualCrossfadeSec: number;
  intensity: TransitionIntensity;
  playWindowSec: number;
}): {
  durationSec: number;
  fadeCurve: TransitionCurveType;
} {
  const { currentTrack, nextTrack, crossfadeMode, manualCrossfadeSec, intensity, playWindowSec } =
    params;

  const plan = nextTrack?.transitionPlan || currentTrack?.transitionPlan;
  const maxSafeWindow = Math.max(2, Math.min(12, playWindowSec * 0.35));

  if (crossfadeMode === "manual") {
    return {
      durationSec: Number(Math.max(2, Math.min(maxSafeWindow, manualCrossfadeSec || 4)).toFixed(2)),
      fadeCurve: plan?.fadeCurve || "equal_power",
    };
  }

  const aiBase =
    plan?.crossfadeDurationSec ??
    currentTrack?.transitionDurationSec ??
    nextTrack?.transitionDurationSec ??
    5;

  const intensityMultiplier =
    intensity === "smooth" ? 1.18 : intensity === "energetic" ? 0.78 : 1;

  const durationSec = Number(
    Math.max(2, Math.min(maxSafeWindow, aiBase * intensityMultiplier)).toFixed(2)
  );

  const fadeCurve: TransitionCurveType =
    plan?.fadeCurve ||
    (intensity === "energetic"
      ? "s_curve"
      : intensity === "smooth"
        ? "equal_power"
        : "equal_power");

  return { durationSec, fadeCurve };
}

/**
 * Snaps a target transition cue onto the nearest analyzed beat or phrase boundary
 * when beat grid telemetry is available on a verified stream.
 */
export function snapCrossfadeCueToBeatGrid(
  targetSec: number,
  beatGridSec?: number[],
  toleranceSec = 0.6
): number {
  if (!beatGridSec || beatGridSec.length === 0) return targetSec;
  let best = targetSec;
  let bestDist = toleranceSec;
  for (const beat of beatGridSec) {
    const dist = Math.abs(beat - targetSec);
    if (dist <= bestDist) {
      bestDist = dist;
      best = beat;
    }
  }
  return Number(best.toFixed(2));
}
