import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { resolveVerifiedMusicDirectors } from "./unfoldedCreditsService.ts";
import {
  attachVerifiedPlaybackToCatalogSong,
  buildNormalizedKey,
  getAllCatalogSongsSnapshot,
  getCatalogSongById,
  ingestSongsIntoCatalog,
  isValidArtworkUrl,
  persistDiscoveredCatalogSnapshot,
} from "./catalogImporter.ts";
import { getITunesProvider, getYouTubeProvider } from "../providers/providerRegistry.ts";
import { YouTubeQuotaError } from "../providers/youtubeProvider.ts";
import type { AlbumDTO, SongDTO } from "../providers/types.ts";
import {
  flushSoundtrackPlaybackCacheSync,
  getAllCachedPlaybackRecords,
  getPlaybackRejectionStats,
  recordRejections,
  setCachedPlaybackRecord,
} from "./soundtrackPlaybackCache.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../data");
const SOUNDTRACKS_SNAPSHOT_PATH = path.join(DATA_DIR, "movieSoundtracksSnapshot.json");
const LISTENING_STATS_PATH = path.join(DATA_DIR, "soundtrackListeningStats.json");

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LISTEN_EVENTS = 12000;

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

export interface MovieSoundtrackCollection {
  id: string;
  slug: string;
  movieTitle: string;
  subtitle: string;
  releaseYear: string;
  releaseDate: string;
  hasVerifiedOst: boolean;
  language: string;
  genre: string;
  coverUrl: string;
  secondaryCovers: string[];
  musicDirectors: string[];
  directorCreditVerified: boolean;
  topSingers: string[];
  songCount: number;
  songIds: string[];
  playbackSummary: MovieSoundtrackPlaybackSummary;
  metadataComplete: boolean;
  missingMetadataFields: string[];
  listeningStats: MovieSoundtrackListeningStats;
  verifiedAt: string;
}

export interface MovieSoundtrackSummaryCard {
  id: string;
  slug: string;
  movieTitle: string;
  subtitle: string;
  releaseYear: string;
  releaseDate: string;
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
  items: MovieSoundtrackSummaryCard[];
}

interface ListenEventEntry {
  slug: string;
  songId: string;
  listenerHash: string;
  durationSec: number;
  ts: number;
}

interface PersistedSoundtrackStatsFile {
  updatedAt: string;
  events: ListenEventEntry[];
}

interface PersistedSoundtracksSnapshotFile {
  updatedAt: string;
  collections: MovieSoundtrackCollection[];
}

export const PRIORITY_MOVIE_SEEDS: Array<{
  title: string;
  query: string;
  language: string;
  yearHint?: string;
  fallbackSingleSearch?: boolean;
}> = [
  { title: "Dhurandhar", query: "Dhurandhar Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2025", fallbackSingleSearch: true },
  { title: "Saiyaara", query: "Saiyaara Mohit Suri Tanishk Bagchi", language: "Hindi", yearHint: "2025" },
  { title: "Animal", query: "Animal Original Motion Picture Soundtrack Ranbir", language: "Hindi", yearHint: "2023" },
  { title: "Aashiqui 2", query: "Aashiqui 2 Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2013" },
  { title: "Kabir Singh", query: "Kabir Singh Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2019" },
  { title: "Rockstar", query: "Rockstar Original Motion Picture Soundtrack A R Rahman", language: "Hindi", yearHint: "2011" },
  { title: "Yeh Jawaani Hai Deewani", query: "Yeh Jawaani Hai Deewani Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2013" },
  { title: "Ae Dil Hai Mushkil", query: "Ae Dil Hai Mushkil Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2016" },
  { title: "Sanam Teri Kasam", query: "Sanam Teri Kasam Himesh Reshammiya Soundtrack", language: "Hindi", yearHint: "2016" },
  { title: "Aashiqui", query: "Aashiqui 1990", language: "Hindi", yearHint: "1990", fallbackSingleSearch: true },
  { title: "War", query: "War Vishal Shekhar Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2019" },
  { title: "Pathaan", query: "Pathaan Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2023" },
  { title: "Jawan", query: "Jawan Anirudh Ravichander Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2023" },
  { title: "Stree 2", query: "Stree 2 Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2024" },
  { title: "Chhaava", query: "Chhaava A R Rahman Original Motion Picture Soundtrack", language: "Hindi", yearHint: "2025" },
];

const EXTRA_CINEMA_DISCOVERY_SEEDS: Array<{ title: string; query: string; language: string }> = [
  { title: "Tamasha", query: "Tamasha Original Motion Picture Soundtrack A R Rahman", language: "Hindi" },
  { title: "Raanjhanaa", query: "Raanjhanaa Original Motion Picture Soundtrack", language: "Hindi" },
  { title: "Brahmastra", query: "Brahmastra Original Motion Picture Soundtrack Pritam", language: "Hindi" },
  { title: "Kalank", query: "Kalank Original Motion Picture Soundtrack Pritam", language: "Hindi" },
  { title: "Shershaah", query: "Shershaah Original Motion Picture Soundtrack", language: "Hindi" },
  { title: "Barfi", query: "Barfi Original Motion Picture Soundtrack Pritam", language: "Hindi" },
  { title: "Jab We Met", query: "Jab We Met Original Motion Picture Soundtrack", language: "Hindi" },
  { title: "Dilwale Dulhania Le Jayenge", query: "Dilwale Dulhania Le Jayenge Original Motion Picture Soundtrack", language: "Hindi" },
  { title: "Veer-Zaara", query: "Veer Zaara Original Motion Picture Soundtrack", language: "Hindi" },
  { title: "Bajirao Mastani", query: "Bajirao Mastani Original Motion Picture Soundtrack", language: "Hindi" },
  { title: "Bhool Bhulaiyaa 3", query: "Bhool Bhulaiyaa 3 Original Motion Picture Soundtrack", language: "Hindi" },
  { title: "Pushpa 2 The Rule", query: "Pushpa 2 The Rule Devi Sri Prasad Soundtrack", language: "Telugu" },
  { title: "RRR", query: "RRR Original Motion Picture Soundtrack Keeravaani", language: "Telugu" },
  { title: "Leo", query: "Leo Anirudh Ravichander Original Motion Picture Soundtrack", language: "Tamil" },
  { title: "Vikram", query: "Vikram Anirudh Ravichander Original Motion Picture Soundtrack", language: "Tamil" },
  { title: "Qismat", query: "Qismat B Praak Jaani Original Motion Picture Soundtrack", language: "Punjabi" },
  { title: "Amar Singh Chamkila", query: "Amar Singh Chamkila A R Rahman Original Motion Picture Soundtrack", language: "Hindi" },
  { title: "Dada Lakhmi", query: "Dada Lakhmi Haryanvi Soundtrack", language: "Haryanvi" },
];

const BROAD_OST_QUERIES: Array<{ query: string; languageHint?: string }> = [
  { query: "Original Motion Picture Soundtrack Hindi", languageHint: "Hindi" },
  { query: "Original Motion Picture Soundtrack Bollywood", languageHint: "Hindi" },
  { query: "Original Motion Picture Soundtrack Punjabi", languageHint: "Punjabi" },
  { query: "Original Motion Picture Soundtrack Tamil", languageHint: "Tamil" },
  { query: "Original Motion Picture Soundtrack Telugu", languageHint: "Telugu" },
  { query: "Original Motion Picture Soundtrack Haryanvi", languageHint: "Haryanvi" },
];

const NON_MOVIE_ALBUM_REGEX =
  /\b(youtube official release|trending single|full song|back to back|jukebox|non\s*stop|nonstop|mashup|megamix|playlist|top \d+|best of|greatest hits|essential|evergreen|all time|collection|anthology|superhits|romantic hits|sad songs|love songs|party hits|party anthems|dance hits|bollywood hits|hindi classics|retro classics|2026 is the new 2016|coke studio|mtv unplugged|karaoke|ringtone|tribute|in the style of|bhajan|bhakti|aarti|arti|chalisa|mantra|kirtan|stotra|devotional|lofi|lo-fi|mash up|dj mix|remixed|remix album|t-series mixtape|indie|acoustic sessions|lyric video|lyrical video|official video|full video|video song|grand theft auto|the album)\b/i;

const SINGLE_SUFFIX_REGEX = /(?:\s*-\s*single|\(single\)|\[single\])(?:\s|$)/i;
const EP_SUFFIX_REGEX = /(?:\s*-\s*ep|\(ep\)|\[ep\])(?:\s|$)/i;

const SCORE_OR_FILLER_TRACK_REGEX =
  /\b(background score|original score|film score|\bbgm\b|end credits|opening credits|teaser theme|trailer theme|dialogue promo|dialogue|karaoke|instrumental theme|ringtone|jukebox|mashup|megamix|full album|audio jukebox|tribute|reaction|action-packed scenes?|fight scenes?|deleted scenes?|making of|behind the scenes|\bbts\b|interview|official trailer|official teaser|movie clip|scenes?:\s*part)\b/i;

