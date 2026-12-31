import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getPool, isDatabaseReady } from "../db/index.ts";
import { musicBrainzClient, type MusicBrainzRecordingTrack } from "../providers/musicBrainzProvider.ts";
import {
  getITunesProvider,
  getJamendoProvider,
  getSpotifyProvider,
  getYouTubeProvider,
} from "../providers/providerRegistry.ts";
import { SpotifyApiError } from "../providers/spotifyProvider.ts";
import type {
  AlbumDTO,
  ArtistDTO,
  ImportJobRecord,
  ProviderId,
  ReleaseStatus,
  ReleaseType,
  SongDTO,
} from "../providers/types.ts";
import {
  buildNormalizedKey,
  computePublishAtUtc,
  getAllCatalogSongsSnapshot,
  getCatalogDuplicatesMergedTotal,
  ingestSongsIntoCatalog,
  isSongPubliclyReleased,
} from "./catalogImporter.ts";
import {
  getVerifiedArtistPortrait,
  isAllowedArtistPortraitUrl,
  resolveAndVerifyArtistPortrait,
} from "./artistPortraitService.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../data");
const STATE_FILE = path.join(DATA_DIR, "artistExpansionState.json");

export type ArtistCategoryBucket =
  | "bollywood"
  | "hindi_indie"
  | "punjabi"
  | "haryanvi"
  | "retro"
  | "devotional"
  | "international"
  | "regional";

interface SeedArtistConfig {
  name: string;
  category: ArtistCategoryBucket;
  language: string;
  genre: string;
  country: "IN" | "US";
}

const EXPANSION_SEED_MATRIX: SeedArtistConfig[] = [
  // Bollywood
  { name: "Arijit Singh", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "Shreya Ghoshal", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "A. R. Rahman", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "Pritam", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "Sonu Nigam", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "Sunidhi Chauhan", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "Jubin Nautiyal", category: "bollywood", language: "Hindi", genre: "Romantic", country: "IN" },
  { name: "Vishal-Shekhar", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "KK", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "Atif Aslam", category: "bollywood", language: "Hindi", genre: "Romantic", country: "IN" },
  { name: "Armaan Malik", category: "bollywood", language: "Hindi", genre: "Romantic", country: "IN" },
  { name: "Badshah", category: "bollywood", language: "Hindi", genre: "Party Bollywood", country: "IN" },
  { name: "Neha Kakkar", category: "bollywood", language: "Hindi", genre: "Party Bollywood", country: "IN" },
  { name: "Sachet-Parampara", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },
  { name: "Vishal Mishra", category: "bollywood", language: "Hindi", genre: "Bollywood", country: "IN" },

  // Hindi Independent
  { name: "Prateek Kuhad", category: "hindi_indie", language: "Hindi", genre: "Indie Hindi", country: "IN" },
  { name: "Anuv Jain", category: "hindi_indie", language: "Hindi", genre: "Indie Hindi", country: "IN" },
  { name: "Amit Trivedi", category: "hindi_indie", language: "Hindi", genre: "Indie Hindi", country: "IN" },
  { name: "The Local Train", category: "hindi_indie", language: "Hindi", genre: "Indie Hindi", country: "IN" },
  { name: "When Chai Met Toast", category: "hindi_indie", language: "Hindi", genre: "Indie Hindi", country: "IN" },
  { name: "Ritviz", category: "hindi_indie", language: "Hindi", genre: "Indie Electronic", country: "IN" },
  { name: "Darshan Raval", category: "hindi_indie", language: "Hindi", genre: "Indie Pop", country: "IN" },
  { name: "King", category: "hindi_indie", language: "Hindi", genre: "Hindi Pop", country: "IN" },
  { name: "Lucky Ali", category: "hindi_indie", language: "Hindi", genre: "Indie Hindi", country: "IN" },
  { name: "Jasleen Royal", category: "hindi_indie", language: "Hindi", genre: "Indie Hindi", country: "IN" },

  // Punjabi
  { name: "Diljit Dosanjh", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "Karan Aujla", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "AP Dhillon", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "Sidhu Moose Wala", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "Shubh", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "Guru Randhawa", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "Harrdy Sandhu", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "Ammy Virk", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "B Praak", category: "punjabi", language: "Punjabi", genre: "Punjabi", country: "IN" },
  { name: "Satinder Sartaaj", category: "punjabi", language: "Punjabi", genre: "Punjabi Sufi", country: "IN" },

  // Haryanvi
  { name: "Masoom Sharma", category: "haryanvi", language: "Haryanvi", genre: "Haryanvi", country: "IN" },
  { name: "Sapna Choudhary", category: "haryanvi", language: "Haryanvi", genre: "Haryanvi", country: "IN" },
  { name: "Renuka Panwar", category: "haryanvi", language: "Haryanvi", genre: "Haryanvi", country: "IN" },
  { name: "Dhanda Nyoliwala", category: "haryanvi", language: "Haryanvi", genre: "Haryanvi", country: "IN" },
  { name: "Raju Punjabi", category: "haryanvi", language: "Haryanvi", genre: "Haryanvi", country: "IN" },
  { name: "Sumit Goswami", category: "haryanvi", language: "Haryanvi", genre: "Haryanvi", country: "IN" },
  { name: "Khasa Aala Chahar", category: "haryanvi", language: "Haryanvi", genre: "Haryanvi", country: "IN" },
  { name: "Gulzaar Chhaniwala", category: "haryanvi", language: "Haryanvi", genre: "Haryanvi", country: "IN" },

  // Retro & Classic Bollywood
  { name: "Kishore Kumar", category: "retro", language: "Hindi", genre: "Retro Bollywood", country: "IN" },
  { name: "Lata Mangeshkar", category: "retro", language: "Hindi", genre: "Retro Bollywood", country: "IN" },
  { name: "Mohammed Rafi", category: "retro", language: "Hindi", genre: "Retro Bollywood", country: "IN" },
  { name: "Asha Bhosle", category: "retro", language: "Hindi", genre: "Retro Bollywood", country: "IN" },
  { name: "Mukesh", category: "retro", language: "Hindi", genre: "Retro Bollywood", country: "IN" },
  { name: "R. D. Burman", category: "retro", language: "Hindi", genre: "Retro Bollywood", country: "IN" },
  { name: "Kumar Sanu", category: "retro", language: "Hindi", genre: "90s Bollywood", country: "IN" },
  { name: "Alka Yagnik", category: "retro", language: "Hindi", genre: "90s Bollywood", country: "IN" },
  { name: "Udit Narayan", category: "retro", language: "Hindi", genre: "90s Bollywood", country: "IN" },
  { name: "Jagjit Singh", category: "retro", language: "Hindi", genre: "Ghazal", country: "IN" },

  // Devotional & Bhajan
  { name: "Hariharan", category: "devotional", language: "Hindi", genre: "Devotional", country: "IN" },
  { name: "Anup Jalota", category: "devotional", language: "Hindi", genre: "Devotional", country: "IN" },
  { name: "Anuradha Paudwal", category: "devotional", language: "Hindi", genre: "Devotional", country: "IN" },
  { name: "Lakhbir Singh Lakkha", category: "devotional", language: "Hindi", genre: "Devotional", country: "IN" },
  { name: "Hansraj Raghuwanshi", category: "devotional", language: "Hindi", genre: "Devotional", country: "IN" },
  { name: "Jaya Kishori", category: "devotional", language: "Hindi", genre: "Devotional", country: "IN" },
  { name: "Kailash Kher", category: "devotional", language: "Hindi", genre: "Devotional", country: "IN" },
  { name: "Suresh Wadkar", category: "devotional", language: "Hindi", genre: "Devotional", country: "IN" },

  // International
  { name: "The Weeknd", category: "international", language: "English", genre: "Pop", country: "US" },
  { name: "Taylor Swift", category: "international", language: "English", genre: "Pop", country: "US" },
  { name: "Coldplay", category: "international", language: "English", genre: "Alternative", country: "US" },
  { name: "Ed Sheeran", category: "international", language: "English", genre: "Pop", country: "US" },
  { name: "Dua Lipa", category: "international", language: "English", genre: "Pop", country: "US" },
  { name: "Billie Eilish", category: "international", language: "English", genre: "Pop", country: "US" },
  { name: "Drake", category: "international", language: "English", genre: "Hip-Hop", country: "US" },
  { name: "Bruno Mars", category: "international", language: "English", genre: "Pop", country: "US" },
  { name: "Imagine Dragons", category: "international", language: "English", genre: "Rock", country: "US" },

  // Regional Indian
  { name: "Anirudh Ravichander", category: "regional", language: "Tamil", genre: "Tamil", country: "IN" },
  { name: "Sid Sriram", category: "regional", language: "Telugu", genre: "Telugu", country: "IN" },
  { name: "Devi Sri Prasad", category: "regional", language: "Telugu", genre: "Telugu", country: "IN" },
  { name: "Thaman S", category: "regional", language: "Telugu", genre: "Telugu", country: "IN" },
  { name: "Ilaiyaraaja", category: "regional", language: "Tamil", genre: "Tamil Classic", country: "IN" },
  { name: "Ajay-Atul", category: "regional", language: "Marathi", genre: "Marathi", country: "IN" },
  { name: "Arijit Singh Bengali", category: "regional", language: "Bengali", genre: "Bengali", country: "IN" },
  { name: "Sanjith Hegde", category: "regional", language: "Kannada", genre: "Kannada", country: "IN" },
];

