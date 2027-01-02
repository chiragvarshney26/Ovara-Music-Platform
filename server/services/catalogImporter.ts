import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  getPool,
  isDatabaseConfigured,
  isDatabaseReady,
  mapDbRowToSong,
  updateSongArtworkInDb,
  upsertSongs,
} from "../db/index.ts";
import { HINDI_BOLLYWOOD_CATALOG } from "../data/hindiBollywoodCatalog.ts";
import type { CentralizedSongEntry } from "../data/hindiCatalogTypes.ts";
import { getITunesProvider, getJamendoProvider, getYouTubeProvider } from "../providers/providerRegistry.ts";
import type { AlbumDTO, ArtistDTO, FullTrackStatus, PlaybackSource, PlaybackSourceEntry, ProviderId, SongDTO } from "../providers/types.ts";
import {
  canonicalizeArtistName,
  getVerifiedArtistPortrait,
  isNonArtistCreditName,
  slugifyArtistName,
} from "./artistPortraitService.ts";
import { classifyMusicContent } from "./musicContentVerifier.ts";

const __importerFilename = fileURLToPath(import.meta.url);
const __importerDirname = path.dirname(__importerFilename);
const CATALOG_SNAPSHOT_PATH = path.resolve(__importerDirname, "../data/discoveredCatalogSnapshot.json");

/**
 * Curated matrix of genuine Hindi, Bollywood, Punjabi, Devotional, Classical,
 * Sad, Party, Dance, Retro, and Indian Indie queries sent to authorized APIs.
 * Zero fabricated songs — every entry comes directly from a live authorized provider response.
 */
const HINDI_BOLLYWOOD_SEEDS: Array<{ term: string; genre: string; language: string }> = [
  { term: "Arijit Singh", genre: "Bollywood", language: "Hindi" },
  { term: "Shreya Ghoshal", genre: "Bollywood", language: "Hindi" },
  { term: "A R Rahman Hindi", genre: "Bollywood", language: "Hindi" },
  { term: "Pritam Bollywood", genre: "Bollywood", language: "Hindi" },
  { term: "Sonu Nigam", genre: "Bollywood", language: "Hindi" },
  { term: "Kishore Kumar", genre: "Retro Bollywood", language: "Hindi" },
  { term: "Lata Mangeshkar", genre: "Retro Bollywood", language: "Hindi" },
  { term: "Mohammed Rafi", genre: "Retro Bollywood", language: "Hindi" },
  { term: "Alka Yagnik", genre: "90s Bollywood", language: "Hindi" },
  { term: "Udit Narayan", genre: "90s Bollywood", language: "Hindi" },
  { term: "Kumar Sanu", genre: "90s Bollywood", language: "Hindi" },
  { term: "Atif Aslam", genre: "Romantic", language: "Hindi" },
  { term: "Sunidhi Chauhan", genre: "Bollywood", language: "Hindi" },
  { term: "Jubin Nautiyal", genre: "Romantic", language: "Hindi" },
  { term: "KK Bollywood", genre: "Sad Bollywood", language: "Hindi" },
  { term: "Mohit Chauhan", genre: "Bollywood", language: "Hindi" },
  { term: "Vishal Shekhar", genre: "Bollywood", language: "Hindi" },
  { term: "Amit Trivedi", genre: "Indie Hindi", language: "Hindi" },
  { term: "Shankar Ehsaan Loy", genre: "Bollywood", language: "Hindi" },
  { term: "Darshan Raval", genre: "Sad Bollywood", language: "Hindi" },
  { term: "Armaan Malik", genre: "Romantic", language: "Hindi" },
  { term: "Sachet Parampara", genre: "Bollywood", language: "Hindi" },
  { term: "Neha Kakkar", genre: "Party Bollywood", language: "Hindi" },
  { term: "Badshah Hindi", genre: "Party Bollywood", language: "Hindi" },
  { term: "Yo Yo Honey Singh", genre: "Dance Bollywood", language: "Hindi" },
  { term: "Diljit Dosanjh", genre: "Punjabi", language: "Punjabi" },
  { term: "AP Dhillon", genre: "Punjabi", language: "Punjabi" },
  { term: "Karan Aujla", genre: "Punjabi", language: "Punjabi" },
  { term: "Krishna Bhajan Hindi", genre: "Devotional", language: "Hindi" },
  { term: "Shiva Mantra Devotional", genre: "Devotional", language: "Hindi" },
  { term: "Hanuman Chalisa Bhajan", genre: "Devotional", language: "Hindi" },
  { term: "Hindi Classical Flute Sitar", genre: "Classical", language: "Instrumental" },
  { term: "Bollywood Party Dance Hits", genre: "Dance Bollywood", language: "Hindi" },
  { term: "Hindi Sad Breakup Songs", genre: "Sad Bollywood", language: "Hindi" },
  { term: "Hindi LoFi Chill", genre: "LoFi", language: "Hindi" },
];

const YOUTUBE_HINDI_QUERIES: Array<{ query: string; genre: string; language: string }> = [
  { query: "Arijit Singh full song T-Series", genre: "Bollywood", language: "Hindi" },
  { query: "Bollywood romantic songs full video", genre: "Romantic", language: "Hindi" },
  { query: "Bollywood sad songs full song", genre: "Sad Bollywood", language: "Hindi" },
  { query: "Bollywood party dance songs full video", genre: "Party Bollywood", language: "Hindi" },
  { query: "90s Bollywood hits full song", genre: "90s Bollywood", language: "Hindi" },
  { query: "Kishore Kumar Lata Mangeshkar full song", genre: "Retro Bollywood", language: "Hindi" },
  { query: "Shreya Ghoshal full song official", genre: "Bollywood", language: "Hindi" },
  { query: "A R Rahman Hindi full song", genre: "Bollywood", language: "Hindi" },
  { query: "Punjabi hits Diljit Dosanjh full song", genre: "Punjabi", language: "Punjabi" },
  { query: "Hindi bhajan Krishna Shiva full song", genre: "Devotional", language: "Hindi" },
  { query: "Atif Aslam KK full song official", genre: "Romantic", language: "Hindi" },
  { query: "Jubin Nautiyal full song T-Series", genre: "Romantic", language: "Hindi" },
];

const JAMENDO_HINDI_TAGS = ["indian", "hindi", "bollywood", "sitar", "tabla", "raga", "mantra", "world"];

const REJECT_TITLE_PATTERNS = /\b(karaoke|ringtone|minus one|backing track|tribute to|in the style of|audiobook|podcast|reaction|tutorial|status|shorts|jukebox|non\s*stop|nonstop|playlist|mashup|megamix|full\s+album|back\s+to\s+back)\b/i;

export function buildNormalizedKey(title: string, artist: string): string {
  const cleanTitle = title
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const primaryArtist = (artist.split(/[,&]|\bfeat\.?\b|\bft\.?\b/i)[0] || artist)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return `${cleanTitle}::${primaryArtist}`.slice(0, 300);
}

export function isValidArtworkUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 1000) return false;
  if (/\b(placeholder|no-image|no_image|default_avatar|blank\.gif|1x1\.|missing-cover|undefined|null)\b/i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function inferTimezoneForCountry(country?: string): string {
  const c = (country || "IN").toUpperCase();
  if (c === "IN") return "Asia/Kolkata";
  if (c === "GB" || c === "UK") return "Europe/London";
  if (c === "US") return "America/New_York";
  if (c === "CA") return "America/Toronto";
  if (c === "AU") return "Australia/Sydney";
  if (c === "AE") return "Asia/Dubai";
  return "UTC";
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const parts = dtf.formatToParts(date);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || "0");
    const year = get("year");
    const month = get("month");
    const day = get("day");
    const hour = get("hour") === 24 ? 0 : get("hour");
    const minute = get("minute");
    const second = get("second");
    const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
    return asUtc - date.getTime();
  } catch {
    return 0;
  }
}

/**
 * Converts a local official release date (YYYY-MM-DD) at 00:00:00 in `releaseTimezone`
 * to its exact UTC ISO timestamp.
 */
