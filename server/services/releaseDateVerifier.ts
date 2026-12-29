import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type { ReleaseType, ReleaseVerificationStatus } from "../providers/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../data");
const CACHE_FILE = path.join(DATA_DIR, "releaseDateVerificationCache.json");

export const NEW_RELEASE_MAX_AGE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const VERIFIED_TTL_MS = 7 * DAY_MS;
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

export interface VerifiedReleaseDateRecord {
  cacheKey: string;
  title: string;
  artist: string;
  originalReleaseDate?: string;
  providerUploadDate?: string;
  source: "itunes_earliest" | "spotify_verified" | "musicbrainz" | "catalog_earlier" | "none";
  matchedAlbum?: string;
  status: ReleaseVerificationStatus;
  releaseType: ReleaseType;
  checkedAt: string;
  expiresAt: number;
  note?: string;
}

export interface ReleaseDateCandidateInput {
  id: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  language?: string;
  isrc?: string;
  releaseDate?: string;
  originalReleaseDate?: string;
  providerUploadDate?: string;
  releaseType?: ReleaseType;
  provider?: string;
  releaseCountry?: string;
  importedAt?: string;
}

const REUPLOAD_OR_REMASTER_RX =
  /\b(remaster(?:ed)?|re[\s-]?upload(?:ed)?|lyric(?:s)?[\s-]+video|official[\s-]+lyric(?:s)?|8k\b|4k[\s-]+(?:video|remaster|full)|full[\s-]+video[\s-]+songs?|recreat(?:ed|ion)|slowed[\s+]+reverb|lofi[\s-]+(?:flip|mix|version)|8d[\s-]+audio|cover[\s-]+version|tribute[\s-]+to|in[\s-]+the[\s-]+style[\s-]+of|whatsapp[\s-]+status)\b/i;

const COMPILATION_OR_REISSUE_ALBUM_RX =
  /\b(greatest[\s-]+hits|best[\s-]+of|essential\b|anthology|collection|classic[\s-]+hits|gold[\s-]+edition|evergreen|retro[\s-]+hits|90s[\s-]+hits|80s[\s-]+hits|70s[\s-]+hits|2000s[\s-]+hits|2010s[\s-]+hits|throwback|reissue|anniversary[\s-]+edition|superhit|super[\s-]+hits|non[\s-]?stop|jukebox|hits[\s-]+of)\b/i;

const RECREATION_TITLE_RX =
  /\b(?:2\.0|reprise|revisited|redux|revamped|remake)\b/i;

const cache = new Map<string, VerifiedReleaseDateRecord>();
let cacheLoaded = false;
let cacheSaveTimer: NodeJS.Timeout | null = null;

function ensureCacheLoaded(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = fs.readFileSync(CACHE_FILE, "utf8");
      const parsed = JSON.parse(raw) as { entries?: VerifiedReleaseDateRecord[] };
      for (const entry of parsed.entries || []) {
        if (entry?.cacheKey) cache.set(entry.cacheKey, entry);
      }
    }
  } catch {
    // Clean cache fallback
  }
}

export function persistReleaseVerificationCacheNow(): void {
  if (cacheSaveTimer) {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = null;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({
        updatedAt: new Date().toISOString(),
        entries: Array.from(cache.values()),
      }),
      "utf8"
    );
  } catch {
    // Read-only safe fallback
  }
}

function scheduleCachePersist(): void {
  if (cacheSaveTimer) return;
  cacheSaveTimer = setTimeout(() => {
    cacheSaveTimer = null;
    persistReleaseVerificationCacheNow();
  }, 500);
}

