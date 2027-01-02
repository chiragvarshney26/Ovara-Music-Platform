import "dotenv/config";
import crypto from "crypto";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import zlib from "zlib";
import { GoogleGenAI } from "@google/genai";
import {
  deriveArtists,
  getITunesProvider,
  getJamendoProvider,
  getProviderStatuses,
  getSpotifyProvider,
  getTrackById,
  getYouTubeProvider,
  searchCatalogue,
} from "./server/providers/providerRegistry.ts";
import { SpotifyApiError } from "./server/providers/spotifyProvider.ts";
import type { ProviderId, SongDTO } from "./server/providers/types.ts";
import {
  checkDbHealth,
  closeDatabase,
  initDatabase,
  isDatabaseConfigured,
  isDatabaseReady,
  upsertSongs,
} from "./server/db/index.ts";
import { createAccountRouter } from "./server/routes/accountRoutes.ts";
import { createRateLimiter } from "./server/middleware/rateLimit.ts";
import {
  requireFirebaseAdmin,
  requireFirebaseAuth,
  tryAuthenticateFirebase,
} from "./server/services/firebaseAuthMiddleware.ts";
import {
  invalidatePlaybackCache,
  resolveFullLengthPlayback,
} from "./server/services/playbackResolver.ts";
import {
  attachVerifiedPlaybackToCatalogSong,
  bootstrapCentralizedCatalog,
  clearDeadYoutubeVideoId,
  getCatalogAlbums,
  getCatalogAlbumTracks,
  getCatalogArtists,
  getCatalogArtistTracks,
  getCatalogSongById,
  getCatalogStats,
  queryCatalogSongs,
  runHindiBollywoodImport,
} from "./server/services/catalogImporter.ts";
import { getArtistDiscography } from "./server/services/artistExpansionEngine.ts";
import { getNewReleasesFeed } from "./server/services/newReleaseEngine.ts";
import {
  buildArtistRadio,
  buildHomeFeed,
  queryHomeMoodCategory,
  queryHomePlaylistBySlug,
} from "./server/services/homeFeedService.ts";
import {
  auditMovieSoundtrackCollections,
  getMostListenedSoundtracksHome,
  getMovieSoundtrackBySlug,
  getSoundtrackPlaybackAudit,
  hydrateSoundtrackPlaybackCacheIntoCatalog,
  listMovieSoundtracks,
  recordSoundtrackListen,
  syncMovieSoundtracksFromProviders,
  upgradeMovieSoundtrackPlayback,
} from "./server/services/movieSoundtrackService.ts";
import { removeDeadVideoFromPlaybackCache } from "./server/services/soundtrackPlaybackCache.ts";
import {
  getDiscoveryStatus,
  runAutomatedCronTask,
  startAutomatedDiscoveryScheduler,
  stopAutomatedDiscoveryScheduler,
  type CronTaskParam,
} from "./server/services/autoDiscoveryScheduler.ts";
import {
  buildSelectedArtistSet,
  DEFAULT_RECOMMENDATION_WEIGHTS,
  generateContextAwareMix,
  getSmartNextRecommendations,
  inferProfile,
  matchesSelectedArtists,
  resolveQueriesLocalFirst,
  warmRecommendationIndexes,
  type RecommendationWeights,
} from "./server/services/recommendationEngine.ts";
import {
  generateDjSessionPlan,
  getDjArtistsDirectory,
  recalculateDjQueueRanges,
} from "./server/services/djSessionEngine.ts";
import {
  analyzeBatchForDjQueue,
  analyzeTrackStructure,
  saveClientAudioMeasurements,
} from "./server/services/songStructureAnalyzer.ts";
import {
  buildFastMetadataDjAnalysis,
  getAnalysisStatusMap,
  preAnalyzeQueueBackground,
} from "./server/services/dj/DJAnalysisCache.ts";
import { computeDjTrackDecision } from "./server/services/dj/DJDecisionEngine.ts";
import type { ManualRangeOverride, TransitionIntensity } from "./server/services/dj/types.ts";
import {
  selectOptimalSectionWindow,
  type TransitionPreset,
} from "./server/services/djCompatibilityEngine.ts";
import {
  getBhaktiArtistProfile,
  getBhaktiArtistsDirectory,
  getBhaktiCategories,
  getBhaktiCategoryMeta,
  getBhaktiExperienceBySlug,
  getBhaktiExperiencesList,
  getBhaktiOverview,
  getBhaktiRecommendations,
  getBhaktiSongById,
  queryBhaktiSongs,
  warmBhaktiCatalogIndex,
} from "./server/services/bhaktiService.ts";
import {
  ensureSearchIndex,
  getInstantSearchSuggestions,
  getPersonalizedExploreRecommendations,
  smartSearch,
} from "./server/services/searchEngine.ts";
import {
  getTrendingSections,
  refreshTrendingNow,
} from "./server/services/trendingService.ts";
import { getLyricsDiagnosticsSnapshot, lookupTrackLyrics } from "./server/services/lyricsService.ts";
import {
  enrichUnfoldedCreditsAndPortraits,
  isAllowedPosterImageUrl,
} from "./server/services/unfoldedCreditsService.ts";
import {
  getMediaProxyStats,
  getOptimizedRemoteImage,
  snapWidth,
} from "./server/services/imageProxyService.ts";
import {
  getImageKitAuthParams,
  getImageKitStatus,
  isImageKitConfigured,
  uploadAvatarToImageKit,
} from "./server/services/imagekitService.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

function buildAllowedOrigins(): Set<string> {
  const devDefaults = IS_PROD
    ? []
    : [
        "http://localhost:3000",
        "http://localhost:5173",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:5173",
      ];

  const fromEnv = [
    process.env.ALLOWED_ORIGINS || "",
    process.env.CORS_ORIGINS || "",
  ]
    .join(",")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter((o) => o && o !== "*");

  const candidateHosts = [
    process.env.APP_URL,
    process.env.FRONTEND_URL,
    process.env.VERCEL_FRONTEND_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
    process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : "",
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "",
  ]
    .map((u) => (u || "").trim().replace(/\/+$/, ""))
    .filter(Boolean);

  return new Set<string>([...devDefaults, ...fromEnv, ...candidateHosts]);
}

const ALLOWED_ORIGINS = buildAllowedOrigins();
const ALLOW_VERCEL_PREVIEWS = process.env.CORS_ALLOW_VERCEL_PREVIEWS === "true";

function isOriginAllowed(origin: string, reqHost?: string): boolean {
  const normalized = origin.replace(/\/+$/, "");
  if (ALLOWED_ORIGINS.has(normalized)) return true;

  if (ALLOW_VERCEL_PREVIEWS && /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(normalized)) {
    return true;
  }

  // Same-origin match against request Host header (covers preview & Vercel deployment host safely)
  if (reqHost) {
    try {
      const parsed = new URL(normalized);
      if (parsed.host.toLowerCase() === reqHost.toLowerCase()) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  // Allow Google Sign-In OAuth popups cleanly
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  if (IS_PROD && (req.secure || req.headers["x-forwarded-proto"] === "https")) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

function corsMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  const reqHost = typeof req.headers.host === "string" ? req.headers.host : undefined;
  if (origin && isOriginAllowed(origin, reqHost)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept, X-Requested-With");
    res.setHeader("Access-Control-Max-Age", "600");
  }

  if (req.method === "OPTIONS") {
    res.status(origin && !isOriginAllowed(origin, reqHost) ? 403 : 204).end();
    return;
  }
  next();
}

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:application\/(?:json|javascript|xml|ld\+json|manifest\+json)|text\/|image\/svg\+xml)/i;

function compressionMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.method === "HEAD" || req.method === "OPTIONS") {
    next();
    return;
  }

  const acceptEncoding = String(req.headers["accept-encoding"] || "");
  const supportsBr = /\bbr\b/i.test(acceptEncoding);
  const supportsGzip = /\bgzip\b/i.test(acceptEncoding);
  if (!supportsBr && !supportsGzip) {
    next();
    return;
  }

  const origSend = res.send.bind(res);
  res.send = ((body?: unknown) => {
    try {
      if (
        res.headersSent ||
        res.getHeader("Content-Encoding") ||
        res.statusCode === 204 ||
        res.statusCode === 304 ||
        body === undefined ||
        body === null
      ) {
        return origSend(body as any);
      }

      const contentType = String(res.getHeader("Content-Type") || "");
      let payload: Buffer | null = null;
      if (Buffer.isBuffer(body)) {
        if (!contentType || !COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) {
          return origSend(body);
        }
        payload = body;
      } else if (typeof body === "string") {
        if (contentType && !COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) {
          return origSend(body);
        }
        payload = Buffer.from(body, "utf8");
      } else if (typeof body === "object") {
        res.setHeader("Content-Type", contentType || "application/json; charset=utf-8");
        payload = Buffer.from(JSON.stringify(body), "utf8");
      }

      if (!payload || payload.length < 1024) {
        return origSend(body as any);
      }

      const compressed = supportsBr
        ? zlib.brotliCompressSync(payload, {
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
          })
        : zlib.gzipSync(payload, { level: 6 });

      if (compressed.length >= payload.length) {
        return origSend(body as any);
      }

      const encoding = supportsBr ? "br" : "gzip";
      res.setHeader("Content-Encoding", encoding);
      res.vary("Accept-Encoding");
      res.removeHeader("Content-Length");
      res.setHeader("Content-Length", String(compressed.length));
      return origSend(compressed);
    } catch {
      return origSend(body as any);
    }
  }) as Response["send"];

  next();
}

function apiCacheControlMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.method !== "GET") {
    res.setHeader("Cache-Control", "no-store");
    next();
    return;
  }

  const p = req.path.toLowerCase();
  // Never cache private, auth, account, cron, playback resolution, or mutation-adjacent routes
  if (
    p.startsWith("/account") ||
    p.startsWith("/auth") ||
    p.startsWith("/cron") ||
    p.includes("/playback") ||
    p.startsWith("/providers")
  ) {
    res.setHeader("Cache-Control", "no-store");
    next();
    return;
  }

  if (
    p === "/music/trending" ||
    p === "/music/artists" ||
    p === "/music/albums" ||
    p === "/music/new-releases" ||
    p.startsWith("/music/categories/") ||
    p === "/bhakti/overview" ||
    p === "/bhakti/categories" ||
    p.startsWith("/bhakti/categories/") ||
    p === "/bhakti/artists" ||
    p.startsWith("/bhakti/artists/") ||
    p === "/bhakti/experiences" ||
    p.startsWith("/bhakti/experiences/") ||
    p === "/ai-dj/artists"
  ) {
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  } else if (p === "/unfolded/poster-image") {
    res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
  } else if (p === "/media/img") {
    res.setHeader("Cache-Control", "public, max-age=604800, immutable");
    res.vary("Accept");
  } else if (
    p === "/lyrics" ||
    p === "/music/lyrics"
  ) {
    res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=3600");
  } else if (
    p === "/music/search" ||
    p === "/music/search/suggest" ||
    p === "/bhakti/search" ||
    p === "/bhakti/songs" ||
    p === "/catalog/songs"
  ) {
    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
  } else if (p === "/health") {
    res.setHeader("Cache-Control", "public, max-age=10");
  }

  next();
}

const CATEGORY_QUERIES: Record<string, { term: string; country: string; genreLabel: string }> = {
  trending: { term: "Arijit Singh The Weeknd Diljit Dosanjh hits", country: "IN", genreLabel: "Trending" },
  bollywood: { term: "bollywood hits arijit singh pritam", country: "IN", genreLabel: "Bollywood" },
  hollywood: { term: "top pop hits 2025 billboard", country: "US", genreLabel: "Hollywood" },
  punjabi: { term: "punjabi hits diljit dosanjh karan aujla", country: "IN", genreLabel: "Punjabi" },
  haryanvi: { term: "haryanvi hits masoom sharma renuka panwar", country: "IN", genreLabel: "Haryanvi" },
  hindi: { term: "hindi romantic songs shreya ghoshal", country: "IN", genreLabel: "Hindi" },
  english: { term: "english pop rock hits", country: "US", genreLabel: "English" },
  bhajans: { term: "krishna bhajan shiva mantra devotional", country: "IN", genreLabel: "Bhajans" },
  bhajan: { term: "krishna bhajan shiva mantra devotional", country: "IN", genreLabel: "Bhajan" },
  devotional: { term: "hindi devotional aarti mantra", country: "IN", genreLabel: "Devotional" },
  lofi: { term: "lofi chill beats study", country: "US", genreLabel: "LoFi" },
  "hip-hop": { term: "hip hop rap hits drake kendrick", country: "US", genreLabel: "Hip-Hop" },
  edm: { term: "electronic dance edm festival hits", country: "US", genreLabel: "EDM" },
  classical: { term: "indian classical flute sitar instrumental", country: "IN", genreLabel: "Classical" },
  instrumental: { term: "acoustic piano cello instrumental calm", country: "US", genreLabel: "Instrumental" },
  romantic: { term: "romantic love ballads hindi english", country: "IN", genreLabel: "Romantic" },
  party: { term: "bollywood party dance hits badshah", country: "IN", genreLabel: "Party" },
  chill: { term: "chill acoustic hindi lofi indie", country: "IN", genreLabel: "Chill" },
  sad: { term: "hindi sad heartbreak songs arijit", country: "IN", genreLabel: "Sad" },
  workout: { term: "workout gym motivation hindi punjabi", country: "IN", genreLabel: "Workout" },
  happy: { term: "feel good bollywood upbeat hits", country: "IN", genreLabel: "Happy" },
  heartbreak: { term: "heartbreak sad bollywood songs", country: "IN", genreLabel: "Heartbreak" },
  motivation: { term: "motivation bollywood workout songs", country: "IN", genreLabel: "Motivation" },
  focus: { term: "focus lofi classical instrumental", country: "IN", genreLabel: "Focus" },
  dance: { term: "bollywood punjabi dance hits", country: "IN", genreLabel: "Dance" },
  retro: { term: "retro 90s 80s bollywood classics", country: "IN", genreLabel: "Retro" },
  indie: { term: "indie india prateek kuhad anuv jain", country: "IN", genreLabel: "Indie" },
  sufi: { term: "sufi qawwali hindi kailash kher", country: "IN", genreLabel: "Sufi" },
  energetic: { term: "energetic punjabi bollywood hits", country: "IN", genreLabel: "Energetic" },
  peaceful: { term: "peaceful acoustic bhajan classical", country: "IN", genreLabel: "Peaceful" },
};