export interface TrackedArtistRecord extends ArtistDTO {
  normalizedName: string;
  categoryBucket: ArtistCategoryBucket;
  primaryLanguage: string;
  country: "IN" | "US";
  genres: string[];
  languages: string[];
  albumCount: number;
  trackCount: number;
  externalIds: Record<string, string>;
  discoverySource: string;
  syncStatus: "pending" | "syncing" | "synced" | "failed";
  discographySyncedAt?: string;
  lastError?: string;
}

export interface TrackedAlbumRecord extends AlbumDTO {
  normalizedKey: string;
  releaseStatus: ReleaseStatus;
  isPublished: boolean;
  publishAtUtc?: string;
  releaseCountry: string;
  releaseTimezone: string;
  releaseType: ReleaseType;
  edition: string;
}

export interface ProviderErrorEntry {
  provider: string;
  target: string;
  message: string;
  at: string;
  retryable?: boolean;
}

interface PersistedExpansionState {
  artists: TrackedArtistRecord[];
  albums: TrackedAlbumRecord[];
  jobs: ImportJobRecord[];
  providerErrors: ProviderErrorEntry[];
  lastSuccessfulSyncAt: string | null;
}

const artistsByNormName = new Map<string, TrackedArtistRecord>();
const artistsById = new Map<string, TrackedArtistRecord>();
const albumsById = new Map<string, TrackedAlbumRecord>();
const albumsByNormKey = new Map<string, TrackedAlbumRecord>();
const importJobs = new Map<string, ImportJobRecord>();
const providerErrorsLog: ProviderErrorEntry[] = [];

let lastSuccessfulSyncAt: string | null = null;
let stateInitialized = false;
let saveTimer: NodeJS.Timeout | null = null;

export function normalizeArtistSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function makeArtistId(name: string): string {
  const slug = normalizeArtistSlug(name).replace(/\s+/g, "-") || "unknown";
  return `artist:${slug}`;
}

function inferCategoryFromGenreOrLanguage(genre?: string, language?: string): ArtistCategoryBucket {
  const g = (genre || "").toLowerCase();
  const l = (language || "").toLowerCase();
  if (l.includes("haryanvi") || g.includes("haryanvi")) return "haryanvi";
  if (l.includes("punjabi") || g.includes("punjabi")) return "punjabi";
  if (g.includes("bhajan") || g.includes("devotional") || g.includes("bhakti") || g.includes("mantra")) {
    return "devotional";
  }
  if (g.includes("retro") || g.includes("classic") || g.includes("90s") || g.includes("ghazal")) {
    return "retro";
  }
  if (g.includes("indie")) return "hindi_indie";
  if (/(tamil|telugu|marathi|bengali|kannada|malayalam|gujarati|bhojpuri|rajasthani)/i.test(`${l} ${g}`)) {
    return "regional";
  }
  if (l === "english" && !g.includes("bollywood")) return "international";
  return "bollywood";
}

function persistStateSoon(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const payload: PersistedExpansionState = {
        artists: Array.from(artistsByNormName.values()),
        albums: Array.from(albumsById.values()),
        jobs: Array.from(importJobs.values()).slice(-250),
        providerErrors: providerErrorsLog.slice(-120),
        lastSuccessfulSyncAt,
      };
      fs.writeFileSync(STATE_FILE, JSON.stringify(payload), "utf8");
    } catch {
      // Read-only serverless filesystem fallback is safe
    }
  }, 500);
}

function ensureInitialized(): void {
  if (stateInitialized) return;
  stateInitialized = true;

  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedExpansionState>;
      for (const art of parsed.artists || []) {
        if (!art?.name) continue;
        const norm = normalizeArtistSlug(art.name);
        if (!norm) continue;
        const verified = getVerifiedArtistPortrait(art.name);
        const keepOld =
          verified.imageVerificationStatus === "verified"
            ? verified.profileImage
            : isAllowedArtistPortraitUrl(art.coverUrl) && art.imageVerificationStatus === "verified"
            ? art.coverUrl
            : "";
        const rec: TrackedArtistRecord = {
          ...art,
          coverUrl: keepOld,
          profileImage: keepOld,
          imageVerificationStatus: keepOld ? "verified" : "image_pending",
          cropPosition: verified.imageVerificationStatus === "verified" ? verified.cropPosition : art.cropPosition,
          imageSource: verified.imageSource || art.imageSource,
          normalizedName: norm,
          syncStatus: art.syncStatus === "syncing" ? "pending" : art.syncStatus || "pending",
          genres: art.genres || [art.genre || "Bollywood"],
          languages: art.languages || [art.primaryLanguage || "Hindi"],
          externalIds: art.externalIds || {},
          albumCount: art.albumCount || 0,
          trackCount: art.trackCount || 0,
        };
        artistsByNormName.set(norm, rec);
        artistsById.set(rec.id, rec);
      }
      for (const alb of parsed.albums || []) {
        if (!alb?.id || !alb?.title) continue;
        albumsById.set(alb.id, alb);
        albumsByNormKey.set(alb.normalizedKey || buildNormalizedKey(alb.title, alb.artist), alb);
      }
      for (const job of parsed.jobs || []) {
        if (job?.id) {
          importJobs.set(job.id, job.status === "running" ? { ...job, status: "failed" } : job);
        }
      }
      if (Array.isArray(parsed.providerErrors)) {
        providerErrorsLog.push(...parsed.providerErrors.slice(-120));
      }
      if (parsed.lastSuccessfulSyncAt) {
        lastSuccessfulSyncAt = parsed.lastSuccessfulSyncAt;
      }
    }
  } catch {
    // Ignore corrupted state and seed cleanly
  }

  // Ensure comprehensive seed matrix exists across all 8 categories
  for (const seed of EXPANSION_SEED_MATRIX) {
    const norm = normalizeArtistSlug(seed.name);
    if (!norm) continue;
    if (!artistsByNormName.has(norm)) {
      const id = makeArtistId(seed.name);
      const rec: TrackedArtistRecord = {
        id,
        name: seed.name,
        normalizedName: norm,
        genre: seed.genre,
        genres: [seed.genre],
        languages: [seed.language],
        primaryLanguage: seed.language,
        categoryBucket: seed.category,
        country: seed.country,
        coverUrl: "",
        albumCount: 0,
        trackCount: 0,
        externalIds: {},
        discoverySource: "seed_matrix",
        syncStatus: "pending",
        provider: "itunes",
      };
      artistsByNormName.set(norm, rec);
      artistsById.set(id, rec);
    }
  }
}

