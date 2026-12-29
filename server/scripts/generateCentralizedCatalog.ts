import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import type { CentralizedSongEntry } from "../data/hindiCatalogTypes.ts";

const YOUTUBE_API_KEY = (process.env.YOUTUBE_API_KEY || "").trim();
if (!YOUTUBE_API_KEY) {
  console.error("YOUTUBE_API_KEY is required to discover and validate the catalog.");
  process.exit(1);
}

interface ChannelSource {
  label: string;
  channelId: string;
  defaultGenre: string;
  defaultLanguage: "Hindi" | "Punjabi" | "Hindi/Instrumental";
  preferredPlaylists?: Array<{ playlistId: string; genre: string; language?: "Hindi" | "Punjabi" | "Hindi/Instrumental" }>;
}

const OFFICIAL_LABEL_CHANNELS: ChannelSource[] = [
  {
    label: "T-Series",
    channelId: "UCq-Fj5jknLsUf-MWSy4_brA",
    defaultGenre: "Bollywood",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PL9bw4S5ePsEG0fncfxhrnRaAmaZrKs_PW", genre: "Bollywood" }, // Om Shanti Om
      { playlistId: "PL9bw4S5ePsEGyJL8fpbpSBDCMXX8ZiIw_", genre: "Romantic" }, // Chalte Chalte
      { playlistId: "PL9bw4S5ePsEHo-V-YXwycohBT6TGwVI3s", genre: "90s Bollywood" }, // Jaan Sonu Nigam
      { playlistId: "PL9bw4S5ePsEFPCgf-h7l_5OMXJTDtpNqA", genre: "Dance Bollywood" }, // Best of Nora Fatehi
      { playlistId: "PLRCJCAAmbUjU", genre: "Punjabi", language: "Punjabi" }, // Most Viewed Punjabi Songs
    ],
  },
  {
    label: "Sony Music India",
    channelId: "UC56gTxNs4f9xZ7Pa2i5xNzg",
    defaultGenre: "Bollywood",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PLcH5paVzhjvU", genre: "Bollywood" }, // K3G
      { playlistId: "PLctcFgz6O9QY", genre: "Party Bollywood" }, // Dance Party Playlist
      { playlistId: "PLByRsCddYrUk", genre: "Romantic" }, // Arijit Singh Love Songs
      { playlistId: "PLbYIMm9a-eUE", genre: "Sad Bollywood" }, // Awarapan
      { playlistId: "PLHuHXHyLu7BGBcfcuinY6hjx6LvI-AWI4", genre: "Bollywood" }, // Lagaan
      { playlistId: "PLHuHXHyLu7BHP1k-UWbR0jtzJ99Lz7oeF", genre: "Party Bollywood" }, // Cocktail
      { playlistId: "PLJWozJxvsm4k", genre: "Indie Hindi" }, // Pop Latest Songs
      { playlistId: "PLU4X0oJsNzvw", genre: "90s Bollywood" }, // Jhankar Remix / 90s
    ],
  },
  {
    label: "SonyMusicIndiaVEVO",
    channelId: "UC3MLnJtqc_phABBriLRhtgQ",
    defaultGenre: "Bollywood",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PLgspcG46J4mwl35Hf8aBY4gDI68PTX7MC", genre: "Romantic" }, // Blockbuster Hit Romantic Songs
      { playlistId: "PLgspcG46J4mw5XrjsaJ_JqbbVx6rReswh", genre: "Romantic" }, // Best of Arijit
      { playlistId: "PLgspcG46J4mzLJI5O6lp5relrKhLxgtip", genre: "Bollywood" }, // SRK Special
      { playlistId: "PLgspcG46J4mzjGY3KxVWzGNdWW7CTq0Ul", genre: "Party Bollywood" }, // Badshah Biggest Hits
      { playlistId: "PLgspcG46J4mzTgw90HaQQ3zvxxwAb7a5e", genre: "Romantic" }, // Shershaah
      { playlistId: "PLgspcG46J4mwAsd1TffbWikGRHoAb6fB_", genre: "Bollywood" }, // Lyric Videos
    ],
  },
  {
    label: "Zee Music Company",
    channelId: "UCFFbwnve3yF62-tVXkTyHqg",
    defaultGenre: "Bollywood",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PLPK6UqAElhPw", genre: "Romantic" }, // Power Hour Mix Vol 4 Romantic
      { playlistId: "PLAN5hbC64a6o", genre: "Devotional" }, // Lord Krishna Songs
      { playlistId: "PLVRaJrMgD4Ic", genre: "Devotional" }, // Ambe Maa Songs
    ],
  },
  {
    label: "YRF",
    channelId: "UCbTLwN10NoCU4WDzLf1JMOA",
    defaultGenre: "Bollywood",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PLYjSEm9De3GE", genre: "Bollywood" }, // Salaam Namaste
      { playlistId: "PLPUgJYrOPvYc", genre: "Dance Bollywood" }, // Bunty Aur Babli
      { playlistId: "PLHX56okMYS34", genre: "Romantic" }, // Mere Yaar Ki Shaadi Hai
      { playlistId: "PLHxbr_RJx_8Y", genre: "Dance Bollywood" }, // Dhoom
      { playlistId: "PLHGMkJcS95YQ", genre: "Dance Bollywood" }, // Dhoom 2
      { playlistId: "PLLCtv_lmbTsY", genre: "Dance Bollywood" }, // Dhoom 3
      { playlistId: "PLJAXnW51Rv5Y", genre: "Party Bollywood" }, // Diwali Party Songs
      { playlistId: "PLHSDlls225gU", genre: "Party Bollywood" }, // Desi Diwali Hits
      { playlistId: "PLD8ifvNZtu-c", genre: "Sad Bollywood" }, // New York
      { playlistId: "PLeeqrWiHselc", genre: "Dance Bollywood" }, // Dil Bole Hadippa
    ],
  },
  {
    label: "Tips Official",
    channelId: "UCJrDMFOdv1I2k8n9oK_V21w",
    defaultGenre: "90s Bollywood",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PLBeyD3dRsOXI", genre: "90s Bollywood" }, // Alka Yagnik Hit Songs (125)
      { playlistId: "PLCsNX0bOMslI", genre: "Bollywood" }, // Bollywood 8K Songs (47)
      { playlistId: "PLRhCbROEjQnc", genre: "Indie Hindi" }, // Legacy Roots
    ],
  },
  {
    label: "Saregama Music",
    channelId: "UC_A7K2dXFsTMAciGmnNxy-Q",
    defaultGenre: "Retro Bollywood",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PLIvVdEhlzCZo", genre: "90s Bollywood" }, // The 90s-2000s Playlist Station (122)
      { playlistId: "PLMGGykxmICS8", genre: "90s Bollywood" }, // 90s Superhit Songs (73)
      { playlistId: "PLYcc9CKaIlko", genre: "Bollywood" }, // 2000s Superhit Songs (66)
      { playlistId: "PLfJmyAz0uffo", genre: "Sad Bollywood" }, // Hits of KK (23)
      { playlistId: "PLHL5FlSBVxC4", genre: "Bollywood" }, // Hits of Vicky Kaushal (51)
      { playlistId: "PLR8d7suNTyF0", genre: "Indie Hindi" }, // I-Popstar Hindi (95)
    ],
  },
  {
    label: "Shemaroo Filmi Gaane",
    channelId: "UCP6uH_XlsxrXwZQ4DlqbqPg",
    defaultGenre: "Retro Bollywood",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PLXvOKkrwVb-I", genre: "Retro Bollywood" }, // 75 Most-Loved Bollywood Songs
      { playlistId: "PLK-hDd0uZyLc", genre: "Retro Bollywood" }, // Asha Bhosle Evergreen Hits
      { playlistId: "PLa9vUNtgDkQ8", genre: "Retro Bollywood" }, // Anjaan Evergreen Hits
      { playlistId: "PLaYdrzcCry9I", genre: "Retro Bollywood" }, // Khayyam Special
      { playlistId: "PL4OqLl4qvLkd-nbGs-xk7fiCSLsAKRErO", genre: "Retro Bollywood" }, // 1965 Superhits
    ],
  },
  {
    label: "Speed Records",
    channelId: "UCOsyDsO5tIt-VZ1iwjdQmew",
    defaultGenre: "Punjabi",
    defaultLanguage: "Punjabi",
    preferredPlaylists: [
      { playlistId: "PLM16pbjOY660", genre: "Punjabi", language: "Punjabi" }, // Diljit Dosanjh Takeover
      { playlistId: "PLLMH0G23XHPQ", genre: "Party Bollywood", language: "Punjabi" }, // Band Baaja Bangers
      { playlistId: "PLNnIlSNHdQ7s", genre: "Punjabi", language: "Punjabi" }, // Punjabi Movie Songs
      { playlistId: "PLAy1i0YYms18", genre: "Punjabi", language: "Punjabi" }, // Sartaaj Classics
    ],
  },
  {
    label: "T-Series Bhakti Sagar",
    channelId: "UCaayLD9i5x4MmIoVZxXSv_g",
    defaultGenre: "Devotional",
    defaultLanguage: "Hindi",
    preferredPlaylists: [
      { playlistId: "PLGMQEzhkwbFU", genre: "Devotional" }, // Hanuman Chalisa & Bhajans
      { playlistId: "PLX9S21AtG9LU", genre: "Devotional" }, // Ganesh Aarti
      { playlistId: "PLXu-39b5faZo", genre: "Devotional" }, // Bhajan (51)
    ],
  },
];

