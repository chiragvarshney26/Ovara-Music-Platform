import type {
  AlbumDTO,
  LicenseInfo,
  MusicProvider,
  PlaybackAvailability,
  ProviderSearchParams,
  ProviderSearchResult,
  ProviderStatus,
  SongDTO,
} from "./types.ts";

interface ITunesTrack {
  trackId?: number;
  collectionId?: number;
  artistId?: number;
  trackName?: string;
  collectionName?: string;
  artistName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
  releaseDate?: string;
  trackViewUrl?: string;
  wrapperType?: string;
  trackCount?: number;
  trackExplicitness?: string;
}

interface ITunesArtistResult {
  artistId?: number;
  artistName?: string;
  primaryGenreName?: string;
  artistLinkUrl?: string;
}

export interface ITunesArtistSummary {
  artistId: string;
  name: string;
  genre: string;
  externalUrl?: string;
}

interface AppleRssFeedResponse {
  feed?: {
    country?: string;
    results?: Array<{
      id?: string;
      name?: string;
      artistName?: string;
      artistId?: string;
      artworkUrl100?: string;
      releaseDate?: string;
      url?: string;
      genres?: Array<{ name?: string }>;
      kind?: string;
    }>;
  };
}

function upscaleArtwork(url?: string): string {
  if (!url) return "";
  return url.replace("100x100bb", "600x600bb").replace("60x60bb", "600x600bb");
}

function inferTimezoneForCountry(country: string): string {
  const c = country.toUpperCase();
  if (c === "IN") return "Asia/Kolkata";
  if (c === "GB" || c === "UK") return "Europe/London";
  if (c === "US") return "America/New_York";
  if (c === "CA") return "America/Toronto";
  if (c === "AU") return "Australia/Sydney";
  if (c === "AE") return "Asia/Dubai";
  return "UTC";
}

function inferReleaseType(collectionName?: string, trackCount?: number): "album" | "single" | "ep" {
  const name = (collectionName || "").toLowerCase();
  if (/\s-\s*ep\b|\(ep\)|\[ep\]|\bep\b/i.test(name)) return "ep";
  if (/\s-\s*single\b|\(single\)|\[single\]/i.test(name) || (trackCount !== undefined && trackCount <= 2)) {
    return "single";
  }
  return "album";
}

function inferEdition(title?: string, collectionName?: string): string {
  const hay = `${title || ""} ${collectionName || ""}`.toLowerCase();
  if (/\bdeluxe\b/i.test(hay)) return "Deluxe";
  if (/\bunplugged\b/i.test(hay)) return "Unplugged";
  if (/\bacoustic\b/i.test(hay)) return "Acoustic";
  if (/\blofi|lo-fi\b/i.test(hay)) return "LoFi";
  if (/\bremix\b/i.test(hay)) return "Remix";
  if (/\breprise\b/i.test(hay)) return "Reprise";
  if (/\blive\b/i.test(hay)) return "Live";
  return "Standard";
}

const PREVIEW_VERIFY_TTL_MS = 30 * 60 * 1000;
const previewVerificationCache = new Map<
  string,
  { ok: boolean; status?: number; contentType?: string; reason?: string; expiresAt: number }
>();

/**
 * iTunes Search & Lookup API Provider
 * Explicitly marks audio streams as 30-second licensed previews (NEVER full-length songs).
 */
export class ITunesProvider implements MusicProvider {
  readonly id = "itunes" as const;
  readonly name = "iTunes Catalog";
  private fetchImpl: typeof fetch = fetch;

  setFetchImpl(fn: typeof fetch): void {
    this.fetchImpl = fn;
    previewVerificationCache.clear();
  }

  resetFetchImpl(): void {
    this.fetchImpl = fetch;
    previewVerificationCache.clear();
  }

  isPreviewUrlKnownDead(url?: string): boolean {
    if (!url) return false;
    const entry = previewVerificationCache.get(url.trim());
    return Boolean(entry && entry.expiresAt > Date.now() && !entry.ok);
  }

  markPreviewUrlDead(url: string, reason = "Preview URL failed playback verification"): void {
    const clean = url.trim();
    if (!clean) return;
    previewVerificationCache.set(clean, {
      ok: false,
      reason,
      expiresAt: Date.now() + PREVIEW_VERIFY_TTL_MS,
    });
  }

