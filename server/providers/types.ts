export type ProviderId = "jamendo" | "spotify" | "itunes" | "youtube";

export type PlaybackType = "full" | "preview" | "unavailable";

export type PlaybackSource =
  | "jamendo_stream"
  | "youtube_iframe"
  | "itunes_preview"
  | "none";

export type FullTrackStatus =
  | "full_stream"
  | "full_youtube_iframe"
  | "preview_only"
  | "metadata_only";

export type PlaybackAvailabilityStatus =
  | "full_available"
  | "preview_only"
  | "unavailable";

export type VerificationStatus =
  | "verified_direct"
  | "verified_match"
  | "unverified"
  | "unavailable";

export interface LicenseInfo {
  name: string;
  url?: string;
  attribution?: string;
  terms: string;
}

export interface SongSectionDTO {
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

export interface DjTransitionPlanDTO {
  fromTrackId?: string;
  toTrackId: string;
  fromTitle?: string;
  toTitle: string;
  fromSectionLabel?: string;
  toSectionLabel: string;
  exitPointSec: number;
  entryPointSec: number;
  crossfadeDurationSec: number;
  transitionStyle: string;
  fadeCurve: "equal_power" | "s_curve" | "linear_dip";
  bpmDelta: number | null;
  harmonicScore: number | null;
  vocalClashRisk: number;
  instrumentalOverlap: boolean;
  explanation: string;
}

export type ReleaseType = "album" | "single" | "ep" | "compilation" | "recreation" | "remaster";

export type ReleaseVerificationStatus =
  | "verified_original"
  | "pending_verification"
  | "rejected_old"
  | "rejected_reupload"
  | "rejected_unverified";

export type ReleaseStatus =
  | "published"
  | "scheduled"
  | "delayed"
  | "postponed"
  | "unreleased";

export interface PlaybackSourceEntry {
  provider: ProviderId;
  source: PlaybackSource;
  audioUrl?: string;
  youtubeVideoId?: string;
  durationSec?: number;
  verified: boolean;
  isPreview: boolean;
  matchScore?: number;
  externalUrl?: string;
  lastCheckedAt?: string;
}

export interface SongDTO {
  id: string;
  providerTrackId?: string;
  isrc?: string;
  recordingMbid?: string;
  title: string;
  artist: string;
  artistId: string;
  album: string;
  albumId: string;
  coverUrl: string;
  durationMs: number;
  duration: number;
  genre: string;
  language?: string;
  explicit?: boolean;
  singer?: string;
  artists?: string[];
  singers?: string[];
  collaboratingArtists?: string[];
  coverImage?: string;
  officialLabel?: string;
  playable?: boolean;
  normalizedKey?: string;
  releaseDate: string;
  releaseYear: string;
  originalReleaseDate?: string;
  providerUploadDate?: string;
  catalogAddedAt?: string;
  releaseVerificationStatus?: ReleaseVerificationStatus;
  releaseOriginNote?: string;
  contentClassification?:
    | "music"
    | "bhajan"
    | "instrumental"
    | "podcast"
    | "katha"
    | "advertisement"
    | "speech"
    | "other_non_music"
    | "pending_review";
  contentReviewReason?: string;
  releaseType?: ReleaseType;
  releaseCountry?: string;
  releaseTimezone?: string;
  publishAtUtc?: string;
  releaseStatus?: ReleaseStatus;
  isPublished?: boolean;
  edition?: string;
  providerMappings?: Record<string, string>;
  metadataCompleteness?: number;
  artworkVerified?: boolean;
  artworkSource?:
    | "provider_official"
    | "spotify"
    | "itunes"
    | "musicbrainz_caa"
    | "youtube_thumbnail"
    | "artist_fallback"
    | "unverified";
  artworkCheckedAt?: string;
  trendingScore?: number;
  discoveryUpdatedAt?: string;
  categoryBucket?: string;
  importedAt?: string;
  audioUrl: string;
  provider: ProviderId;
  providerLabel: string;
  playbackType: PlaybackType;
  playbackAvailability?: PlaybackAvailabilityStatus;
  verificationStatus?: VerificationStatus;
  verifiedAt?: string;
  isPreviewOnly?: boolean;
  fullPlaybackAvailable: boolean;
  playbackSource?: PlaybackSource;
  fullTrackStatus?: FullTrackStatus;
  youtubeVideoId?: string;
  fallbackYoutubeVideoIds?: string[];
  playbackSources?: PlaybackSourceEntry[];
  lastPlaybackCheckedAt?: string;
  license: LicenseInfo;
  externalUrl: string;
  reason?: string;
  bpm?: number;
  estimatedTempoBpm?: number;
  bpmSource?: "verified_audio" | "metadata" | "estimated" | "unknown";
  bpmConfidence?: number;
  tempoStability?: "steady" | "variable" | "rubato";
  musicalKey?: string;
  camelotKey?: string;
  energyScore?: number;
  danceabilityScore?: number;
  dynamicRangeScore?: number;
  percussionProfile?: "tabla_dhol" | "electronic_kick" | "acoustic_light" | "ambient" | "mixed";
  isLiveRecording?: boolean;
  styleCluster?: string;
  transitionNote?: string;
  aiReason?: string;
  djPhase?: string;
  energyLabel?: "Calm" | "Groove" | "High Energy";
  compatibilityScore?: number;
  recommendedTransitionSec?: number;
  selectedStartSec?: number;
  selectedEndSec?: number;
  recommendedDurationSec?: number;
  activeSectionLabel?: string;
  activeSectionType?: SongSectionDTO["type"];
  activeSectionConfidence?: "verified_lyrics" | "verified_audio" | "estimated_unverified";
  activeSectionConfidenceScore?: number;
  overallConfidenceScore?: number;
  analysisStatus?: "pending" | "analyzing" | "ready" | "fallback" | "failed";
  analysisProvenance?: "verified_audio" | "verified_lyrics" | "metadata_estimated" | "manual_override";
  waveformPeaks?: number[];
  vocalActivityCurve?: number[];
  beatGridSec?: number[];
  phraseBoundariesSec?: number[];
  transitionType?:
    | "crossfade"
    | "beat_aligned"
    | "phrase_aligned"
    | "outro_to_intro"
    | "hook_to_hook"
    | "energy_matched"
    | "smooth"
    | "energetic"
    | "dramatic";
  transitionDurationSec?: number;
  transitionPlan?: DjTransitionPlanDTO;
  avoidSegments?: Array<{
    id: string;
    startSec: number;
    endSec: number;
    sectionType: SongSectionDTO["type"];
    label: string;
    reason: string;
    energyScore: number;
    vocalPresence: number;
  }>;
  sections?: SongSectionDTO[];
  verifiedStructure?: boolean;
  agentMessage?: string;
  deity?: string;
  bhaktiCategory?: string;
  bhaktiCategories?: string[];
  isLiveKirtan?: boolean;
  mood?: string;
  primaryMood?: string;
  moodTags?: string[];
  moodConfidence?: number;
  classificationSignals?: string[];
  previewAvailable?: boolean;
  metadataVerificationStatus?: VerificationStatus;
  festivalTags?: string[];
  lyrics?: string;
  syncedLyrics?: Array<{ timeSec: number; text: string }>;
  lyricsSource?: string;
}

export interface AlbumDTO {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  coverUrl: string;
  genre: string;
  language?: string;
  releaseDate?: string;
  releaseYear: string;
  releaseType?: ReleaseType;
  releaseCountry?: string;
  releaseTimezone?: string;
  publishAtUtc?: string;
  releaseStatus?: ReleaseStatus;
  isPublished?: boolean;
  edition?: string;
  trackCount: number;
  provider: ProviderId;
  providerMappings?: Record<string, string>;
  externalUrl?: string;
}

export type ArtistImageVerificationStatus = "verified" | "image_pending" | "rejected";

export type ArtistImageQualityStatus = "high" | "medium" | "low" | "unknown";

export interface ArtistCropPosition {
  x: number;
  y: number;
  objectPosition: string;
}

export interface ArtistPortraitMetadata {
  profileImage: string;
  originalImageUrl?: string;
  optimizedImageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageVerificationStatus: ArtistImageVerificationStatus;
  imageQualityStatus?: ArtistImageQualityStatus;
  cropPosition: ArtistCropPosition;
  lastImageVerifiedAt?: string;
}

export interface ArtistDTO {
  id: string;
  name: string;
  normalizedName?: string;
  genre: string;
  genres?: string[];
  languages?: string[];
  coverUrl: string;
  profileImage?: string;
  originalImageUrl?: string;
  optimizedImageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  imageQualityStatus?: ArtistImageQualityStatus;
  cropPosition?: ArtistCropPosition;
  lastImageVerifiedAt?: string;
  bio?: string;
  sampleTrack?: string;
  trackCount?: number;
  albumCount?: number;
  externalIds?: Record<string, string>;
  discoverySource?: string;
  syncStatus?: "pending" | "syncing" | "synced" | "failed";
  discographySyncedAt?: string;
  lastError?: string;
  provider: ProviderId;
  externalUrl?: string;
}

export interface ScheduledReleaseRecord {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  album: string;
  albumId?: string;
  releaseType: ReleaseType;
  releaseDate: string;
  originalReleaseDate?: string;
  providerUploadDate?: string;
  catalogAddedAt?: string;
  releaseVerificationStatus?: ReleaseVerificationStatus;
  releaseCountry: string;
  releaseTimezone: string;
  publishAtUtc: string;
  releaseStatus: ReleaseStatus;
  isPublished: boolean;
  genre: string;
  language: string;
  coverUrl: string;
  edition?: string;
  isrc?: string;
  recordingMbid?: string;
  provider: ProviderId;
  providerMappings?: Record<string, string>;
  discoveredAt: string;
  publishedAt?: string;
  lastCheckedAt: string;
  notes?: string;
}

export interface ImportJobRecord {
  id: string;
  jobType: "artist_discography" | "batch_expansion" | "release_discovery" | "retry_sync";
  target: string;
  status: "running" | "completed" | "failed" | "scheduled_retry";
  startedAt: string;
  completedAt?: string;
  tracksImported: number;
  albumsImported: number;
  duplicatesMerged: number;
  attemptCount: number;
  nextRetryAt?: string;
  error?: string;
  provider?: string;
}

export interface SyncMonitorSummary {
  lastSuccessfulSyncAt: string | null;
  lastReleaseSyncAt: string | null;
  schedulerActive: boolean;
  totalArtistsTracked: number;
  syncedArtistsCount: number;
  pendingArtistsCount: number;
  failedArtistsCount: number;
  totalAlbumsTracked: number;
  publishedTracksCount: number;
  upcomingReleasesCount: number;
  newlyDiscoveredReleases24h: number;
  duplicatesMergedTotal: number;
  failedJobsQueueCount: number;
  avgMetadataCompleteness: number;
  recentProviderErrors: Array<{
    provider: string;
    target: string;
    message: string;
    at: string;
  }>;
}

export interface ProviderSearchParams {
  query: string;
  genre?: string;
  artist?: string;
  page?: number;
  limit?: number;
  country?: string;
}

export interface ProviderSearchResult {
  songs: SongDTO[];
  total: number;
  hasMore: boolean;
}

export interface PlaybackAvailability {
  playable: boolean;
  playbackType: PlaybackType;
  playbackAvailability?: PlaybackAvailabilityStatus;
  verificationStatus?: VerificationStatus;
  fullPlaybackAvailable: boolean;
  playbackSource?: PlaybackSource;
  fullTrackStatus?: FullTrackStatus;
  audioUrl: string;
  youtubeVideoId?: string;
  externalUrl?: string;
  reason?: string;
}

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  configured: boolean;
  supportsFullPlayback: boolean;
  playbackType: PlaybackType;
  capabilities: string[];
  setupNote?: string;
}

/**
 * Modular Music Provider Contract.
 * Every authorized provider exposes search, track metadata, playback availability,
 * artwork resolution, and licensing information.
 */
export interface MusicProvider {
  readonly id: ProviderId;
  readonly name: string;
  isConfigured(): boolean;
  getStatus(): ProviderStatus;
  search(params: ProviderSearchParams): Promise<ProviderSearchResult>;
  getTrackMetadata(providerTrackId: string): Promise<SongDTO | null>;
  getPlaybackAvailability(track: SongDTO): PlaybackAvailability;
  getArtwork(track: SongDTO): string;
  getLicenseInfo(track: SongDTO): LicenseInfo;
}
