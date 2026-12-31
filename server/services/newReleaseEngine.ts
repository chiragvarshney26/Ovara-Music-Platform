import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getPool, isDatabaseReady } from "../db/index.ts";
import { musicBrainzClient, type MusicBrainzRecordingTrack } from "../providers/musicBrainzProvider.ts";
import { getITunesProvider, getSpotifyProvider } from "../providers/providerRegistry.ts";
import { SpotifyApiError } from "../providers/spotifyProvider.ts";
import type {
  AlbumDTO,
  ReleaseStatus,
  ReleaseType,
  ScheduledReleaseRecord,
  SongDTO,
} from "../providers/types.ts";
import {
  discoverAndQueueArtist,
  enqueueRetryJob,
  processRetryQueue,
  recordProviderError,
  runArtistDiscoveryBatch,
  upsertDiscoveredAlbum,
} from "./artistExpansionEngine.ts";
import {
  computePublishAtUtc,
  getAllCatalogSongsSnapshot,
  getCatalogSongById,
  getScheduledCatalogRecords,
  ingestSongsIntoCatalog,
  isSongPubliclyReleased,
  setCatalogSongReleaseState,
} from "./catalogImporter.ts";
import { invalidateRecommendationCaches } from "./recommendationEngine.ts";
import { ensureSearchIndex } from "./searchEngine.ts";
import {
  ALLOWED_NEW_RELEASE_CATEGORIES,
  NEW_RELEASE_MAX_AGE_DAYS,
  buildNewReleaseDedupKey,
  verifyNewReleaseSong,
  type NewReleaseCategory,
} from "./newReleaseFilter.ts";
import {
  ageDaysFromIsoDate,
  buildCatalogEarliestDateIndex,
  buildVerificationCacheKey,
  getCachedReleaseDateVerification,
  persistReleaseVerificationCacheNow,
  pickEarlierIsoDate,
  toIsoDateOnly,
  verifyOriginalReleaseDate,
} from "./releaseDateVerifier.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../data");
const RELEASES_STATE_FILE = path.join(DATA_DIR, "scheduledReleasesState.json");

export type NewReleaseBucket = NewReleaseCategory;

export interface NewReleaseSyncReport {
  runAt: string;
  totalDiscovered: number;
  addedTotal: number;
  addedPerCategory: Record<NewReleaseCategory, number>;
  rejectedNonMusic: number;
  rejectedCategory: number;
  oldSongsRejected: number;
  reuploadsRejected: number;
  unverifiedReleaseDates: number;
  duplicatesPrevented: number;
  verifiedPlaybackCount: number;
  cleanedFromRegistry: number;
  totalEligibleNewSongs: number;
  releasedToday: number;
  releasedLast7Days: number;
  releasedLast30Days: number;
  rejectionSamples: Array<{ title: string; reason: string; detail?: string }>;
  popularitySource: "youtube_api" | "provider_recency_only";
  lastSuccessfulSyncAt: string;
  errors: string[];
}

// Strictly limited to the 5 permitted OVARA New Releases music categories (NO Tamil/Telugu/Bhojpuri/podcasts/dialogues)
const RELEASE_DISCOVERY_QUERIES: Array<{
  term: string;
  genre: string;
  language: string;
  country: "IN" | "US";
  expectedCategory: NewReleaseCategory;
}> = [
  { term: "Bollywood new song 2026", genre: "Bollywood", language: "Hindi", country: "IN", expectedCategory: "hindi" },
  { term: "Bollywood new album 2026", genre: "Bollywood", language: "Hindi", country: "IN", expectedCategory: "hindi" },
  { term: "Hindi new single 2026", genre: "Hindi Pop", language: "Hindi", country: "IN", expectedCategory: "hindi" },
  { term: "Punjabi new song 2026", genre: "Punjabi", language: "Punjabi", country: "IN", expectedCategory: "punjabi" },
  { term: "Punjabi new release 2026", genre: "Punjabi", language: "Punjabi", country: "IN", expectedCategory: "punjabi" },
  { term: "New pop single 2026", genre: "Pop", language: "English", country: "US", expectedCategory: "english" },
  { term: "New English hip hop song 2026", genre: "Hip-Hop/Rap", language: "English", country: "US", expectedCategory: "english" },
  { term: "Haryanvi new song 2026", genre: "Haryanvi", language: "Haryanvi", country: "IN", expectedCategory: "haryanvi" },
  { term: "New bhajan devotional song 2026", genre: "Devotional", language: "Hindi", country: "IN", expectedCategory: "devotional" },
  { term: "Latest shiv hanuman bhajan 2026", genre: "Devotional", language: "Hindi", country: "IN", expectedCategory: "devotional" },
];

const scheduledReleasesById = new Map<string, ScheduledReleaseRecord>();
const pendingVerificationById = new Map<string, ScheduledReleaseRecord>();
let releaseStateInitialized = false;
let releaseSaveTimer: NodeJS.Timeout | null = null;
let lastReleaseSyncAt: string | null = null;
let lastNewReleaseSyncReport: NewReleaseSyncReport | null = null;
let schedulersStarted = false;

export function getLastNewReleaseSyncReport(): NewReleaseSyncReport | null {
  ensureReleaseStateLoaded();
  return lastNewReleaseSyncReport;
}

export function getPendingVerificationReleasesCount(): number {
  ensureReleaseStateLoaded();
  return pendingVerificationById.size;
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

function persistReleaseStateNow(): void {
  if (releaseSaveTimer) {
    clearTimeout(releaseSaveTimer);
    releaseSaveTimer = null;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      RELEASES_STATE_FILE,
      JSON.stringify({
        records: Array.from(scheduledReleasesById.values()),
        pendingVerification: Array.from(pendingVerificationById.values()),
        lastReleaseSyncAt,
        lastNewReleaseSyncReport,
      }),
      "utf8"
    );
  } catch {
    // Read-only filesystem safe fallback
  }
}

function persistReleaseStateSoon(): void {
  if (releaseSaveTimer) return;
  releaseSaveTimer = setTimeout(() => {
    releaseSaveTimer = null;
    persistReleaseStateNow();
  }, 400);
}

function ensureReleaseStateLoaded(): void {
  if (releaseStateInitialized) return;
  releaseStateInitialized = true;
  try {
    if (fs.existsSync(RELEASES_STATE_FILE)) {
      const raw = fs.readFileSync(RELEASES_STATE_FILE, "utf8");
      const parsed = JSON.parse(raw) as {
        records?: ScheduledReleaseRecord[];
        pendingVerification?: ScheduledReleaseRecord[];
        lastReleaseSyncAt?: string | null;
        lastNewReleaseSyncReport?: NewReleaseSyncReport | null;
      };
      for (const rec of parsed.records || []) {
        if (rec?.id) scheduledReleasesById.set(rec.id, rec);
      }
      for (const rec of parsed.pendingVerification || []) {
        if (rec?.id) pendingVerificationById.set(rec.id, rec);
      }
      if (parsed.lastReleaseSyncAt) {
        lastReleaseSyncAt = parsed.lastReleaseSyncAt;
      }
      if (parsed.lastNewReleaseSyncReport) {
        lastNewReleaseSyncReport = parsed.lastNewReleaseSyncReport;
      }
    }
  } catch {
    // Clean initial state
  }
}