export function computePublishAtUtc(
  releaseDate?: string,
  releaseTimezone?: string,
  releaseCountry?: string
): string | undefined {
  if (!releaseDate) return undefined;
  const trimmed = releaseDate.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  const m = trimmed.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2] || "01");
  const day = Number(m[3] || "01");
  const tz = releaseTimezone || inferTimezoneForCountry(releaseCountry);
  const utcGuess = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  const offset = getTimeZoneOffsetMs(utcGuess, tz);
  let targetMs = utcGuess.getTime() - offset;
  // Second pass handles DST boundaries cleanly
  const offset2 = getTimeZoneOffsetMs(new Date(targetMs), tz);
  if (offset2 !== offset) {
    targetMs = utcGuess.getTime() - offset2;
  }
  return new Date(targetMs).toISOString();
}

export function isSongPubliclyReleased(song: SongDTO, nowMs = Date.now()): boolean {
  if (song.isPublished === false) return false;
  if (
    song.releaseStatus === "scheduled" ||
    song.releaseStatus === "delayed" ||
    song.releaseStatus === "postponed" ||
    song.releaseStatus === "unreleased"
  ) {
    return false;
  }
  if (song.publishAtUtc) {
    const pubMs = Date.parse(song.publishAtUtc);
    if (Number.isFinite(pubMs) && pubMs > nowMs) return false;
  } else if (song.releaseDate && /^\d{4}-\d{2}-\d{2}/.test(song.releaseDate)) {
    const computed = computePublishAtUtc(
      song.releaseDate,
      song.releaseTimezone,
      song.releaseCountry
    );
    if (computed) {
      const pubMs = Date.parse(computed);
      if (Number.isFinite(pubMs) && pubMs > nowMs) return false;
    }
  }
  return true;
}

export function computeMetadataCompleteness(song: Partial<SongDTO>): number {
  let score = 0;
  if (song.title?.trim()) score += 15;
  if (song.artist?.trim()) score += 15;
  if (song.album?.trim()) score += 10;
  if (song.coverUrl && isValidArtworkUrl(song.coverUrl)) score += 15;
  if (song.releaseDate?.trim()) score += 10;
  if ((song.duration || 0) > 0 || (song.durationMs || 0) > 0) score += 10;
  if (song.genre?.trim()) score += 10;
  if (song.language?.trim()) score += 5;
  if (song.isrc || song.recordingMbid) score += 10;
  return Math.min(100, score);
}

function normalizeEdition(song: Partial<SongDTO>): string {
  if (song.edition?.trim()) return song.edition.trim().toLowerCase();
  const hay = `${song.title || ""} ${song.album || ""}`.toLowerCase();
  if (/\blive\b/.test(hay)) return "live";
  if (/\bacoustic\b/.test(hay)) return "acoustic";
  if (/\bunplugged\b/.test(hay)) return "unplugged";
  if (/\breprise\b/.test(hay)) return "reprise";
  if (/\blofi|lo-fi\b/.test(hay)) return "lofi";
  if (/\bremix\b/.test(hay)) return "remix";
  if (/\bdeluxe\b/.test(hay)) return "deluxe";
  return "standard";
}

function buildDedupKeyWithEdition(song: Partial<SongDTO>): string {
  const base = buildNormalizedKey(song.title || "", song.artist || "");
  const ed = normalizeEdition(song);
  return ed === "standard" ? base : `${base}::${ed}`;
}

function enrichSongRecord(song: SongDTO, fallbackGenre?: string, fallbackLanguage?: string): SongDTO {
  const splitArtists = song.artist
    .split(/[,&]|\bfeat\.?\b|\bft\.?\b/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);

  const collaboratingArtists = Array.from(
    new Set([
      ...(song.collaboratingArtists || []),
      ...(song.singers || []),
      ...splitArtists,
    ].map((s) => s.trim()).filter(Boolean))
  ).slice(0, 12);

  let playbackSource: PlaybackSource = song.playbackSource || "none";
  let fullTrackStatus: FullTrackStatus = song.fullTrackStatus || "metadata_only";

  if (song.provider === "jamendo" && song.playbackType === "full" && song.audioUrl) {
    playbackSource = "jamendo_stream";
    fullTrackStatus = "full_stream";
  } else if (song.youtubeVideoId) {
    playbackSource = "youtube_iframe";
    fullTrackStatus = "full_youtube_iframe";
  } else if (song.provider === "itunes" && song.playbackType === "preview" && song.audioUrl) {
    playbackSource = "itunes_preview";
    fullTrackStatus = "preview_only";
  }

  const providerTrackId =
    song.providerTrackId ||
    (song.id.includes(":") ? song.id.slice(song.id.indexOf(":") + 1) : song.id);
  const fullAvailable = Boolean(song.fullPlaybackAvailable && song.playbackType === "full");
  const playbackAvailability = fullAvailable
    ? "full_available"
    : playbackSource === "itunes_preview" || fullTrackStatus === "preview_only"
    ? "preview_only"
    : "unavailable";
  const verificationStatus =
    song.verificationStatus ||
    (fullAvailable ? "verified_direct" : "unverified");

  const releaseCountry = song.releaseCountry || "IN";
  const releaseTimezone = song.releaseTimezone || inferTimezoneForCountry(releaseCountry);
  const publishAtUtc =
    song.publishAtUtc || computePublishAtUtc(song.releaseDate, releaseTimezone, releaseCountry);
  const isPublished =
    song.isPublished === false ||
    song.releaseStatus === "scheduled" ||
    song.releaseStatus === "delayed" ||
    song.releaseStatus === "postponed" ||
    song.releaseStatus === "unreleased"
      ? false
      : !(publishAtUtc && Date.parse(publishAtUtc) > Date.now());
  const releaseStatus =
    song.releaseStatus || (isPublished ? "published" : "scheduled");

  const providerMappings: Record<string, string> = {
    ...(song.providerMappings || {}),
  };
  if (providerTrackId && !providerMappings[song.provider]) {
    providerMappings[song.provider] = providerTrackId;
  }

  const dedupSources = (entries: PlaybackSourceEntry[]): PlaybackSourceEntry[] => {
    const seen = new Set<string>();
    const out: PlaybackSourceEntry[] = [];
    for (const e of entries) {
      const k = `${e.provider}:${e.source}:${e.youtubeVideoId || ""}:${e.audioUrl || ""}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(e);
      }
    }
    return out;
  };

  const builtSources: PlaybackSourceEntry[] = [...(song.playbackSources || [])];
  if (song.provider === "jamendo" && song.playbackType === "full" && song.audioUrl) {
    builtSources.push({
      provider: "jamendo",
      source: "jamendo_stream",
      audioUrl: song.audioUrl,
      durationSec: song.duration,
      verified: true,
      isPreview: false,
      externalUrl: song.externalUrl,
      lastCheckedAt: song.lastPlaybackCheckedAt,
    });
  }
  if (song.youtubeVideoId) {
    builtSources.push({
      provider: "youtube",
      source: "youtube_iframe",
      youtubeVideoId: song.youtubeVideoId,
      durationSec: song.duration,
      verified: fullAvailable,
      isPreview: false,
      externalUrl: song.externalUrl || `https://www.youtube.com/watch?v=${song.youtubeVideoId}`,
      lastCheckedAt: song.lastPlaybackCheckedAt,
    });
  }
  for (const fbId of song.fallbackYoutubeVideoIds || []) {
    if (fbId && fbId !== song.youtubeVideoId) {
      builtSources.push({
        provider: "youtube",
        source: "youtube_iframe",
        youtubeVideoId: fbId,
        durationSec: song.duration,
        verified: true,
        isPreview: false,
        externalUrl: `https://www.youtube.com/watch?v=${fbId}`,
      });
    }
  }
  if (song.provider === "itunes" && song.playbackType === "preview" && song.audioUrl) {
    builtSources.push({
      provider: "itunes",
      source: "itunes_preview",
      audioUrl: song.audioUrl,
      durationSec: 30,
      verified: false,
      isPreview: true,
      externalUrl: song.externalUrl,
      lastCheckedAt: song.lastPlaybackCheckedAt,
    });
  }

  const playbackSources = dedupSources(builtSources);

  const enriched: SongDTO = {
    ...song,
    providerTrackId,
    genre: fallbackGenre || song.genre || "Bollywood",
    language: fallbackLanguage || song.language || "Hindi",
    explicit: Boolean(song.explicit),
    singers: splitArtists,
    collaboratingArtists,
    normalizedKey: buildDedupKeyWithEdition(song),
    releaseCountry,
    releaseTimezone,
    publishAtUtc,
    releaseStatus,
    isPublished,
    edition: song.edition || (normalizeEdition(song) === "standard" ? "Standard" : normalizeEdition(song)),
    providerMappings,
    importedAt: song.importedAt || new Date().toISOString(),
    playbackSource,
    fullTrackStatus,
    playbackAvailability,
    verificationStatus,
    verifiedAt: song.verifiedAt || (fullAvailable ? new Date().toISOString() : undefined),
    isPreviewOnly: fullAvailable ? false : Boolean(song.isPreviewOnly || playbackSource === "itunes_preview" || fullTrackStatus === "preview_only"),
    playbackSources: playbackSources.length > 0 ? playbackSources : undefined,
    fullPlaybackAvailable: fullAvailable,
  };
  enriched.metadataCompleteness = computeMetadataCompleteness(enriched);
  return enriched;
}

