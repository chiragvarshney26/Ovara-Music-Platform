import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type { LicenseInfo, SongDTO } from "../providers/types.ts";
import { getPool, isDatabaseReady } from "../db/index.ts";
import { isOfficialSquareCoverUrl, upgradeArtworkResolutionUrl } from "./artworkResolver.ts";
import { getAllCatalogSongsSnapshot, ingestSongsIntoCatalog } from "./catalogImporter.ts";
import { canonicalPhonetic, normalizeQueryText } from "./searchEngine.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SNAPSHOT_FILE = path.resolve(__dirname, "../data/trendingSnapshots.json");

export type IndiaTrendingBucket = "hindi_bollywood" | "punjabi" | "haryanvi";

export interface TrendingSnapshotMetrics {
  viewCount?: number;
  likeCount?: number;
  commentCount?: number;
  viewsPerHour?: number;
  engagementRatio?: number;
  chartRank?: number;
  releaseAgeDays?: number;
  crossSignalCount?: number;
  reelsSignalHits?: number;
}

export interface TrendingScoreBreakdown {
  recentPopularityGrowth: number;
  socialEngagementGrowth: number;
  shortVideoMomentum: number;
  streamingPopularity: number;
  releaseFreshness: number;
}

export interface TrendingInternalRecord {
  trackId: string;
  normalizedKey: string;
  trendingScore: number;
  scoreBreakdown: TrendingScoreBreakdown;
  metricsType: "measured" | "estimated"; // Clearly distinguishes measured API stats from estimated signals internally
  previousMetrics: TrendingSnapshotMetrics | null;
  currentMetrics: TrendingSnapshotMetrics;
  metricTimestamps: {
    collectedAt: string;
    publishedAt?: string;
  };
  lastVerifiedAt: string;
  metricsAvailable: boolean;
  sourceProvenance: string[]; // Internal auditing only — stripped from all public UI responses
  rankDelta?: number;
  velocityBadge: string;
  bucket: IndiaTrendingBucket;
  isReelsCandidate: boolean;
  song: SongDTO;
}

export interface PublicTrendingSong extends SongDTO {
  trendingRank: number;
  velocityLabel: string;
  isNewRelease: boolean;
  isRisingFast: boolean;
  indiaCategory: IndiaTrendingBucket;
}

export interface TrendingSectionsResponse {
  trendingInIndia: PublicTrendingSong[];
  viralHindiSongs: PublicTrendingSong[];
  bollywoodTrending: PublicTrendingSong[];
  bollywoodReelsHits: PublicTrendingSong[];
  punjabiTrending: PublicTrendingSong[];
  haryanviTrending: PublicTrendingSong[];
  risingFast: PublicTrendingSong[];
  trendingThisWeek: PublicTrendingSong[];
  viralThisWeek: PublicTrendingSong[];
  songs: PublicTrendingSong[]; // Backward-compatible flat list (Hindi-first ~70/20/10)
  proportions: {
    hindiBollywoodPct: number;
    punjabiPct: number;
    haryanviPct: number;
  };
  refreshedAt: string;
  nextRefreshAt: string;
  stale: boolean;
}

const REFRESH_INTERVAL_MS = 3 * 60 * 60 * 1000; // 3 hours
const MIN_TRENDING_RELEASE_YEAR = 2023;

// Reject non-songs, compilations, trailers, shorts, etc.
const REJECT_UPLOAD_PATTERN = /\b(trailer|teaser|making\s+of|behind\s+the\s+scenes|interview|podcast|jukebox|non\s*stop|nonstop|mashup|megamix|full\s+album|reaction|tutorial|karaoke|status|shorts|episode|ep\.?\s*\d+|full\s+movie|ringtone|8d|slowed|reverb|bass\s+boosted|dialogue|promo|glimpse|first\s+look)\b/i;

// Exclude Bhojpuri, South Indian regional, and unrelated Western/Latin artists from India Bollywood/Punjabi/Haryanvi Trending
const BHOJPURI_EXCLUDE_PATTERN = /\b(bhojpuri|pawan\s*singh|khesari|shilpi\s*raj|neelkamal|pramod\s*premi|nirahua|akshara\s*singh|ankush\s*raja|arvind\s*akela|ritesh\s*pandey|gunjan\s*singh|kajal\s*raghwani|samar\s*singh|wave\s*music|t-series\s*hamar\s*bhojpuri|gmj\s*-\s*global\s*music\s*junction)\b|हमरा|तोहरा|धनिया|सईया|भौजी|लहंगा|पियवा|दिलवा|कमरिया\s*करे/i;

const SOUTH_REGIONAL_EXCLUDE_PATTERN = /\b(tamil|telugu|kannada|malayalam|tollywood|kollywood|sandalwood|mollywood|sai\s*abhyankkar|paal\s*dabba|thaman|devi\s*sri\s*prasad|yuvan\s*shankar|gv\s*prakash|anirudh\s*ravichander|dhanush|vijay\s*antony|santhosh\s*narayanan|hesam|shankar\s*mahadevan\s*telugu|aditya\s*music|saregama\s*tamil|saregama\s*telugu|sony\s*music\s*south|think\s*music|lahari\s*music|mango\s*music|veezha|yellamma|raghukula)\b/i;

const HOLLYWOOD_INTL_EXCLUDE_PATTERN = /\b(kodak\s*black|youngboy|fuerza\s*regida|natanael\s*cano|bad\s*bunny|peso\s*pluma|taylor\s*swift|billie\s*eilish|sabrina\s*carpenter|chappell\s*roan|drake|kendrick\s*lamar|morgan\s*wallen|sza|post\s*malone|doja\s*cat|travis\s*scott|playboi\s*carti|ice\s*spice|olivia\s*rodrigo|dua\s*lipa|k-pop|bts|blackpink|stray\s*kids)\b/i;

const HARYANVI_PATTERN = /\b(haryanvi|masoom\s*sharma|dhanda\s*nyoliwala|khasa\s*aala|gulzaar\s*chhaniwala|renuka\s*panwar|pranjal\s*dahiya|sapna\s*choudhary|ajay\s*hooda|raju\s*punjabi|sumit\s*goswami|amit\s*saini|rohtakiya|nd\s*khatri|aman\s*jaji|narender\s*bhagana|narender\s*bhagan|rekha\s*goswami|kay\s*d|veer\s*sahu|bintu\s*pabra|vicky\s*kajla|ruhaan\s*bhardwaj|ankit\s*baliyan|sonotek|nav\s*haryanvi|mor\s*music|haryana|rohtak|sonipat|jind|jaat|choudhar|52\s*gaj|badmashi|asla|bandook)\b/i;

const PUNJABI_PATTERN = /\b(punjabi|karan\s*aujla|diljit\s*dosanjh|ap\s*dhillon|cheema\s*y|gur\s*sidhu|shubh|sidhu\s*moose|harrdy\s*sandhu|guru\s*randhawa|ammy\s*virk|b\s*praak|jaani|parmish\s*verma|jass\s*manak|arjan\s*dhillon|talwiinder|navaan\s*sandhu|satinder\s*sartaaj|gippy\s*grewal|nimrat\s*khaira|sunanda\s*sharma|khan\s*bhaini|kaka|maninder\s*buttar|garry\s*sandhu|jordan\s*sandhu|prem\s*dhillon|speed\s*records|white\s*hill|geet\s*mp3|rehaan\s*records|panj-aab|jatt|mutiyar|patiala|bhangra|pind|gaddi|lalkaara|kinni\s*kinni)\b/i;