async function persistScheduledReleaseToDb(rec: ScheduledReleaseRecord): Promise<void> {
  if (!isDatabaseReady()) return;
  const pool = getPool();
  if (!pool) return;
  try {
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(rec.releaseDate) ? rec.releaseDate : "2026-01-01";
    const validOrigDate =
      rec.originalReleaseDate && /^\d{4}-\d{2}-\d{2}$/.test(rec.originalReleaseDate)
        ? rec.originalReleaseDate
        : null;
    const validUploadDate =
      rec.providerUploadDate && /^\d{4}-\d{2}-\d{2}$/.test(rec.providerUploadDate)
        ? rec.providerUploadDate
        : null;
    await pool.query(
      `INSERT INTO scheduled_releases (
        id, title, artist, artist_id, album, album_id, release_type, release_date,
        original_release_date, provider_upload_date, catalog_added_at, release_verification_status,
        release_country, release_timezone, publish_at_utc, release_status,
        is_published, genre, language, cover_url, edition, isrc, recording_mbid,
        provider, provider_mappings, discovered_at, published_at, last_checked_at, notes
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)
      ON CONFLICT (id) DO UPDATE SET
        release_date = EXCLUDED.release_date,
        original_release_date = CASE
          WHEN scheduled_releases.original_release_date IS NULL THEN EXCLUDED.original_release_date
          WHEN EXCLUDED.original_release_date IS NULL THEN scheduled_releases.original_release_date
          ELSE LEAST(scheduled_releases.original_release_date, EXCLUDED.original_release_date)
        END,
        provider_upload_date = COALESCE(EXCLUDED.provider_upload_date, scheduled_releases.provider_upload_date),
        release_verification_status = EXCLUDED.release_verification_status,
        release_country = EXCLUDED.release_country,
        release_timezone = EXCLUDED.release_timezone,
        publish_at_utc = EXCLUDED.publish_at_utc,
        release_status = EXCLUDED.release_status,
        is_published = EXCLUDED.is_published,
        published_at = COALESCE(EXCLUDED.published_at, scheduled_releases.published_at),
        last_checked_at = EXCLUDED.last_checked_at,
        notes = EXCLUDED.notes`,
      [
        rec.id,
        rec.title,
        rec.artist,
        rec.artistId || null,
        rec.album || "Single",
        rec.albumId || null,
        rec.releaseType || "single",
        validDate,
        validOrigDate,
        validUploadDate,
        rec.catalogAddedAt ? new Date(rec.catalogAddedAt) : new Date(rec.discoveredAt),
        rec.releaseVerificationStatus || "pending_verification",
        rec.releaseCountry,
        rec.releaseTimezone,
        new Date(rec.publishAtUtc),
        rec.releaseStatus,
        rec.isPublished,
        rec.genre || "Music",
        rec.language || "Hindi",
        rec.coverUrl || "",
        rec.edition || "Standard",
        rec.isrc || null,
        rec.recordingMbid || null,
        rec.provider,
        JSON.stringify(rec.providerMappings || {}),
        new Date(rec.discoveredAt),
        rec.publishedAt ? new Date(rec.publishedAt) : null,
        new Date(rec.lastCheckedAt),
        rec.notes || null,
      ]
    );
  } catch {
    // Non-fatal DB write
  }
}

export interface RegisterReleaseInput {
  song: SongDTO;
  album?: AlbumDTO;
  releaseDate?: string;
  releaseCountry?: string;
  releaseTimezone?: string;
  statusOverride?: ReleaseStatus;
  notes?: string;
  nowMs?: number;
}

/**
 * Registers an upcoming or newly released track/album.
 * Future or delayed/postponed releases are stored privately as `isPublished: false`
 * and excluded from ALL public feeds, search, and recommendations until their exact
 * regional release timestamp arrives.
 */
