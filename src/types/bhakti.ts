import type { ArtistCropPosition, ArtistImageVerificationStatus, Song } from "./music";

export interface BhaktiStats {
  totalBhajans: number;
  verifiedPlayableCount: number;
  unavailableCount: number;
  categoryCount: number;
  artistCount: number;
  featuredMasterCount: number;
}

export interface BhaktiCategory {
  slug: string;
  title: string;
  shortTitle: string;
  subtitle: string;
  deityFocus: string;
  trackCount: number;
  playableCount: number;
  coverImage: string;
}

export interface BhaktiArtist {
  slug: string;
  name: string;
  role: string;
  tradition: string;
  deitySpecialty: string[];
  bio: string;
  imageUrl: string;
  profileImage?: string;
  originalImageUrl?: string;
  optimizedImageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  imageQualityStatus?: "high" | "medium" | "low" | "unknown";
  cropPosition?: ArtistCropPosition;
  lastImageVerifiedAt?: string;
  trackCount: number;
  playableCount: number;
  languages: string[];
  featuredAlbums: Array<{
    title: string;
    trackCount: number;
    coverUrl: string;
    releaseYear: string;
  }>;
  popularBhajans: Song[];
  playlists: Array<{
    slug: string;
    title: string;
    subtitle: string;
    tracks: Song[];
  }>;
  isFeaturedMaster: boolean;
}

export interface BhaktiExperience {
  slug: string;
  title: string;
  subtitle: string;
  kind: "experience" | "festival";
  scheduleHint: string;
  description: string;
  coverImage: string;
  tracks: Song[];
}

export interface BhaktiOverviewResponse {
  stats: BhaktiStats;
  categories: BhaktiCategory[];
  featuredArtists: BhaktiArtist[];
  experiences: BhaktiExperience[];
  festivals: BhaktiExperience[];
  featuredBhajans: Song[];
}

export interface BhaktiSongsResponse {
  total: number;
  playableTotal: number;
  page: number;
  limit: number;
  hasMore: boolean;
  songs: Song[];
}