const PLAYLIST_QUERIES: Record<string, { title: string; subtitle: string; term: string; country: string; genre: string }> = {
  "bollywood-hits": {
    title: "Bollywood Hits",
    subtitle: "Cinema anthems, timeless vocals, and chart-topping melodies.",
    term: "bollywood hits arijit singh",
    country: "IN",
    genre: "bollywood",
  },
  "hindi-classics": {
    title: "Hindi Classics",
    subtitle: "Evergreen golden-era vocals by Kishore Kumar, Lata Mangeshkar, and Rafi.",
    term: "kishore kumar lata mangeshkar mohammed rafi",
    country: "IN",
    genre: "retro",
  },
  "90s-bollywood": {
    title: "90s Bollywood",
    subtitle: "Nostalgic 1990s duets from Kumar Sanu, Udit Narayan, and Alka Yagnik.",
    term: "90s bollywood kumar sanu udit narayan alka yagnik",
    country: "IN",
    genre: "90s bollywood",
  },
  "romantic-hits": {
    title: "Romantic Hits",
    subtitle: "Velvet love ballads and soulful Bollywood duets.",
    term: "hindi romantic songs arijit singh atif aslam",
    country: "IN",
    genre: "romantic",
  },
  "punjabi-hits": {
    title: "Punjabi Hits",
    subtitle: "Modern Punjabi hooks, bhangra grooves, and chart leaders.",
    term: "diljit dosanjh ap dhillon karan aujla punjabi",
    country: "IN",
    genre: "punjabi",
  },
  "punjabi-beats": {
    title: "Punjabi Beats",
    subtitle: "High-energy bhangra grooves and modern Punjabi hooks.",
    term: "diljit dosanjh ap dhillon punjabi",
    country: "IN",
    genre: "punjabi",
  },
  "haryanvi-hits": {
    title: "Haryanvi Hits",
    subtitle: "High-energy Haryanvi folk-pop and regional favourites.",
    term: "haryanvi hits masoom sharma renuka panwar",
    country: "IN",
    genre: "haryanvi",
  },
  "haryanvi-trending": {
    title: "Haryanvi Trending",
    subtitle: "Most played Haryanvi charts heating up across North India.",
    term: "haryanvi trending songs",
    country: "IN",
    genre: "haryanvi",
  },
  "bhojpuri-hits": {
    title: "Bhojpuri Hits",
    subtitle: "Energetic Bhojpuri rhythms and festival favourites.",
    term: "bhojpuri hits pawan singh khesari lal",
    country: "IN",
    genre: "bhojpuri",
  },
  "indie-india": {
    title: "Indie India",
    subtitle: "Acoustic storytellers and independent Indian singer-songwriters.",
    term: "indian indie prateek kuhad anuv jain ritviz",
    country: "IN",
    genre: "indie",
  },
  "english-hits": {
    title: "English Hits",
    subtitle: "Global pop icons, alt anthems, and international studio hits.",
    term: "the weeknd dua lipa billie eilish pop hits",
    country: "US",
    genre: "hollywood",
  },
  "hollywood-hits": {
    title: "Hollywood Hits",
    subtitle: "Global pop icons and cinematic chart leaders.",
    term: "the weeknd dua lipa billie eilish",
    country: "US",
    genre: "hollywood",
  },
  "party-anthems": {
    title: "Party Anthems",
    subtitle: "Dancefloor starters spanning Bollywood, Punjabi, and EDM.",
    term: "party dance club remix bollywood badshah",
    country: "IN",
    genre: "party",
  },
  "party-mix": {
    title: "Party Mix",
    subtitle: "Dancefloor starters spanning Bollywood, Punjabi, and EDM.",
    term: "party dance club remix bollywood edm",
    country: "IN",
    genre: "trending",
  },
  "sad-songs": {
    title: "Sad Songs",
    subtitle: "Heartfelt melodies for quiet late-night reflection.",
    term: "hindi sad songs arijit singh heartbreak",
    country: "IN",
    genre: "sad",
  },
  devotional: {
    title: "Devotional",
    subtitle: "Sacred chants, temple aartis, and peaceful spiritual vocals.",
    term: "hindi devotional bhajan aarti mantra",
    country: "IN",
    genre: "devotional",
  },
  "bhajan-collection": {
    title: "Bhajan Collection",
    subtitle: "Peaceful sacred chants, morning aartis, and temple acoustics.",
    term: "krishna shiva bhajan",
    country: "IN",
    genre: "bhajans",
  },
  "2000s-bollywood": {
    title: "2000s Bollywood",
    subtitle: "Iconic 2000–2009 soundtracks from KK, Shaan, Pritam, Sonu Nigam, and Atif Aslam.",
    term: "2000s bollywood kk shaan pritam sonu nigam",
    country: "IN",
    genre: "bollywood",
  },
  "dance-hits": {
    title: "Dance Hits",
    subtitle: "Upbeat Bollywood chartbusters, bhangra beats, and club-ready grooves.",
    term: "bollywood dance hits badshah neha kakkar",
    country: "IN",
    genre: "dance",
  },
  "chill-music": {
    title: "Chill Music",
    subtitle: "Warm unplugged vocals, lo-fi grooves, and late-night calm.",
    term: "hindi lofi chill acoustic unplugged",
    country: "IN",
    genre: "lofi",
  },
  "lofi-chill": {
    title: "LoFi Chill",
    subtitle: "Warm dusty keys and late-night beats for calm focus.",
    term: "lofi chillhop study beats",
    country: "US",
    genre: "lofi",
  },
  "workout-music": {
    title: "Workout Music",
    subtitle: "Driving basslines and high-BPM adrenaline for training.",
    term: "workout gym motivation bollywood punjabi edm",
    country: "IN",
    genre: "workout",
  },
  "workout-mix": {
    title: "Workout Mix",
    subtitle: "Driving basslines and high-BPM adrenaline for training.",
    term: "workout gym hype hip hop edm",
    country: "US",
    genre: "edm",
  },
  "retro-classics": {
    title: "Retro Classics",
    subtitle: "Timeless melodies from the 70s, 80s, and early 90s.",
    term: "retro bollywood classics kishore kumar lata",
    country: "IN",
    genre: "retro",
  },
};

function parseProviderParam(raw: unknown): ProviderId | "all" {
  const val = String(raw || "all").toLowerCase();
  if (
    val === "jamendo" ||
    val === "spotify" ||
    val === "itunes" ||
    val === "youtube"
  ) {
    return val;
  }
  return "all";
}

function safeErrorMessage(err: unknown, fallback: string): string {
  return !IS_PROD && err instanceof Error && err.message ? err.message : fallback;
}

function clampStringList(raw: unknown, maxItems = 100, maxItemLen = 128): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, maxItems)
    .map((v) => String(v ?? "").trim().slice(0, maxItemLen))
    .filter(Boolean);
}

const ALLOWED_WEIGHT_KEYS: Array<keyof RecommendationWeights> = [
  "sameSinger",
  "sameDecade",
  "sameGenreMood",
  "similarBpmEnergy",
  "similarArtists",
];