export function registerOrUpdateRelease(input: RegisterReleaseInput): {
  record: ScheduledReleaseRecord | null;
  published: boolean;
  rejected?: boolean;
  rejectionReason?: string;
  category?: NewReleaseCategory;
} {
  ensureReleaseStateLoaded();
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // Strict music-only & 5-category verification before admitting to New Releases (scheduled pre-releases allowed privately)
  const check = verifyNewReleaseSong(input.song, {
    nowMs,
    allowFutureRelease: true,
    maxAgeDays: NEW_RELEASE_MAX_AGE_DAYS,
  });
  if (!check.eligible) {
    return {
      record: null,
      published: false,
      rejected: true,
      rejectionReason: check.rejectionReason || "ineligible",
    };
  }

  const existingRec = scheduledReleasesById.get(input.song.id);
  const candidateOrigDate = toIsoDateOnly(
    input.song.originalReleaseDate ||
      (input.song.provider !== "youtube" ? input.releaseDate || input.song.releaseDate : undefined)
  );
  // NEVER overwrite an earlier originalReleaseDate with a newer provider upload date!
  const originalReleaseDate = pickEarlierIsoDate(
    existingRec?.originalReleaseDate,
    candidateOrigDate
  );
  const providerUploadDate = toIsoDateOnly(
    input.song.providerUploadDate ||
      existingRec?.providerUploadDate ||
      (input.song.provider === "youtube" ? input.song.releaseDate : undefined)
  );
  const catalogAddedAt = existingRec?.catalogAddedAt || input.song.catalogAddedAt || input.song.importedAt || nowIso;
  const releaseVerificationStatus =
    input.song.releaseVerificationStatus ||
    (originalReleaseDate ? "verified_original" : "pending_verification");

  const releaseDate = originalReleaseDate || (input.releaseDate || input.song.releaseDate || "").slice(0, 10);
  const releaseCountry = (input.releaseCountry || input.song.releaseCountry || "IN").toUpperCase();
  const releaseTimezone =
    input.releaseTimezone ||
    input.song.releaseTimezone ||
    inferTimezoneForCountry(releaseCountry);

  const publishAtUtc =
    computePublishAtUtc(releaseDate, releaseTimezone, releaseCountry) || nowIso;
  const publishMs = Date.parse(publishAtUtc);
  const isFutureDate = Number.isFinite(publishMs) && publishMs > nowMs;

  let releaseStatus: ReleaseStatus;
  let isPublished: boolean;

  if (input.statusOverride === "postponed" || input.statusOverride === "delayed") {
    releaseStatus = input.statusOverride;
    isPublished = false;
  } else if (input.statusOverride === "scheduled" || isFutureDate) {
    releaseStatus = "scheduled";
    isPublished = false;
  } else {
    releaseStatus = "published";
    isPublished = true;
  }

  const enrichedSong: SongDTO = {
    ...input.song,
    releaseDate: releaseDate || input.song.releaseDate,
    releaseYear: (releaseDate || input.song.releaseYear || "").slice(0, 4),
    originalReleaseDate,
    providerUploadDate,
    catalogAddedAt,
    releaseVerificationStatus,
    releaseCountry,
    releaseTimezone,
    publishAtUtc,
    releaseStatus,
    isPublished,
    importedAt: input.song.importedAt || catalogAddedAt,
  };

  ingestSongsIntoCatalog([enrichedSong], { persistToDb: true });

  // Register album status so upcoming albums stay hidden until released
  if (enrichedSong.album && !/^(single|unknown)$/i.test(enrichedSong.album)) {
    upsertDiscoveredAlbum(
      input.album || {
        id: enrichedSong.albumId || `album:${enrichedSong.album.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        title: enrichedSong.album,
        artist: enrichedSong.artist,
        artistId: enrichedSong.artistId,
        coverUrl: enrichedSong.coverUrl,
        genre: enrichedSong.genre,
        language: enrichedSong.language,
        releaseDate: enrichedSong.releaseDate,
        releaseYear: enrichedSong.releaseYear,
        releaseType: enrichedSong.releaseType || "album",
        releaseCountry,
        releaseTimezone,
        publishAtUtc,
        releaseStatus,
        isPublished,
        edition: enrichedSong.edition,
        trackCount: 1,
        provider: enrichedSong.provider,
        externalUrl: enrichedSong.externalUrl,
      },
      { releaseStatus, isPublished, publishAtUtc, releaseCountry, releaseTimezone }
    );
  }

  // Add discovering artists to frontier
  for (const name of enrichedSong.collaboratingArtists || [enrichedSong.artist]) {
    discoverAndQueueArtist(name, "release_discovery", {
      genre: enrichedSong.genre,
      language: enrichedSong.language,
    });
  }

  const record: ScheduledReleaseRecord = {
    id: enrichedSong.id,
    title: enrichedSong.title,
    artist: enrichedSong.artist,
    artistId: enrichedSong.artistId,
    album: enrichedSong.album,
    albumId: enrichedSong.albumId,
    releaseType: enrichedSong.releaseType || "single",
    releaseDate: enrichedSong.releaseDate,
    originalReleaseDate,
    providerUploadDate,
    catalogAddedAt,
    releaseVerificationStatus,
    releaseCountry,
    releaseTimezone,
    publishAtUtc,
    releaseStatus,
    isPublished,
    genre: enrichedSong.genre,
    language: enrichedSong.language || "Hindi",
    coverUrl: enrichedSong.coverUrl,
    edition: enrichedSong.edition,
    isrc: enrichedSong.isrc,
    recordingMbid: enrichedSong.recordingMbid,
    provider: enrichedSong.provider,
    providerMappings: enrichedSong.providerMappings,
    discoveredAt: existingRec?.discoveredAt || nowIso,
    publishedAt: isPublished ? existingRec?.publishedAt || nowIso : undefined,
    lastCheckedAt: nowIso,
    notes: input.notes || existingRec?.notes,
  };

  pendingVerificationById.delete(record.id);

  scheduledReleasesById.set(record.id, record);
  persistReleaseStateSoon();
  void persistScheduledReleaseToDb(record);

  if (isPublished) {
    ensureSearchIndex(true);
    invalidateRecommendationCaches();
  }

  return { record, published: isPublished, category: check.category };
}

/**
 * Handles postponed/delayed releases by updating target date/timezone & hiding until arrival.
 */
export function updateScheduledReleaseSchedule(
  songId: string,
  patch: {
    newReleaseDate: string;
    releaseCountry?: string;
    releaseTimezone?: string;
    status?: "scheduled" | "delayed" | "postponed";
    notes?: string;
    nowMs?: number;
  }
): ScheduledReleaseRecord | null {
  ensureReleaseStateLoaded();
  const nowMs = patch.nowMs ?? Date.now();
  const existing = scheduledReleasesById.get(songId);
  const catalogSong = getCatalogSongById(songId, true);
  if (!existing && !catalogSong) return null;

  const country = (patch.releaseCountry || existing?.releaseCountry || catalogSong?.releaseCountry || "IN").toUpperCase();
  const tz =
    patch.releaseTimezone ||
    existing?.releaseTimezone ||
    catalogSong?.releaseTimezone ||
    inferTimezoneForCountry(country);

  const publishAtUtc =
    computePublishAtUtc(patch.newReleaseDate, tz, country) || new Date(nowMs).toISOString();
  const isFuture = Date.parse(publishAtUtc) > nowMs;
  const nextStatus: ReleaseStatus =
    patch.status === "postponed"
      ? "postponed"
      : isFuture
      ? patch.status || "delayed"
      : "published";
  const isPublished = nextStatus === "published";

  setCatalogSongReleaseState(songId, {
    releaseStatus: nextStatus,
    isPublished,
    releaseDate: patch.newReleaseDate,
    publishAtUtc,
  });

  const record: ScheduledReleaseRecord = {
    id: songId,
    title: existing?.title || catalogSong?.title || "",
    artist: existing?.artist || catalogSong?.artist || "",
    artistId: existing?.artistId || catalogSong?.artistId,
    album: existing?.album || catalogSong?.album || "Single",
    albumId: existing?.albumId || catalogSong?.albumId,
    releaseType: existing?.releaseType || catalogSong?.releaseType || "single",
    releaseDate: patch.newReleaseDate,
    releaseCountry: country,
    releaseTimezone: tz,
    publishAtUtc,
    releaseStatus: nextStatus,
    isPublished,
    genre: existing?.genre || catalogSong?.genre || "Bollywood",
    language: existing?.language || catalogSong?.language || "Hindi",
    coverUrl: existing?.coverUrl || catalogSong?.coverUrl || "",
    edition: existing?.edition || catalogSong?.edition,
    provider: existing?.provider || catalogSong?.provider || "itunes",
    discoveredAt: existing?.discoveredAt || new Date(nowMs).toISOString(),
    publishedAt: isPublished ? new Date(nowMs).toISOString() : undefined,
    lastCheckedAt: new Date(nowMs).toISOString(),
    notes: patch.notes ?? existing?.notes,
  };

  scheduledReleasesById.set(songId, record);
  persistReleaseStateSoon();
  void persistScheduledReleaseToDb(record);
  ensureSearchIndex(true);
  invalidateRecommendationCaches();
  return record;
}

/**
 * Automated release-gate scheduler check.
 * Transitions any scheduled/delayed release whose exact regional `publishAtUtc <= nowMs`
 * into published state, refreshing search & recommendation indexes atomically.
 */
export function evaluateScheduledReleases(nowMs = Date.now()): {
  checkedCount: number;
  publishedIds: string[];
} {
  ensureReleaseStateLoaded();
  const nowIso = new Date(nowMs).toISOString();
  const publishedIds: string[] = [];

  // 1. Sync any scheduled songs already held inside catalogImporter
  for (const song of getScheduledCatalogRecords(0)) {
    if (song.releaseStatus === "postponed") continue;
    const pubUtc =
      song.publishAtUtc ||
      computePublishAtUtc(song.releaseDate, song.releaseTimezone, song.releaseCountry);
    const pubMs = pubUtc ? Date.parse(pubUtc) : NaN;
    if (Number.isFinite(pubMs) && pubMs <= nowMs) {
      setCatalogSongReleaseState(song.id, {
        releaseStatus: "published",
        isPublished: true,
        publishAtUtc: pubUtc,
      });
      publishedIds.push(song.id);
    }
  }

  // 2. Evaluate scheduledReleasesById registry
  let checkedCount = 0;
  for (const rec of scheduledReleasesById.values()) {
    checkedCount += 1;
    if (rec.isPublished || rec.releaseStatus === "postponed") continue;
    const pubMs = Date.parse(rec.publishAtUtc);
    rec.lastCheckedAt = nowIso;
    if (Number.isFinite(pubMs) && pubMs <= nowMs) {
      rec.isPublished = true;
      rec.releaseStatus = "published";
      rec.publishedAt = nowIso;

      setCatalogSongReleaseState(rec.id, {
        releaseStatus: "published",
        isPublished: true,
        releaseDate: rec.releaseDate,
        publishAtUtc: rec.publishAtUtc,
      });

      if (rec.album && !/^(single|unknown)$/i.test(rec.album)) {
        upsertDiscoveredAlbum(
          {
            id: rec.albumId || `album:${rec.album.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
            title: rec.album,
            artist: rec.artist,
            artistId: rec.artistId,
            coverUrl: rec.coverUrl,
            genre: rec.genre,
            language: rec.language,
            releaseDate: rec.releaseDate,
            releaseYear: rec.releaseDate.slice(0, 4),
            releaseType: rec.releaseType,
            releaseCountry: rec.releaseCountry,
            releaseTimezone: rec.releaseTimezone,
            publishAtUtc: rec.publishAtUtc,
            releaseStatus: "published",
            isPublished: true,
            edition: rec.edition,
            trackCount: 1,
            provider: rec.provider,
          },
          {
            releaseStatus: "published",
            isPublished: true,
            publishAtUtc: rec.publishAtUtc,
            releaseCountry: rec.releaseCountry,
            releaseTimezone: rec.releaseTimezone,
          }
        );
      }

      if (!publishedIds.includes(rec.id)) publishedIds.push(rec.id);
      void persistScheduledReleaseToDb(rec);
    }
  }

  if (publishedIds.length > 0) {
    ensureSearchIndex(true);
    invalidateRecommendationCaches();
    persistReleaseStateSoon();
  }

  return { checkedCount, publishedIds };
}