const TARGETED_SEARCH_QUERIES: Array<{ query: string; genre: string; language: "Hindi" | "Punjabi" }> = [
  { query: "Arijit Singh Bollywood hit songs official video T-Series Sony Music", genre: "Romantic", language: "Hindi" },
  { query: "Shreya Ghoshal Bollywood hit songs official video", genre: "Romantic", language: "Hindi" },
  { query: "Atif Aslam Hindi Bollywood full song official", genre: "Romantic", language: "Hindi" },
  { query: "A R Rahman Hindi Bollywood full song official", genre: "Bollywood", language: "Hindi" },
  { query: "Pritam Bollywood hit songs official full video", genre: "Bollywood", language: "Hindi" },
  { query: "Kishore Kumar Lata Mangeshkar Hindi hit song Saregama Shemaroo", genre: "Retro Bollywood", language: "Hindi" },
  { query: "Mohammed Rafi Mukesh Asha Bhosle evergreen Hindi song", genre: "Retro Bollywood", language: "Hindi" },
  { query: "Kumar Sanu Alka Yagnik Udit Narayan 90s Bollywood hit song Tips", genre: "90s Bollywood", language: "Hindi" },
  { query: "Sonu Nigam KK Mohit Chauhan Bollywood full song official", genre: "Sad Bollywood", language: "Hindi" },
  { query: "Jubin Nautiyal Darshan Raval Armaan Malik Hindi full song T-Series", genre: "Romantic", language: "Hindi" },
  { query: "Badshah Neha Kakkar Yo Yo Honey Singh Bollywood party song official", genre: "Party Bollywood", language: "Hindi" },
  { query: "Diljit Dosanjh AP Dhillon Karan Aujla Punjabi hit official song", genre: "Punjabi", language: "Punjabi" },
  { query: "Sunidhi Chauhan Vishal Shekhar Shankar Ehsaan Loy Bollywood song", genre: "Dance Bollywood", language: "Hindi" },
  { query: "Hindi Bhajan Krishna Shiv Hanuman Chalisa T-Series Bhakti Sagar", genre: "Devotional", language: "Hindi" },
];

