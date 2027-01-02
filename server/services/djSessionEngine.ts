import type { ArtistCropPosition, ArtistImageVerificationStatus, SongDTO } from "../providers/types.ts";
import { canonicalizeArtistName, getVerifiedArtistPortrait } from "./artistPortraitService.ts";
import {
  getAllBhaktiSongsSnapshot,
  getBhaktiArtistsDirectory,
  getBhaktiRecommendations,
  queryBhaktiSongs,
} from "./bhaktiService.ts";
import { buildNormalizedKey } from "./catalogImporter.ts";
import {
  getTransitionSeconds,
  scoreMusicalCompatibility,
  selectOptimalSectionWindow,
  type TransitionPreset,
} from "./djCompatibilityEngine.ts";
import {
  buildSelectedArtistSet,
  inferProfile,
  matchesSelectedArtists,
  normalizeArtistName,
  shareSimilarityCluster,
  warmRecommendationIndexes,
  type EnergyTier,
  type MusicalEra,
  type TrackContextProfile,
} from "./recommendationEngine.ts";
import {
  analyzeBatchForDjQueue,
  buildFastMetadataAnalysis,
  type DJTrackAnalysis,
} from "./songStructureAnalyzer.ts";

export interface SkippedTrackContext {
  id?: string;
  title?: string;
  artist?: string;
  genre?: string;
  releaseYear?: string;
}

export interface DjArtistDirectoryItem {
  id: string;
  name: string;
  normalizedName: string;
  trackCount: number;
  playableCount: number;
  genres: string[];
  coverUrl: string;
  profileImage?: string;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  imageSource?: string;
  cropPosition?: ArtistCropPosition;
  isDevotional: boolean;
  isCurated: boolean;
  modeTags: string[];
}

export interface DjSessionRequest {
  mode: string;
  phase?: string;
  retroDecade?: string;
  eventType?: string;
  trackCount?: number;
  mood?: string;
  selectedArtists?: string[];
  strictArtistsOnly?: boolean;
  transitionPreset?: TransitionPreset;
  transitionIntensity?: "smooth" | "balanced" | "energetic";
  crossfadeDurationSec?: number | null;
  playBestSection?: boolean;
  avoidTuneEnabled?: boolean;
  avoidStartingEnabled?: boolean;
  currentTrack?: Partial<SongDTO>;
  excludeIds?: string[];
  excludeTitles?: string[];
  skippedTracks?: SkippedTrackContext[];
  lockedTracks?: Array<{ index: number; song: SongDTO }>;
  existingQueueIds?: string[];
}

export interface DjArtistAvailabilityItem {
  artist: string;
  normalizedName: string;
  playableCount: number;
  queuedCount: number;
}

export interface DjSessionResponse {
  sessionId: string;
  mode: string;
  phase: string;
  retroDecade?: string;
  eventType?: string;
  selectedArtists: string[];
  strictArtistsOnly: boolean;
  artistAvailability?: DjArtistAvailabilityItem[];
  artistDistribution?: Record<string, number>;
  limitationNotice?: string;
  transitionPreset: TransitionPreset;
  transitionIntensity?: "smooth" | "balanced" | "energetic";
  transitionDurationSec: number;
  playBestSection: boolean;
  avoidTuneEnabled: boolean;
  avoidStartingEnabled: boolean;
  title: string;
  summary: string;
  energyArc: string;
  agentMessage: string;
  tracks: SongDTO[];
  validatedCount: number;
  verifiedStructureCount: number;
  latencyMs: number;
  generatedAt: string;
}

function getMatchedSelectedArtistKeys(
  profile: TrackContextProfile,
  selectedNormKeys: string[]
): string[] {
  if (selectedNormKeys.length === 0) return [];
  const matched: string[] = [];
  for (const sel of selectedNormKeys) {
    if (
      profile.primarySinger === sel ||
      profile.allArtists.includes(sel) ||
      (sel.length >= 4 && profile.allArtists.some((a) => a.includes(sel) || sel.includes(a)))
    ) {
      matched.push(sel);
    }
  }
  return matched;
}

const CURATED_DJ_ARTISTS: Array<{
  name: string;
  modeTags: string[];
  isDevotional?: boolean;
}> = [
  { name: "Arijit Singh", modeTags: ["Romantic", "Chill", "Wedding", "Party"] },
  { name: "Shreya Ghoshal", modeTags: ["Romantic", "Chill", "Wedding", "Retro", "Devotional"] },
  { name: "Sonu Nigam", modeTags: ["Romantic", "Retro", "Wedding", "Party"] },
  { name: "Badshah", modeTags: ["Party", "Workout", "Wedding"] },
  { name: "Yo Yo Honey Singh", modeTags: ["Party", "Workout", "Wedding"] },
  { name: "Diljit Dosanjh", modeTags: ["Party", "Workout", "Wedding", "Romantic"] },
  { name: "Atif Aslam", modeTags: ["Romantic", "Chill"] },
  { name: "Jubin Nautiyal", modeTags: ["Romantic", "Chill", "Devotional"] },
  { name: "Armaan Malik", modeTags: ["Romantic", "Chill"] },
  { name: "Sunidhi Chauhan", modeTags: ["Party", "Wedding", "Workout", "Romantic"] },
  { name: "Neha Kakkar", modeTags: ["Party", "Wedding", "Workout"] },
  { name: "Mika Singh", modeTags: ["Party", "Wedding", "Workout"] },
  { name: "Kumar Sanu", modeTags: ["Retro", "Romantic"] },
  { name: "Udit Narayan", modeTags: ["Retro", "Romantic", "Wedding"] },
  { name: "Alka Yagnik", modeTags: ["Retro", "Romantic", "Wedding"] },
  { name: "Kishore Kumar", modeTags: ["Retro", "Chill", "Romantic"] },
  { name: "Mohammed Rafi", modeTags: ["Retro", "Romantic"] },
  { name: "Vishal Mishra", modeTags: ["Romantic", "Chill", "Wedding"] },
  { name: "Shaan", modeTags: ["Romantic", "Party", "Retro"] },
  { name: "KK", modeTags: ["Romantic", "Chill", "Party"] },
  { name: "Asees Kaur", modeTags: ["Romantic", "Wedding", "Party"] },
  { name: "Mohit Chauhan", modeTags: ["Romantic", "Chill"] },
  { name: "Indresh Upadhyay", modeTags: ["Devotional"], isDevotional: true },
  { name: "Anup Jalota", modeTags: ["Devotional"], isDevotional: true },
  { name: "Jaya Kishori", modeTags: ["Devotional"], isDevotional: true },
  { name: "Anuradha Paudwal", modeTags: ["Devotional", "Retro"], isDevotional: true },
  { name: "Hariharan", modeTags: ["Devotional", "Romantic", "Chill"], isDevotional: true },
];

const djArtistsCache = new Map<string, { data: DjArtistDirectoryItem[]; expiresAt: number }>();
const DJ_ARTISTS_CACHE_TTL_MS = 5 * 60_000;