export function recordProviderError(entry: ProviderErrorEntry): void {
  ensureInitialized();
  providerErrorsLog.push(entry);
  if (providerErrorsLog.length > 150) {
    providerErrorsLog.splice(0, providerErrorsLog.length - 150);
  }
  persistStateSoon();
}

async function persistArtistToDb(rec: TrackedArtistRecord): Promise<void> {
  if (!isDatabaseReady()) return;
  const pool = getPool();
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO artists (
        id, name, normalized_name, genres, languages, cover_url, bio, external_ids,
        album_count, track_count, discovery_source, sync_status, discography_synced_at, last_error, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        genres = EXCLUDED.genres,
        languages = EXCLUDED.languages,
        cover_url = CASE WHEN EXCLUDED.cover_url <> '' THEN EXCLUDED.cover_url ELSE artists.cover_url END,
        external_ids = artists.external_ids || EXCLUDED.external_ids,
        album_count = GREATEST(artists.album_count, EXCLUDED.album_count),
        track_count = GREATEST(artists.track_count, EXCLUDED.track_count),
        sync_status = EXCLUDED.sync_status,
        discography_synced_at = COALESCE(EXCLUDED.discography_synced_at, artists.discography_synced_at),
        last_error = EXCLUDED.last_error,
        updated_at = NOW()`,
      [
        rec.id,
        rec.name,
        rec.normalizedName,
        rec.genres,
        rec.languages,
        rec.coverUrl || "",
        rec.bio || "",
        JSON.stringify(rec.externalIds || {}),
        rec.albumCount,
        rec.trackCount,
        rec.discoverySource,
        rec.syncStatus,
        rec.discographySyncedAt ? new Date(rec.discographySyncedAt) : null,
        rec.lastError || null,
      ]
    );
  } catch {
    // Non-fatal DB write
  }
}

async function persistAlbumToDb(rec: TrackedAlbumRecord): Promise<void> {
  if (!isDatabaseReady()) return;
  const pool = getPool();
  if (!pool) return;
  try {
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(rec.releaseDate || "") ? rec.releaseDate : null;
    await pool.query(
      `INSERT INTO albums (
        id, title, normalized_key, artist_id, artist_name, release_date, release_type,
        release_country, release_timezone, publish_at_utc, release_status, is_published,
        edition, cover_url, genre, language, track_count, provider, provider_mappings, external_url, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,NOW())
      ON CONFLICT (id) DO UPDATE SET
        release_date = COALESCE(EXCLUDED.release_date, albums.release_date),
        release_status = EXCLUDED.release_status,
        is_published = EXCLUDED.is_published,
        publish_at_utc = COALESCE(EXCLUDED.publish_at_utc, albums.publish_at_utc),
        cover_url = CASE WHEN EXCLUDED.cover_url <> '' THEN EXCLUDED.cover_url ELSE albums.cover_url END,
        track_count = GREATEST(albums.track_count, EXCLUDED.track_count),
        provider_mappings = albums.provider_mappings || EXCLUDED.provider_mappings,
        updated_at = NOW()`,
      [
        rec.id,
        rec.title,
        rec.normalizedKey,
        rec.artistId || null,
        rec.artist,
        validDate,
        rec.releaseType,
        rec.releaseCountry,
        rec.releaseTimezone,
        rec.publishAtUtc ? new Date(rec.publishAtUtc) : null,
        rec.releaseStatus,
        rec.isPublished,
        rec.edition,
        rec.coverUrl || "",
        rec.genre || "Music",
        rec.language || "Hindi",
        rec.trackCount || 0,
        rec.provider,
        JSON.stringify(rec.providerMappings || {}),
        rec.externalUrl || "",
      ]
    );
  } catch {
    // Non-fatal
  }
}

async function persistJobToDb(job: ImportJobRecord): Promise<void> {
  if (!isDatabaseReady()) return;
  const pool = getPool();
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO catalog_sync_jobs (
        id, job_type, target, status, tracks_imported, albums_imported,
        duplicates_merged, attempt_count, next_retry_at, last_error, provider,
        started_at, completed_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        tracks_imported = EXCLUDED.tracks_imported,
        albums_imported = EXCLUDED.albums_imported,
        duplicates_merged = EXCLUDED.duplicates_merged,
        attempt_count = EXCLUDED.attempt_count,
        next_retry_at = EXCLUDED.next_retry_at,
        last_error = EXCLUDED.last_error,
        completed_at = EXCLUDED.completed_at`,
      [
        job.id,
        job.jobType,
        job.target,
        job.status,
        job.tracksImported,
        job.albumsImported,
        job.duplicatesMerged,
        job.attemptCount,
        job.nextRetryAt ? new Date(job.nextRetryAt) : null,
        job.error || null,
        job.provider || null,
        new Date(job.startedAt),
        job.completedAt ? new Date(job.completedAt) : null,
      ]
    );
  } catch {
    // Non-fatal
  }
}

/**
 * Adds a newly discovered or collaborating artist into the expansion frontier cleanly.
 */
export function discoverAndQueueArtist(
  name: string,
  source: string,
  hint?: { category?: ArtistCategoryBucket; language?: string; genre?: string; coverUrl?: string }
): TrackedArtistRecord | null {
  ensureInitialized();
  const cleanName = name.trim();
  if (!cleanName || cleanName.length < 2 || /^(various artists|unknown artist|unknown)$/i.test(cleanName)) {
    return null;
  }
  const norm = normalizeArtistSlug(cleanName);
  if (!norm) return null;

  const existing = artistsByNormName.get(norm);
  if (existing) {
    if (hint?.genre && !existing.genres.includes(hint.genre)) existing.genres.push(hint.genre);
    if (hint?.language && !existing.languages.includes(hint.language)) existing.languages.push(hint.language);
    return existing;
  }

  const category = hint?.category || inferCategoryFromGenreOrLanguage(hint?.genre, hint?.language);
  const language = hint?.language || (category === "international" ? "English" : category === "punjabi" ? "Punjabi" : category === "haryanvi" ? "Haryanvi" : "Hindi");
  const id = makeArtistId(cleanName);
  const existingPortrait = getVerifiedArtistPortrait(cleanName);

  const created: TrackedArtistRecord = {
    id,
    name: cleanName,
    normalizedName: norm,
    genre: hint?.genre || "Bollywood",
    genres: [hint?.genre || "Bollywood"],
    languages: [language],
    primaryLanguage: language,
    categoryBucket: category,
    country: category === "international" ? "US" : "IN",
    coverUrl: existingPortrait.profileImage,
    profileImage: existingPortrait.profileImage,
    originalImageUrl: existingPortrait.originalImageUrl,
    optimizedImageUrl: existingPortrait.optimizedImageUrl,
    imageSource: existingPortrait.imageSource,
    imageAttribution: existingPortrait.imageAttribution,
    imageVerificationStatus: existingPortrait.imageVerificationStatus,
    imageQualityStatus: existingPortrait.imageQualityStatus,
    cropPosition: existingPortrait.cropPosition,
    lastImageVerifiedAt: existingPortrait.lastImageVerifiedAt,
    albumCount: 0,
    trackCount: 0,
    externalIds: {},
    discoverySource: source,
    syncStatus: "pending",
    provider: "itunes",
  };

  artistsByNormName.set(norm, created);
  artistsById.set(id, created);
  persistStateSoon();
  void persistArtistToDb(created);

  if (existingPortrait.imageVerificationStatus !== "verified") {
    void resolveAndVerifyArtistPortrait(created.name).then((portrait) => {
      created.coverUrl = portrait.profileImage;
      created.profileImage = portrait.profileImage;
      created.originalImageUrl = portrait.originalImageUrl;
      created.optimizedImageUrl = portrait.optimizedImageUrl;
      created.imageSource = portrait.imageSource;
      created.imageAttribution = portrait.imageAttribution;
      created.imageVerificationStatus = portrait.imageVerificationStatus;
      created.imageQualityStatus = portrait.imageQualityStatus;
      created.cropPosition = portrait.cropPosition;
      created.lastImageVerifiedAt = portrait.lastImageVerifiedAt;
      persistStateSoon();
      void persistArtistToDb(created);
    }).catch(() => {});
  }

  return created;
}