// Curated iconic tracks to cross-check & also capture honest unavailable entries if blocked/non-embeddable
const CURATED_ITUNES_UNAVAILABLE_SEEDS = [
  "Kishore Kumar Mere Sapno Ki Rani",
  "Arijit Singh Tum Hi Ho",
  "Atif Aslam Tere Sang Yaara",
  "Shreya Ghoshal Sun Raha Hai",
  "Diljit Dosanjh Lover",
];

const REJECT_PATTERNS =
  /\b(trailer|teaser|making of|behind the scenes|bts|jukebox|non\s*stop|nonstop|mashup|megamix|top\s+\d+|best of.*songs|back\s+to\s+back|full\s+album|full\s+movie|reaction|karaoke|8d\b|slowed|reverb|status|shorts|dialogue|interview|episode|uncut|promotional|promo|lofi\s+mix|lo-fi\s+mix|telugu|tamil|malayalam|kannada|bhojpuri|odia|oriya|bengali\s+song|marathi\s+song)\b/i;

const OFFICIAL_LABEL_REGEX =
  /\b(t-series|sony\s*music|zee\s*music|yrf|yash\s*raj|tips\s*official|saregama|shemaroo|speed\s*records|eros\s*now|venus|white\s*hill|desimusicfactory|desimusic|universal\s*music\s*india|vyrloriginals|vyrlofficial)\b/i;

const KNOWN_ARTIST_DICTIONARY = [
  "Arijit Singh",
  "Shreya Ghoshal",
  "Atif Aslam",
  "Sonu Nigam",
  "Kishore Kumar",
  "Lata Mangeshkar",
  "Mohammed Rafi",
  "Asha Bhosle",
  "Mukesh",
  "Alka Yagnik",
  "Udit Narayan",
  "Kumar Sanu",
  "A.R. Rahman",
  "A R Rahman",
  "Pritam",
  "KK",
  "Mohit Chauhan",
  "Jubin Nautiyal",
  "Sunidhi Chauhan",
  "Neha Kakkar",
  "Badshah",
  "Yo Yo Honey Singh",
  "Diljit Dosanjh",
  "AP Dhillon",
  "Karan Aujla",
  "Armaan Malik",
  "Darshan Raval",
  "Vishal & Shekhar",
  "Vishal-Shekhar",
  "Vishal Mishra",
  "Shankar Ehsaan Loy",
  "Amit Trivedi",
  "Mithoon",
  "Sachet Tandon",
  "Parampara Tandon",
  "B Praak",
  "Rahat Fateh Ali Khan",
  "Shaan",
  "Sukhwinder Singh",
  "Kailash Kher",
  "Lucky Ali",
  "Shankar Mahadevan",
  "Monali Thakur",
  "Asees Kaur",
  "Jonita Gandhi",
  "Nikhita Gandhi",
  "Palak Muchhal",
  "Tulsi Kumar",
  "Rochak Kohli",
  "Tanishk Bagchi",
  "Sachin-Jigar",
  "Ajay-Atul",
  "Himesh Reshammiya",
  "Anu Malik",
  "R.D. Burman",
  "Laxmikant-Pyarelal",
  "Nadeem-Shravan",
  "Jatin-Lalit",
  "Bappi Lahiri",
  "Kavita Krishnamurthy",
  "Sadhana Sargam",
  "Abhijeet",
  "Hariharan",
  "S.P. Balasubrahmanyam",
  "Jagjit Singh",
  "Anup Jalota",
  "Suresh Wadkar",
  "Hansraj Raghuwanshi",
  "Satinder Sartaaj",
  "Amrinder Gill",
  "Guru Randhawa",
  "Harrdy Sandhu",
  "Benny Dayal",
  "Shilpa Rao",
  "Rekha Bhardwaj",
  "Papon",
  "Aditya Rikhari",
  "Anuv Jain",
];