export function getDjArtistsDirectory(options?: {
  mode?: string;
  q?: string;
  limit?: number;
}): DjArtistDirectoryItem[] {
  const modeLower = (options?.mode || "").trim().toLowerCase();
  const isDevotionalMode = modeLower.includes("devotional");
  const needle = (options?.q || "").trim().toLowerCase();
  const limit = Math.min(Math.max(10, Number(options?.limit) || 120), 250);

  const indexes = warmRecommendationIndexes();
  const cacheKey = `${indexes.all.length}:${isDevotionalMode ? "dev" : modeLower}:${needle}:${limit}`;
  const cachedEntry = djArtistsCache.get(cacheKey);
  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return cachedEntry.data;
  }

  const bhaktiArtists = getBhaktiArtistsDirectory(undefined, 100);

  const map = new Map<string, DjArtistDirectoryItem>();

  const registerCuratedMeta = new Map<string, (typeof CURATED_DJ_ARTISTS)[number]>();
  for (const c of CURATED_DJ_ARTISTS) {
    registerCuratedMeta.set(normalizeArtistName(c.name), c);
  }

  if (isDevotionalMode) {
    const bhaktiMap = new Map<string, DjArtistDirectoryItem>();
    for (const ba of bhaktiArtists) {
      const display = canonicalizeArtistName(ba.name) || ba.name;
      const norm = normalizeArtistName(display);
      if (!norm) continue;
      const curated = registerCuratedMeta.get(norm);
      const portrait = getVerifiedArtistPortrait(curated?.name || display);
      bhaktiMap.set(norm, {
        id: `dj-artist:${norm.replace(/\s+/g, "-")}`,
        name: curated?.name || display,
        normalizedName: norm,
        trackCount: ba.trackCount,
        playableCount: ba.playableCount,
        genres: ["Devotional"],
        coverUrl: portrait.profileImage,
        profileImage: portrait.profileImage,
        imageVerificationStatus: portrait.imageVerificationStatus,
        imageSource: portrait.imageSource,
        cropPosition: portrait.cropPosition,
        isDevotional: true,
        isCurated: Boolean(curated || ba.isFeaturedMaster),
        modeTags: Array.from(new Set(["Devotional", ...(curated?.modeTags || [])])),
      });
    }
    for (const c of CURATED_DJ_ARTISTS) {
      if (!c.isDevotional) continue;
      const norm = normalizeArtistName(c.name);
      if (!bhaktiMap.has(norm)) {
        const portrait = getVerifiedArtistPortrait(c.name);
        bhaktiMap.set(norm, {
          id: `dj-artist:${norm.replace(/\s+/g, "-")}`,
          name: c.name,
          normalizedName: norm,
          trackCount: 0,
          playableCount: 0,
          genres: ["Devotional"],
          coverUrl: portrait.profileImage,
          profileImage: portrait.profileImage,
          imageVerificationStatus: portrait.imageVerificationStatus,
          imageSource: portrait.imageSource,
          cropPosition: portrait.cropPosition,
          isDevotional: true,
          isCurated: true,
          modeTags: c.modeTags,
        });
      }
    }

    let devItems = Array.from(bhaktiMap.values()).filter((a) => a.playableCount > 0 || a.isCurated);
    if (needle) {
      devItems = devItems.filter(
        (a) =>
          a.name.toLowerCase().includes(needle) ||
          a.genres.some((g) => g.toLowerCase().includes(needle))
      );
    }
    devItems.sort((a, b) => {
      if (a.isCurated !== b.isCurated) return a.isCurated ? -1 : 1;
      return b.playableCount - a.playableCount || a.name.localeCompare(b.name);
    });
    const devResult = devItems.slice(0, limit);
    djArtistsCache.set(cacheKey, { data: devResult, expiresAt: Date.now() + DJ_ARTISTS_CACHE_TTL_MS });
    return devResult;
  }

  for (const entry of indexes.all) {
    const s = entry.song;
    if (!s.fullPlaybackAvailable) continue;
    const rawNames = [
      ...(s.singer ? [s.singer] : []),
      ...(Array.isArray(s.artists) ? s.artists : []),
      ...(s.artist ? s.artist.split(/[,;&/]|\bfeat\.?\b|\bft\.?\b/i) : []),
    ];
    const seenForSong = new Set<string>();
    for (const rawName of rawNames) {
      const display = rawName.trim();
      const norm = normalizeArtistName(display);
      if (!norm || norm === "unknown" || norm === "various artists" || seenForSong.has(norm)) continue;
      if (/^(t-series|saregama|sony music|zee music|tips|shemaroo|unknown)/i.test(display)) continue;
      seenForSong.add(norm);

      const curated = registerCuratedMeta.get(norm);
      const isDevTrack = entry.profile.moodTags.includes("devotional");
      const modeTags = new Set<string>(curated?.modeTags || []);
      if (isDevTrack) modeTags.add("Devotional");
      if (entry.profile.moodTags.includes("romantic")) modeTags.add("Romantic");
      if (
        entry.profile.moodTags.includes("party") ||
        entry.profile.moodTags.includes("dance") ||
        entry.profile.energyTier === "high"
      ) {
        modeTags.add("Party");
        modeTags.add("Wedding");
        modeTags.add("Workout");
      }
      if (entry.profile.moodTags.includes("chill") || entry.profile.energyTier === "calm") modeTags.add("Chill");
      if (entry.profile.musicalEra === "Retro" || entry.profile.musicalEra === "1990s") modeTags.add("Retro");

      const existing = map.get(norm);
      if (existing) {
        existing.trackCount += 1;
        existing.playableCount += 1;
        if (s.genre && !existing.genres.includes(s.genre)) existing.genres.push(s.genre);
        for (const mt of modeTags) if (!existing.modeTags.includes(mt)) existing.modeTags.push(mt);
      } else {
        const displayName = curated?.name || canonicalizeArtistName(display) || display;
        const portrait = getVerifiedArtistPortrait(displayName);
        map.set(norm, {
          id: `dj-artist:${norm.replace(/\s+/g, "-")}`,
          name: displayName,
          normalizedName: norm,
          trackCount: 1,
          playableCount: 1,
          genres: s.genre ? [s.genre] : ["Bollywood"],
          coverUrl: portrait.profileImage,
          profileImage: portrait.profileImage,
          imageVerificationStatus: portrait.imageVerificationStatus,
          imageSource: portrait.imageSource,
          cropPosition: portrait.cropPosition,
          isDevotional: Boolean(curated?.isDevotional),
          isCurated: Boolean(curated),
          modeTags: Array.from(modeTags),
        });
      }
    }
  }

  for (const ba of bhaktiArtists) {
    const norm = normalizeArtistName(ba.name);
    if (!norm) continue;
    const curated = registerCuratedMeta.get(norm);
    const existing = map.get(norm);
    if (existing) {
      existing.trackCount += ba.trackCount;
      existing.playableCount += ba.playableCount;
      existing.isDevotional = true;
      if (!existing.modeTags.includes("Devotional")) existing.modeTags.push("Devotional");
      if (!existing.genres.includes("Devotional")) existing.genres.push("Devotional");
    } else {
      const displayName = curated?.name || ba.name;
      const portrait = getVerifiedArtistPortrait(displayName);
      map.set(norm, {
        id: `dj-artist:${norm.replace(/\s+/g, "-")}`,
        name: displayName,
        normalizedName: norm,
        trackCount: ba.trackCount,
        playableCount: ba.playableCount,
        genres: ["Devotional"],
        coverUrl: portrait.profileImage,
        profileImage: portrait.profileImage,
        imageVerificationStatus: portrait.imageVerificationStatus,
        imageSource: portrait.imageSource,
        cropPosition: portrait.cropPosition,
        isDevotional: true,
        isCurated: Boolean(curated || ba.isFeaturedMaster),
        modeTags: Array.from(new Set(["Devotional", ...(curated?.modeTags || [])])),
      });
    }
  }

  for (const c of CURATED_DJ_ARTISTS) {
    const norm = normalizeArtistName(c.name);
    if (!map.has(norm)) {
      const portrait = getVerifiedArtistPortrait(c.name);
      map.set(norm, {
        id: `dj-artist:${norm.replace(/\s+/g, "-")}`,
        name: c.name,
        normalizedName: norm,
        trackCount: 0,
        playableCount: 0,
        genres: c.isDevotional ? ["Devotional"] : ["Bollywood"],
        coverUrl: portrait.profileImage,
        profileImage: portrait.profileImage,
        imageVerificationStatus: portrait.imageVerificationStatus,
        imageSource: portrait.imageSource,
        cropPosition: portrait.cropPosition,
        isDevotional: Boolean(c.isDevotional),
        isCurated: true,
        modeTags: c.modeTags,
      });
    }
  }

  let items = Array.from(map.values()).filter((a) => a.playableCount > 0 || a.isCurated);

  if (needle) {
    items = items.filter(
      (a) =>
        a.name.toLowerCase().includes(needle) ||
        a.genres.some((g) => g.toLowerCase().includes(needle))
    );
  }

  const modeKey = options?.mode?.trim() || "";
  items.sort((a, b) => {
    const aMode = modeKey && a.modeTags.some((m) => m.toLowerCase() === modeKey.toLowerCase()) ? 1 : 0;
    const bMode = modeKey && b.modeTags.some((m) => m.toLowerCase() === modeKey.toLowerCase()) ? 1 : 0;
    if (aMode !== bMode) return bMode - aMode;
    if (a.isCurated !== b.isCurated) return a.isCurated ? -1 : 1;
    return b.playableCount - a.playableCount || a.name.localeCompare(b.name);
  });

  const result = items.slice(0, limit);
  djArtistsCache.set(cacheKey, { data: result, expiresAt: Date.now() + DJ_ARTISTS_CACHE_TTL_MS });
  return result;
}

interface PhaseTarget {
  label: string;
  energy: EnergyTier;
  moods: string[];
  genres: string[];
  eraFilter?: MusicalEra;
  decadeRange?: [number, number];
  duetPreference?: boolean;
  bhaktiCategory?: string;
  isStepDown?: boolean;
}

