import type { DJProfileConfig, DJProfileId, TransitionIntensity } from "./types.ts";

const PROFILE_DEFINITIONS: Record<DJProfileId, DJProfileConfig> = {
  Wedding: {
    id: "Wedding",
    displayName: "Wedding DJ",
    description:
      "Celebration-first Bollywood & Punjabi flow highlighting dhol drops, crowd hooks, and smooth sangeet transitions.",
    sectionPriority: ["drop", "chorus", "hook", "mukhda", "antara", "pre_chorus", "rap", "instrumental"],
    minClipSec: 52,
    maxClipSec: 98,
    idealClipSec: 74,
    defaultTransitionIntensity: "balanced",
    baseCrossfadeSec: 5.0,
    minCrossfadeSec: 3.0,
    maxCrossfadeSec: 9.0,
    avoidLongIntros: true,
    protectLyricEndings: false,
    vocalClashSensitivity: 0.76,
    preferHighEnergySections: true,
    preferEmotionalAntara: false,
    fadeCurve: "equal_power",
  },
  Party: {
    id: "Party",
    displayName: "Party DJ",
    description:
      "High-octane club & dance-floor transitions locking directly onto drops, rap verses, and peak hooks.",
    sectionPriority: ["drop", "hook", "chorus", "rap", "pre_chorus", "instrumental", "antara", "mukhda"],
    minClipSec: 44,
    maxClipSec: 84,
    idealClipSec: 64,
    defaultTransitionIntensity: "energetic",
    baseCrossfadeSec: 4.5,
    minCrossfadeSec: 2.5,
    maxCrossfadeSec: 8.0,
    avoidLongIntros: true,
    protectLyricEndings: false,
    vocalClashSensitivity: 0.68,
    preferHighEnergySections: true,
    preferEmotionalAntara: false,
    fadeCurve: "equal_power",
  },
  Romantic: {
    id: "Romantic",
    displayName: "Romantic DJ",
    description:
      "Vocal-respecting melodic journeys spotlighting expressive Antaras, lush choruses, and gentle overlaps.",
    sectionPriority: ["antara", "mukhda", "chorus", "hook", "bridge", "pre_chorus", "instrumental"],
    minClipSec: 66,
    maxClipSec: 122,
    idealClipSec: 92,
    defaultTransitionIntensity: "smooth",
    baseCrossfadeSec: 6.4,
    minCrossfadeSec: 4.0,
    maxCrossfadeSec: 10.5,
    avoidLongIntros: true,
    protectLyricEndings: true,
    vocalClashSensitivity: 0.92,
    preferHighEnergySections: false,
    preferEmotionalAntara: true,
    fadeCurve: "s_curve",
  },
  Retro: {
    id: "Retro",
    displayName: "Retro DJ",
    description:
      "Evergreen 70s–90s preservation emphasizing iconic Mukhdas, soulful Antaras, and golden instrumental interludes.",
    sectionPriority: ["mukhda", "antara", "chorus", "hook", "instrumental", "bridge", "intro"],
    minClipSec: 68,
    maxClipSec: 126,
    idealClipSec: 96,
    defaultTransitionIntensity: "smooth",
    baseCrossfadeSec: 5.8,
    minCrossfadeSec: 3.5,
    maxCrossfadeSec: 9.5,
    avoidLongIntros: false,
    protectLyricEndings: true,
    vocalClashSensitivity: 0.88,
    preferHighEnergySections: false,
    preferEmotionalAntara: true,
    fadeCurve: "s_curve",
  },
  Devotional: {
    id: "Devotional",
    displayName: "Devotional DJ",
    description:
      "Serene Bhakti & Kirtan flow preserving sacred refrains, uninterrupted chants, and ultra-gentle crossfades.",
    sectionPriority: ["chorus", "mukhda", "hook", "antara", "intro", "instrumental", "bridge"],
    minClipSec: 76,
    maxClipSec: 150,
    idealClipSec: 110,
    defaultTransitionIntensity: "smooth",
    baseCrossfadeSec: 7.4,
    minCrossfadeSec: 4.5,
    maxCrossfadeSec: 11.5,
    avoidLongIntros: false,
    protectLyricEndings: true,
    vocalClashSensitivity: 0.96,
    preferHighEnergySections: false,
    preferEmotionalAntara: true,
    fadeCurve: "s_curve",
  },
  Chill: {
    id: "Chill",
    displayName: "Chill DJ",
    description:
      "Late-night Sufi, acoustic, and lo-fi blends tuned for minimal harsh cuts and smooth atmospheric fades.",
    sectionPriority: ["antara", "mukhda", "chorus", "instrumental", "bridge", "hook"],
    minClipSec: 62,
    maxClipSec: 115,
    idealClipSec: 88,
    defaultTransitionIntensity: "smooth",
    baseCrossfadeSec: 6.2,
    minCrossfadeSec: 3.5,
    maxCrossfadeSec: 10.0,
    avoidLongIntros: true,
    protectLyricEndings: true,
    vocalClashSensitivity: 0.86,
    preferHighEnergySections: false,
    preferEmotionalAntara: true,
    fadeCurve: "s_curve",
  },
  Workout: {
    id: "Workout",
    displayName: "Workout DJ",
    description:
      "Relentless tempo-driven transitions jumping straight into high-energy choruses and bass drops.",
    sectionPriority: ["drop", "hook", "chorus", "rap", "pre_chorus", "antara", "mukhda"],
    minClipSec: 42,
    maxClipSec: 78,
    idealClipSec: 60,
    defaultTransitionIntensity: "energetic",
    baseCrossfadeSec: 3.8,
    minCrossfadeSec: 2.0,
    maxCrossfadeSec: 6.5,
    avoidLongIntros: true,
    protectLyricEndings: false,
    vocalClashSensitivity: 0.62,
    preferHighEnergySections: true,
    preferEmotionalAntara: false,
    fadeCurve: "equal_power",
  },
};

export function resolveDjProfile(modeRaw?: string | null): DJProfileConfig {
  const m = (modeRaw || "Party").trim().toLowerCase();
  if (m.includes("wedding") || m.includes("sangeet") || m.includes("mehndi") || m.includes("baraat")) {
    return PROFILE_DEFINITIONS.Wedding;
  }
  if (m.includes("devotional") || m.includes("bhakti") || m.includes("bhajan") || m.includes("kirtan")) {
    return PROFILE_DEFINITIONS.Devotional;
  }
  if (m.includes("romantic") || m.includes("love")) {
    return PROFILE_DEFINITIONS.Romantic;
  }
  if (m.includes("retro") || m.includes("70s") || m.includes("80s") || m.includes("90s")) {
    return PROFILE_DEFINITIONS.Retro;
  }
  if (m.includes("chill") || m.includes("sufi") || m.includes("lofi")) {
    return PROFILE_DEFINITIONS.Chill;
  }
  if (m.includes("workout") || m.includes("gym") || m.includes("run")) {
    return PROFILE_DEFINITIONS.Workout;
  }
  return PROFILE_DEFINITIONS.Party;
}

export function getAllDjProfiles(): DJProfileConfig[] {
  return Object.values(PROFILE_DEFINITIONS);
}

export function adjustFadeSecondsForIntensity(
  baseSec: number,
  intensity: TransitionIntensity,
  minSec: number,
  maxSec: number
): number {
  const delta = intensity === "smooth" ? 1.8 : intensity === "energetic" ? -1.4 : 0;
  return Number(Math.max(minSec, Math.min(maxSec, baseSec + delta)).toFixed(1));
}