export function upsertDiscoveredAlbum(
  album: AlbumDTO,
  override?: {
    releaseStatus?: ReleaseStatus;
    isPublished?: boolean;
    publishAtUtc?: string;
    releaseCountry?: string;
    releaseTimezone?: string;
  }
): TrackedAlbumRecord {
  ensureInitialized();
  const normKey = buildNormalizedKey(album.title, album.artist);
  const existing = albumsById.get(album.id) || albumsByNormKey.get(normKey);

  const releaseCountry = override?.releaseCountry || album.releaseCountry || "IN";
  const releaseTimezone =
    override?.releaseTimezone ||
    album.releaseTimezone ||
    (releaseCountry === "US" ? "America/New_York" : "Asia/Kolkata");
  const publishAtUtc =
    override?.publishAtUtc ||
    album.publishAtUtc ||
    computePublishAtUtc(album.releaseDate, releaseTimezone, releaseCountry);

  const nowMs = Date.now();
  const isFuture = publishAtUtc ? Date.parse(publishAtUtc) > nowMs : false;
  const releaseStatus: ReleaseStatus =
    override?.releaseStatus ||
    album.releaseStatus ||
    (isFuture ? "scheduled" : "published");
  const isPublished =
    override?.isPublished !== undefined
      ? override.isPublished
      : releaseStatus === "published" && !isFuture;

  const merged: TrackedAlbumRecord = {
    ...(existing || album),
    ...album,
    id: existing?.id || album.id,
    normalizedKey: normKey,
    coverUrl: album.coverUrl || existing?.coverUrl || "",
    releaseDate: album.releaseDate || existing?.releaseDate || "",
    releaseYear: (album.releaseDate || existing?.releaseDate || album.releaseYear || "").slice(0, 4),
    releaseType: album.releaseType || existing?.releaseType || "album",
    releaseCountry,
    releaseTimezone,
    publishAtUtc,
    releaseStatus,
    isPublished,
    edition: album.edition || existing?.edition || "Standard",
    trackCount: Math.max(album.trackCount || 0, existing?.trackCount || 0),
    providerMappings: {
      ...(existing?.providerMappings || {}),
      ...(album.providerMappings || {}),
    },
  };

  albumsById.set(merged.id, merged);
  albumsByNormKey.set(normKey, merged);
  persistStateSoon();
  void persistAlbumToDb(merged);
  return merged;
}

function mbTrackToSongDto(
  mb: MusicBrainzRecordingTrack,
  fallbackGenre: string,
  fallbackLanguage: string
): SongDTO {
  const releaseTimezone = mb.releaseCountry === "US" ? "America/New_York" : "Asia/Kolkata";
  const publishAtUtc = computePublishAtUtc(mb.releaseDate, releaseTimezone, mb.releaseCountry);
  const future = publishAtUtc ? Date.parse(publishAtUtc) > Date.now() : false;

  return {
    id: `mb:${mb.recordingMbid}`,
    providerTrackId: mb.recordingMbid,
    isrc: mb.isrc,
    recordingMbid: mb.recordingMbid,
    title: mb.title,
    artist: mb.artistCreditName,
    artistId: makeArtistId(mb.collaboratingArtists[0] || mb.artistCreditName),
    album: mb.releaseTitle,
    albumId: `mb-rel:${mb.releaseMbid}`,
    coverUrl: mb.coverArtUrl,
    durationMs: mb.durationMs,
    duration: Math.round((mb.durationMs || 0) / 1000),
    genre: fallbackGenre,
    language: fallbackLanguage,
    collaboratingArtists: mb.collaboratingArtists,
    artists: mb.collaboratingArtists,
    releaseDate: mb.releaseDate,
    releaseYear: mb.releaseDate ? mb.releaseDate.slice(0, 4) : "",
    releaseType: mb.releaseType,
    releaseCountry: mb.releaseCountry,
    releaseTimezone,
    publishAtUtc,
    releaseStatus: future ? "scheduled" : "published",
    isPublished: !future,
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
      name: "MusicBrainz Open Catalog Metadata",
      terms: "Official metadata record only; audio requires authorized playback source.",
    },
    externalUrl: `https://musicbrainz.org/recording/${mb.recordingMbid}`,
  };
}

export interface RetryJobOptions {
  jobType: ImportJobRecord["jobType"];
  target: string;
  provider: string;
  errorMessage: string;
  attemptCount?: number;
  baseDelayMs?: number;
  nowMs?: number;
}

