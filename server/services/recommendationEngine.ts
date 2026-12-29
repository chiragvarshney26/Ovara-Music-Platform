import { getPool, isDatabaseReady, mapDbRowToSong } from "../db/index.ts";
import { searchCatalogue } from "../providers/providerRegistry.ts";
import type { SongDTO } from "../providers/types.ts";
import { buildNormalizedKey, getAllCatalogSongsSnapshot } from "./catalogImporter.ts";
import { classifyMusicContent } from "./musicContentVerifier.ts";

export interface RecommendationWeights {
  sameSinger: number;
  sameDecade: number;
  sameGenreMood: number;
  similarBpmEnergy: number;
  similarArtists: number;
}

export const DEFAULT_RECOMMENDATION_WEIGHTS: RecommendationWeights = {
  sameSinger: 0.3,
  sameDecade: 0.25,
  sameGenreMood: 0.2,
  similarBpmEnergy: 0.15,
  similarArtists: 0.1,
};

export type MusicalEra = "Retro" | "1990s" | "2000s" | "2010s" | "2020s" | "unknown";
export type EnergyTier = "high" | "medium" | "calm" | "unknown";

export interface TrackContextProfile {
  primarySinger: string;
  secondaryArtists: string[];
  allArtists: string[];
  releaseYear: string;
  decade: number | null;
  musicalEra: MusicalEra;
  genre: string;
  subgenres: string[];
  moodTags: string[];
  energyTier: EnergyTier;
  bpm: number | null;
  language: string;
  album: string;
  cleanTitle: string;
  isBollywoodHindi: boolean;
}

interface IndexedSong {
  song: SongDTO;
  normId: string;
  normKey: string;
  profile: TrackContextProfile;
}

export interface SmartNextInput {
  currentTrack: Partial<SongDTO> & { title: string; artist?: string; genre?: string };
  mode?: string;
  moodPrompt?: string;
  excludeIds?: string[];
  excludeTitles?: string[];
  recentlyPlayedIds?: string[];
  limit?: number;
  offset?: number;
  maxPerPrimarySinger?: number;
  modeInfluence?: number;
  weights?: Partial<RecommendationWeights>;
  phase?: string;
  selectedArtists?: string[];
  strictArtistsOnly?: boolean;
  retroDecade?: string;
  skippedTracks?: Array<{
    id?: string;
    artist?: string;
    genre?: string;
    releaseYear?: string;
  }>;
}

export interface SmartNextResult {
  suggestions: SongDTO[];
  totalCandidates: number;
  hasMore: boolean;
  cached: boolean;
  latencyMs: number;
  backend: "memory-indexed" | "postgresql+memory";
  context: {
    primarySinger: string;
    secondaryArtists: string[];
    releaseYear: string;
    musicalEra: MusicalEra;
    genre: string;
    mood: string;
    energyTier: EnergyTier;
    bpm: number | "unknown";
    language: string;
    mode: string;
  };
  weightsUsed: RecommendationWeights;
}

export interface ContextMixInput {
  mode: string;
  mood?: string;
  currentTrack?: Partial<SongDTO> & { title?: string; artist?: string };
  excludeIds?: string[];
  excludeTitles?: string[];
  trackCount?: number;
  weights?: Partial<RecommendationWeights>;
}

export interface ContextMixResult {
  mode: string;
  title: string;
  summary: string;
  energyArc: string;
  generatedAt: string;
  tracks: SongDTO[];
  latencyMs: number;
}

const ARTIST_ALIAS_MAP: Record<string, string> = {
  "shreya ghosal": "shreya ghoshal",
  "k k": "kk",
  "k.k": "kk",
  "a r rahman": "ar rahman",
  "a. r. rahman": "ar rahman",
  "a.r rahman": "ar rahman",
  "r d burman": "rd burman",
  "r. d. burman": "rd burman",
  "s d burman": "sd burman",
  "s. d. burman": "sd burman",
  "nadeem-shravan": "nadeem shravan",
  "nadeem - shravan": "nadeem shravan",
  "vishal-shekhar": "vishal shekhar",
  "vishal & shekhar": "vishal shekhar",
  "vishal-sheykhar": "vishal shekhar",
  "vishal & sheykhar": "vishal shekhar",
  "sachet-parampara": "sachet parampara",
  "shankar-ehsaan-loy": "shankar ehsaan loy",
  "laxmikant-pyarelal": "laxmikant pyarelal",
  "jatin-lalit": "jatin lalit",
  "anand-milind": "anand milind",
  "salim-sulaiman": "salim sulaiman",
  "ajay-atul": "ajay atul",
  "meet bros": "meet bros",
  "harrdy sandhu": "hardy sandhu",
  "mohammad rafi": "mohammed rafi",
  "mohd rafi": "mohammed rafi",
  "md rafi": "mohammed rafi",
};

const CLUSTER_DEFINITIONS: Record<string, string[]> = {
  nineties_playback: [
    "kumar sanu",
    "udit narayan",
    "alka yagnik",
    "abhijeet",
    "abhijeet bhattacharya",
    "kavita krishnamurthy",
    "sadhana sargam",
    "nadeem shravan",
    "jatin lalit",
    "anu malik",
    "vinod rathod",
    "sapna mukherjee",
    "poornima",
    "babul supriyo",
    "sonu nigam",
    "anuradha paudwal",
    "sameer",
    "sp balasubrahmanyam",
  ],
  retro_classics: [
    "kishore kumar",
    "mohammed rafi",
    "mukesh",
    "lata mangeshkar",
    "asha bhosle",
    "manna dey",
    "hemant kumar",
    "geeta dutt",
    "talat mahmood",
    "rd burman",
    "sd burman",
    "laxmikant pyarelal",
    "kalyanji anandji",
    "bappi lahiri",
    "jagjit singh",
    "mahendra kapoor",
    "shailendra",
  ],
  contemporary_romantic: [
    "arijit singh",
    "shreya ghoshal",
    "atif aslam",
    "kk",
    "mohit chauhan",
    "armaan malik",
    "jubin nautiyal",
    "vishal mishra",
    "darshan raval",
    "mithoon",
    "pritam",
    "sachet parampara",
    "tulsi kumar",
    "palak muchhal",
    "rahat fateh ali khan",
    "sonu nigam",
    "shaan",
    "javed ali",
    "ankit tiwari",
    "b praak",
    "stepin ben",
    "stebin ben",
    "shafqat amanat ali",
    "asees kaur",
    "neeti mohan",
  ],
  party_dance_punjabi: [
    "badshah",
    "yo yo honey singh",
    "honey singh",
    "diljit dosanjh",
    "neha kakkar",
    "mika singh",
    "guru randhawa",
    "sunidhi chauhan",
    "sukhwinder singh",
    "vishal shekhar",
    "vishal dadlani",
    "shekhar ravjiani",
    "benny dayal",
    "hardy sandhu",
    "karan aujla",
    "ap dhillon",
    "himesh reshammiya",
    "tony kakkar",
    "raftaar",
    "tanishk bagchi",
    "daler mehndi",
    "jasmine sandlas",
    "sidhu moose wala",
    "shubh",
  ],
  devotional_bhajan: [
    "anup jalota",
    "hariharan",
    "gulshan kumar",
    "lakhbir singh lakkha",
    "anuradha paudwal",
    "shankar mahadevan",
    "hansraj raghuwanshi",
    "jubin nautiyal",
    "pandit jasraj",
    "suresh wadkar",
    "maithili thakur",
    "kailash kher",
    "t series bhakti sagar",
  ],
  indie_soul: [
    "amit trivedi",
    "ar rahman",
    "prateek kuhad",
    "anuv jain",
    "jasleen royal",
    "lucky ali",
    "rekha bhardwaj",
    "vishal bhardwaj",
    "kailash kher",
    "papon",
    "ritviz",
    "shilpa rao",
    "jonita gandhi",
  ],
};

const ARTIST_TO_CLUSTERS = new Map<string, Set<string>>();
for (const [cluster, members] of Object.entries(CLUSTER_DEFINITIONS)) {
  for (const raw of members) {
    const norm = raw.toLowerCase();
    const set = ARTIST_TO_CLUSTERS.get(norm) || new Set<string>();
    set.add(cluster);
    ARTIST_TO_CLUSTERS.set(norm, set);
  }
}

