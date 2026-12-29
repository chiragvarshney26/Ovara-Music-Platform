import type { AlbumDTO, ArtistDTO, ProviderId, SongDTO } from "../providers/types.ts";
import { getYouTubeProvider, searchCatalogue } from "../providers/providerRegistry.ts";
import {
  getAllCatalogSongsSnapshot,
  ingestSongsIntoCatalog,
  isSongPubliclyReleased,
} from "./catalogImporter.ts";
import { getAllBhaktiSongsSnapshot, getBhaktiExperiencesList, getBhaktiCategories } from "./bhaktiService.ts";
import { isDatabaseConfigured, isDatabaseReady, upsertSongs } from "../db/index.ts";
import {
  canonicalizeArtistName,
  getVerifiedArtistPortrait,
  isNonArtistCreditName,
  slugifyArtistName,
} from "./artistPortraitService.ts";
import { classifyMusicContent } from "./musicContentVerifier.ts";

export interface FeaturedPlaylistItem {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  coverUrl?: string;
  categoryTag: string;
  trackCount?: number;
}

export interface SearchSuggestItem {
  id: string;
  kind: "song" | "artist" | "album" | "playlist";
  title: string;
  subtitle: string;
  coverUrl?: string;
  profileImage?: string;
  imageVerificationStatus?: "verified" | "image_pending" | "rejected";
  cropPosition?: { x: number; y: number; objectPosition: string };
  targetUrl?: string;
  song?: SongDTO;
}

export interface SmartSearchParams {
  q?: string;
  genre?: string;
  language?: string;
  artist?: string;
  provider?: ProviderId | "all";
  fullOnly?: boolean;
  sort?: "popular" | "newest" | "oldest" | "title" | "duration";
  page?: number;
  limit?: number;
  country?: "IN" | "US";
}

export interface SmartSearchResult {
  songs: SongDTO[];
  albums: AlbumDTO[];
  artists: ArtistDTO[];
  playlists: FeaturedPlaylistItem[];
  categories: Array<{ id: string; label: string; description: string }>;
  inferredLanguage: string;
  effectiveLanguageFilter: string;
  latencyMs: number;
  cached: boolean;
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  providersUsed: ProviderId[];
}

const BUILTIN_PLAYLISTS: FeaturedPlaylistItem[] = [
  {
    id: "bollywood-hits",
    slug: "bollywood-hits",
    title: "Bollywood Hits",
    subtitle: "Cinema anthems, timeless vocals, and chart-topping melodies.",
    coverUrl: "/src/assets/images/playlist_bollywood_1797613401643.webp",
    categoryTag: "Bollywood",
  },
  {
    id: "bhajan-collection",
    slug: "bhajan-collection",
    title: "Bhajan Collection",
    subtitle: "Peaceful sacred chants, morning aartis, and temple acoustics.",
    coverUrl: "/src/assets/images/playlist_bhajan_1797613402542.webp",
    categoryTag: "Devotional",
  },
  {
    id: "lofi-chill",
    slug: "lofi-chill",
    title: "LoFi Chill",
    subtitle: "Warm dusty keys and late-night beats for calm focus.",
    coverUrl: "/src/assets/images/playlist_lofi_1797613401724.webp",
    categoryTag: "LoFi",
  },
  {
    id: "punjabi-beats",
    slug: "punjabi-beats",
    title: "Punjabi Beats",
    subtitle: "High-energy bhangra grooves and modern Punjabi hooks.",
    categoryTag: "Punjabi",
  },
  {
    id: "hollywood-hits",
    slug: "hollywood-hits",
    title: "Hollywood Hits",
    subtitle: "Global pop icons and cinematic chart leaders.",
    categoryTag: "Hollywood",
  },
  {
    id: "workout-mix",
    slug: "workout-mix",
    title: "Workout Mix",
    subtitle: "Driving basslines and high-BPM adrenaline for training.",
    coverUrl: "/src/assets/images/playlist_workout_1797613401624.webp",
    categoryTag: "Workout",
  },
  {
    id: "party-mix",
    slug: "party-mix",
    title: "Party Mix",
    subtitle: "Dancefloor starters spanning Bollywood, Punjabi, and EDM.",
    categoryTag: "Party",
  },
];

const DISCOVERY_CATEGORIES = [
  { id: "bollywood", label: "Bollywood", description: "Modern soundtracks & classic cinema" },
  { id: "punjabi", label: "Punjabi", description: "Bhangra rhythms & urban Punjab" },
  { id: "hollywood", label: "Hollywood", description: "Global pop charts & studio hits" },
  { id: "hindi", label: "Hindi", description: "Melodic vocals & acoustic gems" },
  { id: "english", label: "English", description: "Pop, indie, and alt anthems" },
  { id: "bhajans", label: "Bhajans", description: "Sacred hymns & spiritual peace" },
  { id: "devotional", label: "Devotional", description: "Mantras, aartis & serene chants" },
  { id: "lofi", label: "LoFi", description: "Downtempo loops for late nights" },
  { id: "romantic", label: "Romantic", description: "Velvet ballads & quiet evenings" },
  { id: "classical", label: "Classical", description: "Ragas, flute, sitar & heritage" },
  { id: "edm", label: "EDM", description: "Festival drops & electronic pulse" },
  { id: "hip-hop", label: "Hip-Hop", description: "Bars, bass & street lyricism" },
];

// ---- Stage 1: Devanagari & Gurmukhi Transliteration + Phonetic Normalization ----

const DEVANAGARI_WORD_OVERRIDES: Record<string, string> = {
  "श्री": "shri",
  "कृष्ण": "krishna",
  "कन्हैया": "kanhaiya",
  "गोविंद": "govind",
  "राधे": "radhe",
  "राधा": "radha",
  "राम": "ram",
  "सीयाराम": "siyaram",
  "सियाराम": "siyaram",
  "शिव": "shiv",
  "शंकर": "shankar",
  "महादेव": "mahadev",
  "भोलेनाथ": "bholenath",
  "हनुमान": "hanuman",
  "चालीसा": "chalisa",
  "आरती": "aarti",
  "भजन": "bhajan",
  "ओम": "om",
  "ॐ": "om",
  "नमः": "namah",
  "शिवाय": "shivay",
  "गणेश": "ganesh",
  "गणपति": "ganpati",
  "दुर्गा": "durga",
  "माता": "mata",
  "साईं": "sai",
  "केसरिया": "kesariya",
  "तुम": "tum",
  "ही": "hi",
  "हो": "ho",
  "दिल": "dil",
  "प्यार": "pyaar",
  "इश्क़": "ishq",
  "इश्क": "ishq",
  "मोहब्बत": "mohabbat",
  "अरिजीत": "arijit",
  "सिंह": "singh",
  "श्रेया": "shreya",
  "घोषाल": "ghoshal",
  "सोनू": "sonu",
  "निगम": "nigam",
  "किशोर": "kishore",
  "कुमार": "kumar",
  "लता": "lata",
  "मंगेशकर": "mangeshkar",
  "दिलजीत": "diljit",
  "दोसांझ": "dosanjh",
  "चन्ना": "channa",
  "मेरेया": "mereya",
  "रातां": "raatan",
  "लम्बियां": "lambiyan",
  "बदतमीज़": "badtameez",
  "तेरा": "tera",
  "मेरा": "mera",
  "कबीर": "kabir",
  "सुभानल्लाह": "subhanallah",
  "मखना": "makhna",
  "घुंघरू": "ghungroo",
  "इलाही": "ilahi",
  "गेरुआ": "gerua",
  "हवाएं": "hawayein",
  "शायद": "shayad",
  "खैरियत": "khairiyat",
  "अच्छा": "achha",
  "अपना": "apna",
  "बना": "bana",
  "ले": "le",
  "हीरो": "hero",
  "तेरे": "tere",
  "मेरे": "mere",
  "संग": "sang",
  "यारा": "yaara",
  "जाने": "jaane",
  "क्यों": "kyon",
  "पहला": "pehla",
  "नशा": "nasha",
  "कल": "kal",
  "ना": "na",
  "आशिक़ी": "aashiqui",
  "आशिकी": "aashiqui",
  "जुबिन": "jubin",
  "नौटियाल": "nautiyal",
  "गीत": "geet",
  "गाना": "gaana",
  "गाने": "gaane",
  "पुराने": "purane",
  "भक्ति": "bhakti",
  "चंचल": "chanchal",
  "जगजीत": "jagjit",
  "गजल": "ghazal",
  "ग़ज़ल": "ghazal",
  "सनम": "sanam",
  "पल": "pal",
  "लग": "lag",
  "गले": "gale",
  "बहारों": "baharo",
  "कहना": "kehna",
  "मोहम्मद": "mohammed",
  "रफ़ी": "rafi",
  "रफी": "rafi",
  "सानू": "sanu",
  "उदित": "udit",
  "नारायण": "narayan",
  "अलका": "alka",
  "याज्ञनिक": "yagnik",
  "हनी": "honey",
  "बादशाह": "badshah",
  "पंजाबी": "punjabi",
  "हरियाणवी": "haryanvi",
};