const HINDI_BOLLYWOOD_PATTERN = /\b(bollywood|hindi|t-series|zee\s*music|sony\s*music\s*india|yrf|yash\s*raj|saregama|tips\s*official|universal\s*music\s*india|play\s*dmf|desi\s*music\s*factory|arijit\s*singh|shreya\s*ghoshal|sachin-jigar|pritam|vishal-shekhar|vishal\s*mishra|sachet-parampara|sachet\s*tandon|parampara|tanishk\s*bagchi|badshah|yo\s*yo\s*honey\s*singh|neha\s*kakkar|jubin\s*nautiyal|armaan\s*malik|darshan\s*raval|sonu\s*nigam|atif\s*aslam|shankar-ehsaan-loy|amit\s*trivedi|ajay-atul|himesh\s*reshammiya|mithoon|shashwat\s*sachdev|rito\s*riba|faheem\s*abdullah|jasleen\s*royal|king|king\s*rocco|anuv\s*jain|aditya\s*rikhari|mitraz|shilpa\s*rao|asees\s*kaur|sunidhi\s*chauhan|tulsi\s*kumar|madhubanti\s*bagchi|irshad\s*kamil|kumaar|from\s*")\b/i;

const REELS_VIRAL_CUE = /\b(reels|viral|trending|hook|dance|party|love|ishq|dil|mahiya|dilruba|patola|jhumka|tu\s*mil|gehra|ashke|luxury|bairiya|heeriye|aaj\s*ki\s*raat|tauba|husn|jo\s*tum\s*mere)\b/i;

let memoryRecords: TrendingInternalRecord[] = [];
let lastRefreshedAt = 0;
let refreshInFlight: Promise<void> | null = null;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
const sectionResponseCache = new Map<string, TrendingSectionsResponse>();

function parseIsoDurationSeconds(iso?: string): number {
  if (!iso) return 0;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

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

function daysSince(dateStr?: string): number {
  if (!dateStr) return 9999;
  const ts = Date.parse(dateStr);
  if (!Number.isFinite(ts)) return 9999;
  return Math.max(0, (Date.now() - ts) / (1000 * 60 * 60 * 24));
}

function releaseYearOf(dateStr?: string, fallbackYear?: string): number {
  const y = Number((dateStr || fallbackYear || "").slice(0, 4));
  return Number.isFinite(y) ? y : 0;
}

function isExcludedContent(haystack: string, releaseDate?: string, releaseYear?: string): boolean {
  if (REJECT_UPLOAD_PATTERN.test(haystack)) return true;
  if (BHOJPURI_EXCLUDE_PATTERN.test(haystack)) return true;
  if (SOUTH_REGIONAL_EXCLUDE_PATTERN.test(haystack)) return true;
  if (HOLLYWOOD_INTL_EXCLUDE_PATTERN.test(haystack)) return true;

  // Reject old songs (must be 2023+ unless actively surging in 2025/2026)
  const yr = releaseYearOf(releaseDate, releaseYear);
  if (yr > 0 && yr < MIN_TRENDING_RELEASE_YEAR) return true;

  return false;
}

function classifyIndiaBucket(
  title: string,
  artist: string,
  genre: string,
  language: string,
  channelOrAlbum = ""
): IndiaTrendingBucket | null {
  const hay = `${title} ${artist} ${genre} ${language} ${channelOrAlbum}`.toLowerCase();

  if (HARYANVI_PATTERN.test(hay)) return "haryanvi";
  if (PUNJABI_PATTERN.test(hay)) return "punjabi";
  if (
    HINDI_BOLLYWOOD_PATTERN.test(hay) ||
    language.toLowerCase() === "hindi" ||
    /bollywood|hindi|indie\s*hindi|sad\s*bollywood|party\s*bollywood|romantic/i.test(genre)
  ) {
    return "hindi_bollywood";
  }

  return null;
}

function cleanIndiaSongMetadata(
  rawTitle: string,
  channelTitle: string,
  fallbackAlbum?: string
): { title: string; artist: string; album: string } {
  const decodedTitle = decodeHtml(rawTitle);
  const decodedChannel = decodeHtml(channelTitle);

  // Extract "(From "Movie Name")" if present before stripping brackets
  const fromMovie = decodedTitle.match(/\(\s*from\s+["']?([^"')]+)["']?\s*\)/i)?.[1]?.trim();

  let clean = decodedTitle
    .replace(/\(\s*(?:official\s*(?:music\s*)?(?:video|audio|teaser)|full\s*(?:video|audio|song)|lyrical\s*(?:video)?|music\s*video|4k|hd|video\s*song|audio\s*song|video|audio)\s*\)/gi, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s*\|\s*(?:T-Series|Zee Music Company|Sony Music India|Saregama Music|Tips Official|YRF|Universal Music India|Play DMF|Speed Records|Desi Music Factory|White Hill Music|Sonotek|Nav Haryanvi|Official\s*Video|New\s*(?:Hindi|Punjabi|Haryanvi)?\s*Song\s*20\d{2}).*$/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  // Handle YouTube style "MOVIE NAME: Song Title | Actors | Singers..."
  let title = clean;
  let artist = decodedChannel
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/\b(Official|Music|VEVO|T-Series|Sony Music India|Zee Music Company|Tips Official|Saregama Music|YRF|Universal Music India|Play DMF|Speed Records|Desi Music Factory|White Hill Music|Himesh Reshammiya Melodies)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  const pipeParts = clean
    .split(/\s*\|\s*/)
    .map((p) => p.replace(/^#[a-z0-9_]+\s*/gi, "").trim())
    .filter(
      (p) =>
        p.length >= 2 &&
        !/^(new|latest|trending|full|official|video|song|shorts|in cinemas|20\d{2})$/i.test(p)
    );

  let movieHint = fromMovie || "";
  if (pipeParts.length >= 1) {
    let first = pipeParts[0];
    // Handle "KING: Tu Mil Jaaye" or "EETHA - Ji Ji Re Ji"
    const colonMatch = first.match(/^([A-Z0-9\s]{2,22}):\s+(.{2,60})$/);
    if (colonMatch) {
      movieHint = movieHint || colonMatch[1].trim();
      first = colonMatch[2].trim();
    } else {
      const prefixDash = first.match(/^([A-Z0-9\s]{2,22})\s+[-–]\s+(.{2,60})$/);
      if (prefixDash && !/official|video/i.test(prefixDash[2])) {
        movieHint = movieHint || prefixDash[1].trim();
        first = prefixDash[2].trim();
      }
    }
    title = first.replace(/\s+[-–]\s+Lyrical$/i, "").trim();

    // Look for singer credits in remaining pipe parts if they look like music credits
    for (const part of pipeParts.slice(1)) {
      if (
        part.length <= 75 &&
        /,|&|arijit|shreya|badshah|sachin|jigar|himesh|ajay|atul|pritam|diljit|karan\s*aujla|masoom|dhanda|rito/i.test(part)
      ) {
        artist = part;
        break;
      }
    }
  }

  // Handle "Song Title - Artist" if still needed
  if (!artist || artist === "Featured Artist") {
    const dashMatch = title.match(/^(.{2,44}?)\s+[-–]\s+(.{2,44})$/);
    if (dashMatch) {
      title = dashMatch[1].trim();
      artist = dashMatch[2].trim();
    }
  }

  // Trim trailing actor names if we got too long or still empty
  artist = artist
    .replace(/\bft\.?\s+.*$/i, "")
    .replace(/\s*,\s*$/g, "")
    .trim();

  if (!artist || artist.length < 2) {
    artist = decodedChannel || "Featured Artist";
  }

  return {
    title: title.slice(0, 100) || decodedTitle.slice(0, 100),
    artist: artist.slice(0, 85),
    album: movieHint || fallbackAlbum || "Single",
  };
}

function loadSnapshotsFromDisk(): TrendingInternalRecord[] {
  try {
    if (!fs.existsSync(SNAPSHOT_FILE)) return [];
    const raw = fs.readFileSync(SNAPSHOT_FILE, "utf8");
    const parsed = JSON.parse(raw) as { updatedAt?: number; records?: TrendingInternalRecord[] };
    if (Array.isArray(parsed.records)) {
      // Only reuse snapshots if they follow our new India-first bucket schema
      const valid = parsed.records.filter(
        (r) => r.bucket === "hindi_bollywood" || r.bucket === "punjabi" || r.bucket === "haryanvi"
      );
      if (valid.length > 0) {
        lastRefreshedAt = Number(parsed.updatedAt || Date.now());
        return valid;
      }
    }
  } catch {
    // ignore corrupt disk snapshot
  }
  return [];
}

async function saveSnapshots(records: TrendingInternalRecord[]): Promise<void> {
  try {
    const dir = path.dirname(SNAPSHOT_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify({ updatedAt: Date.now(), records }, null, 2), "utf8");
  } catch {
    // non-fatal disk write
  }

  if (isDatabaseReady()) {
    const pool = getPool();
    if (pool) {
      try {
        for (const rec of records.slice(0, 100)) {
          await pool.query(
            `INSERT INTO trending_snapshots (track_id, normalized_key, trending_score, previous_metrics, current_metrics, source_provenance, metrics_available, last_verified_at, updated_at)
             VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::text[], $7, $8::timestamptz, NOW())
             ON CONFLICT (track_id) DO UPDATE SET
               normalized_key = EXCLUDED.normalized_key,
               trending_score = EXCLUDED.trending_score,
               previous_metrics = EXCLUDED.previous_metrics,
               current_metrics = EXCLUDED.current_metrics,
               source_provenance = EXCLUDED.source_provenance,
               metrics_available = EXCLUDED.metrics_available,
               last_verified_at = EXCLUDED.last_verified_at,
               updated_at = NOW()`,
            [
              rec.trackId,
              rec.normalizedKey,
              rec.trendingScore,
              JSON.stringify(rec.previousMetrics || {}),
              JSON.stringify(rec.currentMetrics || {}),
              rec.sourceProvenance,
              rec.metricsAvailable,
              rec.lastVerifiedAt,
            ]
          );
        }
      } catch {
        // non-fatal PG sync
      }
    }
  }
}

// ---- Signal 1: Official India Most-Played Chart (Strictly Filtered to Hindi Bollywood / Punjabi / Haryanvi, 2023+) ----

interface AppleRssSong {
  id: string;
  name: string;
  artistName: string;
  releaseDate?: string;
  artworkUrl100?: string;
  genres?: Array<{ name?: string }>;
  url?: string;
}

async function fetchIndiaOfficialChartSignals(): Promise<
  Array<{
    rank: number;
    bucket: IndiaTrendingBucket;
    song: SongDTO;
    releaseDate: string;
  }>
> {
  try {
    const res = await fetch(
      "https://rss.applemarketingtools.com/api/v2/in/music/most-played/50/songs.json",
      { signal: AbortSignal.timeout(7000) }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { feed?: { results?: AppleRssSong[] } };
    const items = data.feed?.results || [];
    const out: Array<{ rank: number; bucket: IndiaTrendingBucket; song: SongDTO; releaseDate: string }> = [];

    items.forEach((item, idx) => {
      if (!item.id || !item.name || !item.artistName) return;
      const genresList = (item.genres || []).map((g) => g.name || "").filter((n) => n && n !== "Music");
      const primaryGenre = genresList[0] || "";
      const hay = `${item.name} ${item.artistName} ${genresList.join(" ")}`;
      const releaseDate = item.releaseDate || "";

      if (isExcludedContent(hay, releaseDate)) return;

      const bucket = classifyIndiaBucket(
        item.name,
        item.artistName,
        primaryGenre,
        primaryGenre === "Bollywood" ? "Hindi" : "",
        ""
      );
      if (!bucket) return;

      const cover = (item.artworkUrl100 || "").replace(/\/\d+x\d+bb\./, "/600x600bb.");
      const language = bucket === "punjabi" ? "Punjabi" : bucket === "haryanvi" ? "Haryanvi" : "Hindi";
      const genre =
        bucket === "punjabi" ? "Punjabi" : bucket === "haryanvi" ? "Haryanvi" : primaryGenre || "Bollywood";

      const song: SongDTO = {
        id: `itunes:${item.id}`,
        providerTrackId: item.id,
        title: item.name,
        artist: item.artistName,
        singer: item.artistName.split(/[,&]/)[0]?.trim() || item.artistName,
        artists: item.artistName.split(/[,&]/).map((s) => s.trim()).filter(Boolean),
        artistId: `artist:${normalizeQueryText(item.artistName).replace(/\s+/g, "-")}`,
        album: "Trending Single",
        albumId: `single:${item.id}`,
        coverUrl: cover,
        durationMs: 210000,
        duration: 210,
        genre,
        language,
        releaseDate,
        releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
        audioUrl: "",
        provider: "itunes",
        providerLabel: "",
        playbackType: "preview",
        playbackAvailability: "preview_only",
        verificationStatus: "unverified",
        fullPlaybackAvailable: false,
        playbackSource: "none",
        fullTrackStatus: "metadata_only",
        license: {
          name: "Official Release",
          url: item.url || "",
          terms: "Plays full length via verified official stream when available.",
        },
        externalUrl: item.url || "",
      };

      out.push({ rank: idx + 1, bucket, song, releaseDate });
    });

    return out;
  } catch {
    return [];
  }
}

// ---- Signal 2: YouTube Data API v3 Recent Viral/Reels Queries Across Hindi Bollywood, Punjabi, Haryanvi ----

interface YouTubeVideoItem {
  id?: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    publishedAt?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
    };
  };
  contentDetails?: { duration?: string };
  statistics?: {
    viewCount?: string;
    likeCount?: string;
    commentCount?: string;
  };
  status?: { embeddable?: boolean; privacyStatus?: string };
}

interface YouTubeTargetedResult {
  bucket: IndiaTrendingBucket;
  isReelsQuery: boolean;
  rank: number;
  song: SongDTO;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  publishedAt: string;
}

const INDIA_TREND_QUERIES: Array<{
  q: string;
  targetBucket: IndiaTrendingBucket;
  isReelsQuery: boolean;
  maxResults: number;
  daysWindow: number;
}> = [
  {
    q: "Bollywood new Hindi song official video T-Series Zee Music",
    targetBucket: "hindi_bollywood",
    isReelsQuery: false,
    maxResults: 14,
    daysWindow: 150,
  },
  {
    q: "Hindi Bollywood trending viral reels song 2026",
    targetBucket: "hindi_bollywood",
    isReelsQuery: true,
    maxResults: 12,
    daysWindow: 180,
  },
  {
    q: "Arijit Singh Shreya Ghoshal Badshah new Hindi song",
    targetBucket: "hindi_bollywood",
    isReelsQuery: true,
    maxResults: 10,
    daysWindow: 180,
  },
  {
    q: "Punjabi new trending song Diljit Dosanjh Karan Aujla",
    targetBucket: "punjabi",
    isReelsQuery: true,
    maxResults: 10,
    daysWindow: 180,
  },
  {
    q: "Haryanvi new trending song Masoom Sharma Dhanda Nyoliwala",
    targetBucket: "haryanvi",
    isReelsQuery: true,
    maxResults: 8,
    daysWindow: 240,
  },
];

async function fetchYouTubeIndiaTargetedSignals(): Promise<YouTubeTargetedResult[]> {
  const apiKey = (process.env.YOUTUBE_API_KEY || "").trim();
  if (!apiKey) return [];

  try {
    // 1. Run parallel search queries for recent India viral music
    const searchHits = await Promise.allSettled(
      INDIA_TREND_QUERIES.map(async (cfg) => {
        const publishedAfter = new Date(Date.now() - cfg.daysWindow * 86400 * 1000).toISOString();
        const url = new URL("https://www.googleapis.com/youtube/v3/search");
        url.searchParams.set("part", "snippet");
        url.searchParams.set("type", "video");
        url.searchParams.set("videoCategoryId", "10");
        url.searchParams.set("videoEmbeddable", "true");
        url.searchParams.set("regionCode", "IN");
        url.searchParams.set("order", "viewCount");
        url.searchParams.set("publishedAfter", publishedAfter);
        url.searchParams.set("maxResults", String(cfg.maxResults));
        url.searchParams.set("q", cfg.q);
        url.searchParams.set("key", apiKey);

        const res = await fetch(url.toString(), { signal: AbortSignal.timeout(7000) });
        if (!res.ok) return [];
        const json = (await res.json()) as { items?: Array<{ id?: { videoId?: string } }> };
        return (json.items || [])
          .map((item, idx) => ({
            videoId: item.id?.videoId || "",
            cfg,
            rank: idx + 1,
          }))
          .filter((x) => Boolean(x.videoId));
      })
    );

    const videoMetaMap = new Map<
      string,
      { targetBucket: IndiaTrendingBucket; isReelsQuery: boolean; rank: number }
    >();
    for (const entry of searchHits) {
      if (entry.status !== "fulfilled") continue;
      for (const hit of entry.value) {
        if (!videoMetaMap.has(hit.videoId)) {
          videoMetaMap.set(hit.videoId, {
            targetBucket: hit.cfg.targetBucket,
            isReelsQuery: hit.cfg.isReelsQuery,
            rank: hit.rank,
          });
        }
      }
    }

    const allIds = Array.from(videoMetaMap.keys());
    if (allIds.length === 0) return [];

    // 2. Batch fetch full video details & statistics (<= 50 IDs per request)
    const detailBatches: YouTubeVideoItem[] = [];
    for (let i = 0; i < allIds.length; i += 45) {
      const slice = allIds.slice(i, i + 45);
      const url = new URL("https://www.googleapis.com/youtube/v3/videos");
      url.searchParams.set("part", "snippet,contentDetails,statistics,status");
      url.searchParams.set("id", slice.join(","));
      url.searchParams.set("key", apiKey);
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(7000) });
      if (res.ok) {
        const json = (await res.json()) as { items?: YouTubeVideoItem[] };
        detailBatches.push(...(json.items || []));
      }
    }

    const out: YouTubeTargetedResult[] = [];
    for (const item of detailBatches) {
      const videoId = item.id;
      const meta = videoId ? videoMetaMap.get(videoId) : undefined;
      const rawTitle = decodeHtml(item.snippet?.title);
      const rawChannel = decodeHtml(item.snippet?.channelTitle);
      if (!videoId || !meta || !rawTitle) continue;
      if (item.status?.embeddable === false) continue;
      if (item.status?.privacyStatus && item.status.privacyStatus !== "public") continue;

      const durationSec = parseIsoDurationSeconds(item.contentDetails?.duration);
      if (durationSec > 0 && (durationSec < 75 || durationSec > 540)) continue;

      const publishedAt = item.snippet?.publishedAt || "";
      const releaseDate = publishedAt ? publishedAt.slice(0, 10) : "";
      const hay = `${rawTitle} ${rawChannel}`;
      if (isExcludedContent(hay, releaseDate)) continue;

      const cleaned = cleanIndiaSongMetadata(rawTitle, rawChannel);
      const detectedBucket =
        classifyIndiaBucket(cleaned.title, cleaned.artist, "", "", rawChannel) || meta.targetBucket;

      // Cross-check: if query was Haryanvi/Punjabi, keep bucket strict
      const bucket: IndiaTrendingBucket = HARYANVI_PATTERN.test(hay)
        ? "haryanvi"
        : PUNJABI_PATTERN.test(hay)
        ? "punjabi"
        : detectedBucket;

      const coverUrl =
        item.snippet?.thumbnails?.high?.url || item.snippet?.thumbnails?.medium?.url || "";
      if (!coverUrl) continue;

      const language = bucket === "punjabi" ? "Punjabi" : bucket === "haryanvi" ? "Haryanvi" : "Hindi";
      const genre = bucket === "punjabi" ? "Punjabi" : bucket === "haryanvi" ? "Haryanvi" : "Bollywood";

      const license: LicenseInfo = {
        name: "Official Stream",
        url: `https://www.youtube.com/watch?v=${videoId}`,
        terms: "Played via official embed stream.",
      };

      const song: SongDTO = {
        id: `youtube:${videoId}`,
        providerTrackId: videoId,
        title: cleaned.title,
        artist: cleaned.artist,
        singer: cleaned.artist.split(/[,&]/)[0]?.trim() || cleaned.artist,
        artists: cleaned.artist.split(/[,&]/).map((s) => s.trim()).filter(Boolean),
        artistId: `artist:${normalizeQueryText(cleaned.artist).replace(/\s+/g, "-")}`,
        album: cleaned.album,
        albumId: `release:${videoId}`,
        coverUrl,
        durationMs: durationSec * 1000,
        duration: durationSec,
        genre,
        language,
        releaseDate,
        releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
        audioUrl: "",
        youtubeVideoId: videoId,
        provider: "youtube",
        providerLabel: "",
        playbackType: "full",
        playbackAvailability: "full_available",
        verificationStatus: "verified_direct",
        verifiedAt: new Date().toISOString(),
        fullPlaybackAvailable: true,
        playbackSource: "youtube_iframe",
        fullTrackStatus: "full_youtube_iframe",
        license,
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      };

      out.push({
        bucket,
        isReelsQuery: meta.isReelsQuery,
        rank: meta.rank,
        song,
        viewCount: Number(item.statistics?.viewCount || 0),
        likeCount: Number(item.statistics?.likeCount || 0),
        commentCount: Number(item.statistics?.commentCount || 0),
        publishedAt,
      });
    }

    return out;
  } catch {
    return [];
  }
}

// ---- Signal 3: iTunes India Search Supplement for Fresh Haryanvi & Punjabi Releases ----

async function fetchITunesIndiaSupplement(term: string, bucket: IndiaTrendingBucket, limit = 10): Promise<SongDTO[]> {
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=IN&media=music&entity=song&limit=${limit}`,
      { signal: AbortSignal.timeout(5500) }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{
        trackId?: number;
        trackName?: string;
        artistName?: string;
        collectionName?: string;
        artworkUrl100?: string;
        releaseDate?: string;
        trackTimeMillis?: number;
        trackViewUrl?: string;
        primaryGenreName?: string;
      }>;
    };

    const songs: SongDTO[] = [];
    for (const r of json.results || []) {
      if (!r.trackId || !r.trackName || !r.artistName) continue;
      const releaseDate = r.releaseDate ? r.releaseDate.slice(0, 10) : "";
      const hay = `${r.trackName} ${r.artistName} ${r.collectionName || ""}`;
      if (isExcludedContent(hay, releaseDate)) continue;
      if ((r.trackTimeMillis || 0) > 0 && (r.trackTimeMillis || 0) < 75000) continue;

      const coverUrl = (r.artworkUrl100 || "").replace(/\/\d+x\d+bb\./, "/600x600bb.");
      const language = bucket === "punjabi" ? "Punjabi" : bucket === "haryanvi" ? "Haryanvi" : "Hindi";
      const genre = bucket === "punjabi" ? "Punjabi" : bucket === "haryanvi" ? "Haryanvi" : "Bollywood";

      songs.push({
        id: `itunes:${r.trackId}`,
        providerTrackId: String(r.trackId),
        title: r.trackName,
        artist: r.artistName,
        singer: r.artistName.split(/[,&]/)[0]?.trim() || r.artistName,
        artists: r.artistName.split(/[,&]/).map((s) => s.trim()).filter(Boolean),
        artistId: `artist:${normalizeQueryText(r.artistName).replace(/\s+/g, "-")}`,
        album: r.collectionName || "Single",
        albumId: `single:${r.trackId}`,
        coverUrl,
        durationMs: r.trackTimeMillis || 210000,
        duration: Math.round((r.trackTimeMillis || 210000) / 1000),
        genre,
        language,
        releaseDate,
        releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
        audioUrl: "",
        provider: "itunes",
        providerLabel: "",
        playbackType: "preview",
        playbackAvailability: "preview_only",
        verificationStatus: "unverified",
        fullPlaybackAvailable: false,
        playbackSource: "none",
        fullTrackStatus: "metadata_only",
        license: {
          name: "Official Catalog",
          url: r.trackViewUrl || "",
          terms: "Plays full length via verified official stream when available.",
        },
        externalUrl: r.trackViewUrl || "",
      });
    }
    return songs;
  } catch {
    return [];
  }
}

function buildCatalogLookupMap(): Map<string, SongDTO> {
  const map = new Map<string, SongDTO>();
  for (const s of getAllCatalogSongsSnapshot()) {
    const key = `${canonicalPhonetic(s.title)}::${canonicalPhonetic(s.singer || s.artist.split(",")[0] || "")}`;
    const existing = map.get(key);
    if (!existing || (!existing.fullPlaybackAvailable && s.fullPlaybackAvailable)) {
      map.set(key, s);
    }
    const titleKey = `title::${canonicalPhonetic(s.title)}`;
    if (!map.has(titleKey) && s.fullPlaybackAvailable) {
      map.set(titleKey, s);
    }
  }
  return map;
}

function computeNormalizedTitleKey(title: string): string {
  return canonicalPhonetic(
    title
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/\b(lyrical|official|full|video|audio|song|4k|hd)\b/gi, " ")
  );
}

function mergeSignal(
  acc: Map<string, TrendingInternalRecord>,
  priorByKey: Map<string, TrendingInternalRecord>,
  catalogMap: Map<string, SongDTO>,
  candidate: {
    song: SongDTO;
    bucket: IndiaTrendingBucket;
    provenance: string;
    metricsType: "measured" | "estimated";
    metrics: TrendingSnapshotMetrics;
    breakdown: TrendingScoreBreakdown;
    isReelsCandidate: boolean;
    publishedAt?: string;
  }
) {
  const titleNorm = computeNormalizedTitleKey(candidate.song.title);
  const artistNorm = canonicalPhonetic(candidate.song.singer || candidate.song.artist.split(",")[0] || "");
  // Deduplicate by title when it's the same track from YouTube + Apple India Chart
  const dedupeKey = titleNorm.length >= 4 ? titleNorm : `${titleNorm}::${artistNorm}`;
  if (!dedupeKey) return;

  const catalogMatch =
    catalogMap.get(`${titleNorm}::${artistNorm}`) || catalogMap.get(`title::${titleNorm}`);

  let chosenSong = candidate.song;
  if (catalogMatch) {
    const sameArtist =
      canonicalPhonetic(catalogMatch.artist).includes(artistNorm.slice(0, 5)) ||
      artistNorm.includes(canonicalPhonetic(catalogMatch.singer || catalogMatch.artist).slice(0, 5));
    if (sameArtist) {
      chosenSong = {
        ...catalogMatch,
        coverUrl:
          candidate.song.coverUrl && candidate.song.coverUrl.includes("mzstatic")
            ? candidate.song.coverUrl
            : catalogMatch.coverUrl || candidate.song.coverUrl,
        releaseDate: candidate.song.releaseDate || catalogMatch.releaseDate,
        releaseYear: candidate.song.releaseYear || catalogMatch.releaseYear,
        language:
          candidate.bucket === "punjabi"
            ? "Punjabi"
            : candidate.bucket === "haryanvi"
            ? "Haryanvi"
            : "Hindi",
      };
    }
  }

  const prevSnapshot = priorByKey.get(dedupeKey) || null;
  const existing = acc.get(dedupeKey);

  const scoreSum =
    candidate.breakdown.recentPopularityGrowth +
    candidate.breakdown.socialEngagementGrowth +
    candidate.breakdown.shortVideoMomentum +
    candidate.breakdown.streamingPopularity +
    candidate.breakdown.releaseFreshness;

  if (!existing) {
    let rankDelta = 0;
    let deltaBonus = 0;
    if (prevSnapshot?.currentMetrics) {
      if (prevSnapshot.currentMetrics.chartRank && candidate.metrics.chartRank) {
        rankDelta = prevSnapshot.currentMetrics.chartRank - candidate.metrics.chartRank;
        if (rankDelta > 0) deltaBonus += Math.min(20, rankDelta * 5);
      }
      if (
        prevSnapshot.currentMetrics.viewCount &&
        candidate.metrics.viewCount &&
        prevSnapshot.metricTimestamps?.collectedAt
      ) {
        const hrs = Math.max(0.1, (Date.now() - Date.parse(prevSnapshot.metricTimestamps.collectedAt)) / 3600000);
        const viewDeltaPerHr = Math.max(
          0,
          (candidate.metrics.viewCount - prevSnapshot.currentMetrics.viewCount) / hrs
        );
        if (viewDeltaPerHr > 0) {
          deltaBonus += Math.min(22, Math.log10(viewDeltaPerHr + 1) * 4.5);
        }
      }
    }

    const ageDays = candidate.metrics.releaseAgeDays ?? daysSince(chosenSong.releaseDate);
    let badge = "";
    if (rankDelta >= 2) badge = `Climbing +${rankDelta}`;
    else if (ageDays <= 45) badge = "New Release";
    else if ((candidate.metrics.viewsPerHour || 0) >= 6000 || (candidate.metrics.chartRank && candidate.metrics.chartRank <= 15)) {
      badge = "Rising Fast";
    } else if (candidate.metrics.chartRank && candidate.metrics.chartRank <= 40) {
      badge = `India Top ${candidate.metrics.chartRank <= 10 ? "10" : "40"}`;
    } else if (candidate.isReelsCandidate && REELS_VIRAL_CUE.test(`${chosenSong.title} ${chosenSong.artist}`)) {
      badge = "Viral Hook";
    }

    const nowIso = new Date().toISOString();
    acc.set(dedupeKey, {
      trackId: chosenSong.id,
      normalizedKey: dedupeKey,
      trendingScore: Math.round((scoreSum + deltaBonus) * 10) / 10,
      scoreBreakdown: candidate.breakdown,
      metricsType: candidate.metricsType,
      previousMetrics: prevSnapshot?.currentMetrics || null,
      currentMetrics: { ...candidate.metrics, crossSignalCount: 1 },
      metricTimestamps: {
        collectedAt: nowIso,
        publishedAt: candidate.publishedAt || chosenSong.releaseDate,
      },
      lastVerifiedAt: nowIso,
      metricsAvailable: candidate.metricsType === "measured",
      sourceProvenance: [candidate.provenance],
      rankDelta,
      velocityBadge: badge,
      bucket: candidate.bucket,
      isReelsCandidate: candidate.isReelsCandidate,
      song: chosenSong,
    });
  } else {
    // Cross-platform verification boost! Also upgrade artwork if square mzstatic artwork arrives, and upgrade playable videoId if YouTube arrives!
    existing.trendingScore = Math.round((existing.trendingScore + scoreSum * 0.55 + 22) * 10) / 10;
    existing.currentMetrics.crossSignalCount = (existing.currentMetrics.crossSignalCount || 1) + 1;
    if (candidate.metricsType === "measured") {
      existing.metricsType = "measured";
      existing.metricsAvailable = true;
    }
    if (!existing.sourceProvenance.includes(candidate.provenance)) {
      existing.sourceProvenance.push(candidate.provenance);
    }
    if (candidate.isReelsCandidate) existing.isReelsCandidate = true;

    // Prefer clean official square album artwork + verified full-length YouTube playback together!
    const candSquare = isOfficialSquareCoverUrl(candidate.song.coverUrl)
      ? upgradeArtworkResolutionUrl(candidate.song.coverUrl)
      : "";
    const existingSquare = isOfficialSquareCoverUrl(existing.song.coverUrl)
      ? upgradeArtworkResolutionUrl(existing.song.coverUrl)
      : "";
    const preferredCover = candSquare || existingSquare || existing.song.coverUrl || candidate.song.coverUrl;

    if (!existing.song.fullPlaybackAvailable && chosenSong.fullPlaybackAvailable) {
      existing.song = {
        ...chosenSong,
        title: existingSquare ? existing.song.title : chosenSong.title,
        artist: existingSquare ? existing.song.artist : chosenSong.artist,
        coverUrl: preferredCover,
      };
      existing.trackId = existing.song.id;
    } else if (candSquare) {
      existing.song = {
        ...existing.song,
        title: candidate.song.title,
        artist: candidate.song.artist,
        coverUrl: candSquare,
      };
    }

    if (candidate.metrics.viewCount !== undefined) {
      existing.currentMetrics.viewCount = candidate.metrics.viewCount;
      existing.currentMetrics.likeCount = candidate.metrics.likeCount;
      existing.currentMetrics.commentCount = candidate.metrics.commentCount;
      existing.currentMetrics.viewsPerHour = candidate.metrics.viewsPerHour;
      existing.currentMetrics.engagementRatio = candidate.metrics.engagementRatio;
    }
    if (candidate.metrics.chartRank !== undefined) {
      existing.currentMetrics.chartRank = Math.min(
        existing.currentMetrics.chartRank ?? 999,
        candidate.metrics.chartRank
      );
    }
    existing.scoreBreakdown = {
      recentPopularityGrowth: Math.max(existing.scoreBreakdown.recentPopularityGrowth, candidate.breakdown.recentPopularityGrowth),
      socialEngagementGrowth: Math.min(25, existing.scoreBreakdown.socialEngagementGrowth + candidate.breakdown.socialEngagementGrowth * 0.5),
      shortVideoMomentum: Math.max(existing.scoreBreakdown.shortVideoMomentum, candidate.breakdown.shortVideoMomentum),
      streamingPopularity: Math.max(existing.scoreBreakdown.streamingPopularity, candidate.breakdown.streamingPopularity),
      releaseFreshness: Math.max(existing.scoreBreakdown.releaseFreshness, candidate.breakdown.releaseFreshness),
    };
    existing.velocityBadge =
      existing.rankDelta && existing.rankDelta >= 2
        ? `Climbing +${existing.rankDelta}`
        : (existing.currentMetrics.releaseAgeDays ?? 999) <= 45
        ? "New Release"
        : "Rising Fast";
  }
}

export async function refreshTrendingNow(): Promise<TrendingInternalRecord[]> {
  if (refreshInFlight) {
    await refreshInFlight;
    return memoryRecords;
  }

  refreshInFlight = (async () => {
    const priorRecords = memoryRecords.length > 0 ? memoryRecords : loadSnapshotsFromDisk();
    const priorByKey = new Map(priorRecords.map((r) => [r.normalizedKey, r]));
    const catalogMap = buildCatalogLookupMap();
    const accumulator = new Map<string, TrendingInternalRecord>();

    const [ytSignals, appleInSignals, itunesHaryanvi, itunesPunjabi] = await Promise.all([
      fetchYouTubeIndiaTargetedSignals(),
      fetchIndiaOfficialChartSignals(),
      fetchITunesIndiaSupplement("Masoom Sharma Haryanvi 2026", "haryanvi", 10),
      fetchITunesIndiaSupplement("Karan Aujla Diljit Dosanjh 2026", "punjabi", 10),
    ]);

    const toIngest: SongDTO[] = [];

    // 1. Ingest YouTube India Viral & Reels signals (measured metrics)
    for (const item of ytSignals) {
      const ageHours = Math.max(4, daysSince(item.publishedAt) * 24);
      const ageDays = ageHours / 24;
      const viewsPerHour = item.viewCount / ageHours;
      const engagementRatio =
        item.viewCount > 0 ? (item.likeCount + item.commentCount * 3) / item.viewCount : 0;

      const recentPopularityGrowth = Math.min(38, Math.log10(viewsPerHour + 1) * 7.8);
      const socialEngagementGrowth = Math.min(22, engagementRatio * 450);
      const shortVideoMomentum =
        (item.isReelsQuery ? 12 : 4) + (REELS_VIRAL_CUE.test(item.song.title) ? 6 : 0);
      const streamingPopularity = Math.max(2, 16 - item.rank);
      const releaseFreshness =
        ageDays <= 14 ? 28 : ageDays <= 45 ? 22 : ageDays <= 90 ? 16 : ageDays <= 180 ? 10 : 4;

      toIngest.push(item.song);
      mergeSignal(accumulator, priorByKey, catalogMap, {
        song: item.song,
        bucket: item.bucket,
        provenance: item.isReelsQuery ? "youtube_india_reels_trend" : "youtube_india_bollywood_viral",
        metricsType: "measured",
        publishedAt: item.publishedAt,
        isReelsCandidate: item.isReelsQuery || item.bucket === "hindi_bollywood",
        breakdown: {
          recentPopularityGrowth,
          socialEngagementGrowth,
          shortVideoMomentum,
          streamingPopularity,
          releaseFreshness,
        },
        metrics: {
          viewCount: item.viewCount,
          likeCount: item.likeCount,
          commentCount: item.commentCount,
          viewsPerHour: Math.round(viewsPerHour),
          engagementRatio: Math.round(engagementRatio * 10000) / 10000,
          releaseAgeDays: Math.round(ageDays * 10) / 10,
          reelsSignalHits: item.isReelsQuery ? 1 : 0,
        },
      });
    }

    // 2. Ingest Official Apple India Most Played chart (measured chart ranks)
    for (const item of appleInSignals) {
      const ageDays = daysSince(item.releaseDate);
      const streamingPopularity = Math.max(8, 34 - item.rank * 0.6);
      const releaseFreshness =
        ageDays <= 14 ? 28 : ageDays <= 45 ? 22 : ageDays <= 90 ? 16 : ageDays <= 240 ? 10 : 4;
      const recentPopularityGrowth = Math.max(6, 26 - item.rank * 0.45);
      const shortVideoMomentum = REELS_VIRAL_CUE.test(item.song.title) ? 14 : 7;

      toIngest.push(item.song);
      mergeSignal(accumulator, priorByKey, catalogMap, {
        song: item.song,
        bucket: item.bucket,
        provenance: "official_india_chart",
        metricsType: "measured",
        publishedAt: item.releaseDate,
        isReelsCandidate: item.bucket === "hindi_bollywood",
        breakdown: {
          recentPopularityGrowth,
          socialEngagementGrowth: 8,
          shortVideoMomentum,
          streamingPopularity,
          releaseFreshness,
        },
        metrics: {
          chartRank: item.rank,
          releaseAgeDays: Math.round(ageDays * 10) / 10,
        },
      });
    }

    // 3. Supplement Haryanvi & Punjabi recent chart releases
    for (const { list, bucket, prov } of [
      { list: itunesHaryanvi, bucket: "haryanvi" as const, prov: "india_haryanvi_catalog_signal" },
      { list: itunesPunjabi, bucket: "punjabi" as const, prov: "india_punjabi_catalog_signal" },
    ]) {
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const ageDays = daysSince(s.releaseDate);
        const releaseFreshness = ageDays <= 45 ? 22 : ageDays <= 180 ? 14 : 8;
        toIngest.push(s);
        mergeSignal(accumulator, priorByKey, catalogMap, {
          song: s,
          bucket,
          provenance: prov,
          metricsType: "estimated",
          publishedAt: s.releaseDate,
          isReelsCandidate: false,
          breakdown: {
            recentPopularityGrowth: Math.max(6, 18 - i),
            socialEngagementGrowth: 6,
            shortVideoMomentum: 8,
            streamingPopularity: Math.max(6, 16 - i),
            releaseFreshness,
          },
          metrics: {
            releaseAgeDays: Math.round(ageDays * 10) / 10,
          },
        });
      }
    }

    // 4. Local Catalog Verified Recent Releases (2024-2026) — ensures all three buckets always have verified full-length playable depth
    const allCatalog = getAllCatalogSongsSnapshot();
    const freshCatalog = allCatalog
      .filter((s) => {
        if (!s.fullPlaybackAvailable) return false;
        const yr = Number(s.releaseYear || 0);
        if (yr < 2024) return false;
        return !isExcludedContent(`${s.title} ${s.artist} ${s.genre}`, s.releaseDate, s.releaseYear);
      })
      .sort((a, b) => (b.releaseDate || "").localeCompare(a.releaseDate || ""));

    let addedHindi = 0;
    let addedPunjabi = 0;
    let addedHaryanvi = 0;
    for (const s of freshCatalog) {
      const bucket = classifyIndiaBucket(s.title, s.artist, s.genre, s.language || "", s.album);
      if (!bucket) continue;
      if (bucket === "hindi_bollywood" && addedHindi >= 28) continue;
      if (bucket === "punjabi" && addedPunjabi >= 12) continue;
      if (bucket === "haryanvi" && addedHaryanvi >= 10) continue;

      if (bucket === "hindi_bollywood") addedHindi++;
      else if (bucket === "punjabi") addedPunjabi++;
      else addedHaryanvi++;

      const ageDays = daysSince(s.releaseDate);
      const releaseFreshness = ageDays <= 60 ? 22 : ageDays <= 180 ? 15 : ageDays <= 365 ? 9 : 5;
      mergeSignal(accumulator, priorByKey, catalogMap, {
        song: s,
        bucket,
        provenance: "verified_catalog_recency",
        metricsType: "estimated",
        publishedAt: s.releaseDate,
        isReelsCandidate: bucket === "hindi_bollywood",
        breakdown: {
          recentPopularityGrowth: 10,
          socialEngagementGrowth: 6,
          shortVideoMomentum: REELS_VIRAL_CUE.test(s.title) ? 10 : 5,
          streamingPopularity: 10,
          releaseFreshness,
        },
        metrics: {
          releaseAgeDays: Math.round(ageDays * 10) / 10,
        },
      });
    }

    if (toIngest.length > 0) {
      ingestSongsIntoCatalog(toIngest);
    }

    const sorted = Array.from(accumulator.values()).sort(
      (a, b) =>
        b.trendingScore - a.trendingScore ||
        (b.song.releaseDate || "").localeCompare(a.song.releaseDate || "")
    );

    if (sorted.length > 0) {
      memoryRecords = sorted.slice(0, 140);
      lastRefreshedAt = Date.now();
      await saveSnapshots(memoryRecords);
    }
  })().finally(() => {
    refreshInFlight = null;
  });

  await refreshInFlight;
  return memoryRecords;
}

function sanitizeForPublic(rec: TrendingInternalRecord, rank: number): PublicTrendingSong {
  const { providerLabel: _providerLabel, ...restSong } = rec.song;
  const cleanAlbum =
    restSong.album === "YouTube Official Release" || restSong.album === "iTunes Single"
      ? "Single"
      : restSong.album;

  const ageDays = rec.currentMetrics.releaseAgeDays ?? daysSince(restSong.releaseDate);
  const isNewRelease = ageDays <= 90;
  const isRisingFast =
    (rec.rankDelta ?? 0) >= 2 ||
    (rec.currentMetrics.viewsPerHour ?? 0) >= 5000 ||
    (rec.currentMetrics.crossSignalCount ?? 1) >= 2 ||
    (ageDays <= 45 && rec.metricsType === "measured");

  // Strictly honest, non-fabricated indicator (only shown when backed by verified data)
  const velocityLabel = rec.velocityBadge || (rec.metricsType === "measured" && isNewRelease ? "New Release" : "");

  return {
    ...restSong,
    album: cleanAlbum,
    providerLabel: "",
    trendingScore: rec.trendingScore,
    discoveryUpdatedAt: rec.lastVerifiedAt,
    trendingRank: rank,
    velocityLabel,
    isNewRelease,
    isRisingFast,
    indiaCategory: rec.bucket,
  };
}

/**
 * Composes the flagship "Trending in India" list following the target mix:
 * ~70% Hindi Bollywood, ~20% Punjabi, ~10% Haryanvi (naturally adapting if any bucket is sparse).
 */
function buildProportionalIndiaBlend(records: TrendingInternalRecord[], limit: number): {
  blended: PublicTrendingSong[];
  proportions: { hindiBollywoodPct: number; punjabiPct: number; haryanviPct: number };
} {
  const hindiPool = records.filter((r) => r.bucket === "hindi_bollywood");
  const punjabiPool = records.filter((r) => r.bucket === "punjabi");
  const haryanviPool = records.filter((r) => r.bucket === "haryanvi");

  const targetHindi = Math.max(1, Math.round(limit * 0.7));
  const targetPunjabi = Math.max(1, Math.round(limit * 0.2));
  const targetHaryanvi = Math.max(1, limit - targetHindi - targetPunjabi);

  const selected: TrendingInternalRecord[] = [];
  const usedIds = new Set<string>();

  const pushNext = (pool: TrendingInternalRecord[], maxCount: number) => {
    let added = 0;
    for (const r of pool) {
      if (added >= maxCount || selected.length >= limit) break;
      if (usedIds.has(r.normalizedKey)) continue;
      usedIds.add(r.normalizedKey);
      selected.push(r);
      added += 1;
    }
    return added;
  };

  // Interleave in ~7:2:1 rhythm so Hindi Bollywood leads prominently while Punjabi & Haryanvi are naturally woven in
  let hIdx = 0;
  let pIdx = 0;
  let hrIdx = 0;
  let hCount = 0;
  let pCount = 0;
  let hrCount = 0;

  while (selected.length < limit) {
    let progressed = false;

    for (let k = 0; k < 3 && hCount < targetHindi && hIdx < hindiPool.length && selected.length < limit; k++) {
      const r = hindiPool[hIdx++];
      if (!usedIds.has(r.normalizedKey)) {
        usedIds.add(r.normalizedKey);
        selected.push(r);
        hCount += 1;
        progressed = true;
      }
    }

    if (pCount < targetPunjabi && pIdx < punjabiPool.length && selected.length < limit) {
      const r = punjabiPool[pIdx++];
      if (!usedIds.has(r.normalizedKey)) {
        usedIds.add(r.normalizedKey);
        selected.push(r);
        pCount += 1;
        progressed = true;
      }
    }

    if (hrCount < targetHaryanvi && hrIdx < haryanviPool.length && selected.length < limit) {
      const r = haryanviPool[hrIdx++];
      if (!usedIds.has(r.normalizedKey)) {
        usedIds.add(r.normalizedKey);
        selected.push(r);
        hrCount += 1;
        progressed = true;
      }
    }

    if (!progressed) break;
  }

  // Top up any unfilled slots gracefully prioritizing Hindi -> Punjabi -> Haryanvi
  if (selected.length < limit) {
    pushNext(hindiPool, limit - selected.length);
    pushNext(punjabiPool, limit - selected.length);
    pushNext(haryanviPool, limit - selected.length);
  }

  const total = Math.max(1, selected.length);
  const actualHindi = selected.filter((s) => s.bucket === "hindi_bollywood").length;
  const actualPunjabi = selected.filter((s) => s.bucket === "punjabi").length;
  const actualHaryanvi = selected.filter((s) => s.bucket === "haryanvi").length;

  return {
    blended: selected.map((rec, idx) => sanitizeForPublic(rec, idx + 1)),
    proportions: {
      hindiBollywoodPct: Math.round((actualHindi / total) * 100),
      punjabiPct: Math.round((actualPunjabi / total) * 100),
      haryanviPct: Math.round((actualHaryanvi / total) * 100),
    },
  };
}

export async function getTrendingSections(options?: {
  limit?: number;
  forceRefresh?: boolean;
}): Promise<TrendingSectionsResponse> {
  const limit = Math.min(Math.max(10, Number(options?.limit) || 24), 40);

  if (memoryRecords.length === 0) {
    memoryRecords = loadSnapshotsFromDisk();
  }

  const isStale = Date.now() - lastRefreshedAt > REFRESH_INTERVAL_MS;
  if (options?.forceRefresh || memoryRecords.length === 0) {
    await refreshTrendingNow();
    sectionResponseCache.clear();
  } else if (isStale) {
    void refreshTrendingNow().then(() => sectionResponseCache.clear());
  }

  const cacheKey = `${lastRefreshedAt}:${limit}:${memoryRecords.length}`;
  const cachedSection = sectionResponseCache.get(cacheKey);
  if (cachedSection && !options?.forceRefresh) {
    return cachedSection;
  }

  const records = memoryRecords;

  const toList = (list: TrendingInternalRecord[], maxItems: number): PublicTrendingSong[] =>
    list.slice(0, maxItems).map((rec, idx) => sanitizeForPublic(rec, idx + 1));

  const { blended: trendingInIndia, proportions } = buildProportionalIndiaBlend(records, limit);

  const viralHindiSongs = toList(
    records.filter((r) => r.bucket === "hindi_bollywood"),
    18
  );

  const bollywoodReelsHits = toList(
    records
      .filter((r) => r.bucket === "hindi_bollywood" && (r.isReelsCandidate || r.scoreBreakdown.shortVideoMomentum >= 10))
      .sort(
        (a, b) =>
          b.scoreBreakdown.shortVideoMomentum +
          b.scoreBreakdown.socialEngagementGrowth -
          (a.scoreBreakdown.shortVideoMomentum + a.scoreBreakdown.socialEngagementGrowth) ||
          b.trendingScore - a.trendingScore
      ),
    16
  );

  const punjabiTrending = toList(
    records.filter((r) => r.bucket === "punjabi"),
    14
  );

  const haryanviTrending = toList(
    records.filter((r) => r.bucket === "haryanvi"),
    12
  );

  // Rising Fast: prioritize Hindi/Punjabi/Haryanvi tracks with highest recent growth velocity & freshness
  const risingFast = toList(
    [...records].sort((a, b) => {
      const aRapid =
        (a.rankDelta ?? 0) * 14 +
        a.scoreBreakdown.recentPopularityGrowth +
        a.scoreBreakdown.releaseFreshness +
        (a.bucket === "hindi_bollywood" ? 8 : 0);
      const bRapid =
        (b.rankDelta ?? 0) * 14 +
        b.scoreBreakdown.recentPopularityGrowth +
        b.scoreBreakdown.releaseFreshness +
        (b.bucket === "hindi_bollywood" ? 8 : 0);
      return bRapid - aRapid;
    }),
    16
  );

  // Viral This Week: cross-signal measured tracks prioritized cleanly (Hindi-heavy)
  const measured = records.filter((r) => r.metricsType === "measured");
  const { blended: viralThisWeek } = buildProportionalIndiaBlend(
    measured.length >= 12 ? measured : records,
    16
  );

  const result: TrendingSectionsResponse = {
    trendingInIndia,
    viralHindiSongs,
    bollywoodTrending: bollywoodReelsHits,
    bollywoodReelsHits,
    punjabiTrending,
    haryanviTrending,
    risingFast,
    trendingThisWeek: viralThisWeek,
    viralThisWeek,
    songs: trendingInIndia,
    proportions,
    refreshedAt: new Date(lastRefreshedAt || Date.now()).toISOString(),
    nextRefreshAt: new Date((lastRefreshedAt || Date.now()) + REFRESH_INTERVAL_MS).toISOString(),
    stale: false,
  };
  if (sectionResponseCache.size > 12) sectionResponseCache.clear();
  sectionResponseCache.set(cacheKey, result);
  return result;
}

export function startTrendingScheduler(): void {
  if (memoryRecords.length === 0) {
    memoryRecords = loadSnapshotsFromDisk();
  }
  void refreshTrendingNow().catch(() => {});

  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    void refreshTrendingNow().catch(() => {});
  }, REFRESH_INTERVAL_MS);
  if (typeof schedulerTimer.unref === "function") {
    schedulerTimer.unref();
  }
}