function parseFiniteWeights(raw: unknown): Partial<RecommendationWeights> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: Partial<RecommendationWeights> = {};
  let hasAny = false;
  for (const key of ALLOWED_WEIGHT_KEYS) {
    const val = src[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      out[key] = Math.max(-5, Math.min(5, val));
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

function createApiRouter(): Router {
  const router = Router();

  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 180,
    keyPrefix: "api",
    message: "API rate limit reached. Please retry in a moment.",
  });
  const importLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 4,
    keyPrefix: "import",
    message: "Catalog import rate limit reached. Please wait a minute before retrying.",
  });
  const aiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 90,
    keyPrefix: "ai",
    message: "AI DJ rate limit reached. Please retry in a moment.",
  });

  const playbackLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    keyPrefix: "playback",
    message: "Playback resolution rate limit reached. Please retry in a moment.",
  });

  router.use(apiLimiter);

  router.get("/health", (_req: Request, res: Response) => {
    const statuses = getProviderStatuses();
    res.json({
      ok: true,
      status: "ok",
      service: "ovara-api",
      environment: IS_PROD ? "production" : "development",
      uptimeSec: Math.round(process.uptime()),
      apiVersions: ["/api", "/api/v1"],
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      postgresConfigured: isDatabaseConfigured(),
      postgresReady: isDatabaseReady(),
      imagekitConfigured: isImageKitConfigured(),
      providers: statuses.filter((s) => s.configured).map((s) => s.id),
    });
  });

  router.get("/db/health", requireFirebaseAdmin, async (_req: Request, res: Response) => {
    const db = await checkDbHealth();
    const safeDb = IS_PROD ? { ...db, error: db.error ? "Database unavailable" : undefined } : db;
    res.status(db.connected ? 200 : db.configured ? 503 : 200).json(safeDb);
  });

  router.get("/providers", (_req: Request, res: Response) => {
    res.json({
      providers: getProviderStatuses().map(({ id, name, configured, supportsFullPlayback, playbackType }) => ({
        id,
        name,
        configured,
        supportsFullPlayback,
        playbackType,
      })),
      aiDjConfigured: Boolean(process.env.GEMINI_API_KEY),
      postgresConfigured: isDatabaseConfigured(),
      postgresReady: isDatabaseReady(),
      imagekitConfigured: isImageKitConfigured(),
    });
  });

  router.get("/providers/spotify/status", requireFirebaseAdmin, async (_req: Request, res: Response) => {
    const status = await getSpotifyProvider().getSafeStatus();
    const ok = status.authenticationStatus === "ok" && status.searchStatus === "ok";
    res.status(ok ? 200 : status.configured ? 502 : 503).json(status);
  });

  router.get("/providers/spotify/diagnose", requireFirebaseAdmin, async (_req: Request, res: Response) => {
    const report = await getSpotifyProvider().diagnose();
    const ok = report.auth.ok && report.searchCheck.ok && report.artistCheck.ok;
    res.status(ok ? 200 : report.envConfigured.configured ? 502 : 503).json(report);
  });

  // ---- Hindi & Bollywood Production Catalog (1000+ genuine songs) ----
  router.get("/catalog/stats", async (_req: Request, res: Response) => {
    const stats = await getCatalogStats();
    res.json(stats);
  });

  router.post("/catalog/import", requireFirebaseAdmin, importLimiter, async (req: Request, res: Response) => {
    try {
      const rawCount = Number(req.body?.targetCount);
      const targetCount = Number.isFinite(rawCount) ? Math.min(Math.max(50, Math.round(rawCount)), 2500) : 1200;
      const rawSeeds = req.body?.maxSeeds ? Number(req.body.maxSeeds) : undefined;
      const maxSeeds = rawSeeds && Number.isFinite(rawSeeds) ? Math.min(Math.max(1, Math.round(rawSeeds)), 120) : undefined;
      const result = await runHindiBollywoodImport({ targetCount, maxSeeds });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: !IS_PROD && err instanceof Error ? err.message : "Catalog import failed",
      });
    }
  });

  router.get("/catalog/songs", async (req: Request, res: Response) => {
    try {
      const rawPlayback = String(req.query.playbackType || "all").toLowerCase();
      const playbackType =
        rawPlayback === "full" || rawPlayback === "preview" || rawPlayback === "unavailable"
          ? rawPlayback
          : "all";
      const rawSort = String(req.query.sort || "popular").toLowerCase();
      const sort =
        rawSort === "newest" || rawSort === "oldest" || rawSort === "title" || rawSort === "duration"
          ? rawSort
          : "popular";

      const result = await queryCatalogSongs({
        q: String(req.query.q || "").trim() || undefined,
        genre: String(req.query.genre || "").trim() || undefined,
        language: String(req.query.language || "").trim() || undefined,
        artist: String(req.query.artist || "").trim() || undefined,
        album: String(req.query.album || "").trim() || undefined,
        year: String(req.query.year || "").trim() || undefined,
        provider: parseProviderParam(req.query.provider),
        playbackType,
        fullOnly: req.query.fullOnly === "true" || req.query.fullOnly === "1",
        sort,
        page: Math.max(1, Number(req.query.page) || 1),
        limit: Math.min(Math.max(1, Number(req.query.limit) || 24), 100),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: safeErrorMessage(err, "Failed to query catalog") });
    }
  });

  router.get("/catalog/artists", (req: Request, res: Response) => {
    const q = String(req.query.q || "").trim() || undefined;
    const limit = Math.min(Math.max(1, Number(req.query.limit) || 60), 100);
    res.json({ artists: getCatalogArtists(q, limit) });
  });

  router.get("/catalog/artists/:id/discography", (req: Request, res: Response) => {
    const id = String(req.params.id || "").trim();
    if (!id) {
      res.status(400).json({ error: "Artist ID or name is required" });
      return;
    }
    res.json(getArtistDiscography(id));
  });

  router.get("/catalog/albums", (req: Request, res: Response) => {
    const q = String(req.query.q || "").trim() || undefined;
    const limit = Math.min(Math.max(1, Number(req.query.limit) || 60), 100);
    res.json({ albums: getCatalogAlbums(q, limit) });
  });

  router.get("/music/new-releases", (req: Request, res: Response) => {
    const category = String(req.query.category || "all").trim();
    const limit = Math.min(Math.max(1, Number(req.query.limit) || 24), 60);
    const page = Math.max(1, Number(req.query.page) || 1);
    res.json(getNewReleasesFeed({ category, limit, page }));
  });

  // ---- Automated Background Discovery & Scheduled Cron ----
  router.get("/discovery/status", (_req: Request, res: Response) => {
    res.json(getDiscoveryStatus());
  });

  const handleCronDiscover = async (req: Request, res: Response) => {
    const expectedSecret = (process.env.CRON_SECRET || "").trim();
    if (!expectedSecret) {
      res.status(503).json({ error: "Automated cron secret is not configured on the server" });
      return;
    }

    const authHeader = String(req.headers.authorization || "");
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const headerSecret = typeof req.headers["x-cron-secret"] === "string" ? req.headers["x-cron-secret"].trim() : "";
    const provided = bearerToken || headerSecret;

    const a = Buffer.from(provided);
    const b = Buffer.from(expectedSecret);
    if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: "Unauthorized cron trigger" });
      return;
    }

    const rawTask = String(req.query.task || req.body?.task || "all").toLowerCase();
    const task: CronTaskParam =
      rawTask === "trending" || rawTask === "new-releases" || rawTask === "catalog" || rawTask === "artwork"
        ? rawTask
        : "all";

    try {
      const result = await runAutomatedCronTask(task);
      res.status(result.ok ? 200 : 207).json(result);
    } catch {
      res.status(500).json({ error: "Automated discovery cron run failed" });
    }
  };

  router.get("/cron/discover", importLimiter, handleCronDiscover);
  router.post("/cron/discover", importLimiter, handleCronDiscover);

  router.get("/music/catalogue", async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || "").trim();
      const genre = String(req.query.genre || "").trim();
      const artist = String(req.query.artist || "").trim();
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(Math.max(1, Number(req.query.limit) || 20), 50);
      const provider = parseProviderParam(req.query.provider);
      const country = String(req.query.country || "IN").toUpperCase() === "US" ? "US" : "IN";

      const catCfg = genre ? CATEGORY_QUERIES[genre.toLowerCase()] : undefined;
      const effectiveQuery = q || catCfg?.term || (artist ? artist : "hits");
      const effectiveCountry = q ? country : catCfg?.country || country;

      const result = await searchCatalogue({
        query: effectiveQuery,
        genre: genre || undefined,
        artist: artist || undefined,
        page,
        limit,
        provider,
        country: effectiveCountry,
      });

      void upsertSongs(result.songs);

      res.json({
        page,
        limit,
        total: result.total,
        hasMore: result.hasMore,
        providersUsed: result.providersUsed,
        ...(result.providerErrors ? { providerErrors: result.providerErrors } : {}),
        songs: result.songs,
      });
    } catch (err) {
      if (err instanceof SpotifyApiError) {
        res.status(err.statusCode).json({
          error: safeErrorMessage(err, "Spotify catalogue request failed"),
          provider: "spotify",
          errorType: err.errorType,
          endpoint: err.endpoint,
          authStatus: err.authStatus,
        });
        return;
      }
      res.status(502).json({ error: safeErrorMessage(err, "Failed to query catalogue") });
    }
  });

  router.get("/music/search", async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || "").trim();
      const genre = String(req.query.genre || "").trim();
      const language = String(req.query.language || "").trim();
      const artist = String(req.query.artist || "").trim();
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(Math.max(1, Number(req.query.limit) || 20), 50);
      const provider = parseProviderParam(req.query.provider);
      const country = String(req.query.country || "IN").toUpperCase() === "US" ? "US" : "IN";
      const fullOnly = req.query.fullOnly === "true" || req.query.fullOnly === "1";
      const rawSort = String(req.query.sort || "popular").toLowerCase();
      const sort =
        rawSort === "newest" || rawSort === "oldest" || rawSort === "title" || rawSort === "duration"
          ? rawSort
          : "popular";

      if (!q && !genre && !artist && !language) {
        res.json({
          songs: [],
          albums: [],
          artists: [],
          playlists: [],
          categories: [],
          inferredLanguage: "all",
          effectiveLanguageFilter: "all",
          latencyMs: 0,
          cached: false,
          page,
          limit,
          total: 0,
          hasMore: false,
          providersUsed: [],
        });
        return;
      }

      const result = await smartSearch({
        q,
        genre: genre || undefined,
        language: language || undefined,
        artist: artist || undefined,
        provider,
        fullOnly,
        sort,
        page,
        limit,
        country,
      });

      res.json(result);
    } catch (err) {
      if (err instanceof SpotifyApiError) {
        res.status(err.statusCode).json({
          error: safeErrorMessage(err, "Spotify search request failed"),
          provider: "spotify",
          errorType: err.errorType,
          endpoint: err.endpoint,
          authStatus: err.authStatus,
        });
        return;
      }
      res.status(502).json({ error: safeErrorMessage(err, "Failed to search catalog") });
    }
  });

  router.get("/music/search/suggest", (req: Request, res: Response) => {
    const q = String(req.query.q || "").trim();
    const language = String(req.query.language || "all").trim();
    const limit = Math.min(Math.max(1, Number(req.query.limit) || 8), 16);
    res.json(getInstantSearchSuggestions(q, language, limit));
  });

  router.post("/music/explore/personalized", aiLimiter, (req: Request, res: Response) => {
    const recentlyPlayed = Array.isArray(req.body?.recentlyPlayed) ? req.body.recentlyPlayed.slice(0, 40) : [];
    const likedSongs = Array.isArray(req.body?.likedSongs) ? req.body.likedSongs.slice(0, 40) : [];
    const preferredLanguage =
      typeof req.body?.preferredLanguage === "string"
        ? req.body.preferredLanguage.trim().slice(0, 40)
        : undefined;
    const rawLimit = Number(req.body?.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.round(rawLimit)), 30) : 12;

    const result = getPersonalizedExploreRecommendations({
      recentlyPlayed,
      likedSongs,
      preferredLanguage,
      limit,
    });
    res.json(result);
  });

  router.get("/music/songs/:id", async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id) {
        res.status(400).json({ error: "Song ID is required" });
        return;
      }
      const song = getBhaktiSongById(id) || getCatalogSongById(id) || (await getTrackById(id));
      if (!song) {
        res.status(404).json({ error: "Song not found" });
        return;
      }
      res.json({ song });
    } catch (err) {
      res.status(502).json({ error: safeErrorMessage(err, "Failed to load song metadata") });
    }
  });

  // Intelligent verified playback resolver (Jamendo stream > Official YouTube IFrame > Verified 30s preview > Unavailable)
  router.get("/music/songs/:id/playback", playbackLimiter, async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "").trim().slice(0, 128);
      if (!id) {
        res.status(400).json({ error: "Song ID is required" });
        return;
      }
      const song = getBhaktiSongById(id) || getCatalogSongById(id) || (await getTrackById(id));
      if (!song) {
        res.status(404).json({ error: "Song not found" });
        return;
      }

      const excludeVideoIds = String(req.query.excludeVideoIds || "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
        .slice(0, 10);
      const excludeAudioUrls = String(req.query.excludeAudioUrls || "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
        .slice(0, 10);
      const skipCache = req.query.skipCache === "1" || req.query.skipCache === "true";

      const resolved = await resolveFullLengthPlayback(song, {
        excludeVideoIds,
        excludeAudioUrls,
        skipCache,
      });
      if (resolved.fullPlaybackAvailable && resolved.verificationStatus === "verified_match") {
        attachVerifiedPlaybackToCatalogSong(song.id, {
          providerTrackId: resolved.providerTrackId,
          playbackSource: resolved.playbackSource,
          fullTrackStatus: resolved.fullTrackStatus,
          durationSec: resolved.durationSec,
          audioUrl: resolved.audioUrl,
          youtubeVideoId: resolved.youtubeVideoId,
          fallbackYoutubeVideoIds: resolved.fallbackYoutubeVideoIds,
          externalUrl: resolved.externalUrl,
          verificationStatus: resolved.verificationStatus,
          verifiedAt: resolved.verifiedAt || resolved.resolvedAt,
          lastPlaybackCheckedAt: resolved.lastPlaybackCheckedAt,
        });
      }
      res.json(resolved);
    } catch (err) {
      res.status(502).json({
        error: safeErrorMessage(err, "Failed to resolve playback source"),
      });
    }
  });

  // Report failed playback URL or restricted YouTube embed to negative-cache and resolve an alternate source
  router.post("/music/songs/:id/playback/report-failure", playbackLimiter, async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "").trim().slice(0, 128);
      if (!id) {
        res.status(400).json({ error: "Song ID is required" });
        return;
      }

      const body = (req.body || {}) as {
        failedVideoId?: string;
        failedAudioUrl?: string;
        reason?: string;
        excludeVideoIds?: string[];
        excludeAudioUrls?: string[];
      };

      const youtube = getYouTubeProvider();
      const itunes = getITunesProvider();
      const jamendo = getJamendoProvider();

      const failedVideoId = typeof body.failedVideoId === "string" ? body.failedVideoId.trim().slice(0, 64) : "";
      const failedAudioUrl = typeof body.failedAudioUrl === "string" ? body.failedAudioUrl.trim().slice(0, 500) : "";
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 200) : "Runtime playback failure";

      if (failedVideoId) {
        youtube.markVideoDead(failedVideoId, reason);
        clearDeadYoutubeVideoId(id, failedVideoId);
        removeDeadVideoFromPlaybackCache(id, failedVideoId);
      }
      if (failedAudioUrl) {
        itunes.markPreviewUrlDead(failedAudioUrl, reason);
        jamendo.markStreamUrlDead(failedAudioUrl, reason);
      }

      invalidatePlaybackCache(id);

      const song = getBhaktiSongById(id) || getCatalogSongById(id) || (await getTrackById(id));
      if (!song) {
        res.status(404).json({ error: "Song not found" });
        return;
      }

      const excludeVideoIds = Array.from(
        new Set([
          ...(failedVideoId ? [failedVideoId] : []),
          ...(Array.isArray(body.excludeVideoIds) ? body.excludeVideoIds.map(String) : []),
        ])
      ).slice(0, 12);

      const excludeAudioUrls = Array.from(
        new Set([
          ...(failedAudioUrl ? [failedAudioUrl] : []),
          ...(Array.isArray(body.excludeAudioUrls) ? body.excludeAudioUrls.map(String) : []),
        ])
      ).slice(0, 12);

      const nextResolved = await resolveFullLengthPlayback(song, {
        excludeVideoIds,
        excludeAudioUrls,
        skipCache: true,
      });

      if (nextResolved.fullPlaybackAvailable && nextResolved.verificationStatus === "verified_match") {
        attachVerifiedPlaybackToCatalogSong(song.id, {
          providerTrackId: nextResolved.providerTrackId,
          playbackSource: nextResolved.playbackSource,
          fullTrackStatus: nextResolved.fullTrackStatus,
          durationSec: nextResolved.durationSec,
          audioUrl: nextResolved.audioUrl,
          youtubeVideoId: nextResolved.youtubeVideoId,
          fallbackYoutubeVideoIds: nextResolved.fallbackYoutubeVideoIds,
          externalUrl: nextResolved.externalUrl,
          verificationStatus: nextResolved.verificationStatus,
          verifiedAt: nextResolved.verifiedAt || nextResolved.resolvedAt,
          lastPlaybackCheckedAt: nextResolved.lastPlaybackCheckedAt,
        });
      }

      res.json({
        recovered: nextResolved.playbackType !== "unavailable",
        playback: nextResolved,
      });
    } catch (err) {
      res.status(502).json({
        error: safeErrorMessage(err, "Failed to recover playback source"),
      });
    }
  });

  // Real-time synchronized LRC / plain lyrics endpoint (version- & duration-verified)
  const handleLyricsRequest = async (req: Request, res: Response) => {
    try {
      const trackId = String(req.query.trackId || "").trim().slice(0, 128) || undefined;
      const title = String(req.query.title || "").trim().slice(0, 200) || undefined;
      const artist = String(req.query.artist || "").trim().slice(0, 200) || undefined;
      const album = String(req.query.album || "").trim().slice(0, 200) || undefined;
      const language = String(req.query.language || "").trim().slice(0, 40) || undefined;
      const isrc = String(req.query.isrc || "").trim().slice(0, 32) || undefined;
      const youtubeVideoId = String(req.query.youtubeVideoId || "").trim().slice(0, 64) || undefined;
      const audioVersionId = String(req.query.audioVersionId || "").trim().slice(0, 128) || undefined;
      const playbackSource = String(req.query.playbackSource || "").trim().slice(0, 40) || undefined;
      const audioUrl = String(req.query.audioUrl || "").trim().slice(0, 500) || undefined;
      const isPreviewOnly =
        req.query.isPreviewOnly === "true" || req.query.isPreviewOnly === "1";
      const rawDur = Number(req.query.duration);
      const durationSec = Number.isFinite(rawDur) && rawDur > 0 && rawDur < 86400 ? rawDur : undefined;

      if (!trackId && !title) {
        res.status(400).json({ error: "Either trackId or title is required" });
        return;
      }

      const lyrics = await lookupTrackLyrics({
        trackId,
        title,
        artist,
        album,
        durationSec,
        language,
        isrc,
        youtubeVideoId,
        audioVersionId,
        playbackSource,
        audioUrl,
        isPreviewOnly,
      });
      if (!lyrics.isSynced && !lyrics.plainText) {
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      }
      res.json(lyrics);
    } catch (err) {
      res.status(502).json({
        error: safeErrorMessage(err, "Failed to look up lyrics"),
      });
    }
  };
  router.get("/lyrics", handleLyricsRequest);
  router.get("/music/lyrics", handleLyricsRequest);
  router.get("/lyrics/diagnostics", (req: Request, res: Response) => {
    const q = String(req.query.trackId || req.query.audioVersionId || "").trim() || undefined;
    res.json({ diagnostics: getLyricsDiagnosticsSnapshot(q) });
  });

  router.get("/music/trending", async (req: Request, res: Response) => {
    try {
      const limit = Math.min(Math.max(6, Number(req.query.limit) || 24), 50);
      const wantsRefresh = req.query.refresh === "true" || req.query.refresh === "1";
      let forceRefresh = false;
      if (wantsRefresh) {
        const caller = await tryAuthenticateFirebase(req);
        forceRefresh = Boolean(caller?.isAdmin);
      }
      const data = await getTrendingSections({ limit, forceRefresh });
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: !IS_PROD && err instanceof Error ? err.message : "Failed to load trending songs",
      });
    }
  });

  router.post(
    "/music/trending/refresh",
    requireFirebaseAdmin,
    importLimiter,
    async (_req: Request, res: Response) => {
      try {
        await refreshTrendingNow();
        const data = await getTrendingSections({ limit: 24 });
        res.json({ ok: true, count: data.songs.length, refreshedAt: data.refreshedAt });
      } catch (err) {
        res.status(502).json({
          error: !IS_PROD && err instanceof Error ? err.message : "Failed to refresh trending feed",
        });
      }
    }
  );

  router.get("/music/categories/:category", async (req: Request, res: Response) => {
    try {
      const rawCat = String(req.params.category || "trending").toLowerCase();
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(Math.max(1, Number(req.query.limit) || 24), 50);
      const provider = parseProviderParam(req.query.provider);
      const fullOnly = req.query.fullOnly === "true" || req.query.fullOnly === "1";
      const rawSort = String(req.query.sort || "popular").toLowerCase();
      const sort =
        rawSort === "newest" || rawSort === "oldest" || rawSort === "title" || rawSort === "duration"
          ? rawSort
          : "popular";

      const cfg = CATEGORY_QUERIES[rawCat] || {
        term: rawCat.replace(/-/g, " "),
        country: "IN",
        genreLabel: rawCat,
      };

      const homeMoodHit =
        provider === "all" ? queryHomeMoodCategory(rawCat, page, limit, sort, { fullOnly }) : null;
      if (homeMoodHit && homeMoodHit.songs.length > 0) {
        res.json({
          category: rawCat,
          label: homeMoodHit.label || cfg.genreLabel,
          page,
          limit,
          total: homeMoodHit.total,
          hasMore: homeMoodHit.hasMore,
          providersUsed: ["youtube"],
          songs: homeMoodHit.songs,
        });
        return;
      }

      const catalogMatch = await queryCatalogSongs({
        genre: rawCat === "trending" ? undefined : cfg.genreLabel,
        provider,
        fullOnly,
        sort,
        page,
        limit,
      });

      if (catalogMatch.total > 0 && provider !== "jamendo" && provider !== "spotify") {
        res.json({
          category: rawCat,
          label: cfg.genreLabel,
          page,
          limit,
          total: catalogMatch.total,
          hasMore: catalogMatch.hasMore,
          providersUsed: ["youtube"],
          songs: catalogMatch.songs,
        });
        return;
      }

      const result = await searchCatalogue({
        query: cfg.term,
        genre: rawCat,
        page,
        limit,
        provider,
        country: cfg.country,
      });

      void upsertSongs(result.songs);

      res.json({
        category: rawCat,
        label: cfg.genreLabel,
        page,
        limit,
        total: result.total,
        hasMore: result.hasMore,
        providersUsed: result.providersUsed,
        songs: result.songs,
      });
    } catch (err) {
      res.status(502).json({ error: safeErrorMessage(err, "Failed to load category") });
    }
  });

  router.get("/music/home/feed", async (_req: Request, res: Response) => {
    try {
      const feed = await buildHomeFeed({});
      res.json(feed);
    } catch (err) {
      res.status(500).json({ error: safeErrorMessage(err, "Failed to build home feed") });
    }
  });

  router.post("/music/home/feed", async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        recentlyPlayed?: unknown[];
        listeningHistory?: unknown[];
        likedSongs?: unknown[];
        followedArtists?: unknown[];
        focusArtist?: string;
      };
      const feed = await buildHomeFeed({
        recentlyPlayed: Array.isArray(body.recentlyPlayed) ? (body.recentlyPlayed as any[]).slice(0, 30) : [],
        listeningHistory: Array.isArray(body.listeningHistory) ? (body.listeningHistory as any[]).slice(0, 40) : [],
        likedSongs: Array.isArray(body.likedSongs) ? (body.likedSongs as any[]).slice(0, 40) : [],
        followedArtists: Array.isArray(body.followedArtists) ? body.followedArtists.map(String).slice(0, 30) : [],
        focusArtist: typeof body.focusArtist === "string" ? body.focusArtist.slice(0, 120) : undefined,
      });
      res.json(feed);
    } catch (err) {
      res.status(500).json({ error: safeErrorMessage(err, "Failed to build personalized home feed") });
    }
  });

  router.post("/music/artist-radio", async (req: Request, res: Response) => {
    try {
      const artistName = String(req.body?.artistName || req.body?.artist || "").trim().slice(0, 120);
      if (!artistName) {
        res.status(400).json({ error: "artistName is required" });
        return;
      }
      const excludeIds = Array.isArray(req.body?.excludeIds)
        ? req.body.excludeIds.map(String).slice(0, 30)
        : [];
      const limit = Math.min(Math.max(8, Number(req.body?.limit) || 22), 35);
      const radio = buildArtistRadio(artistName, excludeIds, limit);
      res.json(radio);
    } catch (err) {
      res.status(500).json({ error: safeErrorMessage(err, "Failed to generate artist radio") });
    }
  });

  router.get("/music/soundtracks", (req: Request, res: Response) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.slice(0, 120) : undefined;
      const language = typeof req.query.language === "string" ? req.query.language.slice(0, 40) : undefined;
      const sortRaw = String(req.query.sort || "most_listened");
      const sort =
        sortRaw === "songs" || sortRaw === "newest" || sortRaw === "title"
          ? sortRaw
          : "most_listened";
      const limit = Math.min(Math.max(1, Number(req.query.limit) || 48), 250);
      const data = listMovieSoundtracks({ q, language, sort, limit });
      const homeBlock = getMostListenedSoundtracksHome(10);
      res.json({
        ...data,
        rankingNote: homeBlock.rankingNote,
      });
    } catch (err) {
      res.status(500).json({ error: safeErrorMessage(err, "Failed to load movie soundtracks") });
    }
  });

  router.get("/music/soundtracks/audit", (_req: Request, res: Response) => {
    try {
      res.json(auditMovieSoundtrackCollections());
    } catch (err) {
      res.status(500).json({ error: safeErrorMessage(err, "Failed to audit soundtracks") });
    }
  });

  router.get("/music/soundtracks/playback-audit", (_req: Request, res: Response) => {
    try {
      res.json(getSoundtrackPlaybackAudit());
    } catch (err) {
      res.status(500).json({ error: safeErrorMessage(err, "Failed to audit soundtrack playback") });
    }
  });

  router.post(
    "/music/soundtracks/resolve-playback",
    requireFirebaseAuth,
    playbackLimiter,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body || {}) as {
          maxYouTubeLookups?: number;
          priorityOnly?: boolean;
          skipLiveYouTube?: boolean;
        };
        const maxYouTubeLookups = Math.min(Math.max(0, Number(body.maxYouTubeLookups ?? 20) || 0), 80);
        const result = await upgradeMovieSoundtrackPlayback({
          maxYouTubeLookups,
          priorityOnly: Boolean(body.priorityOnly),
          skipLiveYouTube: Boolean(body.skipLiveYouTube),
        });
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(502).json({ error: safeErrorMessage(err, "Failed to upgrade soundtrack playback") });
      }
    }
  );

  router.post(
    "/music/soundtracks/sync",
    requireFirebaseAdmin,
    importLimiter,
    async (req: Request, res: Response) => {
      try {
        const includeBroadDiscovery = req.body?.includeBroadDiscovery !== false;
        const maxSeeds = Math.min(Math.max(5, Number(req.body?.maxSeeds) || 35), 40);
        const result = await syncMovieSoundtracksFromProviders({ includeBroadDiscovery, maxSeeds });
        const audit = auditMovieSoundtrackCollections();
        res.json({ ok: true, result, audit });
      } catch (err) {
        res.status(502).json({ error: safeErrorMessage(err, "Failed to sync movie soundtracks") });
      }
    }
  );

  router.post("/music/soundtracks/listen", (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        slug?: string;
        songId?: string;
        album?: string;
        title?: string;
        listenerId?: string;
        durationSec?: number;
      };
      const listenerKey =
        typeof body.listenerId === "string" && body.listenerId.trim()
          ? body.listenerId.trim().slice(0, 128)
          : String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "guest");
      const out = recordSoundtrackListen({
        slug: typeof body.slug === "string" ? body.slug.slice(0, 120) : undefined,
        songId: typeof body.songId === "string" ? body.songId.slice(0, 120) : undefined,
        album: typeof body.album === "string" ? body.album.slice(0, 180) : undefined,
        title: typeof body.title === "string" ? body.title.slice(0, 200) : undefined,
        listenerKey,
        durationSec: Number(body.durationSec) || 30,
      });
      res.json(out);
    } catch {
      res.status(200).json({ recorded: false });
    }
  });

  router.get("/music/soundtracks/:slug", (req: Request, res: Response) => {
    try {
      const slug = String(req.params.slug || "").toLowerCase();
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
      const limit = rawLimit === 0 ? 0 : Math.min(Math.max(1, Math.floor(rawLimit || 50)), 250);
      const soundtrack = getMovieSoundtrackBySlug(slug, page, limit);
      if (!soundtrack) {
        res.status(404).json({ error: "Movie soundtrack collection not found" });
        return;
      }
      res.json({ playlist: soundtrack });
    } catch (err) {
      res.status(500).json({ error: safeErrorMessage(err, "Failed to load movie soundtrack") });
    }
  });

  router.get("/music/playlists/:slug", async (req: Request, res: Response) => {
    try {
      const slug = String(req.params.slug || "").toLowerCase();
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
      const limit = rawLimit === 0 ? 0 : Math.min(Math.max(1, Math.floor(rawLimit || 50)), 250);

      if (slug.startsWith("soundtrack-") || slug.startsWith("movie-")) {
        const soundtrackHit = getMovieSoundtrackBySlug(slug, page, limit);
        if (soundtrackHit) {
          res.json({ playlist: soundtrackHit });
          return;
        }
      }

      const homeHit = queryHomePlaylistBySlug(slug, { page, limit });
      if (homeHit && (homeHit.songs.length > 0 || homeHit.total > 0)) {
        res.json({ playlist: homeHit });
        return;
      }

      const cfg = PLAYLIST_QUERIES[slug];
      if (!cfg) {
        res.status(404).json({ error: "Playlist not found" });
        return;
      }

      const playlistGenreMap: Record<string, string> = {
        "bollywood-hits": "Bollywood",
        "bhajan-collection": "Devotional",
        "punjabi-beats": "Punjabi",
        "punjabi-hits": "Punjabi",
        "party-mix": "Party",
        "party-anthems": "Party",
        "dance-hits": "Dance",
        "workout-mix": "Dance",
        "workout-music": "Dance",
      };

      const mappedGenre = playlistGenreMap[slug];
      if (mappedGenre) {
        const catRes = await queryCatalogSongs({
          genre: mappedGenre,
          fullOnly: true,
          sort: "popular",
          page,
          limit: limit === 0 ? 100 : limit,
        });
        if (catRes.songs.length >= 6) {
          res.json({
            playlist: {
              id: slug,
              slug,
              title: cfg.title,
              subtitle: cfg.subtitle,
              total: catRes.total,
              page,
              limit: catRes.limit,
              hasMore: catRes.hasMore,
              songs: catRes.songs,
            },
          });
          return;
        }
      }

      const result = await searchCatalogue({
        query: cfg.term,
        genre: cfg.genre,
        limit: 24,
        page: 1,
        country: cfg.country,
      });
      void upsertSongs(result.songs);

      res.json({
        playlist: {
          id: slug,
          slug,
          title: cfg.title,
          subtitle: cfg.subtitle,
          songs: result.songs,
        },
      });
    } catch (err) {
      res.status(502).json({ error: safeErrorMessage(err, "Failed to load playlist") });
    }
  });

  router.get("/music/albums", async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || "").trim();
      const catalogAlbums = getCatalogAlbums(q || undefined, 48);
      if (catalogAlbums.length > 0) {
        res.json({ albums: catalogAlbums });
        return;
      }
      const albums = await getITunesProvider().searchAlbums(q || "arijit singh pritam diljit", 18, "IN");
      res.json({ albums });
    } catch (err) {
      res.status(502).json({ error: safeErrorMessage(err, "Failed to load albums") });
    }
  });

  router.get("/music/albums/:id/tracks", async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id) {
        res.status(400).json({ error: "Invalid album ID" });
        return;
      }
      const localTracks = getCatalogAlbumTracks(id);
      if (localTracks.length > 0) {
        res.json({ songs: localTracks });
        return;
      }
      const songs = await getITunesProvider().getAlbumTracks(id);
      res.json({ songs });
    } catch (err) {
      res.status(502).json({ error: safeErrorMessage(err, "Failed to load album tracks") });
    }
  });

  router.get("/music/artists", async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || "").trim();
      const limit = Math.min(Math.max(1, Number(req.query.limit) || 48), 250);
      const catalogArtists = getCatalogArtists(q || undefined, limit);
      if (catalogArtists.length > 0) {
        res.json({ artists: catalogArtists });
        return;
      }
      if (q) {
        const resCat = await searchCatalogue({ query: q, limit: 24, country: "IN" });
        res.json({ artists: deriveArtists(resCat.songs) });
        return;
      }
      const [inRes, usRes] = await Promise.all([
        searchCatalogue({ query: "arijit singh shreya ghoshal diljit dosanjh ar rahman badshah", limit: 20, country: "IN" }),
        searchCatalogue({ query: "the weeknd taylor swift drake dua lipa billie eilish", limit: 20, country: "US" }),
      ]);
      res.json({ artists: deriveArtists([...inRes.songs, ...usRes.songs]).slice(0, 18) });
    } catch (err) {
      res.status(502).json({ error: safeErrorMessage(err, "Failed to load artists") });
    }
  });

  router.get("/music/artists/:name/tracks", (req: Request, res: Response) => {
    const name = String(req.params.name || "").trim();
    if (!name) {
      res.status(400).json({ error: "Artist name is required" });
      return;
    }
    res.json({ songs: getCatalogArtistTracks(name).slice(0, 60) });
  });

  let geminiBypassUntil = 0;

  router.get("/ai-dj/weights", (_req: Request, res: Response) => {
    res.json({ weights: DEFAULT_RECOMMENDATION_WEIGHTS });
  });

  router.get("/ai-dj/artists", (req: Request, res: Response) => {
    try {
      const mode = String(req.query.mode || "").slice(0, 40) || undefined;
      const q = String(req.query.q || "").slice(0, 100) || undefined;
      const limit = Math.min(Math.max(10, Number(req.query.limit) || 120), 250);
      const artists = getDjArtistsDirectory({ mode, q, limit });
      res.json({ artists });
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to load DJ artists."),
      });
    }
  });

  router.post("/ai-dj/mix", aiLimiter, async (req: Request, res: Response) => {
    try {
      const mode = String(req.body?.mode || "Party").slice(0, 40);
      const mood = String(req.body?.mood || "").slice(0, 300);
      const currentTrack = req.body?.currentTrack as Partial<SongDTO> | undefined;
      const excludeIds = clampStringList(req.body?.excludeIds, 100, 128);
      const excludeTitles = clampStringList(req.body?.excludeTitles, 25, 160);
      const trackCount = Math.min(Math.max(5, Number(req.body?.trackCount) || 8), 12);
      const safeWeights = parseFiniteWeights(req.body?.weights);

      // Compute instant deterministic Bollywood-first mode+context mix as zero-timeout guarantee
      const deterministicMix = await generateContextAwareMix({
        mode,
        mood,
        currentTrack,
        excludeIds,
        excludeTitles,
        trackCount,
        weights: safeWeights,
      });

      // Optionally enrich mix title/tracks with fast Gemini curation ONLY if responsive within 1800ms
      const canTryGemini =
        Boolean(process.env.GEMINI_API_KEY) &&
        Date.now() > geminiBypassUntil &&
        req.body?.fastOnly !== true;

      if (canTryGemini) {
        try {
          const prompt = [
            `Curate ${trackCount} real Hindi/Bollywood songs (unless prompt explicitly requests English) for DJ mode "${mode}".`,
            mood ? `Mood: "${mood}".` : "",
            currentTrack?.title ? `Seed track: "${currentTrack.title}" by ${currentTrack.artist || "unknown"}.` : "",
            excludeTitles.length > 0 ? `Avoid: ${excludeTitles.slice(0, 12).join(", ")}.` : "",
            `Return concise mixTitle, vibeSummary, energyArc, and real song title + primary artist pairs.`,
          ]
            .filter(Boolean)
            .join(" ");

          const interaction = await Promise.race([
            ai.interactions.create({
              model: "gemini-helium",
              input: prompt,
              system_instruction: "Return real popular Hindi/Bollywood songs with accurate artist names.",
              store: false,
              response_format: {
                type: "text",
                mime_type: "application/json",
                schema: {
                  type: "object",
                  properties: {
                    mixTitle: { type: "string" },
                    vibeSummary: { type: "string" },
                    energyArc: { type: "string" },
                    tracks: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          title: { type: "string" },
                          artist: { type: "string" },
                          reason: { type: "string" },
                          transitionNote: { type: "string" },
                        },
                        required: ["title", "artist", "reason", "transitionNote"],
                      },
                    },
                  },
                  required: ["mixTitle", "vibeSummary", "energyArc", "tracks"],
                },
              },
            }),
            new Promise<never>((_, rej) =>
              setTimeout(() => rej(new Error("gemini_mix_timeout")), 1800)
            ),
          ]);

          const raw = interaction.output_text?.trim();
          if (raw) {
            const plan = JSON.parse(raw) as {
              mixTitle: string;
              vibeSummary: string;
              energyArc: string;
              tracks: Array<{ title: string; artist: string; reason: string; transitionNote: string }>;
            };
            const aiResolved = await resolveQueriesLocalFirst(plan.tracks || [], new Set(excludeIds));
            const seenIds = new Set(aiResolved.map((t) => t.id));
            const combined = [
              ...aiResolved,
              ...deterministicMix.tracks.filter((t) => !seenIds.has(t.id)),
            ].slice(0, trackCount);

            if (combined.length >= 5) {
              res.json({
                mix: {
                  mode: deterministicMix.mode,
                  title: plan.mixTitle || deterministicMix.title,
                  summary: plan.vibeSummary || deterministicMix.summary,
                  energyArc: plan.energyArc || deterministicMix.energyArc,
                  generatedAt: new Date().toISOString(),
                  tracks: combined,
                },
              });
              return;
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes("timeout") || msg.includes("503") || msg.includes("429")) {
            // Circuit-break slow LLM calls for 5 minutes so subsequent Mix requests return in < 20ms
            geminiBypassUntil = Date.now() + 5 * 60 * 1000;
          }
        }
      }

      if (deterministicMix.tracks.length === 0) {
        res.status(404).json({
          error: "No matching tracks found in the catalog for this mix. Try clearing exclusions or changing mode.",
        });
        return;
      }

      res.json({
        mix: {
          mode: deterministicMix.mode,
          title: deterministicMix.title,
          summary: deterministicMix.summary,
          energyArc: deterministicMix.energyArc,
          generatedAt: deterministicMix.generatedAt,
          tracks: deterministicMix.tracks,
        },
        latencyMs: deterministicMix.latencyMs,
      });
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to generate context-aware DJ mix."),
      });
    }
  });

  router.post("/ai-dj/next", aiLimiter, async (req: Request, res: Response) => {
    try {
      const currentTrack = req.body?.currentTrack as
        | (Partial<SongDTO> & { title?: string; artist?: string; genre?: string })
        | undefined;
      if (!currentTrack?.title) {
        res.status(400).json({ error: "currentTrack is required" });
        return;
      }

      const mode = String(req.body?.mode || "Smart Flow").slice(0, 40);
      const moodPrompt = String(req.body?.moodPrompt || "").slice(0, 200);
      const phase = String(req.body?.phase || "").slice(0, 80) || undefined;
      const retroDecade = String(req.body?.retroDecade || "").slice(0, 20) || undefined;
      const selectedArtists = Array.isArray(req.body?.selectedArtists)
        ? req.body.selectedArtists.map(String).filter(Boolean).slice(0, 15)
        : undefined;
      const strictArtistsOnly = Boolean(req.body?.strictArtistsOnly && selectedArtists && selectedArtists.length > 0);
      const skippedTracks = Array.isArray(req.body?.skippedTracks)
        ? req.body.skippedTracks.slice(0, 40)
        : undefined;
      const excludeIds = clampStringList(req.body?.excludeIds, 100, 128);
      const excludeTitles = clampStringList(req.body?.excludeTitles, 40, 160);
      const recentlyPlayedIds = clampStringList(req.body?.recentlyPlayedIds, 60, 128);
      const safeWeights = parseFiniteWeights(req.body?.weights);
      const limit = Math.min(Math.max(1, Number(req.body?.limit) || 10), 25);
      const offset = Math.max(0, Number(req.body?.offset) || 0);

      // Keep Devotional / Bhakti playback strictly inside OVARA BHAKTI sacred catalog
      const isBhaktiSeed =
        mode.toLowerCase() === "devotional" ||
        Boolean(currentTrack.bhaktiCategory || currentTrack.deity) ||
        (currentTrack.id ? Boolean(getBhaktiSongById(currentTrack.id)) : false) ||
        /devotional|bhajan/i.test(currentTrack.genre || "");

      if (isBhaktiSeed) {
        const t0 = Date.now();
        const skippedSet = new Set<string>(
          (skippedTracks || []).map((s: { id?: string }) => String(s?.id || "")).filter(Boolean)
        );
        const bhaktiRecs = getBhaktiRecommendations({
          currentTrack,
          singer: selectedArtists?.[0],
          mood: phase || moodPrompt || undefined,
          recentlyPlayedIds,
          excludeIds: [...excludeIds, ...Array.from(skippedSet)],
          limit: limit + offset + (strictArtistsOnly ? 30 : 0),
        });
        let pool = bhaktiRecs.tracks;
        if (selectedArtists && selectedArtists.length > 0) {
          const selSet = buildSelectedArtistSet(selectedArtists);
          if (strictArtistsOnly) {
            pool = pool.filter((s) => matchesSelectedArtists(inferProfile(s), selSet));
          } else {
            pool = [...pool].sort((a, b) => {
              const am = matchesSelectedArtists(inferProfile(a), selSet) ? 1 : 0;
              const bm = matchesSelectedArtists(inferProfile(b), selSet) ? 1 : 0;
              return bm - am;
            });
          }
        }
        const sliced = pool.slice(offset, offset + limit);
        res.json({
          suggestions: sliced,
          totalCandidates: pool.length,
          hasMore: pool.length > offset + limit,
          cached: false,
          latencyMs: Date.now() - t0,
          backend: "memory-indexed",
          context: {
            primarySinger: currentTrack.singer || currentTrack.artist || "Devotional Vocalist",
            secondaryArtists: [],
            releaseYear: currentTrack.releaseYear || "",
            musicalEra: "unknown",
            genre: "Devotional",
            mood: currentTrack.mood || "Peaceful & Meditative",
            energyTier: "calm",
            bpm: "unknown",
            language: currentTrack.language || "Hindi",
            mode: "Devotional",
          },
          weightsUsed: DEFAULT_RECOMMENDATION_WEIGHTS,
        });
        return;
      }

      const recPromise = getSmartNextRecommendations({
        currentTrack: {
          ...currentTrack,
          title: currentTrack.title,
        },
        mode,
        moodPrompt,
        phase,
        retroDecade,
        selectedArtists,
        strictArtistsOnly,
        skippedTracks,
        excludeIds,
        excludeTitles,
        recentlyPlayedIds,
        limit,
        offset,
        weights: safeWeights,
      });

      const result = await Promise.race([
        recPromise,
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("smart_next_timeout")), 2500)),
      ]);

      res.json(result);
    } catch (err) {
      res.status(504).json({
        error: safeErrorMessage(err, "Recommendation lookup timed out."),
      });
    }
  });

  // ---- Smart DJ Session Queue Generation & Locked-Aware Upcoming Regeneration ----
  const handleDjSession = async (req: Request, res: Response) => {
    try {
      const mode = String(req.body?.mode || "Party").slice(0, 40);
      const phase = String(req.body?.phase || "").slice(0, 80);
      const retroDecade = String(req.body?.retroDecade || "").slice(0, 20) || undefined;
      const eventType = String(req.body?.eventType || "").slice(0, 60) || undefined;
      const selectedArtists = Array.isArray(req.body?.selectedArtists)
        ? req.body.selectedArtists.map(String).filter(Boolean).slice(0, 15)
        : undefined;
      const strictArtistsOnly = Boolean(req.body?.strictArtistsOnly);
      const rawPreset = String(req.body?.transitionPreset || "normal").toLowerCase();
      const transitionPreset: TransitionPreset =
        rawPreset === "short" || rawPreset === "extended" ? rawPreset : "normal";
      const rawIntensity = String(req.body?.transitionIntensity || "").toLowerCase();
      const transitionIntensity: TransitionIntensity | undefined =
        rawIntensity === "smooth" || rawIntensity === "balanced" || rawIntensity === "energetic"
          ? (rawIntensity as TransitionIntensity)
          : undefined;
      const crossfadeDurationSec =
        typeof req.body?.crossfadeDurationSec === "number" && Number.isFinite(req.body.crossfadeDurationSec)
          ? Math.max(2, Math.min(12, req.body.crossfadeDurationSec))
          : null;
      const playBestSection = req.body?.playBestSection !== false;
      const avoidTuneEnabled =
        typeof req.body?.avoidTuneEnabled === "boolean"
          ? req.body.avoidTuneEnabled
          : playBestSection;
      const avoidStartingEnabled =
        typeof req.body?.avoidStartingEnabled === "boolean"
          ? req.body.avoidStartingEnabled
          : playBestSection;
      const trackCount = Math.min(Math.max(1, Number(req.body?.trackCount) || 12), 24);
      const mood = String(req.body?.mood || "").slice(0, 300);
      const currentTrack = req.body?.currentTrack as Partial<SongDTO> | undefined;
      const excludeIds = clampStringList(req.body?.excludeIds, 100, 128);
      const excludeTitles = clampStringList(req.body?.excludeTitles, 40, 160);
      const skippedTracks = Array.isArray(req.body?.skippedTracks)
        ? req.body.skippedTracks.slice(0, 50)
        : [];
      const lockedTracks = Array.isArray(req.body?.lockedTracks)
        ? req.body.lockedTracks.slice(0, 24)
        : [];

      const session = await generateDjSessionPlan({
        mode,
        phase,
        retroDecade,
        eventType,
        trackCount,
        mood,
        selectedArtists,
        strictArtistsOnly,
        transitionPreset,
        transitionIntensity,
        crossfadeDurationSec,
        playBestSection: avoidTuneEnabled || avoidStartingEnabled,
        avoidTuneEnabled,
        avoidStartingEnabled,
        currentTrack,
        excludeIds,
        excludeTitles,
        skippedTracks,
        lockedTracks,
      });

      if (session.tracks.length === 0 && !session.limitationNotice) {
        res.status(404).json({
          error:
            "No playable tracks matched this session configuration. Try adjusting the artist selection or mode.",
        });
        return;
      }

      res.json({ session });
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to prepare DJ session queue."),
      });
    }
  };
  router.post("/ai-dj/session", aiLimiter, handleDjSession);
  router.post("/ai-dj/session/regenerate", aiLimiter, handleDjSession);

  // ---- Track Structural Analysis & Verified Timestamp Endpoints ----
  router.post("/ai-dj/analyze-track", aiLimiter, async (req: Request, res: Response) => {
    try {
      const trackId = String(req.body?.trackId || req.body?.song?.id || "").trim().slice(0, 128);
      const bodySong = req.body?.song as Partial<SongDTO> | undefined;
      const catalogSong = trackId
        ? getCatalogSongById(trackId) || getBhaktiSongById(trackId)
        : undefined;

      const song: SongDTO | null = catalogSong
        ? catalogSong
        : bodySong?.id && bodySong?.title
          ? ({
              id: String(bodySong.id),
              title: String(bodySong.title),
              artist: String(bodySong.artist || bodySong.singer || "Unknown Artist"),
              singer: bodySong.singer,
              artists: bodySong.artists,
              album: String(bodySong.album || "Single"),
              coverUrl: String(bodySong.coverUrl || ""),
              durationMs: Number(bodySong.durationMs || (bodySong.duration || 210) * 1000),
              duration: Number(bodySong.duration || 210),
              genre: String(bodySong.genre || "Bollywood"),
              language: bodySong.language || "Hindi",
              releaseYear: bodySong.releaseYear,
              audioUrl: String(bodySong.audioUrl || ""),
              playbackSource: bodySong.playbackSource,
              playbackType: bodySong.playbackType,
              provider: bodySong.provider || "youtube",
              bpm: bodySong.bpm,
            } as SongDTO)
          : null;

      if (!song) {
        res.status(404).json({ error: "Track not found for structural analysis." });
        return;
      }

      const mode = String(req.body?.mode || "Party");
      const phase = String(req.body?.phase || mode);
      const rawPreset = String(req.body?.transitionPreset || "normal").toLowerCase();
      const transitionPreset: TransitionPreset =
        rawPreset === "short" || rawPreset === "extended" ? rawPreset : "normal";
      const rawIntensity = String(req.body?.transitionIntensity || "").toLowerCase();
      const transitionIntensity: TransitionIntensity | undefined =
        rawIntensity === "smooth" || rawIntensity === "balanced" || rawIntensity === "energetic"
          ? (rawIntensity as TransitionIntensity)
          : undefined;
      const crossfadeDurationSec =
        typeof req.body?.crossfadeDurationSec === "number" && Number.isFinite(req.body.crossfadeDurationSec)
          ? Math.max(2, Math.min(12, req.body.crossfadeDurationSec))
          : null;
      const playBestSection = req.body?.playBestSection !== false;
      const avoidTuneEnabled =
        typeof req.body?.avoidTuneEnabled === "boolean"
          ? req.body.avoidTuneEnabled
          : playBestSection;
      const avoidStartingEnabled =
        typeof req.body?.avoidStartingEnabled === "boolean"
          ? req.body.avoidStartingEnabled
          : playBestSection;
      const allowAudioDecode = req.body?.allowAudioDecode !== false;

      const analysis = await analyzeTrackStructure(song, {
        fetchLyrics: true,
        allowAudioDecode,
      });
      const window = selectOptimalSectionWindow({
        song,
        analysis,
        mode,
        phaseLabel: phase,
        trackIndex: 0,
        totalTracks: 1,
        transitionPreset,
        transitionIntensity,
        manualCrossfadeSec: crossfadeDurationSec,
        playBestSection: avoidTuneEnabled || avoidStartingEnabled,
        avoidTuneEnabled,
        avoidStartingEnabled,
      });

      res.json({
        analysis: {
          ...analysis,
          verifiedStructure: analysis.confidence !== "estimated_unverified",
        },
        window,
      });
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to analyze track structure."),
      });
    }
  });

  router.post("/ai-dj/analyze-batch", aiLimiter, async (req: Request, res: Response) => {
    try {
      const rawTracks = Array.isArray(req.body?.tracks)
        ? (req.body.tracks as Array<Partial<SongDTO>>).slice(0, 18)
        : [];
      if (rawTracks.length === 0) {
        res.json({ tracks: [] });
        return;
      }

      const mode = String(req.body?.mode || "Party");
      const phase = String(req.body?.phase || mode);
      const rawPreset = String(req.body?.transitionPreset || "normal").toLowerCase();
      const transitionPreset: TransitionPreset =
        rawPreset === "short" || rawPreset === "extended" ? rawPreset : "normal";
      const rawIntensity = String(req.body?.transitionIntensity || "").toLowerCase();
      const transitionIntensity: TransitionIntensity | undefined =
        rawIntensity === "smooth" || rawIntensity === "balanced" || rawIntensity === "energetic"
          ? (rawIntensity as TransitionIntensity)
          : undefined;
      const crossfadeDurationSec =
        typeof req.body?.crossfadeDurationSec === "number" && Number.isFinite(req.body.crossfadeDurationSec)
          ? Math.max(2, Math.min(12, req.body.crossfadeDurationSec))
          : null;
      const playBestSection = req.body?.playBestSection !== false;
      const avoidTuneEnabled =
        typeof req.body?.avoidTuneEnabled === "boolean"
          ? req.body.avoidTuneEnabled
          : playBestSection;
      const avoidStartingEnabled =
        typeof req.body?.avoidStartingEnabled === "boolean"
          ? req.body.avoidStartingEnabled
          : playBestSection;

      const resolvedSongs: SongDTO[] = rawTracks
        .map((bodySong) => {
          const trackId = String(bodySong?.id || "").trim();
          const catalogSong = trackId
            ? getCatalogSongById(trackId) || getBhaktiSongById(trackId)
            : undefined;
          if (catalogSong) return catalogSong;
          if (!trackId || !bodySong?.title) return null;
          return {
            id: trackId,
            title: String(bodySong.title),
            artist: String(bodySong.artist || bodySong.singer || "Unknown Artist"),
            singer: bodySong.singer,
            artists: bodySong.artists,
            album: String(bodySong.album || "Single"),
            coverUrl: String(bodySong.coverUrl || ""),
            durationMs: Number(bodySong.durationMs || (bodySong.duration || 210) * 1000),
            duration: Number(bodySong.duration || 210),
            genre: String(bodySong.genre || "Bollywood"),
            language: bodySong.language || "Hindi",
            releaseYear: bodySong.releaseYear,
            audioUrl: String(bodySong.audioUrl || ""),
            playbackSource: bodySong.playbackSource,
            playbackType: bodySong.playbackType,
            provider: bodySong.provider || "youtube",
            bpm: bodySong.bpm,
          } as SongDTO;
        })
        .filter((s): s is SongDTO => Boolean(s));

      if (resolvedSongs.length === 0) {
        res.json({ tracks: [] });
        return;
      }

      const analysisMap = await analyzeBatchForDjQueue(resolvedSongs, {
        concurrency: 4,
        timeBudgetMs: 2400,
        maxLiveLookups: 8,
        backgroundWarmRemaining: true,
        allowAudioDecode: true,
      });

      const enriched: Array<Record<string, unknown>> = [];
      let prevEnrichedSong: SongDTO | null = null;
      let prevAnalysis: ReturnType<typeof analysisMap.get> = undefined;

      for (let i = 0; i < resolvedSongs.length; i += 1) {
        const song = resolvedSongs[i];
        const analysis = analysisMap.get(song.id);
        if (!analysis) continue;
        const win = selectOptimalSectionWindow({
          song,
          analysis,
          prevSong: prevEnrichedSong,
          prevAnalysis: prevAnalysis || null,
          mode,
          phaseLabel: phase,
          trackIndex: i,
          totalTracks: resolvedSongs.length,
          transitionPreset,
          transitionIntensity,
          manualCrossfadeSec: crossfadeDurationSec,
          playBestSection: avoidTuneEnabled || avoidStartingEnabled,
          avoidTuneEnabled,
          avoidStartingEnabled,
        });

        const nextSongObj: SongDTO = {
          ...song,
          selectedStartSec: win.selectedStartSec,
          selectedEndSec: win.selectedEndSec,
          activeSectionLabel: win.activeSectionLabel,
          activeSectionType: win.activeSectionType,
          avoidSegments: win.avoidSegments,
        };
        prevEnrichedSong = nextSongObj;
        prevAnalysis = analysis;

        enriched.push({
          id: song.id,
          bpm: analysis.bpm ?? undefined,
          estimatedTempoBpm: analysis.estimatedTempoBpm ?? song.bpm,
          bpmSource: analysis.bpmSource,
          bpmConfidence: analysis.bpmConfidence,
          tempoStability: analysis.tempoStability,
          musicalKey: analysis.musicalKey ?? undefined,
          camelotKey: analysis.camelotKey ?? undefined,
          energyScore: analysis.energyScore,
          danceabilityScore: analysis.danceabilityScore,
          dynamicRangeScore: analysis.dynamicRangeScore,
          percussionProfile: analysis.percussionProfile,
          isLiveRecording: analysis.isLiveRecording,
          styleCluster: analysis.styleCluster,
          sections: analysis.sections,
          verifiedStructure: analysis.confidence !== "estimated_unverified",
          selectedStartSec: win.selectedStartSec,
          selectedEndSec: win.selectedEndSec,
          recommendedDurationSec: win.recommendedDurationSec,
          recommendedTransitionSec: win.selectedEndSec,
          activeSectionLabel: win.activeSectionLabel,
          activeSectionType: win.activeSectionType,
          activeSectionConfidence: win.activeSectionConfidence,
          activeSectionConfidenceScore: win.activeSectionConfidenceScore,
          overallConfidenceScore: analysis.overallConfidenceScore,
          analysisStatus: analysis.analysisStatus,
          analysisProvenance: analysis.analysisProvenance,
          waveformPeaks: analysis.waveformPeaks,
          vocalActivityCurve: analysis.vocalActivityCurve,
          beatGridSec: analysis.beatGridSec,
          phraseBoundariesSec: analysis.phraseBoundariesSec,
          transitionType: win.transitionType,
          transitionDurationSec: win.transitionDurationSec,
          transitionPlan: win.transitionPlan,
          avoidSegments: win.avoidSegments,
          transitionNote: win.transitionNote,
          aiReason: win.aiReason,
        });
      }

      res.json({ tracks: enriched });
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to analyze DJ batch tracks."),
      });
    }
  });

  router.post("/ai-dj/recalculate-ranges", aiLimiter, async (req: Request, res: Response) => {
    try {
      const rawTracks = Array.isArray(req.body?.tracks)
        ? (req.body.tracks as Array<Partial<SongDTO>>).slice(0, 24)
        : [];
      if (rawTracks.length === 0) {
        res.json({ tracks: [] });
        return;
      }

      const mode = String(req.body?.mode || "Party").slice(0, 40);
      const phase = String(req.body?.phase || mode).slice(0, 80);
      const rawPreset = String(req.body?.transitionPreset || "normal").toLowerCase();
      const transitionPreset: TransitionPreset =
        rawPreset === "short" || rawPreset === "extended" ? rawPreset : "normal";
      const rawIntensity = String(req.body?.transitionIntensity || "").toLowerCase();
      const transitionIntensity: TransitionIntensity | undefined =
        rawIntensity === "smooth" || rawIntensity === "balanced" || rawIntensity === "energetic"
          ? (rawIntensity as TransitionIntensity)
          : undefined;
      const crossfadeDurationSec =
        typeof req.body?.crossfadeDurationSec === "number" && Number.isFinite(req.body.crossfadeDurationSec)
          ? Math.max(2, Math.min(12, req.body.crossfadeDurationSec))
          : null;
      const avoidTuneEnabled = Boolean(req.body?.avoidTuneEnabled);
      const avoidStartingEnabled = Boolean(req.body?.avoidStartingEnabled);
      const manualOverrideIds = clampStringList(req.body?.manualOverrideIds, 24, 128);

      const resolvedSongs: SongDTO[] = rawTracks
        .map((bodySong) => {
          const trackId = String(bodySong?.id || "").trim().slice(0, 128);
          if (!trackId) return null;
          const catalogSong = getCatalogSongById(trackId) || getBhaktiSongById(trackId);
          if (catalogSong) {
            return {
              ...catalogSong,
              selectedStartSec:
                typeof bodySong.selectedStartSec === "number"
                  ? bodySong.selectedStartSec
                  : catalogSong.selectedStartSec,
              selectedEndSec:
                typeof bodySong.selectedEndSec === "number"
                  ? bodySong.selectedEndSec
                  : catalogSong.selectedEndSec,
              djPhase: bodySong.djPhase || catalogSong.djPhase,
            };
          }
          if (!bodySong?.title) return null;
          return {
            id: trackId,
            title: String(bodySong.title).slice(0, 200),
            artist: String(bodySong.artist || bodySong.singer || "Unknown Artist").slice(0, 200),
            singer: bodySong.singer,
            artists: bodySong.artists,
            album: String(bodySong.album || "Single").slice(0, 200),
            coverUrl: String(bodySong.coverUrl || ""),
            durationMs: Number(bodySong.durationMs || (bodySong.duration || 210) * 1000),
            duration: Number(bodySong.duration || 210),
            genre: String(bodySong.genre || "Bollywood"),
            language: bodySong.language || "Hindi",
            releaseYear: bodySong.releaseYear,
            audioUrl: String(bodySong.audioUrl || ""),
            playbackSource: bodySong.playbackSource,
            playbackType: bodySong.playbackType,
            provider: bodySong.provider || "youtube",
            bpm: bodySong.bpm,
            selectedStartSec: bodySong.selectedStartSec,
            selectedEndSec: bodySong.selectedEndSec,
            djPhase: bodySong.djPhase,
          } as SongDTO;
        })
        .filter((s): s is SongDTO => Boolean(s));

      if (resolvedSongs.length === 0) {
        res.json({ tracks: [] });
        return;
      }

      const updates = await recalculateDjQueueRanges({
        tracks: resolvedSongs,
        mode,
        phase,
        transitionPreset,
        transitionIntensity,
        crossfadeDurationSec,
        avoidTuneEnabled,
        avoidStartingEnabled,
        manualOverrideIds,
      });

      res.json({
        avoidTuneEnabled,
        avoidStartingEnabled,
        tracks: updates,
      });
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to recalculate AI DJ playback ranges."),
      });
    }
  });

  router.post("/ai-dj/preanalyze", aiLimiter, (req: Request, res: Response) => {
    try {
      const rawTracks = Array.isArray(req.body?.tracks)
        ? (req.body.tracks as Array<Partial<SongDTO>>).slice(0, 24)
        : [];
      const resolvedSongs: SongDTO[] = rawTracks
        .map((bodySong) => {
          const trackId = String(bodySong?.id || "").trim();
          if (!trackId) return null;
          const catalogSong = getCatalogSongById(trackId) || getBhaktiSongById(trackId);
          if (catalogSong) return catalogSong;
          if (!bodySong?.title) return null;
          return {
            id: trackId,
            title: String(bodySong.title),
            artist: String(bodySong.artist || bodySong.singer || "Unknown Artist"),
            singer: bodySong.singer,
            duration: Number(bodySong.duration || 210),
            durationMs: Number(bodySong.durationMs || (bodySong.duration || 210) * 1000),
            genre: String(bodySong.genre || "Bollywood"),
            album: String(bodySong.album || "Single"),
            coverUrl: String(bodySong.coverUrl || ""),
            audioUrl: String(bodySong.audioUrl || ""),
            playbackSource: bodySong.playbackSource,
            playbackType: bodySong.playbackType,
            provider: bodySong.provider || "youtube",
          } as SongDTO;
        })
        .filter((s): s is SongDTO => Boolean(s));

      if (resolvedSongs.length > 0) {
        preAnalyzeQueueBackground(resolvedSongs, { allowAudioDecode: true });
      }
      const statuses = getAnalysisStatusMap(resolvedSongs.map((s) => s.id));
      res.json({
        queuedCount: resolvedSongs.length,
        statuses,
      });
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to queue background DJ pre-analysis."),
      });
    }
  });

  router.post("/ai-dj/transition-plan", aiLimiter, async (req: Request, res: Response) => {
    try {
      const resolveSongInput = (raw: Partial<SongDTO> | undefined): SongDTO | null => {
        if (!raw?.id) return null;
        const tid = String(raw.id).trim();
        const cat = getCatalogSongById(tid) || getBhaktiSongById(tid);
        if (cat) return { ...cat, ...raw, id: cat.id };
        if (!raw.title) return null;
        return {
          id: tid,
          title: String(raw.title),
          artist: String(raw.artist || raw.singer || "Unknown Artist"),
          singer: raw.singer,
          duration: Number(raw.duration || 210),
          durationMs: Number(raw.durationMs || (raw.duration || 210) * 1000),
          genre: String(raw.genre || "Bollywood"),
          album: String(raw.album || "Single"),
          coverUrl: String(raw.coverUrl || ""),
          audioUrl: String(raw.audioUrl || ""),
          playbackSource: raw.playbackSource,
          playbackType: raw.playbackType,
          provider: raw.provider || "youtube",
        } as SongDTO;
      };

      const toSong = resolveSongInput(req.body?.toTrack as Partial<SongDTO> | undefined);
      if (!toSong) {
        res.status(400).json({ error: "Valid toTrack is required." });
        return;
      }
      const fromSong = resolveSongInput(req.body?.fromTrack as Partial<SongDTO> | undefined);

      const mode = String(req.body?.mode || "Party");
      const phase = String(req.body?.phase || mode);
      const rawIntensity = String(req.body?.transitionIntensity || "").toLowerCase();
      const transitionIntensity: TransitionIntensity | undefined =
        rawIntensity === "smooth" || rawIntensity === "balanced" || rawIntensity === "energetic"
          ? (rawIntensity as TransitionIntensity)
          : undefined;
      const crossfadeDurationSec =
        typeof req.body?.crossfadeDurationSec === "number" && Number.isFinite(req.body.crossfadeDurationSec)
          ? Math.max(2, Math.min(12, req.body.crossfadeDurationSec))
          : null;
      const autoRangeEnabled = req.body?.autoRangeEnabled !== false;
      const avoidTuneEnabled =
        typeof req.body?.avoidTuneEnabled === "boolean"
          ? req.body.avoidTuneEnabled
          : autoRangeEnabled;
      const avoidStartingEnabled =
        typeof req.body?.avoidStartingEnabled === "boolean"
          ? req.body.avoidStartingEnabled
          : autoRangeEnabled;

      const toManual = req.body?.manualOverrideTo as ManualRangeOverride | undefined;
      const fromManual = req.body?.manualOverrideFrom as ManualRangeOverride | undefined;

      const [toAnalysis, fromAnalysis] = await Promise.all([
        analyzeTrackStructure(toSong, { fetchLyrics: true, allowAudioDecode: true }),
        fromSong
          ? analyzeTrackStructure(fromSong, { fetchLyrics: true, allowAudioDecode: true })
          : Promise.resolve(null),
      ]);

      let prevDecisionRange = undefined;
      if (fromSong && fromAnalysis) {
        const fromDecision = computeDjTrackDecision({
          song: fromSong,
          analysis: fromAnalysis,
          mode,
          phaseLabel: phase,
          trackIndex: 0,
          autoRangeEnabled: avoidTuneEnabled || avoidStartingEnabled,
          avoidTuneEnabled,
          avoidStartingEnabled,
          transitionIntensity,
          manualCrossfadeSec: crossfadeDurationSec,
          manualOverride:
            fromManual && Number.isFinite(fromManual.startSec) && Number.isFinite(fromManual.endSec)
              ? fromManual
              : fromSong.selectedStartSec !== undefined && fromSong.selectedEndSec !== undefined
                ? { startSec: fromSong.selectedStartSec, endSec: fromSong.selectedEndSec }
                : null,
        });
        prevDecisionRange = fromDecision.range;
      }

      const toDecision = computeDjTrackDecision({
        song: toSong,
        analysis: toAnalysis || buildFastMetadataDjAnalysis(toSong),
        prevSong: fromSong,
        prevAnalysis: fromAnalysis,
        prevRange: prevDecisionRange,
        mode,
        phaseLabel: phase,
        trackIndex: fromSong ? 1 : 0,
        autoRangeEnabled: avoidTuneEnabled || avoidStartingEnabled,
        avoidTuneEnabled,
        avoidStartingEnabled,
        transitionIntensity,
        manualCrossfadeSec: crossfadeDurationSec,
        manualOverride: toManual ?? null,
      });

      res.json({
        decision: toDecision.decision,
        transitionPlan: toDecision.decision.transitionPlan,
        toAnalysis: {
          trackId: toAnalysis.trackId,
          bpm: toAnalysis.bpm,
          estimatedTempoBpm: toAnalysis.estimatedTempoBpm,
          musicalKey: toAnalysis.musicalKey,
          camelotKey: toAnalysis.camelotKey,
          energyScore: toAnalysis.energyScore,
          overallConfidenceScore: toAnalysis.overallConfidenceScore,
          analysisStatus: toAnalysis.analysisStatus,
          analysisProvenance: toAnalysis.analysisProvenance,
          sections: toAnalysis.sections,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to compute AI DJ transition plan."),
      });
    }
  });

  router.post(
    "/ai-dj/track-analysis",
    requireFirebaseAuth,
    aiLimiter,
    async (req: Request, res: Response) => {
      try {
        const trackId = String(req.body?.trackId || "").trim().slice(0, 128);
        if (!trackId || !/^[a-zA-Z0-9:._\-]{1,128}$/.test(trackId)) {
          res.status(400).json({ error: "Valid trackId is required." });
          return;
        }

        const catalogSong = getCatalogSongById(trackId) || getBhaktiSongById(trackId);
        const title = String(req.body?.title || catalogSong?.title || "Unknown Title").slice(0, 200);
        const artist = String(req.body?.artist || catalogSong?.artist || "Unknown Artist").slice(0, 200);
        const durationSec =
          typeof req.body?.durationSec === "number" && Number.isFinite(req.body.durationSec)
            ? Math.max(20, Math.round(req.body.durationSec))
            : Math.max(20, Math.round(catalogSong?.duration || 210));

        const measuredBpm =
          typeof req.body?.measuredBpm === "number" &&
          Number.isFinite(req.body.measuredBpm) &&
          req.body.measuredBpm >= 45 &&
          req.body.measuredBpm <= 210
            ? Math.round(req.body.measuredBpm)
            : undefined;
        const rawEnergy =
          typeof req.body?.energyScore === "number" && Number.isFinite(req.body.energyScore)
            ? Number(req.body.energyScore)
            : undefined;
        const energyScore =
          rawEnergy !== undefined
            ? Math.max(5, Math.min(100, rawEnergy <= 1 ? Math.round(rawEnergy * 100) : Math.round(rawEnergy)))
            : undefined;
        const rawDance =
          typeof req.body?.danceabilityScore === "number" && Number.isFinite(req.body.danceabilityScore)
            ? Number(req.body.danceabilityScore)
            : undefined;
        const danceabilityScore =
          rawDance !== undefined
            ? Math.max(5, Math.min(100, rawDance <= 1 ? Math.round(rawDance * 100) : Math.round(rawDance)))
            : undefined;
        const bestHookStartSec =
          typeof req.body?.peakStartSec === "number" && Number.isFinite(req.body.peakStartSec)
            ? Math.max(0, Math.round(req.body.peakStartSec))
            : undefined;
        const bestHookEndSec =
          typeof req.body?.peakEndSec === "number" && Number.isFinite(req.body.peakEndSec)
            ? Math.max(0, Math.round(req.body.peakEndSec))
            : undefined;
        const waveformPeaks = Array.isArray(req.body?.waveformPeaks)
          ? (req.body.waveformPeaks as number[]).filter((v) => typeof v === "number" && Number.isFinite(v)).slice(0, 96)
          : undefined;
        const vocalActivityCurve = Array.isArray(req.body?.vocalActivityCurve)
          ? (req.body.vocalActivityCurve as number[]).filter((v) => typeof v === "number" && Number.isFinite(v)).slice(0, 96)
          : undefined;
        const beatGridSec = Array.isArray(req.body?.beatGridSec)
          ? (req.body.beatGridSec as number[]).filter((v) => typeof v === "number" && Number.isFinite(v)).slice(0, 120)
          : undefined;

        const updated = await saveClientAudioMeasurements({
          trackId,
          title,
          artist,
          durationSec,
          bpm: measuredBpm,
          energyScore,
          danceabilityScore,
          bestHookStartSec,
          bestHookEndSec,
          waveformPeaks,
          vocalActivityCurve,
          beatGridSec,
        });

        res.json({ saved: Boolean(updated), analysis: updated });
      } catch (err) {
        res.status(500).json({
          error: safeErrorMessage(err, "Failed to save track audio measurements."),
        });
      }
    }
  );

  // ---- OVARA BHAKTI – Dedicated Devotional Destination Endpoints ----
  router.get("/bhakti/overview", (_req: Request, res: Response) => {
    res.json(getBhaktiOverview());
  });

  router.get("/bhakti/categories", (_req: Request, res: Response) => {
    res.json({ categories: getBhaktiCategories() });
  });

  router.get("/bhakti/categories/:slug", (req: Request, res: Response) => {
    const slug = String(req.params.slug || "").trim().toLowerCase();
    const category = getBhaktiCategoryMeta(slug);
    if (!category) {
      res.status(404).json({ error: "Devotional category not found" });
      return;
    }
    const rawSort = String(req.query.sort || "popular").toLowerCase();
    const sort =
      rawSort === "newest" || rawSort === "oldest" || rawSort === "title" || rawSort === "duration"
        ? rawSort
        : "popular";
    const result = queryBhaktiSongs({
      category: slug,
      singer: String(req.query.singer || "").trim() || undefined,
      language: String(req.query.language || "").trim() || undefined,
      playableOnly: req.query.playableOnly === "true" || req.query.playableOnly === "1",
      sort,
      page: Math.max(1, Number(req.query.page) || 1),
      limit: Math.min(Math.max(1, Number(req.query.limit) || 30), 100),
    });
    res.json({ category, ...result });
  });

  router.get("/bhakti/songs", (req: Request, res: Response) => {
    const rawSort = String(req.query.sort || "popular").toLowerCase();
    const sort =
      rawSort === "newest" || rawSort === "oldest" || rawSort === "title" || rawSort === "duration"
        ? rawSort
        : "popular";
    const result = queryBhaktiSongs({
      q: String(req.query.q || "").trim() || undefined,
      category: String(req.query.category || "").trim() || undefined,
      deity: String(req.query.deity || "").trim() || undefined,
      singer: String(req.query.singer || "").trim() || undefined,
      language: String(req.query.language || "").trim() || undefined,
      mood: String(req.query.mood || "").trim() || undefined,
      festival: String(req.query.festival || "").trim() || undefined,
      playableOnly: req.query.playableOnly === "true" || req.query.playableOnly === "1",
      sort,
      page: Math.max(1, Number(req.query.page) || 1),
      limit: Math.min(Math.max(1, Number(req.query.limit) || 24), 100),
    });
    res.json(result);
  });

  router.get("/bhakti/search", (req: Request, res: Response) => {
    const q = String(req.query.q || "").trim();
    const rawSort = String(req.query.sort || "popular").toLowerCase();
    const sort =
      rawSort === "newest" || rawSort === "oldest" || rawSort === "title" || rawSort === "duration"
        ? rawSort
        : "popular";
    const songsRes = queryBhaktiSongs({
      q: q || undefined,
      category: String(req.query.category || "").trim() || undefined,
      deity: String(req.query.deity || "").trim() || undefined,
      singer: String(req.query.singer || "").trim() || undefined,
      language: String(req.query.language || "").trim() || undefined,
      playableOnly: req.query.playableOnly === "true" || req.query.playableOnly === "1",
      sort,
      page: Math.max(1, Number(req.query.page) || 1),
      limit: Math.min(Math.max(1, Number(req.query.limit) || 24), 100),
    });
    const artists = getBhaktiArtistsDirectory(q || undefined, 16);
    res.json({
      ...songsRes,
      artists,
    });
  });

  router.get("/bhakti/artists", (req: Request, res: Response) => {
    const q = String(req.query.q || "").trim() || undefined;
    const limit = Math.min(Math.max(1, Number(req.query.limit) || 80), 200);
    res.json({ artists: getBhaktiArtistsDirectory(q, limit) });
  });

  router.get("/bhakti/artists/:slug", (req: Request, res: Response) => {
    const slug = String(req.params.slug || "").trim();
    const artist = getBhaktiArtistProfile(slug);
    if (!artist) {
      res.status(404).json({ error: "Devotional artist not found" });
      return;
    }
    const recs = getBhaktiRecommendations({
      singer: artist.name,
      limit: 10,
    });
    res.json({ artist, recommendations: recs });
  });

  router.get("/bhakti/experiences", (_req: Request, res: Response) => {
    res.json({ experiences: getBhaktiExperiencesList() });
  });

  router.get("/bhakti/experiences/:slug", (req: Request, res: Response) => {
    const slug = String(req.params.slug || "").trim().toLowerCase();
    const experience = getBhaktiExperienceBySlug(slug);
    if (!experience) {
      res.status(404).json({ error: "Devotional experience not found" });
      return;
    }
    res.json({ experience });
  });

  router.post("/bhakti/recommendations", aiLimiter, (req: Request, res: Response) => {
    const rawLimit = Number(req.body?.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.round(rawLimit)), 30) : 12;
    const result = getBhaktiRecommendations({
      currentTrack: req.body?.currentTrack,
      deity: typeof req.body?.deity === "string" ? req.body.deity.slice(0, 80) : undefined,
      singer: typeof req.body?.singer === "string" ? req.body.singer.slice(0, 120) : undefined,
      mood: typeof req.body?.mood === "string" ? req.body.mood.slice(0, 80) : undefined,
      recentlyPlayedIds: Array.isArray(req.body?.recentlyPlayedIds)
        ? req.body.recentlyPlayedIds.map(String).slice(0, 50)
        : undefined,
      excludeIds: Array.isArray(req.body?.excludeIds)
        ? req.body.excludeIds.map(String).slice(0, 50)
        : undefined,
      limit,
    });
    res.json(result);
  });

  // ---- OVARA UNFOLDED: Verified Music Director Credits & Poster Image Proxy ----
  router.post("/unfolded/enrich-credits", aiLimiter, async (req: Request, res: Response) => {
    try {
      const rawTracks = Array.isArray(req.body?.tracks) ? req.body.tracks : [];
      const tracks = rawTracks
        .slice(0, 300)
        .filter((t: unknown): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
        .map((t: Record<string, unknown>) => ({
          songId: String(t.songId || "").slice(0, 128),
          title: String(t.title || "").slice(0, 200),
          artist: String(t.artist || "").slice(0, 200),
          album: typeof t.album === "string" ? t.album.slice(0, 200) : undefined,
          releaseYear: typeof t.releaseYear === "string" ? t.releaseYear.slice(0, 10) : undefined,
        }))
        .filter((t: { songId: string; title: string }) => t.songId && t.title);

      const artistNames = Array.isArray(req.body?.artistNames)
        ? req.body.artistNames.map((n: unknown) => String(n || "").trim().slice(0, 120)).filter(Boolean).slice(0, 120)
        : [];

      const enriched = await enrichUnfoldedCreditsAndPortraits({ tracks, artistNames });
      res.json(enriched);
    } catch (err) {
      res.status(500).json({
        error: safeErrorMessage(err, "Failed to enrich OVARA UNFOLDED credits."),
      });
    }
  });

  router.get("/unfolded/poster-image", async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || "").trim();
    if (!rawUrl) {
      res.status(400).json({ error: "url query parameter is required" });
      return;
    }

    // Support verified local portrait assets cleanly
    if (/^\/assets\/[a-zA-Z0-9._\/-]+$/.test(rawUrl) && !rawUrl.includes("..")) {
      const resolvedLocal = path.resolve(__dirname, "public", rawUrl.replace(/^\/+/, ""));
      const publicRoot = path.resolve(__dirname, "public");
      if (resolvedLocal.startsWith(publicRoot + path.sep) && fs.existsSync(resolvedLocal)) {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.sendFile(resolvedLocal);
        return;
      }
    }

    const safeUrl = isAllowedPosterImageUrl(rawUrl);
    if (!safeUrl) {
      res.status(403).json({ error: "Image host is not on the verified poster proxy allowlist" });
      return;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const upstream = await fetch(safeUrl.toString(), {
        signal: controller.signal,
        headers: {
          "User-Agent": "OVARA-Poster-Renderer/1.0",
          Accept: "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8",
        },
      });
      clearTimeout(timeout);

      if (!upstream.ok) {
        res.status(502).json({ error: "Failed to load upstream image" });
        return;
      }

      const contentType = upstream.headers.get("content-type") || "image/jpeg";
      if (!contentType.startsWith("image/") || contentType.includes("svg")) {
        res.status(415).json({ error: "Unsupported upstream image format" });
        return;
      }

      const arrBuf = await upstream.arrayBuffer();
      if (arrBuf.byteLength > 8 * 1024 * 1024) {
        res.status(413).json({ error: "Image exceeds poster proxy limit" });
        return;
      }

      res.setHeader("Content-Type", contentType);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.send(Buffer.from(arrBuf));
    } catch {
      res.status(504).json({ error: "Upstream image request timed out" });
    }
  });

  // ---- High-Performance Responsive Image Proxy & WebP/AVIF Optimizer ----
  router.get("/media/img", async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || "").trim();
    if (!rawUrl) {
      res.status(400).json({ error: "url query parameter is required" });
      return;
    }

    const reqWidth = snapWidth(req.query.w);
    if (/^\/assets\/artists\/[a-z0-9._-]+\.(?:jpg|jpeg|png|webp)$/i.test(rawUrl) && !rawUrl.includes("..")) {
      const stem = rawUrl.replace(/\.(?:jpg|jpeg|png|webp)$/i, "");
      const localVariant = path.resolve(__dirname, "public", `${stem.replace(/^\/+/, "")}-${reqWidth <= 96 ? 96 : reqWidth <= 180 ? 180 : 384}.webp`);
      const publicRoot = path.resolve(__dirname, "public");
      if (localVariant.startsWith(publicRoot + path.sep) && fs.existsSync(localVariant)) {
        res.setHeader("Cache-Control", "public, max-age=604800, immutable");
        res.setHeader("Content-Type", "image/webp");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.sendFile(localVariant);
        return;
      }
    }

    const fitMode = req.query.mode === "portrait" ? "portrait" : "inside";
    const result = await getOptimizedRemoteImage({
      url: rawUrl,
      width: reqWidth,
      format: typeof req.query.fmt === "string" ? req.query.fmt : undefined,
      acceptHeader: typeof req.headers.accept === "string" ? req.headers.accept : undefined,
      fitMode,
    });

    if (!result) {
      res.status(404).json({ error: "Image unavailable or host not allowlisted" });
      return;
    }

    if (req.headers["if-none-match"] === result.etag) {
      res.status(304).end();
      return;
    }

    res.setHeader("Content-Type", result.contentType);
    res.setHeader("ETag", result.etag);
    res.setHeader("Cache-Control", "public, max-age=604800, immutable");
    res.setHeader("Vary", "Accept");
    res.setHeader("X-Ovara-Img-Cache", result.cacheHit);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.send(result.buffer);
  });

  router.get("/media/stats", (_req: Request, res: Response) => {
    res.json({
      ...getMediaProxyStats(),
      imagekit: getImageKitStatus(),
    });
  });

  // ---- ImageKit Upload Auth & Avatar Upload (server-signed, Firebase Auth protected) ----
  router.get("/media/imagekit-auth", requireFirebaseAuth, (_req: Request, res: Response) => {
    const params = getImageKitAuthParams();
    if (!params) {
      res.status(503).json({
        error: "ImageKit is not configured on the server.",
        configured: false,
      });
      return;
    }
    res.json({
      configured: true,
      ...params,
    });
  });

  router.post("/media/upload-avatar", requireFirebaseAuth, playbackLimiter, async (req: Request, res: Response) => {
    if (!isImageKitConfigured()) {
      res.status(503).json({
        error: "ImageKit is not configured on the server.",
        configured: false,
      });
      return;
    }

    const dataUri = typeof req.body?.dataUri === "string" ? req.body.dataUri.trim() : "";
    const fileName = typeof req.body?.fileName === "string" ? req.body.fileName.trim() : undefined;
    const uid = (req as { firebaseUser?: { uid?: string } }).firebaseUser?.uid || "user";

    if (!dataUri) {
      res.status(400).json({ error: "Image payload (dataUri) is required." });
      return;
    }

    try {
      const uploaded = await uploadAvatarToImageKit({ userId: uid, dataUri, fileName });
      res.json({
        configured: true,
        provider: "imagekit",
        ...uploaded,
      });
    } catch (err) {
      res.status(502).json({
        error: safeErrorMessage(err, "Failed to upload avatar to ImageKit."),
      });
    }
  });

  // Real PostgreSQL-backed auth, profile, liked songs, listening history & user playlists
  router.use(createAccountRouter());

  router.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "API endpoint not found" });
  });

  function apiErrorMiddleware(err: unknown, _req: Request, res: Response, _next: NextFunction) {
    if (res.headersSent) return;
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof (err as { status?: unknown }).status === "number"
        ? Math.min(599, Math.max(400, (err as { status: number }).status))
        : 500;
    const rawMsg =
      err instanceof Error
        ? err.message
        : typeof err === "object" && err !== null && "message" in err && typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : "Internal server error";
    const safeMsg = status >= 500 && IS_PROD ? "Internal server error" : rawMsg || "Request failed";
    res.status(status).json({ error: safeMsg });
  }

  router.use(apiErrorMiddleware);

  return router;
}