function mbReleaseToSong(mb: MusicBrainzRecordingTrack): SongDTO {
  const tz = inferTimezoneForCountry(mb.releaseCountry);
  return {
    id: `mb-rel:${mb.releaseMbid}:${mb.recordingMbid}`,
    providerTrackId: mb.recordingMbid,
    isrc: mb.isrc,
    recordingMbid: mb.recordingMbid,
    title: mb.title,
    artist: mb.artistCreditName,
    artistId: `artist:${(mb.collaboratingArtists[0] || mb.artistCreditName || "unknown")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")}`,
    album: mb.releaseTitle,
    albumId: `mb-rel:${mb.releaseMbid}`,
    coverUrl: mb.coverArtUrl,
    durationMs: mb.durationMs,
    duration: Math.round((mb.durationMs || 0) / 1000),
    genre: mb.releaseCountry === "IN" ? "Bollywood" : "Pop",
    language: mb.releaseCountry === "IN" ? "Hindi" : "English",
    collaboratingArtists: mb.collaboratingArtists,
    artists: mb.collaboratingArtists,
    releaseDate: mb.releaseDate,
    releaseYear: mb.releaseDate.slice(0, 4),
    releaseType: mb.releaseType,
    releaseCountry: mb.releaseCountry,
    releaseTimezone: tz,
    edition: mb.edition,
    providerMappings: { musicbrainz: mb.recordingMbid },
    audioUrl: "",
    provider: "itunes",
    providerLabel: "MusicBrainz Catalog",
    playbackType: "unavailable",
    playbackAvailability: "unavailable",
    verificationStatus: "unverified",
    playbackSource: "none",
    fullTrackStatus: "metadata_only",
    fullPlaybackAvailable: false,
    license: {
      name: "MusicBrainz Metadata Record",
      terms: "Official metadata entry; playback requires authorized full stream.",
    },
    externalUrl: `https://musicbrainz.org/release/${mb.releaseMbid}`,
  };
}

/**
 * Optional official YouTube Data API v3 view-count enrichment for real momentum ranking.
 * Never fabricates view counts; returns an empty map when YOUTUBE_API_KEY is unset.
 */
async function fetchRealYouTubeViewCounts(videoIds: string[]): Promise<Map<string, number>> {
  const apiKey = (process.env.YOUTUBE_API_KEY || "").trim();
  const map = new Map<string, number>();
  if (!apiKey || videoIds.length === 0) return map;

  const unique = Array.from(new Set(videoIds.filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)))).slice(0, 150);
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    try {
      const url = new URL("https://www.googleapis.com/youtube/v3/videos");
      url.searchParams.set("part", "statistics");
      url.searchParams.set("id", chunk.join(","));
      url.searchParams.set("key", apiKey);
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(4000) });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        items?: Array<{ id?: string; statistics?: { viewCount?: string } }>;
      };
      for (const item of json.items || []) {
        const views = Number(item.statistics?.viewCount);
        if (item.id && Number.isFinite(views) && views > 0) {
          map.set(item.id, Math.round(views));
        }
      }
    } catch {
      // Non-fatal: keep honest provider recency ranking
    }
  }
  return map;
}

/**
 * Safely audits and removes ineligible non-music, dialogue, podcast, trailer, re-upload,
 * and disallowed-category entries from the New Releases registry ONLY.
 * Never deletes shared songs from the main catalog or user playlists.
 */
export async function cleanupIneligibleNewReleases(nowMs = Date.now()): Promise<{
  checked: number;
  removedCount: number;
  removedIds: string[];
  reasonCounts: Record<string, number>;
  oldSongsRejected: number;
  reuploadsRejected: number;
  unverifiedReleaseDates: number;
}> {
  ensureReleaseStateLoaded();
  const removedIds: string[] = [];
  const reasonCounts: Record<string, number> = {};
  const seenDedup = new Set<string>();
  let checked = 0;
  let oldSongsRejected = 0;
  let reuploadsRejected = 0;
  let unverifiedReleaseDates = 0;

  const catalogSnapshot = getAllCatalogSongsSnapshot(nowMs);
  const earliestIndex = buildCatalogEarliestDateIndex(catalogSnapshot);

  // Prefer newest valid records first when deduplicating
  const ordered = Array.from(scheduledReleasesById.values()).sort((a, b) =>
    (b.originalReleaseDate || b.releaseDate || "").localeCompare(
      a.originalReleaseDate || a.releaseDate || ""
    )
  );

  for (const rec of ordered) {
    checked += 1;
    const catSong = getCatalogSongById(rec.id, true);
    const candidate = {
      ...(catSong || {}),
      id: rec.id,
      title: rec.title,
      artist: rec.artist,
      album: rec.album,
      genre: rec.genre,
      language: rec.language,
      releaseDate: rec.releaseDate,
      releaseYear: (rec.originalReleaseDate || rec.releaseDate || "").slice(0, 4),
      originalReleaseDate: pickEarlierIsoDate(rec.originalReleaseDate, catSong?.originalReleaseDate),
      providerUploadDate: rec.providerUploadDate || catSong?.providerUploadDate,
      releaseVerificationStatus: rec.releaseVerificationStatus || catSong?.releaseVerificationStatus,
      releaseCountry: rec.releaseCountry,
      releaseType: rec.releaseType,
      provider: rec.provider,
      coverUrl: rec.coverUrl,
      isrc: rec.isrc || catSong?.isrc,
    };

    // Preserve genuinely scheduled future releases privately (not shown in public feed until publishAtUtc)
    const isFutureScheduled = !rec.isPublished && rec.releaseStatus === "scheduled";

    const origCheck = await verifyOriginalReleaseDate(candidate, {
      nowMs,
      allowFutureRelease: isFutureScheduled,
      catalogEarliestIndex: earliestIndex,
      skipNetworkLookup: true,
    });

    const verifiedCandidate = {
      ...candidate,
      originalReleaseDate: origCheck.originalReleaseDate,
      providerUploadDate: origCheck.providerUploadDate,
      releaseVerificationStatus: origCheck.status,
      releaseType: origCheck.releaseType,
    };

    const check = verifyNewReleaseSong(verifiedCandidate, {
      nowMs,
      maxAgeDays: NEW_RELEASE_MAX_AGE_DAYS,
      allowFutureRelease: isFutureScheduled,
      requireVerifiedOriginal: true,
    });

    if (!check.eligible) {
      scheduledReleasesById.delete(rec.id);
      removedIds.push(rec.id);
      const rKey = check.rejectionReason || "ineligible";
      reasonCounts[rKey] = (reasonCounts[rKey] || 0) + 1;
      if (rKey === "old_release" || origCheck.status === "rejected_old") {
        oldSongsRejected += 1;
      } else if (
        rKey === "reupload_or_remaster" ||
        rKey === "reupload_or_stale_classic" ||
        origCheck.status === "rejected_reupload"
      ) {
        reuploadsRejected += 1;
      } else if (
        rKey === "unverified_original_date" ||
        origCheck.status === "pending_verification"
      ) {
        unverifiedReleaseDates += 1;
        pendingVerificationById.set(rec.id, {
          ...rec,
          originalReleaseDate: origCheck.originalReleaseDate,
          providerUploadDate: origCheck.providerUploadDate,
          releaseVerificationStatus: "pending_verification",
          isPublished: false,
          lastCheckedAt: new Date(nowMs).toISOString(),
          notes: origCheck.note,
        });
      }
      continue;
    }

    // Update record with verified originalReleaseDate without ever overwriting with a newer date
    rec.originalReleaseDate = pickEarlierIsoDate(rec.originalReleaseDate, origCheck.originalReleaseDate);
    rec.providerUploadDate = origCheck.providerUploadDate || rec.providerUploadDate;
    rec.releaseVerificationStatus = "verified_original";
    rec.releaseType = origCheck.releaseType;

    const dedupKey = buildNewReleaseDedupKey(candidate);
    if (seenDedup.has(dedupKey)) {
      scheduledReleasesById.delete(rec.id);
      removedIds.push(rec.id);
      reasonCounts.duplicate = (reasonCounts.duplicate || 0) + 1;
      continue;
    }
    seenDedup.add(dedupKey);
  }

  if (removedIds.length > 0) {
    persistReleaseStateNow();
    if (isDatabaseReady()) {
      const pool = getPool();
      if (pool) {
        try {
          await pool.query(`DELETE FROM scheduled_releases WHERE id = ANY($1::text[])`, [removedIds]);
        } catch {
          // Non-fatal DB cleanup
        }
      }
    }
    invalidateRecommendationCaches();
  }

  persistReleaseVerificationCacheNow();

  return {
    checked,
    removedCount: removedIds.length,
    removedIds,
    reasonCounts,
    oldSongsRejected,
    reuploadsRejected,
    unverifiedReleaseDates,
  };
}

