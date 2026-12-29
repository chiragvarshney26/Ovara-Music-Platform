import type {
  LicenseInfo,
  MusicProvider,
  PlaybackAvailability,
  ProviderSearchParams,
  ProviderSearchResult,
  ProviderStatus,
  SongDTO,
} from "./types.ts";

interface JamendoTrack {
  id: string;
  name: string;
  duration: number;
  artist_id: string;
  artist_name: string;
  album_id: string;
  album_name: string;
  album_image?: string;
  image?: string;
  audio?: string;
  audiodownload_allowed?: boolean;
  releasedate?: string;
  license_ccurl?: string;
  shareurl?: string;
  musicinfo?: {
    tags?: {
      genres?: string[];
    };
  };
}

const JAMENDO_GENRE_MAP: Record<string, string> = {
  trending: "",
  bollywood: "indian",
  hollywood: "pop",
  punjabi: "indian",
  hindi: "indian",
  english: "pop",
  bhajans: "world",
  devotional: "ambient",
  lofi: "lounge",
  "hip-hop": "hiphop",
  edm: "electronic",
  classical: "classical",
  instrumental: "instrumental",
  romantic: "acoustic",
};

const STREAM_VERIFY_TTL_MS = 30 * 60 * 1000;
const jamendoVerificationCache = new Map<
  string,
  { ok: boolean; status?: number; reason?: string; expiresAt: number }
>();

/**
 * Jamendo API v3.0 Provider
 * Supplies eligible FULL-LENGTH Creative Commons licensed tracks when JAMENDO_CLIENT_ID is set.
 */
export class JamendoProvider implements MusicProvider {
  readonly id = "jamendo" as const;
  readonly name = "Jamendo Music";
  private fetchImpl: typeof fetch = fetch;

  setFetchImpl(fn: typeof fetch): void {
    this.fetchImpl = fn;
    jamendoVerificationCache.clear();
  }

  resetFetchImpl(): void {
    this.fetchImpl = fetch;
    jamendoVerificationCache.clear();
  }

  isStreamUrlKnownDead(url?: string): boolean {
    if (!url) return false;
    const entry = jamendoVerificationCache.get(url.trim());
    return Boolean(entry && entry.expiresAt > Date.now() && !entry.ok);
  }

  markStreamUrlDead(url: string, reason = "Stream URL failed playback verification"): void {
    const clean = url.trim();
    if (!clean) return;
    jamendoVerificationCache.set(clean, {
      ok: false,
      reason,
      expiresAt: Date.now() + STREAM_VERIFY_TTL_MS,
    });
  }