function decodeHtml(text?: string): string {
  if (!text) return "";
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function parseIsoDurationSeconds(iso?: string): number {
  if (!iso) return 0;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

function normalizeDedupKey(title: string, singer: string): string {
  const cleanTitle = title
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(full\s+video|full\s+song|lyrical|official\s+video|audio|8k|4k|hd)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const cleanSinger = singer
    .split(/[,&]|feat\.?|ft\.?/i)[0]
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return `${cleanTitle}::${cleanSinger}`.slice(0, 260);
}

function cleanTrackTitle(rawTitle: string): string {
  let t = decodeHtml(rawTitle)
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, " ")
    .replace(/\|.*$/, "")
    .trim();

  // If format is "Artist - Song Title (Audio)"
  if (t.includes(" - ")) {
    const [left, ...rest] = t.split(" - ");
    const right = rest.join(" - ").trim();
    const leftLooksLikeArtist = KNOWN_ARTIST_DICTIONARY.some((a) =>
      left.toLowerCase().includes(a.toLowerCase())
    );
    if (leftLooksLikeArtist && right.length >= 2) {
      t = right;
    } else if (!/^(from|audio|lyrical|video|song)/i.test(right) && left.length >= 2) {
      // Often "Song Title - Movie Name"
      t = left;
    }
  }

  // Handle "Song: Title" or "Title Song" suffixes
  t = t
    .replace(/\b(official\s*(music\s*)?video|full\s*(video\s*)?song|full\s*audio|audio\s*lyrical|lyrical\s*video|lyric\s*video|video\s*song|eclipsa\s*audio|8k\s*video\s*song|4k\s*video|hd\s*video|with\s*lyrics)\b/gi, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\[\s*\]/g, " ")
    .replace(/\s*[:–-]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (t.length < 2) {
    return decodeHtml(rawTitle).split("|")[0].trim().slice(0, 120);
  }
  return t.slice(0, 120);
}

function extractCreditsFromDescription(description: string): {
  song?: string;
  singers: string[];
  music: string[];
  album?: string;
} {
  const lines = description.split(/\r?\n/).map((l) => l.trim());
  let song: string | undefined;
  const singers: string[] = [];
  const music: string[] = [];
  let album: string | undefined;

  for (const line of lines) {
    if (!song) {
      const mSong = line.match(/^(?:song(?:\s*name)?|track(?:\s*title)?)\s*[:\-–]\s*(.+)$/i);
      if (mSong?.[1]) song = mSong[1].replace(/[|]+.*$/, "").trim();
    }
    const mSinger = line.match(/^(?:singers?|vocal(?:s|ist)?|sung\s*by|artist(?:s)?)\s*[:\-–]\s*(.+)$/i);
    if (mSinger?.[1]) {
      const parts = mSinger[1]
        .replace(/\bfeat\.?\b|\bft\.?\b|\band\b/gi, ",")
        .split(/[,&/]/)
        .map((s) => s.replace(/\([^)]*\)/g, "").trim())
        .filter((s) => s.length >= 2 && s.length <= 45);
      singers.push(...parts);
    }
    const mMusic = line.match(/^(?:music(?:\s*director|\s*by)?|composer)\s*[:\-–]\s*(.+)$/i);
    if (mMusic?.[1]) {
      const parts = mMusic[1]
        .replace(/\band\b/gi, ",")
        .split(/[,&/]/)
        .map((s) => s.replace(/\([^)]*\)/g, "").trim())
        .filter((s) => s.length >= 2 && s.length <= 45);
      music.push(...parts);
    }
    if (!album) {
      const mAlbum = line.match(/^(?:movie|film|album)\s*[:\-–]\s*(.+)$/i);
      if (mAlbum?.[1]) {
        album = mAlbum[1].replace(/[|]+.*$/, "").trim();
      }
    }
  }

  return {
    song,
    singers: Array.from(new Set(singers)),
    music: Array.from(new Set(music)),
    album,
  };
}