const NINETIES_SINGERS = new Set(CLUSTER_DEFINITIONS.nineties_playback);
const RETRO_SINGERS = new Set(CLUSTER_DEFINITIONS.retro_classics);
const ROMANTIC_SINGERS = new Set(CLUSTER_DEFINITIONS.contemporary_romantic);
const PARTY_SINGERS = new Set(CLUSTER_DEFINITIONS.party_dance_punjabi);
const DEVOTIONAL_SINGERS = new Set(CLUSTER_DEFINITIONS.devotional_bhajan);

export function normalizeArtistName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/&/g, " ")
    .replace(/[._]/g, " ")
    .replace(/\s*-\s*/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ARTIST_ALIAS_MAP[cleaned] || cleaned;
}

export function buildSelectedArtistSet(artists?: string[]): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(artists)) return set;
  for (const raw of artists) {
    const norm = normalizeArtistName(String(raw || ""));
    if (norm && norm !== "unknown") set.add(norm);
  }
  return set;
}

export function matchesSelectedArtists(
  profile: Pick<TrackContextProfile, "primarySinger" | "allArtists">,
  selectedNormSet: Set<string>
): boolean {
  if (selectedNormSet.size === 0) return true;
  if (selectedNormSet.has(profile.primarySinger)) return true;
  for (const art of profile.allArtists) {
    if (selectedNormSet.has(art)) return true;
  }
  for (const sel of selectedNormSet) {
    if (sel.length >= 4 && profile.allArtists.some((a) => a.includes(sel) || sel.includes(a))) {
      return true;
    }
  }
  return false;
}

function splitArtistCredits(artistRaw: string, singersArr?: string[], artistsArr?: string[], singerField?: string): {
  primarySinger: string;
  secondaryArtists: string[];
  allArtists: string[];
} {
  const combined: string[] = [];
  if (singerField?.trim()) combined.push(singerField.trim());
  if (Array.isArray(singersArr)) {
    for (const s of singersArr) if (s?.trim()) combined.push(s.trim());
  }
  if (Array.isArray(artistsArr)) {
    for (const a of artistsArr) if (a?.trim()) combined.push(a.trim());
  }
  if (artistRaw?.trim()) {
    for (const part of artistRaw.split(/[,&/]|\bfeat\.?\b|\bft\.?\b/i)) {
      if (part.trim()) combined.push(part.trim());
    }
  }

  const seen = new Set<string>();
  const uniqueNorms: string[] = [];
  for (const item of combined) {
    const norm = normalizeArtistName(item);
    if (!norm || norm === "unknown" || norm === "unknown artist" || norm === "various artists") continue;
    if (!seen.has(norm)) {
      seen.add(norm);
      uniqueNorms.push(norm);
    }
  }

  return {
    primarySinger: uniqueNorms[0] || "unknown",
    secondaryArtists: uniqueNorms.slice(1, 8),
    allArtists: uniqueNorms.slice(0, 10),
  };
}

