import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import type { PlaybackSource, FullTrackStatus, SongDTO } from "../providers/types.ts";

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let pool: pg.Pool | null = null;
let initialized = false;
let initPromise: Promise<void> | null = null;
let lastDbError: string | null = null;

function sanitizeDbError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "postgresql://[redacted]")
    .slice(0, 220);
}

function shouldUseSsl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();
    if (sslMode === "disable") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return sslMode === "require" || sslMode === "verify-full" || sslMode === "verify-ca";
    }
    return true;
  } catch {
    return false;
  }
}

export function isDatabaseConfigured(): boolean {
  return Boolean((process.env.DATABASE_URL || "").trim());
}

export function isDatabaseReady(): boolean {
  return isDatabaseConfigured() && initialized && pool !== null;
}

export function getPool(): pg.Pool | null {
  const connectionString = (process.env.DATABASE_URL || "").trim();
  if (!connectionString) return null;

  if (!pool) {
    const useSsl = shouldUseSsl(connectionString);
    pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 6_000,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    });
    pool.on("error", (err) => {
      lastDbError = sanitizeDbError(err);
    });
  }
  return pool;
}

export async function closeDatabase(): Promise<void> {
  const activePool = pool;
  pool = null;
  initialized = false;
  initPromise = null;
  if (activePool) {
    await activePool.end().catch(() => {});
  }
}