export function attachVerifiedPlaybackToCatalogSong(
  songId: string,
  patch: {
    providerTrackId: string;
    playbackSource: PlaybackSource;
    fullTrackStatus: FullTrackStatus;
    durationSec?: number;
    audioUrl?: string;
    youtubeVideoId?: string;
    fallbackYoutubeVideoIds?: string[];
    externalUrl?: string;
    verificationStatus: "verified_direct" | "verified_match";
    verifiedAt: string;
    lastPlaybackCheckedAt?: string;
  }
): SongDTO | null {
  const existing = catalogById.get(songId);
  if (!existing) return null;
  const duration = patch.durationSec && patch.durationSec > 0 ? patch.durationSec : existing.duration;
  const nextFallbacks = Array.from(
    new Set([
      ...(patch.fallbackYoutubeVideoIds || []),
      ...(existing.fallbackYoutubeVideoIds || []),
    ])
  ).filter((id) => Boolean(id) && id !== patch.youtubeVideoId);

  const prevSources = existing.playbackSources || [];
  const nextSource: PlaybackSourceEntry = {
    provider: patch.playbackSource === "jamendo_stream" ? "jamendo" : "youtube",
    source: patch.playbackSource,
    audioUrl: patch.audioUrl,
    youtubeVideoId: patch.youtubeVideoId,
    durationSec: duration,
    verified: true,
    isPreview: false,
    externalUrl: patch.externalUrl,
    lastCheckedAt: patch.lastPlaybackCheckedAt || patch.verifiedAt,
  };
  const dedupedSources = [
    ...prevSources.filter(
      (s) =>
        !(
          s.source === nextSource.source &&
          (s.youtubeVideoId || "") === (nextSource.youtubeVideoId || "") &&
          (s.audioUrl || "") === (nextSource.audioUrl || "")
        )
    ),
    nextSource,
  ];

  const updated: SongDTO = {
    ...existing,
    providerTrackId: patch.providerTrackId,
    duration,
    durationMs: duration * 1000,
    audioUrl: patch.audioUrl ?? existing.audioUrl,
    youtubeVideoId: patch.youtubeVideoId ?? existing.youtubeVideoId,
    fallbackYoutubeVideoIds: nextFallbacks.length > 0 ? nextFallbacks : undefined,
    playbackSources: dedupedSources,
    lastPlaybackCheckedAt: patch.lastPlaybackCheckedAt || patch.verifiedAt,
    externalUrl: patch.externalUrl ?? existing.externalUrl,
    playbackType: "full",
    isPreviewOnly: false,
    fullPlaybackAvailable: true,
    playbackSource: patch.playbackSource,
    fullTrackStatus: patch.fullTrackStatus,
    playbackAvailability: "full_available",
    verificationStatus: patch.verificationStatus,
    verifiedAt: patch.verifiedAt,
  };
  updated.metadataCompleteness = computeMetadataCompleteness(updated);
  catalogById.set(songId, updated);
  if (isDatabaseConfigured() && isDatabaseReady()) {
    void upsertSongs([updated]);
  }
  return updated;
}

