export interface CentralizedSongEntry {
  id: string;
  title: string;
  singer: string;
  artists: string[];
  album: string;
  releaseYear: string;
  releaseDate: string;
  genre: string;
  language: "Hindi" | "Punjabi" | "Hindi/Instrumental";
  duration: number;
  coverImage: string;
  youtubeVideoId: string;
  channelTitle: string;
  officialLabel: string;
  playable: boolean;
  playbackAvailability: "full_available" | "unavailable";
  verificationStatus: "verified_direct" | "verified_match" | "unavailable";
  verifiedAt: string;
  externalUrl: string;
  sourceCollection?: string;
  unavailableReason?: string;
}