const KNOWN_MOVIE_TITLE_OVERRIDES: Record<string, string> = {
  "yeh jawaani hai deewani": "Yeh Jawaani Hai Deewani",
  "ae dil hai mushkil": "Ae Dil Hai Mushkil",
  "sanam teri kasam": "Sanam Teri Kasam",
  "aashiqui 2": "Aashiqui 2",
  "aashiqui": "Aashiqui",
  "kabir singh": "Kabir Singh",
  "rockstar": "Rockstar",
  "animal": "Animal",
  "dhurandhar": "Dhurandhar",
  "saiyaara": "Saiyaara",
  "war": "War",
  "pathaan": "Pathaan",
  "jawan": "Jawan",
  "stree 2": "Stree 2",
  "chhaava": "Chhaava",
  "ek tha tiger": "Ek Tha Tiger",
  "kal ho naa ho": "Kal Ho Naa Ho",
  "dilwale dulhania le jayenge": "Dilwale Dulhania Le Jayenge",
  "kuch kuch hota hai": "Kuch Kuch Hota Hai",
  "kabhi khushi kabhie gham": "Kabhi Khushi Kabhie Gham",
  "om shanti om": "Om Shanti Om",
  "jab we met": "Jab We Met",
  "barfi": "Barfi!",
  "tamasha": "Tamasha",
  "raanjhanaa": "Raanjhanaa",
  "shershaah": "Shershaah",
  "kalank": "Kalank",
  "kedarnath": "Kedarnath",
  "brahmastra": "Brahmastra",
  "tu jhoothi main makkaar": "Tu Jhoothi Main Makkaar",
  "rocky aur rani kii prem kahaani": "Rocky Aur Rani Kii Prem Kahaani",
  "bajirao mastani": "Bajirao Mastani",
  "padmaavat": "Padmaavat",
  "ram leela": "Goliyon Ki Raasleela Ram-Leela",
  "goliyon ki raasleela ram leela": "Goliyon Ki Raasleela Ram-Leela",
  "dil se": "Dil Se..",
  "veer zaara": "Veer-Zaara",
  "rrr": "RRR",
  "kgf chapter 1": "K.G.F Chapter 1",
  "kgf chapter 2": "K.G.F Chapter 2",
  "pushpa the rise": "Pushpa: The Rise",
  "pushpa 2 the rule": "Pushpa 2: The Rule",
  "bhool bhulaiyaa 2": "Bhool Bhulaiyaa 2",
  "bhool bhulaiyaa 3": "Bhool Bhulaiyaa 3",
  "amar singh chamkila": "Amar Singh Chamkila",
  "laapataa ladies": "Laapataa Ladies",
  "zindagi na milegi dobara": "Zindagi Na Milegi Dobara",
  "dil chahta hai": "Dil Chahta Hai",
  "wake up sid": "Wake Up Sid",
  "chhichhore": "Chhichhore",
  "dangal": "Dangal",
  "sultan": "Sultan",
  "bajarangi bhaijaan": "Bajrangi Bhaijaan",
  "bajrangi bhaijaan": "Bajrangi Bhaijaan",
  "dhoom": "Dhoom",
  "dhoom 2": "Dhoom 2",
  "dhoom 3": "Dhoom 3",
  "hamari adhuri kahani": "Hamari Adhuri Kahani",
  "ek villain": "Ek Villain",
  "half girlfriend": "Half Girlfriend",
  "malang": "Malang",
  "ms dhoni the untold story": "M.S. Dhoni: The Untold Story",
  "ghajini": "Ghajini",
  "3 idiots": "3 Idiots",
  "pk": "PK",
  "my name is khan": "My Name Is Khan",
  "fanaa": "Fanaa",
  "rab ne bana di jodi": "Rab Ne Bana Di Jodi",
  "mohabbatein": "Mohabbatein",
  "devdas": "Devdas",
  "hum dil de chuke sanam": "Hum Dil De Chuke Sanam",
  "taal": "Taal",
  "rangeela": "Rangeela",
  "dil to pagal hai": "Dil To Pagal Hai",
  "roja": "Roja",
  "bombay": "Bombay",
  "dilwale": "Dilwale",
  "raazi": "Raazi",
  "kesari": "Kesari",
  "bhaag milkha bhaag": "Bhaag Milkha Bhaag",
  "dunki": "Dunki",
  "tu hai mera sunday": "Tu Hai Mera Sunday",
  "qismat": "Qismat",
  "qismat 2": "Qismat 2",
  "sufna": "Sufna",
  "angrej": "Angrej",
  "leo": "Leo",
  "vikram": "Vikram",
  "jailer": "Jailer",
  "jannat": "Jannat",
  "jannat 2": "Jannat 2",
  "murder 2": "Murder 2",
  "aashiqui mein teri": "Aashiqui Mein Teri",
};

const KNOWN_MOVIE_KEYS = new Set(Object.keys(KNOWN_MOVIE_TITLE_OVERRIDES));

const INDIAN_CINEMA_LANGUAGES = new Set([
  "hindi",
  "punjabi",
  "haryanvi",
  "tamil",
  "telugu",
  "malayalam",
  "kannada",
  "marathi",
  "bengali",
  "gujarati",
  "bhojpuri",
  "urdu",
]);

let cachedCollections: MovieSoundtrackCollection[] = [];
let cachedCollectionsLoaded = false;
let cachedEventsLoaded = false;
let cachedEvents: ListenEventEntry[] = [];
let syncPromise: Promise<{
  syncedMovies: number;
  albumsInspected: number;
  songsAdded: number;
  songsUpgraded: number;
  duplicatesPrevented: number;
  collectionsBuilt: number;
}> | null = null;

function slugifyMovieTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || "soundtrack"
  );
}

export function buildSoundtrackSlug(movieTitle: string): string {
  return `soundtrack-${slugifyMovieTitle(movieTitle)}`;
}

