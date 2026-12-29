import type { SongDTO } from "../providers/types.ts";
import { getITunesProvider, getSpotifyProvider } from "../providers/providerRegistry.ts";
import {
  getAllCatalogSongsSnapshot,
  isValidArtworkUrl,
  updateCatalogSongArtwork,
} from "./catalogImporter.ts";

let customFetchImpl: typeof fetch | null = null;

export function setArtworkFetchImpl(fn: typeof fetch): void {
  customFetchImpl = fn;
}

export function resetArtworkFetchImpl(): void {
  customFetchImpl = null;
}

function getFetch(): typeof fetch {
  return customFetchImpl || fetch;
}

// 24h positive/negative cache of checked image URLs so CDNs are never hammered
const imageVerificationCache = new Map<string, { ok: boolean; checkedAt: number }>();
const IMAGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function normalizeArtworkText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(feat\.?|ft\.?|official|video|audio|lyrical|song|full|hd|4k|from)\b/gi, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenOverlapScore(a: string, b: string): number {
  const normA = normalizeArtworkText(a);
  const normB = normalizeArtworkText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.includes(normB) || normB.includes(normA)) return 0.88;

  const wordsA = new Set(normA.split(/\s+/).filter((w) => w.length >= 2));
  const wordsB = new Set(normB.split(/\s+/).filter((w) => w.length >= 2));
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared += 1;
  }
  return shared / Math.max(wordsA.size, wordsB.size);
}

/**
 * Strict identity match for artwork resolution:
 * NEVER matches by title alone — requires BOTH strong title match AND artist match,
 * plus album bonus when an album name is available.
 */
export function isStrictArtworkIdentityMatch(
  target: Pick<SongDTO, "title" | "artist" | "album" | "singers" | "collaboratingArtists">,
  candidate: { title: string; artist: string; album?: string }
): { matched: boolean; score: number } {
  const titleScore = tokenOverlapScore(target.title, candidate.title);
  if (titleScore < 0.72) {
    return { matched: false, score: 0 };
  }

  const targetArtists = Array.from(
    new Set([
      target.artist,
      ...(target.singers || []),
      ...(target.collaboratingArtists || []),
      ...target.artist.split(/[,&]|\bfeat\.?\b|\bft\.?\b/i),
    ])
  )
    .map((a) => a.trim())
    .filter((a) => a.length >= 2);

  let bestArtistScore = 0;
  for (const ta of targetArtists) {
    const candParts = candidate.artist.split(/[,&]|\bfeat\.?\b|\bft\.?\b/i).map((p) => p.trim());
    for (const ca of [candidate.artist, ...candParts]) {
      bestArtistScore = Math.max(bestArtistScore, tokenOverlapScore(ta, ca));
    }
  }

  if (bestArtistScore < 0.65) {
    return { matched: false, score: 0 };
  }

  let albumBonus = 0;
  const targetAlb = (target.album || "").trim();
  const candAlb = (candidate.album || "").trim();
  if (
    targetAlb &&
    candAlb &&
    !/^(single|unknown)$/i.test(targetAlb) &&
    !/^(single|unknown)$/i.test(candAlb)
  ) {
    albumBonus = tokenOverlapScore(targetAlb, candAlb) * 0.15;
  }

  const score = Math.min(1, titleScore * 0.52 + bestArtistScore * 0.48 + albumBonus);
  return { matched: score >= 0.72, score };
}

export function isOfficialSquareCoverUrl(url?: string): boolean {
  if (!isValidArtworkUrl(url)) return false;
  const lower = (url || "").toLowerCase();
  if (lower.includes("i.ytimg.com") || lower.includes("img.youtube.com")) return false;
  return true;
}

export function upgradeArtworkResolutionUrl(url: string): string {
  if (!url) return "";
  if (url.includes("mzstatic.com")) {
    return url.replace(/\/\d+x\d+bb\./i, "/600x600bb.");
  }
  return url;
}

/**
 * Verifies an artwork URL is reachable and serves an image MIME type.
 */
export async function verifyImageUrlLive(url: string): Promise<boolean> {
  if (!isValidArtworkUrl(url)) return false;

  const cached = imageVerificationCache.get(url);
  if (cached && Date.now() - cached.checkedAt < IMAGE_CACHE_TTL_MS) {
    return cached.ok;
  }

  const activeFetch = getFetch();
  try {
    let res = await activeFetch(url, {
      method: "HEAD",
      signal: AbortSignal.timeout(4500),
    });

    if (res.status === 405 || res.status === 403) {
      res = await activeFetch(url, {
        method: "GET",
        headers: { Range: "bytes=0-1024" },
        signal: AbortSignal.timeout(5000),
      });
    }

    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const ok = res.ok && (ct === "" || ct.startsWith("image/"));
    imageVerificationCache.set(url, { ok, checkedAt: Date.now() });
    return ok;
  } catch {
    imageVerificationCache.set(url, { ok: false, checkedAt: Date.now() });
    return false;
  }
}