async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(securityHeadersMiddleware);
  app.use(compressionMiddleware);
  app.use(express.json({ limit: "1mb" }));
  app.use(corsMiddleware);

  const apiRouter = createApiRouter();
  app.use("/api/v1", apiCacheControlMiddleware, apiRouter);
  app.use("/api", apiCacheControlMiddleware, apiRouter);
  app.use(["/api", "/api/v1"], (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof (err as { status?: unknown }).status === "number"
        ? Math.min(599, Math.max(400, (err as { status: number }).status))
        : 500;
    const rawMsg =
      err instanceof Error
        ? err.message
        : typeof err === "object" && err !== null && "message" in err && typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : "Internal server error";
    const safeMsg = status >= 500 && IS_PROD ? "Internal server error" : rawMsg || "Request failed";
    res.status(status).json({ error: safeMsg });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          etag: true,
          lastModified: true,
          setHeaders: (res, filePath) => {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            } else if (filePath.endsWith("sw.js")) {
              res.setHeader("Content-Type", "application/javascript; charset=utf-8");
              res.setHeader("Cache-Control", "no-cache");
            } else if (filePath.endsWith("manifest.webmanifest")) {
              res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
              res.setHeader("Cache-Control", "no-cache");
            } else if (filePath.endsWith("index.html")) {
              res.setHeader("Cache-Control", "no-cache");
            } else {
              res.setHeader("Cache-Control", "public, max-age=86400");
            }
          },
        })
      );
      app.get("*", (_req: Request, res: Response) => {
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(path.join(distDir, "index.html"));
      });
    } else {
      app.get("/", (_req: Request, res: Response) => {
        res.json({
          ok: true,
          service: "ovara-api",
          status: "running",
          health: "/api/health",
        });
      });
    }
  }

  const catalogCounts = bootstrapCentralizedCatalog();
  const hydratedPlaybackCount = hydrateSoundtrackPlaybackCacheIntoCatalog();
  warmRecommendationIndexes();
  const bhaktiCounts = warmBhaktiCatalogIndex();
  ensureSearchIndex(true);
  startAutomatedDiscoveryScheduler();
  console.log(
    `Centralized Hindi/Bollywood catalog ready: ${catalogCounts.total} unique songs (${catalogCounts.playable} verified playable, ${catalogCounts.unavailable} unavailable${hydratedPlaybackCount > 0 ? `, ${hydratedPlaybackCount} hydrated from playback cache` : ""})`
  );
  console.log(
    `OVARA BHAKTI devotional catalog ready: ${bhaktiCounts.totalBhajans} unique devotional tracks (${bhaktiCounts.verifiedPlayableCount} verified playable, ${bhaktiCounts.unavailableCount} unavailable)`
  );

  // Warm PostgreSQL schema idempotently (non-fatal if DATABASE_URL is unreachable)
  if (isDatabaseConfigured()) {
    void initDatabase();
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`OVARA server running on http://0.0.0.0:${PORT} (API mounted at /api and /api/v1)`);
  });

  let shuttingDown = false;
  const shutdownGracefully = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down OVARA server gracefully...`);
    stopAutomatedDiscoveryScheduler();
    const forceExitTimer = setTimeout(() => {
      process.exit(0);
    }, 8000);
    forceExitTimer.unref?.();
    server.close(() => {
      void closeDatabase().finally(() => {
        clearTimeout(forceExitTimer);
        process.exit(0);
      });
    });
  };

  process.once("SIGTERM", () => shutdownGracefully("SIGTERM"));
  process.once("SIGINT", () => shutdownGracefully("SIGINT"));
}

startServer().catch((err) => {
  console.error("Failed to start OVARA server:", err);
  process.exit(1);
});