function getPhaseTargetForStep(
  modeRaw: string,
  phaseRaw: string,
  stepRatio: number
): PhaseTarget {
  const mode = modeRaw.trim().toLowerCase();
  const phase = phaseRaw.trim().toLowerCase();

  if (mode.includes("wedding")) {
    if (phase.includes("complete")) {
      if (stepRatio < 0.2) {
        return {
          label: "Initial Phase",
          energy: "calm",
          moods: ["romantic", "chill", "bollywood"],
          genres: ["romantic", "bollywood"],
        };
      }
      if (stepRatio < 0.4) {
        return {
          label: "Warm-up Phase",
          energy: "medium",
          moods: ["romantic", "bollywood", "punjabi"],
          genres: ["bollywood", "punjabi", "romantic"],
        };
      }
      if (stepRatio < 0.7) {
        return {
          label: "Dance Floor Bangers",
          energy: "high",
          moods: ["party", "dance", "punjabi"],
          genres: ["party bollywood", "dance bollywood", "punjabi"],
        };
      }
      if (stepRatio < 0.88) {
        return {
          label: "Peak Party",
          energy: "high",
          moods: ["party", "dance", "punjabi"],
          genres: ["party bollywood", "dance bollywood", "punjabi"],
        };
      }
      return {
        label: "Closing Phase",
        energy: "medium",
        moods: ["romantic", "bollywood", "classic"],
        genres: ["bollywood", "romantic", "90s bollywood"],
        isStepDown: true,
      };
    }
    if (phase.includes("initial")) {
      return {
        label: "Initial Phase",
        energy: "calm",
        moods: ["romantic", "chill", "bollywood"],
        genres: ["romantic", "bollywood", "indie hindi"],
      };
    }
    if (phase.includes("warm")) {
      return {
        label: "Warm-up Phase",
        energy: "medium",
        moods: ["romantic", "bollywood", "punjabi"],
        genres: ["bollywood", "punjabi", "romantic"],
      };
    }
    if (phase.includes("peak")) {
      return {
        label: "Peak Party",
        energy: "high",
        moods: ["party", "dance", "punjabi"],
        genres: ["party bollywood", "dance bollywood", "punjabi"],
      };
    }
    if (phase.includes("closing")) {
      return {
        label: "Closing Phase",
        energy: "medium",
        moods: ["romantic", "bollywood", "classic"],
        genres: ["bollywood", "romantic", "90s bollywood"],
        isStepDown: true,
      };
    }
    return {
      label: "Dance Floor Bangers",
      energy: "high",
      moods: ["party", "dance", "punjabi"],
      genres: ["party bollywood", "dance bollywood", "punjabi"],
    };
  }

  if (mode.includes("party")) {
    if (phase.includes("complete")) {
      if (stepRatio < 0.25) {
        return {
          label: "Warm-up",
          energy: "medium",
          moods: ["bollywood", "punjabi", "romantic"],
          genres: ["bollywood", "punjabi"],
        };
      }
      if (stepRatio < 0.55) {
        return {
          label: "Build-up",
          energy: "high",
          moods: ["party", "dance", "punjabi"],
          genres: ["party bollywood", "punjabi", "dance bollywood"],
        };
      }
      if (stepRatio < 0.85) {
        return {
          label: "Peak Energy",
          energy: "high",
          moods: ["party", "dance", "punjabi"],
          genres: ["party bollywood", "dance bollywood", "punjabi"],
        };
      }
      return {
        label: "After Party",
        energy: "calm",
        moods: ["chill", "romantic", "bollywood"],
        genres: ["indie hindi", "lofi", "romantic", "bollywood"],
        isStepDown: true,
      };
    }
    if (phase.includes("warm")) {
      return {
        label: "Warm-up",
        energy: "medium",
        moods: ["bollywood", "punjabi"],
        genres: ["bollywood", "punjabi", "dance bollywood"],
      };
    }
    if (phase.includes("build")) {
      return {
        label: "Build-up",
        energy: "high",
        moods: ["party", "dance", "punjabi"],
        genres: ["party bollywood", "punjabi", "dance bollywood"],
      };
    }
    if (phase.includes("after")) {
      return {
        label: "After Party",
        energy: "calm",
        moods: ["chill", "romantic", "bollywood"],
        genres: ["indie hindi", "lofi", "romantic"],
        isStepDown: true,
      };
    }
    return {
      label: "Peak Energy",
      energy: "high",
      moods: ["party", "dance", "punjabi"],
      genres: ["party bollywood", "dance bollywood", "punjabi"],
    };
  }

  if (mode.includes("romantic")) {
    if (phase.includes("duet")) {
      return {
        label: "Romantic Duets",
        energy: "medium",
        moods: ["romantic", "bollywood", "90s"],
        genres: ["romantic", "bollywood", "90s bollywood"],
        duetPreference: true,
      };
    }
    if (phase.includes("soft")) {
      return {
        label: "Soft Romantic",
        energy: "calm",
        moods: ["romantic", "chill"],
        genres: ["romantic", "indie hindi", "bollywood"],
      };
    }
    return {
      label: "Bollywood Love Songs",
      energy: "medium",
      moods: ["romantic", "bollywood"],
      genres: ["romantic", "bollywood", "90s bollywood"],
    };
  }

  if (mode.includes("retro")) {
    if (phase.includes("70")) {
      return {
        label: "70s Classics",
        energy: "medium",
        moods: ["retro", "classic"],
        genres: ["retro bollywood"],
        eraFilter: "Retro",
        decadeRange: [1960, 1979],
      };
    }
    if (phase.includes("80")) {
      return {
        label: "80s Golden Hits",
        energy: "medium",
        moods: ["retro", "classic"],
        genres: ["retro bollywood"],
        eraFilter: "Retro",
        decadeRange: [1980, 1989],
      };
    }
    if (phase.includes("90")) {
      return {
        label: "90s Bollywood",
        energy: "medium",
        moods: ["90s", "romantic", "retro"],
        genres: ["90s bollywood", "romantic"],
        eraFilter: "1990s",
        decadeRange: [1990, 1999],
      };
    }
    return {
      label: "Evergreen Classics",
      energy: "medium",
      moods: ["retro", "classic", "90s"],
      genres: ["retro bollywood", "90s bollywood"],
      eraFilter: "Retro",
    };
  }

  if (mode.includes("devotional")) {
    if (phase.includes("kirtan")) {
      return {
        label: "Kirtan",
        energy: "medium",
        moods: ["devotional"],
        genres: ["devotional", "bhajans"],
        bhaktiCategory: "live-kirtans-satsang",
      };
    }
    if (phase.includes("aarti")) {
      return {
        label: "Aarti",
        energy: "medium",
        moods: ["devotional"],
        genres: ["devotional", "bhajans"],
        bhaktiCategory: "aarti-and-mantras",
      };
    }
    if (phase.includes("morning")) {
      return {
        label: "Morning Bhajans",
        energy: "calm",
        moods: ["devotional", "chill"],
        genres: ["devotional", "bhajans"],
        bhaktiCategory: "morning-bhajans",
      };
    }
    return {
      label: "Peaceful Bhakti",
      energy: "calm",
      moods: ["devotional", "chill"],
      genres: ["devotional", "bhajans"],
    };
  }

  if (mode.includes("workout")) {
    if (phase.includes("warm")) {
      return {
        label: "Warm-up",
        energy: "medium",
        moods: ["punjabi", "bollywood", "party"],
        genres: ["punjabi", "bollywood"],
      };
    }
    if (phase.includes("cool")) {
      return {
        label: "Cool Down",
        energy: "calm",
        moods: ["chill", "romantic"],
        genres: ["indie hindi", "lofi", "romantic"],
        isStepDown: true,
      };
    }
    return {
      label: "High Intensity",
      energy: "high",
      moods: ["party", "dance", "punjabi"],
      genres: ["party bollywood", "dance bollywood", "punjabi"],
    };
  }

  if (phase.includes("sufi")) {
    return {
      label: "Sufi & Indie Calm",
      energy: "calm",
      moods: ["chill", "romantic"],
      genres: ["indie hindi", "bollywood", "romantic"],
    };
  }
  if (phase.includes("rain")) {
    return {
      label: "Rainy Drive",
      energy: "medium",
      moods: ["chill", "romantic", "sad"],
      genres: ["romantic", "sad bollywood", "indie hindi"],
    };
  }
  return {
    label: "Late-Night Acoustic",
    energy: "calm",
    moods: ["chill", "romantic"],
    genres: ["lofi", "indie hindi", "romantic"],
  };
}

function toEnergyLabel(tier: EnergyTier): "Calm" | "Groove" | "High Energy" {
  if (tier === "high") return "High Energy";
  if (tier === "calm") return "Calm";
  return "Groove";
}

function energyLabelFromScore(score: number): "Calm" | "Groove" | "High Energy" {
  if (score >= 70) return "High Energy";
  if (score <= 44) return "Calm";
  return "Groove";
}

function buildAgentMessageForTrack(
  prevProfile: TrackContextProfile | null,
  candProfile: TrackContextProfile,
  candSong: SongDTO,
  phase: PhaseTarget,
  activeSectionLabel: string,
  startSec: number,
  endSec: number,
  skippedCount: number,
  selectedArtists: string[] = []
): string {
  const span = `${Math.floor(startSec / 60)}:${String(startSec % 60).padStart(2, "0")}–${Math.floor(
    endSec / 60
  )}:${String(endSec % 60).padStart(2, "0")}`;

  if (selectedArtists.length > 0 && !prevProfile) {
    const heroArtist = candSong.singer || candSong.artist || selectedArtists[0];
    return `Keeping the ${heroArtist} vibe · Cueing ${activeSectionLabel} (${span}).`;
  }
  if (!prevProfile) {
    return `Cueing ${activeSectionLabel} (${span}) on ${candSong.title} for ${phase.label}.`;
  }
  if (skippedCount > 0 && phase.energy === "high") {
    return `Adapted after skips · Preparing ${activeSectionLabel} (${span}) for ${phase.label}.`;
  }
  if (/antara|mukhda|chorus|hook|drop|rap/i.test(activeSectionLabel)) {
    return `Preparing the next ${activeSectionLabel} (${span}) on ${candSong.title}.`;
  }
  if (shareSimilarityCluster(prevProfile.primarySinger, candProfile.primarySinger)) {
    return `Keeping the ${candSong.singer || candSong.artist} groove · Smooth handoff at ${span}.`;
  }
  return `Matching the current Bollywood groove · ${candSong.title} (${span}).`;
}