export async function initDatabase(): Promise<void> {
  if (!isDatabaseConfigured()) {
    lastDbError = null;
    return;
  }
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const activePool = getPool();
    if (!activePool) return;

    const schemaPath = path.resolve(__dirname, "schema.sql");
    if (!fs.existsSync(schemaPath)) {
      initialized = true;
      return;
    }

    try {
      const schemaSql = fs.readFileSync(schemaPath, "utf8");
      const statements = schemaSql
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith("--"));

      for (const stmt of statements) {
        const cleaned = stmt
          .split("\n")
          .filter((line) => !line.trim().startsWith("--"))
          .join("\n")
          .trim();
        if (!cleaned) continue;

        try {
          await activePool.query(cleaned);
        } catch (err) {
          if (/CREATE\s+EXTENSION/i.test(cleaned)) {
            continue;
          }
          throw err;
        }
      }

      // Safe idempotent migrations for pre-existing deployments
      const migrations = [
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS singers TEXT[] DEFAULT '{}'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS language VARCHAR(40) NOT NULL DEFAULT 'Hindi'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS normalized_key VARCHAR(320)`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS provider_track_id VARCHAR(128)`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS playback_availability VARCHAR(24) NOT NULL DEFAULT 'unavailable'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS playback_source VARCHAR(40) NOT NULL DEFAULT 'none'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS full_track_status VARCHAR(40) NOT NULL DEFAULT 'metadata_only'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS youtube_video_id VARCHAR(32)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_language ON songs (language)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_album ON songs (album)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_provider_track_id ON songs (provider, provider_track_id)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_playback_availability ON songs (playback_availability)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_verification_status ON songs (verification_status)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_full_playback ON songs (full_playback_available)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_playback_source ON songs (playback_source)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_normalized_key ON songs (normalized_key)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_release_date ON songs (release_date DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_singers ON songs USING GIN (singers)`,
        `CREATE TABLE IF NOT EXISTS track_lyrics (
          track_id VARCHAR(160) PRIMARY KEY,
          title VARCHAR(255) NOT NULL,
          artist VARCHAR(255) NOT NULL,
          album VARCHAR(255) NOT NULL DEFAULT '',
          language VARCHAR(40) NOT NULL DEFAULT 'Unknown',
          format VARCHAR(16) NOT NULL CHECK (format IN ('lrc', 'plain', 'none')),
          is_synced BOOLEAN NOT NULL DEFAULT FALSE,
          synchronization_status VARCHAR(32) NOT NULL DEFAULT 'UNSYNCED',
          audio_version_id VARCHAR(200) NOT NULL DEFAULT '',
          isrc VARCHAR(32),
          duration_sec DOUBLE PRECISION,
          matched_duration_sec DOUBLE PRECISION,
          source VARCHAR(120) NOT NULL DEFAULT 'none',
          synced_lines JSONB NOT NULL DEFAULT '[]'::jsonb,
          plain_text TEXT NOT NULL DEFAULT '',
          raw_lrc TEXT NOT NULL DEFAULT '',
          diagnostics JSONB NOT NULL DEFAULT '{}'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS album VARCHAR(255) NOT NULL DEFAULT ''`,
        `ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS synchronization_status VARCHAR(32) NOT NULL DEFAULT 'UNSYNCED'`,
        `ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS audio_version_id VARCHAR(200) NOT NULL DEFAULT ''`,
        `ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS isrc VARCHAR(32)`,
        `ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS duration_sec DOUBLE PRECISION`,
        `ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS matched_duration_sec DOUBLE PRECISION`,
        `ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS diagnostics JSONB NOT NULL DEFAULT '{}'::jsonb`,
        `CREATE INDEX IF NOT EXISTS idx_track_lyrics_version ON track_lyrics (audio_version_id)`,
        `CREATE INDEX IF NOT EXISTS idx_track_lyrics_sync_status ON track_lyrics (synchronization_status)`,
        `CREATE TABLE IF NOT EXISTS lyric_events (
          lyric_event_id VARCHAR(180) PRIMARY KEY,
          song_id VARCHAR(160) NOT NULL REFERENCES track_lyrics(track_id) ON DELETE CASCADE,
          audio_version_id VARCHAR(200) NOT NULL DEFAULT '',
          sequence_index INTEGER NOT NULL,
          occurrence_index INTEGER NOT NULL DEFAULT 0,
          start_time DOUBLE PRECISION NOT NULL,
          end_time DOUBLE PRECISION,
          lyric_text TEXT NOT NULL,
          word_timings JSONB NOT NULL DEFAULT '[]'::jsonb,
          language VARCHAR(40) NOT NULL DEFAULT 'Unknown',
          synchronization_status VARCHAR(32) NOT NULL DEFAULT 'UNSYNCED',
          source VARCHAR(120) NOT NULL DEFAULT 'none',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `CREATE INDEX IF NOT EXISTS idx_lyric_events_song_seq ON lyric_events (song_id, sequence_index ASC)`,
        `CREATE INDEX IF NOT EXISTS idx_lyric_events_song_time ON lyric_events (song_id, start_time ASC)`,
        `CREATE INDEX IF NOT EXISTS idx_lyric_events_version ON lyric_events (song_id, audio_version_id)`,
        `CREATE TABLE IF NOT EXISTS song_structural_analysis (
          track_id VARCHAR(160) PRIMARY KEY,
          title VARCHAR(255) NOT NULL,
          artist VARCHAR(255) NOT NULL,
          duration_sec INTEGER NOT NULL DEFAULT 0,
          bpm INTEGER,
          bpm_source VARCHAR(24) NOT NULL DEFAULT 'unknown',
          estimated_tempo_bpm INTEGER,
          musical_key VARCHAR(24),
          camelot_key VARCHAR(8),
          energy_score INTEGER NOT NULL DEFAULT 50,
          danceability_score INTEGER NOT NULL DEFAULT 50,
          style_cluster VARCHAR(48) NOT NULL DEFAULT 'bollywood_mid',
          sections JSONB NOT NULL DEFAULT '[]'::jsonb,
          best_hook_start_sec INTEGER,
          best_hook_end_sec INTEGER,
          confidence VARCHAR(32) NOT NULL DEFAULT 'estimated_unverified',
          analysis_source VARCHAR(80) NOT NULL DEFAULT 'metadata_heuristic',
          lyric_line_count INTEGER NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `CREATE EXTENSION IF NOT EXISTS pg_trgm`,
        `CREATE INDEX IF NOT EXISTS idx_songs_title_trgm ON songs USING GIN (title gin_trgm_ops)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_artist_trgm ON songs USING GIN (artist gin_trgm_ops)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_album_trgm ON songs USING GIN (album gin_trgm_ops)`,
        `CREATE TABLE IF NOT EXISTS trending_snapshots (
          track_id VARCHAR(160) PRIMARY KEY,
          normalized_key VARCHAR(320) NOT NULL,
          trending_score DOUBLE PRECISION NOT NULL DEFAULT 0,
          previous_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
          current_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
          source_provenance TEXT[] NOT NULL DEFAULT '{}',
          metrics_available BOOLEAN NOT NULL DEFAULT FALSE,
          last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `CREATE INDEX IF NOT EXISTS idx_trending_snapshots_score ON trending_snapshots (trending_score DESC)`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS isrc VARCHAR(32)`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS recording_mbid VARCHAR(64)`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_type VARCHAR(24) DEFAULT 'single'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_country VARCHAR(16) DEFAULT 'IN'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_timezone VARCHAR(64) DEFAULT 'Asia/Kolkata'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS publish_at_utc TIMESTAMPTZ`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_status VARCHAR(24) NOT NULL DEFAULT 'published'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT TRUE`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS collaborating_artists TEXT[] DEFAULT '{}'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS edition VARCHAR(64) DEFAULT 'Standard'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS provider_mappings JSONB NOT NULL DEFAULT '{}'::jsonb`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS metadata_completeness INTEGER NOT NULL DEFAULT 60`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS artwork_verified BOOLEAN NOT NULL DEFAULT FALSE`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS artwork_source VARCHAR(40) NOT NULL DEFAULT 'unverified'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS artwork_checked_at TIMESTAMPTZ`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS trending_score DOUBLE PRECISION NOT NULL DEFAULT 0`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS discovery_updated_at TIMESTAMPTZ`,
        `CREATE TABLE IF NOT EXISTS discovery_sync_logs (
          id VARCHAR(120) PRIMARY KEY,
          job_type VARCHAR(48) NOT NULL,
          status VARCHAR(24) NOT NULL,
          items_discovered INTEGER NOT NULL DEFAULT 0,
          items_updated INTEGER NOT NULL DEFAULT 0,
          errors_count INTEGER NOT NULL DEFAULT 0,
          error_summary TEXT,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          completed_at TIMESTAMPTZ
        )`,
        `CREATE INDEX IF NOT EXISTS idx_discovery_sync_logs_time ON discovery_sync_logs (started_at DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_release_status ON songs (is_published, release_status, publish_at_utc DESC)`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS profile_image TEXT DEFAULT ''`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT ''`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS original_image_url TEXT DEFAULT ''`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS optimized_image_url TEXT DEFAULT ''`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_source VARCHAR(80) DEFAULT ''`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_attribution TEXT DEFAULT ''`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_verification_status VARCHAR(24) NOT NULL DEFAULT 'image_pending'`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_quality_status VARCHAR(24) DEFAULT 'unknown'`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS crop_position JSONB NOT NULL DEFAULT '{"x":50,"y":20,"objectPosition":"50% 20%"}'::jsonb`,
        `ALTER TABLE artists ADD COLUMN IF NOT EXISTS last_image_verified_at TIMESTAMPTZ`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS primary_mood VARCHAR(40)`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS mood_tags TEXT[] NOT NULL DEFAULT '{}'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS bpm INTEGER`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS energy_score INTEGER`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS mood_confidence INTEGER`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS preview_available BOOLEAN NOT NULL DEFAULT FALSE`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS metadata_verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'`,
        `ALTER TABLE songs ADD COLUMN IF NOT EXISTS mood_classified_at TIMESTAMPTZ`,
        `CREATE INDEX IF NOT EXISTS idx_songs_primary_mood ON songs (primary_mood)`,
        `CREATE INDEX IF NOT EXISTS idx_songs_mood_tags ON songs USING GIN (mood_tags)`,
        `CREATE INDEX IF NOT EXISTS idx_artists_image_verification ON artists (image_verification_status)`,
      ];
      for (const sql of migrations) {
        await activePool.query(sql).catch(() => {});
      }

      initialized = true;
      lastDbError = null;
    } catch (err) {
      lastDbError = sanitizeDbError(err);
      initialized = false;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export interface DbHealthStatus {
  configured: boolean;
  connected: boolean;
  schemaReady: boolean;
  latencyMs: number;
  songsCached: number;
  serverTime?: string;
  error?: string;
}

export async function checkDbHealth(): Promise<DbHealthStatus> {
  if (!isDatabaseConfigured()) {
    return {
      configured: false,
      connected: false,
      schemaReady: false,
      latencyMs: 0,
      songsCached: 0,
      error: "DATABASE_URL is not configured on the server.",
    };
  }

  const activePool = getPool();
  if (!activePool) {
    return {
      configured: false,
      connected: false,
      schemaReady: false,
      latencyMs: 0,
      songsCached: 0,
    };
  }

  const started = Date.now();
  try {
    const ping = await activePool.query<{ server_time: string }>("SELECT NOW()::text AS server_time");
    if (!initialized) {
      await initDatabase();
    }
    let songsCached = 0;
    try {
      const countRes = await activePool.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM songs");
      songsCached = Number(countRes.rows[0]?.cnt || 0);
    } catch {
      // schema may still be initializing
    }

    lastDbError = null;
    return {
      configured: true,
      connected: true,
      schemaReady: initialized,
      latencyMs: Date.now() - started,
      songsCached,
      serverTime: ping.rows[0]?.server_time,
    };
  } catch (err) {
    const safeErr = sanitizeDbError(err);
    lastDbError = safeErr;
    return {
      configured: true,
      connected: false,
      schemaReady: false,
      latencyMs: Date.now() - started,
      songsCached: 0,
      error: safeErr,
    };
  }
}

export function getLastDbError(): string | null {
  return lastDbError;
}

function normalizeReleaseDate(raw?: string): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}-\d{2}$/.test(raw)) return `${raw}-01`;
  if (/^\d{4}$/.test(raw)) return `${raw}-01-01`;
  return null;
}

function safeUrlOrNull(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function inferPlaybackSource(song: SongDTO): PlaybackSource {
  if (song.playbackSource) return song.playbackSource;
  if (song.provider === "jamendo" && song.playbackType === "full" && song.audioUrl) return "jamendo_stream";
  if (song.youtubeVideoId) return "youtube_iframe";
  if (song.provider === "itunes" && song.playbackType === "preview" && song.audioUrl) return "itunes_preview";
  return "none";
}

function inferFullTrackStatus(song: SongDTO, source: PlaybackSource): FullTrackStatus {
  if (song.fullTrackStatus) return song.fullTrackStatus;
  if (source === "jamendo_stream") return "full_stream";
  if (source === "youtube_iframe") return "full_youtube_iframe";
  if (source === "itunes_preview") return "preview_only";
  return "metadata_only";
}

/**
 * Parameterized bulk upsert into PostgreSQL `songs` table.
 * Chunks writes safely in batches of 50 so 1000+ song imports remain fast and bounded.
 */
export async function upsertSongs(songs: SongDTO[]): Promise<void> {
  if (!songs.length || !isDatabaseConfigured()) return;
  const activePool = getPool();
  if (!activePool) return;
  if (!initialized) {
    await initDatabase();
    if (!initialized) return;
  }

  const valid = songs.filter((s) => s && s.id && s.title && s.artist);
  if (!valid.length) return;

  const CHUNK_SIZE = 50;
  for (let start = 0; start < valid.length; start += CHUNK_SIZE) {
    const chunk = valid.slice(start, start + CHUNK_SIZE);
    try {
      const values: unknown[] = [];
      const tuples: string[] = [];

      chunk.forEach((song, idx) => {
        const base = idx * 38;
        tuples.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::text[], $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}::integer, $${base + 10}, $${base + 11}, $${base + 12}::date, $${base + 13}, $${base + 14}, $${base + 15}, $${base + 16}, $${base + 17}, $${base + 18}, $${base + 19}::timestamptz, $${base + 20}::boolean, $${base + 21}, $${base + 22}, $${base + 23}, $${base + 24}, $${base + 25}, $${base + 26}, $${base + 27}, $${base + 28}, $${base + 29}, $${base + 30}, $${base + 31}, $${base + 32}, $${base + 33}::timestamptz, $${base + 34}, $${base + 35}::boolean, $${base + 36}::text[], $${base + 37}, $${base + 38}::jsonb)`
        );
        const playbackType =
          song.playbackType === "full" || song.playbackType === "preview" ? song.playbackType : "unavailable";
        const source = inferPlaybackSource(song);
        const fullStatus = inferFullTrackStatus(song, source);
        const fullAvail = Boolean(song.fullPlaybackAvailable && playbackType === "full");
        const providerTrackId =
          song.providerTrackId ||
          (song.id.includes(":") ? song.id.slice(song.id.indexOf(":") + 1) : song.id);
        const playbackAvailability =
          song.playbackAvailability ||
          (fullAvail ? "full_available" : playbackType === "preview" ? "preview_only" : "unavailable");
        const verificationStatus =
          song.verificationStatus || (fullAvail ? "verified_direct" : "unverified");
        const singers =
          Array.isArray(song.singers) && song.singers.length > 0
            ? song.singers.slice(0, 10)
            : song.artist
                .split(/[,&]|\bfeat\.?\b|\bft\.?\b/i)
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 10);
        const collabs = Array.isArray(song.collaboratingArtists)
          ? song.collaboratingArtists.slice(0, 10)
          : [];
        const isPublished = song.isPublished !== false && song.releaseStatus !== "scheduled" && song.releaseStatus !== "delayed" && song.releaseStatus !== "postponed" && song.releaseStatus !== "unreleased";

        values.push(
          song.id.slice(0, 128),
          song.title.slice(0, 255),
          song.artist.slice(0, 255),
          (song.artistId || "").slice(0, 128) || null,
          singers,
          (song.album || "Single").slice(0, 255),
          (song.albumId || "").slice(0, 128) || null,
          safeUrlOrNull(song.coverUrl) || "",
          Math.max(0, Math.round(song.durationMs || (song.duration || 0) * 1000)),
          (song.genre || "Bollywood").slice(0, 80),
          (song.language || "Hindi").slice(0, 40),
          normalizeReleaseDate(song.releaseDate),
          (song.normalizedKey || "").slice(0, 320) || null,
          song.provider,
          providerTrackId.slice(0, 128),
          playbackType,
          playbackAvailability,
          verificationStatus,
          song.verifiedAt || null,
          fullAvail,
          source,
          fullStatus,
          (song.youtubeVideoId || "").slice(0, 32) || null,
          safeUrlOrNull(song.audioUrl),
          safeUrlOrNull(song.externalUrl),
          (song.license?.name || "Catalog License").slice(0, 120),
          safeUrlOrNull(song.license?.url),
          (song.isrc || "").slice(0, 32) || null,
          (song.recordingMbid || "").slice(0, 64) || null,
          song.releaseType || "single",
          (song.releaseCountry || "IN").slice(0, 16),
          (song.releaseTimezone || "Asia/Kolkata").slice(0, 64),
          song.publishAtUtc || null,
          song.releaseStatus || (isPublished ? "published" : "scheduled"),
          isPublished,
          collabs,
          (song.edition || "Standard").slice(0, 64),
          JSON.stringify(song.providerMappings || {})
        );
      });

      await activePool.query(
        `INSERT INTO songs (
          id, title, artist, artist_id, singers, album, album_id, cover_url,
          duration_ms, genre, language, release_date, normalized_key, provider,
          provider_track_id, playback_type, playback_availability, verification_status, verified_at,
          full_playback_available, playback_source, full_track_status,
          youtube_video_id, audio_url, external_url, license_name, license_url,
          isrc, recording_mbid, release_type, release_country, release_timezone,
          publish_at_utc, release_status, is_published, collaborating_artists, edition, provider_mappings,
          license_attribution, license_terms, updated_at
        )
        SELECT
          v.id, v.title, v.artist, v.artist_id, v.singers, v.album, v.album_id, v.cover_url,
          v.duration_ms, v.genre, v.language, v.release_date, v.normalized_key, v.provider,
          v.provider_track_id, v.playback_type, v.playback_availability, v.verification_status, v.verified_at,
          v.full_playback_available, v.playback_source, v.full_track_status,
          v.youtube_video_id, v.audio_url, v.external_url, v.license_name, v.license_url,
          v.isrc, v.recording_mbid, v.release_type, v.release_country, v.release_timezone,
          v.publish_at_utc, v.release_status, v.is_published, v.collaborating_artists, v.edition, v.provider_mappings,
          v.artist, 'Authorized music provider metadata/stream', NOW()
        FROM (VALUES ${tuples.join(",")}) AS v(
          id, title, artist, artist_id, singers, album, album_id, cover_url,
          duration_ms, genre, language, release_date, normalized_key, provider,
          provider_track_id, playback_type, playback_availability, verification_status, verified_at,
          full_playback_available, playback_source, full_track_status,
          youtube_video_id, audio_url, external_url, license_name, license_url,
          isrc, recording_mbid, release_type, release_country, release_timezone,
          publish_at_utc, release_status, is_published, collaborating_artists, edition, provider_mappings
        )
        ON CONFLICT (id) DO UPDATE SET
          title = EXCLUDED.title,
          artist = EXCLUDED.artist,
          singers = EXCLUDED.singers,
          album = EXCLUDED.album,
          cover_url = CASE WHEN EXCLUDED.cover_url <> '' THEN EXCLUDED.cover_url ELSE songs.cover_url END,
          duration_ms = GREATEST(EXCLUDED.duration_ms, songs.duration_ms),
          genre = EXCLUDED.genre,
          language = EXCLUDED.language,
          release_date = COALESCE(EXCLUDED.release_date, songs.release_date),
          normalized_key = COALESCE(EXCLUDED.normalized_key, songs.normalized_key),
          provider_track_id = COALESCE(EXCLUDED.provider_track_id, songs.provider_track_id),
          playback_type = CASE WHEN EXCLUDED.full_playback_available THEN 'full' ELSE EXCLUDED.playback_type END,
          playback_availability = CASE WHEN EXCLUDED.full_playback_available THEN 'full_available' ELSE songs.playback_availability END,
          verification_status = CASE WHEN EXCLUDED.full_playback_available THEN EXCLUDED.verification_status ELSE songs.verification_status END,
          verified_at = COALESCE(EXCLUDED.verified_at, songs.verified_at),
          full_playback_available = EXCLUDED.full_playback_available OR songs.full_playback_available,
          playback_source = CASE WHEN EXCLUDED.full_playback_available THEN EXCLUDED.playback_source ELSE songs.playback_source END,
          full_track_status = CASE WHEN EXCLUDED.full_playback_available THEN EXCLUDED.full_track_status ELSE songs.full_track_status END,
          youtube_video_id = COALESCE(EXCLUDED.youtube_video_id, songs.youtube_video_id),
          audio_url = COALESCE(EXCLUDED.audio_url, songs.audio_url),
          external_url = COALESCE(EXCLUDED.external_url, songs.external_url),
          isrc = COALESCE(EXCLUDED.isrc, songs.isrc),
          recording_mbid = COALESCE(EXCLUDED.recording_mbid, songs.recording_mbid),
          release_type = COALESCE(EXCLUDED.release_type, songs.release_type),
          release_country = COALESCE(EXCLUDED.release_country, songs.release_country),
          release_timezone = COALESCE(EXCLUDED.release_timezone, songs.release_timezone),
          publish_at_utc = COALESCE(EXCLUDED.publish_at_utc, songs.publish_at_utc),
          release_status = EXCLUDED.release_status,
          is_published = EXCLUDED.is_published,
          collaborating_artists = CASE WHEN array_length(EXCLUDED.collaborating_artists, 1) > 0 THEN EXCLUDED.collaborating_artists ELSE songs.collaborating_artists END,
          edition = COALESCE(EXCLUDED.edition, songs.edition),
          provider_mappings = songs.provider_mappings || EXCLUDED.provider_mappings,
          updated_at = NOW()`,
        values
      );
    } catch (err) {
      lastDbError = sanitizeDbError(err);
    }
  }
}

export function mapDbRowToSong(row: Record<string, unknown>): SongDTO {
  const durationMs = Number(row.duration_ms || 0);
  const provider = String(row.provider || "itunes") as SongDTO["provider"];
  const playbackType = (row.playback_type === "full" || row.playback_type === "preview"
    ? row.playback_type
    : "unavailable") as SongDTO["playbackType"];
  const playbackSource = String(row.playback_source || "none") as PlaybackSource;
  const fullTrackStatus = String(row.full_track_status || "metadata_only") as FullTrackStatus;
  const releaseDate = row.release_date ? String(row.release_date).slice(0, 10) : "";

  return {
    id: String(row.id),
    title: String(row.title),
    artist: String(row.artist),
    artistId: String(row.artist_id || ""),
    singers: Array.isArray(row.singers) ? row.singers.map(String) : undefined,
    collaboratingArtists: Array.isArray(row.collaborating_artists)
      ? row.collaborating_artists.map(String)
      : undefined,
    album: String(row.album || "Single"),
    albumId: String(row.album_id || ""),
    coverUrl: String(row.cover_url || ""),
    durationMs,
    duration: Math.round(durationMs / 1000),
    genre: String(row.genre || "Bollywood"),
    language: row.language ? String(row.language) : "Hindi",
    normalizedKey: row.normalized_key ? String(row.normalized_key) : undefined,
    releaseDate,
    releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
    isrc: row.isrc ? String(row.isrc) : undefined,
    recordingMbid: row.recording_mbid ? String(row.recording_mbid) : undefined,
    releaseType: row.release_type ? (String(row.release_type) as SongDTO["releaseType"]) : undefined,
    releaseCountry: row.release_country ? String(row.release_country) : undefined,
    releaseTimezone: row.release_timezone ? String(row.release_timezone) : undefined,
    publishAtUtc: row.publish_at_utc ? String(row.publish_at_utc) : undefined,
    releaseStatus: row.release_status ? (String(row.release_status) as SongDTO["releaseStatus"]) : "published",
    isPublished: row.is_published !== false,
    edition: row.edition ? String(row.edition) : undefined,
    providerMappings:
      row.provider_mappings && typeof row.provider_mappings === "object"
        ? (row.provider_mappings as Record<string, string>)
        : undefined,
    metadataCompleteness:
      typeof row.metadata_completeness === "number" ? row.metadata_completeness : undefined,
    artworkVerified: Boolean(row.artwork_verified),
    artworkSource: row.artwork_source ? (String(row.artwork_source) as SongDTO["artworkSource"]) : undefined,
    artworkCheckedAt: row.artwork_checked_at ? String(row.artwork_checked_at) : undefined,
    trendingScore: typeof row.trending_score === "number" ? row.trending_score : undefined,
    discoveryUpdatedAt: row.discovery_updated_at ? String(row.discovery_updated_at) : undefined,
    audioUrl: String(row.audio_url || ""),
    youtubeVideoId: row.youtube_video_id ? String(row.youtube_video_id) : undefined,
    provider,
    providerTrackId: row.provider_track_id ? String(row.provider_track_id) : undefined,
    providerLabel:
      provider === "jamendo"
        ? "Jamendo"
        : provider === "spotify"
        ? "Spotify"
        : provider === "youtube"
        ? "YouTube IFrame"
        : "iTunes",
    playbackType,
    playbackAvailability:
      row.playback_availability === "full_available" || row.playback_availability === "preview_only"
        ? row.playback_availability
        : "unavailable",
    verificationStatus:
      row.verification_status === "verified_direct" ||
      row.verification_status === "verified_match" ||
      row.verification_status === "unavailable"
        ? row.verification_status
        : "unverified",
    verifiedAt: row.verified_at ? String(row.verified_at) : undefined,
    fullPlaybackAvailable: Boolean(row.full_playback_available && playbackType === "full"),
    playbackSource,
    fullTrackStatus,
    license: {
      name: String(row.license_name || "Catalog License"),
      url: row.license_url ? String(row.license_url) : undefined,
      attribution: row.license_attribution ? String(row.license_attribution) : undefined,
      terms: String(row.license_terms || "Authorized music provider record."),
    },
    externalUrl: String(row.external_url || ""),
  };
}

export interface StoredLyricsRecord {
  trackId: string;
  title: string;
  artist: string;
  language: string;
  format: "lrc" | "plain" | "none";
  isSynced: boolean;
  source: string;
  syncedLines: Array<{
    lyricEventId?: string;
    occurrenceIndex?: number;
    timeSec: number;
    endTimeSec?: number;
    text: string;
    words?: Array<{ timeSec: number; endTimeSec?: number; text: string }>;
  }>;
  plainText: string;
  rawLrc: string;
  album?: string;
  audioVersionId?: string;
  isrc?: string;
  durationSec?: number;
  matchedDurationSec?: number;
  synchronizationStatus?: string;
  diagnostics?: Record<string, unknown>;
  updatedAt: string;
}

export async function getStoredTrackLyrics(trackId: string): Promise<StoredLyricsRecord | null> {
  if (!trackId || !isDatabaseConfigured()) return null;
  const activePool = getPool();
  if (!activePool) return null;
  if (!initialized) {
    await initDatabase();
    if (!initialized) return null;
  }

  try {
    const res = await activePool.query<Record<string, unknown>>(
      `SELECT track_id, title, artist, album, language, format, is_synced,
              synchronization_status, audio_version_id, isrc, duration_sec, matched_duration_sec,
              source, synced_lines, plain_text, raw_lrc, diagnostics, updated_at
       FROM track_lyrics WHERE track_id = $1 LIMIT 1`,
      [trackId.slice(0, 160)]
    );
    const row = res.rows[0];
    if (!row) return null;

    // Prefer ordered lyric_events table rows when available (never deduplicated)
    let syncedLines: StoredLyricsRecord["syncedLines"] = [];
    try {
      const evRes = await activePool.query<Record<string, unknown>>(
        `SELECT lyric_event_id, occurrence_index, start_time, end_time, lyric_text, word_timings
         FROM lyric_events
         WHERE song_id = $1
         ORDER BY sequence_index ASC, start_time ASC`,
        [trackId.slice(0, 160)]
      );
      if (evRes.rows.length > 0) {
        syncedLines = evRes.rows
          .map((ev) => {
            const rawWords = Array.isArray(ev.word_timings) ? ev.word_timings : [];
            const words = rawWords
              .map((w) => {
                const wr = w as Record<string, unknown>;
                const wTime = Number(wr.timeSec);
                const wEnd = wr.endTimeSec !== undefined && wr.endTimeSec !== null ? Number(wr.endTimeSec) : undefined;
                const wText = String(wr.text || "");
                if (!Number.isFinite(wTime) || !wText) return null;
                return wEnd !== undefined && Number.isFinite(wEnd)
                  ? { timeSec: wTime, endTimeSec: wEnd, text: wText }
                  : { timeSec: wTime, text: wText };
              })
              .filter((w): w is NonNullable<typeof w> => Boolean(w));
            const startSec = Number(ev.start_time);
            const endSec = ev.end_time !== null && ev.end_time !== undefined ? Number(ev.end_time) : undefined;
            const text = String(ev.lyric_text || "");
            if (!text.trim() || !Number.isFinite(startSec)) return null;
            return {
              lyricEventId: String(ev.lyric_event_id || ""),
              occurrenceIndex: Number(ev.occurrence_index || 0),
              timeSec: startSec,
              ...(endSec !== undefined && Number.isFinite(endSec) ? { endTimeSec: endSec } : {}),
              text,
              ...(words.length > 0 ? { words } : {}),
            };
          })
          .filter((l): l is NonNullable<typeof l> => Boolean(l));
      }
    } catch {
      // Fall back cleanly to synced_lines JSONB column if lyric_events unavailable
    }

    if (syncedLines.length === 0) {
      const rawLines = Array.isArray(row.synced_lines) ? row.synced_lines : [];
      syncedLines = rawLines
        .map((item) => {
          const obj = item as Record<string, unknown>;
          const timeSec = Number(obj.timeSec);
          const endTimeSec = obj.endTimeSec !== undefined && obj.endTimeSec !== null ? Number(obj.endTimeSec) : undefined;
          const text = String(obj.text || "");
          if (!text.trim() || !Number.isFinite(timeSec)) return null;
          const rawWords = Array.isArray(obj.words) ? obj.words : [];
          const words = rawWords
            .map((w) => {
              const wr = w as Record<string, unknown>;
              const wTime = Number(wr.timeSec);
              const wEnd = wr.endTimeSec !== undefined && wr.endTimeSec !== null ? Number(wr.endTimeSec) : undefined;
              const wText = String(wr.text || "");
              if (!Number.isFinite(wTime) || !wText) return null;
              return wEnd !== undefined && Number.isFinite(wEnd)
                ? { timeSec: wTime, endTimeSec: wEnd, text: wText }
                : { timeSec: wTime, text: wText };
            })
            .filter((w): w is NonNullable<typeof w> => Boolean(w));
          return {
            ...(obj.lyricEventId ? { lyricEventId: String(obj.lyricEventId) } : {}),
            ...(obj.occurrenceIndex !== undefined ? { occurrenceIndex: Number(obj.occurrenceIndex) } : {}),
            timeSec,
            ...(endTimeSec !== undefined && Number.isFinite(endTimeSec) ? { endTimeSec } : {}),
            text,
            ...(words.length > 0 ? { words } : {}),
          };
        })
        .filter((l): l is NonNullable<typeof l> => Boolean(l));
    }

    const format = row.format === "lrc" || row.format === "plain" ? row.format : "none";
    return {
      trackId: String(row.track_id),
      title: String(row.title || ""),
      artist: String(row.artist || ""),
      album: String(row.album || ""),
      language: String(row.language || "Unknown"),
      format,
      isSynced: Boolean(row.is_synced && syncedLines.length > 0),
      synchronizationStatus: String(row.synchronization_status || "UNSYNCED"),
      audioVersionId: String(row.audio_version_id || ""),
      isrc: row.isrc ? String(row.isrc) : undefined,
      durationSec: row.duration_sec !== null && row.duration_sec !== undefined ? Number(row.duration_sec) : undefined,
      matchedDurationSec:
        row.matched_duration_sec !== null && row.matched_duration_sec !== undefined
          ? Number(row.matched_duration_sec)
          : undefined,
      source: String(row.source || "cache"),
      syncedLines,
      plainText: String(row.plain_text || ""),
      rawLrc: String(row.raw_lrc || ""),
      diagnostics:
        row.diagnostics && typeof row.diagnostics === "object"
          ? (row.diagnostics as Record<string, unknown>)
          : undefined,
      updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function getStoredSongAnalysesBatch(
  trackIds: string[]
): Promise<Map<string, StoredSongAnalysisRecord>> {
  const result = new Map<string, StoredSongAnalysisRecord>();
  const cleanIds = Array.from(
    new Set(trackIds.map((id) => String(id || "").trim().slice(0, 160)).filter(Boolean))
  );
  if (cleanIds.length === 0 || !isDatabaseConfigured()) return result;
  const activePool = getPool();
  if (!activePool) return result;
  if (!initialized) {
    await initDatabase();
    if (!initialized) return result;
  }

  try {
    const res = await activePool.query<Record<string, unknown>>(
      `SELECT track_id, title, artist, duration_sec, bpm, bpm_source, estimated_tempo_bpm,
              musical_key, camelot_key, energy_score, danceability_score, style_cluster,
              sections, best_hook_start_sec, best_hook_end_sec, confidence, analysis_source,
              lyric_line_count, updated_at
       FROM song_structural_analysis
       WHERE track_id = ANY($1::text[])`,
      [cleanIds]
    );

    for (const row of res.rows) {
      const rawSections = Array.isArray(row.sections) ? row.sections : [];
      const rec: StoredSongAnalysisRecord = {
        trackId: String(row.track_id),
        title: String(row.title || ""),
        artist: String(row.artist || ""),
        durationSec: Number(row.duration_sec || 0),
        bpm: row.bpm !== null && row.bpm !== undefined ? Number(row.bpm) : null,
        bpmSource: String(row.bpm_source || "unknown") as StoredSongAnalysisRecord["bpmSource"],
        estimatedTempoBpm: Number(row.estimated_tempo_bpm || 105),
        musicalKey: row.musical_key ? String(row.musical_key) : null,
        camelotKey: row.camelot_key ? String(row.camelot_key) : null,
        energyScore: Number(row.energy_score || 50),
        danceabilityScore: Number(row.danceability_score || 50),
        styleCluster: String(row.style_cluster || "bollywood_mid"),
        sections: rawSections as SongSectionRecord[],
        bestHookStartSec:
          row.best_hook_start_sec !== null && row.best_hook_start_sec !== undefined
            ? Number(row.best_hook_start_sec)
            : null,
        bestHookEndSec:
          row.best_hook_end_sec !== null && row.best_hook_end_sec !== undefined
            ? Number(row.best_hook_end_sec)
            : null,
        confidence: String(
          row.confidence || "estimated_unverified"
        ) as StoredSongAnalysisRecord["confidence"],
        analysisSource: String(row.analysis_source || "metadata_heuristic"),
        lyricLineCount: Number(row.lyric_line_count || 0),
        updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
      };
      result.set(rec.trackId, rec);
    }
  } catch {
    // Non-fatal batch cache lookup
  }

  return result;
}

export async function upsertStoredTrackLyrics(record: Omit<StoredLyricsRecord, "updatedAt">): Promise<void> {
  if (!record.trackId || !isDatabaseConfigured()) return;
  const activePool = getPool();
  if (!activePool) return;
  if (!initialized) {
    await initDatabase();
    if (!initialized) return;
  }

  const safeTrackId = record.trackId.slice(0, 160);
  const safeVersionId = (record.audioVersionId || "").slice(0, 200);
  const safeStatus = (record.synchronizationStatus || "UNSYNCED").slice(0, 32);
  const safeSource = record.source.slice(0, 120);
  const safeLanguage = record.language.slice(0, 40);

  const client = await activePool.connect().catch(() => null);
  if (!client) return;

  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO track_lyrics (
        track_id, title, artist, album, language, format, is_synced,
        synchronization_status, audio_version_id, isrc, duration_sec, matched_duration_sec,
        source, synced_lines, plain_text, raw_lrc, diagnostics, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17::jsonb, NOW())
      ON CONFLICT (track_id) DO UPDATE SET
        title = EXCLUDED.title,
        artist = EXCLUDED.artist,
        album = EXCLUDED.album,
        language = EXCLUDED.language,
        format = EXCLUDED.format,
        is_synced = EXCLUDED.is_synced,
        synchronization_status = EXCLUDED.synchronization_status,
        audio_version_id = EXCLUDED.audio_version_id,
        isrc = EXCLUDED.isrc,
        duration_sec = EXCLUDED.duration_sec,
        matched_duration_sec = EXCLUDED.matched_duration_sec,
        source = EXCLUDED.source,
        synced_lines = EXCLUDED.synced_lines,
        plain_text = EXCLUDED.plain_text,
        raw_lrc = EXCLUDED.raw_lrc,
        diagnostics = EXCLUDED.diagnostics,
        updated_at = NOW()`,
      [
        safeTrackId,
        record.title.slice(0, 255),
        record.artist.slice(0, 255),
        (record.album || "").slice(0, 255),
        safeLanguage,
        record.format,
        record.isSynced,
        safeStatus,
        safeVersionId,
        record.isrc ? record.isrc.slice(0, 32) : null,
        record.durationSec !== undefined && Number.isFinite(record.durationSec) ? record.durationSec : null,
        record.matchedDurationSec !== undefined && Number.isFinite(record.matchedDurationSec)
          ? record.matchedDurationSec
          : null,
        safeSource,
        JSON.stringify(record.syncedLines),
        record.plainText,
        record.rawLrc,
        JSON.stringify(record.diagnostics || {}),
      ]
    );

    // Replace ordered lyric_events preserving EVERY repeated line occurrence
    await client.query(`DELETE FROM lyric_events WHERE song_id = $1`, [safeTrackId]);
    if (record.isSynced && Array.isArray(record.syncedLines) && record.syncedLines.length > 0) {
      for (let i = 0; i < record.syncedLines.length; i++) {
        const line = record.syncedLines[i] as {
          lyricEventId?: string;
          occurrenceIndex?: number;
          timeSec: number;
          endTimeSec?: number;
          text: string;
          words?: Array<{ timeSec: number; endTimeSec?: number; text: string }>;
        };
        const eventId = `${safeTrackId}::${line.lyricEventId || `ev_${i}_${Math.round(line.timeSec * 100)}`}`.slice(0, 180);
        await client.query(
          `INSERT INTO lyric_events (
            lyric_event_id, song_id, audio_version_id, sequence_index, occurrence_index,
            start_time, end_time, lyric_text, word_timings, language, synchronization_status, source
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12)`,
          [
            eventId,
            safeTrackId,
            safeVersionId,
            i,
            Number(line.occurrenceIndex || 0),
            line.timeSec,
            line.endTimeSec !== undefined && Number.isFinite(line.endTimeSec) ? line.endTimeSec : null,
            line.text,
            JSON.stringify(Array.isArray(line.words) ? line.words : []),
            safeLanguage,
            safeStatus,
            safeSource,
          ]
        );
      }
    }

    await client.query("COMMIT");
  } catch {
    await client.query("ROLLBACK").catch(() => {});
  } finally {
    client.release();
  }
}

export interface SongSectionRecord {
  id: string;
  type:
    | "intro"
    | "mukhda"
    | "verse"
    | "antara"
    | "pre_chorus"
    | "chorus"
    | "hook"
    | "drop"
    | "rap"
    | "instrumental"
    | "bridge"
    | "outro"
    | "unverified_segment";
  label: string;
  startSec: number;
  endSec: number;
  energyScore: number;
  vocalDensity: number;
  vocalPresence?: number;
  percussionScore?: number;
  verified: boolean;
  confidence: "verified_lyrics" | "verified_audio" | "estimated_unverified";
  confidenceScore?: number;
  lyricPreview?: string;
}

export interface StoredSongAnalysisRecord {
  trackId: string;
  title: string;
  artist: string;
  durationSec: number;
  bpm: number | null;
  bpmSource: "verified_audio" | "metadata" | "estimated" | "unknown";
  estimatedTempoBpm: number;
  musicalKey: string | null;
  camelotKey: string | null;
  energyScore: number;
  danceabilityScore: number;
  styleCluster: string;
  sections: SongSectionRecord[];
  bestHookStartSec: number | null;
  bestHookEndSec: number | null;
  confidence: "verified_lyrics" | "verified_audio" | "estimated_unverified";
  analysisSource: string;
  lyricLineCount: number;
  updatedAt: string;
}

export async function getStoredSongAnalysis(
  trackId: string
): Promise<StoredSongAnalysisRecord | null> {
  if (!trackId || !isDatabaseConfigured()) return null;
  const activePool = getPool();
  if (!activePool) return null;
  if (!initialized) {
    await initDatabase();
    if (!initialized) return null;
  }

  try {
    const res = await activePool.query<Record<string, unknown>>(
      `SELECT track_id, title, artist, duration_sec, bpm, bpm_source, estimated_tempo_bpm,
              musical_key, camelot_key, energy_score, danceability_score, style_cluster,
              sections, best_hook_start_sec, best_hook_end_sec, confidence, analysis_source,
              lyric_line_count, updated_at
       FROM song_structural_analysis WHERE track_id = $1 LIMIT 1`,
      [trackId.slice(0, 160)]
    );
    const row = res.rows[0];
    if (!row) return null;
    const rawSections = Array.isArray(row.sections) ? row.sections : [];
    return {
      trackId: String(row.track_id),
      title: String(row.title || ""),
      artist: String(row.artist || ""),
      durationSec: Number(row.duration_sec || 0),
      bpm: row.bpm !== null && row.bpm !== undefined ? Number(row.bpm) : null,
      bpmSource: (String(row.bpm_source || "unknown") as StoredSongAnalysisRecord["bpmSource"]),
      estimatedTempoBpm: Number(row.estimated_tempo_bpm || 105),
      musicalKey: row.musical_key ? String(row.musical_key) : null,
      camelotKey: row.camelot_key ? String(row.camelot_key) : null,
      energyScore: Number(row.energy_score || 50),
      danceabilityScore: Number(row.danceability_score || 50),
      styleCluster: String(row.style_cluster || "bollywood_mid"),
      sections: rawSections as SongSectionRecord[],
      bestHookStartSec:
        row.best_hook_start_sec !== null && row.best_hook_start_sec !== undefined
          ? Number(row.best_hook_start_sec)
          : null,
      bestHookEndSec:
        row.best_hook_end_sec !== null && row.best_hook_end_sec !== undefined
          ? Number(row.best_hook_end_sec)
          : null,
      confidence: (String(
        row.confidence || "estimated_unverified"
      ) as StoredSongAnalysisRecord["confidence"]),
      analysisSource: String(row.analysis_source || "metadata_heuristic"),
      lyricLineCount: Number(row.lyric_line_count || 0),
      updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function upsertStoredSongAnalysis(
  record: Omit<StoredSongAnalysisRecord, "updatedAt">
): Promise<void> {
  if (!record.trackId || !isDatabaseConfigured()) return;
  const activePool = getPool();
  if (!activePool) return;
  if (!initialized) {
    await initDatabase();
    if (!initialized) return;
  }

  try {
    await activePool.query(
      `INSERT INTO song_structural_analysis (
        track_id, title, artist, duration_sec, bpm, bpm_source, estimated_tempo_bpm,
        musical_key, camelot_key, energy_score, danceability_score, style_cluster,
        sections, best_hook_start_sec, best_hook_end_sec, confidence, analysis_source,
        lyric_line_count, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,NOW())
      ON CONFLICT (track_id) DO UPDATE SET
        duration_sec = GREATEST(EXCLUDED.duration_sec, song_structural_analysis.duration_sec),
        bpm = COALESCE(EXCLUDED.bpm, song_structural_analysis.bpm),
        bpm_source = CASE
          WHEN EXCLUDED.bpm_source = 'verified_audio' THEN 'verified_audio'
          WHEN song_structural_analysis.bpm_source = 'verified_audio' THEN 'verified_audio'
          ELSE EXCLUDED.bpm_source
        END,
        estimated_tempo_bpm = EXCLUDED.estimated_tempo_bpm,
        musical_key = COALESCE(EXCLUDED.musical_key, song_structural_analysis.musical_key),
        camelot_key = COALESCE(EXCLUDED.camelot_key, song_structural_analysis.camelot_key),
        energy_score = EXCLUDED.energy_score,
        danceability_score = EXCLUDED.danceability_score,
        style_cluster = EXCLUDED.style_cluster,
        sections = CASE
          WHEN EXCLUDED.confidence IN ('verified_audio', 'verified_lyrics') THEN EXCLUDED.sections
          WHEN song_structural_analysis.confidence IN ('verified_audio', 'verified_lyrics') THEN song_structural_analysis.sections
          ELSE EXCLUDED.sections
        END,
        best_hook_start_sec = COALESCE(EXCLUDED.best_hook_start_sec, song_structural_analysis.best_hook_start_sec),
        best_hook_end_sec = COALESCE(EXCLUDED.best_hook_end_sec, song_structural_analysis.best_hook_end_sec),
        confidence = CASE
          WHEN EXCLUDED.confidence = 'verified_audio' OR song_structural_analysis.confidence = 'verified_audio' THEN 'verified_audio'
          WHEN EXCLUDED.confidence = 'verified_lyrics' OR song_structural_analysis.confidence = 'verified_lyrics' THEN 'verified_lyrics'
          ELSE EXCLUDED.confidence
        END,
        analysis_source = EXCLUDED.analysis_source,
        lyric_line_count = GREATEST(EXCLUDED.lyric_line_count, song_structural_analysis.lyric_line_count),
        updated_at = NOW()`,
      [
        record.trackId.slice(0, 160),
        record.title.slice(0, 255),
        record.artist.slice(0, 255),
        Math.max(0, Math.round(record.durationSec)),
        record.bpm,
        record.bpmSource,
        Math.round(record.estimatedTempoBpm),
        record.musicalKey,
        record.camelotKey,
        Math.round(record.energyScore),
        Math.round(record.danceabilityScore),
        record.styleCluster.slice(0, 48),
        JSON.stringify(record.sections),
        record.bestHookStartSec,
        record.bestHookEndSec,
        record.confidence,
        record.analysisSource.slice(0, 80),
        Math.round(record.lyricLineCount),
      ]
    );
  } catch {
    // Non-fatal cache write
  }
}

export async function updateSongArtworkInDb(
  songId: string,
  coverUrl: string,
  artworkSource: string,
  artworkVerified: boolean,
  artworkCheckedAt: string
): Promise<void> {
  if (!songId || !isDatabaseReady()) return;
  const activePool = getPool();
  if (!activePool) return;
  const safeCover = safeUrlOrNull(coverUrl);
  if (!safeCover) return;
  try {
    await activePool.query(
      `UPDATE songs
       SET cover_url = $2,
           artwork_source = $3,
           artwork_verified = $4,
           artwork_checked_at = $5::timestamptz,
           updated_at = NOW()
       WHERE id = $1`,
      [songId.slice(0, 128), safeCover, artworkSource.slice(0, 40), artworkVerified, artworkCheckedAt]
    );
  } catch {
    // Non-fatal artwork update
  }
}

export async function logDiscoverySyncRun(entry: {
  id: string;
  jobType: string;
  status: "running" | "completed" | "failed";
  itemsDiscovered: number;
  itemsUpdated: number;
  errorsCount: number;
  errorSummary?: string | null;
  durationMs: number;
  startedAt: string;
  completedAt?: string | null;
}): Promise<void> {
  if (!entry.id || !isDatabaseReady()) return;
  const activePool = getPool();
  if (!activePool) return;
  try {
    await activePool.query(
      `INSERT INTO discovery_sync_logs (
        id, job_type, status, items_discovered, items_updated, errors_count,
        error_summary, duration_ms, started_at, completed_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,$10::timestamptz)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        items_discovered = EXCLUDED.items_discovered,
        items_updated = EXCLUDED.items_updated,
        errors_count = EXCLUDED.errors_count,
        error_summary = EXCLUDED.error_summary,
        duration_ms = EXCLUDED.duration_ms,
        completed_at = EXCLUDED.completed_at`,
      [
        entry.id.slice(0, 120),
        entry.jobType.slice(0, 48),
        entry.status,
        Math.max(0, Math.round(entry.itemsDiscovered)),
        Math.max(0, Math.round(entry.itemsUpdated)),
        Math.max(0, Math.round(entry.errorsCount)),
        entry.errorSummary ? entry.errorSummary.slice(0, 400) : null,
        Math.max(0, Math.round(entry.durationMs)),
        entry.startedAt,
        entry.completedAt || null,
      ]
    );
  } catch {
    // Non-fatal sync log write
  }
}

export async function upsertArtistPortraitInDb(entry: {
  id: string;
  name: string;
  normalizedName: string;
  profileImage: string;
  originalImageUrl?: string;
  optimizedImageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageVerificationStatus: "verified" | "image_pending" | "rejected";
  imageQualityStatus?: string;
  cropPosition: { x: number; y: number; objectPosition: string };
  lastImageVerifiedAt?: string;
}): Promise<void> {
  if (!entry.id || !isDatabaseConfigured()) return;
  const activePool = getPool();
  if (!activePool) return;
  if (!initialized) {
    await initDatabase();
    if (!initialized) return;
  }
  const safeAssetOrUrl = (raw?: string): string => {
    const trimmed = (raw || "").trim();
    if (/^\/assets\/artists\/[a-z0-9._-]+\.(?:jpg|jpeg|png|webp)$/i.test(trimmed)) {
      return trimmed;
    }
    return safeUrlOrNull(trimmed) || "";
  };
  const safeProfile = entry.imageVerificationStatus === "verified" ? safeAssetOrUrl(entry.profileImage) : "";
  const safeOriginal = safeUrlOrNull(entry.originalImageUrl) || safeProfile;
  const safeOptimized = safeAssetOrUrl(entry.optimizedImageUrl) || safeProfile;

  try {
    await activePool.query(
      `INSERT INTO artists (
        id, name, normalized_name, cover_url, profile_image, image_url,
        original_image_url, optimized_image_url, image_source, image_attribution,
        image_verification_status, image_quality_status, crop_position, last_image_verified_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::timestamptz,NOW())
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        normalized_name = EXCLUDED.normalized_name,
        cover_url = EXCLUDED.cover_url,
        profile_image = EXCLUDED.profile_image,
        image_url = EXCLUDED.image_url,
        original_image_url = EXCLUDED.original_image_url,
        optimized_image_url = EXCLUDED.optimized_image_url,
        image_source = EXCLUDED.image_source,
        image_attribution = EXCLUDED.image_attribution,
        image_verification_status = EXCLUDED.image_verification_status,
        image_quality_status = EXCLUDED.image_quality_status,
        crop_position = EXCLUDED.crop_position,
        last_image_verified_at = EXCLUDED.last_image_verified_at,
        updated_at = NOW()`,
      [
        entry.id.slice(0, 160),
        entry.name.slice(0, 255),
        entry.normalizedName.slice(0, 255),
        safeProfile,
        safeProfile,
        safeProfile,
        safeOriginal,
        safeOptimized,
        (entry.imageSource || "").slice(0, 80),
        (entry.imageAttribution || "").slice(0, 400),
        entry.imageVerificationStatus,
        (entry.imageQualityStatus || "unknown").slice(0, 24),
        JSON.stringify(entry.cropPosition || { x: 50, y: 20, objectPosition: "50% 20%" }),
        entry.lastImageVerifiedAt || new Date().toISOString(),
      ]
    );
  } catch {
    // Non-fatal artist portrait write
  }
}