export function stripMovieEditionSuffixes(rawTitle: string): string {
  let clean = String(rawTitle || "").trim();
  if (!clean) return "";

  // If YouTube pipe-separated title/album like "Dhoom | John Abraham | Pritam"
  if (clean.includes("|")) {
    const firstPart = clean.split("|")[0]?.trim() || "";
    if (firstPart.length >= 2 && firstPart.length <= 60) {
      clean = firstPart;
    }
  }

  clean = clean
    .replace(/\s*-\s*(?:ep|single)\s*$/gi, " ")
    .replace(/\((?:original motion picture soundtrack|original soundtrack|motion picture soundtrack|original film soundtrack|soundtrack album|sony music india release|t-series release|full album|extended soundtrack|original motion picture score|hindi|tamil|telugu|punjabi|haryanvi|malayalam|kannada|marathi|ep|single)\)/gi, " ")
    .replace(/\[(?:original motion picture soundtrack|original soundtrack|sony music india release|full album|soundtrack|hindi|tamil|telugu|punjabi|haryanvi|ep|single)\]/gi, " ")
    .replace(/\s*[-–—:]\s*(?:original motion picture soundtrack|original soundtrack|motion picture soundtrack|soundtrack|ost)\b.*$/gi, " ")
    .replace(/\b(?:original motion picture soundtrack|original soundtrack|motion picture soundtrack)\b/gi, " ")
    .replace(/\(\s*(?:19[5-9]\d|20[0-2]\d)\s*\)\s*$/g, " ")
    .replace(/\[\s*(?:19[5-9]\d|20[0-2]\d)\s*\]\s*$/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  return clean;
}

export function normalizeMovieKey(rawTitle: string): string {
  const cleaned = stripMovieEditionSuffixes(rawTitle);
  return cleaned
    .toLowerCase()
    .replace(/['’"`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function extractExplicitFromMovieTag(songTitle?: string): string | null {
  const raw = String(songTitle || "").trim();
  if (!raw) return null;

  // Match (From "Movie Name") or (From 'Movie Name') or (From Movie Name) or [From "Movie Name"]
  const fromMatch = raw.match(/(?:\(|\[)\s*from\s+["'“‘]?([^"'”’\)\]]{2,80})["'”’]?\s*(?:\)|\])/i);
  if (fromMatch?.[1]) {
    const cleaned = stripMovieEditionSuffixes(fromMatch[1]);
    if (cleaned && !NON_MOVIE_ALBUM_REGEX.test(cleaned)) {
      return cleaned;
    }
  }

  // Match trailing [Movie Name] suffix present in catalog snapshots like "Gehra Hua [Dhurandhar]"
  const bracketMatches = Array.from(raw.matchAll(/\[([^\[\]]{2,65})\]/g));
  for (const m of bracketMatches) {
    const candidate = m[1]?.trim() || "";
    if (!candidate) continue;
    if (/^(?:official|full|video|audio|lyrics|lyrical|4k|hd|remix|lofi|slowed|reverb|unplugged|live|remix|version)$/i.test(candidate)) {
      continue;
    }
    const cleaned = stripMovieEditionSuffixes(candidate);
    if (cleaned && !NON_MOVIE_ALBUM_REGEX.test(cleaned)) {
      return cleaned;
    }
  }

  return null;
}

function isAlbumExplicitSoundtrack(rawAlbum?: string): boolean {
  const raw = String(rawAlbum || "").trim();
  if (!raw) return false;
  return /\b(original motion picture soundtrack|original soundtrack|motion picture soundtrack|film soundtrack|\bost\b)\b/i.test(
    raw
  );
}

function isGarbageAlbumName(rawAlbum?: string): boolean {
  const raw = String(rawAlbum || "").trim();
  if (!raw || raw.length < 2) return true;
  if (SINGLE_SUFFIX_REGEX.test(raw)) return true;
  if (EP_SUFFIX_REGEX.test(raw) && !isAlbumExplicitSoundtrack(raw)) return true;
  if (NON_MOVIE_ALBUM_REGEX.test(raw)) return true;
  const key = normalizeMovieKey(raw);
  if (!key || key === "single" || key === "unknown" || key === "untitled" || key === "album") {
    return true;
  }
  return false;
}

function isScoreOrFillerTrack(song: SongDTO): boolean {
  const title = String(song.title || "").trim();
  if (!title) return true;
  if (SCORE_OR_FILLER_TRACK_REGEX.test(title)) return true;
  if (/\b(?:theme|score)\b/i.test(title) && /\b(?:instrumental|orchestra|background|suite|reprise score)\b/i.test(title)) {
    return true;
  }
  if ((song.duration || 0) > 720) return true;
  return false;
}

function canonicalDisplayMovieTitle(rawTitle: string): string {
  const cleaned = stripMovieEditionSuffixes(rawTitle);
  const key = normalizeMovieKey(cleaned);
  if (KNOWN_MOVIE_TITLE_OVERRIDES[key]) {
    return KNOWN_MOVIE_TITLE_OVERRIDES[key];
  }
  // Normalize ALL CAPS like "AASHIQUI 2" -> "Aashiqui 2" while preserving Roman numerals / acronyms like RRR
  if (cleaned === cleaned.toUpperCase() && cleaned.length > 4) {
    return cleaned
      .toLowerCase()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return cleaned;
}

function inferMovieLanguage(songs: SongDTO[]): string {
  const counts = new Map<string, number>();
  for (const s of songs) {
    const lang = String(s.language || "").trim();
    if (!lang || lang.toLowerCase() === "unknown" || lang.toLowerCase() === "instrumental") continue;
    counts.set(lang, (counts.get(lang) || 0) + 1);
  }
  const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (top) return top;

  const combined = songs.map((s) => `${s.album} ${s.genre} ${s.artist} ${s.title}`).join(" ").toLowerCase();
  if (/tamil|anirudh|gv prakash|yuvan|ilayaraja|ilayaraaja/i.test(combined)) return "Tamil";
  if (/telugu|devi sri prasad|thaman|keeravaani/i.test(combined)) return "Telugu";
  if (/punjabi|b praak|diljit|ammy virk|jaani/i.test(combined)) return "Punjabi";
  if (/haryanvi|masoom sharma|renuka panwar|raju punjabi/i.test(combined)) return "Haryanvi";
  return "Hindi";
}

function songQualityRank(song: SongDTO): number {
  let score = 0;
  if (song.fullPlaybackAvailable) score += 200;
  else if (song.youtubeVideoId) score += 140;
  else if (song.audioUrl) score += 90;

  if (song.coverUrl && /mzstatic\.com/i.test(song.coverUrl)) score += 60;
  else if (isValidArtworkUrl(song.coverUrl)) score += 30;

  if (song.title && !song.title.includes("|") && !/\b(?:official video|full video|lyrical)\b/i.test(song.title)) {
    score += 25;
  }
  if (isAlbumExplicitSoundtrack(song.album)) score += 20;
  if (song.releaseDate) score += 10;
  if ((song.duration || 0) > 60) score += 10;
  return score;
}

function coverPreferenceRank(song: SongDTO): number {
  if (!isValidArtworkUrl(song.coverUrl)) return -1;
  let score = 10;
  if (/mzstatic\.com/i.test(song.coverUrl)) score += 100;
  if (isAlbumExplicitSoundtrack(song.album)) score += 30;
  if (/hqdefault|sddefault/i.test(song.coverUrl)) score -= 5;
  return score;
}

function isVerifiedMovieCandidate(movieKey: string, groupSongs: SongDTO[]): boolean {
  if (!movieKey || movieKey.length < 2) return false;
  if (KNOWN_MOVIE_KEYS.has(movieKey)) return true;

  // At least one song explicitly marks it as a motion picture soundtrack OR has "From '<Movie>'" tag
  if (groupSongs.some((s) => isAlbumExplicitSoundtrack(s.album))) return true;

  const lang = inferMovieLanguage(groupSongs).toLowerCase();
  const indianSignals = groupSongs.some(
    (s) =>
      INDIAN_CINEMA_LANGUAGES.has((s.language || "").toLowerCase()) ||
      /bollywood|filmi|indian|kollywood|tollywood|punjabi|haryanvi/i.test(`${s.genre} ${s.officialLabel || ""}`)
  );
  if (!indianSignals && !INDIAN_CINEMA_LANGUAGES.has(lang)) return false;

  // Multi-singer album or verified film director match in our credits engine
  const uniqueSingers = new Set(
    groupSongs.map((s) => (s.singer || s.artist || "").split(/[,&]/)[0]?.trim().toLowerCase()).filter(Boolean)
  );
  const directorHit = groupSongs.some((s) =>
    resolveVerifiedMusicDirectors({
      title: s.title,
      artist: s.artist,
      album: s.album,
      releaseYear: s.releaseYear,
    }).directorCreditVerified
  );
  const hasFromTags = groupSongs.some((s) => Boolean(extractExplicitFromMovieTag(s.title)));

  // Reject single-artist personal pop albums unless explicitly soundtrack/director-verified
  if (directorHit || hasFromTags) return true;
  if (uniqueSingers.size >= 2) return true;

  return false;
}

function normalizeTrackTitleForSoundtrackDedupe(rawTitle: string): string {
  return rawTitle
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\(\s*from\s+[^)]+\)/gi, " ")
    .replace(/\([^)]*(?:official|video|audio|lyrical|full|movie|film|ost|original)[^)]*\)/gi, " ")
    .replace(/\|.*$/, " ")
    .replace(/\s*[-–—]\s*(?:audio|full\s+audio|official\s+audio|full\s+song|video\s+song|lyrical\s+video|lyric\s+video|official\s+video|full\s+video)\b.*$/gi, " ")
    .replace(/\b(?:title\s+song|title\s+track|full\s+song|video\s+song|audio\s+song|song)\s*$/gi, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function dedupeSoundtrackSongs(songs: SongDTO[]): { unique: SongDTO[]; duplicatesRemoved: number } {
  const sorted = [...songs].sort((a, b) => songQualityRank(b) - songQualityRank(a));
  const seenKeys = new Set<string>();
  const seenCleanTitles = new Set<string>();
  const seenIds = new Set<string>();
  const seenVideoIds = new Set<string>();
  const unique: SongDTO[] = [];
  let duplicatesRemoved = 0;

  for (const s of sorted) {
    if (!s?.id || seenIds.has(s.id)) {
      duplicatesRemoved += 1;
      continue;
    }
    if (s.youtubeVideoId && seenVideoIds.has(s.youtubeVideoId)) {
      duplicatesRemoved += 1;
      continue;
    }
    const cleanTitle = normalizeTrackTitleForSoundtrackDedupe(s.title);
    const normKey = buildNormalizedKey(cleanTitle || s.title, s.artist);
    if (seenKeys.has(normKey)) {
      duplicatesRemoved += 1;
      continue;
    }
    // Within the SAME movie soundtrack, if exact normalized title (preserving version tags like reprise/female/remix/lofi)
    // already exists (e.g. YouTube "Dhun Song" vs iTunes "Dhun"), collapse to the highest-ranked entry!
    if (cleanTitle.length >= 3 && seenCleanTitles.has(cleanTitle)) {
      duplicatesRemoved += 1;
      continue;
    }

    seenIds.add(s.id);
    if (s.youtubeVideoId) seenVideoIds.add(s.youtubeVideoId);
    seenKeys.add(normKey);
    if (cleanTitle.length >= 3) seenCleanTitles.add(cleanTitle);
    unique.push(s);
  }

  return { unique, duplicatesRemoved };
}

function hashListenerId(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

function loadListeningEvents(): ListenEventEntry[] {
  if (cachedEventsLoaded) return cachedEvents;
  cachedEventsLoaded = true;
  try {
    if (!fs.existsSync(LISTENING_STATS_PATH)) {
      cachedEvents = [];
      return cachedEvents;
    }
    const raw = fs.readFileSync(LISTENING_STATS_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedSoundtrackStatsFile>;
    const cutoff = Date.now() - THIRTY_DAYS_MS;
    cachedEvents = Array.isArray(parsed.events)
      ? parsed.events.filter((e) => e && e.slug && e.ts >= cutoff).slice(-MAX_LISTEN_EVENTS)
      : [];
  } catch {
    cachedEvents = [];
  }
  return cachedEvents;
}

function persistListeningEvents(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const cutoff = Date.now() - THIRTY_DAYS_MS;
    cachedEvents = cachedEvents.filter((e) => e.ts >= cutoff).slice(-MAX_LISTEN_EVENTS);
    const payload: PersistedSoundtrackStatsFile = {
      updatedAt: new Date().toISOString(),
      events: cachedEvents,
    };
    fs.writeFileSync(LISTENING_STATS_PATH, JSON.stringify(payload, null, 2), "utf8");
  } catch {
    // non-fatal
  }
}

function computeStatsBySlug(nowMs = Date.now()): Map<string, MovieSoundtrackListeningStats> {
  const events = loadListeningEvents();
  const cutoff30d = nowMs - THIRTY_DAYS_MS;
  const cutoff7d = nowMs - SEVEN_DAYS_MS;

  const grouped = new Map<
    string,
    { plays: number; listeners: Set<string>; durationSec: number; momentum7d: number }
  >();

  for (const ev of events) {
    if (ev.ts < cutoff30d) continue;
    let bucket = grouped.get(ev.slug);
    if (!bucket) {
      bucket = { plays: 0, listeners: new Set<string>(), durationSec: 0, momentum7d: 0 };
      grouped.set(ev.slug, bucket);
    }
    bucket.plays += 1;
    bucket.listeners.add(ev.listenerHash);
    bucket.durationSec += Math.max(0, Math.min(ev.durationSec || 0, 900));
    if (ev.ts >= cutoff7d) {
      bucket.momentum7d += 1;
    }
  }

  const out = new Map<string, MovieSoundtrackListeningStats>();
  for (const [slug, g] of grouped.entries()) {
    const score =
      g.plays * 3 +
      g.listeners.size * 5 +
      Math.round(g.durationSec / 60) * 1.5 +
      g.momentum7d * 4;
    out.set(slug, {
      plays30d: g.plays,
      uniqueListeners30d: g.listeners.size,
      totalDurationSec30d: Math.round(g.durationSec),
      recentMomentum7d: g.momentum7d,
      listeningScore: Number(score.toFixed(2)),
    });
  }
  return out;
}

export function recordSoundtrackListen(params: {
  slug?: string;
  songId?: string;
  album?: string;
  title?: string;
  listenerKey?: string;
  durationSec?: number;
}): { recorded: boolean; slug?: string } {
  const collections = getMovieSoundtrackCollectionsSnapshot();
  let matchedSlug = String(params.slug || "").trim().toLowerCase();

  if (matchedSlug.startsWith("movie-")) {
    matchedSlug = `soundtrack-${matchedSlug.slice("movie-".length)}`;
  }

  if (matchedSlug && !collections.some((c) => c.slug === matchedSlug)) {
    matchedSlug = "";
  }

  if (!matchedSlug && params.songId) {
    const hit = collections.find((c) => c.songIds.includes(params.songId!));
    if (hit) matchedSlug = hit.slug;
  }

  if (!matchedSlug && (params.album || params.title)) {
    const tag = extractExplicitFromMovieTag(params.title);
    const key = normalizeMovieKey(tag || params.album || "");
    if (key) {
      const hit = collections.find((c) => normalizeMovieKey(c.movieTitle) === key);
      if (hit) matchedSlug = hit.slug;
    }
  }

  if (!matchedSlug) return { recorded: false };

  loadListeningEvents();
  const now = Date.now();
  const listenerHash = hashListenerId(params.listenerKey || "anonymous-session");
  const safeDuration = Math.max(0, Math.min(Number(params.durationSec) || 30, 900));

  // Dedupe rapid duplicate pings for same song & listener within 45s
  const recentDup = cachedEvents.find(
    (e) =>
      e.slug === matchedSlug &&
      e.songId === (params.songId || "") &&
      e.listenerHash === listenerHash &&
      now - e.ts < 45_000
  );
  if (recentDup) {
    recentDup.durationSec = Math.max(recentDup.durationSec, safeDuration);
    persistListeningEvents();
    return { recorded: true, slug: matchedSlug };
  }

  cachedEvents.push({
    slug: matchedSlug,
    songId: params.songId || "",
    listenerHash,
    durationSec: safeDuration,
    ts: now,
  });
  persistListeningEvents();
  return { recorded: true, slug: matchedSlug };
}

function loadCollectionsSnapshotFromDisk(): MovieSoundtrackCollection[] {
  if (cachedCollectionsLoaded) return cachedCollections;
  cachedCollectionsLoaded = true;
  try {
    if (fs.existsSync(SOUNDTRACKS_SNAPSHOT_PATH)) {
      const raw = fs.readFileSync(SOUNDTRACKS_SNAPSHOT_PATH, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedSoundtracksSnapshotFile>;
      if (Array.isArray(parsed.collections) && parsed.collections.length > 0) {
        const sample = parsed.collections[0] as Partial<MovieSoundtrackCollection>;
        if (typeof sample.hasVerifiedOst === "boolean" && typeof sample.releaseDate === "string") {
          cachedCollections = parsed.collections;
          return cachedCollections;
        }
      }
    }
  } catch {
    // rebuild below
  }
  return rebuildMovieSoundtrackCollections();
}

function saveCollectionsSnapshotToDisk(collections: MovieSoundtrackCollection[]): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const payload: PersistedSoundtracksSnapshotFile = {
      updatedAt: new Date().toISOString(),
      collections,
    };
    fs.writeFileSync(SOUNDTRACKS_SNAPSHOT_PATH, JSON.stringify(payload, null, 2), "utf8");
  } catch {
    // non-fatal
  }
}

export function rebuildMovieSoundtrackCollections(nowMs = Date.now()): MovieSoundtrackCollection[] {
  const allSongs = getAllCatalogSongsSnapshot(nowMs);
  const groups = new Map<
    string,
    {
      displayCandidates: Map<string, number>;
      songs: SongDTO[];
    }
  >();

  for (const song of allSongs) {
    if (!song?.id || isScoreOrFillerTrack(song)) continue;

    // Skip standalone devotional tracks unless actually on an explicit film soundtrack
    const isDevotionalGenre = /devotional|bhakti|bhajan/i.test(song.genre || "");
    const hasExplicitOst = isAlbumExplicitSoundtrack(song.album);
    const explicitFromTag = extractExplicitFromMovieTag(song.title);

    if (isDevotionalGenre && !hasExplicitOst && !explicitFromTag) {
      continue;
    }

    const fromTagKey = explicitFromTag ? normalizeMovieKey(explicitFromTag) : "";
    const albumIsGarbage = isGarbageAlbumName(song.album);
    const albumKey = !albumIsGarbage ? normalizeMovieKey(song.album) : "";

    // Strict integrity guard: if the song explicitly states (From "Other Movie"),
    // NEVER file it under a different movie's collection (e.g. Saiyaara [Ek Tha Tiger]).
    let assignedKey = "";
    let rawDisplay = "";

    if (fromTagKey && (!albumKey || albumKey === fromTagKey)) {
      assignedKey = fromTagKey;
      rawDisplay = explicitFromTag!;
    } else if (fromTagKey && albumKey && fromTagKey !== albumKey) {
      // Explicit "From <Movie>" overrides generic compilation album if known movie
      if (KNOWN_MOVIE_KEYS.has(fromTagKey) || !KNOWN_MOVIE_KEYS.has(albumKey)) {
        assignedKey = fromTagKey;
        rawDisplay = explicitFromTag!;
      } else {
        assignedKey = albumKey;
        rawDisplay = stripMovieEditionSuffixes(song.album);
      }
    } else if (albumKey) {
      assignedKey = albumKey;
      rawDisplay = stripMovieEditionSuffixes(song.album);
    }

    if (!assignedKey || NON_MOVIE_ALBUM_REGEX.test(assignedKey)) continue;

    let group = groups.get(assignedKey);
    if (!group) {
      group = { displayCandidates: new Map<string, number>(), songs: [] };
      groups.set(assignedKey, group);
    }
    const display = canonicalDisplayMovieTitle(rawDisplay);
    if (display) {
      group.displayCandidates.set(display, (group.displayCandidates.get(display) || 0) + (hasExplicitOst ? 3 : 1));
    }
    group.songs.push(song);
  }

  const statsMap = computeStatsBySlug(nowMs);
  const built: MovieSoundtrackCollection[] = [];
  const usedSlugs = new Set<string>();

  for (const [movieKey, group] of groups.entries()) {
    const { unique } = dedupeSoundtrackSongs(group.songs);
    if (unique.length < 2) continue;
    if (!isVerifiedMovieCandidate(movieKey, unique)) continue;

    const bestDisplay =
      KNOWN_MOVIE_TITLE_OVERRIDES[movieKey] ||
      Array.from(group.displayCandidates.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
      movieKey.replace(/\b\w/g, (c) => c.toUpperCase());

    let slug = buildSoundtrackSlug(bestDisplay);
    if (usedSlugs.has(slug)) {
      let n = 2;
      while (usedSlugs.has(`${slug}-${n}`)) n += 1;
      slug = `${slug}-${n}`;
    }
    usedSlugs.add(slug);

    // Covers sorted cleanly (prefer mzstatic official soundtrack artwork)
    const coverSortedSongs = [...unique].sort((a, b) => coverPreferenceRank(b) - coverPreferenceRank(a));
    const coverUrl = coverSortedSongs[0]?.coverUrl || "";
    const secondaryCovers: string[] = [];
    const seenCoverUrls = new Set<string>(coverUrl ? [coverUrl] : []);
    for (const cs of coverSortedSongs) {
      if (cs.coverUrl && isValidArtworkUrl(cs.coverUrl) && !seenCoverUrls.has(cs.coverUrl)) {
        seenCoverUrls.add(cs.coverUrl);
        secondaryCovers.push(cs.coverUrl);
        if (secondaryCovers.length >= 3) break;
      }
    }

    // Prefer earliest verified official OST / mzstatic release date so classic films
    // with recent YouTube re-uploads don't masquerade as brand-new releases.
    const officialSongs = unique.filter(
      (s) => /mzstatic\.com/i.test(s.coverUrl || "") || isAlbumExplicitSoundtrack(s.album)
    );
    const datePool = officialSongs.length > 0 ? officialSongs : unique;
    const validIsoDates = datePool
      .map((s) => String(s.releaseDate || "").trim())
      .filter((d) => /^(19[5-9]\d|20[0-2]\d)-\d{2}-\d{2}/.test(d))
      .map((d) => d.slice(0, 10))
      .sort();

    let releaseDate = validIsoDates[0] || "";
    let releaseYear = releaseDate ? releaseDate.slice(0, 4) : "";
    if (!releaseYear) {
      const yearList = datePool
        .map((s) => String(s.releaseYear || s.releaseDate || "").slice(0, 4))
        .filter((y) => /^(19[5-9]\d|20[0-2]\d)$/.test(y))
        .sort();
      releaseYear = yearList[0] || "";
      if (releaseYear) releaseDate = `${releaseYear}-01-01`;
    }

    const hasVerifiedOst = officialSongs.length > 0 && Boolean(coverUrl && /mzstatic\.com/i.test(coverUrl));
    const language = inferMovieLanguage(unique);

    // Filter out comma-separated cast-name artifacts from YouTube brackets (e.g. "Vikrant Massey,Vedika,Mahima")
    if (/,/.test(bestDisplay) && !hasVerifiedOst) {
      continue;
    }

    // Music Director & Singer credits
    const directorSet = new Set<string>();
    let directorCreditVerified = false;
    const singerCounts = new Map<string, number>();

    for (const s of unique) {
      const credit = resolveVerifiedMusicDirectors({
        title: s.title,
        artist: s.artist,
        album: bestDisplay,
        releaseYear,
      });
      if (credit.directorCreditVerified) {
        directorCreditVerified = true;
        for (const d of credit.musicDirectors) directorSet.add(d);
      }
      const singersList =
        Array.isArray(s.singers) && s.singers.length > 0
          ? s.singers
          : s.artist.split(/[,&]|\bfeat\.?\b|\bft\.?\b/i).map((x) => x.trim());
      for (const rawSinger of singersList) {
        const cleanSinger = rawSinger.trim();
        if (cleanSinger.length < 2 || /various artists/i.test(cleanSinger)) continue;
        singerCounts.set(cleanSinger, (singerCounts.get(cleanSinger) || 0) + 1);
      }
    }

    const topSingers = Array.from(singerCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name]) => name);

    const fullAvailable = unique.filter((s) => Boolean(s.fullPlaybackAvailable)).length;
    const previewOnly = unique.filter(
      (s) => !s.fullPlaybackAvailable && (s.playbackType === "preview" || s.isPreviewOnly || Boolean(s.audioUrl))
    ).length;
    const unavailable = Math.max(0, unique.length - fullAvailable - previewOnly);

    const missingMetadataFields: string[] = [];
    if (!releaseYear) missingMetadataFields.push("releaseYear");
    if (!coverUrl) missingMetadataFields.push("coverUrl");
    if (directorSet.size === 0) missingMetadataFields.push("musicDirector");
    if (!language) missingMetadataFields.push("language");

    const musicDirectors = Array.from(directorSet).slice(0, 3);
    const subtitleParts = [
      "Official Soundtrack",
      releaseYear || undefined,
      musicDirectors.length > 0 ? musicDirectors.join(", ") : undefined,
      `${unique.length} songs`,
    ].filter(Boolean);

    const emptyStats: MovieSoundtrackListeningStats = {
      plays30d: 0,
      uniqueListeners30d: 0,
      totalDurationSec30d: 0,
      recentMomentum7d: 0,
      listeningScore: 0,
    };

    built.push({
      id: slug,
      slug,
      movieTitle: bestDisplay,
      subtitle: subtitleParts.join(" · "),
      releaseYear,
      releaseDate,
      hasVerifiedOst,
      language,
      genre: unique[0]?.genre || `${language} Soundtrack`,
      coverUrl,
      secondaryCovers,
      musicDirectors,
      directorCreditVerified,
      topSingers,
      songCount: unique.length,
      songIds: unique.map((s) => s.id),
      playbackSummary: {
        fullAvailable,
        previewOnly,
        unavailable,
        hasPlayableAudio: fullAvailable + previewOnly > 0,
      },
      metadataComplete: missingMetadataFields.length === 0,
      missingMetadataFields,
      listeningStats: statsMap.get(slug) || emptyStats,
      verifiedAt: new Date(nowMs).toISOString(),
    });
  }

  cachedCollections = built;
  cachedCollectionsLoaded = true;
  saveCollectionsSnapshotToDisk(built);
  return built;
}

export function getMovieSoundtrackCollectionsSnapshot(): MovieSoundtrackCollection[] {
  const base = loadCollectionsSnapshotFromDisk();
  const statsMap = computeStatsBySlug();
  return base.map((c) => ({
    ...c,
    listeningStats: statsMap.get(c.slug) || c.listeningStats,
  }));
}

function getReleasePeriodTier(c: MovieSoundtrackCollection): number {
  const yearNum = Number(c.releaseYear) || 0;
  // Require verified official soundtrack release date for top recency tiers so
  // classic films with recent YouTube re-uploads don't jump above real 2026 releases.
  if (yearNum >= 2026 && c.hasVerifiedOst) return 4; // 1. Latest 2026 releases
  if (yearNum >= 2024 && c.hasVerifiedOst) return 3; // 2. Recent 2024–2025 releases
  if (yearNum >= 2010) return 2; // 3. Popular modern soundtracks (2010–2023)
  return 1; // 4. Classic evergreen soundtracks
}

function withinPeriodPopularityScore(c: MovieSoundtrackCollection): number {
  let score = 0;
  // Actual 30-day listening statistics take top weight within the same release period
  if (c.listeningStats.listeningScore > 0) {
    score += c.listeningStats.listeningScore * 10;
  }
  score += Math.min(c.songCount, 14) * 5;
  score += Math.min(c.playbackSummary.fullAvailable, 10) * 6;
  if (c.hasVerifiedOst) score += 35;
  else if (c.coverUrl) score += 12;
  if (c.directorCreditVerified) score += 20;
  return score;
}

function discoveryRankScore(c: MovieSoundtrackCollection): number {
  const tier = getReleasePeriodTier(c);
  const yearNum = Number(c.releaseYear) || 0;
  return tier * 10000 + yearNum * 2 + withinPeriodPopularityScore(c);
}

function compareSoundtracksNewestThenPopular(
  a: MovieSoundtrackCollection,
  b: MovieSoundtrackCollection
): number {
  const tierDiff = getReleasePeriodTier(b) - getReleasePeriodTier(a);
  if (tierDiff !== 0) return tierDiff;

  const yearA = Number(a.releaseYear) || 0;
  const yearB = Number(b.releaseYear) || 0;
  const tier = getReleasePeriodTier(a);

  // Within recent release tiers (2026 / 2024-2025): newest year/date first,
  // then popularity & listening stats within the same release month/year.
  if (tier >= 3) {
    if (yearB !== yearA) return yearB - yearA;
    const monthA = (a.releaseDate || "").slice(0, 7);
    const monthB = (b.releaseDate || "").slice(0, 7);
    if (monthA && monthB && monthA !== monthB) {
      return monthB.localeCompare(monthA);
    }
    const popDiff = withinPeriodPopularityScore(b) - withinPeriodPopularityScore(a);
    if (popDiff !== 0) return popDiff;
    return (b.releaseDate || "").localeCompare(a.releaseDate || "");
  }

  // Older & classic tiers: rank by actual popularity/listening score + verified track completeness
  return (
    withinPeriodPopularityScore(b) - withinPeriodPopularityScore(a) ||
    yearB - yearA ||
    b.songCount - a.songCount
  );
}

function toSummaryCard(
  c: MovieSoundtrackCollection,
  rank: number,
  rankingMode: "listening_30d" | "discovery"
): MovieSoundtrackSummaryCard {
  const badgeText =
    rankingMode === "listening_30d" && c.listeningStats.plays30d > 0
      ? `${c.listeningStats.plays30d} plays`
      : c.releaseYear
      ? c.releaseYear
      : c.language;

  return {
    id: c.id,
    slug: c.slug,
    movieTitle: c.movieTitle,
    subtitle: c.subtitle,
    releaseYear: c.releaseYear,
    releaseDate: c.releaseDate || "",
    language: c.language,
    genre: c.genre,
    coverUrl: c.coverUrl,
    secondaryCovers: c.secondaryCovers,
    musicDirectors: c.musicDirectors,
    topSingers: c.topSingers,
    songCount: c.songCount,
    playbackSummary: c.playbackSummary,
    listeningStats: c.listeningStats,
    badgeText,
    rank,
  };
}

export function listMovieSoundtracks(options?: {
  q?: string;
  language?: string;
  sort?: "most_listened" | "songs" | "newest" | "title";
  limit?: number;
}): {
  rankingMode: "listening_30d" | "discovery";
  collections: MovieSoundtrackSummaryCard[];
  total: number;
} {
  let collections = getMovieSoundtrackCollectionsSnapshot();

  if (options?.q?.trim()) {
    const needle = options.q.trim().toLowerCase();
    collections = collections.filter(
      (c) =>
        c.movieTitle.toLowerCase().includes(needle) ||
        c.musicDirectors.some((d) => d.toLowerCase().includes(needle)) ||
        c.topSingers.some((s) => s.toLowerCase().includes(needle)) ||
        c.language.toLowerCase().includes(needle)
    );
  }

  if (options?.language?.trim() && options.language.toLowerCase() !== "all") {
    const langNeedle = options.language.trim().toLowerCase();
    collections = collections.filter((c) => c.language.toLowerCase() === langNeedle);
  }

  const withRealPlays = collections.filter((c) => c.listeningStats.plays30d > 0);
  const rankingMode: "listening_30d" | "discovery" =
    withRealPlays.length >= 3 ? "listening_30d" : "discovery";

  const sort = options?.sort || "most_listened";
  const sorted = [...collections].sort((a, b) => {
    if (sort === "title") return a.movieTitle.localeCompare(b.movieTitle);
    if (sort === "newest") {
      return (
        (b.releaseDate || `${b.releaseYear}-01-01`).localeCompare(
          a.releaseDate || `${a.releaseYear}-01-01`
        ) || b.songCount - a.songCount
      );
    }
    if (sort === "songs") return b.songCount - a.songCount || discoveryRankScore(b) - discoveryRankScore(a);

    return compareSoundtracksNewestThenPopular(a, b);
  });

  const total = sorted.length;
  const limit = Math.min(Math.max(1, options?.limit || 48), 250);
  return {
    rankingMode,
    total,
    collections: sorted.slice(0, limit).map((c, idx) => toSummaryCard(c, idx + 1, rankingMode)),
  };
}

export function getMostListenedSoundtracksHome(limit = 10): MostListenedPlaylistsHomeBlock {
  const { rankingMode, collections, total } = listMovieSoundtracks({
    sort: "most_listened",
    limit: Math.max(limit, 18),
  });

  // Curated compact shelf: verified poster art + playable songs + clean titles only
  const homeEligible = collections.filter(
    (c) =>
      Boolean(c.coverUrl) &&
      c.songCount >= 2 &&
      c.playbackSummary.hasPlayableAudio &&
      !NON_MOVIE_ALBUM_REGEX.test(c.movieTitle) &&
      !/,/.test(c.movieTitle)
  );

  const curated = homeEligible.slice(0, Math.min(Math.max(6, limit), 12));

  return {
    title: "MOST LISTENED PLAYLISTS",
    subtitle: "Soundtracks everyone is playing.",
    rankingMode,
    rankingNote:
      rankingMode === "listening_30d"
        ? "Newest verified releases first, ranked by 30-day listening stats."
        : "Newest verified releases first, followed by popular soundtracks.",
    totalCollections: total,
    featured: curated[0] || null,
    supporting: curated.slice(1, 3),
    collections: curated.slice(3),
    items: curated,
  };
}

export function getMovieSoundtrackBySlug(
  slug: string,
  page = 1,
  limit = 50
): {
  id: string;
  slug: string;
  title: string;
  movieTitle: string;
  subtitle: string;
  categoryTag: string;
  coverUrl: string;
  secondaryCovers: string[];
  releaseYear: string;
  language: string;
  musicDirectors: string[];
  directorCreditVerified: boolean;
  topSingers: string[];
  playbackSummary: MovieSoundtrackPlaybackSummary;
  listeningStats: MovieSoundtrackListeningStats;
  isMovieSoundtrack: true;
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  songs: SongDTO[];
} | null {
  let cleanSlug = slug.trim().toLowerCase();
  if (cleanSlug.startsWith("movie-")) {
    cleanSlug = `soundtrack-${cleanSlug.slice("movie-".length)}`;
  } else if (!cleanSlug.startsWith("soundtrack-")) {
    cleanSlug = `soundtrack-${cleanSlug}`;
  }

  const collections = getMovieSoundtrackCollectionsSnapshot();
  const col = collections.find((c) => c.slug === cleanSlug);
  if (!col) return null;

  const resolvedSongs: SongDTO[] = [];
  for (const id of col.songIds) {
    const song = getCatalogSongById(id);
    if (song) resolvedSongs.push(song);
  }

  // Always compute honest live playback summary from current song DTOs
  const liveFullAvailable = resolvedSongs.filter((s) => Boolean(s.fullPlaybackAvailable)).length;
  const livePreviewOnly = resolvedSongs.filter(
    (s) => !s.fullPlaybackAvailable && (s.playbackType === "preview" || s.isPreviewOnly || Boolean(s.audioUrl))
  ).length;
  const liveUnavailable = Math.max(0, resolvedSongs.length - liveFullAvailable - livePreviewOnly);
  const livePlaybackSummary: MovieSoundtrackPlaybackSummary = {
    fullAvailable: liveFullAvailable,
    previewOnly: livePreviewOnly,
    unavailable: liveUnavailable,
    hasPlayableAudio: liveFullAvailable + livePreviewOnly > 0,
  };

  const total = resolvedSongs.length;
  if (limit === 0) {
    return {
      id: col.id,
      slug: col.slug,
      title: col.movieTitle,
      movieTitle: col.movieTitle,
      subtitle: col.subtitle,
      categoryTag: col.language ? `${col.language} Soundtrack` : "Movie Soundtrack",
      coverUrl: col.coverUrl || resolvedSongs[0]?.coverUrl || "",
      secondaryCovers: col.secondaryCovers,
      releaseYear: col.releaseYear,
      language: col.language,
      musicDirectors: col.musicDirectors,
      directorCreditVerified: col.directorCreditVerified,
      topSingers: col.topSingers,
      playbackSummary: livePlaybackSummary,
      listeningStats: col.listeningStats,
      isMovieSoundtrack: true,
      total,
      page: 1,
      limit: total,
      hasMore: false,
      songs: resolvedSongs,
    };
  }

  const safePage = Math.max(1, page);
  const safeLimit = Math.min(Math.max(1, limit), 250);
  const offset = (safePage - 1) * safeLimit;
  const pagedSongs = resolvedSongs.slice(offset, offset + safeLimit);

  return {
    id: col.id,
    slug: col.slug,
    title: col.movieTitle,
    movieTitle: col.movieTitle,
    subtitle: col.subtitle,
    categoryTag: col.language ? `${col.language} Soundtrack` : "Movie Soundtrack",
    coverUrl: col.coverUrl || resolvedSongs[0]?.coverUrl || "",
    secondaryCovers: col.secondaryCovers,
    releaseYear: col.releaseYear,
    language: col.language,
    musicDirectors: col.musicDirectors,
    directorCreditVerified: col.directorCreditVerified,
    topSingers: col.topSingers,
    playbackSummary: livePlaybackSummary,
    listeningStats: col.listeningStats,
    isMovieSoundtrack: true,
    total,
    page: safePage,
    limit: safeLimit,
    hasMore: offset + pagedSongs.length < total,
    songs: pagedSongs,
  };
}


function albumMatchesMovieSeed(album: AlbumDTO, movieTitle: string): boolean {
  const albumTitleClean = stripMovieEditionSuffixes(album.title);
  if (NON_MOVIE_ALBUM_REGEX.test(album.title) || SINGLE_SUFFIX_REGEX.test(album.title)) {
    return false;
  }
  if (EP_SUFFIX_REGEX.test(album.title) && !isAlbumExplicitSoundtrack(album.title)) {
    return false;
  }
  const albumKey = normalizeMovieKey(albumTitleClean);
  const seedKey = normalizeMovieKey(movieTitle);
  if (!albumKey || !seedKey) return false;
  if (albumKey === seedKey) return true;

  if (albumKey.startsWith(`${seedKey} `) && isAlbumExplicitSoundtrack(album.title)) {
    // Prevent sequels like "Dhurandhar The Revenge" or "Stree 2" from folding into base movie
    const remainder = albumKey.slice(seedKey.length).trim();
    if (/^(the\s+|chapter\s+|part\s+|2\b|3\b|revenge\b|returns\b|rise\b|rule\b)/i.test(remainder)) {
      return false;
    }
    return true;
  }
  return false;
}

export async function syncMovieSoundtracksFromProviders(options?: {
  includeBroadDiscovery?: boolean;
  maxSeeds?: number;
}): Promise<{
  syncedMovies: number;
  albumsInspected: number;
  songsAdded: number;
  songsUpgraded: number;
  duplicatesPrevented: number;
  collectionsBuilt: number;
}> {
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    const itunes = getITunesProvider();
    if (!itunes.isConfigured()) {
      const built = rebuildMovieSoundtrackCollections();
      return {
        syncedMovies: 0,
        albumsInspected: 0,
        songsAdded: 0,
        songsUpgraded: 0,
        duplicatesPrevented: 0,
        collectionsBuilt: built.length,
      };
    }

    const seedQueue = [
      ...PRIORITY_MOVIE_SEEDS,
      ...EXTRA_CINEMA_DISCOVERY_SEEDS.map((s) => ({ ...s, yearHint: undefined })),
    ].slice(0, options?.maxSeeds ?? 35);

    const albumsToFetch = new Map<string, { album: AlbumDTO; movieTitle?: string; language: string }>();
    let syncedMovies = 0;

    let songsAdded = 0;
    let songsUpgraded = 0;
    let duplicatesPrevented = 0;
    let albumsInspected = 0;

    for (const seed of seedQueue) {
      try {
        const albums = await itunes.searchAlbums(seed.query, 8, "IN");
        const matched = albums
          .filter((a) => albumMatchesMovieSeed(a, seed.title))
          .sort((a, b) => (b.trackCount || 0) - (a.trackCount || 0));

        if (matched.length > 0) {
          syncedMovies += 1;
          for (const album of matched.slice(0, 2)) {
            albumsToFetch.set(album.id, {
              album,
              movieTitle: seed.title,
              language: seed.language,
            });
          }
        } else if ("fallbackSingleSearch" in seed && seed.fallbackSingleSearch) {
          // Fallback: official song-level search when iTunes serves OST tracks as (From "Movie") singles
          const songRes = await itunes.search({ query: seed.query, limit: 25, country: "IN" });
          const seedKey = normalizeMovieKey(seed.title);
          const matchedSingles: SongDTO[] = [];
          for (const tr of songRes.songs) {
            if (isScoreOrFillerTrack(tr)) continue;
            const fromTag = extractExplicitFromMovieTag(tr.title) || extractExplicitFromMovieTag(tr.album);
            const albKey = normalizeMovieKey(tr.album);
            const exactAlbum = albKey === seedKey && isAlbumExplicitSoundtrack(tr.album);
            const exactFromTag = Boolean(fromTag && normalizeMovieKey(fromTag) === seedKey);
            if (!exactAlbum && !exactFromTag) continue;
            if (/eclipsa|cover|tribute|reprise score|bgm/i.test(tr.title)) continue;
            matchedSingles.push({
              ...tr,
              album: `${seed.title} (Original Motion Picture Soundtrack)`,
              language: tr.language || seed.language,
              genre: tr.genre && tr.genre !== "Music" ? tr.genre : `${seed.language} Bollywood`,
            });
          }
          if (matchedSingles.length >= 2) {
            syncedMovies += 1;
            const ingestRes = ingestSongsIntoCatalog(matchedSingles, {
              persistSnapshot: false,
              persistToDb: false,
            });
            songsAdded += ingestRes.inserted;
            songsUpgraded += ingestRes.upgraded;
            duplicatesPrevented += ingestRes.duplicates;
          }
        }
      } catch {
        // continue gracefully on provider timeouts
      }
      await new Promise((r) => setTimeout(r, 80));
    }

    if (options?.includeBroadDiscovery !== false) {
      for (const broad of BROAD_OST_QUERIES) {
        try {
          const albums = await itunes.searchAlbums(broad.query, 24, "IN");
          for (const album of albums) {
            if (NON_MOVIE_ALBUM_REGEX.test(album.title) || SINGLE_SUFFIX_REGEX.test(album.title)) {
              continue;
            }
            if (!isAlbumExplicitSoundtrack(album.title)) continue;
            if ((album.trackCount || 0) < 2) continue;
            if (!albumsToFetch.has(album.id)) {
              albumsToFetch.set(album.id, {
                album,
                movieTitle: canonicalDisplayMovieTitle(album.title),
                language: broad.languageHint || "Hindi",
              });
            }
          }
        } catch {
          // continue
        }
        await new Promise((r) => setTimeout(r, 90));
      }
    }

    for (const { album, movieTitle, language } of albumsToFetch.values()) {
      albumsInspected += 1;
      try {
        const rawTracks = await itunes.getAlbumTracks(album.id, 60, "IN");
        const targetKey = normalizeMovieKey(movieTitle || album.title);

        const verifiedTracks: SongDTO[] = [];
        for (const track of rawTracks) {
          if (isScoreOrFillerTrack(track)) continue;
          const trackAlbumKey = normalizeMovieKey(track.album);
          if (trackAlbumKey && targetKey && trackAlbumKey !== targetKey) {
            // Allow if track album starts with movie title and is explicit OST
            if (!(trackAlbumKey.startsWith(`${targetKey} `) && isAlbumExplicitSoundtrack(track.album))) {
              continue;
            }
          }
          const fromTag = extractExplicitFromMovieTag(track.title);
          if (fromTag && normalizeMovieKey(fromTag) !== targetKey) {
            continue;
          }

          verifiedTracks.push({
            ...track,
            album: movieTitle ? `${movieTitle} (Original Motion Picture Soundtrack)` : track.album,
            language: track.language || language,
            genre: track.genre && track.genre !== "Music" ? track.genre : `${language} Bollywood`,
          });
        }

        if (verifiedTracks.length >= 2) {
          const ingestRes = ingestSongsIntoCatalog(verifiedTracks, {
            persistSnapshot: false,
            persistToDb: false,
          });
          songsAdded += ingestRes.inserted;
          songsUpgraded += ingestRes.upgraded;
          duplicatesPrevented += ingestRes.duplicates;
        }
      } catch {
        // skip single album failure
      }
      await new Promise((r) => setTimeout(r, 70));
    }

    if (songsAdded > 0 || songsUpgraded > 0) {
      persistDiscoveredCatalogSnapshot();
    }

    const collections = rebuildMovieSoundtrackCollections();
    return {
      syncedMovies,
      albumsInspected,
      songsAdded,
      songsUpgraded,
      duplicatesPrevented,
      collectionsBuilt: collections.length,
    };
  })();

  try {
    return await syncPromise;
  } finally {
    syncPromise = null;
  }
}