export function clearDeadYoutubeVideoId(songId: string, deadVideoId: string): SongDTO | null {
  const existing = catalogById.get(songId);
  if (!existing) return null;
  const cleanDead = deadVideoId.trim();
  if (!cleanDead) return existing;

  const remainingFallbacks = (existing.fallbackYoutubeVideoIds || []).filter((id) => id !== cleanDead);
  const filteredSources = (existing.playbackSources || []).filter(
    (s) => s.youtubeVideoId !== cleanDead
  );

  let updated: SongDTO;
  if (existing.youtubeVideoId === cleanDead) {
    if (remainingFallbacks.length > 0) {
      const nextId = remainingFallbacks[0];
      updated = {
        ...existing,
        youtubeVideoId: nextId,
        fallbackYoutubeVideoIds: remainingFallbacks.slice(1),
        playbackSources: filteredSources,
        externalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(nextId)}`,
        lastPlaybackCheckedAt: new Date().toISOString(),
      };
    } else {
      const hasPreview = Boolean(existing.audioUrl && existing.provider === "itunes");
      updated = {
        ...existing,
        youtubeVideoId: undefined,
        fallbackYoutubeVideoIds: undefined,
        playbackSources: filteredSources,
        fullPlaybackAvailable: false,
        playable: hasPreview,
        playbackType: hasPreview ? "preview" : "unavailable",
        playbackAvailability: hasPreview ? "preview_only" : "unavailable",
        playbackSource: hasPreview ? "itunes_preview" : "none",
        fullTrackStatus: hasPreview ? "preview_only" : "metadata_only",
        isPreviewOnly: hasPreview,
        lastPlaybackCheckedAt: new Date().toISOString(),
      };
    }
  } else {
    updated = {
      ...existing,
      fallbackYoutubeVideoIds: remainingFallbacks.length > 0 ? remainingFallbacks : undefined,
      playbackSources: filteredSources,
      lastPlaybackCheckedAt: new Date().toISOString(),
    };
  }

  catalogById.set(songId, updated);
  if (isDatabaseConfigured() && isDatabaseReady()) {
    void upsertSongs([updated]);
  }
  return updated;
}

export function updateCatalogSongArtwork(
  songId: string,
  patch: {
    coverUrl: string;
    artworkSource: NonNullable<SongDTO["artworkSource"]>;
    artworkVerified: boolean;
    artworkCheckedAt?: string;
  }
): SongDTO | null {
  const existing = catalogById.get(songId);
  if (!existing || !isValidArtworkUrl(patch.coverUrl)) return null;
  const checkedAt = patch.artworkCheckedAt || new Date().toISOString();
  const updated: SongDTO = {
    ...existing,
    coverUrl: patch.coverUrl,
    coverImage: patch.coverUrl,
    artworkSource: patch.artworkSource,
    artworkVerified: patch.artworkVerified,
    artworkCheckedAt: checkedAt,
  };
  updated.metadataCompleteness = computeMetadataCompleteness(updated);
  catalogById.set(songId, updated);
  if (isDatabaseConfigured() && isDatabaseReady()) {
    void updateSongArtworkInDb(
      songId,
      patch.coverUrl,
      patch.artworkSource,
      patch.artworkVerified,
      checkedAt
    );
  }
  return updated;
}

// In-memory normalized catalog index (bootstrapped from HINDI_BOLLYWOOD_CATALOG; mirrored to PostgreSQL when connected)
const catalogById = new Map<string, SongDTO>();
const catalogByNormKey = new Map<string, string>();
const catalogByIsrc = new Map<string, string>();
const catalogByMbid = new Map<string, string>();
const catalogByYoutubeId = new Map<string, string>();
let centralizedBootstrapped = false;
let mergedDuplicatesCounter = 0;

function mapCentralizedEntryToSongDTO(entry: CentralizedSongEntry): SongDTO {
  const isPlayable = Boolean(entry.playable && entry.youtubeVideoId);
  const artistDisplay = entry.artists.length > 0 ? entry.artists.slice(0, 3).join(", ") : entry.singer;
  const artistSlug = `artist:${entry.singer.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown"}`;
  const albumSlug = `album:${entry.album.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "single"}`;
  const provider: ProviderId = entry.id.startsWith("itunes:") ? "itunes" : "youtube";

  return {
    id: entry.id,
    providerTrackId: entry.youtubeVideoId || (entry.id.includes(":") ? entry.id.slice(entry.id.indexOf(":") + 1) : entry.id),
    title: entry.title,
    singer: entry.singer,
    artists: entry.artists,
    singers: entry.artists,
    collaboratingArtists: entry.artists,
    artist: artistDisplay || entry.singer,
    artistId: artistSlug,
    album: entry.album,
    albumId: albumSlug,
    coverUrl: entry.coverImage,
    coverImage: entry.coverImage,
    durationMs: entry.duration * 1000,
    duration: entry.duration,
    genre: entry.genre,
    language: entry.language,
    normalizedKey: buildNormalizedKey(entry.title, entry.singer),
    releaseDate: entry.releaseDate,
    releaseYear: entry.releaseYear,
    releaseCountry: "IN",
    releaseTimezone: "Asia/Kolkata",
    publishAtUtc: computePublishAtUtc(entry.releaseDate, "Asia/Kolkata", "IN"),
    releaseStatus: "published",
    isPublished: true,
    edition: "Standard",
    providerMappings: {
      [provider]: entry.youtubeVideoId || (entry.id.includes(":") ? entry.id.slice(entry.id.indexOf(":") + 1) : entry.id),
    },
    metadataCompleteness: 90,
    audioUrl: "",
    provider,
    providerLabel: isPlayable ? entry.officialLabel || "YouTube IFrame" : "iTunes",
    officialLabel: entry.officialLabel,
    playable: isPlayable,
    playbackType: isPlayable ? "full" : "unavailable",
    playbackAvailability: isPlayable ? "full_available" : "unavailable",
    verificationStatus: entry.verificationStatus,
    verifiedAt: entry.verifiedAt,
    fullPlaybackAvailable: isPlayable,
    playbackSource: isPlayable ? "youtube_iframe" : "none",
    fullTrackStatus: isPlayable ? "full_youtube_iframe" : "metadata_only",
    youtubeVideoId: entry.youtubeVideoId || undefined,
    license: isPlayable
      ? {
          name: "YouTube Official IFrame Embed",
          url: entry.externalUrl,
          attribution: `${entry.channelTitle} — Official YouTube IFrame Player API`,
          terms: "Played strictly via official YouTube IFrame Player API. No audio ripping or downloads.",
        }
      : {
          name: "Metadata Only (No Full-Length Playback)",
          url: entry.externalUrl,
          attribution: `${entry.officialLabel} catalog record`,
          terms: "Full-length playback is unavailable because no verified YouTube video ID is attached.",
        },
    externalUrl: entry.externalUrl,
    reason: entry.unavailableReason,
  };
}

const STATIC_BASE_IDS = new Set<string>(HINDI_BOLLYWOOD_CATALOG.map((e) => e.id));

export function persistDiscoveredCatalogSnapshot(): number {
  try {
    const discovered = Array.from(catalogById.values()).filter((s) => !STATIC_BASE_IDS.has(s.id));
    fs.mkdirSync(path.dirname(CATALOG_SNAPSHOT_PATH), { recursive: true });
    fs.writeFileSync(
      CATALOG_SNAPSHOT_PATH,
      JSON.stringify(
        {
          version: 1,
          updatedAt: new Date().toISOString(),
          count: discovered.length,
          songs: discovered,
        },
        null,
        2
      ),
      "utf8"
    );
    return discovered.length;
  } catch {
    return 0;
  }
}

export function bootstrapCentralizedCatalog(): { total: number; playable: number; unavailable: number } {
  if (!centralizedBootstrapped) {
    centralizedBootstrapped = true;
    for (const entry of HINDI_BOLLYWOOD_CATALOG) {
      const verdict = classifyMusicContent({
        id: entry.id,
        title: entry.title,
        artist: entry.singer,
        singer: entry.singer,
        album: entry.album,
        genre: entry.genre,
        language: entry.language,
        duration: entry.duration,
        channelTitle: entry.channelTitle,
        officialLabel: entry.officialLabel,
        provider: entry.id.split(":")[0],
      });
      if (!verdict.allowed) continue;
      const dto: SongDTO = {
        ...mapCentralizedEntryToSongDTO(entry),
        contentClassification: verdict.classification,
      };
      if (!catalogById.has(dto.id)) {
        catalogById.set(dto.id, dto);
        if (dto.normalizedKey && !catalogByNormKey.has(dto.normalizedKey)) {
          catalogByNormKey.set(dto.normalizedKey, dto.id);
        }
        if (dto.youtubeVideoId && !catalogByYoutubeId.has(dto.youtubeVideoId)) {
          catalogByYoutubeId.set(dto.youtubeVideoId, dto.id);
        }
      }
    }
    try {
      if (fs.existsSync(CATALOG_SNAPSHOT_PATH)) {
        const raw = fs.readFileSync(CATALOG_SNAPSHOT_PATH, "utf8");
        const parsed = JSON.parse(raw) as { songs?: SongDTO[] };
        if (Array.isArray(parsed.songs)) {
          for (const s of parsed.songs) {
            addSongToMemoryIndex(s);
          }
        }
      }
    } catch {
      // Non-fatal if snapshot doesn't exist or is unreadable
    }
  }
  const all = Array.from(catalogById.values());
  const playable = all.filter((s) => s.fullPlaybackAvailable).length;
  return { total: all.length, playable, unavailable: all.length - playable };
}

// Immediately populate centralized catalog on import
bootstrapCentralizedCatalog();

interface ImportState {
  running: boolean;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  importedThisRun: number;
  duplicatesSkipped: number;
  rejectedInvalid: number;
  errors: string[];
  queriesCompleted: number;
  queriesTotal: number;
  dbPersistedCount: number;
}

const importState: ImportState = {
  running: false,
  lastStartedAt: null,
  lastCompletedAt: null,
  importedThisRun: 0,
  duplicatesSkipped: 0,
  rejectedInvalid: 0,
  errors: [],
  queriesCompleted: 0,
  queriesTotal: 0,
  dbPersistedCount: 0,
};

function songPriorityRank(song: SongDTO): number {
  if (song.fullPlaybackAvailable && song.playbackSource === "youtube_iframe") return 4;
  if (song.fullPlaybackAvailable && song.playbackSource === "jamendo_stream") return 3;
  if (song.playbackType === "preview") return 2;
  return 1;
}

function mergeCatalogSongMetadata(base: SongDTO, incoming: SongDTO): SongDTO {
  const preferIncomingPlayback = songPriorityRank(incoming) > songPriorityRank(base);
  const mergedCollabs = Array.from(
    new Set([
      ...(base.collaboratingArtists || []),
      ...(base.singers || []),
      ...(incoming.collaboratingArtists || []),
      ...(incoming.singers || []),
    ].map((s) => s.trim()).filter(Boolean))
  ).slice(0, 12);

  const winner = preferIncomingPlayback ? incoming : base;
  const secondary = preferIncomingPlayback ? base : incoming;

  const mergedFallbacks = Array.from(
    new Set([
      ...(winner.fallbackYoutubeVideoIds || []),
      ...(secondary.fallbackYoutubeVideoIds || []),
      ...(secondary.youtubeVideoId ? [secondary.youtubeVideoId] : []),
    ])
  ).filter((id) => Boolean(id) && id !== winner.youtubeVideoId);

  const sourceMap = new Map<string, PlaybackSourceEntry>();
  for (const entry of [...(secondary.playbackSources || []), ...(winner.playbackSources || [])]) {
    const k = `${entry.provider}:${entry.source}:${entry.youtubeVideoId || ""}:${entry.audioUrl || ""}`;
    sourceMap.set(k, entry);
  }

  const merged: SongDTO = {
    ...winner,
    isrc: winner.isrc || secondary.isrc,
    recordingMbid: winner.recordingMbid || secondary.recordingMbid,
    explicit: Boolean(winner.explicit || secondary.explicit),
    coverUrl: isValidArtworkUrl(winner.coverUrl) ? winner.coverUrl : secondary.coverUrl,
    album: winner.album && winner.album !== "Single" ? winner.album : secondary.album,
    albumId: winner.albumId || secondary.albumId,
    duration: Math.max(winner.duration || 0, secondary.duration || 0),
    durationMs: Math.max(winner.durationMs || 0, secondary.durationMs || 0),
    releaseDate: winner.releaseDate || secondary.releaseDate,
    releaseYear: winner.releaseYear || secondary.releaseYear,
    publishAtUtc: winner.publishAtUtc || secondary.publishAtUtc,
    audioUrl: winner.audioUrl || secondary.audioUrl,
    fallbackYoutubeVideoIds: mergedFallbacks.length > 0 ? mergedFallbacks : undefined,
    playbackSources: sourceMap.size > 0 ? Array.from(sourceMap.values()) : undefined,
    collaboratingArtists: mergedCollabs,
    singers: mergedCollabs.length > 0 ? mergedCollabs : winner.singers,
    providerMappings: {
      ...(secondary.providerMappings || {}),
      ...(winner.providerMappings || {}),
    },
  };
  merged.metadataCompleteness = computeMetadataCompleteness(merged);
  return merged;
}

function indexIdentifierKeys(song: SongDTO): void {
  if (song.normalizedKey) catalogByNormKey.set(song.normalizedKey, song.id);
  if (song.isrc) catalogByIsrc.set(song.isrc.toUpperCase(), song.id);
  if (song.recordingMbid) catalogByMbid.set(song.recordingMbid.toLowerCase(), song.id);
  if (song.youtubeVideoId) catalogByYoutubeId.set(song.youtubeVideoId, song.id);
}

function findDuplicateTargetId(song: SongDTO): string | undefined {
  if (catalogById.has(song.id)) return song.id;
  if (song.youtubeVideoId) {
    const hit = catalogByYoutubeId.get(song.youtubeVideoId);
    if (hit && catalogById.has(hit)) return hit;
  }
  if (song.isrc) {
    const hit = catalogByIsrc.get(song.isrc.toUpperCase());
    if (hit && catalogById.has(hit)) return hit;
  }
  if (song.recordingMbid) {
    const hit = catalogByMbid.get(song.recordingMbid.toLowerCase());
    if (hit && catalogById.has(hit)) return hit;
  }
  if (song.normalizedKey) {
    const hit = catalogByNormKey.get(song.normalizedKey);
    if (hit && catalogById.has(hit)) return hit;
  }
  return undefined;
}

function addSongToMemoryIndex(raw: SongDTO): "inserted" | "upgraded" | "duplicate" | "rejected" {
  if (!raw.id || !raw.title?.trim() || !raw.artist?.trim()) return "rejected";
  if (REJECT_TITLE_PATTERNS.test(raw.title)) return "rejected";
  if (!isValidArtworkUrl(raw.coverUrl)) return "rejected";
  if (raw.duration > 0 && raw.duration < 45) return "rejected";

  const contentVerdict = classifyMusicContent({
    id: raw.id,
    title: raw.title,
    artist: raw.artist,
    singer: raw.singer,
    album: raw.album,
    genre: raw.genre,
    language: raw.language,
    duration: raw.duration,
    durationMs: raw.durationMs,
    officialLabel: raw.officialLabel,
    provider: raw.provider,
    playbackType: raw.playbackType,
  });
  if (!contentVerdict.allowed) return "rejected";

  const song: SongDTO = {
    ...enrichSongRecord(raw),
    contentClassification: contentVerdict.classification,
  };
  const dupTargetId = findDuplicateTargetId(song);

  if (dupTargetId) {
    const existing = catalogById.get(dupTargetId);
    if (existing) {
      const merged = mergeCatalogSongMetadata(existing, song);
      mergedDuplicatesCounter += 1;
      // Preserve existing ID as primary key unless incoming ID strictly upgrades playback
      if (songPriorityRank(song) > songPriorityRank(existing) && dupTargetId !== song.id) {
        catalogById.delete(dupTargetId);
        catalogById.set(song.id, merged);
        indexIdentifierKeys(merged);
        return "upgraded";
      }
      catalogById.set(dupTargetId, { ...merged, id: dupTargetId });
      indexIdentifierKeys({ ...merged, id: dupTargetId });
      return "duplicate";
    }
  }

  catalogById.set(song.id, song);
  indexIdentifierKeys(song);
  return "inserted";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runHindiBollywoodImport(options?: {
  targetCount?: number;
  maxSeeds?: number;
  includeYouTube?: boolean;
}): Promise<ImportState & { stats: ReturnType<typeof computeMemoryStats> }> {
  if (importState.running) {
    return { ...importState, stats: computeMemoryStats() };
  }

  const targetCount = Math.min(Math.max(100, options?.targetCount || 1500), 3000);
  const seeds = HINDI_BOLLYWOOD_SEEDS.slice(0, options?.maxSeeds || HINDI_BOLLYWOOD_SEEDS.length);
  const useYouTube = options?.includeYouTube !== false && getYouTubeProvider().isConfigured();

  importState.running = true;
  importState.lastStartedAt = new Date().toISOString();
  importState.importedThisRun = 0;
  importState.duplicatesSkipped = 0;
  importState.rejectedInvalid = 0;
  importState.errors = [];
  importState.queriesCompleted = 0;
  importState.dbPersistedCount = 0;
  importState.queriesTotal =
    (getJamendoProvider().isConfigured() ? JAMENDO_HINDI_TAGS.length : 0) +
    (useYouTube ? YOUTUBE_HINDI_QUERIES.length : 0) +
    seeds.length;

  const itunes = getITunesProvider();
  const jamendo = getJamendoProvider();
  const youtube = getYouTubeProvider();
  const newlyCollected: SongDTO[] = [];

  try {
    // 1. Prioritize verified full-length Jamendo Creative Commons Indian/Hindi catalog
    if (jamendo.isConfigured()) {
      for (const tag of JAMENDO_HINDI_TAGS) {
        if (catalogById.size >= targetCount) break;
        try {
          const res = await jamendo.search({ query: "", genre: tag, page: 1, limit: 50 });
          for (const s of res.songs) {
            const enriched = enrichSongRecord(
              s,
              tag === "mantra"
                ? "Devotional"
                : tag === "raga" || tag === "sitar" || tag === "tabla"
                ? "Classical"
                : "Indian Independent",
              tag === "bollywood" || tag === "hindi" ? "Hindi" : "Hindi/Instrumental"
            );
            const outcome = addSongToMemoryIndex(enriched);
            if (outcome === "inserted" || outcome === "upgraded") {
              newlyCollected.push(enriched);
              importState.importedThisRun += 1;
            } else if (outcome === "duplicate") {
              importState.duplicatesSkipped += 1;
            } else {
              importState.rejectedInvalid += 1;
            }
          }
        } catch (err) {
          importState.errors.push(`Jamendo tag "${tag}": ${err instanceof Error ? err.message : "failed"}`);
        }
        importState.queriesCompleted += 1;
        await delay(100);
      }
    }

    // 2. Import real official embeddable full-length Hindi/Bollywood YouTube IFrame tracks
    if (useYouTube) {
      for (const yq of YOUTUBE_HINDI_QUERIES) {
        if (catalogById.size >= targetCount) break;
        try {
          const res = await youtube.search({ query: yq.query, genre: yq.genre, limit: 20 });
          for (const s of res.songs) {
            const enriched = enrichSongRecord(s, yq.genre, yq.language);
            const outcome = addSongToMemoryIndex(enriched);
            if (outcome === "inserted" || outcome === "upgraded") {
              newlyCollected.push(enriched);
              importState.importedThisRun += 1;
            } else if (outcome === "duplicate") {
              importState.duplicatesSkipped += 1;
            } else {
              importState.rejectedInvalid += 1;
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "failed";
          importState.errors.push(`YouTube query "${yq.query}": ${msg}`);
          if (/quota|rate limit|429|resource_exhausted/i.test(msg)) {
            importState.queriesCompleted += 1;
            break;
          }
        }
        importState.queriesCompleted += 1;
        await delay(150);
      }
    }

    // 3. Import authentic Hindi/Bollywood metadata & 600x600 artwork from iTunes India storefront
    //    NOTE: iTunes entries are strictly flagged preview_only / fullPlaybackAvailable: false!
    for (const seed of seeds) {
      if (catalogById.size >= targetCount) break;
      try {
        const res = await itunes.search({
          query: seed.term,
          genre: seed.genre,
          page: 1,
          limit: 50,
          country: "IN",
        });
        for (const s of res.songs) {
          const enriched = enrichSongRecord(s, seed.genre, seed.language);
          const outcome = addSongToMemoryIndex(enriched);
          if (outcome === "inserted" || outcome === "upgraded") {
            newlyCollected.push(enriched);
            importState.importedThisRun += 1;
          } else if (outcome === "duplicate") {
            importState.duplicatesSkipped += 1;
          } else {
            importState.rejectedInvalid += 1;
          }
        }
      } catch (err) {
        importState.errors.push(`iTunes seed "${seed.term}": ${err instanceof Error ? err.message : "failed"}`);
      }
      importState.queriesCompleted += 1;
      await delay(100);
    }

    // 4. Persist ALL real fetched records into PostgreSQL whenever DATABASE_URL is connected
    if (newlyCollected.length > 0 && isDatabaseConfigured()) {
      await upsertSongs(newlyCollected);
      if (isDatabaseReady()) {
        const pool = getPool();
        if (pool) {
          try {
            const cnt = await pool.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM songs");
            importState.dbPersistedCount = Number(cnt.rows[0]?.cnt || 0);
          } catch {
            // error already captured in db health
          }
        }
      }
    }

    importState.lastCompletedAt = new Date().toISOString();
  } finally {
    importState.running = false;
  }

  return { ...importState, stats: computeMemoryStats() };
}

/**
 * Public catalog snapshot — strictly filters out scheduled, delayed, postponed, or unreleased songs.
 */
export function getAllCatalogSongsSnapshot(nowMs = Date.now()): SongDTO[] {
  return Array.from(catalogById.values()).filter((s) => isSongPubliclyReleased(s, nowMs));
}

/**
 * Internal & admin catalog snapshot — includes pre-release / scheduled entries.
 */
export function getAllCatalogRecordsIncludingScheduled(): SongDTO[] {
  return Array.from(catalogById.values());
}

export function getScheduledCatalogRecords(nowMs = Date.now()): SongDTO[] {
  return Array.from(catalogById.values()).filter((s) => !isSongPubliclyReleased(s, nowMs));
}

export function setCatalogSongReleaseState(
  songId: string,
  patch: {
    releaseStatus: SongDTO["releaseStatus"];
    isPublished: boolean;
    releaseDate?: string;
    publishAtUtc?: string;
  }
): SongDTO | null {
  const existing = catalogById.get(songId);
  if (!existing) return null;
  const updated: SongDTO = {
    ...existing,
    releaseStatus: patch.releaseStatus,
    isPublished: patch.isPublished,
    releaseDate: patch.releaseDate ?? existing.releaseDate,
    releaseYear: patch.releaseDate ? patch.releaseDate.slice(0, 4) : existing.releaseYear,
    publishAtUtc: patch.publishAtUtc ?? existing.publishAtUtc,
  };
  catalogById.set(songId, updated);
  if (isDatabaseConfigured() && isDatabaseReady()) {
    void upsertSongs([updated]);
  }
  return updated;
}

export function getCatalogDuplicatesMergedTotal(): number {
  return mergedDuplicatesCounter;
}

export function resolveCatalogDuplicates(): { beforeCount: number; afterCount: number; mergedCount: number } {
  const all = Array.from(catalogById.values());
  const beforeCount = all.length;
  catalogById.clear();
  catalogByNormKey.clear();
  catalogByIsrc.clear();
  catalogByMbid.clear();
  catalogByYoutubeId.clear();
  let mergedCount = 0;

  for (const s of all) {
    const res = addSongToMemoryIndex(s);
    if (res === "duplicate" || res === "upgraded") mergedCount += 1;
  }
  return {
    beforeCount,
    afterCount: catalogById.size,
    mergedCount,
  };
}

export function computeMemoryStats(nowMs = Date.now()) {
  const allIncludingScheduled = Array.from(catalogById.values());
  const all = allIncludingScheduled.filter((s) => isSongPubliclyReleased(s, nowMs));
  const scheduledUnreleasedCount = allIncludingScheduled.length - all.length;

  let fullLengthStreamCount = 0;
  let fullLengthYouTubeCount = 0;
  let previewOnlyCount = 0;
  let unavailableCount = 0;
  let withArtworkCount = 0;
  let hindiBollywoodCount = 0;
  let completenessTotal = 0;

  const byProvider: Record<string, number> = {};
  const byGenre: Record<string, number> = {};
  const byLanguage: Record<string, number> = {};
  const artistSet = new Set<string>();
  const albumSet = new Set<string>();

  for (const s of all) {
    if (s.coverUrl) withArtworkCount += 1;
    completenessTotal += s.metadataCompleteness ?? computeMetadataCompleteness(s);
    const primaryArtist = (s.singers?.[0] || s.artist.split(",")[0] || s.artist).trim().toLowerCase();
    if (primaryArtist) artistSet.add(primaryArtist);
    const alb = (s.album || "").trim().toLowerCase();
    if (alb && alb !== "single") albumSet.add(alb);

    if (
      /hindi|punjabi|haryanvi/i.test(s.language || "") ||
      /bollywood|bhajan|devotional|romantic|punjabi|haryanvi|retro|90s|indie hindi|sad|party|dance/i.test(s.genre || "")
    ) {
      hindiBollywoodCount += 1;
    }

    if (s.fullPlaybackAvailable && s.playbackSource === "jamendo_stream") {
      fullLengthStreamCount += 1;
    } else if (s.fullPlaybackAvailable && s.playbackSource === "youtube_iframe") {
      fullLengthYouTubeCount += 1;
    } else if (s.fullTrackStatus === "preview_only" || s.playbackType === "preview") {
      previewOnlyCount += 1;
    } else {
      unavailableCount += 1;
    }

    byProvider[s.provider] = (byProvider[s.provider] || 0) + 1;
    byGenre[s.genre] = (byGenre[s.genre] || 0) + 1;
    const lang = s.language || "Hindi";
    byLanguage[lang] = (byLanguage[lang] || 0) + 1;
  }

  return {
    totalSongs: all.length,
    scheduledUnreleasedCount,
    uniqueArtists: artistSet.size,
    uniqueAlbums: albumSet.size,
    hindiBollywoodCount,
    fullLengthTotal: fullLengthStreamCount + fullLengthYouTubeCount,
    fullLengthStreamCount,
    fullLengthYouTubeCount,
    previewOnlyCount,
    unavailableCount,
    withArtworkCount,
    avgMetadataCompleteness: all.length > 0 ? Math.round(completenessTotal / all.length) : 0,
    duplicatesMerged: mergedDuplicatesCounter,
    byProvider,
    byGenre,
    byLanguage,
  };
}

export async function getCatalogStats() {
  const dbReady = isDatabaseReady();
  if (dbReady) {
    const pool = getPool();
    if (pool) {
      try {
        const totals = await pool.query<{
          total: string;
          unique_artists: string;
          unique_albums: string;
          hindi_bollywood: string;
          full_stream: string;
          full_youtube: string;
          preview_only: string;
          unavailable: string;
          with_artwork: string;
          scheduled_cnt: string;
        }>(`
          SELECT
            COUNT(*) FILTER (WHERE is_published = TRUE AND release_status = 'published')::text AS total,
            COUNT(DISTINCT LOWER(artist)) FILTER (WHERE is_published = TRUE)::text AS unique_artists,
            COUNT(DISTINCT NULLIF(LOWER(album), 'single')) FILTER (WHERE is_published = TRUE)::text AS unique_albums,
            COUNT(*) FILTER (WHERE is_published = TRUE AND (language ILIKE '%hindi%' OR language ILIKE '%punjabi%' OR genre ILIKE '%bollywood%' OR genre ILIKE '%bhajan%' OR genre ILIKE '%devotional%'))::text AS hindi_bollywood,
            COUNT(*) FILTER (WHERE is_published = TRUE AND full_playback_available = TRUE AND playback_source = 'jamendo_stream')::text AS full_stream,
            COUNT(*) FILTER (WHERE is_published = TRUE AND full_playback_available = TRUE AND playback_source = 'youtube_iframe')::text AS full_youtube,
            COUNT(*) FILTER (WHERE is_published = TRUE AND (full_track_status = 'preview_only' OR (full_playback_available = FALSE AND playback_type = 'preview')))::text AS preview_only,
            COUNT(*) FILTER (WHERE is_published = TRUE AND full_playback_available = FALSE AND playback_type = 'unavailable')::text AS unavailable,
            COUNT(*) FILTER (WHERE is_published = TRUE AND cover_url <> '')::text AS with_artwork,
            COUNT(*) FILTER (WHERE is_published = FALSE OR release_status <> 'published')::text AS scheduled_cnt
          FROM songs
        `);
        const provRows = await pool.query<{ provider: string; cnt: string }>(
          `SELECT provider, COUNT(*)::text AS cnt FROM songs WHERE is_published = TRUE GROUP BY provider`
        );
        const genreRows = await pool.query<{ genre: string; cnt: string }>(
          `SELECT genre, COUNT(*)::text AS cnt FROM songs WHERE is_published = TRUE GROUP BY genre ORDER BY COUNT(*) DESC LIMIT 20`
        );
        const r = totals.rows[0];
        const fullStream = Number(r?.full_stream || 0);
        const fullYt = Number(r?.full_youtube || 0);
        return {
          storageMode: "postgresql" as const,
          dbConnected: true,
          totalSongs: Number(r?.total || 0),
          scheduledUnreleasedCount: Number(r?.scheduled_cnt || 0),
          uniqueArtists: Number(r?.unique_artists || 0),
          uniqueAlbums: Number(r?.unique_albums || 0),
          hindiBollywoodCount: Number(r?.hindi_bollywood || 0),
          fullLengthTotal: fullStream + fullYt,
          fullLengthStreamCount: fullStream,
          fullLengthYouTubeCount: fullYt,
          previewOnlyCount: Number(r?.preview_only || 0),
          unavailableCount: Number(r?.unavailable || 0),
          withArtworkCount: Number(r?.with_artwork || 0),
          avgMetadataCompleteness: computeMemoryStats().avgMetadataCompleteness,
          duplicatesMerged: mergedDuplicatesCounter,
          byProvider: Object.fromEntries(provRows.rows.map((x) => [x.provider, Number(x.cnt)])),
          byGenre: Object.fromEntries(genreRows.rows.map((x) => [x.genre, Number(x.cnt)])),
          importer: { ...importState },
        };
      } catch {
        // fall through honestly to memory index
      }
    }
  }

  return {
    storageMode: "memory-index" as const,
    dbConnected: false,
    ...computeMemoryStats(),
    importer: { ...importState },
  };
}

export interface CatalogQueryFilters {
  q?: string;
  genre?: string;
  language?: string;
  artist?: string;
  album?: string;
  year?: string;
  provider?: ProviderId | "all";
  playbackType?: "full" | "preview" | "unavailable" | "all";
  fullOnly?: boolean;
  sort?: "popular" | "newest" | "oldest" | "title" | "duration";
  page?: number;
  limit?: number;
  includeScheduled?: boolean;
  nowMs?: number;
}

export async function queryCatalogSongs(filters: CatalogQueryFilters) {
  const page = Math.max(1, Math.floor(Number(filters.page) || 1));
  const limit = Math.min(Math.max(1, Math.floor(Number(filters.limit) || 24)), 100);
  const offset = (page - 1) * limit;
  const nowMs = filters.nowMs ?? Date.now();

  if (isDatabaseReady() && !filters.includeScheduled) {
    const pool = getPool();
    if (pool) {
      try {
        const where: string[] = [
          `is_published = TRUE`,
          `release_status = 'published'`,
          `(publish_at_utc IS NULL OR publish_at_utc <= $1::timestamptz)`,
        ];
        const params: unknown[] = [new Date(nowMs).toISOString()];

        if (filters.q?.trim()) {
          params.push(filters.q.trim());
          where.push(`(search_vector @@ plainto_tsquery('english', $${params.length}) OR title ILIKE '%' || $${params.length} || '%' OR artist ILIKE '%' || $${params.length} || '%')`);
        }
        if (filters.genre?.trim()) {
          params.push(`%${filters.genre.trim()}%`);
          where.push(`genre ILIKE $${params.length}`);
        }
        if (filters.language?.trim()) {
          params.push(`%${filters.language.trim()}%`);
          where.push(`language ILIKE $${params.length}`);
        }
        if (filters.artist?.trim()) {
          params.push(`%${filters.artist.trim()}%`);
          where.push(`(artist ILIKE $${params.length} OR $${params.length} = ANY(collaborating_artists))`);
        }
        if (filters.album?.trim()) {
          params.push(`%${filters.album.trim()}%`);
          where.push(`album ILIKE $${params.length}`);
        }
        if (filters.year?.trim() && /^\d{4}$/.test(filters.year.trim())) {
          params.push(Number(filters.year.trim()));
          where.push(`EXTRACT(YEAR FROM release_date) = $${params.length}`);
        }
        if (filters.provider && filters.provider !== "all") {
          params.push(filters.provider);
          where.push(`provider = $${params.length}`);
        }
        if (filters.fullOnly) {
          where.push(`full_playback_available = TRUE`);
        } else if (filters.playbackType && filters.playbackType !== "all") {
          params.push(filters.playbackType);
          where.push(`playback_type = $${params.length}`);
        }

        const whereSql = `WHERE ${where.join(" AND ")}`;
        const orderSql =
          filters.sort === "newest"
            ? "ORDER BY release_date DESC NULLS LAST, title ASC"
            : filters.sort === "oldest"
            ? "ORDER BY release_date ASC NULLS LAST, title ASC"
            : filters.sort === "title"
            ? "ORDER BY title ASC"
            : filters.sort === "duration"
            ? "ORDER BY duration_ms DESC"
            : "ORDER BY full_playback_available DESC, release_date DESC NULLS LAST, title ASC";

        const countRes = await pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM songs ${whereSql}`, params);
        const total = Number(countRes.rows[0]?.cnt || 0);

        const dataParams = [...params, limit, offset];
        const rowsRes = await pool.query(
          `SELECT * FROM songs ${whereSql} ${orderSql} LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
          dataParams
        );

        return {
          storageMode: "postgresql" as const,
          page,
          limit,
          total,
          hasMore: offset + rowsRes.rows.length < total,
          songs: rowsRes.rows.map(mapDbRowToSong),
        };
      } catch {
        // fallback cleanly to memory index
      }
    }
  }

  let items = filters.includeScheduled
    ? Array.from(catalogById.values())
    : getAllCatalogSongsSnapshot(nowMs);

  if (filters.q?.trim()) {
    const q = filters.q.trim().toLowerCase();
    items = items.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        (s.singer || "").toLowerCase().includes(q) ||
        (s.artists || []).some((a) => a.toLowerCase().includes(q)) ||
        (s.collaboratingArtists || []).some((a) => a.toLowerCase().includes(q)) ||
        s.album.toLowerCase().includes(q) ||
        s.genre.toLowerCase().includes(q) ||
        (s.officialLabel || "").toLowerCase().includes(q)
    );
  }
  if (filters.genre?.trim()) {
    const g = filters.genre.trim().toLowerCase();
    if (g !== "all" && g !== "trending") {
      items = items.filter(
        (s) =>
          s.genre.toLowerCase().includes(g) ||
          (g === "hindi" && (s.language || "").toLowerCase().includes("hindi")) ||
          (g === "bhajans" && s.genre.toLowerCase().includes("devotional"))
      );
    }
  }
  if (filters.language?.trim()) {
    const l = filters.language.trim().toLowerCase();
    items = items.filter((s) => (s.language || "").toLowerCase().includes(l));
  }
  if (filters.artist?.trim()) {
    const a = filters.artist.trim().toLowerCase();
    items = items.filter(
      (s) =>
        s.artist.toLowerCase().includes(a) ||
        (s.singer || "").toLowerCase().includes(a) ||
        (s.artists || []).some((x) => x.toLowerCase().includes(a)) ||
        (s.collaboratingArtists || []).some((x) => x.toLowerCase().includes(a))
    );
  }
  if (filters.album?.trim()) {
    const al = filters.album.trim().toLowerCase();
    items = items.filter(
      (s) => s.album.toLowerCase().includes(al) || (s.albumId || "").toLowerCase() === al
    );
  }
  if (filters.year?.trim()) {
    const y = filters.year.trim();
    items = items.filter((s) => s.releaseYear === y);
  }
  if (filters.provider && filters.provider !== "all") {
    items = items.filter((s) => s.provider === filters.provider);
  }
  if (filters.fullOnly) {
    items = items.filter((s) => s.fullPlaybackAvailable);
  } else if (filters.playbackType && filters.playbackType !== "all") {
    items = items.filter((s) => s.playbackType === filters.playbackType);
  }

  if (filters.sort === "newest") {
    items.sort((a, b) => (b.releaseDate || "").localeCompare(a.releaseDate || ""));
  } else if (filters.sort === "oldest") {
    items.sort((a, b) => (a.releaseDate || "").localeCompare(b.releaseDate || ""));
  } else if (filters.sort === "title") {
    items.sort((a, b) => a.title.localeCompare(b.title));
  } else if (filters.sort === "duration") {
    items.sort((a, b) => b.duration - a.duration);
  } else {
    items.sort(
      (a, b) =>
        songPriorityRank(b) - songPriorityRank(a) ||
        (b.releaseDate || "").localeCompare(a.releaseDate || "")
    );
  }

  const total = items.length;
  const pageSongs = items.slice(offset, offset + limit);

  return {
    storageMode: "memory-index" as const,
    page,
    limit,
    total,
    hasMore: offset + pageSongs.length < total,
    songs: pageSongs,
  };
}

export function getCatalogAlbumTracks(albumIdOrTitle: string, nowMs = Date.now()): SongDTO[] {
  const needle = albumIdOrTitle.trim().toLowerCase();
  return getAllCatalogSongsSnapshot(nowMs)
    .filter(
      (s) =>
        (s.albumId || "").toLowerCase() === needle ||
        s.album.toLowerCase() === needle ||
        s.album.toLowerCase().includes(needle)
    )
    .sort((a, b) => songPriorityRank(b) - songPriorityRank(a) || a.title.localeCompare(b.title));
}

export function getCatalogArtistTracks(artistQuery: string, nowMs = Date.now()): SongDTO[] {
  const needle = artistQuery.trim().toLowerCase();
  return getAllCatalogSongsSnapshot(nowMs)
    .filter(
      (s) =>
        s.artist.toLowerCase().includes(needle) ||
        (s.singer || "").toLowerCase().includes(needle) ||
        (s.artists || []).some((a) => a.toLowerCase().includes(needle)) ||
        (s.collaboratingArtists || []).some((a) => a.toLowerCase().includes(needle))
    )
    .sort((a, b) => songPriorityRank(b) - songPriorityRank(a) || (b.releaseDate || "").localeCompare(a.releaseDate || ""));
}

export function getCatalogSongById(id: string, includeScheduled = false): SongDTO | null {
  const found = catalogById.get(id) || null;
  if (!found) return null;
  if (!includeScheduled && !isSongPubliclyReleased(found)) return null;
  return found;
}

export function ingestSongsIntoCatalog(
  songs: SongDTO[],
  options?: { persistToDb?: boolean; persistSnapshot?: boolean }
): { inserted: number; upgraded: number; duplicates: number; rejected: number; acceptedSongs: SongDTO[] } {
  let inserted = 0;
  let upgraded = 0;
  let duplicates = 0;
  let rejected = 0;
  const acceptedSongs: SongDTO[] = [];

  for (const s of songs) {
    const outcome = addSongToMemoryIndex(s);
    if (outcome === "inserted") {
      inserted += 1;
      acceptedSongs.push(catalogById.get(s.id) || enrichSongRecord(s));
    } else if (outcome === "upgraded") {
      upgraded += 1;
      acceptedSongs.push(catalogById.get(s.id) || enrichSongRecord(s));
    } else if (outcome === "duplicate") {
      duplicates += 1;
    } else {
      rejected += 1;
    }
  }

  if (acceptedSongs.length > 0) {
    if (options?.persistSnapshot !== false) {
      persistDiscoveredCatalogSnapshot();
    }
    if (options?.persistToDb !== false && isDatabaseConfigured() && isDatabaseReady()) {
      void upsertSongs(acceptedSongs);
    }
  }
  return { inserted, upgraded, duplicates, rejected, acceptedSongs };
}

function makeUniqueId(candidate: string, fallbackSlug: string, usedIds: Set<string>): string {
  let id = !usedIds.has(candidate) ? candidate : fallbackSlug;
  if (usedIds.has(id)) {
    let n = 2;
    while (usedIds.has(`${fallbackSlug}-${n}`)) n += 1;
    id = `${fallbackSlug}-${n}`;
  }
  usedIds.add(id);
  return id;
}

export function getCatalogArtists(q?: string, limit = 40, nowMs = Date.now()): ArtistDTO[] {
  const map = new Map<string, ArtistDTO & { trackCount: number }>();
  const usedIds = new Set<string>();
  const needle = (q || "").trim().toLowerCase();

  for (const s of getAllCatalogSongsSnapshot(nowMs)) {
    const rawPrimary = (s.singers?.[0] || s.artist.split(/[,;]/)[0] || s.artist)
      .split(";")[0]
      .trim();
    if (!rawPrimary) continue;
    const primary = canonicalizeArtistName(rawPrimary) || rawPrimary;
    if (isNonArtistCreditName(primary)) continue;
    if (
      needle &&
      !primary.toLowerCase().includes(needle) &&
      !rawPrimary.toLowerCase().includes(needle)
    ) {
      continue;
    }
    const slug = slugifyArtistName(primary);
    const existing = map.get(slug);
    if (existing) {
      existing.trackCount += 1;
    } else {
      const slugId = `artist:${slug}`;
      const rawId = s.artistId && !s.artistId.endsWith(":") && !/^artist:/.test(s.artistId) ? s.artistId : slugId;
      const id = makeUniqueId(rawId, slugId, usedIds);
      const portrait = getVerifiedArtistPortrait(primary);
      map.set(slug, {
        id,
        name: primary,
        normalizedName: primary.toLowerCase(),
        genre: s.genre,
        coverUrl: portrait.profileImage,
        profileImage: portrait.profileImage,
        originalImageUrl: portrait.originalImageUrl,
        optimizedImageUrl: portrait.optimizedImageUrl,
        imageSource: portrait.imageSource,
        imageAttribution: portrait.imageAttribution,
        imageVerificationStatus: portrait.imageVerificationStatus,
        imageQualityStatus: portrait.imageQualityStatus,
        cropPosition: portrait.cropPosition,
        lastImageVerifiedAt: portrait.lastImageVerifiedAt,
        sampleTrack: s.title,
        trackCount: 1,
        provider: s.provider,
        externalUrl: s.externalUrl,
      });
    }
  }

  return Array.from(map.values())
    .sort((a, b) => b.trackCount - a.trackCount)
    .slice(0, Math.min(Math.max(1, limit), 200));
}

export function getCatalogAlbums(q?: string, limit = 40, nowMs = Date.now()): AlbumDTO[] {
  const map = new Map<string, AlbumDTO>();
  const usedIds = new Set<string>();
  const needle = (q || "").trim().toLowerCase();

  for (const s of getAllCatalogSongsSnapshot(nowMs)) {
    const title = (s.album || "Single").trim();
    if (!title || title.toLowerCase() === "single") continue;
    if (needle && !title.toLowerCase().includes(needle) && !s.artist.toLowerCase().includes(needle)) continue;
    const key = title.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.trackCount += 1;
    } else {
      const slugId = `album:${key.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown"}`;
      const rawId = s.albumId && !s.albumId.endsWith(":") ? s.albumId : slugId;
      const id = makeUniqueId(rawId, slugId, usedIds);
      map.set(key, {
        id,
        title,
        artist: s.artist,
        coverUrl: s.coverUrl,
        genre: s.genre,
        releaseDate: s.releaseDate,
        releaseYear: s.releaseYear,
        releaseType: s.releaseType,
        trackCount: 1,
        provider: s.provider,
        externalUrl: s.externalUrl,
      });
    }
  }

  return Array.from(map.values())
    .sort((a, b) => (b.releaseDate || "").localeCompare(a.releaseDate || "") || b.trackCount - a.trackCount)
    .slice(0, Math.min(Math.max(1, limit), 100));
}