  async verifyPreviewUrl(
    url?: string,
    options?: { skipCache?: boolean }
  ): Promise<{ ok: boolean; status?: number; contentType?: string; reason?: string; cached?: boolean }> {
    const clean = (url || "").trim();
    if (!clean) {
      return { ok: false, reason: "Missing previewUrl." };
    }
    try {
      const parsed = new URL(clean);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, reason: "Unsupported preview URL protocol." };
      }
    } catch {
      return { ok: false, reason: "Invalid preview URL format." };
    }

    if (!options?.skipCache) {
      const cached = previewVerificationCache.get(clean);
      if (cached && cached.expiresAt > Date.now()) {
        return {
          ok: cached.ok,
          status: cached.status,
          contentType: cached.contentType,
          reason: cached.reason,
          cached: true,
        };
      }
    }

    const inspectResponse = (res: Response) => {
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      const isErrorContent = /\b(text\/html|application\/json|application\/xml|text\/plain)\b/.test(ct);
      const isValidStatus = res.status >= 200 && res.status < 300;
      const isValidMedia = !ct || /^(audio|video\/mp4|application\/octet-stream)/.test(ct);
      try {
        void res.body?.cancel();
      } catch {
        // ignore cancel errors
      }
      return { ok: isValidStatus && !isErrorContent && isValidMedia, status: res.status, ct };
    };

    try {
      const headRes = await this.fetchImpl(clean, {
        method: "HEAD",
        headers: { "User-Agent": "OVARA-Music-App/1.0" },
        signal: AbortSignal.timeout(5000),
      });

      const headEval = inspectResponse(headRes);
      if (headEval.ok) {
        previewVerificationCache.set(clean, {
          ok: true,
          status: headEval.status,
          contentType: headEval.ct,
          expiresAt: Date.now() + PREVIEW_VERIFY_TTL_MS,
        });
        return { ok: true, status: headEval.status, contentType: headEval.ct };
      }

      // Some CDNs return 403/405/501 on HEAD while serving Range GET properly
      if (headRes.status === 405 || headRes.status === 501 || headRes.status === 403) {
        const rangeRes = await this.fetchImpl(clean, {
          method: "GET",
          headers: {
            "User-Agent": "OVARA-Music-App/1.0",
            Range: "bytes=0-1",
          },
          signal: AbortSignal.timeout(5000),
        });
        const rangeEval = inspectResponse(rangeRes);
        if (rangeEval.ok) {
          previewVerificationCache.set(clean, {
            ok: true,
            status: rangeEval.status,
            contentType: rangeEval.ct,
            expiresAt: Date.now() + PREVIEW_VERIFY_TTL_MS,
          });
          return { ok: true, status: rangeEval.status, contentType: rangeEval.ct };
        }
        const reason = `Preview URL inaccessible (HTTP ${rangeRes.status}).`;
        this.markPreviewUrlDead(clean, reason);
        return { ok: false, status: rangeRes.status, contentType: rangeEval.ct, reason };
      }

      const reason = `Preview URL returned HTTP ${headRes.status}.`;
      this.markPreviewUrlDead(clean, reason);
      return { ok: false, status: headRes.status, contentType: headEval.ct, reason };
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Preview URL check timed out or failed.";
      this.markPreviewUrlDead(clean, reason);
      return { ok: false, reason };
    }
  }

  isConfigured(): boolean {
    return true; // Public search API requires no key
  }

  getStatus(): ProviderStatus {
    return {
      id: this.id,
      name: this.name,
      configured: true,
      supportsFullPlayback: false,
      playbackType: "preview",
      capabilities: [
        "Global song & discography search",
        "High-res artwork",
        "Licensed 30s previews",
        "Albums, singles & new releases",
      ],
    };
  }

  normalizeTrack(item: ITunesTrack, fallbackGenre?: string, country = "IN"): SongDTO | null {
    if (!item.trackId || !item.trackName) return null;
    const rawPreview = (item.previewUrl || "").trim();
    const previewDead = this.isPreviewUrlKnownDead(rawPreview);
    const hasPreview = Boolean(rawPreview) && !previewDead;
    const fullDurationMs = item.trackTimeMillis ?? 0;
    const releaseDate = item.releaseDate ? item.releaseDate.slice(0, 10) : "";
    const normalizedCountry = country.toUpperCase();
    const releaseTimezone = inferTimezoneForCountry(normalizedCountry);
    const releaseType = inferReleaseType(item.collectionName, item.trackCount);

    const license: LicenseInfo = {
      name: hasPreview ? "30s Catalog Preview (iTunes)" : "Metadata Only (iTunes)",
      url: item.trackViewUrl,
      attribution: `${item.artistName || "Artist"} — Apple iTunes Search API`,
      terms: hasPreview
        ? "Licensed 30-second preview stream only. Full track playback is not provided by this endpoint."
        : "Catalog metadata and artwork only. No audio preview is available for this track.",
    };

    const collaboratingArtists = (item.artistName || "")
      .split(/[,&]|\bfeat\.?\b|\bft\.?\b/i)
      .map((s) => s.trim())
      .filter(Boolean);

    return {
      id: `itunes:${item.trackId}`,
      providerTrackId: String(item.trackId),
      title: item.trackName,
      artist: item.artistName || "Unknown Artist",
      artistId: `itunes:${item.artistId || ""}`,
      singers: collaboratingArtists,
      collaboratingArtists,
      album: item.collectionName || "Single",
      albumId: `itunes:${item.collectionId || ""}`,
      coverUrl: upscaleArtwork(item.artworkUrl100 || item.artworkUrl60),
      durationMs: fullDurationMs,
      duration: Math.round(fullDurationMs / 1000),
      genre: item.primaryGenreName || fallbackGenre || "Music",
      explicit: item.trackExplicitness === "explicit",
      releaseDate,
      releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
      releaseType,
      releaseCountry: normalizedCountry,
      releaseTimezone,
      edition: inferEdition(item.trackName, item.collectionName),
      providerMappings: {
        itunes: String(item.trackId),
      },
      audioUrl: hasPreview ? rawPreview : "",
      provider: "itunes",
      providerLabel: "iTunes",
      playbackType: hasPreview ? "preview" : "unavailable",
      playbackAvailability: hasPreview ? "preview_only" : "unavailable",
      verificationStatus: "unverified",
      isPreviewOnly: hasPreview,
      playbackSource: hasPreview ? "itunes_preview" : "none",
      fullTrackStatus: hasPreview ? "preview_only" : "metadata_only",
      fullPlaybackAvailable: false,
      license,
      externalUrl: item.trackViewUrl || "",
    };
  }

  async search(params: ProviderSearchParams): Promise<ProviderSearchResult> {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(Math.max(1, params.limit || 20), 50);
    const offset = (page - 1) * limit;
    const fetchLimit = Math.min(200, offset + limit + 1);
    const country = (params.country || "IN").toUpperCase() === "US" ? "US" : "IN";

    const queryParts: string[] = [];
    if (params.query?.trim()) queryParts.push(params.query.trim());
    if (params.artist?.trim()) queryParts.push(params.artist.trim());
    const term = queryParts.join(" ").trim() || params.genre || "hits";

    const url = new URLSearchParams({
      term,
      media: "music",
      entity: "song",
      limit: String(fetchLimit),
      country,
    });

    const res = await this.fetchImpl(`https://itunes.apple.com/search?${url.toString()}`, {
      headers: { "User-Agent": "OVARA-Music-App/1.0" },
      signal: AbortSignal.timeout(9000),
    });

    if (!res.ok) {
      throw new Error(`iTunes catalog lookup failed (${res.status})`);
    }

    const json = (await res.json()) as { results?: ITunesTrack[] };
    const normalizedAll: SongDTO[] = [];
    const seen = new Set<string>();

    for (const item of json.results || []) {
      const song = this.normalizeTrack(item, params.genre, country);
      if (!song || seen.has(song.id)) continue;
      if (params.artist?.trim()) {
        const artistNeedle = params.artist.trim().toLowerCase();
        if (!song.artist.toLowerCase().includes(artistNeedle)) continue;
      }
      seen.add(song.id);
      normalizedAll.push(song);
    }

    const pageSongs = normalizedAll.slice(offset, offset + limit);
    const hasMore = normalizedAll.length > offset + limit;
    return {
      songs: pageSongs,
      total: normalizedAll.length,
      hasMore,
    };
  }

  async searchArtists(term: string, country = "IN", limit = 15): Promise<ITunesArtistSummary[]> {
    const qs = new URLSearchParams({
      term: term.trim(),
      media: "music",
      entity: "musicArtist",
      limit: String(Math.min(limit, 40)),
      country,
    });
    const res = await this.fetchImpl(`https://itunes.apple.com/search?${qs.toString()}`, {
      headers: { "User-Agent": "OVARA-Music-App/1.0" },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) {
      throw new Error(`iTunes artist search failed (${res.status})`);
    }
    const json = (await res.json()) as { results?: ITunesArtistResult[] };
    const out: ITunesArtistSummary[] = [];
    const seen = new Set<string>();
    for (const r of json.results || []) {
      if (!r.artistId || !r.artistName) continue;
      const id = String(r.artistId);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        artistId: id,
        name: r.artistName,
        genre: r.primaryGenreName || "Bollywood",
        externalUrl: r.artistLinkUrl,
      });
    }
    return out;
  }

  async getArtistAlbumsAndSingles(
    artistId: string,
    country = "IN",
    limit = 200
  ): Promise<AlbumDTO[]> {
    const cleanId = artistId.replace(/^itunes:/, "");
    if (!/^\d+$/.test(cleanId)) return [];
    const qs = new URLSearchParams({
      id: cleanId,
      entity: "album",
      limit: String(Math.min(limit, 200)),
      country,
    });
    const res = await this.fetchImpl(`https://itunes.apple.com/lookup?${qs.toString()}`, {
      headers: { "User-Agent": "OVARA-Music-App/1.0" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      throw new Error(`iTunes artist discography lookup failed (${res.status})`);
    }
    const json = (await res.json()) as { results?: ITunesTrack[] };
    const albums: AlbumDTO[] = [];
    const seen = new Set<string>();
    for (const item of json.results || []) {
      if (item.wrapperType !== "collection" || !item.collectionId || !item.collectionName) continue;
      const id = `itunes:${item.collectionId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const releaseDate = item.releaseDate ? item.releaseDate.slice(0, 10) : "";
      albums.push({
        id,
        title: item.collectionName,
        artist: item.artistName || "Artist",
        artistId: item.artistId ? `itunes:${item.artistId}` : `itunes:${cleanId}`,
        coverUrl: upscaleArtwork(item.artworkUrl100 || item.artworkUrl60),
        genre: item.primaryGenreName || "Music",
        releaseDate,
        releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
        releaseType: inferReleaseType(item.collectionName, item.trackCount),
        releaseCountry: country.toUpperCase(),
        releaseTimezone: inferTimezoneForCountry(country),
        edition: inferEdition(item.collectionName, item.collectionName),
        trackCount: item.trackCount || 0,
        provider: "itunes",
        providerMappings: { itunes: String(item.collectionId) },
        externalUrl: item.trackViewUrl,
      });
    }
    return albums;
  }

  async searchAlbums(term: string, limit = 16, country = "IN"): Promise<AlbumDTO[]> {
    const url = new URLSearchParams({
      term,
      media: "music",
      entity: "album",
      limit: String(Math.min(limit, 50)),
      country,
    });
    const res = await this.fetchImpl(`https://itunes.apple.com/search?${url.toString()}`, {
      headers: { "User-Agent": "OVARA-Music-App/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Album lookup failed (${res.status})`);

    const json = (await res.json()) as { results?: ITunesTrack[] };
    const albums: AlbumDTO[] = [];
    const seen = new Set<string>();
    for (const item of json.results || []) {
      if (!item.collectionId || !item.collectionName) continue;
      const id = `itunes:${item.collectionId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const releaseDate = item.releaseDate ? item.releaseDate.slice(0, 10) : "";
      albums.push({
        id,
        title: item.collectionName,
        artist: item.artistName || "Various Artists",
        artistId: item.artistId ? `itunes:${item.artistId}` : undefined,
        coverUrl: upscaleArtwork(item.artworkUrl100 || item.artworkUrl60),
        genre: item.primaryGenreName || "Music",
        releaseDate,
        releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
        releaseType: inferReleaseType(item.collectionName, item.trackCount),
        releaseCountry: country.toUpperCase(),
        releaseTimezone: inferTimezoneForCountry(country),
        edition: inferEdition(item.collectionName, item.collectionName),
        trackCount: item.trackCount || 0,
        provider: "itunes",
        providerMappings: { itunes: String(item.collectionId) },
        externalUrl: item.trackViewUrl,
      });
    }
    return albums;
  }

  async getAlbumTracks(albumId: string, limit = 200, country = "IN"): Promise<SongDTO[]> {
    const cleanId = albumId.replace(/^itunes:/, "");
    const url = new URLSearchParams({
      id: cleanId,
      entity: "song",
      limit: String(Math.min(limit, 200)),
      country,
    });
    const res = await this.fetchImpl(`https://itunes.apple.com/lookup?${url.toString()}`, {
      headers: { "User-Agent": "OVARA-Music-App/1.0" },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) throw new Error(`Album tracks lookup failed (${res.status})`);
    const json = (await res.json()) as { results?: ITunesTrack[] };
    const songs: SongDTO[] = [];
    for (const item of json.results || []) {
      if (item.wrapperType === "track") {
        const song = this.normalizeTrack(item, undefined, country);
        if (song) songs.push(song);
      }
    }
    return songs;
  }

  async fetchCountryNewReleases(country: "IN" | "US" = "IN", limit = 50): Promise<SongDTO[]> {
    const cc = country.toLowerCase();
    const res = await this.fetchImpl(
      `https://rss.applemarketingtools.com/api/v2/${cc}/music/most-played/${Math.min(limit, 50)}/songs.json`,
      {
        headers: { "User-Agent": "OVARA-Music-App/1.0" },
        signal: AbortSignal.timeout(9000),
      }
    );
    if (!res.ok) {
      throw new Error(`Apple RSS feed failed (${res.status})`);
    }
    const json = (await res.json()) as AppleRssFeedResponse;
    const songs: SongDTO[] = [];
    const seen = new Set<string>();
    const tz = inferTimezoneForCountry(country);

    for (const entry of json.feed?.results || []) {
      if (!entry.id || !entry.name || !entry.artistName) continue;
      const id = `itunes:${entry.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const releaseDate = entry.releaseDate ? entry.releaseDate.slice(0, 10) : "";
      const genre = entry.genres?.[0]?.name || (country === "IN" ? "Bollywood" : "Pop");
      const artists = entry.artistName
        .split(/[,&]|\bfeat\.?\b|\bft\.?\b/i)
        .map((s) => s.trim())
        .filter(Boolean);

      songs.push({
        id,
        providerTrackId: String(entry.id),
        title: entry.name,
        artist: entry.artistName,
        artistId: entry.artistId ? `itunes:${entry.artistId}` : "",
        singers: artists,
        collaboratingArtists: artists,
        album: entry.name,
        albumId: `itunes:${entry.id}`,
        coverUrl: upscaleArtwork(entry.artworkUrl100),
        durationMs: 0,
        duration: 0,
        genre,
        language: country === "IN" ? "Hindi" : "English",
        releaseDate,
        releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
        releaseType: "single",
        releaseCountry: country,
        releaseTimezone: tz,
        edition: inferEdition(entry.name),
        providerMappings: { itunes: String(entry.id) },
        audioUrl: "",
        provider: "itunes",
        providerLabel: "iTunes",
        playbackType: "unavailable",
        playbackAvailability: "unavailable",
        verificationStatus: "unverified",
        playbackSource: "none",
        fullTrackStatus: "metadata_only",
        fullPlaybackAvailable: false,
        license: {
          name: "Catalog Metadata (Apple RSS)",
          url: entry.url,
          attribution: `${entry.artistName} — Apple Music Charts`,
          terms: "Catalog metadata only. Authorized playback requires resolved full stream.",
        },
        externalUrl: entry.url || "",
      });
    }
    return songs;
  }

  async getTrackMetadata(providerTrackId: string): Promise<SongDTO | null> {
    const cleanId = providerTrackId.replace(/^itunes:/, "");
    if (!/^\d+$/.test(cleanId)) return null;
    const res = await this.fetchImpl(`https://itunes.apple.com/lookup?id=${encodeURIComponent(cleanId)}`, {
      headers: { "User-Agent": "OVARA-Music-App/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { results?: ITunesTrack[] };
    const first = json.results?.[0];
    return first ? this.normalizeTrack(first) : null;
  }

  getPlaybackAvailability(track: SongDTO): PlaybackAvailability {
    const hasAudio = Boolean(track.audioUrl);
    return {
      playable: hasAudio,
      playbackType: hasAudio ? "preview" : "unavailable",
      fullPlaybackAvailable: false,
      audioUrl: track.audioUrl,
      reason: hasAudio
        ? "Licensed 30-second preview stream only."
        : "No audio preview available for this catalog entry.",
    };
  }

  getArtwork(track: SongDTO): string {
    return track.coverUrl;
  }

  getLicenseInfo(track: SongDTO): LicenseInfo {
    return track.license;
  }
}