async function generateDevotionalSession(req: DjSessionRequest): Promise<DjSessionResponse> {
  const started = performance.now();
  const count = Math.min(Math.max(1, Number(req.trackCount) || 12), 24);
  const transitionPreset: TransitionPreset = req.transitionPreset || "normal";
  const transitionSec = getTransitionSeconds(transitionPreset);
  const avoidTuneEnabled =
    typeof req.avoidTuneEnabled === "boolean"
      ? req.avoidTuneEnabled
      : req.playBestSection !== false;
  const avoidStartingEnabled =
    typeof req.avoidStartingEnabled === "boolean"
      ? req.avoidStartingEnabled
      : req.playBestSection !== false;
  const playBestSection = avoidTuneEnabled || avoidStartingEnabled;
  const selectedArtists = (req.selectedArtists || []).map((s) => s.trim()).filter(Boolean);
  const selectedArtistSet = buildSelectedArtistSet(selectedArtists);
  const strictArtistsOnly = Boolean(req.strictArtistsOnly && selectedArtistSet.size > 0);
  const phaseTarget = getPhaseTargetForStep("Devotional", req.phase || "Peaceful Bhakti", 0.5);

  const excludeIds = new Set<string>(req.excludeIds || []);
  const skippedIds = new Set(
    (req.skippedTracks || []).map((s) => s.id).filter((id): id is string => Boolean(id))
  );
  const skippedSingers = new Set(
    (req.skippedTracks || [])
      .map((s) => (s.artist ? normalizeArtistName(s.artist) : ""))
      .filter(Boolean)
  );

  const primaryRes = queryBhaktiSongs({
    category: phaseTarget.bhaktiCategory,
    q: req.mood?.trim() || undefined,
    playableOnly: true,
    sort: "popular",
    page: 1,
    limit: 200,
  });

  const broad = queryBhaktiSongs({
    playableOnly: true,
    sort: "popular",
    page: 1,
    limit: 250,
  });

  const secondaryRes = getBhaktiRecommendations({
    currentTrack: req.currentTrack,
    mood: req.mood?.trim() || phaseTarget.label,
    excludeIds: Array.from(new Set([...excludeIds, ...skippedIds])),
    limit: 40,
  });

  // Parallel per-artist pool retrieval & playable count validation
  const selectedArtistItems = selectedArtists.map((display) => ({
    display,
    norm: normalizeArtistName(display),
  }));
  const selectedNormKeys = selectedArtistItems.map((a) => a.norm).filter(Boolean);

  const artistPoolResults = await Promise.all(
    selectedArtistItems.map(async (item) => {
      const qRes = queryBhaktiSongs({
        singer: item.display,
        playableOnly: true,
        sort: "popular",
        page: 1,
        limit: 120,
      }).songs;
      return { item, songs: qRes };
    })
  );

  const artistSpecificSongs = artistPoolResults.flatMap((r) => r.songs);
  const fullSnapshot = getAllBhaktiSongsSnapshot();

  const poolMap = new Map<string, SongDTO>();
  for (const s of [
    ...artistSpecificSongs,
    ...primaryRes.songs,
    ...secondaryRes.tracks,
    ...broad.songs,
    ...fullSnapshot,
  ]) {
    if (!s.fullPlaybackAvailable) continue;
    if (excludeIds.has(s.id) || skippedIds.has(s.id)) continue;
    if (!poolMap.has(s.id)) poolMap.set(s.id, s);
  }

  let rawCandidates = Array.from(poolMap.values());
  if (selectedArtistSet.size > 0 && strictArtistsOnly) {
    rawCandidates = rawCandidates.filter((s) =>
      matchesSelectedArtists(inferProfile(s), selectedArtistSet)
    );
  }

  const lockedMap = new Map<number, SongDTO>();
  for (const item of req.lockedTracks || []) {
    if (item?.song?.fullPlaybackAvailable && item.index >= 0 && item.index < count) {
      lockedMap.set(item.index, item.song);
      excludeIds.add(item.song.id);
    }
  }

  const rawPicked: Array<{ song: SongDTO; isLocked: boolean; compat: number }> = [];
  const usedIds = new Set<string>(Array.from(lockedMap.values()).map((s) => s.id));
  const selectedPickedCounts = new Map<string, number>();
  const singerCounts = new Map<string, number>();
  for (const k of selectedNormKeys) selectedPickedCounts.set(k, 0);

  let lastSinger = "";
  let prev2Singer = "";

  const candidateProfiles = new Map<string, TrackContextProfile>();
  for (const s of rawCandidates) {
    candidateProfiles.set(s.id, inferProfile(s));
  }

  const availabilityByNorm = new Map<string, number>();
  for (const item of selectedArtistItems) {
    const cnt = rawCandidates.filter((s) => {
      const p = candidateProfiles.get(s.id)!;
      return matchesSelectedArtists(p, new Set([item.norm]));
    }).length;
    availabilityByNorm.set(item.norm, cnt);
  }

  for (let i = 0; i < count; i++) {
    const locked = lockedMap.get(i);
    if (locked) {
      const lp = inferProfile(locked);
      rawPicked.push({ song: locked, isLocked: true, compat: locked.compatibilityScore || 95 });
      prev2Singer = lastSinger;
      lastSinger = lp.primarySinger;
      singerCounts.set(lp.primarySinger, (singerCounts.get(lp.primarySinger) || 0) + 1);
      for (const mk of getMatchedSelectedArtistKeys(lp, selectedNormKeys)) {
        selectedPickedCounts.set(mk, (selectedPickedCounts.get(mk) || 0) + 1);
      }
      continue;
    }

    let minSelCount = Infinity;
    const activeSelArtists = new Set<string>();
    if (selectedNormKeys.length > 0) {
      for (const cand of rawCandidates) {
        if (usedIds.has(cand.id)) continue;
        const p = candidateProfiles.get(cand.id)!;
        for (const mk of getMatchedSelectedArtistKeys(p, selectedNormKeys)) {
          activeSelArtists.add(mk);
        }
      }
      for (const mk of activeSelArtists) {
        minSelCount = Math.min(minSelCount, selectedPickedCounts.get(mk) || 0);
      }
    }

    let bestCand: SongDTO | undefined;
    let bestScore = -Infinity;
    const hasAlternativeNonRepeat = rawCandidates.some((c) => {
      if (usedIds.has(c.id)) return false;
      const p = candidateProfiles.get(c.id)!;
      return p.primarySinger !== lastSinger;
    });

    for (const cand of rawCandidates) {
      if (usedIds.has(cand.id)) continue;
      const p = candidateProfiles.get(cand.id)!;
      let score = 0;

      // Hard guard against 3+ consecutive same-singer whenever alternatives exist
      if (p.primarySinger !== "unknown" && p.primarySinger === lastSinger) {
        if (prev2Singer === lastSinger && hasAlternativeNonRepeat) continue;
        if (hasAlternativeNonRepeat) score -= 2.2;
      }

      const matchedSel = getMatchedSelectedArtistKeys(p, selectedNormKeys);
      if (matchedSel.length > 0) {
        score += 1.2;
        if (selectedNormKeys.length > 1 && Number.isFinite(minSelCount)) {
          const bestKeyCount = Math.min(...matchedSel.map((k) => selectedPickedCounts.get(k) || 0));
          if (bestKeyCount === minSelCount) score += 1.65;
          else score -= (bestKeyCount - minSelCount) * 0.95;
        }
      }

      const sCnt = singerCounts.get(p.primarySinger) || 0;
      if (sCnt >= 2) score -= 0.35 * sCnt;
      if (skippedSingers.has(p.primarySinger)) score -= 0.8;
      if (p.moodTags.includes("devotional")) score += 0.25;
      score += Math.random() * 0.14;

      if (score > bestScore) {
        bestScore = score;
        bestCand = cand;
      }
    }

    if (!bestCand) bestCand = rawCandidates.find((c) => !usedIds.has(c.id));
    if (!bestCand) break;

    usedIds.add(bestCand.id);
    const bp = candidateProfiles.get(bestCand.id) || inferProfile(bestCand);
    prev2Singer = lastSinger;
    lastSinger = bp.primarySinger;
    singerCounts.set(bp.primarySinger, (singerCounts.get(bp.primarySinger) || 0) + 1);
    for (const mk of getMatchedSelectedArtistKeys(bp, selectedNormKeys)) {
      selectedPickedCounts.set(mk, (selectedPickedCounts.get(mk) || 0) + 1);
    }

    rawPicked.push({
      song: bestCand,
      isLocked: false,
      compat: Math.max(84, 96 - Math.min(10, i)),
    });
  }

  const artistAvailability: DjArtistAvailabilityItem[] = selectedArtistItems.map((item) => ({
    artist: item.display,
    normalizedName: item.norm,
    playableCount: availabilityByNorm.get(item.norm) || 0,
    queuedCount: selectedPickedCounts.get(item.norm) || 0,
  }));

  const artistDistribution: Record<string, number> = {};
  for (const item of rawPicked) {
    const label = (item.song.singer || item.song.artist || "Unknown").split(",")[0].trim();
    artistDistribution[label] = (artistDistribution[label] || 0) + 1;
  }

  const missingArtists = artistAvailability.filter((a) => a.playableCount === 0).map((a) => a.artist);
  let limitationNotice: string | undefined;
  if (strictArtistsOnly) {
    if (rawPicked.length === 0) {
      limitationNotice = `No playable devotional bhajans were found for ${selectedArtists.join(", ")}. Disable "Selected Artists Only" or pick another Devotional singer such as Indresh Upadhyay, Anup Jalota, or Jaya Kishori.`;
    } else if (missingArtists.length > 0) {
      limitationNotice = `No playable devotional bhajans were found for ${missingArtists.join(", ")}; queued ${rawPicked.length} tracks from remaining selected singers.`;
    } else if (rawPicked.length < 6) {
      limitationNotice = `Strict artist mode queued all ${rawPicked.length} verified devotional tracks featuring ${selectedArtists.join(", ")} in OVARA Bhakti.`;
    }
  } else if (missingArtists.length > 0) {
    limitationNotice = `No playable devotional bhajans were found for ${missingArtists.join(", ")}; balanced queue using remaining selected and compatible devotional singers.`;
  }

  const analyses = await analyzeBatchForDjQueue(
    rawPicked.map((p) => p.song),
    { timeBudgetMs: 240, maxLiveLookups: 3 }
  );
  const tracks: SongDTO[] = [];

  for (let i = 0; i < rawPicked.length; i++) {
    const item = rawPicked[i];
    const song = item.song;
    const analysis = analyses.get(song.id) || buildFastMetadataAnalysis(song);
    const prevSongEnriched = i > 0 ? tracks[i - 1] : null;
    const prevAnalysis = prevSongEnriched
      ? analyses.get(prevSongEnriched.id) || buildFastMetadataAnalysis(prevSongEnriched)
      : null;

    const win = selectOptimalSectionWindow({
      song,
      analysis,
      prevSong: prevSongEnriched,
      prevAnalysis,
      mode: "Devotional",
      phaseLabel: phaseTarget.label,
      trackIndex: i,
      totalTracks: rawPicked.length,
      transitionPreset,
      transitionIntensity: req.transitionIntensity,
      manualCrossfadeSec: req.crossfadeDurationSec ?? null,
      playBestSection,
      avoidTuneEnabled,
      avoidStartingEnabled,
    });

    tracks.push({
      ...song,
      bpm: analysis.bpm ?? undefined,
      estimatedTempoBpm: analysis.estimatedTempoBpm,
      bpmSource: analysis.bpmSource,
      bpmConfidence: analysis.bpmConfidence,
      tempoStability: analysis.tempoStability,
      musicalKey: analysis.musicalKey ?? undefined,
      camelotKey: analysis.camelotKey ?? undefined,
      energyScore: analysis.energyScore,
      danceabilityScore: analysis.danceabilityScore,
      dynamicRangeScore: analysis.dynamicRangeScore,
      percussionProfile: analysis.percussionProfile,
      isLiveRecording: analysis.isLiveRecording,
      styleCluster: analysis.styleCluster,
      djPhase: phaseTarget.label,
      energyLabel: phaseTarget.energy === "medium" ? "Groove" : "Calm",
      compatibilityScore: item.compat,
      selectedStartSec: win.selectedStartSec,
      selectedEndSec: win.selectedEndSec,
      recommendedDurationSec: win.recommendedDurationSec,
      recommendedTransitionSec: win.selectedEndSec,
      activeSectionLabel: win.activeSectionLabel,
      activeSectionType: win.activeSectionType,
      activeSectionConfidence: win.activeSectionConfidence,
      activeSectionConfidenceScore: win.activeSectionConfidenceScore,
      overallConfidenceScore: analysis.overallConfidenceScore,
      analysisStatus: analysis.analysisStatus,
      analysisProvenance: analysis.analysisProvenance,
      waveformPeaks: analysis.waveformPeaks,
      vocalActivityCurve: analysis.vocalActivityCurve,
      beatGridSec: analysis.beatGridSec,
      phraseBoundariesSec: analysis.phraseBoundariesSec,
      transitionType: win.transitionType,
      transitionDurationSec: win.transitionDurationSec,
      transitionPlan: win.transitionPlan,
      avoidSegments: win.avoidSegments,
      sections: analysis.sections,
      verifiedStructure: analysis.confidence !== "estimated_unverified",
      transitionNote: win.transitionNote,
      aiReason: win.aiReason,
      agentMessage: item.isLocked
        ? `Locked devotional track preserved in ${phaseTarget.label}.`
        : i === 0
          ? `Keeping the ${song.singer || song.artist} bhakti serenity · Opening ${song.title}.`
          : `Maintaining serene ${phaseTarget.label} flow with ${song.singer || song.artist}.`,
    });
  }

  return {
    sessionId: `dj-${Date.now()}`,
    mode: "Devotional",
    phase: phaseTarget.label,
    selectedArtists,
    strictArtistsOnly,
    artistAvailability: artistAvailability.length > 0 ? artistAvailability : undefined,
    artistDistribution,
    limitationNotice,
    transitionPreset,
    transitionIntensity: req.transitionIntensity,
    transitionDurationSec: transitionSec,
    playBestSection,
    avoidTuneEnabled,
    avoidStartingEnabled,
    title:
      selectedArtists.length > 0
        ? `Devotional · ${selectedArtists.slice(0, 2).join(" & ")}${selectedArtists.length > 2 ? ` +${selectedArtists.length - 2}` : ""}`
        : `${phaseTarget.label} · Sacred DJ Session`,
    summary: `Verified devotional hymns and bhajans only — zero party/pop interruptions.`,
    energyArc: `${phaseTarget.label} · Continuous Sacred Flow`,
    agentMessage:
      limitationNotice ||
      tracks[0]?.agentMessage ||
      `Prepared ${tracks.length} verified devotional tracks.`,
    tracks,
    validatedCount: tracks.length,
    verifiedStructureCount: tracks.filter((t) => t.verifiedStructure).length,
    latencyMs: Math.max(1, Math.round((performance.now() - started) * 10) / 10),
    generatedAt: new Date().toISOString(),
  };
}