export function auditMovieSoundtrackCollections() {
  const collections = getMovieSoundtrackCollectionsSnapshot();
  const uniqueSongIds = new Set<string>();
  let totalMovieSongLinks = 0;
  let duplicatesPreventedInCatalog = 0;

  for (const col of collections) {
    totalMovieSongLinks += col.songIds.length;
    for (const id of col.songIds) uniqueSongIds.add(id);
  }

  // Also check raw overlap counts across raw albums before dedupe
  const allSongs = getAllCatalogSongsSnapshot();
  const seenKeys = new Set<string>();
  for (const s of allSongs) {
    if (!uniqueSongIds.has(s.id)) continue;
    const key = buildNormalizedKey(s.title, s.artist);
    if (seenKeys.has(key)) duplicatesPreventedInCatalog += 1;
    seenKeys.add(key);
  }

  const collectionsWithUnavailablePlayback = collections.filter(
    (c) => !c.playbackSummary.hasPlayableAudio
  );
  const collectionsWithPartialUnavailableTracks = collections.filter(
    (c) => c.playbackSummary.unavailable > 0
  );
  const collectionsWithIncompleteMetadata = collections.filter((c) => !c.metadataComplete);

  const priorityCoverage = PRIORITY_MOVIE_SEEDS.map((seed) => {
    const targetSlug = buildSoundtrackSlug(seed.title);
    const match =
      collections.find((c) => c.slug === targetSlug) ||
      collections.find((c) => normalizeMovieKey(c.movieTitle) === normalizeMovieKey(seed.title));
    return {
      movie: seed.title,
      found: Boolean(match),
      slug: match?.slug || null,
      songCount: match?.songCount || 0,
      releaseYear: match?.releaseYear || "",
      language: match?.language || seed.language,
      musicDirectors: match?.musicDirectors || [],
      fullAvailable: match?.playbackSummary.fullAvailable || 0,
      previewOnly: match?.playbackSummary.previewOnly || 0,
      unavailable: match?.playbackSummary.unavailable || 0,
    };
  });

  return {
    totalMoviesDiscovered: collections.length,
    totalEligibleMovieCollections: collections.filter((c) => c.songCount >= 2).length,
    totalUniqueSoundtrackSongs: uniqueSongIds.size,
    totalVerifiedMovieSongRelationships: totalMovieSongLinks,
    duplicateSongsPrevented: duplicatesPreventedInCatalog,
    collectionsWithUnavailablePlaybackCount: collectionsWithUnavailablePlayback.length,
    collectionsWithPartialUnavailableTracksCount: collectionsWithPartialUnavailableTracks.length,
    collectionsWithIncompleteMetadataCount: collectionsWithIncompleteMetadata.length,
    sampleIncompleteMetadata: collectionsWithIncompleteMetadata.slice(0, 8).map((c) => ({
      movieTitle: c.movieTitle,
      missing: c.missingMetadataFields,
    })),
    priorityCoverage,
  };
}