export function enqueueRetryJob(opts: RetryJobOptions): ImportJobRecord {
  ensureInitialized();
  const nowMs = opts.nowMs ?? Date.now();
  const attempt = Math.max(1, opts.attemptCount ?? 1);
  const baseDelayMs = opts.baseDelayMs ?? 15_000;
  const backoffMs = Math.min(30 * 60_000, baseDelayMs * Math.pow(2, attempt - 1));
  const nextRetryAt = new Date(nowMs + backoffMs).toISOString();

  const existing = Array.from(importJobs.values()).find(
    (j) =>
      j.target.toLowerCase() === opts.target.toLowerCase() &&
      j.jobType === opts.jobType &&
      (j.status === "scheduled_retry" || j.status === "failed")
  );

  const job: ImportJobRecord = existing
    ? {
        ...existing,
        status: "scheduled_retry",
        attemptCount: attempt,
        nextRetryAt,
        error: opts.errorMessage,
        provider: opts.provider,
      }
    : {
        id: `job:${opts.jobType}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
        jobType: opts.jobType,
        target: opts.target,
        status: "scheduled_retry",
        startedAt: new Date(nowMs).toISOString(),
        tracksImported: 0,
        albumsImported: 0,
        duplicatesMerged: 0,
        attemptCount: attempt,
        nextRetryAt,
        error: opts.errorMessage,
        provider: opts.provider,
      };

  importJobs.set(job.id, job);
  recordProviderError({
    provider: opts.provider,
    target: opts.target,
    message: opts.errorMessage,
    at: new Date(nowMs).toISOString(),
    retryable: true,
  });
  persistStateSoon();
  void persistJobToDb(job);
  return job;
}

export interface ImportDiscographyOptions {
  country?: "IN" | "US";
  genre?: string;
  language?: string;
  category?: ArtistCategoryBucket;
  maxAlbums?: number;
  includeMusicBrainz?: boolean;
  includeSpotify?: boolean;
  includeJamendo?: boolean;
  includeYouTube?: boolean;
  strictFailIfNoProviderSucceeds?: boolean;
  nowMs?: number;
}

export interface ImportDiscographyResult {
  job: ImportJobRecord;
  artist: TrackedArtistRecord;
  albumsDiscovered: number;
  tracksImported: number;
  duplicatesMerged: number;
  collaboratorsDiscovered: number;
}

/**
 * Full paginated discography importer for a single artist across iTunes, MusicBrainz,
 * Spotify (when permitted), Jamendo, and optional YouTube match.
 * Supports >50 tracks seamlessly via multi-album and multi-page lookups.
 */
export async function importArtistDiscography(
  artistNameOrId: string,
  options: ImportDiscographyOptions = {}
): Promise<ImportDiscographyResult> {
  ensureInitialized();
  const nowMs = options.nowMs ?? Date.now();

  let artistRec =
    artistsById.get(artistNameOrId) ||
    artistsByNormName.get(normalizeArtistSlug(artistNameOrId));

  if (!artistRec) {
    artistRec =
      discoverAndQueueArtist(artistNameOrId, "direct_import", {
        category: options.category,
        genre: options.genre,
        language: options.language,
      }) || {
        id: makeArtistId(artistNameOrId),
        name: artistNameOrId.trim(),
        normalizedName: normalizeArtistSlug(artistNameOrId),
        genre: options.genre || "Bollywood",
        genres: [options.genre || "Bollywood"],
        languages: [options.language || "Hindi"],
        primaryLanguage: options.language || "Hindi",
        categoryBucket: options.category || "bollywood",
        country: options.country || "IN",
        coverUrl: "",
        albumCount: 0,
        trackCount: 0,
        externalIds: {},
        discoverySource: "direct_import",
        syncStatus: "pending",
        provider: "itunes",
      };
    artistsByNormName.set(artistRec.normalizedName, artistRec);
    artistsById.set(artistRec.id, artistRec);
  }

  artistRec.syncStatus = "syncing";
  artistRec.lastError = undefined;

  const jobId = `job:discog:${artistRec.normalizedName.replace(/\s+/g, "-")}:${nowMs}`;
  const job: ImportJobRecord = {
    id: jobId,
    jobType: "artist_discography",
    target: artistRec.name,
    status: "running",
    startedAt: new Date(nowMs).toISOString(),
    tracksImported: 0,
    albumsImported: 0,
    duplicatesMerged: 0,
    attemptCount: 1,
    provider: "multi",
  };
  importJobs.set(job.id, job);

  const collectedSongs: SongDTO[] = [];
  const discoveredAlbums = new Map<string, TrackedAlbumRecord>();
  const providerFailures: string[] = [];
  let anyProviderSucceeded = false;

  const country = options.country || artistRec.country || "IN";
  const fallbackGenre = options.genre || artistRec.genre || "Bollywood";
  const fallbackLang = options.language || artistRec.primaryLanguage || "Hindi";
  const maxAlbums = Math.min(Math.max(1, options.maxAlbums ?? 25), 80);

  // 1. iTunes Artist Discography (albums + singles + EPs + paginated tracks, limit=200 per album)
  const itunes = getITunesProvider();
  try {
    const itunesArtists = await itunes.searchArtists(artistRec.name, country, 5);
    const exactItunesArtist =
      itunesArtists.find(
        (a) => normalizeArtistSlug(a.name) === artistRec!.normalizedName
      ) || itunesArtists[0];

    if (exactItunesArtist) {
      artistRec.externalIds.itunes = exactItunesArtist.artistId;
      if (exactItunesArtist.externalUrl) artistRec.externalUrl = exactItunesArtist.externalUrl;

      const albums = await itunes.getArtistAlbumsAndSingles(exactItunesArtist.artistId, country, 200);
      anyProviderSucceeded = true;
      for (const alb of albums.slice(0, maxAlbums)) {
        const trackedAlb = upsertDiscoveredAlbum({
          ...alb,
          artistId: artistRec.id,
          language: fallbackLang,
        });
        discoveredAlbums.set(trackedAlb.id, trackedAlb);

        try {
          const albTracks = await itunes.getAlbumTracks(alb.id, 200, country);
          for (const tr of albTracks) {
            collectedSongs.push({
              ...tr,
              artistId: artistRec.id,
              genre: tr.genre && tr.genre !== "Music" ? tr.genre : fallbackGenre,
              language: tr.language || fallbackLang,
              categoryBucket: artistRec.categoryBucket,
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Album track lookup failed";
          providerFailures.push(`iTunes album "${alb.title}": ${msg}`);
        }
      }
    }

    // Supplement with paginated iTunes song searches (up to 3 pages of 50 = 150 hits) for singles & collaborations
    for (let page = 1; page <= 3; page++) {
      const songPage = await itunes.search({
        query: artistRec.name,
        genre: fallbackGenre,
        page,
        limit: 50,
        country,
      });
      anyProviderSucceeded = true;
      for (const tr of songPage.songs) {
        collectedSongs.push({
          ...tr,
          genre: tr.genre && tr.genre !== "Music" ? tr.genre : fallbackGenre,
          language: tr.language || fallbackLang,
          categoryBucket: artistRec.categoryBucket,
        });
      }
      if (!songPage.hasMore || songPage.songs.length < 40) break;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "iTunes discography lookup failed";
    providerFailures.push(`iTunes: ${msg}`);
    recordProviderError({
      provider: "itunes",
      target: artistRec.name,
      message: msg,
      at: new Date().toISOString(),
      retryable: true,
    });
  }

  // 2. MusicBrainz Discography + ISRCs + Collaborating Artists + Release Editions
  if (options.includeMusicBrainz !== false) {
    try {
      const mbArtists = await musicBrainzClient.searchArtists(artistRec.name, 5);
      const mbMatch =
        mbArtists.find((a) => normalizeArtistSlug(a.name) === artistRec!.normalizedName) ||
        mbArtists[0];

      if (mbMatch) {
        artistRec.externalIds.musicbrainz = mbMatch.mbid;
        anyProviderSucceeded = true;
        const groups = await musicBrainzClient.getArtistReleaseGroups(mbMatch.mbid, 3);
        for (const rg of groups.slice(0, Math.min(maxAlbums, 12))) {
          const trackedAlb = upsertDiscoveredAlbum({
            id: `mb-rg:${rg.mbid}`,
            title: rg.title,
            artist: rg.artistCreditName || artistRec.name,
            artistId: artistRec.id,
            coverUrl: rg.coverArtUrl,
            genre: fallbackGenre,
            language: fallbackLang,
            releaseDate: rg.firstReleaseDate,
            releaseYear: rg.firstReleaseDate.slice(0, 4),
            releaseType:
              rg.primaryType === "Single"
                ? "single"
                : rg.primaryType === "EP"
                ? "ep"
                : "album",
            releaseCountry: country,
            releaseTimezone: country === "US" ? "America/New_York" : "Asia/Kolkata",
            trackCount: 0,
            provider: "itunes",
            providerMappings: { musicbrainz: rg.mbid },
            externalUrl: `https://musicbrainz.org/release-group/${rg.mbid}`,
          });
          discoveredAlbums.set(trackedAlb.id, trackedAlb);

          const mbTracks = await musicBrainzClient.getReleaseGroupReleasesWithTracks(rg.mbid, country);
          for (const tr of mbTracks) {
            collectedSongs.push({
              ...mbTrackToSongDto(tr, fallbackGenre, fallbackLang),
              categoryBucket: artistRec.categoryBucket,
            });
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "MusicBrainz lookup failed";
      providerFailures.push(`MusicBrainz: ${msg}`);
      recordProviderError({
        provider: "musicbrainz",
        target: artistRec.name,
        message: msg,
        at: new Date().toISOString(),
        retryable: true,
      });
    }
  }

  // 3. Spotify Catalog Metadata & Albums (when credentials & API plan permit)
  if (options.includeSpotify !== false) {
    const spotify = getSpotifyProvider();
    if (spotify.isConfigured() && spotify.isAvailableForAutoSearch()) {
      try {
        const spArtists = await spotify.searchArtists(artistRec.name, 3);
        const spMatch =
          spArtists.find((a) => normalizeArtistSlug(a.name) === artistRec!.normalizedName) ||
          spArtists[0];
        if (spMatch) {
          artistRec.externalIds.spotify = spMatch.id;
          if (!artistRec.coverUrl && spMatch.coverUrl) artistRec.coverUrl = spMatch.coverUrl;
          if (spMatch.genres.length > 0) {
            artistRec.genres = Array.from(new Set([...artistRec.genres, ...spMatch.genres])).slice(0, 8);
          }
          anyProviderSucceeded = true;

          const spAlbums = await spotify.getArtistAlbums(spMatch.id, 3);
          for (const alb of spAlbums.slice(0, Math.min(maxAlbums, 15))) {
            const trackedAlb = upsertDiscoveredAlbum({
              id: `spotify:${alb.id}`,
              title: alb.title,
              artist: alb.artist,
              artistId: artistRec.id,
              coverUrl: alb.coverUrl,
              genre: fallbackGenre,
              language: fallbackLang,
              releaseDate: alb.releaseDate,
              releaseYear: alb.releaseDate.slice(0, 4),
              releaseType: alb.releaseType,
              releaseCountry: country,
              releaseTimezone: country === "US" ? "America/New_York" : "Asia/Kolkata",
              trackCount: alb.totalTracks,
              provider: "spotify",
              providerMappings: { spotify: alb.id },
              externalUrl: alb.externalUrl,
            });
            discoveredAlbums.set(trackedAlb.id, trackedAlb);

            const tracks = await spotify.getAlbumTracks({
              id: alb.id,
              title: alb.title,
              releaseDate: alb.releaseDate,
              coverUrl: alb.coverUrl,
              genre: fallbackGenre,
            });
            for (const tr of tracks) {
              collectedSongs.push({
                ...tr,
                language: fallbackLang,
                categoryBucket: artistRec.categoryBucket,
              });
            }
          }
        }
      } catch (err) {
        const spErr = err instanceof SpotifyApiError ? err : null;
        if (!spErr || spErr.errorType !== "forbidden_restriction") {
          const msg = err instanceof Error ? err.message : "Spotify lookup failed";
          providerFailures.push(`Spotify: ${msg}`);
          recordProviderError({
            provider: "spotify",
            target: artistRec.name,
            message: msg,
            at: new Date().toISOString(),
            retryable: true,
          });
        }
      }
    }
  }

  // 4. Jamendo CC Full-Length Stream Match (when configured, especially indie/devotional/international)
  if (options.includeJamendo) {
    const jamendo = getJamendoProvider();
    if (jamendo.isConfigured()) {
      try {
        const jRes = await jamendo.search({ query: artistRec.name, limit: 20 });
        anyProviderSucceeded = true;
        for (const s of jRes.songs) {
          collectedSongs.push({ ...s, language: fallbackLang, categoryBucket: artistRec.categoryBucket });
        }
      } catch {
        // Optional supplement
      }
    }
  }

  // 5. Optional YouTube Official Audio/Video Search (explicitly enabled only to protect daily quota)
  if (options.includeYouTube) {
    const yt = getYouTubeProvider();
    if (yt.isConfigured()) {
      try {
        const ytRes = await yt.search({ query: `${artistRec.name} official audio`, genre: fallbackGenre, limit: 15 });
        anyProviderSucceeded = true;
        for (const s of ytRes.songs) {
          collectedSongs.push({ ...s, language: fallbackLang, categoryBucket: artistRec.categoryBucket });
        }
      } catch (err) {
        providerFailures.push(`YouTube: ${err instanceof Error ? err.message : "quota/lookup error"}`);
      }
    }
  }

  // Handle total failure or retryable error queueing with exponential backoff
  if (!anyProviderSucceeded && providerFailures.length > 0) {
    const combinedErr = providerFailures.join(" | ");
    artistRec.syncStatus = "failed";
    artistRec.lastError = combinedErr;

    const backoffMs = 15_000;
    job.status = "scheduled_retry";
    job.error = combinedErr;
    job.attemptCount = 1;
    job.nextRetryAt = new Date(nowMs + backoffMs).toISOString();
    importJobs.set(job.id, job);
    recordProviderError({
      provider: "multi",
      target: artistRec.name,
      message: combinedErr,
      at: new Date(nowMs).toISOString(),
      retryable: true,
    });
    persistStateSoon();
    void persistArtistToDb(artistRec);
    void persistJobToDb(job);

    if (options.strictFailIfNoProviderSucceeds) {
      throw new Error(combinedErr);
    }
    return {
      job,
      artist: artistRec,
      albumsDiscovered: 0,
      tracksImported: 0,
      duplicatesMerged: 0,
      collaboratorsDiscovered: 0,
    };
  }

  // Ingest all collected songs cleanly into the unified catalog with ISRC/MBID/edition deduplication
  const ingestRes = ingestSongsIntoCatalog(collectedSongs, { persistToDb: true });

  // Register albums & discover collaborating artists into frontier
  let collaboratorsDiscovered = 0;
  for (const s of collectedSongs) {
    if (s.album && !/^(single|unknown)$/i.test(s.album)) {
      upsertDiscoveredAlbum({
        id: s.albumId || `album:${buildNormalizedKey(s.album, s.artist).replace(/[^a-z0-9]+/g, "-")}`,
        title: s.album,
        artist: s.artist,
        artistId: artistRec.id,
        coverUrl: s.coverUrl,
        genre: s.genre,
        language: s.language,
        releaseDate: s.releaseDate,
        releaseYear: s.releaseYear,
        releaseType: s.releaseType || "album",
        releaseCountry: s.releaseCountry || country,
        releaseTimezone: s.releaseTimezone,
        releaseStatus: s.releaseStatus,
        isPublished: s.isPublished,
        publishAtUtc: s.publishAtUtc,
        edition: s.edition,
        trackCount: 1,
        provider: s.provider,
        externalUrl: s.externalUrl,
      });
    }

    const collabs = s.collaboratingArtists || s.artists || [];
    for (const cName of collabs) {
      if (normalizeArtistSlug(cName) === artistRec.normalizedName) continue;
      const before = artistsByNormName.size;
      const added = discoverAndQueueArtist(cName, `collab:${artistRec.name}`, {
        category: artistRec.categoryBucket,
        genre: s.genre,
        language: s.language || fallbackLang,
      });
      if (added && artistsByNormName.size > before) collaboratorsDiscovered += 1;
    }
  }

  artistRec.syncStatus = "synced";
  artistRec.discographySyncedAt = new Date(nowMs).toISOString();
  artistRec.albumCount = Math.max(artistRec.albumCount, discoveredAlbums.size);
  artistRec.trackCount = Math.max(
    artistRec.trackCount,
    ingestRes.inserted + ingestRes.upgraded,
    getAllCatalogSongsSnapshot(nowMs).filter(
      (s) =>
        normalizeArtistSlug(s.artist).includes(artistRec!.normalizedName) ||
        (s.collaboratingArtists || []).some(
          (c) => normalizeArtistSlug(c) === artistRec!.normalizedName
        )
    ).length
  );
  if (providerFailures.length > 0) {
    artistRec.lastError = providerFailures.slice(0, 2).join(" | ");
  }

  try {
    const portrait = await resolveAndVerifyArtistPortrait(artistRec.name);
    artistRec.coverUrl = portrait.profileImage;
    artistRec.profileImage = portrait.profileImage;
    artistRec.originalImageUrl = portrait.originalImageUrl;
    artistRec.optimizedImageUrl = portrait.optimizedImageUrl;
    artistRec.imageSource = portrait.imageSource;
    artistRec.imageAttribution = portrait.imageAttribution;
    artistRec.imageVerificationStatus = portrait.imageVerificationStatus;
    artistRec.imageQualityStatus = portrait.imageQualityStatus;
    artistRec.cropPosition = portrait.cropPosition;
    artistRec.lastImageVerifiedAt = portrait.lastImageVerifiedAt;
  } catch {
    // Non-fatal portrait resolution fallback
  }

  job.status = "completed";
  job.completedAt = new Date(nowMs).toISOString();
  job.tracksImported = ingestRes.inserted + ingestRes.upgraded;
  job.albumsImported = discoveredAlbums.size;
  job.duplicatesMerged = ingestRes.duplicates;
  lastSuccessfulSyncAt = job.completedAt;
  importJobs.set(job.id, job);

  persistStateSoon();
  void persistArtistToDb(artistRec);
  void persistJobToDb(job);

  return {
    job,
    artist: artistRec,
    albumsDiscovered: discoveredAlbums.size,
    tracksImported: job.tracksImported,
    duplicatesMerged: job.duplicatesMerged,
    collaboratorsDiscovered,
  };
}

