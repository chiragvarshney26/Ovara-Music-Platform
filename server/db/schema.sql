-- OVARA PostgreSQL Database Schema (Hindi & Bollywood Production Catalog)
-- Supports 1000+ genuine songs from authorized music providers,
-- honest full-length playback source tracking, deduplication, full-text search,
-- pagination, user playlists, liked songs, and listening history.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  avatar_url TEXT,
  plan VARCHAR(40) DEFAULT 'free',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS songs (
  id VARCHAR(128) PRIMARY KEY, -- e.g. 'jamendo:12345', 'itunes:67890', 'spotify:abc', 'youtube:xyz'
  title VARCHAR(255) NOT NULL,
  artist VARCHAR(255) NOT NULL,
  artist_id VARCHAR(128),
  singers TEXT[] DEFAULT '{}',
  album VARCHAR(255) NOT NULL DEFAULT 'Single',
  album_id VARCHAR(128),
  cover_url TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  genre VARCHAR(80) NOT NULL,
  language VARCHAR(40) NOT NULL DEFAULT 'Hindi',
  release_date DATE,
  normalized_key VARCHAR(320),
  provider VARCHAR(40) NOT NULL CHECK (provider IN ('jamendo', 'spotify', 'itunes', 'youtube')),
  provider_track_id VARCHAR(128),
  playback_type VARCHAR(20) NOT NULL CHECK (playback_type IN ('full', 'preview', 'unavailable')),
  playback_availability VARCHAR(24) NOT NULL DEFAULT 'unavailable' CHECK (playback_availability IN ('full_available', 'preview_only', 'unavailable')),
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('verified_direct', 'verified_match', 'unverified', 'unavailable')),
  verified_at TIMESTAMPTZ,
  full_playback_available BOOLEAN NOT NULL DEFAULT FALSE,
  playback_source VARCHAR(40) NOT NULL DEFAULT 'none' CHECK (playback_source IN ('jamendo_stream', 'youtube_iframe', 'itunes_preview', 'none')),
  full_track_status VARCHAR(40) NOT NULL DEFAULT 'metadata_only' CHECK (full_track_status IN ('full_stream', 'full_youtube_iframe', 'preview_only', 'metadata_only')),
  youtube_video_id VARCHAR(32),
  audio_url TEXT,
  external_url TEXT,
  license_name VARCHAR(120) NOT NULL,
  license_url TEXT,
  license_attribution TEXT,
  license_terms TEXT NOT NULL,
  primary_mood VARCHAR(40),
  mood_tags TEXT[] NOT NULL DEFAULT '{}',
  bpm INTEGER,
  energy_score INTEGER,
  mood_confidence INTEGER,
  preview_available BOOLEAN NOT NULL DEFAULT FALSE,
  metadata_verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified',
  mood_classified_at TIMESTAMPTZ,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(artist, '') || ' ' || coalesce(album, '') || ' ' || coalesce(genre, '') || ' ' || coalesce(language, ''))
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_songs_genre ON songs (genre);
CREATE INDEX IF NOT EXISTS idx_songs_language ON songs (language);
CREATE INDEX IF NOT EXISTS idx_songs_artist ON songs (artist);
CREATE INDEX IF NOT EXISTS idx_songs_album ON songs (album);
CREATE INDEX IF NOT EXISTS idx_songs_provider ON songs (provider);
CREATE INDEX IF NOT EXISTS idx_songs_provider_track_id ON songs (provider, provider_track_id);
CREATE INDEX IF NOT EXISTS idx_songs_playback_type ON songs (playback_type);
CREATE INDEX IF NOT EXISTS idx_songs_playback_availability ON songs (playback_availability);
CREATE INDEX IF NOT EXISTS idx_songs_verification_status ON songs (verification_status);
CREATE INDEX IF NOT EXISTS idx_songs_full_playback ON songs (full_playback_available);
CREATE INDEX IF NOT EXISTS idx_songs_playback_source ON songs (playback_source);
CREATE INDEX IF NOT EXISTS idx_songs_normalized_key ON songs (normalized_key);
CREATE INDEX IF NOT EXISTS idx_songs_release_date ON songs (release_date DESC);
CREATE INDEX IF NOT EXISTS idx_songs_singers ON songs USING GIN (singers);
CREATE INDEX IF NOT EXISTS idx_songs_primary_mood ON songs (primary_mood);
CREATE INDEX IF NOT EXISTS idx_songs_mood_tags ON songs USING GIN (mood_tags);
CREATE INDEX IF NOT EXISTS idx_songs_search ON songs USING GIN (search_vector);