const DEVA_VOWELS: Record<string, string> = {
  "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo",
  "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ॐ": "om",
};

const DEVA_MATRAS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u",
  "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e",
};

const DEVA_CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh",
  "ष": "sh", "स": "s", "ह": "h",
  "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f", "य़": "y",
};

const GURMUKHI_MAP: Record<string, string> = {
  "ਅ": "a", "ਆ": "aa", "ਇ": "i", "ਈ": "ee", "ਉ": "u", "ਊ": "oo",
  "ਏ": "e", "ਐ": "ai", "ਓ": "o", "ਔ": "au",
  "ਕ": "k", "ਖ": "kh", "ਗ": "g", "ਘ": "gh", "ਙ": "n",
  "ਚ": "ch", "ਛ": "chh", "ਜ": "j", "ਝ": "jh", "ਞ": "n",
  "ਟ": "t", "ਠ": "th", "ਡ": "d", "ਢ": "dh", "ਣ": "n",
  "ਤ": "t", "ਥ": "th", "ਦ": "d", "ਧ": "dh", "ਨ": "n",
  "ਪ": "p", "ਫ": "ph", "ਬ": "b", "ਭ": "bh", "ਮ": "m",
  "ਯ": "y", "ਰ": "r", "ਲ": "l", "ਵ": "v", "ੜ": "r", "ਸ": "s", "ਹ": "h",
  "ਸ਼": "sh", "ਖ਼": "kh", "ਗ਼": "gh", "ਜ਼": "z", "ਫ਼": "f", "ਲ਼": "l",
  "ਾ": "a", "ਿ": "i", "ੀ": "i", "ੁ": "u", "ੂ": "u", "ੇ": "e", "ੈ": "ai", "ੋ": "o", "ੌ": "au",
  "ੰ": "n", "ਂ": "n", "੍": "",
};

function transliterateWord(word: string): string {
  const override = DEVANAGARI_WORD_OVERRIDES[word];
  if (override) return override;

  if (/[\u0A00-\u0A7F]/.test(word)) {
    let out = "";
    const chars = Array.from(word);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (ch === "ੱ" && i + 1 < chars.length) continue;
      if (GURMUKHI_MAP[ch] !== undefined) {
        const mapped = GURMUKHI_MAP[ch];
        out += mapped;
        const isCons = ch >= "ਕ" && ch <= "ਹ";
        const next = chars[i + 1];
        if (isCons && next && !"ਾਿੀੁੂੇੈੋੌ੍".includes(next) && i < chars.length - 1) {
          out += "a";
        }
      } else {
        out += ch;
      }
    }
    return out;
  }

  if (!/[\u0900-\u097F]/.test(word)) return word;

  const chars = Array.from(word);
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const two = i + 1 < chars.length ? ch + chars[i + 1] : "";
    if (DEVA_CONSONANTS[two]) {
      const cons = DEVA_CONSONANTS[two];
      i += 1;
      const next = chars[i + 1];
      if (next === "्") {
        out += cons;
        i += 1;
      } else if (next && DEVA_MATRAS[next]) {
        out += cons + DEVA_MATRAS[next];
        i += 1;
      } else if (i < chars.length - 1) {
        out += cons + "a";
      } else {
        out += cons;
      }
      continue;
    }

    if (DEVA_CONSONANTS[ch]) {
      const cons = DEVA_CONSONANTS[ch];
      const next = chars[i + 1];
      if (next === "्") {
        out += cons;
        i += 1;
      } else if (next && DEVA_MATRAS[next]) {
        out += cons + DEVA_MATRAS[next];
        i += 1;
      } else if (next === "ं" || next === "ँ") {
        out += cons + "an";
        i += 1;
      } else if (i < chars.length - 1) {
        out += cons + "a";
      } else {
        out += cons;
      }
      continue;
    }

    if (DEVA_VOWELS[ch]) {
      out += DEVA_VOWELS[ch];
      continue;
    }
    if (DEVA_MATRAS[ch]) {
      out += DEVA_MATRAS[ch];
      continue;
    }
    if (ch === "ं" || ch === "ँ") {
      out += "n";
      continue;
    }
    if (ch === "ः") {
      out += "h";
      continue;
    }
    if (ch === "्" || ch === "़" || ch === "।") continue;
    out += ch;
  }
  return out;
}