function inferMetadataFromYouTubeVideo(
  video: any,
  defaultGenre: string,
  defaultLanguage: "Hindi" | "Punjabi" | "Hindi/Instrumental",
  officialLabel: string,
  sourceCollection?: string
): {
  title: string;
  singer: string;
  artists: string[];
  album: string;
  releaseYear: string;
  releaseDate: string;
  genre: string;
  language: "Hindi" | "Punjabi" | "Hindi/Instrumental";
} {
  const rawTitle = decodeHtml(video.snippet?.title || "");
  const description = decodeHtml(video.snippet?.description || "");
  const channelTitle = decodeHtml(video.snippet?.channelTitle || officialLabel);
  const credits = extractCreditsFromDescription(description);

  const title = cleanTrackTitle(credits.song || rawTitle);

  // Also scan title & description against known artists
  const matchedArtists: string[] = [...credits.singers, ...credits.music];
  const haystack = `${rawTitle} ${description.slice(0, 600)}`.toLowerCase();
  for (const known of KNOWN_ARTIST_DICTIONARY) {
    if (haystack.includes(known.toLowerCase())) {
      if (!matchedArtists.some((a) => a.toLowerCase() === known.toLowerCase())) {
        matchedArtists.push(known);
      }
    }
  }

  // Fallback parse pipe segments in title for artists
  if (matchedArtists.length === 0) {
    const segments = rawTitle.split("|").map((s) => s.trim()).slice(1);
    for (const seg of segments) {
      if (
        seg.length >= 3 &&
        seg.length <= 40 &&
        !/\b(t-series|sony|zee|yrf|tips|saregama|shemaroo|speed|video|song|4k|8k|hd|official|lyrical)\b/i.test(seg)
      ) {
        for (const piece of seg.split(/[,&]/)) {
          const clean = piece.trim();
          if (clean.length >= 3 && clean.length <= 35 && matchedArtists.length < 4) {
            matchedArtists.push(clean);
          }
        }
      }
    }
  }

  const artists =
    matchedArtists.length > 0
      ? Array.from(new Set(matchedArtists)).slice(0, 6)
      : [channelTitle];
  const singer = credits.singers[0] || artists[0] || channelTitle;

  // Album / movie extraction
  let album = credits.album || "";
  if (!album) {
    const fromMatch = rawTitle.match(/\(\s*from\s+["']?([^"')]+)["']?\s*\)/i);
    if (fromMatch?.[1]) {
      album = fromMatch[1].trim();
    } else if (rawTitle.includes("|")) {
      const seg1 = rawTitle.split("|")[1]?.trim() || "";
      if (
        seg1 &&
        seg1.length <= 48 &&
        !/\b(t-series|sony|zee|yrf|tips|saregama|4k|8k|official|new hindi|new punjabi)\b/i.test(seg1) &&
        !KNOWN_ARTIST_DICTIONARY.some((k) => k.toLowerCase() === seg1.toLowerCase())
      ) {
        album = seg1;
      }
    }
  }
  if (!album && sourceCollection && !/playlist|hits|superhits|songs|collection|station|mix|takeover/i.test(sourceCollection)) {
    album = sourceCollection.replace(/\b(official playlist|album|all songs)\b/gi, "").trim();
  }
  if (!album) {
    album = `${title} (${officialLabel} Release)`;
  }

  // Genre inference
  let genre = defaultGenre;
  if (/\b(bhajan|aarti|chalisa|mantra|shiva|krishna|ram|hanuman|ganesh|durga|bhakti)\b/i.test(rawTitle)) {
    genre = "Devotional";
  } else if (/\b(punjabi|bhangra|jatt|diljit|sartaaj|karan aujla|ap dhillon)\b/i.test(`${rawTitle} ${channelTitle}`)) {
    genre = "Punjabi";
  } else if (/\b(party|dance|club|dj|remix|item|nach|disco)\b/i.test(rawTitle)) {
    genre = "Party Bollywood";
  } else if (/\b(sad|bewafa|dard|judai|rona|ashq|tanha|broken)\b/i.test(rawTitle)) {
    genre = "Sad Bollywood";
  } else if (/\b(kishore|rafi|lata|asha|mukesh|196\d|197\d|198\d|evergreen|old is gold)\b/i.test(`${rawTitle} ${sourceCollection || ""}`)) {
    genre = "Retro Bollywood";
  } else if (/\b(90s|alka yagnik|kumar sanu|udit narayan|199\d)\b/i.test(`${rawTitle} ${sourceCollection || ""}`)) {
    genre = "90s Bollywood";
  } else if (/\b(love|romantic|ishq|pyaar|mohabbat|dil|sanam)\b/i.test(rawTitle)) {
    genre = "Romantic";
  }

  const language: "Hindi" | "Punjabi" | "Hindi/Instrumental" =
    genre === "Punjabi" ? "Punjabi" : defaultLanguage;

  // Release date / year (use year mentioned in description/title if earlier than upload date for retro tracks)
  const pubDate = (video.snippet?.publishedAt || "2024-01-01").slice(0, 10);
  let releaseYear = pubDate.slice(0, 4);
  const yearMatch = `${rawTitle} ${description.slice(0, 350)}`.match(/\b(19[5-9]\d|20[0-2]\d)\b/);
  if (yearMatch?.[1] && Number(yearMatch[1]) <= Number(releaseYear)) {
    releaseYear = yearMatch[1];
  }

  return {
    title,
    singer,
    artists,
    album: album.slice(0, 120),
    releaseYear,
    releaseDate: releaseYear === pubDate.slice(0, 4) ? pubDate : `${releaseYear}-01-01`,
    genre,
    language,
  };
}

async function fetchJson(url: URL): Promise<any> {
  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`YouTube API ${res.status}: ${body.slice(0, 240)}`);
  }
  return res.json();
}

async function fetchPlaylistVideoIds(
  playlistId: string,
  maxItems = 100
): Promise<{ title?: string; videoIds: string[] }> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  while (ids.length < maxItems) {
    const u = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
    u.searchParams.set("part", "contentDetails,snippet");
    u.searchParams.set("playlistId", playlistId);
    u.searchParams.set("maxResults", "50");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    u.searchParams.set("key", YOUTUBE_API_KEY);
    const json = await fetchJson(u);
    for (const item of json.items || []) {
      const vid = item.contentDetails?.videoId;
      if (vid) ids.push(vid);
    }
    pageToken = json.nextPageToken;
    if (!pageToken) break;
  }
  return { videoIds: ids };
}