CREATE TABLE IF NOT EXISTS playlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  slug VARCHAR(120) UNIQUE,
  title VARCHAR(160) NOT NULL,
  subtitle VARCHAR(300) DEFAULT '',
  cover_url TEXT,
  is_curated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS playlist_songs (
  playlist_id UUID NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  song_id VARCHAR(128) NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (playlist_id, song_id)
);

CREATE TABLE IF NOT EXISTS liked_songs (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  song_id VARCHAR(128) NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  liked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, song_id)
);

CREATE TABLE IF NOT EXISTS listening_history (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  song_id VARCHAR(128) NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  played_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  context_mode VARCHAR(60)
);

CREATE INDEX IF NOT EXISTS idx_history_user_played ON listening_history (user_id, played_at DESC);

CREATE TABLE IF NOT EXISTS search_history (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query VARCHAR(200) NOT NULL,
  searched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_history_user ON search_history (user_id, searched_at DESC);

CREATE TABLE IF NOT EXISTS track_lyrics (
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
);

ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS album VARCHAR(255) NOT NULL DEFAULT '';
ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS synchronization_status VARCHAR(32) NOT NULL DEFAULT 'UNSYNCED';
ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS audio_version_id VARCHAR(200) NOT NULL DEFAULT '';
ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS isrc VARCHAR(32);
ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS duration_sec DOUBLE PRECISION;
ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS matched_duration_sec DOUBLE PRECISION;
ALTER TABLE track_lyrics ADD COLUMN IF NOT EXISTS diagnostics JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_track_lyrics_updated ON track_lyrics (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_track_lyrics_version ON track_lyrics (audio_version_id);
CREATE INDEX IF NOT EXISTS idx_track_lyrics_sync_status ON track_lyrics (synchronization_status);

CREATE TABLE IF NOT EXISTS lyric_events (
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
);

CREATE INDEX IF NOT EXISTS idx_lyric_events_song_seq ON lyric_events (song_id, sequence_index ASC);
CREATE INDEX IF NOT EXISTS idx_lyric_events_song_time ON lyric_events (song_id, start_time ASC);
CREATE INDEX IF NOT EXISTS idx_lyric_events_version ON lyric_events (song_id, audio_version_id);

CREATE TABLE IF NOT EXISTS song_structural_analysis (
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
);

CREATE INDEX IF NOT EXISTS idx_song_structural_updated ON song_structural_analysis (updated_at DESC);

CREATE EXTENSION IF NOT EXISTS "pg_trgm";
CREATE INDEX IF NOT EXISTS idx_songs_title_trgm ON songs USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_songs_artist_trgm ON songs USING GIN (artist gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_songs_album_trgm ON songs USING GIN (album gin_trgm_ops);

CREATE TABLE IF NOT EXISTS trending_snapshots (
  track_id VARCHAR(160) PRIMARY KEY,
  normalized_key VARCHAR(320) NOT NULL,
  trending_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  previous_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  current_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_provenance TEXT[] NOT NULL DEFAULT '{}',
  metrics_available BOOLEAN NOT NULL DEFAULT FALSE,
  last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trending_snapshots_score ON trending_snapshots (trending_score DESC);

-- Catalog expansion & same-day release automation tables
ALTER TABLE songs ADD COLUMN IF NOT EXISTS isrc VARCHAR(32);
ALTER TABLE songs ADD COLUMN IF NOT EXISTS recording_mbid VARCHAR(64);
ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_type VARCHAR(24) DEFAULT 'single';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_country VARCHAR(16) DEFAULT 'IN';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_timezone VARCHAR(64) DEFAULT 'Asia/Kolkata';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS publish_at_utc TIMESTAMPTZ;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_status VARCHAR(24) NOT NULL DEFAULT 'published';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS collaborating_artists TEXT[] DEFAULT '{}';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS edition VARCHAR(64) DEFAULT 'Standard';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS provider_mappings JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS metadata_completeness INTEGER NOT NULL DEFAULT 60;

CREATE INDEX IF NOT EXISTS idx_songs_isrc ON songs (isrc) WHERE isrc IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_songs_mbid ON songs (recording_mbid) WHERE recording_mbid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_songs_release_status ON songs (is_published, release_status, publish_at_utc DESC);

CREATE TABLE IF NOT EXISTS artists (
  id VARCHAR(160) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  normalized_name VARCHAR(255) NOT NULL,
  genres TEXT[] NOT NULL DEFAULT '{}',
  languages TEXT[] NOT NULL DEFAULT '{}',
  cover_url TEXT DEFAULT '',
  bio_summary TEXT DEFAULT '',
  external_ids JSONB NOT NULL DEFAULT '{}'::jsonb,
  discovery_source VARCHAR(80) NOT NULL DEFAULT 'seed',
  sync_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  discography_synced_at TIMESTAMPTZ,
  next_sync_at TIMESTAMPTZ,
  album_count INTEGER NOT NULL DEFAULT 0,
  track_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_artists_norm ON artists (normalized_name);
CREATE INDEX IF NOT EXISTS idx_artists_sync_status ON artists (sync_status, discography_synced_at);

CREATE TABLE IF NOT EXISTS albums (
  id VARCHAR(160) PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  normalized_key VARCHAR(320) NOT NULL,
  primary_artist_id VARCHAR(160),
  artist_name VARCHAR(255) NOT NULL,
  release_type VARCHAR(24) NOT NULL DEFAULT 'album',
  release_date DATE,
  release_country VARCHAR(16) NOT NULL DEFAULT 'IN',
  release_timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  publish_at_utc TIMESTAMPTZ,
  release_status VARCHAR(24) NOT NULL DEFAULT 'published',
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  cover_url TEXT DEFAULT '',
  total_tracks INTEGER NOT NULL DEFAULT 0,
  genre VARCHAR(80) NOT NULL DEFAULT 'Bollywood',
  language VARCHAR(40) NOT NULL DEFAULT 'Hindi',
  edition VARCHAR(64) DEFAULT 'Standard',
  provider_ids JSONB NOT NULL DEFAULT '{}'::jsonb,
  external_url TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_albums_norm ON albums (normalized_key);
CREATE INDEX IF NOT EXISTS idx_albums_published ON albums (is_published, release_date DESC);

CREATE TABLE IF NOT EXISTS scheduled_releases (
  id VARCHAR(160) PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  artist VARCHAR(255) NOT NULL,
  artist_id VARCHAR(160),
  album VARCHAR(255) NOT NULL DEFAULT 'Single',
  album_id VARCHAR(160),
  release_type VARCHAR(24) NOT NULL DEFAULT 'single',
  release_date DATE NOT NULL,
  release_country VARCHAR(16) NOT NULL DEFAULT 'IN',
  release_timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  publish_at_utc TIMESTAMPTZ NOT NULL,
  release_status VARCHAR(24) NOT NULL DEFAULT 'scheduled',
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  genre VARCHAR(80) NOT NULL DEFAULT 'Bollywood',
  language VARCHAR(40) NOT NULL DEFAULT 'Hindi',
  cover_url TEXT DEFAULT '',
  edition VARCHAR(64) DEFAULT 'Standard',
  isrc VARCHAR(32),
  recording_mbid VARCHAR(64),
  provider VARCHAR(40) NOT NULL,
  provider_mappings JSONB NOT NULL DEFAULT '{}'::jsonb,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT DEFAULT ''
);

ALTER TABLE scheduled_releases ADD COLUMN IF NOT EXISTS original_release_date DATE;
ALTER TABLE scheduled_releases ADD COLUMN IF NOT EXISTS provider_upload_date DATE;
ALTER TABLE scheduled_releases ADD COLUMN IF NOT EXISTS catalog_added_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE scheduled_releases ADD COLUMN IF NOT EXISTS release_verification_status VARCHAR(32) NOT NULL DEFAULT 'pending_verification';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS original_release_date DATE;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS provider_upload_date DATE;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS catalog_added_at TIMESTAMPTZ;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS release_verification_status VARCHAR(32) NOT NULL DEFAULT 'pending_verification';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS content_classification VARCHAR(32) NOT NULL DEFAULT 'music';

CREATE INDEX IF NOT EXISTS idx_scheduled_releases_status ON scheduled_releases (is_published, release_status, publish_at_utc ASC);
CREATE INDEX IF NOT EXISTS idx_scheduled_releases_orig_date ON scheduled_releases (release_verification_status, original_release_date DESC);
CREATE INDEX IF NOT EXISTS idx_songs_content_classification ON songs (content_classification);

CREATE TABLE IF NOT EXISTS catalog_sync_jobs (
  id VARCHAR(120) PRIMARY KEY,
  job_type VARCHAR(48) NOT NULL,
  target VARCHAR(255) NOT NULL,
  status VARCHAR(32) NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  tracks_imported INTEGER NOT NULL DEFAULT 0,
  albums_imported INTEGER NOT NULL DEFAULT 0,
  duplicates_merged INTEGER NOT NULL DEFAULT 0,
  attempt_count INTEGER NOT NULL DEFAULT 1,
  next_retry_at TIMESTAMPTZ,
  last_error TEXT,
  provider VARCHAR(40)
);

CREATE INDEX IF NOT EXISTS idx_catalog_sync_jobs_status ON catalog_sync_jobs (status, next_retry_at);

ALTER TABLE songs ADD COLUMN IF NOT EXISTS artwork_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS artwork_source VARCHAR(40) NOT NULL DEFAULT 'unverified';
ALTER TABLE songs ADD COLUMN IF NOT EXISTS artwork_checked_at TIMESTAMPTZ;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS trending_score DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE songs ADD COLUMN IF NOT EXISTS discovery_updated_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS discovery_sync_logs (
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
);

CREATE INDEX IF NOT EXISTS idx_discovery_sync_logs_time ON discovery_sync_logs (started_at DESC);

ALTER TABLE artists ADD COLUMN IF NOT EXISTS profile_image TEXT DEFAULT '';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT '';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS original_image_url TEXT DEFAULT '';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS optimized_image_url TEXT DEFAULT '';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_source VARCHAR(80) DEFAULT '';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_attribution TEXT DEFAULT '';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_verification_status VARCHAR(24) NOT NULL DEFAULT 'image_pending';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS image_quality_status VARCHAR(24) DEFAULT 'unknown';
ALTER TABLE artists ADD COLUMN IF NOT EXISTS crop_position JSONB NOT NULL DEFAULT '{"x":50,"y":20,"objectPosition":"50% 20%"}'::jsonb;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS last_image_verified_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_artists_image_verification ON artists (image_verification_status);

CREATE TABLE IF NOT EXISTS user_listening_events (
  event_id VARCHAR(128) PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  song_id VARCHAR(128) NOT NULL,
  title VARCHAR(255) NOT NULL,
  artist VARCHAR(255) NOT NULL,
  album VARCHAR(255) NOT NULL DEFAULT '',
  cover_url TEXT DEFAULT '',
  duration_sec INTEGER NOT NULL DEFAULT 0,
  listened_sec INTEGER NOT NULL DEFAULT 0,
  completion_ratio DOUBLE PRECISION NOT NULL DEFAULT 0,
  genre VARCHAR(80) NOT NULL DEFAULT 'Bollywood',
  language VARCHAR(40) NOT NULL DEFAULT 'Hindi',
  release_year VARCHAR(16) DEFAULT '',
  music_directors TEXT[] NOT NULL DEFAULT '{}',
  director_credit_verified BOOLEAN NOT NULL DEFAULT FALSE,
  outcome VARCHAR(24) NOT NULL DEFAULT 'meaningful',
  skipped BOOLEAN NOT NULL DEFAULT FALSE,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  event_year INTEGER NOT NULL,
  month_index INTEGER NOT NULL,
  weekday_index INTEGER NOT NULL,
  timezone VARCHAR(80) NOT NULL DEFAULT 'UTC',
  played_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_listening_events_year ON user_listening_events (user_id, event_year, played_at DESC);

CREATE TABLE IF NOT EXISTS user_unfolded_recaps (
  user_id VARCHAR(128) NOT NULL,
  recap_year INTEGER NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ready',
  has_opened BOOLEAN NOT NULL DEFAULT FALSE,
  summary_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, recap_year)
);