/**
 * Hydrates persisted verified full-length playback records from disk cache into catalogById on boot.
 * Preserves original song artwork, movie association, and artist attribution.
 */
export function hydrateSoundtrackPlaybackCacheIntoCatalog(): number {
  const records = getAllCachedPlaybackRecords();
  let hydrated = 0;
  for (const rec of records) {
    if (!rec.fullPlaybackAvailable) continue;
    if (rec.playbackSource === "youtube_iframe" && !rec.youtubeVideoId) continue;
    if (rec.playbackSource === "jamendo_stream" && !rec.audioUrl) continue;
    const existing = getCatalogSongById(rec.songId);
    if (!existing) continue;
    if (existing.fullPlaybackAvailable && existing.youtubeVideoId === rec.youtubeVideoId) {
      continue;
    }
    const updated = attachVerifiedPlaybackToCatalogSong(rec.songId, {
      providerTrackId: rec.providerTrackId || rec.youtubeVideoId || existing.providerTrackId || rec.songId,
      playbackSource: rec.playbackSource,
      fullTrackStatus: rec.fullTrackStatus,
      durationSec: rec.durationSec > 0 ? rec.durationSec : existing.duration,
      audioUrl: rec.audioUrl,
      youtubeVideoId: rec.youtubeVideoId,
      fallbackYoutubeVideoIds: rec.fallbackYoutubeVideoIds,
      externalUrl: rec.externalUrl,
      verificationStatus:
        rec.verificationStatus === "verified_direct" ? "verified_direct" : "verified_match",
      verifiedAt: rec.lastPlaybackCheckedAt,
      lastPlaybackCheckedAt: rec.lastPlaybackCheckedAt,
    });
    if (updated) hydrated += 1;
  }
  return hydrated;
}