export function transliterateToRoman(input: string): string {
  if (!input) return "";
  if (!/[\u0900-\u097F\u0A00-\u0A7F]/.test(input)) return input;
  return input
    .split(/(\s+)/)
    .map((part) => (/\s+/.test(part) ? " " : transliterateWord(part)))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeQueryText(input: string, stripBrackets = false): string {
  let s = transliterateToRoman(input)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  if (stripBrackets) {
    s = s
      .replace(/\((?:from|feat\.?|ft\.?|original|ost|full|official|video|audio|lyrical)[^)]*\)/gi, " ")
      .replace(/\[[^\]]*\]/g, " ");
  } else {
    s = s.replace(/[()[\]]/g, " ");
  }

  return s
    .replace(/\b(feat\.?|ft\.?|official\s*(?:music\s*)?(?:video|audio)|full\s*(?:video|audio|song)|lyrical\s*(?:video)?)\b/gi, " ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Collapses common Hinglish / Roman-Hindi spelling variations into a phonetic root:
 * e.g. "kesariyaa" -> "kesariya", "tum hi hoo" -> "tum hi ho", "arijeet" -> "arijit", "bdtimeez" -> "bdtmj"
 */
export function canonicalPhonetic(input: string): string {
  return normalizeQueryText(input, true)
    .replace(/aa+/g, "a")
    .replace(/(ee|ii|ea)+/g, "i")
    .replace(/(oo|uu)+/g, "u")
    .replace(/ai|ey/g, "e")
    .replace(/au|ou/g, "o")
    .replace(/ph/g, "f")
    .replace(/sh/g, "s")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/bh/g, "b")
    .replace(/dh/g, "d")
    .replace(/th/g, "t")
    .replace(/chh/g, "ch")
    .replace(/zh|z/g, "j")
    .replace(/w/g, "v")
    .replace(/q/g, "k")
    .replace(/([a-z])\1+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function damerauLevenshtein(a: string, b: string, maxDist = 3): number {
  const alen = a.length;
  const blen = b.length;
  if (Math.abs(alen - blen) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: alen + 1 }, () => new Array(blen + 1).fill(0));
  for (let i = 0; i <= alen; i++) dp[i][0] = i;
  for (let j = 0; j <= blen; j++) dp[0][j] = j;

  for (let i = 1; i <= alen; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= blen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[alen][blen];
}

function buildBigrams(s: string): Set<string> {
  const set = new Set<string>();
  const clean = s.replace(/\s+/g, "");
  for (let i = 0; i < clean.length - 1; i++) {
    set.add(clean.slice(i, i + 2));
  }
  return set;
}

function diceSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let hits = 0;
  for (const g of a) if (b.has(g)) hits += 1;
  return (2 * hits) / (a.size + b.size);
}

// ---- Stage 3: Language Inference ----

const PUNJABI_CUES = /\b(diljit|dosanjh|ap\s*dhillon|dhillon|karan\s*aujla|aujla|sidhu|moose\s*wala|moosewala|shinda|gurdas|bhangra|jatt|patiala|gabru|punjabi|pind|mutiyar|yaari|lahore|chandigarh|guru\s*randhawa|harrdy|sandhu|ammy\s*virk|b\s*praak|jaani|nimrat|kaka|maninder|guri|shubh|talwiinder)\b/i;
const ENGLISH_CUES = /\b(the\s*weeknd|weeknd|blinding\s*lights|taylor\s*swift|ed\s*sheeran|shape\s*of\s*you|drake|eminem|billie\s*eilish|coldplay|imagine\s*dragons|dua\s*lipa|justin\s*bieber|ariana\s*grande|bruno\s*mars|post\s*malone|shawn\s*mendes|maroon\s*5|charlie\s*puth|katy\s*perry|rihanna|beyonce|olivia\s*rodrigo|harry\s*styles|hans\s*zimmer|adele|english|hollywood|starboy|levitating|believer|peaches|heat\s*waves|stay|sunflower)\b/i;
const HINDI_CUES = /\b(arijit|shreya\s*ghoshal|sonu\s*nigam|kishore\s*kumar|lata\s*mangeshkar|mohammed\s*rafi|atif\s*aslam|jubin\s*nautiyal|armaan\s*malik|pritam|rahman|vishal|shekhar|sunidhi|alka\s*yagnik|udit\s*narayan|kumar\s*sanu|mohit\s*chauhan|darshan\s*raval|neha\s*kakkar|badshah|honey\s*singh|kesariya|tum\s*hi\s*ho|channa|mereya|raatan|lambiyan|apna\s*bana\s*le|badtameez|gerua|khairiyat|shayad|bollywood|hindi|bhajan|chalisa|aarti|krishna|shiv|mahadev|hanuman|ram|radha|govind|kirtan|mantra|purane|gaane|geet|jagjit|ghazal|sanu|rafi|kishore)\b/i;

const SINGER_ALIASES: Record<string, string[]> = {
  kk: ["krishnakumar", "kunnath", "kk"],
  rahman: ["a", "r", "rahman"],
  kishore: ["kishore", "kumar"],
  rafi: ["mohammed", "rafi"],
  lata: ["lata", "mangeshkar"],
  sanu: ["kumar", "sanu"],
  udit: ["udit", "narayan"],
  alka: ["alka", "yagnik"],
  sonu: ["sonu", "nigam"],
  shreya: ["shreya", "ghoshal"],
  arijit: ["arijit", "singh"],
  moosewala: ["sidhu", "moose", "wala"],
  jagjit: ["jagjit", "singh"],
  chanchal: ["narendra", "chanchal"],
  jalota: ["anup", "jalota"],
};

const QUERY_FILLER_TOKENS = new Set([
  "song",
  "songs",
  "gaana",
  "gaane",
  "geet",
  "music",
  "audio",
  "video",
  "hits",
  "hit",
  "best",
  "top",
  "latest",
  "mp3",
  "track",
  "tracks",
  "of",
  "by",
  "the",
  "full",
  "official",
]);

const ERA_TOKEN_RANGES: Record<string, [number, number]> = {
  "70s": [1970, 1979],
  "1970s": [1970, 1979],
  "80s": [1980, 1989],
  "1980s": [1980, 1989],
  "90s": [1990, 1999],
  "1990s": [1990, 1999],
  "2000s": [2000, 2009],
  "2010s": [2010, 2019],
  "2020s": [2020, 2029],
  retro: [1950, 1999],
  classic: [1950, 1999],
  old: [1950, 1999],
  purane: [1950, 1999],
};

interface ParsedSearchIntent {
  coreClean: string;
  corePhonetic: string;
  coreTokens: string[];
  corePhoneticTokens: string[];
  eraRange: [number, number] | null;
  aliasExtraTokens: string[];
}

function parseSearchIntent(rawQ: string): ParsedSearchIntent {
  const fullClean = normalizeQueryText(rawQ, true);
  const rawTokens = fullClean.split(" ").filter(Boolean);
  let eraRange: [number, number] | null = null;
  const kept: string[] = [];

  for (const tok of rawTokens) {
    if (ERA_TOKEN_RANGES[tok]) {
      eraRange = ERA_TOKEN_RANGES[tok];
      continue;
    }
    if (QUERY_FILLER_TOKENS.has(tok)) continue;
    kept.push(tok);
  }

  const coreClean = (kept.length > 0 ? kept : rawTokens).join(" ");
  const corePhonetic = canonicalPhonetic(coreClean);
  const coreTokens = coreClean.split(" ").filter(Boolean);
  const corePhoneticTokens = corePhonetic.split(" ").filter(Boolean);

  const aliasExtraTokens: string[] = [];
  for (const tok of coreTokens) {
    const expanded = SINGER_ALIASES[tok];
    if (expanded) {
      for (const e of expanded) {
        if (!coreTokens.includes(e)) aliasExtraTokens.push(e);
      }
    }
  }

  return {
    coreClean,
    corePhonetic,
    coreTokens,
    corePhoneticTokens,
    eraRange,
    aliasExtraTokens,
  };
}

export function inferQueryLanguage(rawQuery: string): { language: string; confidence: number } {
  const q = rawQuery.trim();
  if (!q) return { language: "all", confidence: 0 };
  if (/[\u0A00-\u0A7F]/.test(q)) return { language: "Punjabi", confidence: 0.98 };
  if (/[\u0900-\u097F]/.test(q)) return { language: "Hindi", confidence: 0.95 };

  const roman = transliterateToRoman(q).toLowerCase();
  if (PUNJABI_CUES.test(roman)) return { language: "Punjabi", confidence: 0.9 };
  if (ENGLISH_CUES.test(roman)) return { language: "English", confidence: 0.9 };
  if (HINDI_CUES.test(roman)) return { language: "Hindi", confidence: 0.88 };

  // Word morphology heuristic for Hinglish vowels/particles
  if (/\b(tum|hum|dil|pyaar|pyar|ishq|mere|tere|mera|tera|sanam|zindagi|mohabbat|aashiqui|khuda|raat|chaand|saath|yaad|chhod|jaane|kal|na|hi|ho|hai|hain|ko|ki|ka|se|mein)\b/i.test(roman)) {
    return { language: "Hindi", confidence: 0.72 };
  }

  return { language: "auto", confidence: 0 };
}

// ---- Indexed Track Representation ----

interface IndexedSong {
  song: SongDTO;
  normTitle: string;
  cleanTitle: string;
  phoneticTitle: string;
  titleTokens: string[];
  phoneticTitleTokens: string[];
  titleBigrams: Set<string>;
  normArtist: string;
  phoneticArtist: string;
  artistTokens: string[];
  normAlbum: string;
  normGenre: string;
  normLang: string;
  isPlayable: boolean;
  isBhakti: boolean;
}

let indexedSongs: IndexedSong[] = [];
let tokenInvertedIndex = new Map<string, number[]>();
let indexSignature = "";

// LRU query cache (short TTL)
const QUERY_CACHE_MAX = 400;
const QUERY_CACHE_TTL_MS = 120_000;
const queryCache = new Map<string, { expiresAt: number; value: SmartSearchResult }>();

function buildIndexedEntry(song: SongDTO): IndexedSong {
  const cleanTitle = normalizeQueryText(song.title, true) || normalizeQueryText(song.title, false);
  const normTitle = normalizeQueryText(song.title, false);
  const phoneticTitle = canonicalPhonetic(song.title);
  const titleTokens = cleanTitle.split(" ").filter(Boolean);
  const phoneticTitleTokens = phoneticTitle.split(" ").filter(Boolean);
  const combinedArtists = [song.artist, song.singer || "", ...(song.artists || []), ...(song.singers || [])]
    .filter(Boolean)
    .join(" ");
  const normArtist = normalizeQueryText(combinedArtists, false);
  const phoneticArtist = canonicalPhonetic(combinedArtists);
  const artistTokens = Array.from(new Set(normArtist.split(" ").filter((t) => t.length >= 2)));
  const normAlbum = normalizeQueryText(song.album || "", true);
  const normGenre = normalizeQueryText(`${song.genre || ""} ${song.deity || ""} ${song.mood || ""}`, false);
  const normLang = (song.language || "Hindi").toLowerCase();

  return {
    song,
    normTitle,
    cleanTitle,
    phoneticTitle,
    titleTokens,
    phoneticTitleTokens,
    titleBigrams: buildBigrams(cleanTitle),
    normArtist,
    phoneticArtist,
    artistTokens,
    normAlbum,
    normGenre,
    normLang,
    isPlayable: Boolean(song.fullPlaybackAvailable),
    isBhakti: song.id.startsWith("bhakti:") || normGenre.includes("devotional"),
  };
}

export function ensureSearchIndex(force = false): void {
  if (force) {
    queryCache.clear();
  }
  const catalog = getAllCatalogSongsSnapshot();
  const bhakti = getAllBhaktiSongsSnapshot();
  const sig = `${catalog.length}:${bhakti.length}`;
  if (!force && sig === indexSignature && indexedSongs.length > 0) return;

  indexSignature = sig;
  const deduped = new Map<string, SongDTO>();

  // Main catalog takes priority when same normalizedKey/id exists, picking playable over metadata-only
  const addPool = (list: SongDTO[]) => {
    for (const s of list) {
      const existing = deduped.get(s.id);
      if (!existing || (!existing.fullPlaybackAvailable && s.fullPlaybackAvailable)) {
        deduped.set(s.id, s);
      }
    }
  };
  addPool(catalog);
  addPool(bhakti);

  const nextIndexed: IndexedSong[] = [];
  const nextInv = new Map<string, number[]>();

  const addToken = (tok: string, idx: number) => {
    if (tok.length < 2) return;
    let bucket = nextInv.get(tok);
    if (!bucket) {
      bucket = [];
      nextInv.set(tok, bucket);
    }
    if (bucket[bucket.length - 1] !== idx) bucket.push(idx);
  };

  let idx = 0;
  for (const s of deduped.values()) {
    const entry = buildIndexedEntry(s);
    nextIndexed.push(entry);

    const allTokens = new Set<string>([
      ...entry.titleTokens,
      ...entry.phoneticTitleTokens,
      ...entry.artistTokens,
      ...entry.normAlbum.split(" ").filter(Boolean),
      ...entry.normGenre.split(" ").filter(Boolean),
    ]);
    for (const tok of allTokens) {
      addToken(tok, idx);
      if (tok.length >= 3) addToken(tok.slice(0, 3), idx);
    }
    idx += 1;
  }

  indexedSongs = nextIndexed;
  tokenInvertedIndex = nextInv;
}

// ---- Stage 2 & 3 Scoring Function ----

function scoreSongMatch(
  entry: IndexedSong,
  qClean: string,
  qPhonetic: string,
  qTokens: string[],
  qPhoneticTokens: string[],
  qBigrams: Set<string>,
  targetLanguage: string,
  langConfidence: number,
  eraRange: [number, number] | null = null,
  aliasExtraTokens: string[] = []
): { score: number; tier: number } {
  if (!qClean) return { score: entry.isPlayable ? 50 : 10, tier: 6 };

  let score = 0;
  let tier = 7;

  // Tier 1: Exact normalized title match
  if (entry.cleanTitle === qClean || entry.normTitle === qClean) {
    score = 1400;
    tier = 1;
  } else if (entry.phoneticTitle === qPhonetic && qPhonetic.length >= 4) {
    score = 1280;
    tier = 1;
  }

  // Combined title + artist exact check (Tier 2: e.g. "tum hi ho arijit")
  const artistMatchedAll =
    qTokens.length >= 2 &&
    qTokens.some((t) => entry.artistTokens.includes(t)) &&
    qTokens.some((t) => entry.titleTokens.includes(t));

  if (tier > 2) {
    if (
      entry.cleanTitle &&
      qClean.startsWith(entry.cleanTitle) &&
      entry.cleanTitle.length >= 4 &&
      entry.artistTokens.some((a) => qClean.includes(a))
    ) {
      score = 1120;
      tier = 2;
    } else if (
      entry.cleanTitle &&
      entry.cleanTitle.startsWith(qClean) &&
      qClean.length >= 3
    ) {
      const lenRatio = qClean.length / Math.max(1, entry.cleanTitle.length);
      score = Math.round(920 + lenRatio * 120);
      tier = 3;
    } else if (entry.cleanTitle.includes(qClean) && qClean.length >= 4) {
      score = 840;
      tier = 3;
    }
  }

  // Token overlap + phonetic token overlap + typo tolerance
  let titleHits = 0;
  let phoneticTitleHits = 0;
  let artistHits = 0;
  let albumHits = 0;
  let genreHits = 0;
  let fuzzyTitleHits = 0;

  for (let i = 0; i < qTokens.length; i++) {
    const qt = qTokens[i];
    const qpt = qPhoneticTokens[i] || qt;

    if (entry.titleTokens.includes(qt)) {
      titleHits += 1;
    } else if (entry.titleTokens.some((tt) => tt.startsWith(qt) && qt.length >= 3)) {
      titleHits += 0.85;
    } else if (entry.phoneticTitleTokens.includes(qpt)) {
      phoneticTitleHits += 1;
    } else if (qt.length >= 4) {
      const maxEdits = qt.length >= 7 ? 2 : 1;
      let bestDist = maxEdits + 1;
      for (const tt of entry.titleTokens) {
        const d = damerauLevenshtein(qt, tt, maxEdits);
        if (d < bestDist) bestDist = d;
      }
      if (bestDist <= maxEdits) {
        fuzzyTitleHits += bestDist === 1 ? 0.8 : 0.6;
      }
    }

    if (entry.artistTokens.includes(qt) || entry.normArtist.includes(qt) || entry.phoneticArtist.includes(qpt)) {
      artistHits += 1;
    } else if (qt.length >= 4) {
      const maxEdits = qt.length >= 7 ? 2 : 1;
      if (entry.artistTokens.some((at) => damerauLevenshtein(qt, at, maxEdits) <= maxEdits)) {
        artistHits += 0.7;
      }
    }

    if (entry.normAlbum.includes(qt)) albumHits += 1;
    if (entry.normGenre.includes(qt)) genreHits += 1;
  }

  if (aliasExtraTokens.length > 0 && artistHits === 0) {
    const aliasMatchedCount = aliasExtraTokens.filter((at) => entry.artistTokens.includes(at)).length;
    if (aliasMatchedCount > 0) {
      artistHits += Math.min(qTokens.length, aliasMatchedCount * 0.75);
    }
  }

  const tokenCount = Math.max(1, qTokens.length);
  const titleRatio = (titleHits + phoneticTitleHits * 0.92 + fuzzyTitleHits * 0.95) / tokenCount;
  const fullArtistMatch =
    entry.normArtist === qClean ||
    (qPhonetic.length >= 4 && entry.phoneticArtist === qPhonetic) ||
    (tokenCount >= 2 && artistHits >= tokenCount) ||
    (aliasExtraTokens.length > 0 &&
      aliasExtraTokens.every((at) => entry.artistTokens.includes(at)));

  if (tier > 3 && titleRatio >= 0.85) {
    const base = artistMatchedAll ? 960 : phoneticTitleHits > 0 && titleHits === 0 ? 680 : 780;
    score = Math.max(score, Math.round(base + titleRatio * 100));
    tier = Math.min(tier, artistMatchedAll ? 2 : phoneticTitleHits > 0 && titleHits === 0 ? 4 : 3);
  } else if (fullArtistMatch) {
    score = Math.max(score, entry.normArtist === qClean ? 1080 : 980);
    tier = Math.min(tier, 2);
  } else if (
    tier > 4 &&
    (titleRatio >= 0.5 ||
      (tokenCount === 1 && (phoneticTitleHits > 0 || fuzzyTitleHits >= 0.6)))
  ) {
    const dice = diceSimilarity(qBigrams, entry.titleBigrams);
    score = Math.max(score, Math.round(520 + titleRatio * 240 + dice * 140));
    tier = Math.min(tier, 4);
  }

  // Exact artist / album / genre tiers
  if (tier > 5) {
    if (entry.normArtist === qClean) {
      score = Math.max(score, 960);
      tier = 3;
    } else if (artistHits > 0) {
      score = Math.max(score, Math.round(320 + (artistHits / tokenCount) * 240 + titleHits * 90));
      tier = 5;
    } else if (albumHits > 0) {
      score = Math.max(score, Math.round(230 + (albumHits / tokenCount) * 120));
      tier = 5;
    } else if (genreHits > 0) {
      score = Math.max(score, Math.round(130 + (genreHits / tokenCount) * 80));
      tier = 6;
    } else {
      const dice = diceSimilarity(qBigrams, entry.titleBigrams);
      if (dice >= 0.58) {
        score = Math.round(350 + dice * 200);
        tier = 4;
      }
    }
  } else {
    if (artistHits > 0) score += Math.round((artistHits / tokenCount) * 90);
    if (albumHits > 0) score += 35;
  }

  if (score <= 0) return { score: 0, tier: 9 };

  // Era / Decade alignment when query asks for 80s, 90s, 2000s, retro, classic, etc.
  const songYear = Number(entry.song.releaseYear || 0);
  if (eraRange) {
    const [minY, maxY] = eraRange;
    const inEraYear = songYear >= minY && songYear <= maxY;
    const eraTextHint =
      (minY === 1990 && /\b(90s|1990)\b/i.test(`${entry.normGenre} ${entry.normAlbum}`)) ||
      (maxY <= 1999 && /\b(retro|classic)\b/i.test(`${entry.normGenre} ${entry.normAlbum}`));
    if (inEraYear || eraTextHint) {
      score += 220;
    } else if (songYear > 0 && tier >= 3) {
      score -= 140;
    }
  }

  // Stage 3: Language Relevance Alignment
  if (targetLanguage && targetLanguage !== "all" && targetLanguage !== "auto") {
    const targetLower = targetLanguage.toLowerCase();
    const isMatch =
      entry.normLang.includes(targetLower) ||
      (targetLower === "devotional" && entry.isBhakti) ||
      (targetLower === "hindi" && (entry.normLang === "hindi" || entry.isBhakti));

    if (isMatch) {
      score += Math.round(160 * Math.max(0.6, langConfidence));
    } else if (tier >= 3) {
      score -= Math.round(240 * Math.max(0.5, langConfidence));
    }
  }

  // Gentle playability + recency tie-breaker (never overrides relevance tiers!)
  if (entry.isPlayable) score += 28;
  if (!eraRange && songYear >= 2022) score += 10;

  return { score, tier };
}

function findMatchingPlaylists(qClean: string, languageFilter: string): FeaturedPlaylistItem[] {
  const bhaktiCats = getBhaktiCategories().slice(0, 6).map((c) => ({
    id: `bhakti-${c.slug}`,
    slug: `bhajan-collection/category/${c.slug}`,
    title: c.title,
    subtitle: c.subtitle,
    coverUrl: c.coverImage,
    categoryTag: "Devotional",
    trackCount: c.trackCount,
  }));
  const bhaktiExps = getBhaktiExperiencesList().slice(0, 4).map((e) => ({
    id: `bhakti-exp-${e.slug}`,
    slug: `bhajan-collection/experience/${e.slug}`,
    title: e.title,
    subtitle: e.subtitle,
    coverUrl: e.coverImage,
    categoryTag: "Devotional",
    trackCount: e.tracks.length,
  }));

  const pool = [...BUILTIN_PLAYLISTS, ...bhaktiCats, ...bhaktiExps];
  if (!qClean) {
    if (languageFilter && languageFilter !== "all" && languageFilter !== "auto") {
      const l = languageFilter.toLowerCase();
      return pool.filter((p) => p.categoryTag.toLowerCase().includes(l) || p.title.toLowerCase().includes(l)).slice(0, 8);
    }
    return BUILTIN_PLAYLISTS;
  }

  const tokens = qClean.split(" ").filter(Boolean);
  return pool
    .map((pl) => {
      const hay = normalizeQueryText(`${pl.title} ${pl.subtitle} ${pl.categoryTag}`, false);
      let s = 0;
      if (hay === qClean) s += 100;
      else if (hay.includes(qClean)) s += 60;
      for (const t of tokens) if (hay.includes(t)) s += 20;
      return { pl, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 8)
    .map((x) => x.pl);
}

function deriveUniqueArtists(songs: SongDTO[], qClean: string, limit = 10): ArtistDTO[] {
  const map = new Map<string, ArtistDTO & { score: number }>();
  for (const s of songs) {
    const names = (s.singers && s.singers.length > 0 ? s.singers : [s.singer || s.artist.split(",")[0] || s.artist])
      .map((n) => n.trim())
      .filter(Boolean);
    for (const rawName of names.slice(0, 2)) {
      const name = canonicalizeArtistName(rawName) || rawName;
      if (isNonArtistCreditName(name)) continue;
      const slug = slugifyArtistName(name);
      const normName = normalizeQueryText(name, false);
      let bonus = s.fullPlaybackAvailable ? 2 : 1;
      if (qClean && normName === qClean) bonus += 100;
      else if (qClean && normName.includes(qClean)) bonus += 40;
      const existing = map.get(slug);
      if (existing) {
        existing.trackCount = (existing.trackCount || 1) + 1;
        existing.score += bonus;
      } else {
        const portrait = getVerifiedArtistPortrait(name);
        map.set(slug, {
          id: `artist:${slug}`,
          name,
          normalizedName: normName,
          genre: s.genre,
          coverUrl: portrait.profileImage,
          profileImage: portrait.profileImage,
          originalImageUrl: portrait.originalImageUrl,
          optimizedImageUrl: portrait.optimizedImageUrl,
          imageSource: portrait.imageSource,
          imageAttribution: portrait.imageAttribution,
          imageVerificationStatus: portrait.imageVerificationStatus,
          imageQualityStatus: portrait.imageQualityStatus,
          cropPosition: portrait.cropPosition,
          lastImageVerifiedAt: portrait.lastImageVerifiedAt,
          sampleTrack: s.title,
          trackCount: 1,
          provider: s.provider,
          externalUrl: s.externalUrl,
          score: bonus,
        });
      }
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _score, ...rest }) => rest);
}

function deriveUniqueAlbums(songs: SongDTO[], qClean: string, limit = 8): AlbumDTO[] {
  const map = new Map<string, AlbumDTO & { score: number }>();
  for (const s of songs) {
    const title = (s.album || "").trim();
    if (!title || /^(single|unknown|youtube official release)$/i.test(title)) continue;
    const key = title.toLowerCase();
    const normAlbum = normalizeQueryText(title, true);
    let bonus = 1;
    if (qClean && normAlbum === qClean) bonus += 80;
    else if (qClean && normAlbum.includes(qClean)) bonus += 30;
    const existing = map.get(key);
    if (existing) {
      existing.trackCount += 1;
      existing.score += bonus;
    } else {
      map.set(key, {
        id: s.albumId || `album:${normAlbum.replace(/\s+/g, "-")}`,
        title,
        artist: s.artist,
        coverUrl: s.coverUrl,
        genre: s.genre,
        releaseYear: s.releaseYear,
        trackCount: 1,
        provider: s.provider,
        externalUrl: s.externalUrl,
        score: bonus,
      });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _score, ...rest }) => rest);
}

// ---- Stage 4: Public Smart Search Execution ----

export async function smartSearch(params: SmartSearchParams): Promise<SmartSearchResult> {
  const started = Date.now();
  ensureSearchIndex();

  const rawQ = (params.q || "").trim();
  const genre = (params.genre || "").trim();
  const artist = (params.artist || "").trim();
  const explicitLang = (params.language || "").trim();
  const provider = params.provider || "all";
  const fullOnly = Boolean(params.fullOnly);
  const sort = params.sort || "popular";
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(Math.max(1, Number(params.limit) || 20), 50);
  const country = params.country === "US" ? "US" : "IN";

  const cacheKey = JSON.stringify({ rawQ, genre, artist, explicitLang, provider, fullOnly, sort, page, limit, country });
  const cachedEntry = queryCache.get(cacheKey);
  if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return {
      ...cachedEntry.value,
      cached: true,
      latencyMs: Math.max(1, Date.now() - started),
    };
  }

  const intent = parseSearchIntent(rawQ);
  const qClean = intent.coreClean;
  const qPhonetic = intent.corePhonetic;
  const qTokens = intent.coreTokens;
  const qPhoneticTokens = intent.corePhoneticTokens;
  const qBigrams = buildBigrams(qClean);

  const inferred = inferQueryLanguage(rawQ);
  const effectiveLang =
    explicitLang && explicitLang.toLowerCase() !== "all"
      ? explicitLang
      : inferred.language !== "auto" && inferred.language !== "all"
      ? inferred.language
      : "all";
  const langConfidence = explicitLang && explicitLang.toLowerCase() !== "all" ? 1 : inferred.confidence;

  // Candidate narrowing via inverted index when query is long and no typo fallback needed
  let candidatePool: IndexedSong[] = indexedSongs;
  if (qTokens.length > 0 && !genre && !artist) {
    const candidateIdxSet = new Set<number>();
    for (const tok of [...qTokens, ...qPhoneticTokens, ...intent.aliasExtraTokens]) {
      const exactBucket = tokenInvertedIndex.get(tok);
      if (exactBucket) for (const i of exactBucket) candidateIdxSet.add(i);
      if (tok.length >= 3) {
        const prefBucket = tokenInvertedIndex.get(tok.slice(0, 3));
        if (prefBucket) for (const i of prefBucket) candidateIdxSet.add(i);
      }
    }
    if (candidateIdxSet.size >= 12) {
      candidatePool = Array.from(candidateIdxSet, (i) => indexedSongs[i]);
    }
  }

  // Score local catalog + Bhakti candidates
  const localMatches: Array<{ song: SongDTO; score: number; tier: number }> = [];
  const genreLower = genre.toLowerCase();
  const artistLower = normalizeQueryText(artist, false);

  const applyFilters = (pool: IndexedSong[]) => {
    const out: Array<{ song: SongDTO; score: number; tier: number }> = [];
    for (const entry of pool) {
      if (provider !== "all" && entry.song.provider !== provider) continue;
      if (fullOnly && !entry.isPlayable) continue;
      if (genreLower && genreLower !== "all" && genreLower !== "trending") {
        const gMatch =
          entry.normGenre.includes(genreLower) ||
          (genreLower === "bhajans" && entry.isBhakti) ||
          (genreLower === "hindi" && entry.normLang === "hindi") ||
          (genreLower === "english" && entry.normLang === "english") ||
          (genreLower === "hollywood" && entry.normLang === "english");
        if (!gMatch) continue;
      }
      if (explicitLang && explicitLang.toLowerCase() !== "all") {
        const el = explicitLang.toLowerCase();
        const lMatch =
          entry.normLang.includes(el) ||
          (el === "devotional" && entry.isBhakti) ||
          (el === "bhakti" && entry.isBhakti);
        if (!lMatch) continue;
      }
      if (artistLower && !entry.normArtist.includes(artistLower)) continue;

      const { score, tier } = scoreSongMatch(
        entry,
        qClean,
        qPhonetic,
        qTokens,
        qPhoneticTokens,
        qBigrams,
        effectiveLang,
        langConfidence,
        intent.eraRange,
        intent.aliasExtraTokens
      );
      if (score > 0) out.push({ song: entry.song, score, tier });
    }
    return out;
  };

  localMatches.push(...applyFilters(candidatePool));
  // If inverted narrowing found few matches (e.g. a severe typo at word start like "kesriya" / "ksrya"), scan full memory index (~3800 items takes <4ms)
  if (localMatches.length < 5 && candidatePool !== indexedSongs) {
    localMatches.length = 0;
    localMatches.push(...applyFilters(indexedSongs));
  }

  // Fallback / automatic catalog expansion from live providers when:
  // - user asks for a specific external provider (jamendo/spotify/itunes), OR
  // - inferred language is English / Hollywood and strong local matches < 6, OR
  // - relevant local matches are scarce (< 4) or playable full matches < 2
  const strongLocalCount = localMatches.filter((m) =>
    qTokens.length >= 2 ? m.tier <= 3 && m.score >= 700 : m.tier <= 4 && m.score >= 520
  ).length;
  const fullLocalCount = localMatches.filter((m) => m.song.fullPlaybackAvailable).length;
  const needsExternalFallback =
    provider === "jamendo" ||
    provider === "spotify" ||
    provider === "itunes" ||
    provider === "youtube" ||
    (effectiveLang.toLowerCase() === "english" && strongLocalCount < 6) ||
    (Boolean(qClean) && (strongLocalCount < 4 || (fullOnly && fullLocalCount < 2)) && page === 1);

  const providersUsed = new Set<ProviderId>();
  let externalHasMore = false;

  if (needsExternalFallback && (rawQ || genre || artist)) {
    const externalQuery = qClean || transliterateToRoman(rawQ) || genre || artist;
    const live = await searchCatalogue({
      query: externalQuery,
      genre: genre || undefined,
      artist: artist || undefined,
      page,
      limit: Math.min(24, limit),
      provider,
      country: effectiveLang === "English" ? "US" : country,
    }).catch(() => null);

    let collectedLiveSongs: SongDTO[] = live?.songs ? [...live.songs] : [];
    if (live) {
      for (const p of live.providersUsed) providersUsed.add(p);
      externalHasMore = live.hasMore;
    }

    // If full-length matches are still missing after catalog search, query official YouTube provider when available
    const yt = getYouTubeProvider();
    if (
      yt.isConfigured() &&
      (provider === "youtube" || provider === "all") &&
      (fullOnly || collectedLiveSongs.filter((s) => s.fullPlaybackAvailable).length === 0) &&
      (externalQuery || artist)
    ) {
      try {
        const ytRes = await yt.search({
          query: externalQuery,
          artist: artist || undefined,
          genre: genre || undefined,
          limit: 8,
        });
        if (ytRes.songs.length > 0) {
          providersUsed.add("youtube");
          collectedLiveSongs = [...ytRes.songs, ...collectedLiveSongs];
        }
      } catch {
        // Quota/network guard: continue safely with remaining external songs
      }
    }

    if (collectedLiveSongs.length > 0) {
      const normalizedLive = collectedLiveSongs
        .filter((s) => !/\b(kidz\s*bop|karaoke|lullaby|tribute|in\s+the\s+style\s+of|piano\s+cover)\b/i.test(`${s.title} ${s.artist}`))
        .filter((s) =>
          classifyMusicContent({
            id: s.id,
            title: s.title,
            artist: s.artist,
            singer: s.singer,
            album: s.album,
            genre: s.genre,
            language: s.language,
            duration: s.duration,
            durationMs: s.durationMs,
            officialLabel: s.officialLabel,
            provider: s.provider,
            playbackType: s.playbackType,
          }).allowed
        )
        .map((s) => ({
          ...s,
          language: s.language || (effectiveLang !== "all" ? effectiveLang : "English"),
        }));

      const ingested = ingestSongsIntoCatalog(normalizedLive);
      if (isDatabaseConfigured() && isDatabaseReady() && ingested.acceptedSongs.length > 0) {
        void upsertSongs(ingested.acceptedSongs);
      }
      if (ingested.inserted > 0 || ingested.upgraded > 0) {
        ensureSearchIndex(true);
      }

      const seenIds = new Set(localMatches.map((m) => m.song.id));
      for (let i = 0; i < normalizedLive.length; i++) {
        const s = normalizedLive[i];
        if (!isSongPubliclyReleased(s)) continue;
        if (seenIds.has(s.id)) continue;
        if (fullOnly && !s.fullPlaybackAvailable) continue;
        seenIds.add(s.id);
        const entry = buildIndexedEntry(s);
        const { score, tier } = scoreSongMatch(
          entry,
          qClean,
          qPhonetic,
          qTokens,
          qPhoneticTokens,
          qBigrams,
          effectiveLang,
          langConfidence,
          intent.eraRange,
          intent.aliasExtraTokens
        );
        if (score > 0 || !qClean) {
          const orderTieBreaker = Math.max(0, 12 - i);
          localMatches.push({
            song: s,
            score: Math.max(score, 260) + orderTieBreaker,
            tier: Math.min(tier, 5),
          });
        }
      }
    }
  }

  // Deduplicate by normalizedKey unless versions are genuinely distinct (Live / Acoustic / Reprise / Unplugged / Lofi)
  const seenDedup = new Map<string, { song: SongDTO; score: number; tier: number }>();
  const variantTag = (title: string): string => {
    const m = title.match(/\b(live|acoustic|reprise|unplugged|lofi|lo-fi|instrumental|remix)\b/i);
    return m ? m[1].toLowerCase() : "";
  };

  // Sort before deduplication so exact/best playable match wins
  localMatches.sort((a, b) => {
    if (sort === "newest") {
      return (b.song.releaseDate || "").localeCompare(a.song.releaseDate || "") || b.score - a.score;
    }
    if (sort === "oldest") {
      return (a.song.releaseDate || "9999").localeCompare(b.song.releaseDate || "9999") || b.score - a.score;
    }
    if (sort === "title") {
      return a.song.title.localeCompare(b.song.title);
    }
    if (sort === "duration") {
      return b.song.duration - a.song.duration;
    }
    return a.tier - b.tier || b.score - a.score;
  });

  const dedupedSongs: SongDTO[] = [];
  for (const item of localMatches) {
    const baseKey = `${canonicalPhonetic(item.song.title)}::${canonicalPhonetic(item.song.singer || item.song.artist.split(",")[0] || "")}::${variantTag(item.song.title)}`;
    if (!seenDedup.has(baseKey)) {
      seenDedup.set(baseKey, item);
      dedupedSongs.push(item.song);
      providersUsed.add(item.song.provider);
    }
  }

  const total = dedupedSongs.length;
  const offset = (page - 1) * limit;
  const pagedSongs = dedupedSongs.slice(offset, offset + limit);

  const matchedPlaylists = findMatchingPlaylists(qClean, effectiveLang);
  const matchedCategories = qClean
    ? DISCOVERY_CATEGORIES.filter((c) => {
        const hay = normalizeQueryText(`${c.label} ${c.description}`, false);
        return hay.includes(qClean) || qTokens.some((t) => hay.includes(t));
      }).slice(0, 6)
    : [];

  const result: SmartSearchResult = {
    songs: pagedSongs,
    albums: deriveUniqueAlbums(dedupedSongs, qClean, 8),
    artists: deriveUniqueArtists(dedupedSongs, qClean, 10),
    playlists: matchedPlaylists,
    categories: matchedCategories,
    inferredLanguage: inferred.language,
    effectiveLanguageFilter: effectiveLang,
    latencyMs: Math.max(1, Date.now() - started),
    cached: false,
    page,
    limit,
    total,
    hasMore: offset + pagedSongs.length < total || externalHasMore,
    providersUsed: Array.from(providersUsed),
  };

  if (queryCache.size >= QUERY_CACHE_MAX) {
    const oldestKey = queryCache.keys().next().value;
    if (oldestKey) queryCache.delete(oldestKey);
  }
  queryCache.set(cacheKey, { expiresAt: Date.now() + QUERY_CACHE_TTL_MS, value: result });
  return result;
}