export function inferProfile(song: Partial<SongDTO> & { title?: string; artist?: string; genre?: string }): TrackContextProfile {
  const credits = splitArtistCredits(
    song.artist || "",
    Array.isArray(song.singers) ? song.singers : undefined,
    song.artists,
    song.singer
  );

  const rawYearStr = String(song.releaseYear || (song.releaseDate ? song.releaseDate.slice(0, 4) : "")).trim();
  const parsedYear = /^\d{4}$/.test(rawYearStr) ? Number(rawYearStr) : NaN;
  const validYear = Number.isFinite(parsedYear) && parsedYear >= 1940 && parsedYear <= 2030 ? parsedYear : null;
  const releaseYear = validYear ? String(validYear) : "unknown";

  const genreRaw = (song.genre || "Bollywood").trim();
  const genreNorm = genreRaw.toLowerCase();
  const titleLower = (song.title || "").toLowerCase();
  const albumLower = (song.album || "").toLowerCase();
  const combinedText = `${titleLower} ${albumLower} ${genreNorm} ${credits.allArtists.join(" ")}`;

  const has90sCue =
    genreNorm.includes("90s") ||
    /\b(90s|199\d)\b/.test(combinedText) ||
    NINETIES_SINGERS.has(credits.primarySinger);
  const hasRetroCue =
    genreNorm.includes("retro") ||
    genreNorm.includes("classic") ||
    /\b(retro|old classic|evergreen|golden era|19[5-8]\d)\b/.test(combinedText) ||
    RETRO_SINGERS.has(credits.primarySinger);

  let musicalEra: MusicalEra = "unknown";
  let decade: number | null = validYear ? Math.floor(validYear / 10) * 10 : null;

  if (hasRetroCue && (!validYear || validYear < 1995)) {
    musicalEra = "Retro";
    decade = validYear && validYear < 1990 ? Math.floor(validYear / 10) * 10 : 1970;
  } else if (has90sCue && !genreNorm.includes("retro")) {
    musicalEra = "1990s";
    decade = 1990;
  } else if (hasRetroCue) {
    musicalEra = "Retro";
    decade = 1970;
  } else if (validYear !== null) {
    if (validYear < 1990) {
      musicalEra = "Retro";
      decade = Math.floor(validYear / 10) * 10;
    } else if (validYear < 2000) {
      musicalEra = "1990s";
      decade = 1990;
    } else if (validYear < 2010) {
      musicalEra = "2000s";
      decade = 2000;
    } else if (validYear < 2020) {
      musicalEra = "2010s";
      decade = 2010;
    } else {
      musicalEra = "2020s";
      decade = 2020;
    }
  }

  const moodTags = new Set<string>();
  const subgenres = new Set<string>(
    genreNorm
      .split(/[\s/,&-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
  );

  if (genreNorm.includes("party") || genreNorm.includes("dance") || /\b(party|dj|dance|club|nach|bhangra|disco|hookah|wedding|sangeet|item|badtameez|patola|karaoke)\b/.test(combinedText)) {
    moodTags.add("party");
    moodTags.add("dance");
  }
  if (genreNorm.includes("romantic") || /\b(love|ishq|pyaar|pyar|dil|mohabbat|aashiqui|sanam|jaan|tum hi|hum tum|tere|mera|raabta|channa|romantic|duet)\b/.test(combinedText)) {
    moodTags.add("romantic");
  }
  if (genreNorm.includes("sad") || /\b(sad|judai|dard|tanhai|bewafa|aansu|alvida|breakup|heartbreak|tadap|bekhayali|agar tum saath)\b/.test(combinedText)) {
    moodTags.add("sad");
  }
  if (genreNorm.includes("devotional") || genreNorm.includes("bhajan") || /\b(bhajan|aarti|chalisa|mantra|krishna|shiva|ram|hanuman|ganesh|sai|mata|bhakti|devotional|stotra)\b/.test(combinedText)) {
    moodTags.add("devotional");
  }
  if (genreNorm.includes("punjabi") || /\b(punjabi|jatt|yaar|bhangra|gabru|patiala|chitta)\b/.test(combinedText)) {
    moodTags.add("punjabi");
  }
  if (genreNorm.includes("lofi") || genreNorm.includes("chill") || genreNorm.includes("indie") || /\b(lofi|chill|acoustic|unplugged|sufi|indie|ambient|soft)\b/.test(combinedText)) {
    moodTags.add("chill");
  }
  if (musicalEra === "Retro") {
    moodTags.add("retro");
    moodTags.add("classic");
  }
  if (musicalEra === "1990s") {
    moodTags.add("90s");
  }
  if (moodTags.size === 0) {
    if (ROMANTIC_SINGERS.has(credits.primarySinger)) moodTags.add("romantic");
    else if (PARTY_SINGERS.has(credits.primarySinger)) moodTags.add("party");
    else if (DEVOTIONAL_SINGERS.has(credits.primarySinger)) moodTags.add("devotional");
    else moodTags.add("bollywood");
  }

  let energyTier: EnergyTier = "unknown";
  if (moodTags.has("party") || moodTags.has("dance") || genreNorm.includes("edm") || genreNorm.includes("workout")) {
    energyTier = "high";
  } else if (moodTags.has("devotional") || moodTags.has("sad") || moodTags.has("chill") || genreNorm.includes("classical")) {
    energyTier = "calm";
  } else if (moodTags.has("romantic") || moodTags.has("90s") || moodTags.has("retro") || moodTags.has("bollywood") || moodTags.has("punjabi")) {
    energyTier = "medium";
  }

  const bpm = typeof song.bpm === "number" && Number.isFinite(song.bpm) && song.bpm > 30 && song.bpm < 240 ? Math.round(song.bpm) : null;
  const language = (song.language || (genreNorm.includes("punjabi") ? "Punjabi" : genreNorm.includes("english") || genreNorm.includes("hollywood") ? "English" : "Hindi")).trim();
  const isBollywoodHindi =
    /hindi|punjabi/i.test(language) ||
    /bollywood|bhajan|devotional|punjabi|90s|retro|indie hindi|romantic|sad bollywood|party bollywood|dance bollywood/i.test(genreNorm) ||
    credits.allArtists.some((a) => ARTIST_TO_CLUSTERS.has(a));

  return {
    primarySinger: credits.primarySinger,
    secondaryArtists: credits.secondaryArtists,
    allArtists: credits.allArtists,
    releaseYear,
    decade,
    musicalEra,
    genre: genreRaw || "Bollywood",
    subgenres: Array.from(subgenres),
    moodTags: Array.from(moodTags),
    energyTier,
    bpm,
    language,
    album: (song.album || "unknown").trim(),
    cleanTitle: titleLower.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/[^a-z0-9]+/g, " ").trim(),
    isBollywoodHindi,
  };
}

// ---- Precomputed Inverted Indexes ----
interface CatalogIndexes {
  size: number;
  all: IndexedSong[];
  byId: Map<string, IndexedSong>;
  byNormKey: Map<string, IndexedSong>;
  bySinger: Map<string, IndexedSong[]>;
  byEra: Map<string, IndexedSong[]>;
  byGenre: Map<string, IndexedSong[]>;
  byMood: Map<string, IndexedSong[]>;
  byAlbum: Map<string, IndexedSong[]>;
  bollywoodPlayablePool: IndexedSong[];
}

let cachedIndexes: CatalogIndexes | null = null;

function pushBucket(map: Map<string, IndexedSong[]>, key: string, item: IndexedSong): void {
  if (!key || key === "unknown") return;
  const arr = map.get(key);
  if (arr) arr.push(item);
  else map.set(key, [item]);
}

export function invalidateRecommendationCaches(): void {
  cachedIndexes = null;
  recCache.clear();
}

export function warmRecommendationIndexes(): CatalogIndexes {
  const snapshot = getAllCatalogSongsSnapshot();
  if (cachedIndexes && cachedIndexes.size === snapshot.length) {
    return cachedIndexes;
  }

  const all: IndexedSong[] = [];
  const byId = new Map<string, IndexedSong>();
  const byNormKey = new Map<string, IndexedSong>();
  const bySinger = new Map<string, IndexedSong[]>();
  const byEra = new Map<string, IndexedSong[]>();
  const byGenre = new Map<string, IndexedSong[]>();
  const byMood = new Map<string, IndexedSong[]>();
  const byAlbum = new Map<string, IndexedSong[]>();
  const bollywoodPlayablePool: IndexedSong[] = [];

  for (const song of snapshot) {
    const profile = inferProfile(song);
    const normKey = song.normalizedKey || buildNormalizedKey(song.title, song.artist);
    const entry: IndexedSong = {
      song,
      normId: song.id,
      normKey,
      profile,
    };
    all.push(entry);
    byId.set(song.id, entry);
    if (!byNormKey.has(normKey)) byNormKey.set(normKey, entry);

    for (const art of profile.allArtists) {
      pushBucket(bySinger, art, entry);
    }
    pushBucket(byEra, profile.musicalEra, entry);
    pushBucket(byGenre, profile.genre.toLowerCase(), entry);
    for (const sub of profile.subgenres) {
      pushBucket(byGenre, sub, entry);
    }
    for (const mood of profile.moodTags) {
      pushBucket(byMood, mood, entry);
    }
    if (profile.album && profile.album.toLowerCase() !== "single") {
      pushBucket(byAlbum, profile.album.toLowerCase(), entry);
    }
    if (profile.isBollywoodHindi && song.fullPlaybackAvailable) {
      bollywoodPlayablePool.push(entry);
    }
  }

  cachedIndexes = {
    size: snapshot.length,
    all,
    byId,
    byNormKey,
    bySinger,
    byEra,
    byGenre,
    byMood,
    byAlbum,
    bollywoodPlayablePool,
  };
  return cachedIndexes;
}

// ---- Configurable Weights + Recommendation Cache ----
function resolveWeights(override?: Partial<RecommendationWeights>): RecommendationWeights {
  const merged: RecommendationWeights = {
    sameSinger: typeof override?.sameSinger === "number" && override.sameSinger >= 0 ? override.sameSinger : DEFAULT_RECOMMENDATION_WEIGHTS.sameSinger,
    sameDecade: typeof override?.sameDecade === "number" && override.sameDecade >= 0 ? override.sameDecade : DEFAULT_RECOMMENDATION_WEIGHTS.sameDecade,
    sameGenreMood: typeof override?.sameGenreMood === "number" && override.sameGenreMood >= 0 ? override.sameGenreMood : DEFAULT_RECOMMENDATION_WEIGHTS.sameGenreMood,
    similarBpmEnergy: typeof override?.similarBpmEnergy === "number" && override.similarBpmEnergy >= 0 ? override.similarBpmEnergy : DEFAULT_RECOMMENDATION_WEIGHTS.similarBpmEnergy,
    similarArtists: typeof override?.similarArtists === "number" && override.similarArtists >= 0 ? override.similarArtists : DEFAULT_RECOMMENDATION_WEIGHTS.similarArtists,
  };
  const sum =
    merged.sameSinger +
    merged.sameDecade +
    merged.sameGenreMood +
    merged.similarBpmEnergy +
    merged.similarArtists;
  if (sum <= 0) return { ...DEFAULT_RECOMMENDATION_WEIGHTS };
  if (Math.abs(sum - 1) > 0.001) {
    return {
      sameSinger: Number((merged.sameSinger / sum).toFixed(4)),
      sameDecade: Number((merged.sameDecade / sum).toFixed(4)),
      sameGenreMood: Number((merged.sameGenreMood / sum).toFixed(4)),
      similarBpmEnergy: Number((merged.similarBpmEnergy / sum).toFixed(4)),
      similarArtists: Number((merged.similarArtists / sum).toFixed(4)),
    };
  }
  return merged;
}

interface ModePreferences {
  id: string;
  targetMoods: string[];
  targetGenres: string[];
  targetEra?: MusicalEra;
  targetEnergy: EnergyTier;
  preferSingers: string[];
}

function getModePreferences(modeRaw?: string): ModePreferences {
  const m = (modeRaw || "").trim().toLowerCase();
  if (m.includes("romantic")) {
    return {
      id: "Romantic",
      targetMoods: ["romantic", "chill"],
      targetGenres: ["romantic", "bollywood", "90s bollywood"],
      targetEnergy: "medium",
      preferSingers: CLUSTER_DEFINITIONS.contemporary_romantic,
    };
  }
  if (m.includes("retro") || m.includes("classic") || m.includes("old")) {
    return {
      id: "Retro",
      targetMoods: ["retro", "classic", "90s", "romantic"],
      targetGenres: ["retro bollywood", "90s bollywood"],
      targetEra: "Retro",
      targetEnergy: "medium",
      preferSingers: [...CLUSTER_DEFINITIONS.retro_classics, ...CLUSTER_DEFINITIONS.nineties_playback],
    };
  }
  if (m.includes("devotional") || m.includes("bhajan")) {
    return {
      id: "Devotional",
      targetMoods: ["devotional", "chill"],
      targetGenres: ["devotional", "bhajans"],
      targetEnergy: "calm",
      preferSingers: CLUSTER_DEFINITIONS.devotional_bhajan,
    };
  }
  if (m.includes("chill") || m.includes("lofi")) {
    return {
      id: "Chill",
      targetMoods: ["chill", "romantic", "sad"],
      targetGenres: ["indie hindi", "romantic", "sad bollywood", "lofi"],
      targetEnergy: "calm",
      preferSingers: [...CLUSTER_DEFINITIONS.indie_soul, "arijit singh", "atif aslam", "mohit chauhan"],
    };
  }
  if (m.includes("wedding") || m.includes("sangeet")) {
    return {
      id: "Wedding",
      targetMoods: ["party", "dance", "punjabi", "romantic"],
      targetGenres: ["party bollywood", "dance bollywood", "punjabi", "bollywood"],
      targetEnergy: "high",
      preferSingers: CLUSTER_DEFINITIONS.party_dance_punjabi,
    };
  }
  if (m.includes("workout") || m.includes("gym")) {
    return {
      id: "Workout",
      targetMoods: ["party", "dance", "punjabi"],
      targetGenres: ["party bollywood", "dance bollywood", "punjabi"],
      targetEnergy: "high",
      preferSingers: CLUSTER_DEFINITIONS.party_dance_punjabi,
    };
  }
  if (m.includes("party") || m.includes("dance")) {
    return {
      id: "Party",
      targetMoods: ["party", "dance", "punjabi"],
      targetGenres: ["party bollywood", "dance bollywood", "punjabi"],
      targetEnergy: "high",
      preferSingers: CLUSTER_DEFINITIONS.party_dance_punjabi,
    };
  }
  return {
    id: modeRaw || "Smart Flow",
    targetMoods: [],
    targetGenres: [],
    targetEnergy: "unknown",
    preferSingers: [],
  };
}

function getArtistClusters(artist: string): Set<string> {
  return ARTIST_TO_CLUSTERS.get(artist) || new Set<string>();
}

export function shareSimilarityCluster(a: string, b: string): boolean {
  const ca = getArtistClusters(a);
  const cb = getArtistClusters(b);
  if (ca.size === 0 || cb.size === 0) return false;
  for (const c of ca) {
    if (cb.has(c)) return true;
  }
  return false;
}

interface ScoredCandidate {
  entry: IndexedSong;
  score: number;
  reason: string;
  transitionNote: string;
  breakdown: {
    sameSinger: number;
    sameDecade: number;
    sameGenreMood: number;
    similarBpmEnergy: number;
    similarArtists: number;
    modeBonus: number;
  };
}

function seedSongTitleLower(seedProfile: TrackContextProfile, candidate: IndexedSong): boolean {
  const s = seedProfile.cleanTitle;
  const c = candidate.profile.cleanTitle;
  if (!s || !c || s.length < 4 || c.length < 4) return false;
  if (seedProfile.primarySinger !== candidate.profile.primarySinger) return false;
  return s === c || c.startsWith(`${s} `) || s.startsWith(`${c} `);
}

function scoreCandidate(
  seedProfile: TrackContextProfile,
  candidate: IndexedSong,
  weights: RecommendationWeights,
  modePrefs: ModePreferences,
  promptTokens: string[],
  modeInfluence = 1,
  selectedArtistSet: Set<string> = new Set(),
  retroDecade?: string
): ScoredCandidate {
  const p = candidate.profile;

  // 1. Same singer (30%)
  let sameSingerScore = 0;
  if (seedProfile.primarySinger !== "unknown" && p.primarySinger === seedProfile.primarySinger) {
    sameSingerScore = 1.0;
  } else if (
    seedProfile.primarySinger !== "unknown" &&
    p.allArtists.includes(seedProfile.primarySinger)
  ) {
    sameSingerScore = 0.72;
  } else if (
    seedProfile.secondaryArtists.some((a) => p.allArtists.includes(a))
  ) {
    sameSingerScore = 0.52;
  }

  // 2. Same decade / musical era (25%)
  let sameDecadeScore = 0;
  if (seedProfile.musicalEra !== "unknown" && p.musicalEra === seedProfile.musicalEra) {
    sameDecadeScore = 1.0;
  } else if (seedProfile.decade !== null && p.decade !== null) {
    const diff = Math.abs(seedProfile.decade - p.decade);
    if (diff === 0) sameDecadeScore = 1.0;
    else if (diff === 10) sameDecadeScore = 0.45;
  }

  // 3. Same genre & mood (20%)
  let sameGenreMoodScore = 0;
  const candGenre = p.genre.toLowerCase();
  const seedGenre = seedProfile.genre.toLowerCase();
  if (candGenre === seedGenre) {
    sameGenreMoodScore += 0.55;
  } else if (
    seedProfile.subgenres.some((sg) => sg !== "bollywood" && p.subgenres.includes(sg))
  ) {
    sameGenreMoodScore += 0.38;
  } else if (seedProfile.isBollywoodHindi && p.isBollywoodHindi) {
    sameGenreMoodScore += 0.18;
  }
  const sharedMoods = seedProfile.moodTags.filter((m) => p.moodTags.includes(m));
  if (sharedMoods.length > 0) {
    sameGenreMoodScore += Math.min(0.45, 0.28 + (sharedMoods.length - 1) * 0.12);
  }
  sameGenreMoodScore = Math.min(1, sameGenreMoodScore);

  // 4. Similar BPM / energy (15%) — uses real BPM only when both exist, else honest energy-tier compatibility
  let similarBpmEnergyScore = 0;
  if (seedProfile.bpm !== null && p.bpm !== null) {
    const delta = Math.abs(seedProfile.bpm - p.bpm);
    similarBpmEnergyScore = delta <= 8 ? 1.0 : delta <= 18 ? 0.7 : delta <= 30 ? 0.4 : 0.1;
  } else if (seedProfile.energyTier !== "unknown" && p.energyTier !== "unknown") {
    if (seedProfile.energyTier === p.energyTier) similarBpmEnergyScore = 0.92;
    else if (
      (seedProfile.energyTier === "medium" && (p.energyTier === "high" || p.energyTier === "calm")) ||
      (p.energyTier === "medium" && (seedProfile.energyTier === "high" || seedProfile.energyTier === "calm"))
    ) {
      similarBpmEnergyScore = 0.42;
    }
  } else {
    similarBpmEnergyScore = 0.25;
  }

  // 5. Similar artists / cluster + album compatibility (10%)
  let similarArtistsScore = 0;
  if (
    seedProfile.primarySinger !== "unknown" &&
    p.primarySinger !== seedProfile.primarySinger &&
    p.allArtists.some((a) => shareSimilarityCluster(seedProfile.primarySinger, a))
  ) {
    similarArtistsScore = 0.9;
  } else if (
    seedProfile.allArtists.some((sa) => p.allArtists.some((pa) => sa !== pa && shareSimilarityCluster(sa, pa)))
  ) {
    similarArtistsScore = 0.7;
  }
  if (
    seedProfile.album !== "unknown" &&
    seedProfile.album.toLowerCase() !== "single" &&
    p.album.toLowerCase() === seedProfile.album.toLowerCase()
  ) {
    similarArtistsScore = Math.min(1, similarArtistsScore + 0.35);
  }

  // Secondary AI DJ Mode influence & Strict Mode Guardrails
  let rawModeBonus = 0;
  if (modePrefs.targetMoods.some((m) => p.moodTags.includes(m))) rawModeBonus += 0.12;
  if (modePrefs.targetGenres.some((g) => candGenre.includes(g))) rawModeBonus += 0.12;
  if (modePrefs.targetEnergy !== "unknown" && p.energyTier === modePrefs.targetEnergy) rawModeBonus += 0.08;
  if (modePrefs.targetEra && p.musicalEra === modePrefs.targetEra) rawModeBonus += 0.12;
  if (modePrefs.preferSingers.includes(p.primarySinger)) rawModeBonus += 0.08;

  const candIsDevotional = p.moodTags.includes("devotional");
  const candIsSlowSad =
    p.moodTags.includes("sad") &&
    !p.moodTags.includes("party") &&
    !p.moodTags.includes("dance");
  const candIsAggressiveDance =
    p.energyTier === "high" ||
    p.moodTags.includes("party") ||
    p.moodTags.includes("dance") ||
    candGenre.includes("rap") ||
    candGenre.includes("hip");

  let strictModeGuardPenalty = 0;
  if (modePrefs.id !== "Devotional" && candIsDevotional) {
    strictModeGuardPenalty -= 2.4;
  }
  if (modePrefs.id === "Party" || modePrefs.id === "Workout") {
    if (candIsSlowSad || p.energyTier === "calm") strictModeGuardPenalty -= 1.6;
  } else if (modePrefs.id === "Wedding") {
    if (candIsSlowSad) strictModeGuardPenalty -= 1.4;
  } else if (modePrefs.id === "Romantic") {
    if (candGenre.includes("rap") || candGenre.includes("hip") || (candIsAggressiveDance && !p.moodTags.includes("romantic"))) {
      strictModeGuardPenalty -= 1.35;
    }
  } else if (modePrefs.id === "Chill") {
    if (candIsAggressiveDance) strictModeGuardPenalty -= 1.5;
  } else if (modePrefs.id === "Retro") {
    const yr = Number(p.releaseYear) || p.decade || 2015;
    if (retroDecade === "70s") {
      if (yr >= 1960 && yr <= 1979) rawModeBonus += 0.35;
      else strictModeGuardPenalty -= 1.25;
    } else if (retroDecade === "80s") {
      if (yr >= 1980 && yr <= 1989) rawModeBonus += 0.35;
      else strictModeGuardPenalty -= 1.25;
    } else if (retroDecade === "90s") {
      if (yr >= 1990 && yr <= 1999) rawModeBonus += 0.35;
      else strictModeGuardPenalty -= 1.25;
    } else {
      if (p.musicalEra === "Retro" || p.musicalEra === "1990s" || yr < 2002) {
        rawModeBonus += 0.25;
      } else {
        strictModeGuardPenalty -= 1.2;
      }
    }
  }

  const modeBonus = rawModeBonus * modeInfluence;

  // Selected Artists priority boost (for non-strict & ranking among multiple selected artists)
  const matchesChosenArtist =
    selectedArtistSet.size > 0 && matchesSelectedArtists(p, selectedArtistSet);
  const selectedArtistBonus = matchesChosenArtist ? 1.15 : 0;

  // Prompt tokens bonus (for AI DJ freeform mood prompt)
  let promptBonus = 0;
  if (promptTokens.length > 0) {
    const candHaystack = `${candidate.song.title} ${candidate.song.artist} ${p.genre} ${p.album} ${p.musicalEra} ${p.moodTags.join(" ")}`.toLowerCase();
    const hits = promptTokens.filter((t) => candHaystack.includes(t)).length;
    if (hits > 0) promptBonus = Math.min(0.18, hits * 0.07);
  }

  // Playability, Bollywood-first & Style Continuity guards
  const playableBonus = candidate.song.fullPlaybackAvailable ? 0.14 : -0.45;
  const promptWantsEnglish = promptTokens.some((t) =>
    ["english", "hollywood", "edm", "pop", "rock"].includes(t)
  );
  const bollywoodPenalty =
    (seedProfile.isBollywoodHindi || !promptWantsEnglish) && !p.isBollywoodHindi ? -0.95 : 0;

  const seedIsAggressiveDance =
    seedProfile.energyTier === "high" ||
    seedProfile.moodTags.includes("party") ||
    seedProfile.moodTags.includes("dance") ||
    seedProfile.moodTags.includes("punjabi");
  const seedIsSlowSad =
    seedProfile.moodTags.includes("sad") &&
    !seedProfile.moodTags.includes("party") &&
    !seedProfile.moodTags.includes("dance");

  let styleContinuityPenalty = 0;
  if (
    seedIsAggressiveDance &&
    (candIsSlowSad || candIsDevotional) &&
    !["Chill", "Romantic", "Devotional"].includes(modePrefs.id)
  ) {
    styleContinuityPenalty = -1.35;
  } else if (
    seedIsSlowSad &&
    candIsAggressiveDance &&
    !["Party", "Workout", "Wedding"].includes(modePrefs.id)
  ) {
    styleContinuityPenalty = -1.1;
  }

  const weightedCore =
    sameSingerScore * weights.sameSinger +
    sameDecadeScore * weights.sameDecade +
    sameGenreMoodScore * weights.sameGenreMood +
    similarBpmEnergyScore * weights.similarBpmEnergy +
    similarArtistsScore * weights.similarArtists;

  const seedTitleTokens = seedSongTitleLower(seedProfile, candidate);
  const sameSongVersionPenalty = seedTitleTokens ? -0.95 : 0;

  const totalScore =
    weightedCore +
    modeBonus +
    selectedArtistBonus +
    promptBonus +
    playableBonus +
    bollywoodPenalty +
    sameSongVersionPenalty +
    styleContinuityPenalty +
    strictModeGuardPenalty;

  // Honest explanation built strictly from actual matched metadata
  const reasons: string[] = [];
  if (sameSingerScore >= 0.95) reasons.push(`Same singer (${candidate.song.singer || candidate.song.artist.split(",")[0]})`);
  else if (sameSingerScore >= 0.5) reasons.push("Featured artist match");
  else if (similarArtistsScore >= 0.7) reasons.push(`${p.musicalEra !== "unknown" ? p.musicalEra + " " : ""}peer artist`);

  if (sameDecadeScore >= 0.95 && p.musicalEra !== "unknown") {
    reasons.push(`${p.musicalEra} era`);
  }
  if (sharedMoods.length > 0) {
    reasons.push(`${sharedMoods[0]} mood`);
  } else if (candGenre) {
    reasons.push(candidate.song.genre);
  }
  if (modeBonus >= 0.08 && modePrefs.id !== "Smart Flow") {
    reasons.push(`${modePrefs.id} fit`);
  }

  const reason = reasons.slice(0, 3).join(" · ") || `${candidate.song.genre} match`;
  const transitionNote =
    sameSingerScore >= 0.95
      ? `Vocal continuity from ${seedProfile.primarySinger}`
      : p.musicalEra !== "unknown" && p.musicalEra === seedProfile.musicalEra
      ? `Smooth ${p.musicalEra} ${candidate.song.genre} flow`
      : `Blends ${p.energyTier !== "unknown" ? p.energyTier + " energy" : candidate.song.genre}`;

  return {
    entry: candidate,
    score: totalScore,
    reason,
    transitionNote,
    breakdown: {
      sameSinger: sameSingerScore,
      sameDecade: sameDecadeScore,
      sameGenreMood: sameGenreMoodScore,
      similarBpmEnergy: similarBpmEnergyScore,
      similarArtists: similarArtistsScore,
      modeBonus,
    },
  };
}

// ---- Candidate Gathering Using Precomputed Indexes & Optional PostgreSQL ----
async function gatherPgCandidates(seedProfile: TrackContextProfile): Promise<IndexedSong[]> {
  if (!isDatabaseReady()) return [];
  const pool = getPool();
  if (!pool) return [];

  try {
    const queryPromise = pool.query(
      `
      SELECT *
      FROM songs
      WHERE full_playback_available = TRUE
        AND (
          artist ILIKE $1
          OR $2 = ANY(singers)
          OR genre ILIKE $3
          OR language ILIKE $4
        )
      ORDER BY release_date DESC NULLS LAST, title ASC
      LIMIT 120
      `,
      [
        `%${seedProfile.primarySinger !== "unknown" ? seedProfile.primarySinger : "Bollywood"}%`,
        seedProfile.primarySinger,
        `%${seedProfile.genre.split(" ")[0] || "Bollywood"}%`,
        seedProfile.isBollywoodHindi ? "%Hindi%" : `%${seedProfile.language}%`,
      ]
    );
    const timeoutPromise = new Promise<never>((_, rej) =>
      setTimeout(() => rej(new Error("pg_candidate_timeout")), 350)
    );
    const res = await Promise.race([queryPromise, timeoutPromise]);
    return res.rows.map((row) => {
      const song = mapDbRowToSong(row);
      return {
        song,
        normId: song.id,
        normKey: song.normalizedKey || buildNormalizedKey(song.title, song.artist),
        profile: inferProfile(song),
      };
    });
  } catch {
    return [];
  }
}

function gatherIndexedCandidates(
  indexes: CatalogIndexes,
  seedProfile: TrackContextProfile,
  modePrefs: ModePreferences,
  promptTokens: string[],
  selectedArtistSet: Set<string> = new Set(),
  strictArtistsOnly = false
): IndexedSong[] {
  const poolMap = new Map<string, IndexedSong>();
  const addAll = (list?: IndexedSong[], cap = 160) => {
    if (!list) return;
    for (let i = 0; i < list.length && i < cap; i++) {
      const item = list[i];
      if (!poolMap.has(item.normId)) poolMap.set(item.normId, item);
    }
  };

  // 0. Selected Artists explicit buckets (always prioritized first)
  if (selectedArtistSet.size > 0) {
    for (const sel of selectedArtistSet) {
      addAll(indexes.bySinger.get(sel), 200);
      for (const [singerKey, songs] of indexes.bySinger.entries()) {
        if (sel.length >= 4 && (singerKey.includes(sel) || sel.includes(singerKey))) {
          addAll(songs, 160);
        }
      }
    }
    if (strictArtistsOnly) {
      return Array.from(poolMap.values()).filter((c) =>
        matchesSelectedArtists(c.profile, selectedArtistSet)
      );
    }
  }

  // 1. Primary & secondary singer buckets
  for (const art of seedProfile.allArtists) {
    addAll(indexes.bySinger.get(art), 100);
    const clusters = getArtistClusters(art);
    for (const c of clusters) {
      const members = CLUSTER_DEFINITIONS[c] || [];
      for (const peer of members) {
        addAll(indexes.bySinger.get(peer), 22);
      }
    }
  }

  // 2. Era / Decade bucket
  if (seedProfile.musicalEra !== "unknown") {
    addAll(indexes.byEra.get(seedProfile.musicalEra), 140);
  }
  if (modePrefs.targetEra) {
    addAll(indexes.byEra.get(modePrefs.targetEra), 100);
  }

  // 3. Genre & Mood buckets
  addAll(indexes.byGenre.get(seedProfile.genre.toLowerCase()), 100);
  for (const mood of seedProfile.moodTags) {
    addAll(indexes.byMood.get(mood), 80);
  }
  for (const m of modePrefs.targetMoods) {
    addAll(indexes.byMood.get(m), 60);
  }
  for (const g of modePrefs.targetGenres) {
    addAll(indexes.byGenre.get(g), 60);
  }

  // 4. Prompt token matches
  for (const tok of promptTokens) {
    addAll(indexes.byMood.get(tok), 40);
    addAll(indexes.byGenre.get(tok), 40);
    for (const [singerKey, songs] of indexes.bySinger.entries()) {
      if (singerKey.includes(tok)) addAll(songs, 25);
    }
  }

  // 5. Same album
  if (seedProfile.album && seedProfile.album.toLowerCase() !== "single") {
    addAll(indexes.byAlbum.get(seedProfile.album.toLowerCase()), 25);
  }

  // 6. Guaranteed playable Bollywood floor if pool is small
  if (poolMap.size < 45) {
    addAll(indexes.bollywoodPlayablePool, 100);
  }

  return Array.from(poolMap.values());
}

// ---- Variety Selection (Prevents Same-Singer Monopoly & Consecutive Repeats) ----
function selectDiverseTopTracks(
  ranked: ScoredCandidate[],
  excludeIds: Set<string>,
  excludeNormKeys: Set<string>,
  limit: number,
  maxPerPrimarySinger = 3,
  maxPerAlbum = 2,
  selectedArtistSet: Set<string> = new Set()
): SongDTO[] {
  const chosen: SongDTO[] = [];
  const chosenIds = new Set<string>(excludeIds);
  const chosenKeys = new Set<string>(excludeNormKeys);
  const singerCounts = new Map<string, number>();
  const selectedArtistCounts = new Map<string, number>();
  const albumCounts = new Map<string, number>();
  const working = ranked.filter(
    (r) => !chosenIds.has(r.entry.normId) && !chosenKeys.has(r.entry.normKey)
  );
  const multiSelectedMode = selectedArtistSet.size > 1;
  const selectedList = Array.from(selectedArtistSet);

  const getMatchedSelectedKey = (profile: TrackContextProfile): string | null => {
    if (!multiSelectedMode) return null;
    if (selectedArtistSet.has(profile.primarySinger)) return profile.primarySinger;
    for (const art of profile.allArtists) {
      if (selectedArtistSet.has(art)) return art;
    }
    for (const sel of selectedList) {
      if (sel.length >= 4 && profile.allArtists.some((a) => a.includes(sel) || sel.includes(a))) {
        return sel;
      }
    }
    return null;
  };

  let lastPrimarySinger = "";
  let prev2PrimarySinger = "";

  // Round-robin fairness + diversity pass
  while (chosen.length < limit && working.length > 0) {
    // Find current minimum selected-artist representation among remaining selected artists
    let minSelCount = Infinity;
    if (multiSelectedMode) {
      for (const sel of selectedList) {
        const hasRemaining = working.some((item) => getMatchedSelectedKey(item.entry.profile) === sel);
        if (hasRemaining) {
          minSelCount = Math.min(minSelCount, selectedArtistCounts.get(sel) || 0);
        }
      }
    }

    let bestIdx = -1;
    let bestEffectiveScore = -Infinity;

    for (let i = 0; i < working.length; i += 1) {
      const item = working[i];
      const { normId, normKey, profile } = item.entry;
      if (chosenIds.has(normId) || chosenKeys.has(normKey)) continue;

      const singerKey = profile.primarySinger;
      const albumKey = profile.album.toLowerCase();
      const sCount = singerCounts.get(singerKey) || 0;
      const aCount = albumKey !== "single" && albumKey !== "unknown" ? albumCounts.get(albumKey) || 0 : 0;

      // Hard diversity cap pass unless we can't fill later
      if (sCount >= maxPerPrimarySinger || aCount >= maxPerAlbum) continue;

      let effScore = item.score;
      if (singerKey !== "unknown" && singerKey === lastPrimarySinger) {
        // Never allow 3 consecutive same-singer when alternatives exist; strongly penalize 2 in a row
        effScore -= prev2PrimarySinger === lastPrimarySinger ? 4.5 : 1.85;
      }

      if (multiSelectedMode && Number.isFinite(minSelCount)) {
        const matchedSel = getMatchedSelectedKey(profile);
        if (matchedSel) {
          const selPicked = selectedArtistCounts.get(matchedSel) || 0;
          if (selPicked === minSelCount) effScore += 1.6;
          else effScore -= (selPicked - minSelCount) * 0.9;
        }
      }

      if (effScore > bestEffectiveScore) {
        bestEffectiveScore = effScore;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;

    const [picked] = working.splice(bestIdx, 1);
    const { song, profile, normId, normKey } = picked.entry;
    chosenIds.add(normId);
    chosenKeys.add(normKey);

    const singerKey = profile.primarySinger;
    const albumKey = profile.album.toLowerCase();
    singerCounts.set(singerKey, (singerCounts.get(singerKey) || 0) + 1);
    const matchedSel = getMatchedSelectedKey(profile);
    if (matchedSel) {
      selectedArtistCounts.set(matchedSel, (selectedArtistCounts.get(matchedSel) || 0) + 1);
    }
    if (albumKey !== "single" && albumKey !== "unknown") {
      albumCounts.set(albumKey, (albumCounts.get(albumKey) || 0) + 1);
    }

    prev2PrimarySinger = lastPrimarySinger;
    lastPrimarySinger = singerKey;

    chosen.push({
      ...song,
      reason: picked.reason,
      transitionNote: picked.transitionNote,
    });
  }

  // Fallback fill if strict maxPerPrimarySinger/maxPerAlbum left slots open
  for (const item of working) {
    if (chosen.length >= limit) break;
    const { song, normId, normKey } = item.entry;
    if (chosenIds.has(normId) || chosenKeys.has(normKey)) continue;
    chosenIds.add(normId);
    chosenKeys.add(normKey);
    chosen.push({
      ...song,
      reason: item.reason,
      transitionNote: item.transitionNote,
    });
  }

  return chosen;
}

// ---- Recommendation TTL Cache (10 minutes, max 400 entries) ----
interface CachedRankBucket {
  expiresAt: number;
  ranked: ScoredCandidate[];
  seedProfile: TrackContextProfile;
  weights: RecommendationWeights;
  modeId: string;
  backend: "memory-indexed" | "postgresql+memory";
}

const recCache = new Map<string, CachedRankBucket>();
const REC_CACHE_TTL_MS = 10 * 60 * 1000;

function makeRecCacheKey(
  seedNormKey: string,
  seedId: string | undefined,
  modeId: string,
  prompt: string,
  weights: RecommendationWeights,
  modeInfluence: number,
  artistsKey = "",
  retroDecade = ""
): string {
  const wKey = `${weights.sameSinger}:${weights.sameDecade}:${weights.sameGenreMood}:${weights.similarBpmEnergy}:${weights.similarArtists}:${modeInfluence}`;
  return `${seedId || seedNormKey}::${seedNormKey}::${modeId}::${prompt.slice(0, 60)}::${artistsKey}::${retroDecade}::${wKey}`;
}

function setRecCache(key: string, val: CachedRankBucket): void {
  if (recCache.size >= 400) {
    const firstKey = recCache.keys().next().value;
    if (firstKey) recCache.delete(firstKey);
  }
  recCache.set(key, val);
}

// ---- Public API: Instant Smart Next Recommendations ----
export async function getSmartNextRecommendations(input: SmartNextInput): Promise<SmartNextResult> {
  const started = performance.now();
  const indexes = warmRecommendationIndexes();
  const weights = resolveWeights(input.weights);
  const modePrefs = getModePreferences(input.mode);
  const limit = Math.min(Math.max(1, Number(input.limit) || 10), 25);
  const offset = Math.max(0, Number(input.offset) || 0);

  const selectedArtistSet = buildSelectedArtistSet(input.selectedArtists);
  const strictArtistsOnly = Boolean(input.strictArtistsOnly && selectedArtistSet.size > 0);
  const retroDecade = (input.retroDecade || "").trim().toLowerCase();

  // Match seed against indexed catalog to enrich missing client metadata (releaseYear, artists, singer)
  const rawSeedNormKey = buildNormalizedKey(input.currentTrack.title, input.currentTrack.artist || "");
  const indexedSeed =
    (input.currentTrack.id ? indexes.byId.get(input.currentTrack.id) : undefined) ||
    indexes.byNormKey.get(rawSeedNormKey);

  const seedSongMerged: Partial<SongDTO> & { title: string } = indexedSeed
    ? { ...indexedSeed.song, ...input.currentTrack, title: input.currentTrack.title || indexedSeed.song.title }
    : input.currentTrack;

  const seedProfile = inferProfile(seedSongMerged);
  const promptTokens = (input.moodPrompt || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);

  const excludeIds = new Set<string>([
    ...(input.excludeIds || []),
    ...(input.recentlyPlayedIds || []),
    ...(input.currentTrack.id ? [input.currentTrack.id] : []),
  ]);
  const excludeNormKeys = new Set<string>([rawSeedNormKey]);
  for (const title of input.excludeTitles || []) {
    if (title?.trim()) excludeNormKeys.add(buildNormalizedKey(title, ""));
  }
  for (const id of excludeIds) {
    const found = indexes.byId.get(id);
    if (found) excludeNormKeys.add(found.normKey);
  }

  const modeInfluence = Math.min(Math.max(0.5, Number(input.modeInfluence) || 1.35), 3.5);
  const artistsKey = `${strictArtistsOnly ? "S:" : "P:"}${Array.from(selectedArtistSet).sort().join("|")}`;
  const cacheKey = makeRecCacheKey(
    rawSeedNormKey,
    input.currentTrack.id,
    modePrefs.id,
    promptTokens.join(" "),
    weights,
    modeInfluence,
    artistsKey,
    retroDecade
  );
  const hit = recCache.get(cacheKey);

  const maxPerSinger =
    selectedArtistSet.size > 1
      ? Math.max(2, Math.ceil(limit / selectedArtistSet.size))
      : selectedArtistSet.size === 1
        ? limit
        : Math.min(Math.max(1, Number(input.maxPerPrimarySinger) || 3), 10);

  const skippedSingers = new Set(
    (input.skippedTracks || [])
      .map((s) => (s.artist ? normalizeArtistName(s.artist.split(/[,&]/)[0] || s.artist) : ""))
      .filter(Boolean)
  );
  const skippedGenres = new Set(
    (input.skippedTracks || [])
      .map((s) => (s.genre || "").toLowerCase().trim())
      .filter(Boolean)
  );

  if (hit && hit.expiresAt > Date.now()) {
    let unexcluded = hit.ranked.filter(
      (r) => !excludeIds.has(r.entry.normId) && !excludeNormKeys.has(r.entry.normKey)
    );
    if (skippedSingers.size > 0 || skippedGenres.size > 0) {
      unexcluded = unexcluded
        .map((r) => {
          let adjust = 0;
          if (skippedSingers.has(r.entry.profile.primarySinger)) adjust -= 0.55;
          if (skippedGenres.has(r.entry.profile.genre.toLowerCase())) adjust -= 0.15;
          return adjust !== 0 ? { ...r, score: r.score + adjust } : r;
        })
        .sort((a, b) => b.score - a.score);
    }
    const slicedPool = offset > 0 ? unexcluded.slice(offset) : unexcluded;
    const suggestions = selectDiverseTopTracks(
      slicedPool,
      excludeIds,
      excludeNormKeys,
      limit,
      maxPerSinger,
      2,
      selectedArtistSet
    );
    return {
      suggestions,
      totalCandidates: unexcluded.length,
      hasMore: unexcluded.length > suggestions.length,
      cached: true,
      latencyMs: Math.max(1, Math.round((performance.now() - started) * 10) / 10),
      backend: hit.backend,
      context: {
        primarySinger: seedProfile.primarySinger,
        secondaryArtists: seedProfile.secondaryArtists,
        releaseYear: seedProfile.releaseYear,
        musicalEra: seedProfile.musicalEra,
        genre: seedProfile.genre,
        mood: seedProfile.moodTags[0] || "unknown",
        energyTier: seedProfile.energyTier,
        bpm: seedProfile.bpm ?? "unknown",
        language: seedProfile.language,
        mode: modePrefs.id,
      },
      weightsUsed: weights,
    };
  }

  // Uncached fast path: indexed memory buckets (skip PG scan when memory index already holds full catalog)
  const memCandidates = gatherIndexedCandidates(
    indexes,
    seedProfile,
    modePrefs,
    promptTokens,
    selectedArtistSet,
    strictArtistsOnly
  );
  const shouldQueryPg = !strictArtistsOnly && (indexes.size < 400 || memCandidates.length < 25);
  const pgCandidates = shouldQueryPg ? await gatherPgCandidates(seedProfile) : [];
  const backend: "memory-indexed" | "postgresql+memory" =
    pgCandidates.length > 0 ? "postgresql+memory" : "memory-indexed";

  const candidateMap = new Map<string, IndexedSong>();
  for (const c of memCandidates) candidateMap.set(c.normId, c);
  for (const c of pgCandidates) {
    if (!candidateMap.has(c.normId)) candidateMap.set(c.normId, c);
  }
  const phasePromptTokens = (input.phase || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
  const allPromptTokens = Array.from(new Set([...promptTokens, ...phasePromptTokens]));

  const ranked = Array.from(candidateMap.values())
    .filter((cand) => !strictArtistsOnly || matchesSelectedArtists(cand.profile, selectedArtistSet))
    .map((cand) => {
      const scored = scoreCandidate(
        seedProfile,
        cand,
        weights,
        modePrefs,
        allPromptTokens,
        modeInfluence,
        selectedArtistSet,
        retroDecade
      );
      let adjust = 0;
      if (skippedSingers.has(cand.profile.primarySinger)) adjust -= 0.55;
      if (skippedGenres.has(cand.profile.genre.toLowerCase())) adjust -= 0.15;
      return adjust !== 0 ? { ...scored, score: scored.score + adjust } : scored;
    })
    .sort((a, b) => b.score - a.score);

  // Store top 220 scored candidates in TTL cache (ensuring every selected artist has balanced representation in cache)
  const cachedSlice = ranked.slice(0, 220);
  if (selectedArtistSet.size > 1 && ranked.length > 220) {
    const cachedIds = new Set(cachedSlice.map((r) => r.entry.normId));
    for (const sel of selectedArtistSet) {
      let addedForSel = 0;
      for (const r of ranked) {
        if (addedForSel >= 24) break;
        if (!cachedIds.has(r.entry.normId) && matchesSelectedArtists(r.entry.profile, new Set([sel]))) {
          cachedSlice.push(r);
          cachedIds.add(r.entry.normId);
          addedForSel += 1;
        }
      }
    }
  }
  setRecCache(cacheKey, {
    expiresAt: Date.now() + REC_CACHE_TTL_MS,
    ranked: cachedSlice,
    seedProfile,
    weights,
    modeId: modePrefs.id,
    backend,
  });

  let unexcluded = cachedSlice.filter(
    (r) => !excludeIds.has(r.entry.normId) && !excludeNormKeys.has(r.entry.normKey)
  );

  // If user clicked Refresh picks enough times to exhaust cached slice, continue cleanly through remaining pool
  if (unexcluded.length < limit && ranked.length > cachedSlice.length) {
    unexcluded = ranked.filter(
      (r) => !excludeIds.has(r.entry.normId) && !excludeNormKeys.has(r.entry.normKey)
    );
  }

  const suggestions = selectDiverseTopTracks(
    offset > 0 ? unexcluded.slice(offset) : unexcluded,
    excludeIds,
    excludeNormKeys,
    limit,
    maxPerSinger,
    2,
    selectedArtistSet
  );

  // Non-Bollywood fallback ONLY if user explicitly requested English/Western/EDM AND NOT strict artist mode AND local catalog had < 5 matches
  const explicitlyNonBollywood =
    !strictArtistsOnly &&
    !seedProfile.isBollywoodHindi &&
    !/hindi|bollywood|punjabi|bhajan/i.test(modePrefs.id);
  if (suggestions.length < 5 && explicitlyNonBollywood) {
    try {
      const ext = await Promise.race([
        searchCatalogue({
          query: `${input.currentTrack.artist || ""} ${input.currentTrack.genre || input.currentTrack.title}`.trim(),
          limit: 10,
          country: "US",
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("ext_timeout")), 2000)),
      ]);
      const seen = new Set(suggestions.map((s) => s.id));
      for (const s of ext.songs) {
        if (suggestions.length >= limit) break;
        if (!classifyMusicContent({ id: s.id, title: s.title, artist: s.artist, album: s.album, genre: s.genre, duration: s.duration, durationMs: s.durationMs, provider: s.provider, playbackType: s.playbackType }).allowed) continue;
        if (!excludeIds.has(s.id) && !seen.has(s.id)) {
          seen.add(s.id);
          suggestions.push({ ...s, reason: "Live catalog match" });
        }
      }
    } catch {
      // Graceful fallback to local matches
    }
  }

  return {
    suggestions,
    totalCandidates: unexcluded.length,
    hasMore: unexcluded.length > suggestions.length,
    cached: false,
    latencyMs: Math.max(1, Math.round((performance.now() - started) * 10) / 10),
    backend,
    context: {
      primarySinger: seedProfile.primarySinger,
      secondaryArtists: seedProfile.secondaryArtists,
      releaseYear: seedProfile.releaseYear,
      musicalEra: seedProfile.musicalEra,
      genre: seedProfile.genre,
      mood: seedProfile.moodTags[0] || "unknown",
      energyTier: seedProfile.energyTier,
      bpm: seedProfile.bpm ?? "unknown",
      language: seedProfile.language,
      mode: modePrefs.id,
    },
    weightsUsed: weights,
  };
}

// ---- Public API: Context + Mode Aware AI DJ Mix (Zero Timeout) ----
const MODE_MIX_METADATA: Record<string, { title: string; summary: string; arc: string }> = {
  Party: {
    title: "Bollywood Afterhours Pulse",
    summary: "High-energy Hindi & Punjabi dancefloor anthems sequenced for continuous momentum.",
    arc: "Warm Groove → High Energy Dance → Peak Club Hooks",
  },
  Romantic: {
    title: "Velvet Hindi Ballads",
    summary: "Soulful Bollywood love songs and acoustic duets blended seamlessly by vocal texture.",
    arc: "Soft Acoustic → Heartfelt Chorus → Late-Night Warmth",
  },
  Retro: {
    title: "Golden Era & 90s Classics",
    summary: "Timeless Hindi melodies spanning evergreen legends and iconic 90s playback duets.",
    arc: "Evergreen Classics → 90s Romantic → Nostalgic Finale",
  },
  Chill: {
    title: "Midnight Indie & Soft Hindi",
    summary: "Laid-back unplugged Bollywood, Sufi warmth, and calm late-night vocals.",
    arc: "Gentle Drift → Unplugged Soul → Calm Outro",
  },
  Devotional: {
    title: "Sacred Bhajans & Serenity",
    summary: "Peaceful Hindi bhajans, aartis, and temple acoustics curated for mindful calm.",
    arc: "Morning Prayer → Melodic Bhajan → Serene Meditation",
  },
  Wedding: {
    title: "Sangeet & Celebration Mix",
    summary: "Joyful Bollywood wedding anthems and Punjabi bhangra hooks made for the floor.",
    arc: "Mehendi Warmup → Sangeet Showcase → Baraat Peak",
  },
  Workout: {
    title: "High-Tempo Bollywood Drive",
    summary: "Driving Bollywood & Punjabi beats chosen for relentless training focus.",
    arc: "Warmup → Peak Sprint → Strong Finish",
  },
};

export async function generateContextAwareMix(input: ContextMixInput): Promise<ContextMixResult> {
  const started = performance.now();
  const modePrefs = getModePreferences(input.mode);
  const meta = MODE_MIX_METADATA[modePrefs.id] || {
    title: `${modePrefs.id} Bollywood Session`,
    summary: "Curated Hindi & Bollywood tracks matched to your listening context and mode.",
    arc: "Opening Groove → Core Flow → Closing Peak",
  };

  // Derive virtual seed when no current track is playing so mode & mood prompt guide the mix accurately
  const syntheticSeed: Partial<SongDTO> & { title: string } = input.currentTrack?.title
    ? { ...input.currentTrack, title: input.currentTrack.title }
    : {
        title: input.mood || modePrefs.id,
        artist: modePrefs.preferSingers[0] || "Arijit Singh",
        genre: modePrefs.targetGenres[0] || "Bollywood",
        language: "Hindi",
      };

  const count = Math.min(Math.max(5, Number(input.trackCount) || 8), 12);
  const rec = await getSmartNextRecommendations({
    currentTrack: syntheticSeed,
    mode: modePrefs.id,
    moodPrompt: input.mood || "",
    excludeIds: input.excludeIds,
    excludeTitles: input.excludeTitles,
    limit: count,
    maxPerPrimarySinger: 2,
    modeInfluence: 2.5,
    weights: input.currentTrack?.title
      ? {
          sameSinger: 0.16,
          sameDecade: 0.22,
          sameGenreMood: 0.34,
          similarBpmEnergy: 0.16,
          similarArtists: 0.12,
        }
      : {
          sameSinger: 0.12,
          sameDecade: 0.23,
          sameGenreMood: 0.38,
          similarBpmEnergy: 0.15,
          similarArtists: 0.12,
        },
  });

  const tracks = rec.suggestions;
  const customTitle =
    input.currentTrack?.title
      ? `${meta.title} · From ${input.currentTrack.title}`
      : meta.title;

  return {
    mode: modePrefs.id,
    title: customTitle,
    summary: input.mood?.trim()
      ? `${meta.summary} Tailored for: "${input.mood.trim()}".`
      : meta.summary,
    energyArc: meta.arc,
    generatedAt: new Date().toISOString(),
    tracks,
    latencyMs: Math.max(1, Math.round((performance.now() - started) * 10) / 10),
  };
}

// ---- Fast Local-First Resolver for Optional AI Track Queries ----
export async function resolveQueriesLocalFirst(
  queries: Array<{ title: string; artist: string; reason?: string; bpm?: number; transitionNote?: string }>,
  excludeIds: Set<string>
): Promise<SongDTO[]> {
  const indexes = warmRecommendationIndexes();
  const resolved: SongDTO[] = [];
  const usedIds = new Set<string>(excludeIds);
  const unresolved: typeof queries = [];

  for (const q of queries) {
    const norm = buildNormalizedKey(q.title, q.artist);
    const exact = indexes.byNormKey.get(norm);
    if (exact && !usedIds.has(exact.normId) && exact.song.fullPlaybackAvailable) {
      usedIds.add(exact.normId);
      resolved.push({
        ...exact.song,
        reason: q.reason || "Matched in OVARA Bollywood catalog",
        transitionNote: q.transitionNote,
      });
      continue;
    }

    const qTitleLower = q.title.toLowerCase();
    const qArtistNorm = normalizeArtistName(q.artist);
    const singerMatches = indexes.bySinger.get(qArtistNorm) || [];
    const fuzzy = singerMatches.find(
      (c) =>
        !usedIds.has(c.normId) &&
        c.song.fullPlaybackAvailable &&
        (c.song.title.toLowerCase().includes(qTitleLower) || qTitleLower.includes(c.song.title.toLowerCase()))
    );
    if (fuzzy) {
      usedIds.add(fuzzy.normId);
      resolved.push({
        ...fuzzy.song,
        reason: q.reason || "Matched in OVARA Bollywood catalog",
        transitionNote: q.transitionNote,
      });
      continue;
    }

    unresolved.push(q);
  }

  // Parallel short-timeout lookup ONLY for any remaining unresolved queries (max 1.5s budget)
  if (unresolved.length > 0 && unresolved.length <= 4) {
    const extResults = await Promise.allSettled(
      unresolved.map((q) =>
        Promise.race([
          searchCatalogue({ query: `${q.title} ${q.artist}`.trim(), limit: 3, page: 1, country: "IN" }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 1500)),
        ]).then((res) => ({ q, found: res.songs }))
      )
    );
    for (const r of extResults) {
      if (r.status !== "fulfilled") continue;
      const allowedFound = r.value.found.filter((s) =>
        classifyMusicContent({ id: s.id, title: s.title, artist: s.artist, album: s.album, genre: s.genre, duration: s.duration, durationMs: s.durationMs, provider: s.provider, playbackType: s.playbackType }).allowed
      );
      const match = allowedFound.find((s) => !usedIds.has(s.id) && s.fullPlaybackAvailable) ||
        allowedFound.find((s) => !usedIds.has(s.id));
      if (match) {
        usedIds.add(match.id);
        resolved.push({
          ...match,
          reason: r.value.q.reason,
          transitionNote: r.value.q.transitionNote,
        });
      }
    }
  }

  return resolved;
}