function tokensOverlap(a: string, b: string): { ratio: number; matches: number } {
  const aTokens = a.split(" ").filter((t) => t.length >= 2);
  if (aTokens.length === 0) return { ratio: 0, matches: 0 };
  const matches = aTokens.filter((t) => b.includes(t)).length;
  return { ratio: matches / aTokens.length, matches };
}

/**
 * Zero-quota cross-catalog pass: links preview-only/unavailable soundtrack songs to existing
 * verified full-length YouTube/Jamendo entries already present in OVARA's catalog or disk cache.
 */
export function linkExistingFullLengthSourcesToSoundtracks(): {
  hydratedFromCache: number;
  linkedFromCatalog: number;
  playlistsTouched: number;
} {
  const hydratedFromCache = hydrateSoundtrackPlaybackCacheIntoCatalog();
  const allSongs = getAllCatalogSongsSnapshot();
  const fullPool = allSongs.filter(
    (s) =>
      Boolean(s.fullPlaybackAvailable) &&
      ((s.playbackSource === "youtube_iframe" && Boolean(s.youtubeVideoId)) ||
        (s.playbackSource === "jamendo_stream" && Boolean(s.audioUrl)))
  );

  // Index full-length songs by clean normalized title for fast lookup
  const fullByCleanTitle = new Map<string, SongDTO[]>();
  for (const s of fullPool) {
    const clean = normalizeTrackTitleForSoundtrackDedupe(s.title);
    if (clean.length < 3) continue;
    const list = fullByCleanTitle.get(clean);
    if (list) list.push(s);
    else fullByCleanTitle.set(clean, [s]);
  }

  const collections = getMovieSoundtrackCollectionsSnapshot();
  const touchedSlugs = new Set<string>();
  const nowIso = new Date().toISOString();
  let linkedFromCatalog = 0;

  for (const col of collections) {
    const movieKey = normalizeMovieKey(col.movieTitle);
    for (const songId of col.songIds) {
      const song = getCatalogSongById(songId);
      if (!song || song.fullPlaybackAvailable) continue;

      const cleanTarget = normalizeTrackTitleForSoundtrackDedupe(song.title);
      if (cleanTarget.length < 3) continue;

      const exactCandidates = fullByCleanTitle.get(cleanTarget) || [];
      if (exactCandidates.length === 0) continue;

      const targetArtistNorm = normalizeMovieKey(song.artist);
      const targetArtistTokens = targetArtistNorm.split(" ").filter((t) => t.length >= 3);

      let bestMatch: SongDTO | null = null;
      let bestScore = 0;

      for (const cand of exactCandidates) {
        if (cand.id === song.id) continue;
        // Strict duration guard when metadata runtime is known
        if (song.duration > 60 && cand.duration > 60) {
          const diff = Math.abs(cand.duration - song.duration);
          const maxDiff = Math.max(30, Math.min(75, Math.round(song.duration * 0.25)));
          if (diff > maxDiff) continue;
        }
        const candAlbumKey = normalizeMovieKey(cand.album || "");
        const candFromKey = normalizeMovieKey(extractExplicitFromMovieTag(cand.title) || "");
        const movieMatched =
          Boolean(movieKey) &&
          (candAlbumKey === movieKey ||
            candFromKey === movieKey ||
            normalizeMovieKey(cand.title).includes(movieKey));

        const candArtistNorm = normalizeMovieKey(`${cand.artist} ${cand.title}`);
        const artistOverlap = targetArtistTokens.some((tok) => candArtistNorm.includes(tok));
        if (!movieMatched && !artistOverlap) continue;

        const titleCheck = tokensOverlap(cleanTarget, normalizeTrackTitleForSoundtrackDedupe(cand.title));
        if (titleCheck.ratio < 0.85) continue;

        const score =
          (movieMatched ? 50 : 0) +
          (artistOverlap ? 30 : 0) +
          (cand.playbackSource === "jamendo_stream" ? 20 : 15) +
          (song.duration > 60 && cand.duration > 60
            ? Math.max(0, 20 - Math.abs(cand.duration - song.duration))
            : 10);

        if (score > bestScore) {
          bestScore = score;
          bestMatch = cand;
        }
      }

      if (bestMatch && bestScore >= 60) {
        const isJamendo = bestMatch.playbackSource === "jamendo_stream" && Boolean(bestMatch.audioUrl);
        const updated = attachVerifiedPlaybackToCatalogSong(song.id, {
          providerTrackId: isJamendo
            ? bestMatch.providerTrackId || bestMatch.id
            : bestMatch.youtubeVideoId || bestMatch.providerTrackId || bestMatch.id,
          playbackSource: isJamendo ? "jamendo_stream" : "youtube_iframe",
          fullTrackStatus: isJamendo ? "full_stream" : "full_youtube_iframe",
          durationSec: bestMatch.duration > 0 ? bestMatch.duration : song.duration,
          audioUrl: isJamendo ? bestMatch.audioUrl : undefined,
          youtubeVideoId: !isJamendo ? bestMatch.youtubeVideoId : undefined,
          fallbackYoutubeVideoIds: bestMatch.fallbackYoutubeVideoIds,
          externalUrl: bestMatch.externalUrl,
          verificationStatus: "verified_match",
          verifiedAt: nowIso,
          lastPlaybackCheckedAt: nowIso,
        });
        if (updated) {
          setCachedPlaybackRecord({
            songId: song.id,
            providerTrackId: isJamendo
              ? bestMatch.providerTrackId || bestMatch.id
              : bestMatch.youtubeVideoId || bestMatch.id,
            youtubeVideoId: !isJamendo ? bestMatch.youtubeVideoId : undefined,
            fallbackYoutubeVideoIds: bestMatch.fallbackYoutubeVideoIds,
            audioUrl: isJamendo ? bestMatch.audioUrl : undefined,
            externalUrl: bestMatch.externalUrl,
            channelTitle: bestMatch.officialLabel || bestMatch.artist,
            durationSec: bestMatch.duration > 0 ? bestMatch.duration : song.duration,
            expectedDurationSec: song.duration,
            verificationStatus: "verified_match",
            playbackType: "full",
            playbackSource: isJamendo ? "jamendo_stream" : "youtube_iframe",
            fullTrackStatus: isJamendo ? "full_stream" : "full_youtube_iframe",
            fullPlaybackAvailable: true,
            matchScore: Math.min(100, bestScore),
            matchReason: `Cross-catalog verified match to "${bestMatch.title}" (${bestMatch.provider}).`,
            movieSlug: col.slug,
            checkedVia: "cross_catalog",
            lastPlaybackCheckedAt: nowIso,
          });
          linkedFromCatalog += 1;
          touchedSlugs.add(col.slug);
        }
      }
    }
  }

  if (hydratedFromCache > 0 || linkedFromCatalog > 0) {
    flushSoundtrackPlaybackCacheSync();
    persistDiscoveredCatalogSnapshot();
    rebuildMovieSoundtrackCollections();
  }

  return {
    hydratedFromCache,
    linkedFromCatalog,
    playlistsTouched: touchedSlugs.size,
  };
}