async function fetchChannelPlaylists(
  channelId: string,
  maxPlaylists = 25
): Promise<Array<{ id: string; title: string; itemCount: number }>> {
  const u = new URL("https://www.googleapis.com/youtube/v3/playlists");
  u.searchParams.set("part", "snippet,contentDetails");
  u.searchParams.set("channelId", channelId);
  u.searchParams.set("maxResults", String(maxPlaylists));
  u.searchParams.set("key", YOUTUBE_API_KEY);
  const json = await fetchJson(u);
  return (json.items || []).map((p: any) => ({
    id: p.id,
    title: decodeHtml(p.snippet?.title || ""),
    itemCount: Number(p.contentDetails?.itemCount || 0),
  }));
}

async function fetchSearchVideoIds(query: string, maxResults = 50): Promise<string[]> {
  const u = new URL("https://www.googleapis.com/youtube/v3/search");
  u.searchParams.set("part", "snippet");
  u.searchParams.set("type", "video");
  u.searchParams.set("videoCategoryId", "10");
  u.searchParams.set("videoEmbeddable", "true");
  u.searchParams.set("maxResults", String(maxResults));
  u.searchParams.set("q", query);
  u.searchParams.set("key", YOUTUBE_API_KEY);
  const json = await fetchJson(u);
  return (json.items || []).map((i: any) => i.id?.videoId).filter(Boolean);
}

async function validateVideoBatch(videoIds: string[]): Promise<any[]> {
  const results: any[] = [];
  for (let i = 0; i < videoIds.length; i += 50) {
    const chunk = videoIds.slice(i, i + 50);
    const u = new URL("https://www.googleapis.com/youtube/v3/videos");
    u.searchParams.set("part", "snippet,contentDetails,status");
    u.searchParams.set("id", chunk.join(","));
    u.searchParams.set("key", YOUTUBE_API_KEY);
    const json = await fetchJson(u);
    results.push(...(json.items || []));
  }
  return results;
}