/**
 * Discovers newly released verified music songs daily across strictly the 5 permitted categories
 * (Hindi, Punjabi, English, Haryanvi, Bhajan/Devotional). Filters out dialogues, podcasts,
 * interviews, trailers, teasers, movie scenes, spoken-word, comedy, news, and duplicates.
 */
export async function syncUpcomingAndNewReleases(options?: {
  nowMs?: number;
  includeMusicBrainz?: boolean;
  includeSpotify?: boolean;
  verifyWithNetwork?: boolean;
}): Promise<{
  discoveredCount: number;
  scheduledCount: number;
  publishedImmediateCount: number;
  evaluatedPublishedIds: string[];
  errors: string[];
  report: NewReleaseSyncReport;
}> {
  ensureReleaseStateLoaded();
  const nowMs = options?.nowMs ?? Date.now();
  const verifyWithNetwork = options?.verifyWithNetwork !== false;
  const errors: string[] = [];
  let discoveredCount = 0;
  let scheduledCount = 0;
  let publishedImmediateCount = 0;
  let rejectedNonMusic = 0;
  let rejectedCategory = 0;
  let oldSongsRejected = 0;
  let reuploadsRejected = 0;
  let unverifiedReleaseDates = 0;
  let duplicatesPrevented = 0;
  let verifiedPlaybackCount = 0;
  let networkChecksUsed = 0;
  const MAX_NETWORK_CHECKS = 40;
  const rejectionSamples: Array<{ title: string; reason: string; detail?: string }> = [];
  const addedPerCategory: Record<NewReleaseCategory, number> = {
    hindi: 0,
    punjabi: 0,
    english: 0,
    haryanvi: 0,
    devotional: 0,
  };

  // Cleanup any stale, old (>30d), re-uploaded, or unverified entries from New Releases registry ONLY
  const cleanupRes = await cleanupIneligibleNewReleases(nowMs);
  oldSongsRejected += cleanupRes.oldSongsRejected;
  reuploadsRejected += cleanupRes.reuploadsRejected;
  unverifiedReleaseDates += cleanupRes.unverifiedReleaseDates;

  const catalogSnapshot = getAllCatalogSongsSnapshot(nowMs);
  const earliestIndex = buildCatalogEarliestDateIndex(catalogSnapshot);

  // Pre-seed dedup map with existing clean verified registry entries
  const seenKeys = new Set<string>();
  for (const existing of scheduledReleasesById.values()) {
    seenKeys.add(buildNewReleaseDedupKey(existing));
  }

  const recordCandidate = async (song: SongDTO, expectedCategory?: NewReleaseCategory) => {
    discoveredCount += 1;

    const normalizedSong: SongDTO = {
      ...song,
      language:
        song.language && song.language !== "Unknown"
          ? song.language
          : expectedCategory === "english"
          ? "English"
          : expectedCategory === "punjabi"
          ? "Punjabi"
          : expectedCategory === "haryanvi"
          ? "Haryanvi"
          : "Hindi",
    };

    // Fast pre-check (music-only + 5 categories + 30d window before spending network verification calls)
    const preCheck = verifyNewReleaseSong(normalizedSong, {
      nowMs,
      maxAgeDays: NEW_RELEASE_MAX_AGE_DAYS,
      allowUnverifiedYouTubeUpload: false,
    });
    if (!preCheck.eligible || !preCheck.category) {
      if (preCheck.rejectionReason === "category_not_permitted") {
        rejectedCategory += 1;
      } else if (preCheck.rejectionReason === "old_release") {
        oldSongsRejected += 1;
      } else if (
        preCheck.rejectionReason === "reupload_or_remaster" ||
        preCheck.rejectionReason === "reupload_or_stale_classic"
      ) {
        reuploadsRejected += 1;
      } else if (preCheck.rejectionReason === "unverified_original_date") {
        unverifiedReleaseDates += 1;
      } else {
        rejectedNonMusic += 1;
      }
      if (rejectionSamples.length < 18) {
        rejectionSamples.push({
          title: normalizedSong.title.slice(0, 80),
          reason: preCheck.rejectionReason || "ineligible",
          detail: preCheck.detail,
        });
      }
      return;
    }

    const dedupKey = buildNewReleaseDedupKey(normalizedSong);
    if (seenKeys.has(dedupKey)) {
      duplicatesPrevented += 1;
      return;
    }

    // Strict original release date cross-verification (never trusts re-upload or YouTube upload date!)
    const skipNet = !verifyWithNetwork || networkChecksUsed >= MAX_NETWORK_CHECKS;
    if (!skipNet) networkChecksUsed += 1;

    const origVerify = await verifyOriginalReleaseDate(normalizedSong, {
      nowMs,
      catalogEarliestIndex: earliestIndex,
      skipNetworkLookup: skipNet,
    });

    if (origVerify.status === "rejected_old") {
      oldSongsRejected += 1;
      if (rejectionSamples.length < 18) {
        rejectionSamples.push({
          title: normalizedSong.title.slice(0, 80),
          reason: "old_release",
          detail: origVerify.note,
        });
      }
      return;
    }
    if (origVerify.status === "rejected_reupload") {
      reuploadsRejected += 1;
      if (rejectionSamples.length < 18) {
        rejectionSamples.push({
          title: normalizedSong.title.slice(0, 80),
          reason: "reupload_or_remaster",
          detail: origVerify.note,
        });
      }
      return;
    }
    if (origVerify.status !== "verified_original" || !origVerify.originalReleaseDate) {
      unverifiedReleaseDates += 1;
      pendingVerificationById.set(normalizedSong.id, {
        id: normalizedSong.id,
        title: normalizedSong.title,
        artist: normalizedSong.artist,
        album: normalizedSong.album || "Single",
        releaseType: origVerify.releaseType,
        releaseDate: normalizedSong.releaseDate || "",
        originalReleaseDate: origVerify.originalReleaseDate,
        providerUploadDate: origVerify.providerUploadDate,
        catalogAddedAt: new Date(nowMs).toISOString(),
        releaseVerificationStatus: "pending_verification",
        releaseCountry: normalizedSong.releaseCountry || "IN",
        releaseTimezone: normalizedSong.releaseTimezone || "Asia/Kolkata",
        publishAtUtc: normalizedSong.publishAtUtc || new Date(nowMs).toISOString(),
        releaseStatus: "unreleased",
        isPublished: false,
        genre: normalizedSong.genre,
        language: normalizedSong.language || "Hindi",
        coverUrl: normalizedSong.coverUrl,
        provider: normalizedSong.provider,
        discoveredAt: new Date(nowMs).toISOString(),
        lastCheckedAt: new Date(nowMs).toISOString(),
        notes: origVerify.note,
      });
      return;
    }

    const verifiedSong: SongDTO = {
      ...normalizedSong,
      releaseDate: origVerify.originalReleaseDate,
      releaseYear: origVerify.originalReleaseDate.slice(0, 4),
      originalReleaseDate: origVerify.originalReleaseDate,
      providerUploadDate: origVerify.providerUploadDate,
      catalogAddedAt: normalizedSong.catalogAddedAt || new Date(nowMs).toISOString(),
      releaseVerificationStatus: "verified_original",
      releaseType: origVerify.releaseType,
      releaseOriginNote: origVerify.note,
    };

    const res = registerOrUpdateRelease({ song: verifiedSong, nowMs });
    if (res.rejected || !res.record) {
      rejectedNonMusic += 1;
      return;
    }

    seenKeys.add(dedupKey);
    addedPerCategory[preCheck.category] += 1;
    if (
      verifiedSong.fullPlaybackAvailable ||
      Boolean(verifiedSong.audioUrl) ||
      Boolean(verifiedSong.youtubeVideoId)
    ) {
      verifiedPlaybackCount += 1;
    }
    if (res.published) publishedImmediateCount += 1;
    else scheduledCount += 1;
  };

  const itunes = getITunesProvider();

  // 1. Apple Marketing Tools RSS Top Songs / New Releases (IN + US)
  for (const country of ["IN", "US"] as const) {
    try {
      const rssSongs = await itunes.fetchCountryNewReleases(country, 40);
      for (const s of rssSongs) {
        await recordCandidate(s, country === "US" ? "english" : undefined);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Apple RSS ${country} failed`;
      errors.push(msg);
      enqueueRetryJob({
        jobType: "release_discovery",
        target: `apple-rss:${country}`,
        provider: "itunes",
        errorMessage: msg,
        nowMs,
      });
    }
  }

  // 2. Targeted music-only discovery queries across the 5 permitted categories
  for (const q of RELEASE_DISCOVERY_QUERIES) {
    try {
      const res = await itunes.search({
        query: q.term,
        genre: q.genre,
        page: 1,
        limit: 30,
        country: q.country,
      });
      for (const s of res.songs) {
        await recordCandidate(
          {
            ...s,
            language: s.language || q.language,
            genre: s.genre && s.genre !== "Music" ? s.genre : q.genre,
          },
          q.expectedCategory
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `iTunes query "${q.term}" failed`;
      errors.push(msg);
      recordProviderError({
        provider: "itunes",
        target: q.term,
        message: msg,
        at: new Date(nowMs).toISOString(),
        retryable: true,
      });
    }
  }

  // 3. MusicBrainz upcoming / recent official release discovery
  if (options?.includeMusicBrainz !== false) {
    try {
      const dateStr = new Date(nowMs).toISOString().slice(0, 7);
      const mbReleases = await musicBrainzClient.searchUpcomingOrRecentReleases({
        query: `date:${dateStr} AND (country:IN OR country:US OR country:XW)`,
        limit: 25,
      });
      for (const mb of mbReleases) {
        await recordCandidate(mbReleaseToSong(mb));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "MusicBrainz release discovery failed";
      errors.push(msg);
      enqueueRetryJob({
        jobType: "release_discovery",
        target: "musicbrainz:upcoming",
        provider: "musicbrainz",
        errorMessage: msg,
        nowMs,
      });
    }
  }

  // 4. Spotify browse/new-releases when available
  if (options?.includeSpotify !== false) {
    const spotify = getSpotifyProvider();
    if (spotify.isConfigured() && spotify.isAvailableForAutoSearch()) {
      try {
        const albums = await spotify.getNewReleases("IN", 15);
        for (const alb of albums) {
          const albAge = ageDaysFromIsoDate(alb.releaseDate, nowMs);
          if (albAge !== undefined && albAge > NEW_RELEASE_MAX_AGE_DAYS) {
            oldSongsRejected += 1;
            continue;
          }
          const checkAlb = verifyNewReleaseSong(
            {
              id: `spotify:${alb.id}`,
              title: alb.title,
              artist: alb.artist,
              album: alb.title,
              genre: "Bollywood",
              language: "Hindi",
              releaseDate: alb.releaseDate,
              originalReleaseDate: toIsoDateOnly(alb.releaseDate),
              releaseVerificationStatus: "verified_original",
              provider: "spotify",
            },
            { nowMs, maxAgeDays: NEW_RELEASE_MAX_AGE_DAYS }
          );
          if (!checkAlb.eligible) {
            rejectedNonMusic += 1;
            continue;
          }
          const tz = inferTimezoneForCountry("IN");
          const pubUtc = computePublishAtUtc(alb.releaseDate, tz, "IN");
          const isFuture = pubUtc ? Date.parse(pubUtc) > nowMs : false;
          upsertDiscoveredAlbum({
            id: `spotify:${alb.id}`,
            title: alb.title,
            artist: alb.artist,
            coverUrl: alb.coverUrl,
            genre: "Bollywood",
            language: "Hindi",
            releaseDate: alb.releaseDate,
            releaseYear: alb.releaseDate.slice(0, 4),
            releaseType: alb.releaseType,
            releaseCountry: "IN",
            releaseTimezone: tz,
            publishAtUtc: pubUtc,
            releaseStatus: isFuture ? "scheduled" : "published",
            isPublished: !isFuture,
            trackCount: alb.totalTracks,
            provider: "spotify",
            providerMappings: { spotify: alb.id },
            externalUrl: alb.externalUrl,
          });
        }
      } catch (err) {
        const spErr = err instanceof SpotifyApiError ? err : null;
        if (
          spErr &&
          (spErr.errorType === "forbidden_restriction" ||
            spErr.errorType === "rate_limit" ||
            spErr.errorType === "network_error")
        ) {
          // Optional Spotify supplement handles its own cooldowns without failing overall discovery
        } else {
          const msg = err instanceof Error ? err.message : "Spotify new releases lookup failed";
          errors.push(msg);
        }
      }
    }
  }

  // Optional real YouTube popularity lookup if YOUTUBE_API_KEY is configured
  const ytIdsToCheck = Array.from(scheduledReleasesById.values())
    .slice(0, 100)
    .map((r) => getCatalogSongById(r.id, true)?.youtubeVideoId)
    .filter((id): id is string => Boolean(id));
  const ytViews = await fetchRealYouTubeViewCounts(ytIdsToCheck);
  const popularitySource: "youtube_api" | "provider_recency_only" =
    ytViews.size > 0 ? "youtube_api" : "provider_recency_only";

  const evaluated = evaluateScheduledReleases(nowMs);
  const runAt = new Date(nowMs).toISOString();
  lastReleaseSyncAt = runAt;

  // Compute live eligibility buckets strictly from verified originalReleaseDate within 30d
  const liveFeedStats = computeEligibilityStats(nowMs);

  const report: NewReleaseSyncReport = {
    runAt,
    totalDiscovered: discoveredCount,
    addedTotal: publishedImmediateCount + scheduledCount,
    addedPerCategory,
    rejectedNonMusic,
    rejectedCategory,
    oldSongsRejected,
    reuploadsRejected,
    unverifiedReleaseDates,
    duplicatesPrevented,
    verifiedPlaybackCount,
    cleanedFromRegistry: cleanupRes.removedCount,
    totalEligibleNewSongs: liveFeedStats.totalEligibleNewSongs,
    releasedToday: liveFeedStats.releasedToday,
    releasedLast7Days: liveFeedStats.releasedLast7Days,
    releasedLast30Days: liveFeedStats.releasedLast30Days,
    rejectionSamples,
    popularitySource,
    lastSuccessfulSyncAt: runAt,
    errors,
  };
  lastNewReleaseSyncReport = report;
  persistReleaseStateNow();
  persistReleaseVerificationCacheNow();

  return {
    discoveredCount,
    scheduledCount,
    publishedImmediateCount,
    evaluatedPublishedIds: evaluated.publishedIds,
    errors,
    report,
  };
}

function computeEligibilityStats(nowMs = Date.now()) {
  const feed = getNewReleasesFeed({ limit: 60, nowMs });
  const all = feed.allNewReleases;
  let releasedToday = 0;
  let releasedLast7Days = 0;
  let releasedLast30Days = 0;
  for (const s of all) {
    const age = ageDaysFromIsoDate(s.originalReleaseDate || s.releaseDate, nowMs);
    if (age === undefined || age < 0 || age > NEW_RELEASE_MAX_AGE_DAYS) continue;
    releasedLast30Days += 1;
    if (age <= 7) releasedLast7Days += 1;
    if (age === 0) releasedToday += 1;
  }
  return {
    totalEligibleNewSongs: feed.total,
    releasedToday,
    releasedLast7Days,
    releasedLast30Days,
  };
}

export function classifyNewReleaseBucket(song: SongDTO): NewReleaseBucket | null {
  const check = verifyNewReleaseSong(song, { maxAgeDays: NEW_RELEASE_MAX_AGE_DAYS });
  return check.eligible && check.category ? check.category : null;
}

/**
 * Public New Releases Feed endpoint builder.
 * Strictly returns ONLY verified first-time music releases from the LAST 30 DAYS
 * across the 5 permitted categories (Hindi, Punjabi, English, Haryanvi, Bhajan & Devotional).
 * Never uses YouTube upload dates or metadata insertion dates as originalReleaseDate.
 * Prioritizes: Today -> Yesterday -> Last 7 days -> Last 14 days -> Last 30 days.
 */
export function getNewReleasesFeed(params?: {
  category?: string;
  limit?: number;
  page?: number;
  nowMs?: number;
}) {
  ensureReleaseStateLoaded();
  const nowMs = params?.nowMs ?? Date.now();
  const limit = Math.min(Math.max(1, params?.limit ?? 24), 60);
  const page = Math.max(1, params?.page ?? 1);
  const rawCat = (params?.category || "all").toLowerCase();

  let category = "all";
  if (rawCat === "hindi" || rawCat === "bollywood" || rawCat === "hindi_single" || rawCat === "hindi-singles" || rawCat === "singles") {
    category = "hindi";
  } else if (rawCat === "punjabi") {
    category = "punjabi";
  } else if (rawCat === "english" || rawCat === "international") {
    category = "english";
  } else if (rawCat === "haryanvi") {
    category = "haryanvi";
  } else if (rawCat === "devotional" || rawCat === "bhajan" || rawCat === "bhakti") {
    category = "devotional";
  }

  type RankedEntry = { song: SongDTO; rankScore: number; recencyTier: number; originalReleaseDate: string };
  const buckets: Record<NewReleaseCategory, RankedEntry[]> = {
    hindi: [],
    punjabi: [],
    english: [],
    haryanvi: [],
    devotional: [],
  };
  const allRanked: RankedEntry[] = [];
  const seenDedup = new Set<string>();
  const albumsMap = new Map<string, AlbumDTO>();

  const catalogSnapshot = getAllCatalogSongsSnapshot(nowMs);
  const earliestIndex = buildCatalogEarliestDateIndex(catalogSnapshot);

  // Merge verified registry metadata onto catalog songs without mutating shared catalog objects
  const candidates: SongDTO[] = catalogSnapshot
    .filter((s) => isSongPubliclyReleased(s, nowMs))
    .map((s) => {
      const reg = scheduledReleasesById.get(s.id);
      if (!reg) return s;
      const mergedOrig = pickEarlierIsoDate(reg.originalReleaseDate, s.originalReleaseDate);
      return {
        ...s,
        originalReleaseDate: mergedOrig,
        providerUploadDate: reg.providerUploadDate || s.providerUploadDate,
        catalogAddedAt: reg.catalogAddedAt || s.catalogAddedAt || s.importedAt,
        releaseVerificationStatus: reg.releaseVerificationStatus || s.releaseVerificationStatus,
        releaseType: reg.releaseType || s.releaseType,
      };
    });

  for (const s of candidates) {
    // Reject if an earlier recording exists in catalog older than 30 days (catches re-uploads instantly)
    const verifyKey = buildVerificationCacheKey(s.title, s.artist);
    const earliestByKey = earliestIndex.get(verifyKey);
    const earliestByIsrc =
      s.isrc && s.isrc.trim().length >= 10
        ? earliestIndex.get(`isrc:${s.isrc.trim().toUpperCase()}`)
        : undefined;
    const earliestInCatalog = pickEarlierIsoDate(earliestByKey, earliestByIsrc);
    if (earliestInCatalog) {
      const earliestAge = ageDaysFromIsoDate(earliestInCatalog, nowMs);
      if (earliestAge !== undefined && earliestAge > NEW_RELEASE_MAX_AGE_DAYS) {
        continue;
      }
    }

    // Consult cached cross-provider verification verdict (never lets rejected_old/reupload slip through)
    const cachedVerdict = getCachedReleaseDateVerification(s.title, s.artist);
    if (
      cachedVerdict &&
      (cachedVerdict.status === "rejected_old" || cachedVerdict.status === "rejected_reupload")
    ) {
      continue;
    }

    const mergedSong: SongDTO = cachedVerdict?.originalReleaseDate
      ? {
          ...s,
          originalReleaseDate: pickEarlierIsoDate(
            s.originalReleaseDate,
            cachedVerdict.originalReleaseDate
          ),
          releaseVerificationStatus:
            cachedVerdict.status === "verified_original"
              ? "verified_original"
              : s.releaseVerificationStatus,
        }
      : s;

    // Strict 30-day first-time release verification (never trusts YouTube upload date!)
    const check = verifyNewReleaseSong(mergedSong, {
      nowMs,
      maxAgeDays: NEW_RELEASE_MAX_AGE_DAYS,
      requireVerifiedOriginal: mergedSong.provider === "youtube",
    });
    if (!check.eligible || !check.category || !check.originalReleaseDate) continue;

    const dedupKey = buildNewReleaseDedupKey(mergedSong);
    if (seenDedup.has(dedupKey)) continue;
    seenDedup.add(dedupKey);

    const displaySong: SongDTO = {
      ...s,
      originalReleaseDate: check.originalReleaseDate,
      providerUploadDate: check.providerUploadDate,
      releaseDate: check.originalReleaseDate,
      releaseYear: check.originalReleaseDate.slice(0, 4),
      releaseVerificationStatus: "verified_original",
    };

    const entry: RankedEntry = {
      song: displaySong,
      rankScore: check.rankScore,
      recencyTier: check.recencyTier ?? 4,
      originalReleaseDate: check.originalReleaseDate,
    };
    buckets[check.category].push(entry);
    allRanked.push(entry);

    const albTitle = (s.album || "").trim();
    if (
      albTitle &&
      !/^(single|unknown)$/i.test(albTitle) &&
      (s.releaseType === "album" || s.releaseType === "ep")
    ) {
      const key = `${albTitle.toLowerCase()}::${s.artist.split(",")[0].trim().toLowerCase()}`;
      const ex = albumsMap.get(key);
      if (ex) {
        ex.trackCount += 1;
      } else {
        albumsMap.set(key, {
          id: s.albumId || `album:${key.replace(/[^a-z0-9]+/g, "-")}`,
          title: albTitle,
          artist: s.artist,
          artistId: s.artistId,
          coverUrl: s.coverUrl,
          genre: s.genre,
          language: s.language,
          releaseDate: check.originalReleaseDate,
          releaseYear: check.originalReleaseDate.slice(0, 4),
          releaseType: s.releaseType,
          releaseCountry: s.releaseCountry,
          trackCount: 1,
          provider: s.provider,
          externalUrl: s.externalUrl,
        });
      }
    }
  }

  // Strictly sort: Today -> Yesterday -> Last 7d -> Last 14d -> Last 30d, then by honest rankScore
  const sortRanked = (list: RankedEntry[]): SongDTO[] =>
    list
      .sort((a, b) => {
        if (a.recencyTier !== b.recencyTier) return a.recencyTier - b.recencyTier;
        if (b.originalReleaseDate !== a.originalReleaseDate) {
          return b.originalReleaseDate.localeCompare(a.originalReleaseDate);
        }
        return b.rankScore - a.rankScore;
      })
      .map((item) => item.song);

  const sortedByCat: Record<NewReleaseCategory, SongDTO[]> = {
    hindi: sortRanked(buckets.hindi),
    punjabi: sortRanked(buckets.punjabi),
    english: sortRanked(buckets.english),
    haryanvi: sortRanked(buckets.haryanvi),
    devotional: sortRanked(buckets.devotional),
  };
  const allVerified = sortRanked(allRanked);

  const latestAlbums = Array.from(albumsMap.values())
    .sort((a, b) => (b.releaseDate || "").localeCompare(a.releaseDate || ""))
    .slice(0, 18);

  const selectedList = ALLOWED_NEW_RELEASE_CATEGORIES.includes(category as NewReleaseCategory)
    ? sortedByCat[category as NewReleaseCategory]
    : allVerified;

  const start = (page - 1) * limit;
  const pagedSongs = selectedList.slice(start, start + limit);

  return {
    category,
    page,
    limit,
    total: selectedList.length,
    hasMore: start + pagedSongs.length < selectedList.length,
    songs: pagedSongs,
    latestHindi: sortedByCat.hindi.slice(0, 16),
    latestPunjabi: sortedByCat.punjabi.slice(0, 16),
    latestEnglish: sortedByCat.english.slice(0, 16),
    latestHaryanvi: sortedByCat.haryanvi.slice(0, 16),
    latestDevotional: sortedByCat.devotional.slice(0, 16),
    latestBollywood: sortedByCat.hindi.slice(0, 16),
    latestHindiSingles: [] as SongDTO[],
    latestInternational: sortedByCat.english.slice(0, 16),
    latestRegional: [] as SongDTO[],
    latestAlbums,
    allNewReleases: allVerified.slice(0, 60),
    windowDays: NEW_RELEASE_MAX_AGE_DAYS,
    lastSyncedAt: lastReleaseSyncAt || new Date(nowMs).toISOString(),
  };
}

export function getUpcomingAndScheduledReleasesAdmin(nowMs = Date.now()) {
  ensureReleaseStateLoaded();
  const byId = new Map<string, ScheduledReleaseRecord>(scheduledReleasesById);

  for (const s of getScheduledCatalogRecords(nowMs)) {
    if (!byId.has(s.id)) {
      const tz = s.releaseTimezone || inferTimezoneForCountry(s.releaseCountry);
      byId.set(s.id, {
        id: s.id,
        title: s.title,
        artist: s.artist,
        artistId: s.artistId,
        album: s.album,
        albumId: s.albumId,
        releaseType: (s.releaseType || "single") as ReleaseType,
        releaseDate: s.releaseDate,
        releaseCountry: s.releaseCountry || "IN",
        releaseTimezone: tz,
        publishAtUtc:
          s.publishAtUtc ||
          computePublishAtUtc(s.releaseDate, tz, s.releaseCountry) ||
          new Date(nowMs).toISOString(),
        releaseStatus: s.releaseStatus || "scheduled",
        isPublished: Boolean(s.isPublished),
        genre: s.genre,
        language: s.language || "Hindi",
        coverUrl: s.coverUrl,
        edition: s.edition,
        provider: s.provider,
        discoveredAt: s.importedAt || new Date(nowMs).toISOString(),
        lastCheckedAt: new Date(nowMs).toISOString(),
      });
    }
  }

  const all = Array.from(byId.values());
  const upcoming = all
    .filter((r) => !r.isPublished || r.releaseStatus !== "published")
    .sort((a, b) => a.publishAtUtc.localeCompare(b.publishAtUtc));
  const recentlyPublished = all
    .filter((r) => r.isPublished && r.releaseStatus === "published")
    .sort((a, b) => (b.publishedAt || b.releaseDate).localeCompare(a.publishedAt || a.releaseDate))
    .slice(0, 40);

  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const newlyDiscovered24h = all.filter((r) => Date.parse(r.discoveredAt) >= dayAgo).length;

  return {
    upcoming,
    recentlyPublished,
    upcomingCount: upcoming.length,
    newlyDiscovered24h,
    lastReleaseSyncAt,
  };
}

/**
 * Starts lightweight background schedulers for:
 * 1. Exact release-gate activation every 60s
 * 2. Exponential-backoff retry queue every 2 minutes
 * 3. Incremental artist expansion & upcoming release discovery every 30 minutes
 */
export function startCatalogAndReleaseSchedulers(): void {
  ensureReleaseStateLoaded();
  if (schedulersStarted) return;
  schedulersStarted = true;

  // Immediate evaluation on boot in case previously scheduled releases have crossed release time
  evaluateScheduledReleases(Date.now());

  const gateTimer = setInterval(() => {
    try {
      evaluateScheduledReleases(Date.now());
    } catch {
      // keep scheduler alive
    }
  }, 60_000);
  gateTimer.unref?.();

  const retryTimer = setInterval(() => {
    void processRetryQueue(Date.now()).catch(() => {});
  }, 2 * 60_000);
  retryTimer.unref?.();

  const discoveryTimer = setInterval(() => {
    void syncUpcomingAndNewReleases({ includeMusicBrainz: false }).catch(() => {});
    void runArtistDiscoveryBatch({ batchSize: 4, includeMusicBrainz: false }).catch(() => {});
  }, 24 * 60 * 60_000);
  discoveryTimer.unref?.();

  // Gentle initial warm-up 6 seconds after server startup (non-blocking)
  const warmupTimer = setTimeout(() => {
    void syncUpcomingAndNewReleases({ includeMusicBrainz: false }).catch(() => {});
    void runArtistDiscoveryBatch({ batchSize: 3, includeMusicBrainz: false }).catch(() => {});
  }, 6000);
  warmupTimer.unref?.();
}