let upgradePromise: Promise<SoundtrackPlaybackUpgradeResult> | null = null;

export interface SoundtrackPlaybackUpgradeResult {
  hydratedFromCache: number;
  linkedFromCatalog: number;
  youtubeSearched: number;
  youtubeConnected: number;
  youtubeQueriesUsed: number;
  rejectedCandidates: number;
  rejectReasons: Record<string, number>;
  quotaExhausted: boolean;
  playlistsUpdated: number;
  audit: ReturnType<typeof getSoundtrackPlaybackAudit>;
}

/**
 * Upgrades movie soundtrack playlists from 30-second previews to verified official full-length playback.
 * Prioritizes cache hydration + zero-quota cross-catalog linking + the 15 flagship movies first,
 * and stops gracefully if YouTube Data API daily search quota is reached.
 */
export async function upgradeMovieSoundtrackPlayback(options?: {
  maxYouTubeLookups?: number;
  priorityOnly?: boolean;
  skipLiveYouTube?: boolean;
}): Promise<SoundtrackPlaybackUpgradeResult> {
  if (upgradePromise) return upgradePromise;

  upgradePromise = (async () => {
    const linkRes = linkExistingFullLengthSourcesToSoundtracks();
    const youtube = getYouTubeProvider();

    let youtubeSearched = 0;
    let youtubeConnected = 0;
    let youtubeQueriesUsed = 0;
    let rejectedCandidates = 0;
    const rejectReasons: Record<string, number> = {};
    let quotaExhausted = !youtube.isConfigured() || youtube.isQuotaCooldownActive();
    const updatedSlugs = new Set<string>();

    const maxLookups = Math.min(Math.max(0, options?.maxYouTubeLookups ?? 20), 80);

    if (!options?.skipLiveYouTube && youtube.isConfigured() && !quotaExhausted && maxLookups > 0) {
      const collections = getMovieSoundtrackCollectionsSnapshot();
      const prioritySlugs = new Set(PRIORITY_MOVIE_SEEDS.map((s) => buildSoundtrackSlug(s.title)));
      const ordered = [...collections].sort((a, b) => {
        const pa = prioritySlugs.has(a.slug) ? 1 : 0;
        const pb = prioritySlugs.has(b.slug) ? 1 : 0;
        if (pb !== pa) return pb - pa;
        return compareSoundtracksNewestThenPopular(a, b);
      });

      const queue: Array<{ song: SongDTO; col: MovieSoundtrackCollection }> = [];
      const seenSongIds = new Set<string>();

      for (const col of ordered) {
        if (options?.priorityOnly && !prioritySlugs.has(col.slug)) continue;
        for (const id of col.songIds) {
          if (seenSongIds.has(id)) continue;
          const song = getCatalogSongById(id);
          if (!song || song.fullPlaybackAvailable) continue;
          seenSongIds.add(id);
          queue.push({ song, col });
        }
      }

      const nowIso = new Date().toISOString();
      for (const { song, col } of queue) {
        if (youtubeSearched >= maxLookups) break;
        if (youtube.isQuotaCooldownActive()) {
          quotaExhausted = true;
          break;
        }
        youtubeSearched += 1;
        try {
          const searchRes = await youtube.findFullTrackMatchesDetailed(
            song.title,
            song.artist,
            song.duration,
            col.movieTitle,
            { maxCandidates: 4 }
          );
          youtubeQueriesUsed += searchRes.queriesUsed;
          rejectedCandidates += searchRes.rejectedCount;
          for (const [k, v] of Object.entries(searchRes.rejectReasons)) {
            rejectReasons[k] = (rejectReasons[k] || 0) + v;
          }

          const best = searchRes.matches[0];
          if (best) {
            const fallbackIds = searchRes.matches.slice(1).map((m) => m.videoId);
            const updated = attachVerifiedPlaybackToCatalogSong(song.id, {
              providerTrackId: best.videoId,
              playbackSource: "youtube_iframe",
              fullTrackStatus: "full_youtube_iframe",
              durationSec: best.durationSec || song.duration,
              youtubeVideoId: best.videoId,
              fallbackYoutubeVideoIds: fallbackIds.length > 0 ? fallbackIds : undefined,
              externalUrl: best.externalUrl,
              verificationStatus: "verified_match",
              verifiedAt: nowIso,
              lastPlaybackCheckedAt: nowIso,
            });
            if (updated) {
              setCachedPlaybackRecord({
                songId: song.id,
                providerTrackId: best.videoId,
                youtubeVideoId: best.videoId,
                fallbackYoutubeVideoIds: fallbackIds.length > 0 ? fallbackIds : undefined,
                externalUrl: best.externalUrl,
                channelTitle: best.channelTitle,
                durationSec: best.durationSec || song.duration,
                expectedDurationSec: song.duration,
                verificationStatus: "verified_match",
                playbackType: "full",
                playbackSource: "youtube_iframe",
                fullTrackStatus: "full_youtube_iframe",
                fullPlaybackAvailable: true,
                matchScore: best.matchScore,
                matchReason: best.matchReason,
                rejectedCandidatesCount: searchRes.rejectedCount,
                rejectReasons: searchRes.rejectReasons,
                movieSlug: col.slug,
                checkedVia: "youtube_api",
                lastPlaybackCheckedAt: nowIso,
              });
              youtubeConnected += 1;
              updatedSlugs.add(col.slug);
            }
          } else if (searchRes.rejectedCount > 0) {
            recordRejections(searchRes.rejectedCount, searchRes.rejectReasons);
          }
        } catch (err) {
          if (err instanceof YouTubeQuotaError) {
            quotaExhausted = true;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 90));
      }
    }

    if (youtubeConnected > 0 || linkRes.hydratedFromCache > 0 || linkRes.linkedFromCatalog > 0) {
      flushSoundtrackPlaybackCacheSync();
      persistDiscoveredCatalogSnapshot();
    }
    rebuildMovieSoundtrackCollections();

    return {
      hydratedFromCache: linkRes.hydratedFromCache,
      linkedFromCatalog: linkRes.linkedFromCatalog,
      youtubeSearched,
      youtubeConnected,
      youtubeQueriesUsed,
      rejectedCandidates,
      rejectReasons,
      quotaExhausted,
      playlistsUpdated: Math.max(updatedSlugs.size, linkRes.playlistsTouched),
      audit: getSoundtrackPlaybackAudit(),
    };
  })();

  try {
    return await upgradePromise;
  } finally {
    upgradePromise = null;
  }
}

