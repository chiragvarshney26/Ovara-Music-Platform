export type DeityId =
  | "krishna"
  | "radha-krishna"
  | "ram"
  | "shiv"
  | "hanuman"
  | "durga"
  | "ganesh"
  | "vishnu"
  | "sai-baba"
  | "shyam-baba"
  | "vedic-universal";

export type BhaktiCategorySlug =
  | "krishna-bhajans"
  | "radha-krishna-bhajans"
  | "ram-bhajans"
  | "shiv-bhajans"
  | "hanuman-bhajans"
  | "mata-rani-durga-bhajans"
  | "ganesh-bhajans"
  | "vishnu-narayan-bhajans"
  | "sai-baba-bhajans"
  | "shyam-baba-bhajans"
  | "morning-bhajans"
  | "aarti-and-mantras"
  | "sanskrit-stotras"
  | "bhagavad-gita"
  | "live-kirtans-satsang";

export type BhaktiMood =
  | "Peaceful & Meditative"
  | "Morning Awakening"
  | "Sacred Aarti"
  | "Ecstatic Kirtan"
  | "Devotional Katha"
  | "Festival Celebration";

export interface SyncedLyricLine {
  timeSec: number;
  text: string;
}

export interface BhaktiSongEntry {
  id: string;
  title: string;
  singer: string;
  artists: string[];
  deity: DeityId;
  bhaktiCategory: BhaktiCategorySlug;
  bhaktiCategories: BhaktiCategorySlug[];
  album: string;
  releaseYear: string;
  releaseDate: string;
  genre: string;
  language: string;
  duration: number;
  coverImage: string;
  youtubeVideoId: string;
  audioUrl?: string;
  provider?: "youtube" | "jamendo" | "itunes";
  channelTitle: string;
  officialLabel: string;
  playable: boolean;
  playbackAvailability: "full_available" | "unavailable";
  verificationStatus: "verified_direct" | "verified_match" | "unavailable";
  verifiedAt: string;
  externalUrl: string;
  isLiveKirtan: boolean;
  mood: BhaktiMood;
  festivalTags: string[];
  lyrics?: string;
  syncedLyrics?: SyncedLyricLine[];
  lyricsSource?: string;
  sourceCollection?: string;
  unavailableReason?: string;
}