export async function generateDjSessionPlan(
  req: DjSessionRequest
): Promise<DjSessionResponse> {
  const started = performance.now();
  const modeNorm = (req.mode || "Party").trim();
  const modeLower = modeNorm.toLowerCase();
  if (modeLower.includes("devotional")) {
    return generateDevotionalSession(req);
  }

  const selectedArtists = (req.selectedArtists || []).map((s) => s.trim()).filter(Boolean);
  const selectedArtistSet = buildSelectedArtistSet(selectedArtists);
  const strictArtistsOnly = Boolean(req.strictArtistsOnly && selectedArtistSet.size > 0);
  const retroDecade = (req.retroDecade || "").trim().toLowerCase();

  const transitionPreset: TransitionPreset = req.transitionPreset || "normal";
  const transitionDurationSec = getTransitionSeconds(transitionPreset);
  const avoidTuneEnabled =
    typeof req.avoidTuneEnabled === "boolean"
      ? req.avoidTuneEnabled
      : req.playBestSection !== false;
  const avoidStartingEnabled =
    typeof req.avoidStartingEnabled === "boolean"
      ? req.avoidStartingEnabled
      : req.playBestSection !== false;
  const playBestSection = avoidTuneEnabled || avoidStartingEnabled;

  const indexes = warmRecommendationIndexes();
  const count = Math.min(Math.max(1, Number(req.trackCount) || 12), 24);
  const effectivePhaseRaw =
    (req.phase || "").trim() ||
    (modeLower.includes("retro") && retroDecade && retroDecade !== "all"
      ? retroDecade === "70s"
        ? "70s Classics"
        : retroDecade === "80s"
          ? "80s Golden Hits"
          : "90s Bollywood"
      : "");
  const eventType = (req.eventType || "").trim() || undefined;
  const moodPrompt = (req.mood || "").trim();
  const promptTokens = `${moodPrompt} ${eventType || ""}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);

  const excludeIds = new Set<string>(req.excludeIds || []);
  const excludeNormKeys = new Set<string>();
  for (const t of req.excludeTitles || []) {
    if (t?.trim()) excludeNormKeys.add(buildNormalizedKey(t, ""));
  }

  const skippedIds = new Set<string>();
  const skippedSingers = new Set<string>();
  const skippedGenres = new Set<string>();
  const skippedEras = new Set<string>();

  for (const sk of req.skippedTracks || []) {
    if (sk.id) skippedIds.add(sk.id);
    if (sk.artist) skippedSingers.add(normalizeArtistName(sk.artist.split(/[,&]/)[0] || sk.artist));
    if (sk.genre) skippedGenres.add(sk.genre.toLowerCase().trim());
    if (sk.releaseYear && /^\d{4}$/.test(sk.releaseYear)) {
      const y = Number(sk.releaseYear);
      skippedEras.add(y < 1990 ? "Retro" : `${Math.floor(y / 10) * 10}s`);
    }
  }

  let playablePool = indexes.all.filter(
    (entry) =>
      entry.song.fullPlaybackAvailable &&
      !excludeIds.has(entry.normId) &&
      !skippedIds.has(entry.normId) &&
      !excludeNormKeys.has(entry.normKey)
  );

  // Never leak devotional bhajans or unrequested English tracks into Bollywood mode sets
  const promptWantsEnglish = promptTokens.some((t) =>
    ["english", "hollywood", "edm", "pop", "rock"].includes(t)
  );
  playablePool = playablePool.filter((entry) => {
    if (entry.profile.moodTags.includes("devotional")) return false;
    if (!promptWantsEnglish && !entry.profile.isBollywoodHindi) return false;
    return true;
  });

  if (strictArtistsOnly) {
    playablePool = playablePool.filter((entry) =>
      matchesSelectedArtists(entry.profile, selectedArtistSet)
    );
  }

  // 1. Parallel Candidate Pool Retrieval for EVERY Selected Artist
  const selectedArtistItems = selectedArtists.map((display) => ({
    display,
    norm: normalizeArtistName(display),
  }));
  const selectedNormKeys = selectedArtistItems.map((a) => a.norm).filter(Boolean);

  const isModeAllowedEntry = (cand: (typeof playablePool)[number]): boolean => {
    if (strictArtistsOnly) return true;
    const p = cand.profile;
    const candCluster = getFastAnalysis(cand.song).styleCluster;
    if (modeLower.includes("party") || modeLower.includes("workout")) {
      if (candCluster === "emotional_sad") return false;
    }
    if (modeLower.includes("romantic")) {
      if (candCluster === "rap_hiphop" || candCluster === "punjabi_party") return false;
    }
    if (modeLower.includes("chill")) {
      if (
        candCluster === "rap_hiphop" ||
        candCluster === "punjabi_party" ||
        candCluster === "bollywood_dance"
      ) {
        return false;
      }
    }
    if (modeLower.includes("retro")) {
      const yr = Number(p.releaseYear) || p.decade || 2015;
      if (retroDecade === "70s" && (yr < 1955 || yr > 1981)) return false;
      if (retroDecade === "80s" && (yr < 1978 || yr > 1991)) return false;
      if (retroDecade === "90s" && (yr < 1989 || yr > 2001)) return false;
      if (
        (!retroDecade || retroDecade === "all") &&
        p.musicalEra !== "Retro" &&
        p.musicalEra !== "1990s" &&
        yr > 2002
      ) {
        return false;
      }
    }
    return true;
  };

  // Memoize fast metadata/cached analysis once per candidate during sequencing (< 10ms)
  const fastAnalysisMap = new Map<string, DJTrackAnalysis>();
  const getFastAnalysis = (song: Partial<SongDTO>): DJTrackAnalysis => {
    const id = song.id || `tmp:${song.title || "x"}`;
    let hit = fastAnalysisMap.get(id);
    if (!hit) {
      hit = buildFastMetadataAnalysis(song);
      fastAnalysisMap.set(id, hit);
    }
    return hit;
  };

  // Build explicit validated pools per selected artist concurrently
  const perArtistPools = await Promise.all(
    selectedArtistItems.map(async (item) => {
      const selSet = new Set([item.norm]);
      const matchingAll = playablePool.filter((entry) => matchesSelectedArtists(entry.profile, selSet));
      const matchingMode = matchingAll.filter(isModeAllowedEntry);
      return {
        artist: item.display,
        normalizedName: item.norm,
        totalPlayableCount: matchingAll.length,
        modeEligiblePool: matchingMode.length > 0 ? matchingMode : matchingAll,
      };
    })
  );

  const artistPoolMap = new Map<string, (typeof playablePool)[number][]>();
  for (const poolRes of perArtistPools) {
    artistPoolMap.set(poolRes.normalizedName, poolRes.modeEligiblePool);
  }

  // Fast bounded candidate subset so multi-slot compatibility scoring completes in < 35ms
  const candidatePool =
    selectedNormKeys.length > 0
      ? (() => {
          const pickedIds = new Set<string>();
          const combined: (typeof playablePool)[number][] = [];
          for (const poolRes of perArtistPools) {
            for (const entry of poolRes.modeEligiblePool) {
              if (!pickedIds.has(entry.normId)) {
                pickedIds.add(entry.normId);
                combined.push(entry);
              }
            }
          }
          if (!strictArtistsOnly) {
            let extra = 0;
            for (const entry of playablePool) {
              if (extra >= 120) break;
              if (!pickedIds.has(entry.normId) && isModeAllowedEntry(entry)) {
                pickedIds.add(entry.normId);
                combined.push(entry);
                extra += 1;
              }
            }
          }
          return combined;
        })()
      : playablePool.length > 260
        ? [
            ...playablePool.filter(isModeAllowedEntry).slice(0, 220),
            ...playablePool.filter((e) => !isModeAllowedEntry(e)).slice(0, 40),
          ]
        : playablePool;

  const lockedMap = new Map<number, SongDTO>();
  for (const item of req.lockedTracks || []) {
    if (item?.song?.fullPlaybackAvailable && item.index >= 0 && item.index < count) {
      lockedMap.set(item.index, item.song);
    }
  }

  const chosenIds = new Set<string>(Array.from(lockedMap.values()).map((s) => s.id));
  const chosenKeys = new Set<string>(
    Array.from(lockedMap.values()).map((s) => buildNormalizedKey(s.title, s.artist))
  );
  const singerCounts = new Map<string, number>();
  const selectedArtistPickedCounts = new Map<string, number>();
  for (const k of selectedNormKeys) selectedArtistPickedCounts.set(k, 0);

  let prevSong: Partial<SongDTO> | null = req.currentTrack?.title ? req.currentTrack : null;
  let prevProfile: TrackContextProfile | null = req.currentTrack?.title
    ? inferProfile(req.currentTrack)
    : null;
  let prevAnalysis: DJTrackAnalysis | null = req.currentTrack?.title
    ? getFastAnalysis(req.currentTrack)
    : null;
  let lastPrimarySinger = prevProfile?.primarySinger || "";
  let prev2PrimarySinger = "";

  const pickedSlots: Array<{
    song: SongDTO;
    profile: TrackContextProfile;
    phase: PhaseTarget;
    compatScore: number;
    isLocked: boolean;
    prevProfileSnapshot: TrackContextProfile | null;
  }> = [];

  for (let idx = 0; idx < count; idx++) {
    const stepRatio = count <= 1 ? 0.5 : idx / (count - 1);
    const phaseTarget = getPhaseTargetForStep(modeNorm, effectivePhaseRaw, stepRatio);

    const lockedSong = lockedMap.get(idx);
    if (lockedSong) {
      const lp = inferProfile(lockedSong);
      const la = getFastAnalysis(lockedSong);
      pickedSlots.push({
        song: lockedSong,
        profile: lp,
        phase: phaseTarget,
        compatScore: lockedSong.compatibilityScore || 96,
        isLocked: true,
        prevProfileSnapshot: prevProfile,
      });
      prevSong = lockedSong;
      prevProfile = lp;
      prevAnalysis = la;
      prev2PrimarySinger = lastPrimarySinger;
      lastPrimarySinger = lp.primarySinger;
      singerCounts.set(lp.primarySinger, (singerCounts.get(lp.primarySinger) || 0) + 1);
      for (const mk of getMatchedSelectedArtistKeys(lp, selectedNormKeys)) {
        selectedArtistPickedCounts.set(mk, (selectedArtistPickedCounts.get(mk) || 0) + 1);
      }
      continue;
    }

    // Track which selected artists still have unused eligible tracks
    let minSelPicked = Infinity;
    const activeSelArtists = new Set<string>();
    if (selectedNormKeys.length > 0) {
      for (const normKey of selectedNormKeys) {
        const pool = artistPoolMap.get(normKey) || [];
        if (pool.some((c) => !chosenIds.has(c.normId) && !chosenKeys.has(c.normKey))) {
          activeSelArtists.add(normKey);
          minSelPicked = Math.min(minSelPicked, selectedArtistPickedCounts.get(normKey) || 0);
        }
      }
    }

    const eligiblePool = candidatePool.filter((cand) => {
      if (chosenIds.has(cand.normId) || chosenKeys.has(cand.normKey)) return false;
      if (strictArtistsOnly) return true;
      // Allow selected artist tracks even across borderline mode tags if mode pool is sparse
      const isSelectedCand =
        selectedArtistSet.size > 0 && matchesSelectedArtists(cand.profile, selectedArtistSet);
      return isSelectedCand ? true : isModeAllowedEntry(cand);
    });

    const hasOtherArtistAvailable = eligiblePool.some((c) => {
      if (c.profile.primarySinger === lastPrimarySinger) return false;
      if (selectedNormKeys.length > 1) {
        return getMatchedSelectedArtistKeys(c.profile, selectedNormKeys).length > 0 || activeSelArtists.size === 0;
      }
      return true;
    });

    let bestEntry: (typeof playablePool)[number] | null = null;
    let bestScore = -Infinity;

    for (const cand of eligiblePool) {
      const p = cand.profile;
      const gLower = p.genre.toLowerCase();
      const candAnalysis = getFastAnalysis(cand.song);
      const isModeOk = isModeAllowedEntry(cand);

      // Hard guard against 3+ consecutive tracks from the same singer whenever alternatives exist
      if (p.primarySinger !== "unknown" && p.primarySinger === lastPrimarySinger) {
        if (prev2PrimarySinger === lastPrimarySinger && hasOtherArtistAvailable) {
          continue;
        }
      }

      // 1. Mode & Phase Alignment
      let score = isModeOk ? 0 : -0.65;
      if (phaseTarget.energy === p.energyTier) score += 0.42;
      else if (
        (phaseTarget.energy === "high" && p.energyTier === "medium") ||
        (phaseTarget.energy === "calm" && p.energyTier === "medium")
      ) {
        score += 0.14;
      } else if (
        (phaseTarget.energy === "high" && p.energyTier === "calm") ||
        (phaseTarget.energy === "calm" && p.energyTier === "high")
      ) {
        score -= 0.72;
      }

      if (phaseTarget.moods.some((m) => p.moodTags.includes(m))) score += 0.25;
      if (phaseTarget.genres.some((g) => gLower.includes(g))) score += 0.25;

      if (phaseTarget.duetPreference && p.allArtists.length >= 2) {
        score += 0.22;
      }

      if (phaseTarget.eraFilter) {
        if (p.musicalEra === phaseTarget.eraFilter) score += 0.55;
        else if (phaseTarget.eraFilter === "Retro" && p.musicalEra === "1990s") score += 0.24;
        else score -= 0.55;
      }
      if (phaseTarget.decadeRange && p.decade !== null) {
        const [minD, maxD] = phaseTarget.decadeRange;
        const yr = Number(p.releaseYear) || p.decade;
        if (yr >= minD && yr <= maxD) score += 0.4;
      }

      // 2. Multi-Singer Fair Representation + Weighted Pool Rotation + Lead-Artist Preference
      const matchedSelKeys = getMatchedSelectedArtistKeys(p, selectedNormKeys);
      const isSelectedArtistTrack = matchedSelKeys.length > 0;
      if (isSelectedArtistTrack) {
        score += 1.35;
        const primaryMatchesSelected = selectedNormKeys.some(
          (k) => p.primarySinger === k || p.primarySinger.includes(k) || k.includes(p.primarySinger)
        );
        if (primaryMatchesSelected) {
          score += 0.95; // Prefer true lead-singer tracks over actor/compilation co-credits
        }
        if (selectedNormKeys.length > 1 && Number.isFinite(minSelPicked)) {
          const candPicked = Math.min(
            ...matchedSelKeys.map((k) => selectedArtistPickedCounts.get(k) || 0)
          );
          const deficit = candPicked - minSelPicked;
          if (candPicked === minSelPicked) {
            score += 1.85; // Elevate under-represented selected singers
          } else {
            score -= deficit * 1.1; // Penalize over-represented singer dominance
          }
        }
      }

      // 3. Musical Compatibility Engine (BPM, Energy, Camelot Key, Style Matrix)
      const compat = scoreMusicalCompatibility({
        prevSong,
        prevProfile,
        prevAnalysis,
        candSong: cand.song,
        candProfile: p,
        candAnalysis,
        modeNorm,
        phaseLabel: phaseTarget.label,
        targetEnergy: phaseTarget.energy,
        isIntentionalStepDown: Boolean(phaseTarget.isStepDown),
      });
      score += compat.score;

      // 4. Consecutive Same-Singer Penalty + Session Cap
      if (
        p.primarySinger !== "unknown" &&
        p.primarySinger === lastPrimarySinger &&
        hasOtherArtistAvailable
      ) {
        // Strong alternating preference unless every other candidate is musically incompatible
        score -= selectedNormKeys.length > 1 ? 2.45 : 1.15;
      }

      const sCnt = singerCounts.get(p.primarySinger) || 0;
      if (selectedNormKeys.length <= 1) {
        const capPenalty = isSelectedArtistTrack ? 0.14 : 0.42;
        if (sCnt >= (isSelectedArtistTrack ? 4 : 2)) score -= capPenalty * sCnt;
      } else if (!isSelectedArtistTrack && sCnt >= 2) {
        score -= 0.45 * sCnt;
      }

      // 5. Mood / Event prompt keyword matches
      if (promptTokens.length > 0) {
        const hay = `${cand.song.title} ${cand.song.artist} ${p.genre} ${p.album} ${candAnalysis.styleCluster} ${p.moodTags.join(" ")}`.toLowerCase();
        const hits = promptTokens.filter((t) => hay.includes(t)).length;
        if (hits > 0) score += Math.min(0.35, hits * 0.12);
      }

      // 6. Session Skip Learning Penalty
      if (skippedSingers.has(p.primarySinger)) score -= 0.75;
      if (skippedGenres.has(gLower)) score -= 0.25;
      if (skippedEras.has(p.musicalEra)) score -= 0.2;

      // 7. Gentle weighted shuffle jitter so queues rotate cleanly on regeneration
      score += Math.random() * 0.14;

      if (score > bestScore) {
        bestScore = score;
        bestEntry = cand;
      }
    }

    if (!bestEntry) break;

    chosenIds.add(bestEntry.normId);
    chosenKeys.add(bestEntry.normKey);
    const cp = bestEntry.profile;
    const ca = getFastAnalysis(bestEntry.song);
    singerCounts.set(cp.primarySinger, (singerCounts.get(cp.primarySinger) || 0) + 1);
    for (const mk of getMatchedSelectedArtistKeys(cp, selectedNormKeys)) {
      selectedArtistPickedCounts.set(mk, (selectedArtistPickedCounts.get(mk) || 0) + 1);
    }

    const compatPct = Math.max(76, Math.min(99, Math.round(78 + Math.max(0, bestScore) * 10)));
    pickedSlots.push({
      song: bestEntry.song,
      profile: cp,
      phase: phaseTarget,
      compatScore: compatPct,
      isLocked: false,
      prevProfileSnapshot: prevProfile,
    });

    prevSong = bestEntry.song;
    prevProfile = cp;
    prevAnalysis = ca;
    prev2PrimarySinger = lastPrimarySinger;
    lastPrimarySinger = cp.primarySinger;
  }

  const artistAvailability: DjArtistAvailabilityItem[] = perArtistPools.map((pool) => ({
    artist: pool.artist,
    normalizedName: pool.normalizedName,
    playableCount: pool.totalPlayableCount,
    queuedCount: selectedArtistPickedCounts.get(pool.normalizedName) || 0,
  }));

  const artistDistribution: Record<string, number> = {};
  for (const slot of pickedSlots) {
    const label = (slot.song.singer || slot.song.artist || "Unknown").split(",")[0].trim();
    artistDistribution[label] = (artistDistribution[label] || 0) + 1;
  }

  const zeroArtists = artistAvailability.filter((a) => a.playableCount === 0).map((a) => a.artist);
  const lowArtists = artistAvailability
    .filter((a) => a.playableCount > 0 && a.playableCount <= 2)
    .map((a) => `${a.artist} (${a.playableCount})`);

  let limitationNotice: string | undefined;
  if (strictArtistsOnly) {
    if (pickedSlots.length === 0) {
      limitationNotice = `No playable tracks matched ${selectedArtists.join(", ")} in ${modeNorm} mode. Disable "Selected Artists Only" to mix compatible Bollywood artists, or pick another singer.`;
    } else if (zeroArtists.length > 0) {
      limitationNotice = `No playable catalog tracks found for ${zeroArtists.join(", ")}; balanced queue with available selected singers (${pickedSlots.length} tracks).`;
    } else if (pickedSlots.length < 6) {
      limitationNotice = `Strict artist mode queued all ${pickedSlots.length} available playable tracks featuring ${selectedArtists.join(", ")}. Disable "Selected Artists Only" for longer mixed sessions.`;
    }
  } else if (zeroArtists.length > 0) {
    limitationNotice = `No playable tracks found for ${zeroArtists.join(", ")}; queued remaining selected and compatible ${modeNorm} artists.`;
  } else if (lowArtists.length > 0 && selectedArtists.length > 1) {
    limitationNotice = `Limited catalog supply for ${lowArtists.join(", ")} — rotated available tracks fairly alongside co-selected artists.`;
  }

  // Concurrent Song Structure Analysis within strict < 150ms budget + background warming for Deck B+
  const analyses = await analyzeBatchForDjQueue(
    pickedSlots.map((p) => p.song),
    { timeBudgetMs: 120, maxLiveLookups: 2 }
  );

  const resultTracks: SongDTO[] = [];
  for (let i = 0; i < pickedSlots.length; i++) {
    const slot = pickedSlots[i];
    const song = slot.song;
    const analysis = analyses.get(song.id) || getFastAnalysis(song);
    const prevSongEnriched = i > 0 ? resultTracks[i - 1] : null;
    const prevAnal = prevSongEnriched ? analyses.get(prevSongEnriched.id) || getFastAnalysis(prevSongEnriched) : null;

    const win = selectOptimalSectionWindow({
      song,
      analysis,
      prevSong: prevSongEnriched,
      prevAnalysis: prevAnal,
      mode: modeNorm,
      phaseLabel: slot.phase.label,
      trackIndex: i,
      totalTracks: pickedSlots.length,
      transitionPreset,
      transitionIntensity: req.transitionIntensity,
      manualCrossfadeSec: req.crossfadeDurationSec ?? null,
      playBestSection,
      avoidTuneEnabled,
      avoidStartingEnabled,
    });

    const agentMsg = slot.isLocked
      ? `Locked track kept at slot #${i + 1} (${win.activeSectionLabel}).`
      : buildAgentMessageForTrack(
          slot.prevProfileSnapshot,
          slot.profile,
          song,
          slot.phase,
          win.activeSectionLabel,
          win.selectedStartSec,
          win.selectedEndSec,
          req.skippedTracks?.length || 0,
          selectedArtists
        );

    resultTracks.push({
      ...song,
      bpm: analysis.bpm ?? undefined,
      estimatedTempoBpm: analysis.estimatedTempoBpm,
      bpmSource: analysis.bpmSource,
      bpmConfidence: analysis.bpmConfidence,
      tempoStability: analysis.tempoStability,
      musicalKey: analysis.musicalKey ?? undefined,
      camelotKey: analysis.camelotKey ?? undefined,
      energyScore: analysis.energyScore,
      danceabilityScore: analysis.danceabilityScore,
      dynamicRangeScore: analysis.dynamicRangeScore,
      percussionProfile: analysis.percussionProfile,
      isLiveRecording: analysis.isLiveRecording,
      styleCluster: analysis.styleCluster,
      djPhase: slot.phase.label,
      energyLabel: energyLabelFromScore(analysis.energyScore) || toEnergyLabel(slot.profile.energyTier),
      compatibilityScore: slot.compatScore,
      selectedStartSec: win.selectedStartSec,
      selectedEndSec: win.selectedEndSec,
      recommendedDurationSec: win.recommendedDurationSec,
      recommendedTransitionSec: win.selectedEndSec,
      activeSectionLabel: win.activeSectionLabel,
      activeSectionType: win.activeSectionType,
      activeSectionConfidence: win.activeSectionConfidence,
      activeSectionConfidenceScore: win.activeSectionConfidenceScore,
      overallConfidenceScore: analysis.overallConfidenceScore,
      analysisStatus: analysis.analysisStatus,
      analysisProvenance: analysis.analysisProvenance,
      waveformPeaks: analysis.waveformPeaks,
      vocalActivityCurve: analysis.vocalActivityCurve,
      beatGridSec: analysis.beatGridSec,
      phraseBoundariesSec: analysis.phraseBoundariesSec,
      transitionType: win.transitionType,
      transitionDurationSec: win.transitionDurationSec,
      transitionPlan: win.transitionPlan,
      avoidSegments: win.avoidSegments,
      sections: analysis.sections,
      verifiedStructure: analysis.confidence !== "estimated_unverified",
      reason: `${slot.phase.label} · ${win.activeSectionLabel} · ${song.genre}`,
      transitionNote: win.transitionNote,
      aiReason: win.aiReason,
      agentMessage: agentMsg,
    });
  }

  const displayPhase =
    effectivePhaseRaw ||
    (modeLower.includes("wedding")
      ? "Celebration Mix"
      : modeLower.includes("retro")
        ? "Evergreen Classics"
        : "Auto-Mix Flow");
  const verifiedCount = resultTracks.filter((t) => t.verifiedStructure).length;
  const firstAgentMsg =
    limitationNotice ||
    resultTracks[0]?.agentMessage ||
    `Prepared ${resultTracks.length} Auto-Mix tracks (${verifiedCount} verified structures) for ${modeNorm}.`;

  const artistTitleSuffix =
    selectedArtists.length > 0
      ? ` · ${selectedArtists.slice(0, 2).join(" & ")}${selectedArtists.length > 2 ? ` +${selectedArtists.length - 2}` : ""}`
      : "";

  return {
    sessionId: `dj-${Date.now()}`,
    mode: modeNorm,
    phase: displayPhase,
    retroDecade: retroDecade || undefined,
    eventType,
    selectedArtists,
    strictArtistsOnly,
    artistAvailability: artistAvailability.length > 0 ? artistAvailability : undefined,
    artistDistribution,
    limitationNotice,
    transitionPreset,
    transitionIntensity: req.transitionIntensity,
    transitionDurationSec,
    playBestSection,
    avoidTuneEnabled,
    avoidStartingEnabled,
    title: `${modeNorm} Mix${artistTitleSuffix}`,
    summary: moodPrompt
      ? `${resultTracks.length} Auto-Mix tracks sequenced for ${modeNorm}${artistTitleSuffix}: "${moodPrompt}".`
      : `${resultTracks.length} Auto-Mix tracks matched to ${modeNorm}${artistTitleSuffix}.`,
    energyArc: `${displayPhase} · BPM & Energy Auto-Mix`,
    agentMessage: firstAgentMsg,
    tracks: resultTracks,
    validatedCount: resultTracks.length,
    verifiedStructureCount: verifiedCount,
    latencyMs: Math.max(1, Math.round((performance.now() - started) * 10) / 10),
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Rapidly recalculates playback ranges, entry/exit cues, Avoid Tune segments,
 * and transition plans across an existing DJ queue whenever Avoid Tune / Avoid Starting
 * toggles change, while strictly preserving any manual track overrides.
 */
export async function recalculateDjQueueRanges(params: {
  tracks: SongDTO[];
  mode: string;
  phase?: string;
  transitionPreset?: TransitionPreset;
  transitionIntensity?: "smooth" | "balanced" | "energetic";
  crossfadeDurationSec?: number | null;
  avoidTuneEnabled: boolean;
  avoidStartingEnabled: boolean;
  manualOverrideIds?: string[];
}): Promise<Array<Partial<SongDTO> & { id: string }>> {
  const {
    tracks,
    mode,
    phase = mode,
    transitionPreset = "normal",
    transitionIntensity,
    crossfadeDurationSec = null,
    avoidTuneEnabled,
    avoidStartingEnabled,
    manualOverrideIds = [],
  } = params;

  const manualSet = new Set(manualOverrideIds);
  const analyses = await analyzeBatchForDjQueue(tracks, {
    timeBudgetMs: 180,
    maxLiveLookups: 2,
    backgroundWarmRemaining: false,
    allowAudioDecode: false,
  });

  const updates: Array<Partial<SongDTO> & { id: string }> = [];
  const enrichedSoFar: SongDTO[] = [];

  for (let i = 0; i < tracks.length; i += 1) {
    const song = tracks[i];
    const analysis = analyses.get(song.id) || buildFastMetadataAnalysis(song);
    const prevSongEnriched = i > 0 ? enrichedSoFar[i - 1] : null;
    const prevAnal = prevSongEnriched
      ? analyses.get(prevSongEnriched.id) || buildFastMetadataAnalysis(prevSongEnriched)
      : null;

    const isManual =
      manualSet.has(song.id) &&
      typeof song.selectedStartSec === "number" &&
      typeof song.selectedEndSec === "number";

    const win = selectOptimalSectionWindow({
      song,
      analysis,
      prevSong: prevSongEnriched,
      prevAnalysis: prevAnal,
      mode,
      phaseLabel: song.djPhase || phase,
      trackIndex: i,
      totalTracks: tracks.length,
      transitionPreset,
      transitionIntensity,
      manualCrossfadeSec: crossfadeDurationSec,
      playBestSection: avoidTuneEnabled || avoidStartingEnabled,
      avoidTuneEnabled,
      avoidStartingEnabled,
      manualOverride: isManual
        ? {
            startSec: song.selectedStartSec!,
            endSec: song.selectedEndSec!,
          }
        : null,
    });

    const patch: Partial<SongDTO> & { id: string } = {
      id: song.id,
      selectedStartSec: win.selectedStartSec,
      selectedEndSec: win.selectedEndSec,
      recommendedDurationSec: win.recommendedDurationSec,
      recommendedTransitionSec: win.selectedEndSec,
      activeSectionLabel: win.activeSectionLabel,
      activeSectionType: win.activeSectionType,
      activeSectionConfidence: win.activeSectionConfidence,
      activeSectionConfidenceScore: win.activeSectionConfidenceScore,
      transitionType: win.transitionType,
      transitionDurationSec: win.transitionDurationSec,
      transitionPlan: win.transitionPlan,
      avoidSegments: win.avoidSegments,
      sections: analysis.sections,
      verifiedStructure: analysis.confidence !== "estimated_unverified",
      transitionNote: win.transitionNote,
      aiReason: win.aiReason,
    };

    updates.push(patch);
    enrichedSoFar.push({ ...song, ...patch });
  }

  return updates;
}