export function getSoundtrackPlaybackAudit() {
  const collections = getMovieSoundtrackCollectionsSnapshot();
  const uniqueIds = new Set<string>();
  let fullLengthAvailable = 0;
  let youtubeFullCount = 0;
  let jamendoFullCount = 0;
  let previewOnlyTracks = 0;
  let unavailableTracks = 0;
  let playlistsWithFullPlayback = 0;
  let playlistsWithOnlyPreviews = 0;
  let playlistsWithPreviewOnlyTracks = 0;
  let playlistsWithUnavailableTracks = 0;

  for (const col of collections) {
    let colFull = 0;
    let colPrev = 0;
    let colUnavail = 0;

    for (const id of col.songIds) {
      const s = getCatalogSongById(id);
      if (s?.fullPlaybackAvailable) colFull += 1;
      else if (s && (s.playbackType === "preview" || s.isPreviewOnly || Boolean(s.audioUrl))) colPrev += 1;
      else colUnavail += 1;

      if (uniqueIds.has(id)) continue;
      uniqueIds.add(id);

      if (s?.fullPlaybackAvailable) {
        fullLengthAvailable += 1;
        if (s.playbackSource === "jamendo_stream") jamendoFullCount += 1;
        else if (s.youtubeVideoId || s.playbackSource === "youtube_iframe") youtubeFullCount += 1;
      } else if (s && (s.playbackType === "preview" || s.isPreviewOnly || Boolean(s.audioUrl))) {
        previewOnlyTracks += 1;
      } else {
        unavailableTracks += 1;
      }
    }

    if (colFull > 0) playlistsWithFullPlayback += 1;
    if (colFull === 0 && colPrev > 0) playlistsWithOnlyPreviews += 1;
    if (colPrev > 0) playlistsWithPreviewOnlyTracks += 1;
    if (colUnavail > 0) playlistsWithUnavailableTracks += 1;
  }

  const youtube = getYouTubeProvider();
  const cacheStats = getPlaybackRejectionStats();

  const priorityMovies = PRIORITY_MOVIE_SEEDS.map((seed) => {
    const targetSlug = buildSoundtrackSlug(seed.title);
    const col =
      collections.find((c) => c.slug === targetSlug) ||
      collections.find((c) => normalizeMovieKey(c.movieTitle) === normalizeMovieKey(seed.title));
    if (!col) {
      return {
        movie: seed.title,
        found: false,
        slug: null,
        songCount: 0,
        fullAvailable: 0,
        previewOnly: 0,
        unavailable: 0,
      };
    }
    let full = 0;
    let prev = 0;
    let unavail = 0;
    for (const id of col.songIds) {
      const s = getCatalogSongById(id);
      if (s?.fullPlaybackAvailable) full += 1;
      else if (s && (s.playbackType === "preview" || s.isPreviewOnly || Boolean(s.audioUrl))) prev += 1;
      else unavail += 1;
    }
    return {
      movie: seed.title,
      found: true,
      slug: col.slug,
      songCount: col.songIds.length,
      fullAvailable: full,
      previewOnly: prev,
      unavailable: unavail,
    };
  });

  return {
    totalMoviePlaylists: collections.length,
    totalUniqueSoundtrackSongs: uniqueIds.size,
    fullLengthAvailable,
    youtubeFullCount,
    jamendoFullCount,
    previewOnlyTracks,
    unavailableTracks,
    officialYoutubeVideosConnected: youtubeFullCount,
    incorrectVideoMatchesRejected: cacheStats.cumulativeRejectedVideos,
    rejectReasonsBreakdown: cacheStats.rejectReasonsBreakdown,
    cachedPlaybackRecords: cacheStats.cachedRecordCount,
    playlistsWithFullPlayback,
    playlistsWithOnlyPreviews,
    playlistsWithPreviewOnlyTracks,
    playlistsWithUnavailableTracks,
    youtubeConfigured: youtube.isConfigured(),
    youtubeQuotaCooldownActive: youtube.isQuotaCooldownActive(),
    youtubeQuotaCooldownRemainingSec: youtube.getQuotaCooldownRemainingSec(),
    priorityMovies,
  };
}

