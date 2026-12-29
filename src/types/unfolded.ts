import type {
  ArtistCropPosition,
  ArtistImageVerificationStatus,
  PlaybackType,
  ProviderId,
} from "./music";

export type ListeningOutcome =
  | "meaningful"
  | "completed"
  | "partial"
  | "skipped";

export interface ListeningEventRecord {
  eventId: string;
  sessionId: string;
  songId: string;
  title: string;
  artist: string;
  singer?: string;
  artists?: string[];
  album: string;
  coverUrl: string;
  durationSec: number;
  listenedSec: number;
  completionRatio: number;
  genre: string;
  language: string;
  releaseYear?: string;
  provider?: ProviderId;
  playbackType?: PlaybackType;
  musicDirectors: string[];
  directorCreditVerified: boolean;
  outcome: ListeningOutcome;
  skipped: boolean;
  completed: boolean;
  repeatedInSession: number;
  playedInBackground: boolean;
  playedAtIso: string;
  year: number;
  monthIndex: number; // 0-11 in user's local timezone
  weekdayIndex: number; // 0-6 in user's local timezone (0 = Sunday)
  timezone: string;
  isLegacyEstimate?: boolean;
}

export interface UnfoldedArtistStat {
  name: string;
  normalizedName: string;
  listeningSeconds: number;
  playCount: number;
  completedCount: number;
  topSongTitle?: string;
  profileImage?: string;
  cropPosition?: ArtistCropPosition;
  imageVerificationStatus?: ArtistImageVerificationStatus;
}

export interface UnfoldedDirectorStat {
  name: string;
  normalizedName: string;
  listeningSeconds: number;
  playCount: number;
  songCount: number;
  topSongTitle?: string;
  sampleAlbum?: string;
  profileImage?: string;
  cropPosition?: ArtistCropPosition;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  verifiedSource: string;
}

export interface UnfoldedSongStat {
  songId: string;
  title: string;
  artist: string;
  singer?: string;
  album: string;
  coverUrl: string;
  releaseYear?: string;
  musicDirectors: string[];
  directorCreditVerified: boolean;
  listeningSeconds: number;
  playCount: number;
  completedCount: number;
  genre: string;
  language: string;
}

export interface UnfoldedDistributionStat {
  label: string;
  listeningSeconds: number;
  playCount: number;
  percentage: number;
}

export type UnfoldedPersonalityId =
  | "romantic_soul"
  | "retro_explorer"
  | "devotional_heart"
  | "beat_seeker"
  | "musical_explorer"
  | "melody_collector";

export interface UnfoldedPersonality {
  id: UnfoldedPersonalityId;
  title: string;
  subtitle: string;
  description: string;
  supportingStatLabel: string;
  supportingStatValue: string;
  accentTone: "crimson" | "silver" | "ruby" | "emerald";
}

export interface UnfoldedMilestoneItem {
  label: string;
  value: string;
  detail: string;
}

export type UnfoldedRecapStatus = "ready" | "collecting" | "empty";

export interface UnfoldedYearSummary {
  totalListeningSeconds: number;
  totalMinutes: number;
  totalHoursDecimal: number;
  meaningfulPlays: number;
  completedPlays: number;
  skippedPlays: number;
  uniqueSongsCount: number;
  uniqueArtistsCount: number;
  uniqueDirectorsCount: number;
  mostActiveMonthIndex: number;
  mostActiveMonthLabel: string;
  mostActiveMonthMinutes: number;
  mostActiveWeekdayIndex: number;
  mostActiveWeekdayLabel: string;
  longestStreakDays: number;
  discoveryRatePct: number;
  topDiscoveryTrack?: {
    songId: string;
    title: string;
    artist: string;
    monthLabel: string;
    coverUrl: string;
  };
}

export interface UnfoldedYearRecap {
  year: number;
  userId: string;
  generatedAt: string;
  timezone: string;
  status: UnfoldedRecapStatus;
  hasOpened: boolean;
  isIncompleteHistorical: boolean;
  historicalNote?: string;
  minimumMeaningfulPlaysRequired: number;
  currentMeaningfulPlays: number;
  summary: UnfoldedYearSummary;
  topArtists: UnfoldedArtistStat[];
  topSong: UnfoldedSongStat | null;
  topDirectors: UnfoldedDirectorStat[];
  topGenres: UnfoldedDistributionStat[];
  topLanguages: UnfoldedDistributionStat[];
  monthlyMinutes: number[];
  personality: UnfoldedPersonality | null;
  milestones: UnfoldedMilestoneItem[];
}

export interface EnrichedUnfoldedCreditsRequestItem {
  songId: string;
  title: string;
  artist: string;
  album?: string;
  releaseYear?: string;
}

export interface EnrichedDirectorProfile {
  name: string;
  profileImage?: string;
  cropPosition?: ArtistCropPosition;
  imageVerificationStatus?: ArtistImageVerificationStatus;
}

export interface EnrichedUnfoldedCreditsResponse {
  credits: Record<
    string,
    {
      musicDirectors: string[];
      directorCreditVerified: boolean;
      verifiedSource: string;
    }
  >;
  portraits: Record<string, EnrichedDirectorProfile>;
}