  async verifyStreamUrl(
    url?: string,
    options?: { skipCache?: boolean }
  ): Promise<{ ok: boolean; status?: number; reason?: string; cached?: boolean }> {
    const clean = (url || "").trim();
    if (!clean) return { ok: false, reason: "Missing Jamendo stream URL." };
    try {
      const parsed = new URL(clean);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, reason: "Unsupported stream URL protocol." };
      }
    } catch {
      return { ok: false, reason: "Invalid stream URL." };
    }

    if (!options?.skipCache) {
      const cached = jamendoVerificationCache.get(clean);
      if (cached && cached.expiresAt > Date.now()) {
        return { ok: cached.ok, status: cached.status, reason: cached.reason, cached: true };
      }
    }

    try {
      const res = await this.fetchImpl(clean, {
        method: "HEAD",
        headers: { "User-Agent": "OVARA-Music-App/1.0" },
        signal: AbortSignal.timeout(5000),
      });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      const isHtml = /\b(text\/html|application\/json)\b/.test(ct);
      try {
        void res.body?.cancel();
      } catch {
        // ignore
      }
      if (res.status >= 200 && res.status < 300 && !isHtml) {
        jamendoVerificationCache.set(clean, {
          ok: true,
          status: res.status,
          expiresAt: Date.now() + STREAM_VERIFY_TTL_MS,
        });
        return { ok: true, status: res.status };
      }
      if (res.status === 405 || res.status === 501 || res.status === 403) {
        const rangeRes = await this.fetchImpl(clean, {
          method: "GET",
          headers: { "User-Agent": "OVARA-Music-App/1.0", Range: "bytes=0-1" },
          signal: AbortSignal.timeout(5000),
        });
        const rCt = (rangeRes.headers.get("content-type") || "").toLowerCase();
        const rHtml = /\b(text\/html|application\/json)\b/.test(rCt);
        try {
          void rangeRes.body?.cancel();
        } catch {
          // ignore
        }
        if (rangeRes.status >= 200 && rangeRes.status < 300 && !rHtml) {
          jamendoVerificationCache.set(clean, {
            ok: true,
            status: rangeRes.status,
            expiresAt: Date.now() + STREAM_VERIFY_TTL_MS,
          });
          return { ok: true, status: rangeRes.status };
        }
        const reason = `Stream URL inaccessible (HTTP ${rangeRes.status}).`;
        this.markStreamUrlDead(clean, reason);
        return { ok: false, status: rangeRes.status, reason };
      }
      const reason = `Stream URL returned HTTP ${res.status}.`;
      this.markStreamUrlDead(clean, reason);
      return { ok: false, status: res.status, reason };
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Stream URL verification timed out.";
      this.markStreamUrlDead(clean, reason);
      return { ok: false, reason };
    }
  }

  private getClientId(): string {
    return (process.env.JAMENDO_CLIENT_ID || "").trim();
  }

  isConfigured(): boolean {
    return Boolean(this.getClientId());
  }

  getStatus(): ProviderStatus {
    return {
      id: this.id,
      name: this.name,
      configured: this.isConfigured(),
      supportsFullPlayback: true,
      playbackType: "full",
      capabilities: ["Full-length streaming", "Creative Commons licenses", "Album artwork", "Tag filtering"],
      setupNote: this.isConfigured()
        ? undefined
        : "Set JAMENDO_CLIENT_ID in backend environment variables to enable full-length Creative Commons streaming.",
    };
  }

  private decodeHtml(text?: string): string {
    if (!text) return "";
    return text
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#039;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
  }

  private normalize(track: JamendoTrack, fallbackGenre?: string): SongDTO | null {
    if (!track.id || !track.name || !track.audio) return null;
    const title = this.decodeHtml(track.name);
    const artist = this.decodeHtml(track.artist_name) || "Unknown Artist";
    const album = this.decodeHtml(track.album_name) || "Single";
    const genre = track.musicinfo?.tags?.genres?.[0] || fallbackGenre || "Independent";
    const licenseUrl = track.license_ccurl || "https://creativecommons.org/licenses/";
    const license: LicenseInfo = {
      name: licenseUrl.includes("creativecommons.org") ? "Creative Commons (Jamendo)" : "Jamendo Licensed",
      url: licenseUrl,
      attribution: `${artist} — via Jamendo`,
      terms: "Full-length streaming permitted under the artist's Creative Commons license.",
    };

    const releaseDate = track.releasedate || "";
    const durationSec = Math.max(0, Number(track.duration) || 0);

    return {
      id: `jamendo:${track.id}`,
      providerTrackId: String(track.id),
      title,
      artist,
      artistId: `jamendo:${track.artist_id || ""}`,
      album,
      albumId: `jamendo:${track.album_id || ""}`,
      coverUrl: track.album_image || track.image || "",
      durationMs: durationSec * 1000,
      duration: durationSec,
      genre: genre.charAt(0).toUpperCase() + genre.slice(1),
      releaseDate,
      releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
      audioUrl: track.audio,
      provider: "jamendo",
      providerLabel: "Jamendo",
      playbackType: "full",
      playbackAvailability: "full_available",
      verificationStatus: "verified_direct",
      verifiedAt: new Date().toISOString(),
      playbackSource: "jamendo_stream",
      fullTrackStatus: "full_stream",
      fullPlaybackAvailable: true,
      license,
      externalUrl: track.shareurl || `https://www.jamendo.com/track/${track.id}`,
    };
  }

  async search(params: ProviderSearchParams): Promise<ProviderSearchResult> {
    const clientId = this.getClientId();
    if (!clientId) {
      return { songs: [], total: 0, hasMore: false };
    }

    const page = Math.max(1, params.page || 1);
    const limit = Math.min(Math.max(1, params.limit || 20), 50);
    const offset = (page - 1) * limit;

    const url = new URL("https://api.jamendo.com/v3.0/tracks/");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("format", "json");
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("offset", String(offset));
    url.searchParams.set("imagesize", "600");
    url.searchParams.set("include", "musicinfo");
    url.searchParams.set("fullcount", "true");
    url.searchParams.set("order", "popularity_total");

    if (params.query?.trim()) {
      url.searchParams.set("search", params.query.trim());
    }
    if (params.artist?.trim()) {
      url.searchParams.set("artist_name", params.artist.trim());
    }
    if (params.genre) {
      const mapped = JAMENDO_GENRE_MAP[params.genre.toLowerCase()] ?? params.genre.toLowerCase();
      if (mapped) url.searchParams.set("tags", mapped);
    }

    const res = await this.fetchImpl(url.toString(), {
      headers: { "User-Agent": "OVARA-Music-App/1.0" },
      signal: AbortSignal.timeout(9000),
    });

    if (!res.ok) {
      throw new Error(`Jamendo API error (${res.status})`);
    }

    const json = (await res.json()) as {
      headers?: { results_fullcount?: number; results_count?: number };
      results?: JamendoTrack[];
    };

    const songs: SongDTO[] = [];
    for (const item of json.results || []) {
      const normalized = this.normalize(item, params.genre);
      if (normalized) songs.push(normalized);
    }

    const total = Number(json.headers?.results_fullcount ?? offset + songs.length);
    return {
      songs,
      total,
      hasMore: offset + songs.length < total,
    };
  }

  async getTrackMetadata(providerTrackId: string): Promise<SongDTO | null> {
    const clientId = this.getClientId();
    if (!clientId) return null;

    const cleanId = providerTrackId.replace(/^jamendo:/, "");
    const url = new URL("https://api.jamendo.com/v3.0/tracks/");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("format", "json");
    url.searchParams.set("id", cleanId);
    url.searchParams.set("imagesize", "600");
    url.searchParams.set("include", "musicinfo");

    const res = await this.fetchImpl(url.toString(), {
      headers: { "User-Agent": "OVARA-Music-App/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { results?: JamendoTrack[] };
    const first = json.results?.[0];
    return first ? this.normalize(first) : null;
  }

  getPlaybackAvailability(track: SongDTO): PlaybackAvailability {
    const playable = Boolean(track.audioUrl);
    return {
      playable,
      playbackType: playable ? "full" : "unavailable",
      fullPlaybackAvailable: playable,
      audioUrl: track.audioUrl,
      reason: playable ? undefined : "No playable audio URL returned by Jamendo.",
    };
  }

  getArtwork(track: SongDTO): string {
    return track.coverUrl;
  }

  getLicenseInfo(track: SongDTO): LicenseInfo {
    return track.license;
  }
}