export interface ArtworkResolutionResult {
  coverUrl: string;
  artworkSource: NonNullable<SongDTO["artworkSource"]>;
  artworkVerified: boolean;
  repaired: boolean;
  checkedAt: string;
}

/**
 * Resolves the highest-fidelity official artwork for a song in strict priority order:
 * 1. Existing official square provider cover (Spotify / iTunes / Jamendo / Cover Art Archive) verified live
 * 2. Official release cover from Spotify (when permitted) or iTunes (600x600) matched by title + artist (+ album)
 * 3. MusicBrainz Release / Cover Art Archive (when recording/album MBID or release match exists)
 * 4. Official artist artwork when song-level release art is unavailable
 * 5. Verified YouTube thumbnail only as fallback if already attached and reachable
 */
export async function resolveTrackArtwork(
  song: SongDTO,
  options?: {
    artistFallbackUrl?: string;
    verifyLive?: boolean;
  }
): Promise<ArtworkResolutionResult> {
  const checkedAt = new Date().toISOString();
  const verifyLive = options?.verifyLive !== false;

  // 1. Existing official non-YouTube square artwork
  if (isOfficialSquareCoverUrl(song.coverUrl)) {
    const upgraded = upgradeArtworkResolutionUrl(song.coverUrl);
    const liveOk = verifyLive ? await verifyImageUrlLive(upgraded) : true;
    if (liveOk) {
      const source: NonNullable<SongDTO["artworkSource"]> =
        upgraded.includes("scdn.co")
          ? "spotify"
          : upgraded.includes("mzstatic.com")
          ? "itunes"
          : upgraded.includes("coverartarchive.org")
          ? "musicbrainz_caa"
          : "provider_official";
      return {
        coverUrl: upgraded,
        artworkSource: source,
        artworkVerified: true,
        repaired: upgraded !== song.coverUrl,
        checkedAt,
      };
    }
  }

  // 2. Spotify search match (strict title + artist) when configured & available
  const spotify = getSpotifyProvider();
  if (spotify.isConfigured() && spotify.isAvailableForAutoSearch()) {
    try {
      const primaryArtist = (song.singers?.[0] || song.artist.split(/[,&]/)[0] || song.artist).trim();
      const spRes = await spotify.search({
        query: `${song.title} ${primaryArtist}`,
        limit: 5,
      });
      for (const cand of spRes.songs) {
        if (!isOfficialSquareCoverUrl(cand.coverUrl)) continue;
        const m = isStrictArtworkIdentityMatch(song, cand);
        if (m.matched) {
          const liveOk = verifyLive ? await verifyImageUrlLive(cand.coverUrl) : true;
          if (liveOk) {
            return {
              coverUrl: cand.coverUrl,
              artworkSource: "spotify",
              artworkVerified: true,
              repaired: cand.coverUrl !== song.coverUrl,
              checkedAt,
            };
          }
        }
      }
    } catch {
      // Fall through cleanly to iTunes / CAA
    }
  }

  // 3. iTunes official 600x600 release artwork (strict title + artist match)
  const itunes = getITunesProvider();
  try {
    const primaryArtist = (song.singers?.[0] || song.artist.split(/[,&]/)[0] || song.artist).trim();
    const itRes = await itunes.search({
      query: `${song.title} ${primaryArtist}`,
      limit: 8,
      country: song.releaseCountry === "US" ? "US" : "IN",
    });
    let bestCand: { url: string; score: number } | null = null;
    for (const cand of itRes.songs) {
      if (!isOfficialSquareCoverUrl(cand.coverUrl)) continue;
      const m = isStrictArtworkIdentityMatch(song, cand);
      if (m.matched && (!bestCand || m.score > bestCand.score)) {
        bestCand = { url: upgradeArtworkResolutionUrl(cand.coverUrl), score: m.score };
      }
    }
    if (bestCand) {
      const liveOk = verifyLive ? await verifyImageUrlLive(bestCand.url) : true;
      if (liveOk) {
        return {
          coverUrl: bestCand.url,
          artworkSource: "itunes",
          artworkVerified: true,
          repaired: bestCand.url !== song.coverUrl,
          checkedAt,
        };
      }
    }
  } catch {
    // Fall through to Cover Art Archive / artist art
  }

  // 4. Cover Art Archive when a verified MusicBrainz release MBID exists
  const mbReleaseId =
    song.albumId?.startsWith("mb-rel:")
      ? song.albumId.slice("mb-rel:".length)
      : song.providerMappings?.musicbrainzRelease;
  if (mbReleaseId) {
    const caaUrl = `https://coverartarchive.org/release/${encodeURIComponent(mbReleaseId)}/front-500`;
    const liveOk = verifyLive ? await verifyImageUrlLive(caaUrl) : true;
    if (liveOk) {
      return {
        coverUrl: caaUrl,
        artworkSource: "musicbrainz_caa",
        artworkVerified: true,
        repaired: caaUrl !== song.coverUrl,
        checkedAt,
      };
    }
  }

  // 5. Official artist artwork fallback (never title-only guess)
  if (options?.artistFallbackUrl && isOfficialSquareCoverUrl(options.artistFallbackUrl)) {
    const upArtist = upgradeArtworkResolutionUrl(options.artistFallbackUrl);
    const liveOk = verifyLive ? await verifyImageUrlLive(upArtist) : true;
    if (liveOk) {
      return {
        coverUrl: upArtist,
        artworkSource: "artist_fallback",
        artworkVerified: true,
        repaired: upArtist !== song.coverUrl,
        checkedAt,
      };
    }
  }

  // 6. Existing YouTube thumbnail verified reachable when no square release art exists
  if (isValidArtworkUrl(song.coverUrl)) {
    const liveOk = verifyLive ? await verifyImageUrlLive(song.coverUrl) : true;
    return {
      coverUrl: song.coverUrl,
      artworkSource: song.coverUrl.includes("ytimg.com") ? "youtube_thumbnail" : "provider_official",
      artworkVerified: liveOk,
      repaired: false,
      checkedAt,
    };
  }

  return {
    coverUrl: "",
    artworkSource: "unverified",
    artworkVerified: false,
    repaired: false,
    checkedAt,
  };
}