export function cleanSongTitleForVerification(raw: string): string {
  return (raw || "")
    .split("|")[0]
    .replace(/\([^)]*(?:official|video|audio|lyric|visualizer|full|song|hd|4k|8k|remaster|from|feat\.?|ft\.?|t-series|zee music|sony)[^)]*\)/gi, " ")
    .replace(/\[[^\]]*(?:official|video|audio|lyric|visualizer|full|song|hd|4k|8k|remaster|from|feat\.?|ft\.?)[^\]]*\]/gi, " ")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(?:official|music|full|lyric(?:s)?|visualizer|audio|video|songs?|4k|8k|hd|remaster(?:ed)?|new\s+(?:hindi|punjabi|haryanvi|english)\s+songs?\s*20\d\d)\b/gi, " ")
    .replace(/[.:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCompareToken(raw: string): string {
  return (raw || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\u0900-\u097f\u0a00-\u0a7f]/g, "");
}

export function extractPrimaryArtistForVerification(raw: string): string {
  const first = (raw || "").split(/[,;&/]|\bfeat\.?\b|\bft\.?\b/i)[0] || raw || "";
  return first.replace(/[^a-zA-Z0-9\u0900-\u097f\u0a00-\u0a7f\s'-]/g, " ").replace(/\s+/g, " ").trim();
}

export function buildVerificationCacheKey(title: string, artist: string): string {
  const cleanTitle = normalizeCompareToken(cleanSongTitleForVerification(title));
  const cleanArtist = normalizeCompareToken(extractPrimaryArtistForVerification(artist));
  return `${cleanTitle}::${cleanArtist}`;
}

export function toIsoDateOnly(dateStr?: string): string | undefined {
  if (!dateStr) return undefined;
  const trimmed = dateStr.trim();
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1950 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return undefined;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function ageDaysFromIsoDate(isoDate?: string, nowMs = Date.now()): number | undefined {
  const normalized = toIsoDateOnly(isoDate);
  if (!normalized) return undefined;
  const ms = Date.parse(`${normalized}T00:00:00Z`);
  if (!Number.isFinite(ms)) return undefined;
  return Math.floor((nowMs - ms) / DAY_MS);
}

/**
 * Classifies whether a release title/album looks like a remaster, recreation, lyric video,
 * or re-upload rather than a brand-new first-time original release.
 */
export function detectReleaseOriginType(input: ReleaseDateCandidateInput): {
  releaseType: ReleaseType;
  isRemasterOrReupload: boolean;
  isRecreation: boolean;
  isCompilationOrReissue: boolean;
  reason?: string;
} {
  const title = (input.title || "").trim();
  const album = (input.album || "").trim();
  const hay = `${title} ${album}`;

  if (/\bremaster(?:ed)?\b/i.test(hay)) {
    return {
      releaseType: "remaster",
      isRemasterOrReupload: true,
      isRecreation: false,
      isCompilationOrReissue: COMPILATION_OR_REISSUE_ALBUM_RX.test(album),
      reason: "Remastered version of an existing recording",
    };
  }
  if (RECREATION_TITLE_RX.test(title)) {
    return {
      releaseType: "recreation",
      isRemasterOrReupload: true,
      isRecreation: true,
      isCompilationOrReissue: false,
      reason: "Recreated/remake version (2.0/reprise/revisited)",
    };
  }
  if (REUPLOAD_OR_REMASTER_RX.test(hay)) {
    return {
      releaseType: input.releaseType || "single",
      isRemasterOrReupload: true,
      isRecreation: false,
      isCompilationOrReissue: COMPILATION_OR_REISSUE_ALBUM_RX.test(album),
      reason: "Re-upload, lyric video, cover, or edited version",
    };
  }
  if (COMPILATION_OR_REISSUE_ALBUM_RX.test(album)) {
    return {
      releaseType: "compilation",
      isRemasterOrReupload: true,
      isRecreation: false,
      isCompilationOrReissue: true,
      reason: "Compilation/reissue/greatest-hits album",
    };
  }

  return {
    releaseType: input.releaseType || "single",
    isRemasterOrReupload: false,
    isRecreation: false,
    isCompilationOrReissue: false,
  };
}

function isStrongTrackMatch(
  targetTitleNorm: string,
  targetArtistNorm: string,
  candidateTitleRaw: string,
  candidateArtistRaw: string
): boolean {
  const candTitleNorm = normalizeCompareToken(cleanSongTitleForVerification(candidateTitleRaw));
  const candArtistNorm = normalizeCompareToken(candidateArtistRaw);
  if (!targetTitleNorm || !candTitleNorm) return false;

  const titleExact =
    candTitleNorm === targetTitleNorm ||
    (targetTitleNorm.length >= 6 && candTitleNorm.startsWith(targetTitleNorm)) ||
    (candTitleNorm.length >= 6 && targetTitleNorm.startsWith(candTitleNorm));
  if (!titleExact) return false;

  if (!targetArtistNorm || targetArtistNorm.length < 3) return true;
  if (!candArtistNorm) return false;

  // Match if either artist token contains the other or shares the first significant word
  if (candArtistNorm.includes(targetArtistNorm) || targetArtistNorm.includes(candArtistNorm)) {
    return true;
  }
  const tPrefix = targetArtistNorm.slice(0, Math.min(5, targetArtistNorm.length));
  return tPrefix.length >= 4 && candArtistNorm.includes(tPrefix);
}

/**
 * Queries iTunes Search API for the exact recording across countries and returns the
 * EARLIEST verified official releaseDate for that song (catches reissues, compilations,
 * and YouTube re-uploads of old songs).
 */
async function lookupEarliestItunesReleaseDate(
  title: string,
  artist: string,
  preferredCountry: "IN" | "US" = "IN"
): Promise<{ earliestDate?: string; matchedAlbum?: string; matchCount: number }> {
  const cleanTitle = cleanSongTitleForVerification(title);
  const primaryArtist = extractPrimaryArtistForVerification(artist);
  if (cleanTitle.length < 2) return { matchCount: 0 };

  const targetTitleNorm = normalizeCompareToken(cleanTitle);
  const targetArtistNorm = normalizeCompareToken(primaryArtist);
  const term = `${cleanTitle} ${primaryArtist}`.trim();
  const countries: Array<"IN" | "US"> = preferredCountry === "US" ? ["US", "IN"] : ["IN", "US"];

  let earliestDate: string | undefined;
  let matchedAlbum: string | undefined;
  let matchCount = 0;

  for (const country of countries) {
    try {
      const url = new URL("https://itunes.apple.com/search");
      url.searchParams.set("term", term);
      url.searchParams.set("entity", "song");
      url.searchParams.set("limit", "25");
      url.searchParams.set("country", country);

      const res = await fetch(url.toString(), {
        headers: { "User-Agent": "OVARA-Music-App/1.0" },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) continue;

      const json = (await res.json()) as {
        results?: Array<{
          trackName?: string;
          artistName?: string;
          collectionName?: string;
          releaseDate?: string;
          wrapperType?: string;
        }>;
      };

      for (const item of json.results || []) {
        if (!item.trackName || !item.releaseDate) continue;
        if (!isStrongTrackMatch(targetTitleNorm, targetArtistNorm, item.trackName, item.artistName || "")) {
          continue;
        }
        const iso = toIsoDateOnly(item.releaseDate);
        if (!iso) continue;
        matchCount += 1;
        if (!earliestDate || iso < earliestDate) {
          earliestDate = iso;
          matchedAlbum = item.collectionName;
        }
      }

      // If we already found a match older than 30d in the first country, no need for second call
      if (earliestDate && (ageDaysFromIsoDate(earliestDate) ?? 0) > NEW_RELEASE_MAX_AGE_DAYS) {
        break;
      }
      // If we found strong matches in preferred country, avoid unnecessary second call
      if (matchCount >= 2 && country === preferredCountry) {
        break;
      }
    } catch {
      // Non-fatal network error; fallback handled cleanly by caller
    }
  }

  return { earliestDate, matchedAlbum, matchCount };
}

/**
 * Picks the strictly earlier valid ISO date between two candidates.
 * Guarantees we never overwrite originalReleaseDate with a newer provider upload date.
 */
export function pickEarlierIsoDate(a?: string, b?: string): string | undefined {
  const isoA = toIsoDateOnly(a);
  const isoB = toIsoDateOnly(b);
  if (!isoA) return isoB;
  if (!isoB) return isoA;
  return isoA <= isoB ? isoA : isoB;
}

export function getCachedReleaseDateVerification(
  title: string,
  artist: string
): VerifiedReleaseDateRecord | null {
  ensureCacheLoaded();
  const key = buildVerificationCacheKey(title, artist);
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) return null;
  return hit;
}

/**
 * Fast, synchronous lookup of earlier catalog entries for the same recording.
 * Used during both live sync and feed filtering to instantly catch re-uploads of existing songs.
 */
export function buildCatalogEarliestDateIndex(
  songs: Array<{
    id: string;
    isrc?: string;
    title: string;
    artist: string;
    releaseDate?: string;
    originalReleaseDate?: string;
    provider?: string;
  }>
): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of songs) {
    // Only trust non-YouTube dates or already-verified originalReleaseDate in the earliest index
    const candidateDate = toIsoDateOnly(
      s.originalReleaseDate || (s.provider !== "youtube" ? s.releaseDate : undefined)
    );
    if (!candidateDate) continue;

    const key = buildVerificationCacheKey(s.title, s.artist);
    if (key.length > 3) {
      const prev = map.get(key);
      if (!prev || candidateDate < prev) map.set(key, candidateDate);
    }

    const isrc = (s.isrc || "").trim().toUpperCase();
    if (isrc.length >= 10) {
      const ik = `isrc:${isrc}`;
      const prevI = map.get(ik);
      if (!prevI || candidateDate < prevI) map.set(ik, candidateDate);
    }
  }
  return map;
}

export interface VerifyOriginalReleaseOptions {
  nowMs?: number;
  allowFutureRelease?: boolean;
  catalogEarliestIndex?: Map<string, string>;
  skipNetworkLookup?: boolean;
  forceRefresh?: boolean;
}

/**
 * Verifies the true first-time originalReleaseDate of a song before admitting it to New Releases.
 * Never trusts YouTube upload date as originalReleaseDate.
 */
export async function verifyOriginalReleaseDate(
  input: ReleaseDateCandidateInput,
  options?: VerifyOriginalReleaseOptions
): Promise<VerifiedReleaseDateRecord> {
  ensureCacheLoaded();
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cacheKey = buildVerificationCacheKey(input.title, input.artist);
  const origin = detectReleaseOriginType(input);

  const isYouTube = input.provider === "youtube";
  const providerUploadDate = toIsoDateOnly(
    input.providerUploadDate || (isYouTube ? input.releaseDate : undefined)
  );
  const trustedInputOriginal = toIsoDateOnly(
    input.originalReleaseDate || (!isYouTube ? input.releaseDate : undefined)
  );

  // 1. Remaster / recreation / lyric-video / compilation check
  if (origin.isRemasterOrReupload) {
    const rec: VerifiedReleaseDateRecord = {
      cacheKey,
      title: input.title,
      artist: input.artist,
      originalReleaseDate: trustedInputOriginal,
      providerUploadDate,
      source: trustedInputOriginal ? "catalog_earlier" : "none",
      status: "rejected_reupload",
      releaseType: origin.releaseType,
      checkedAt: nowIso,
      expiresAt: nowMs + VERIFIED_TTL_MS,
      note: origin.reason,
    };
    cache.set(cacheKey, rec);
    scheduleCachePersist();
    return rec;
  }

  // 2. Check existing local catalog earliest date first
  let catalogEarliest: string | undefined;
  if (options?.catalogEarliestIndex) {
    const byKey = options.catalogEarliestIndex.get(cacheKey);
    const byIsrc =
      input.isrc && input.isrc.trim().length >= 10
        ? options.catalogEarliestIndex.get(`isrc:${input.isrc.trim().toUpperCase()}`)
        : undefined;
    catalogEarliest = pickEarlierIsoDate(byKey, byIsrc);
  }

  const localEarliest = pickEarlierIsoDate(trustedInputOriginal, catalogEarliest);
  if (localEarliest) {
    const localAge = ageDaysFromIsoDate(localEarliest, nowMs);
    if (localAge !== undefined && localAge > NEW_RELEASE_MAX_AGE_DAYS) {
      const uploadAge = ageDaysFromIsoDate(providerUploadDate, nowMs);
      const isReupload =
        Boolean(providerUploadDate && uploadAge !== undefined && localAge - uploadAge > 45) ||
        (isYouTube && uploadAge !== undefined && uploadAge <= 45);
      const rec: VerifiedReleaseDateRecord = {
        cacheKey,
        title: input.title,
        artist: input.artist,
        originalReleaseDate: localEarliest,
        providerUploadDate,
        source: catalogEarliest && catalogEarliest === localEarliest ? "catalog_earlier" : "itunes_earliest",
        status: isReupload ? "rejected_reupload" : "rejected_old",
        releaseType: origin.releaseType,
        checkedAt: nowIso,
        expiresAt: nowMs + VERIFIED_TTL_MS,
        note: isReupload
          ? `Original release ${localEarliest} re-uploaded on ${providerUploadDate || "recent date"}`
          : `Original release ${localEarliest} is older than ${NEW_RELEASE_MAX_AGE_DAYS} days (${localAge}d)`,
      };
      cache.set(cacheKey, rec);
      scheduleCachePersist();
      return rec;
    }
  }

  // 3. Check persistent cache (unless forceRefresh)
  if (!options?.forceRefresh) {
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      const mergedOriginal = pickEarlierIsoDate(cached.originalReleaseDate, localEarliest);
      if (mergedOriginal) {
        const age = ageDaysFromIsoDate(mergedOriginal, nowMs);
        if (age !== undefined && age > NEW_RELEASE_MAX_AGE_DAYS) {
          const uploadAge = ageDaysFromIsoDate(providerUploadDate, nowMs);
          const isReupload =
            cached.status === "rejected_reupload" ||
            Boolean(providerUploadDate && uploadAge !== undefined && age - uploadAge > 45) ||
            (isYouTube && uploadAge !== undefined && uploadAge <= 45);
          return {
            ...cached,
            originalReleaseDate: mergedOriginal,
            providerUploadDate: providerUploadDate || cached.providerUploadDate,
            status: isReupload ? "rejected_reupload" : "rejected_old",
          };
        }
      }
      return {
        ...cached,
        originalReleaseDate: mergedOriginal,
        providerUploadDate: providerUploadDate || cached.providerUploadDate,
      };
    }
  }

  // 4. Cross-check against trusted iTunes earliest-release lookup when allowed
  let verifiedOriginal = localEarliest;
  let source: VerifiedReleaseDateRecord["source"] = localEarliest
    ? input.provider === "spotify"
      ? "spotify_verified"
      : "itunes_earliest"
    : "none";
  let matchedAlbum: string | undefined;

  if (!options?.skipNetworkLookup) {
    const preferredCountry: "IN" | "US" =
      input.releaseCountry === "US" || /^english$/i.test(input.language || "") ? "US" : "IN";
    const lookup = await lookupEarliestItunesReleaseDate(
      input.title,
      input.artist,
      preferredCountry
    );
    if (lookup.earliestDate) {
      verifiedOriginal = pickEarlierIsoDate(verifiedOriginal, lookup.earliestDate);
      source = "itunes_earliest";
      matchedAlbum = lookup.matchedAlbum;
    }
  }

  // 5. Final verdict strictly from verifiedOriginal (NEVER YouTube upload date!)
  if (!verifiedOriginal) {
    const rec: VerifiedReleaseDateRecord = {
      cacheKey,
      title: input.title,
      artist: input.artist,
      originalReleaseDate: undefined,
      providerUploadDate,
      source: "none",
      status: "pending_verification",
      releaseType: origin.releaseType,
      checkedAt: nowIso,
      expiresAt: nowMs + PENDING_TTL_MS,
      note: isYouTube
        ? "Provider upload date is not accepted as original release date; awaiting trusted metadata match"
        : "Original release date could not be independently verified",
    };
    cache.set(cacheKey, rec);
    scheduleCachePersist();
    return rec;
  }

  const origAgeDays = ageDaysFromIsoDate(verifiedOriginal, nowMs);
  if (origAgeDays === undefined) {
    return {
      cacheKey,
      title: input.title,
      artist: input.artist,
      providerUploadDate,
      source: "none",
      status: "pending_verification",
      releaseType: origin.releaseType,
      checkedAt: nowIso,
      expiresAt: nowMs + PENDING_TTL_MS,
      note: "Unparseable original release date",
    };
  }

  // Future dates allowed ONLY when explicitly scheduling pre-releases
  if (origAgeDays < 0 && !options?.allowFutureRelease) {
    return {
      cacheKey,
      title: input.title,
      artist: input.artist,
      originalReleaseDate: verifiedOriginal,
      providerUploadDate,
      source,
      matchedAlbum,
      status: "pending_verification",
      releaseType: origin.releaseType,
      checkedAt: nowIso,
      expiresAt: nowMs + PENDING_TTL_MS,
      note: `Release date ${verifiedOriginal} is in the future`,
    };
  }

  if (origAgeDays > NEW_RELEASE_MAX_AGE_DAYS) {
    const uploadAge = ageDaysFromIsoDate(providerUploadDate, nowMs);
    const isReupload =
      Boolean(providerUploadDate && uploadAge !== undefined && origAgeDays - uploadAge > 45) ||
      (isYouTube && uploadAge !== undefined && uploadAge <= 45);
    const rec: VerifiedReleaseDateRecord = {
      cacheKey,
      title: input.title,
      artist: input.artist,
      originalReleaseDate: verifiedOriginal,
      providerUploadDate,
      source,
      matchedAlbum,
      status: isReupload ? "rejected_reupload" : "rejected_old",
      releaseType: origin.releaseType,
      checkedAt: nowIso,
      expiresAt: nowMs + VERIFIED_TTL_MS,
      note: isReupload
        ? `Originally released ${verifiedOriginal}; recent upload (${providerUploadDate || "n/a"}) rejected`
        : `Originally released ${verifiedOriginal} (${origAgeDays}d ago, exceeds ${NEW_RELEASE_MAX_AGE_DAYS}d window)`,
    };
    cache.set(cacheKey, rec);
    scheduleCachePersist();
    return rec;
  }

  // Verified genuine first-time release within last 30 days!
  const rec: VerifiedReleaseDateRecord = {
    cacheKey,
    title: input.title,
    artist: input.artist,
    originalReleaseDate: verifiedOriginal,
    providerUploadDate,
    source,
    matchedAlbum,
    status: "verified_original",
    releaseType: origin.releaseType,
    checkedAt: nowIso,
    expiresAt: nowMs + VERIFIED_TTL_MS,
    note: matchedAlbum ? `Verified via earliest release on ${matchedAlbum}` : "Verified original release date",
  };
  cache.set(cacheKey, rec);
  scheduleCachePersist();
  return rec;
}