export function getInstantSearchSuggestions(q: string, language = "all", limit = 8): {
  suggestions: SearchSuggestItem[];
  latencyMs: number;
} {
  const started = Date.now();
  ensureSearchIndex();

  const raw = q.trim();
  if (!raw) return { suggestions: [], latencyMs: 1 };

  const intent = parseSearchIntent(raw);
  const qClean = intent.coreClean;
  const qPhonetic = intent.corePhonetic;
  const qTokens = intent.coreTokens;
  const qPhoneticTokens = intent.corePhoneticTokens;
  const qBigrams = buildBigrams(qClean);
  const inferred = inferQueryLanguage(raw);
  const effectiveLang = language !== "all" ? language : inferred.language;
  const langConf = language !== "all" ? 1 : inferred.confidence;

  const scored: Array<{ entry: IndexedSong; score: number; tier: number }> = [];
  for (const entry of indexedSongs) {
    const { score, tier } = scoreSongMatch(
      entry,
      qClean,
      qPhonetic,
      qTokens,
      qPhoneticTokens,
      qBigrams,
      effectiveLang,
      langConf,
      intent.eraRange,
      intent.aliasExtraTokens
    );
    if (score >= 220) scored.push({ entry, score, tier });
  }
  scored.sort((a, b) => a.tier - b.tier || b.score - a.score);

  const suggestions: SearchSuggestItem[] = [];
  const seenKeys = new Set<string>();

  // Top matching songs
  for (const item of scored) {
    if (suggestions.length >= Math.min(5, limit)) break;
    const key = `${canonicalPhonetic(item.entry.song.title)}::${canonicalPhonetic(item.entry.song.artist.split(",")[0] || "")}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    suggestions.push({
      id: item.entry.song.id,
      kind: "song",
      title: item.entry.song.title,
      subtitle: `${item.entry.song.artist}${item.entry.song.album ? ` · ${item.entry.song.album}` : ""}`,
      coverUrl: item.entry.song.coverUrl,
      song: item.entry.song,
    });
  }

  // Top matching artists
  const topArtists = deriveUniqueArtists(
    scored.slice(0, 30).map((s) => s.entry.song),
    qClean,
    2
  );
  for (const a of topArtists) {
    if (suggestions.length >= limit) break;
    suggestions.push({
      id: a.id,
      kind: "artist",
      title: a.name,
      subtitle: `Singer · ${a.genre}`,
      coverUrl: a.profileImage || a.coverUrl || "",
      profileImage: a.profileImage || "",
      imageVerificationStatus: a.imageVerificationStatus || "image_pending",
      cropPosition: a.cropPosition,
      targetUrl: `/search?artist=${encodeURIComponent(a.name)}`,
    });
  }

  // Matching playlists
  const playlists = findMatchingPlaylists(qClean, effectiveLang).slice(0, 2);
  for (const pl of playlists) {
    if (suggestions.length >= limit) break;
    suggestions.push({
      id: pl.id,
      kind: "playlist",
      title: pl.title,
      subtitle: `Playlist · ${pl.categoryTag}`,
      coverUrl: pl.coverUrl,
      targetUrl: `/playlists/${pl.slug}`,
    });
  }

  return {
    suggestions: suggestions.slice(0, limit),
    latencyMs: Math.max(1, Date.now() - started),
  };
}

export function getPersonalizedExploreRecommendations(params: {
  recentlyPlayed?: Array<Partial<SongDTO>>;
  likedSongs?: Array<Partial<SongDTO>>;
  preferredLanguage?: string;
  limit?: number;
}): {
  songs: SongDTO[];
  basisSummary: string;
} {
  ensureSearchIndex();
  const limit = Math.min(Math.max(4, Number(params.limit) || 12), 30);

  const history = [...(params.likedSongs || []), ...(params.recentlyPlayed || [])];
  if (history.length === 0 && (!params.preferredLanguage || params.preferredLanguage === "all")) {
    return { songs: [], basisSummary: "" };
  }

  const playedIds = new Set(history.map((s) => s.id).filter(Boolean));
  const artistWeights = new Map<string, number>();
  const genreWeights = new Map<string, number>();
  const langWeights = new Map<string, number>();

  for (const h of history) {
    const isLiked = (params.likedSongs || []).some((l) => l.id === h.id);
    const w = isLiked ? 3 : 1.5;
    if (h.artist) {
      for (const a of h.artist.split(/[,&]/)) {
        const clean = normalizeQueryText(a, false);
        if (clean) artistWeights.set(clean, (artistWeights.get(clean) || 0) + w);
      }
    }
    if (h.genre) {
      const g = h.genre.toLowerCase();
      genreWeights.set(g, (genreWeights.get(g) || 0) + w);
    }
    if (h.language) {
      const l = h.language.toLowerCase();
      langWeights.set(l, (langWeights.get(l) || 0) + w);
    }
  }

  if (params.preferredLanguage && params.preferredLanguage !== "all") {
    const pl = params.preferredLanguage.toLowerCase();
    langWeights.set(pl, (langWeights.get(pl) || 0) + 5);
  }

  const scored: Array<{ song: SongDTO; score: number }> = [];
  for (const entry of indexedSongs) {
    if (!entry.isPlayable) continue;
    if (playedIds.has(entry.song.id)) continue;

    let s = 0;
    for (const [ak, aw] of artistWeights) {
      if (entry.normArtist.includes(ak)) s += aw * 25;
    }
    for (const [gk, gw] of genreWeights) {
      if (entry.normGenre.includes(gk)) s += gw * 14;
    }
    for (const [lk, lw] of langWeights) {
      if (entry.normLang.includes(lk)) s += lw * 10;
    }
    if (s > 0) {
      const yr = Number(entry.song.releaseYear || 2000);
      if (yr >= 2020) s += 8;
      scored.push({ song: entry.song, score: s });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  // Enforce singer diversity
  const picked: SongDTO[] = [];
  const artistCounts = new Map<string, number>();
  for (const item of scored) {
    if (picked.length >= limit) break;
    const primary = (item.song.singer || item.song.artist.split(",")[0] || "").toLowerCase().trim();
    if ((artistCounts.get(primary) || 0) >= 2) continue;
    artistCounts.set(primary, (artistCounts.get(primary) || 0) + 1);
    picked.push(item.song);
  }

  const topArtist = Array.from(artistWeights.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  const topGenre = Array.from(genreWeights.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  const basisParts = [
    topArtist ? topArtist.replace(/\b\w/g, (m) => m.toUpperCase()) : "",
    topGenre ? topGenre.replace(/\b\w/g, (m) => m.toUpperCase()) : "",
  ].filter(Boolean);

  return {
    songs: picked,
    basisSummary: basisParts.length > 0 ? `Based on ${basisParts.join(" · ")}` : "Picked for your listening history",
  };
}