async function verifyOEmbed(videoId: string): Promise<boolean> {
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const current = idx++;
      if (current >= items.length) break;
      out[current] = await fn(items[current]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function fetchItunesUnavailableSamples(seenNormKeys: Set<string>): Promise<CentralizedSongEntry[]> {
  const unavailable: CentralizedSongEntry[] = [];
  for (const term of CURATED_ITUNES_UNAVAILABLE_SEEDS) {
    try {
      const u = new URL("https://itunes.apple.com/search");
      u.searchParams.set("term", term);
      u.searchParams.set("country", "IN");
      u.searchParams.set("entity", "song");
      u.searchParams.set("limit", "10");
      const r = await fetch(u.toString(), { signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const j = (await r.json()) as { results?: any[] };
      for (const item of j.results || []) {
        if (!item.trackId || !item.trackName || !item.artistName) continue;
        const normKey = normalizeDedupKey(item.trackName, item.artistName);
        if (seenNormKeys.has(normKey)) continue;
        const durSec = Math.round(Number(item.trackTimeMillis || 0) / 1000);
        if (durSec < 60) continue;
        seenNormKeys.add(normKey);
        unavailable.push({
          id: `itunes:${item.trackId}`,
          title: item.trackName,
          singer: item.artistName.split(/[,&]/)[0].trim(),
          artists: item.artistName.split(/[,&]/).map((s: string) => s.trim()).filter(Boolean),
          album: item.collectionName || "Single",
          releaseYear: (item.releaseDate || "").slice(0, 4) || "2020",
          releaseDate: (item.releaseDate || "2020-01-01").slice(0, 10),
          genre: "Bollywood",
          language: "Hindi",
          duration: durSec,
          coverImage: (item.artworkUrl100 || "").replace("100x100bb", "600x600bb"),
          youtubeVideoId: "",
          channelTitle: "iTunes Catalog",
          officialLabel: "iTunes Metadata Only",
          playable: false,
          playbackAvailability: "unavailable",
          verificationStatus: "unavailable",
          verifiedAt: new Date().toISOString(),
          externalUrl: item.trackViewUrl || "",
          unavailableReason: "Metadata-only catalog record without an attached verified YouTube video ID.",
        });
        if (unavailable.length >= 25) return unavailable;
      }
    } catch {
      // ignore
    }
  }
  return unavailable;
}

async function main() {
  console.log("=== OVARA Centralized Hindi/Bollywood Catalog Discovery & Verification ===");
  const candidatesById = new Map<
    string,
    {
      videoId: string;
      genre: string;
      language: "Hindi" | "Punjabi" | "Hindi/Instrumental";
      officialLabel: string;
      sourceCollection?: string;
    }
  >();

  let quotaCalls = { playlistItems: 0, playlists: 0, search: 0, videos: 0 };

  // 1. Fetch curated playlists from official Hindi/Bollywood music-label channels (1 quota unit per call)
  for (const ch of OFFICIAL_LABEL_CHANNELS) {
    const playlistTargets = new Map<
      string,
      { genre: string; language: "Hindi" | "Punjabi" | "Hindi/Instrumental"; title?: string }
    >();
    for (const p of ch.preferredPlaylists || []) {
      playlistTargets.set(p.playlistId, {
        genre: p.genre,
        language: p.language || ch.defaultLanguage,
      });
    }

    try {
      const channelPlaylists = await fetchChannelPlaylists(ch.channelId, 25);
      quotaCalls.playlists += 1;
      for (const cp of channelPlaylists) {
        if (cp.itemCount < 5) continue;
        if (/\b(trailer|teaser|telugu|tamil|malayalam|kannada|oriya|bhojpuri|episode|shorts)\b/i.test(cp.title)) {
          continue;
        }
        if (!playlistTargets.has(cp.id)) {
          playlistTargets.set(cp.id, {
            genre: ch.defaultGenre,
            language: ch.defaultLanguage,
            title: cp.title,
          });
        } else {
          const existing = playlistTargets.get(cp.id)!;
          existing.title = cp.title;
        }
      }
    } catch (err) {
      console.warn(`Failed listing playlists for ${ch.label}:`, err instanceof Error ? err.message : err);
    }

    for (const [playlistId, meta] of playlistTargets.entries()) {
      try {
        const res = await fetchPlaylistVideoIds(playlistId, 120);
        quotaCalls.playlistItems += Math.ceil(Math.max(1, res.videoIds.length) / 50);
        for (const vid of res.videoIds) {
          if (!candidatesById.has(vid)) {
            candidatesById.set(vid, {
              videoId: vid,
              genre: meta.genre,
              language: meta.language,
              officialLabel: ch.label,
              sourceCollection: meta.title,
            });
          }
        }
      } catch (err) {
        console.warn(`Playlist ${playlistId} skipped:`, err instanceof Error ? err.message : err);
      }
      if (candidatesById.size >= 2600) break;
    }
    console.log(`After ${ch.label}: ${candidatesById.size} candidate video IDs`);
  }

  // 2. Supplement with targeted YouTube Data API v3 search queries (maxResults=50)
  for (const sq of TARGETED_SEARCH_QUERIES) {
    try {
      const vids = await fetchSearchVideoIds(sq.query, 50);
      quotaCalls.search += 1;
      for (const vid of vids) {
        if (!candidatesById.has(vid)) {
          candidatesById.set(vid, {
            videoId: vid,
            genre: sq.genre,
            language: sq.language,
            officialLabel: "YouTube Verified Search",
          });
        }
      }
    } catch (err) {
      console.warn(`Search "${sq.query}" stopped:`, err instanceof Error ? err.message : err);
      break;
    }
  }

  console.log(`Total candidate video IDs collected: ${candidatesById.size}`);

  // 3. Batch-validate ALL candidates via videos.list (duration, embeddable, privacy, region, title)
  const allIds = Array.from(candidatesById.keys());
  quotaCalls.videos = Math.ceil(allIds.length / 50);
  const rawVideos = await validateVideoBatch(allIds);
  console.log(`Validated ${rawVideos.length} video records from YouTube videos.list`);

  const preFiltered: Array<{ video: any; meta: NonNullable<ReturnType<typeof candidatesById.get>> }> = [];
  let rejectedEmbed = 0;
  let rejectedDuration = 0;
  let rejectedPattern = 0;

  for (const v of rawVideos) {
    const meta = candidatesById.get(v.id);
    if (!meta) continue;
    if (v.status?.privacyStatus !== "public" || v.status?.embeddable !== true) {
      rejectedEmbed += 1;
      continue;
    }
    const blocked = v.contentDetails?.regionRestriction?.blocked as string[] | undefined;
    if (blocked && (blocked.includes("IN") || blocked.includes("US"))) {
      rejectedEmbed += 1;
      continue;
    }
    const durationSec = parseIsoDurationSeconds(v.contentDetails?.duration);
    if (durationSec < 75 || durationSec > 540) {
      rejectedDuration += 1;
      continue;
    }
    const title = decodeHtml(v.snippet?.title || "");
    if (!title || REJECT_PATTERNS.test(title)) {
      rejectedPattern += 1;
      continue;
    }
    preFiltered.push({ video: v, meta });
  }

  // Sort official music-label channels first so deduplication always picks official uploads
  preFiltered.sort((a, b) => {
    const aOff = OFFICIAL_LABEL_REGEX.test(a.video.snippet?.channelTitle || "") ? 1 : 0;
    const bOff = OFFICIAL_LABEL_REGEX.test(b.video.snippet?.channelTitle || "") ? 1 : 0;
    return bOff - aOff;
  });

  console.log(
    `Pre-filtered ${preFiltered.length} valid song videos (rejected: embed/region=${rejectedEmbed}, duration=${rejectedDuration}, pattern=${rejectedPattern})`
  );

  // Deduplicate BEFORE oEmbed to avoid redundant requests
  const dedupedCandidates: Array<{
    entry: CentralizedSongEntry;
    normKey: string;
  }> = [];
  const seenNormKeys = new Set<string>();
  const seenVideoIds = new Set<string>();

  for (const { video, meta } of preFiltered) {
    const vid = String(video.id);
    if (seenVideoIds.has(vid)) continue;
    const channelTitle = decodeHtml(video.snippet?.channelTitle || meta.officialLabel);
    const officialLabel = OFFICIAL_LABEL_REGEX.test(channelTitle) ? channelTitle : meta.officialLabel;
    const inferred = inferMetadataFromYouTubeVideo(
      video,
      meta.genre,
      meta.language,
      officialLabel,
      meta.sourceCollection
    );
    const normKey = normalizeDedupKey(inferred.title, inferred.singer);
    if (!inferred.title || seenNormKeys.has(normKey)) continue;

    const coverImage =
      video.snippet?.thumbnails?.maxres?.url ||
      video.snippet?.thumbnails?.standard?.url ||
      video.snippet?.thumbnails?.high?.url ||
      video.snippet?.thumbnails?.medium?.url ||
      "";
    if (!coverImage) continue;

    const duration = parseIsoDurationSeconds(video.contentDetails?.duration);
    seenVideoIds.add(vid);
    seenNormKeys.add(normKey);

    dedupedCandidates.push({
      normKey,
      entry: {
        id: `youtube:${vid}`,
        title: inferred.title,
        singer: inferred.singer,
        artists: inferred.artists,
        album: inferred.album,
        releaseYear: inferred.releaseYear,
        releaseDate: inferred.releaseDate,
        genre: inferred.genre,
        language: inferred.language,
        duration,
        coverImage,
        youtubeVideoId: vid,
        channelTitle,
        officialLabel,
        playable: true,
        playbackAvailability: "full_available",
        verificationStatus: "verified_direct",
        verifiedAt: new Date().toISOString(),
        externalUrl: `https://www.youtube.com/watch?v=${vid}`,
        sourceCollection: meta.sourceCollection,
      },
    });
  }

  console.log(`Deduplicated to ${dedupedCandidates.length} unique candidate songs. Running live YouTube oEmbed embeddability verification...`);

  // 4. Verify live oEmbed embeddability for EVERY candidate (0 quota units!)
  const verifiedPlayable: CentralizedSongEntry[] = [];
  const oembedUnavailable: CentralizedSongEntry[] = [];

  const checks = await mapConcurrent(dedupedCandidates, 20, async (item) => {
    const ok = await verifyOEmbed(item.entry.youtubeVideoId);
    return { item, ok };
  });

  for (const { item, ok } of checks) {
    if (ok) {
      verifiedPlayable.push(item.entry);
    } else {
      oembedUnavailable.push({
        ...item.entry,
        playable: false,
        playbackAvailability: "unavailable",
        verificationStatus: "unavailable",
        unavailableReason: "YouTube oEmbed rejected embedding for this video ID.",
      });
    }
  }

  // Also add up to 25 transparent metadata-only entries from iTunes without attached YouTube IDs
  // (or include the oembed-rejected ones honestly marked unavailable) so UI clearly distinguishes playable vs unavailable
  const itunesUnavailable = await fetchItunesUnavailableSamples(seenNormKeys);
  const allEntries: CentralizedSongEntry[] = [
    ...verifiedPlayable,
    ...oembedUnavailable.slice(0, 25),
    ...itunesUnavailable,
  ];

  // 5. Write modular TypeScript array files under server/data/
  const dataDir = path.resolve(process.cwd(), "server/data");
  fs.mkdirSync(dataDir, { recursive: true });

  const chunkSize = 400;
  const batchImports: string[] = [];
  const batchNames: string[] = [];

  for (let i = 0; i < allEntries.length; i += chunkSize) {
    const batchNum = Math.floor(i / chunkSize) + 1;
    const varName = `HINDI_CATALOG_BATCH_${batchNum}`;
    const fileName = `hindiCatalogBatch${batchNum}.ts`;
    const slice = allEntries.slice(i, i + chunkSize);
    const content =
      `import type { CentralizedSongEntry } from "./hindiCatalogTypes.ts";\n\n` +
      `export const ${varName}: CentralizedSongEntry[] = ${JSON.stringify(slice, null, 2)};\n`;
    fs.writeFileSync(path.join(dataDir, fileName), content, "utf8");
    batchImports.push(`import { ${varName} } from "./${fileName}";`);
    batchNames.push(`...${varName}`);
  }

  const indexContent =
    `import type { CentralizedSongEntry } from "./hindiCatalogTypes.ts";\n` +
    batchImports.join("\n") +
    `\n\nexport const HINDI_BOLLYWOOD_CATALOG: CentralizedSongEntry[] = [\n  ${batchNames.join(",\n  ")},\n];\n\n` +
    `export function getCentralizedCatalogSummary() {\n` +
    `  const totalSongs = HINDI_BOLLYWOOD_CATALOG.length;\n` +
    `  const playableSongs = HINDI_BOLLYWOOD_CATALOG.filter((s) => s.playable && Boolean(s.youtubeVideoId)).length;\n` +
    `  const unavailableSongs = totalSongs - playableSongs;\n` +
    `  return { totalSongs, playableSongs, unavailableSongs };\n` +
    `}\n`;

  fs.writeFileSync(path.join(dataDir, "hindiBollywoodCatalog.ts"), indexContent, "utf8");

  console.log(
    JSON.stringify(
      {
        stage: "completed",
        totalUniqueCatalogEntries: allEntries.length,
        verifiedPlayableCount: verifiedPlayable.length,
        unavailableCount: allEntries.length - verifiedPlayable.length,
        oembedFailedCount: oembedUnavailable.length,
        itunesMetadataOnlyCount: itunesUnavailable.length,
        quotaUnitsApprox:
          quotaCalls.playlists +
          quotaCalls.playlistItems +
          quotaCalls.videos +
          quotaCalls.search * 100,
        batchFilesWritten: batchNames.length,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Generator failed:", err);
  process.exit(1);
});