/**
 * Incrementally expands the next batch of unsynced or stalest artists across requested categories.
 */
export async function runArtistDiscoveryBatch(options?: {
  batchSize?: number;
  categories?: ArtistCategoryBucket[];
  includeMusicBrainz?: boolean;
  includeYouTube?: boolean;
}): Promise<{
  processedArtists: string[];
  totalTracksImported: number;
  totalAlbumsDiscovered: number;
  failures: number;
}> {
  ensureInitialized();
  const batchSize = Math.min(Math.max(1, options?.batchSize ?? 5), 25);
  const categorySet = options?.categories?.length ? new Set(options.categories) : null;

  const candidates = Array.from(artistsByNormName.values())
    .filter((a) => !categorySet || categorySet.has(a.categoryBucket))
    .sort((a, b) => {
      const rank = (s: TrackedArtistRecord) =>
        s.syncStatus === "pending" ? 0 : s.syncStatus === "failed" ? 1 : 2;
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return (a.discographySyncedAt || "").localeCompare(b.discographySyncedAt || "");
    })
    .slice(0, batchSize);

  const processedArtists: string[] = [];
  let totalTracksImported = 0;
  let totalAlbumsDiscovered = 0;
  let failures = 0;

  for (const artist of candidates) {
    try {
      const res = await importArtistDiscography(artist.name, {
        includeMusicBrainz: options?.includeMusicBrainz ?? false,
        includeYouTube: options?.includeYouTube ?? false,
        maxAlbums: 16,
      });
      processedArtists.push(res.artist.name);
      totalTracksImported += res.tracksImported;
      totalAlbumsDiscovered += res.albumsDiscovered;
      if (res.job.status === "scheduled_retry" || res.job.status === "failed") {
        failures += 1;
      }
    } catch {
      failures += 1;
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  return {
    processedArtists,
    totalTracksImported,
    totalAlbumsDiscovered,
    failures,
  };
}

/**
 * Processes due failed/scheduled_retry jobs using exponential backoff.
 */
export async function processRetryQueue(
  nowMs = Date.now(),
  customExecutor?: (job: ImportJobRecord) => Promise<void>
): Promise<{ attempted: number; succeeded: number; rescheduled: number }> {
  ensureInitialized();
  const dueJobs = Array.from(importJobs.values()).filter(
    (j) =>
      j.status === "scheduled_retry" &&
      (!j.nextRetryAt || Date.parse(j.nextRetryAt) <= nowMs)
  );

  let attempted = 0;
  let succeeded = 0;
  let rescheduled = 0;

  for (const job of dueJobs) {
    attempted += 1;
    try {
      if (customExecutor) {
        await customExecutor(job);
      } else {
        const res = await importArtistDiscography(job.target, {
          strictFailIfNoProviderSucceeds: true,
          includeMusicBrainz: false,
          nowMs,
        });
        job.tracksImported = res.tracksImported;
        job.albumsImported = res.albumsDiscovered;
      }
      job.status = "completed";
      job.completedAt = new Date(nowMs).toISOString();
      job.error = undefined;
      job.nextRetryAt = undefined;
      importJobs.set(job.id, job);
      void persistJobToDb(job);
      succeeded += 1;
    } catch (err) {
      const nextAttempt = (job.attemptCount || 1) + 1;
      const delayMs = Math.min(30 * 60_000, 15_000 * Math.pow(2, nextAttempt - 1));
      job.attemptCount = nextAttempt;
      job.error = err instanceof Error ? err.message : "Retry failed";
      job.nextRetryAt = new Date(nowMs + delayMs).toISOString();
      job.status = nextAttempt >= 8 ? "failed" : "scheduled_retry";
      importJobs.set(job.id, job);
      void persistJobToDb(job);
      rescheduled += 1;
    }
  }

  persistStateSoon();
  return { attempted, succeeded, rescheduled };
}

/**
 * Public artist discography endpoint builder.
 * Strictly hides scheduled/unreleased albums & tracks unless release date/timezone has arrived.
 */
export function getArtistDiscography(artistIdOrName: string, nowMs = Date.now()): {
  artist: ArtistDTO;
  albums: AlbumDTO[];
  singles: AlbumDTO[];
  collaborations: SongDTO[];
  tracks: SongDTO[];
  stats: {
    totalTracks: number;
    albumCount: number;
    singleCount: number;
    collaborationCount: number;
  };
} {
  ensureInitialized();
  const raw = artistIdOrName.replace(/^artist:/i, "").trim();
  const normNeedle = normalizeArtistSlug(raw);

  const tracked =
    artistsById.get(artistIdOrName) ||
    artistsByNormName.get(normNeedle) ||
    Array.from(artistsByNormName.values()).find((a) =>
      a.normalizedName.includes(normNeedle)
    );

  const artistName = tracked?.name || raw.replace(/-/g, " ");
  const artistNorm = tracked?.normalizedName || normNeedle;

  const publicSongs = getAllCatalogSongsSnapshot(nowMs).filter((s) => isSongPubliclyReleased(s, nowMs));
  const artistSongs = publicSongs
    .filter((s) => {
      if ((s.artistId || "") === artistIdOrName) return true;
      const primaryNorm = normalizeArtistSlug(s.artist);
      if (primaryNorm === artistNorm || primaryNorm.includes(artistNorm)) return true;
      const allCredits = [...(s.collaboratingArtists || []), ...(s.artists || []), ...(s.singers || [])];
      return allCredits.some((c) => {
        const cn = normalizeArtistSlug(c);
        return cn === artistNorm || (artistNorm.length >= 4 && cn.includes(artistNorm));
      });
    })
    .sort((a, b) => (b.releaseDate || "").localeCompare(a.releaseDate || ""));

  const collaborations = artistSongs.filter((s) => {
    const primary = normalizeArtistSlug(s.artist.split(/[,&]|\bfeat\.?\b|\bft\.?\b/i)[0] || s.artist);
    return primary !== artistNorm && (s.collaboratingArtists || []).length > 1;
  });

  const albumsMap = new Map<string, AlbumDTO>();
  const singlesMap = new Map<string, AlbumDTO>();

  // Include published tracked albums by this artist
  for (const alb of albumsById.values()) {
    const isPub =
      alb.isPublished &&
      alb.releaseStatus === "published" &&
      (!alb.publishAtUtc || Date.parse(alb.publishAtUtc) <= nowMs);
    if (!isPub) continue;
    const albArtistNorm = normalizeArtistSlug(alb.artist);
    if (alb.artistId !== artistIdOrName && albArtistNorm !== artistNorm && !albArtistNorm.includes(artistNorm)) {
      continue;
    }
    const targetMap = alb.releaseType === "single" ? singlesMap : albumsMap;
    targetMap.set(alb.title.toLowerCase(), alb);
  }

  for (const s of artistSongs) {
    const albTitle = (s.album || "Single").trim();
    const isSingle = s.releaseType === "single" || /^single$/i.test(albTitle);
    const key = (isSingle ? s.title : albTitle).toLowerCase();
    const targetMap = isSingle ? singlesMap : albumsMap;
    const existing = targetMap.get(key);
    if (existing) {
      existing.trackCount += 1;
    } else {
      targetMap.set(key, {
        id: s.albumId || `album:${key.replace(/[^a-z0-9]+/g, "-")}`,
        title: isSingle ? s.title : albTitle,
        artist: s.artist,
        artistId: tracked?.id || makeArtistId(artistName),
        coverUrl: s.coverUrl,
        genre: s.genre,
        language: s.language,
        releaseDate: s.releaseDate,
        releaseYear: s.releaseYear,
        releaseType: isSingle ? "single" : s.releaseType || "album",
        trackCount: 1,
        provider: s.provider,
        externalUrl: s.externalUrl,
      });
    }
  }

  const albums = Array.from(albumsMap.values()).sort((a, b) =>
    (b.releaseDate || "").localeCompare(a.releaseDate || "")
  );
  const singles = Array.from(singlesMap.values()).sort((a, b) =>
    (b.releaseDate || "").localeCompare(a.releaseDate || "")
  );

  const verifiedPortrait = getVerifiedArtistPortrait(artistName);

  const artistDto: ArtistDTO = tracked
    ? {
        ...tracked,
        coverUrl: verifiedPortrait.profileImage,
        profileImage: verifiedPortrait.profileImage,
        originalImageUrl: verifiedPortrait.originalImageUrl,
        optimizedImageUrl: verifiedPortrait.optimizedImageUrl,
        imageSource: verifiedPortrait.imageSource,
        imageAttribution: verifiedPortrait.imageAttribution,
        imageVerificationStatus: verifiedPortrait.imageVerificationStatus,
        imageQualityStatus: verifiedPortrait.imageQualityStatus,
        cropPosition: verifiedPortrait.cropPosition,
        lastImageVerifiedAt: verifiedPortrait.lastImageVerifiedAt,
      }
    : {
        id: makeArtistId(artistName),
        name: artistName,
        normalizedName: artistNorm,
        genre: artistSongs[0]?.genre || "Bollywood",
        coverUrl: verifiedPortrait.profileImage,
        profileImage: verifiedPortrait.profileImage,
        originalImageUrl: verifiedPortrait.originalImageUrl,
        optimizedImageUrl: verifiedPortrait.optimizedImageUrl,
        imageSource: verifiedPortrait.imageSource,
        imageAttribution: verifiedPortrait.imageAttribution,
        imageVerificationStatus: verifiedPortrait.imageVerificationStatus,
        imageQualityStatus: verifiedPortrait.imageQualityStatus,
        cropPosition: verifiedPortrait.cropPosition,
        lastImageVerifiedAt: verifiedPortrait.lastImageVerifiedAt,
        sampleTrack: artistSongs[0]?.title,
        trackCount: artistSongs.length,
        albumCount: albums.length,
        provider: artistSongs[0]?.provider || "itunes",
      };

  return {
    artist: {
      ...artistDto,
      coverUrl: verifiedPortrait.profileImage,
      profileImage: verifiedPortrait.profileImage,
      imageVerificationStatus: verifiedPortrait.imageVerificationStatus,
      cropPosition: verifiedPortrait.cropPosition,
      trackCount: artistSongs.length,
      albumCount: albums.length,
    },
    albums,
    singles,
    collaborations,
    tracks: artistSongs,
    stats: {
      totalTracks: artistSongs.length,
      albumCount: albums.length,
      singleCount: singles.length,
      collaborationCount: collaborations.length,
    },
  };
}

export function getArtistsDirectoryAdmin(filters?: {
  q?: string;
  status?: string;
  category?: string;
  page?: number;
  limit?: number;
}) {
  ensureInitialized();
  const page = Math.max(1, filters?.page ?? 1);
  const limit = Math.min(Math.max(1, filters?.limit ?? 40), 100);
  const q = (filters?.q || "").trim().toLowerCase();

  let items = Array.from(artistsByNormName.values());
  if (q) {
    items = items.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.genre.toLowerCase().includes(q) ||
        a.primaryLanguage.toLowerCase().includes(q)
    );
  }
  if (filters?.status && filters.status !== "all") {
    items = items.filter((a) => a.syncStatus === filters.status);
  }
  if (filters?.category && filters.category !== "all") {
    items = items.filter((a) => a.categoryBucket === filters.category);
  }

  items.sort((a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name));
  const total = items.length;
  const start = (page - 1) * limit;
  return {
    artists: items.slice(start, start + limit),
    total,
    page,
    limit,
    hasMore: start + limit < total,
  };
}

export function getJobsAndFailedQueue() {
  ensureInitialized();
  const all = Array.from(importJobs.values()).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt)
  );
  const failedOrRetry = all.filter(
    (j) => j.status === "failed" || j.status === "scheduled_retry"
  );
  return {
    jobs: all.slice(0, 60),
    failedQueue: failedOrRetry,
  };
}

export function getExpansionMonitorMetrics() {
  ensureInitialized();
  const artists = Array.from(artistsByNormName.values());
  const synced = artists.filter((a) => a.syncStatus === "synced").length;
  const pending = artists.filter((a) => a.syncStatus === "pending").length;
  const failed = artists.filter((a) => a.syncStatus === "failed").length;
  const failedJobs = Array.from(importJobs.values()).filter(
    (j) => j.status === "failed" || j.status === "scheduled_retry"
  ).length;

  return {
    lastSuccessfulSyncAt,
    totalArtistsTracked: artists.length,
    syncedArtistsCount: synced,
    pendingArtistsCount: pending,
    failedArtistsCount: failed,
    totalAlbumsTracked: albumsById.size,
    duplicatesMergedTotal: getCatalogDuplicatesMergedTotal(),
    failedJobsQueueCount: failedJobs,
    recentProviderErrors: providerErrorsLog.slice(-15).reverse(),
  };
}
