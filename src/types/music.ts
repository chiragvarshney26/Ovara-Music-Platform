export type ProviderId = "jamendo" | "youtube" | "spotify" | "itunes";

export type PlaybackType = "full" | "preview" | "unavailable";

export type PlaybackSource =
  | "jamendo_stream"
  | "youtube_iframe"
  | "itunes_preview"
  | "preview_only"
  | "unavailable"
  | "none";

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "failed";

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

export type TransitionPreset = "short" | "normal" | "extended";

export type TransitionIntensity = "smooth" | "balanced" | "energetic";

export type TransitionType =
  | "crossfade"
  | "beat_aligned"
  | "phrase_aligned"
  | "outro_to_intro"
  | "hook_to_hook"
  | "energy_matched"
  | "smooth"
  | "energetic"
  | "dramatic";

export interface DjTransitionPlan {
  fromTrackId?: string;
  toTrackId: string;
  fromTitle?: string;
  toTitle: string;
  fromSectionLabel?: string;
  toSectionLabel: string;
  exitPointSec: number;
  entryPointSec: number;
  crossfadeDurationSec: number;
  transitionStyle: TransitionType;
  fadeCurve: "equal_power" | "s_curve" | "linear_dip";
  bpmDelta: number | null;
  harmonicScore: number | null;
  vocalClashRisk: number;
  instrumentalOverlap: boolean;
  explanation: string;
}