export interface ArtworkRepairBatchSummary {
  checkedCount: number;
  repairedCount: number;
  verifiedCount: number;
  failedCount: number;
  startedAt: string;
  completedAt: string;
}

/**
 * Periodically scans catalog songs missing square/verified album artwork
 * and upgrades or verifies them cleanly without overwhelming provider APIs.
 */
export async function repairCatalogArtworkBatch(options?: {
  limit?: number;
  forceRevalidate?: boolean;
}): Promise<ArtworkRepairBatchSummary> {
  const startedAt = new Date().toISOString();
  const limit = Math.min(Math.max(1, options?.limit ?? 20), 60);
  const all = getAllCatalogSongsSnapshot();

  // Build artist -> verified square cover lookup for fast fallback
  const artistCoverMap = new Map<string, string>();
  for (const s of all) {
    if (!isOfficialSquareCoverUrl(s.coverUrl)) continue;
    const primary = (s.singers?.[0] || s.artist.split(/[,&]/)[0] || s.artist).trim().toLowerCase();
    if (primary && !artistCoverMap.has(primary)) {
      artistCoverMap.set(primary, upgradeArtworkResolutionUrl(s.coverUrl));
    }
  }

  const candidates = all
    .filter((s) => {
      if (options?.forceRevalidate) return true;
      if (!s.artworkVerified) return true;
      if (!isOfficialSquareCoverUrl(s.coverUrl)) return true;
      if (/\/100x100bb\./i.test(s.coverUrl)) return true;
      return false;
    })
    .slice(0, limit);

  let checkedCount = 0;
  let repairedCount = 0;
  let verifiedCount = 0;
  let failedCount = 0;

  for (const song of candidates) {
    checkedCount += 1;
    const primaryArtist = (song.singers?.[0] || song.artist.split(/[,&]/)[0] || song.artist)
      .trim()
      .toLowerCase();
    const artistFallbackUrl = artistCoverMap.get(primaryArtist);

    try {
      const res = await resolveTrackArtwork(song, {
        artistFallbackUrl,
        verifyLive: true,
      });

      if (res.coverUrl) {
        updateCatalogSongArtwork(song.id, {
          coverUrl: res.coverUrl,
          artworkSource: res.artworkSource,
          artworkVerified: res.artworkVerified,
          artworkCheckedAt: res.checkedAt,
        });
        if (res.repaired) repairedCount += 1;
        if (res.artworkVerified) verifiedCount += 1;
      } else {
        failedCount += 1;
      }
    } catch {
      failedCount += 1;
    }

    await new Promise((r) => setTimeout(r, 80));
  }

  return {
    checkedCount,
    repairedCount,
    verifiedCount,
    failedCount,
    startedAt,
    completedAt: new Date().toISOString(),
  };
}