export interface SongSection {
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

export interface AvoidTuneSegment {
  id: string;
  startSec: number;
  endSec: number;
  sectionType: SongSection["type"];
  label: string;
  reason: string;
  energyScore: number;
  vocalPresence: number;
}

export interface AutoMixProviderCapabilities {
  activeEngine: "none" | "html5" | "youtube";
  trueCrossfadeSupported: boolean;
  precisionSeekSupported: boolean;
  audioAnalysisSupported: boolean;
  limitationNotice: string;
}

export interface Song {
  id: string;
  providerTrackId?: string;
  title: string;
  artist: string;
  singers?: string | string[];
  artistId?: string;
  album: string;
  albumId?: string;
  coverUrl: string;
  durationMs: number;
  duration: number; // full track duration in seconds
  genre: string;
  language?: string;
  explicit?: boolean;
  singer?: string;
  artists?: string[];
  coverImage?: string;
  officialLabel?: string;
  playable?: boolean;
  releaseDate?: string;
  releaseYear?: string;
  originalReleaseDate?: string;
  providerUploadDate?: string;
  catalogAddedAt?: string;
  releaseVerificationStatus?:
    | "verified_original"
    | "pending_verification"
    | "rejected_old"
    | "rejected_reupload"
    | "rejected_unverified";
  releaseType?: "album" | "single" | "ep" | "compilation" | "recreation" | "remaster";
  audioUrl: string;
  provider?: ProviderId;
  providerLabel?: string;
  playbackType?: PlaybackType;
  playbackAvailability?: PlaybackAvailabilityStatus;
  verificationStatus?: VerificationStatus;
  verifiedAt?: string;
  matchScore?: number;
  isPreviewOnly?: boolean;
  playbackSource?: PlaybackSource;
  fullPlaybackAvailable?: boolean;
  youtubeVideoId?: string;
  fallbackYoutubeVideoIds?: string[];
  license?: LicenseInfo;
  externalUrl?: string;
  // Optional AI DJ, Auto-Mix & Devotional annotations
  reason?: string;
  aiReason?: string;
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
  djPhase?: string;
  energyLabel?: string;
  compatibilityScore?: number;
  recommendedTransitionSec?: number;
  selectedStartSec?: number;
  selectedEndSec?: number;
  recommendedDurationSec?: number;
  activeSectionLabel?: string;
  activeSectionType?: SongSection["type"];
  activeSectionConfidence?: "verified_lyrics" | "verified_audio" | "estimated_unverified";
  activeSectionConfidenceScore?: number;
  overallConfidenceScore?: number;
  analysisStatus?: "pending" | "analyzing" | "ready" | "fallback" | "failed";
  analysisProvenance?: "verified_audio" | "verified_lyrics" | "metadata_estimated" | "manual_override";
  waveformPeaks?: number[];
  vocalActivityCurve?: number[];
  beatGridSec?: number[];
  phraseBoundariesSec?: number[];
  transitionType?: TransitionType;
  transitionDurationSec?: number;
  transitionPlan?: DjTransitionPlan;
  avoidSegments?: AvoidTuneSegment[];
  sections?: SongSection[];
  verifiedStructure?: boolean;
  agentMessage?: string;
  deity?: string;
  bhaktiCategory?: string;
  bhaktiCategories?: string[];
  isLiveKirtan?: boolean;
  mood?: string;
  festivalTags?: string[];
  lyrics?: string;
  syncedLyrics?: SyncedLyricLine[];
  lyricsSource?: string;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  genre: string;
  releaseYear: string;
  trackCount: number;
  provider?: ProviderId;
  externalUrl?: string;
}

export type ArtistImageVerificationStatus = "verified" | "image_pending" | "rejected";

export interface ArtistCropPosition {
  x: number;
  y: number;
  objectPosition: string;
}

export interface Artist {
  id: string;
  name: string;
  genre: string;
  coverUrl: string;
  profileImage?: string;
  originalImageUrl?: string;
  optimizedImageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  imageQualityStatus?: "high" | "medium" | "low" | "unknown";
  cropPosition?: ArtistCropPosition;
  lastImageVerifiedAt?: string;
  sampleTrack?: string;
  trackCount?: number;
  provider?: ProviderId;
  externalUrl?: string;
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

export interface ListeningHistoryEntry {
  id: string;
  song: Song;
  playedAt: string;
}

export interface PlaylistMeta {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  coverUrl?: string;
  accentStyle: "image" | "punjabi" | "hollywood" | "party" | "default";
  categoryTag: string;
  trackCount?: number;
  isUserCreated?: boolean;
  songs?: Song[];
  createdAt?: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  plan?: string;
  joinedYear?: string;
  source: "backend" | "firebase" | "local";
}

export type RepeatMode = "off" | "all" | "one";

export type DjModeId =
  | "Party"
  | "Romantic"
  | "Retro"
  | "Chill"
  | "Devotional"
  | "Wedding"
  | "Workout";

export interface AiDjMix {
  mode: string;
  title: string;
  summary: string;
  energyArc: string;
  generatedAt: string;
  tracks: Song[];
}

export interface SkippedTrackFeedback {
  id?: string;
  title?: string;
  artist?: string;
  genre?: string;
  releaseYear?: string;
}

export interface DjArtistOption {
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

export interface DjSessionPayload {
  mode: DjModeId | string;
  phase?: string;
  retroDecade?: string;
  eventType?: string;
  trackCount?: number;
  mood?: string;
  selectedArtists?: string[];
  strictArtistsOnly?: boolean;
  transitionPreset?: TransitionPreset;
  transitionIntensity?: TransitionIntensity;
  crossfadeDurationSec?: number | null;
  playBestSection?: boolean;
  avoidTuneEnabled?: boolean;
  avoidStartingEnabled?: boolean;
  currentTrack?: Partial<
    Pick<
      Song,
      "id" | "title" | "artist" | "singer" | "artists" | "genre" | "releaseYear" | "language" | "album" | "bpm"
    >
  >;
  excludeIds?: string[];
  excludeTitles?: string[];
  skippedTracks?: SkippedTrackFeedback[];
  lockedTracks?: Array<{ index: number; song: Song }>;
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
  selectedArtists?: string[];
  strictArtistsOnly?: boolean;
  artistAvailability?: DjArtistAvailabilityItem[];
  artistDistribution?: Record<string, number>;
  limitationNotice?: string;
  transitionPreset?: TransitionPreset;
  transitionIntensity?: TransitionIntensity;
  transitionDurationSec?: number;
  playBestSection?: boolean;
  avoidTuneEnabled?: boolean;
  avoidStartingEnabled?: boolean;
  title: string;
  summary: string;
  energyArc: string;
  agentMessage: string;
  tracks: Song[];
  validatedCount: number;
  verifiedStructureCount?: number;
  latencyMs: number;
  generatedAt: string;
}

export type ThemeMode = "dark" | "light";
export type ShakeSensitivity = "gentle" | "balanced" | "firm";

export interface AppSettings {
  theme: ThemeMode;
  audioQuality: "standard" | "high" | "lossless";
  crossfadeSeconds: number;
  autoplaySimilar: boolean;
  normalizeVolume: boolean;
  shakeToClose: boolean;
  shakeSensitivity: ShakeSensitivity;
  apiBaseUrl: string;
}

export interface SyncedLyricWord {
  timeSec: number;
  endTimeSec?: number;
  text: string;
}

export interface SyncedLyricLine {
  lyricEventId?: string;
  occurrenceIndex?: number;
  timeSec: number;
  endTimeSec?: number;
  text: string;
  words?: SyncedLyricWord[];
}

export type LyricsTimingMode = "word" | "line" | "plain" | "none";

export type LyricsSyncStatus =
  | "VERIFIED_WORD_SYNC"
  | "VERIFIED_LINE_SYNC"
  | "NEEDS_ALIGNMENT"
  | "UNSYNCED"
  | "VERSION_MISMATCH";

export interface LyricsDiagnostics {
  synchronizationStatus: LyricsSyncStatus;
  source: string;
  audioVersionId: string;
  matchedTitle?: string;
  matchedArtist?: string;
  matchedAlbum?: string;
  matchedDurationSec?: number;
  requestedDurationSec?: number;
  durationMismatchSec?: number;
  timestampValid: boolean;
  timestampsMonotonic: boolean;
  totalOccurrences: number;
  uniqueLineCount: number;
  repeatedLineOccurrences: number;
  hasWordTimestamps: boolean;
  issues: string[];
}

export interface LyricsResult {
  trackId: string;
  title: string;
  artist: string;
  language: string;
  format: "lrc" | "plain" | "none";
  isSynced: boolean;
  timingMode?: LyricsTimingMode;
  hasWordTimestamps?: boolean;
  synchronizationStatus?: LyricsSyncStatus;
  audioVersionId?: string;
  matchedDurationSec?: number;
  durationMismatchSec?: number;
  isrc?: string;
  source: string;
  lines: SyncedLyricLine[];
  plainText: string;
  rawLrc?: string;
  diagnostics?: LyricsDiagnostics;
  cached?: boolean;
}

export type EqPresetId =
  | "flat"
  | "bass_boost"
  | "treble"
  | "vocal"
  | "classical"
  | "pop"
  | "rock"
  | "custom";

export interface EqSettings {
  enabled: boolean;
  preset: EqPresetId;
  bands: [number, number, number, number, number];
}

export interface TrendingSong extends Song {
  trendingRank: number;
  velocityLabel: string;
  isNewRelease: boolean;
  isRisingFast: boolean;
  indiaCategory: "hindi_bollywood" | "punjabi" | "haryanvi";
}

export interface TrendingSectionsData {
  trendingInIndia: TrendingSong[];
  viralHindiSongs: TrendingSong[];
  bollywoodTrending?: TrendingSong[];
  bollywoodReelsHits: TrendingSong[];
  punjabiTrending: TrendingSong[];
  haryanviTrending: TrendingSong[];
  risingFast: TrendingSong[];
  trendingThisWeek?: TrendingSong[];
  viralThisWeek: TrendingSong[];
  songs: TrendingSong[];
  proportions?: {
    hindiBollywoodPct: number;
    punjabiPct: number;
    haryanviPct: number;
  };
  refreshedAt: string;
  nextRefreshAt: string;
  stale: boolean;
}

export interface SearchSuggestItem {
  id: string;
  kind: "song" | "artist" | "album" | "playlist";
  title: string;
  subtitle: string;
  coverUrl?: string;
  profileImage?: string;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  cropPosition?: ArtistCropPosition;
  targetUrl?: string;
  song?: Song;
}

export interface NewReleasesFeedData {
  category: string;
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  songs: Song[];
  latestHindi?: Song[];
  latestEnglish?: Song[];
  latestBollywood: Song[];
  latestHindiSingles: Song[];
  latestPunjabi: Song[];
  latestHaryanvi: Song[];
  latestDevotional: Song[];
  latestInternational: Song[];
  latestRegional: Song[];
  latestAlbums: Album[];
  allNewReleases: Song[];
  lastSyncedAt: string;
}

export interface ArtistDiscographyResponse {
  artist: Artist;
  albums: Album[];
  singles: Album[];
  collaborations: Song[];
  tracks: Song[];
  stats: {
    totalTracks: number;
    albumCount: number;
    singleCount: number;
    collaborationCount: number;
  };
}

export interface HomeArtistItem {
  id: string;
  name: string;
  genre: string;
  profileImage?: string;
  coverUrl: string;
  cropPosition?: ArtistCropPosition;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  trackCount: number;
  playCount: number;
  fromUserHistory: boolean;
  reason: string;
  isBhakti?: boolean;
}

export interface HomeCollectionItem {
  slug: string;
  title: string;
  subtitle: string;
  categoryTag: string;
  coverUrl: string;
  secondaryCovers: string[];
  trackCount: number;
  accentStyle: "image" | "punjabi" | "hollywood" | "party" | "default";
}

export interface HomeMoodGenreItem {
  id: string;
  label: string;
  subtitle: string;
  theme: "black" | "white" | "crimson";
  size: "wide" | "narrow" | "tall";
  trackCount: number;
  coverUrl: string;
  targetUrl: string;
}

export interface HomeFeedData {
  generatedAt: string;
  hero: {
    featuredTrack: Song;
    backingQueue: Song[];
    reason: string;
    isPersonalized: boolean;
  };
  topArtists: HomeArtistItem[];
  collections: HomeCollectionItem[];
  becauseYouListen: {
    mode: "personalized" | "discovery";
    heading: string;
    seedArtist: string;
    seedArtistsAvailable: string[];
    artists: HomeArtistItem[];
    songs: Song[];
  };
  moodsAndGenres: HomeMoodGenreItem[];
  dailyMix: {
    title: string;
    subtitle: string;
    isPersonalized: boolean;
    basedOn: string[];
    coverUrls: string[];
    tracks: Song[];
  };
  freshFromIndia: {
    all: Song[];
    bollywood: Song[];
    punjabi: Song[];
    haryanvi: Song[];
    indie: Song[];
    devotional: Song[];
  };
  discoverySpotlight: {
    albums: Album[];
  };
  mostListenedPlaylists?: MostListenedPlaylistsHomeBlock;
}

export interface MovieSoundtrackPlaybackSummary {
  fullAvailable: number;
  previewOnly: number;
  unavailable: number;
  hasPlayableAudio: boolean;
}

export interface MovieSoundtrackListeningStats {
  plays30d: number;
  uniqueListeners30d: number;
  totalDurationSec30d: number;
  recentMomentum7d: number;
  listeningScore: number;
}

export interface MovieSoundtrackSummaryCard {
  id: string;
  slug: string;
  movieTitle: string;
  subtitle: string;
  releaseYear: string;
  releaseDate?: string;
  language: string;
  genre: string;
  coverUrl: string;
  secondaryCovers: string[];
  musicDirectors: string[];
  topSingers: string[];
  songCount: number;
  playbackSummary: MovieSoundtrackPlaybackSummary;
  listeningStats: MovieSoundtrackListeningStats;
  badgeText: string;
  rank: number;
}

export interface MostListenedPlaylistsHomeBlock {
  title: string;
  subtitle: string;
  rankingMode: "listening_30d" | "discovery";
  rankingNote: string;
  totalCollections: number;
  featured: MovieSoundtrackSummaryCard | null;
  supporting: MovieSoundtrackSummaryCard[];
  collections: MovieSoundtrackSummaryCard[];
  items?: MovieSoundtrackSummaryCard[];
}

export interface ArtistRadioResponse {
  artist: string;
  stationTitle: string;
  tracks: Song[];
  total: number;
}


