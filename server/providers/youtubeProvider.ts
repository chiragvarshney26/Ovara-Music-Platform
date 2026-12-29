import type {
  LicenseInfo,
  MusicProvider,
  PlaybackAvailability,
  ProviderSearchParams,
  ProviderSearchResult,
  ProviderStatus,
  SongDTO,
} from "./types.ts";

export class YouTubeQuotaError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "YouTubeQuotaError";
    this.status = status;
  }
}

const searchQueryCache = new Map<string, { expiresAt: number; songs: SongDTO[] }>();
const DEAD_VIDEO_TTL_MS = 2 * 60 * 60 * 1000;
const deadYouTubeVideoCache = new Map<string, { reason: string; expiresAt: number }>();
const QUOTA_COOLDOWN_MS = 10 * 60 * 1000;
let quotaExhaustedUntil = 0;

const OFFICIAL_LABEL_CHANNEL_REGEX =
  /\b(t-series|tseries|sony music|yrf|yash raj|zee music|saregama|tips official|tips music|universal music|eros now|speed records|aditya music|lahari music|divo music|think music|desi music factory|panorama music|junglee music|drj records|ishtar music|white hill|times music|geet mp3|maddock films|dharma productions|svf|vevo|shemaroo|ultra bollywood|red chillies|pen multiplex|saregama music|sony music india|bhakti sagar|gaane sune ansune)\b|-\s*topic$/i;

interface YouTubeSearchItem {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    publishedAt?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
}

interface YouTubeVideoDetail {
  id?: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    publishedAt?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  contentDetails?: {
    duration?: string;
    regionRestriction?: {
      blocked?: string[];
      allowed?: string[];
    };
  };
  status?: {
    embeddable?: boolean;
    privacyStatus?: string;
    uploadStatus?: string;
  };
}

export interface YouTubeTrackCandidateMatch {
  videoId: string;
  durationSec: number;
  externalUrl: string;
  channelTitle: string;
  matchScore: number;
  verificationStatus: "verified_match";
  matchReason: string;
  isOfficialLabel?: boolean;
}

export interface YouTubeMatchSearchResult {
  matches: YouTubeTrackCandidateMatch[];
  rejectedCount: number;
  rejectReasons: Record<string, number>;
  queriesUsed: number;
}

function parseIsoDurationSeconds(iso?: string): number {
  if (!iso) return 0;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return 0;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const s = Number(m[3] || 0);
  return h * 3600 + min * 60 + s;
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

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Official YouTube Data API v3 Provider for legitimate full-length playback
 * via the official YouTube IFrame Player API ONLY (never downloads/rips audio).
 */
export class YouTubeProvider implements MusicProvider {
  readonly id = "youtube" as const;
  readonly name = "YouTube Music (Official IFrame)";
  private fetchImpl: typeof fetch = fetch;

  setFetchImpl(fn: typeof fetch): void {
    this.fetchImpl = fn;
    searchQueryCache.clear();
    deadYouTubeVideoCache.clear();
  }

  resetFetchImpl(): void {
    this.fetchImpl = fetch;
    searchQueryCache.clear();
    deadYouTubeVideoCache.clear();
  }

  isVideoKnownDead(videoId?: string): boolean {
    if (!videoId) return false;
    const entry = deadYouTubeVideoCache.get(videoId.trim());
    return Boolean(entry && entry.expiresAt > Date.now());
  }

  markVideoDead(videoId: string, reason = "YouTube video unavailable or embed restricted"): void {
    const clean = videoId.trim();
    if (!clean) return;
    deadYouTubeVideoCache.set(clean, {
      reason,
      expiresAt: Date.now() + DEAD_VIDEO_TTL_MS,
    });
  }

  isQuotaCooldownActive(): boolean {
    return Date.now() < quotaExhaustedUntil;
  }

  getQuotaCooldownRemainingSec(): number {
    return Math.max(0, Math.ceil((quotaExhaustedUntil - Date.now()) / 1000));
  }

  clearQuotaCooldown(): void {
    quotaExhaustedUntil = 0;
  }

  private getApiKey(): string {
    return (process.env.YOUTUBE_API_KEY || "").trim();
  }

  isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  getStatus(): ProviderStatus {
    return {
      id: this.id,
      name: this.name,
      configured: this.isConfigured(),
      supportsFullPlayback: true,
      playbackType: "full",
      capabilities: [
        "Official YouTube IFrame Player playback",
        "Full-length duration verification",
        "Embeddability verification",
        "Hindi & Bollywood official label videos",
      ],
      setupNote: this.isConfigured()
        ? undefined
        : "Set YOUTUBE_API_KEY (YouTube Data API v3) in server secrets to enable official full-length YouTube IFrame playback resolution.",
    };
  }

  private normalizeDetail(
    detail: YouTubeVideoDetail,
    fallbackGenre?: string,
    fallbackLanguage?: string,
    options?: { maxDurationSec?: number }
  ): SongDTO | null {
    const videoId = detail.id;
    const rawTitle = decodeHtml(detail.snippet?.title);
    if (!videoId || !rawTitle) return null;
    if (this.isVideoKnownDead(videoId)) return null;
    if (detail.status?.embeddable === false) return null;
    if (detail.status?.privacyStatus && detail.status.privacyStatus !== "public") return null;
    if (detail.status?.uploadStatus && detail.status.uploadStatus !== "processed") return null;

    const region = detail.contentDetails?.regionRestriction;
    if (region?.blocked?.includes("IN")) return null;
    if (region?.allowed && region.allowed.length > 0 && !region.allowed.includes("IN")) return null;

    const maxDur = options?.maxDurationSec ?? 780;
    const durationSec = parseIsoDurationSeconds(detail.contentDetails?.duration);
    // Reject clips shorter than 60s or long compilations/jukeboxes
    if (durationSec > 0 && (durationSec < 60 || durationSec > maxDur)) return null;
    if (/\b(jukebox|non\s*stop|nonstop|playlist|mashup|megamix|top\s+\d+|best\s+of|full\s+album|back\s+to\s+back|lofi\s+mix|lo-fi\s+mix|collection|hits\s+20\d{2})\b/i.test(rawTitle)) {
      return null;
    }

    const channel = decodeHtml(detail.snippet?.channelTitle) || "Official Channel";
    const coverUrl =
      detail.snippet?.thumbnails?.high?.url ||
      detail.snippet?.thumbnails?.medium?.url ||
      detail.snippet?.thumbnails?.default?.url ||
      "";
    const releaseDate = detail.snippet?.publishedAt ? detail.snippet.publishedAt.slice(0, 10) : "";

    const license: LicenseInfo = {
      name: "YouTube Official IFrame Embed",
      url: `https://www.youtube.com/watch?v=${videoId}`,
      attribution: `${channel} — via Official YouTube IFrame Player API`,
      terms:
        "Played strictly through the official YouTube IFrame Player API. No audio extraction, downloading, or third-party proxying.",
    };

    return {
      id: `youtube:${videoId}`,
      providerTrackId: videoId,
      title: rawTitle,
      artist: channel,
      officialLabel: channel,
      artistId: `youtube:${channel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      album: "YouTube Official Release",
      albumId: `youtube:${videoId}`,
      coverUrl,
      durationMs: durationSec * 1000,
      duration: durationSec,
      genre: fallbackGenre || "Bollywood",
      language: fallbackLanguage || "Hindi",
      releaseDate,
      releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
      audioUrl: "",
      youtubeVideoId: videoId,
      provider: "youtube",
      providerLabel: "YouTube IFrame",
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
  }

  private async fetchVideoDetails(videoIds: string[]): Promise<YouTubeVideoDetail[]> {
    const apiKey = this.getApiKey();
    if (!apiKey || videoIds.length === 0) return [];
    const uniqueIds = Array.from(new Set(videoIds.map((id) => id.trim()).filter(Boolean)));
    const allItems: YouTubeVideoDetail[] = [];

    for (let i = 0; i < uniqueIds.length; i += 50) {
      const chunk = uniqueIds.slice(i, i + 50);
      const url = new URL("https://www.googleapis.com/youtube/v3/videos");
      url.searchParams.set("part", "snippet,contentDetails,status");
      url.searchParams.set("id", chunk.join(","));
      url.searchParams.set("key", apiKey);

      const res = await this.fetchImpl(url.toString(), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        if (res.status === 429 || res.status === 403) {
          throw new YouTubeQuotaError(`YouTube videos lookup quota reached (${res.status})`, res.status);
        }
        throw new Error(`YouTube videos lookup failed (${res.status})`);
      }
      const json = (await res.json()) as { items?: YouTubeVideoDetail[] };
      if (json.items) {
        allItems.push(...json.items);
      }
    }
    return allItems;
  }

  /**
   * Low-quota batch availability & embeddability verification via videos.list (1 unit per 50 videos).
   */
  async verifyVideoIdsAvailability(videoIds: string[]): Promise<{
    validIds: Set<string>;
    deadIds: Map<string, string>;
    durationsById: Map<string, number>;
  }> {
    const validIds = new Set<string>();
    const deadIds = new Map<string, string>();
    const durationsById = new Map<string, number>();
    const unique = Array.from(new Set(videoIds.map((v) => v.trim()).filter(Boolean)));
    if (!this.isConfigured() || unique.length === 0) {
      return { validIds, deadIds, durationsById };
    }
    const details = await this.fetchVideoDetails(unique);
    const seenReturned = new Set<string>();
    for (const d of details) {
      const id = d.id?.trim();
      if (!id) continue;
      seenReturned.add(id);
      const dur = parseIsoDurationSeconds(d.contentDetails?.duration);
      if (dur > 0) durationsById.set(id, dur);
      const region = d.contentDetails?.regionRestriction;
      if (d.status?.embeddable === false) {
        deadIds.set(id, "Embedding disabled by owner");
        this.markVideoDead(id, "Embedding disabled by owner");
      } else if (d.status?.privacyStatus && d.status.privacyStatus !== "public") {
        deadIds.set(id, `Video privacy status: ${d.status.privacyStatus}`);
        this.markVideoDead(id, `Video privacy status: ${d.status.privacyStatus}`);
      } else if (d.status?.uploadStatus && d.status.uploadStatus !== "processed") {
        deadIds.set(id, `Video upload status: ${d.status.uploadStatus}`);
      } else if (region?.blocked?.includes("IN")) {
        deadIds.set(id, "Region-restricted in IN");
        this.markVideoDead(id, "Region-restricted in IN");
      } else if (region?.allowed && region.allowed.length > 0 && !region.allowed.includes("IN")) {
        deadIds.set(id, "Not allowed in IN region");
        this.markVideoDead(id, "Not allowed in IN region");
      } else if (dur > 0 && dur < 60) {
        deadIds.set(id, "Duration under 60s (preview/short)");
      } else {
        validIds.add(id);
      }
    }
    for (const id of unique) {
      if (!seenReturned.has(id)) {
        deadIds.set(id, "Video removed or unavailable");
        this.markVideoDead(id, "Video removed or unavailable");
      }
    }
    return { validIds, deadIds, durationsById };
  }

  async search(params: ProviderSearchParams): Promise<ProviderSearchResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return { songs: [], total: 0, hasMore: false };
    }

    const limit = Math.min(Math.max(1, Number(params.limit) || 10), 50);
    const qParts: string[] = [];
    if (params.query?.trim()) qParts.push(params.query.trim());
    if (params.artist?.trim()) qParts.push(params.artist.trim());
    const q = `${qParts.join(" ")} official audio song`.trim();

    const songs = await this.runSearchQuery(q, limit, params.genre);
    return {
      songs,
      total: songs.length,
      hasMore: false,
    };
  }

  /**
   * Low-quota official playlist ingestion (playlistItems.list = 1 unit, videos.list = 1 unit per 50 tracks).
   */
  async fetchPlaylistTracks(
    playlistId: string,
    options?: {
      maxItems?: number;
      genre?: string;
      language?: string;
      maxDurationSec?: number;
    }
  ): Promise<SongDTO[]> {
    const apiKey = this.getApiKey();
    if (!apiKey || !playlistId.trim()) return [];
    const maxItems = Math.min(Math.max(1, options?.maxItems ?? 100), 200);
    const videoIds: string[] = [];
    let pageToken = "";

    while (videoIds.length < maxItems) {
      const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
      url.searchParams.set("part", "contentDetails,snippet");
      url.searchParams.set("playlistId", playlistId.trim());
      url.searchParams.set("maxResults", String(Math.min(50, maxItems - videoIds.length)));
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      url.searchParams.set("key", apiKey);

      const res = await this.fetchImpl(url.toString(), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        if (res.status === 429 || res.status === 403) {
          throw new YouTubeQuotaError(`YouTube playlistItems quota reached (${res.status})`, res.status);
        }
        break;
      }
      const json = (await res.json()) as {
        nextPageToken?: string;
        items?: Array<{ contentDetails?: { videoId?: string }; snippet?: { resourceId?: { videoId?: string } } }>;
      };
      for (const item of json.items || []) {
        const vid = item.contentDetails?.videoId || item.snippet?.resourceId?.videoId;
        if (vid) videoIds.push(vid);
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }

    if (videoIds.length === 0) return [];
    const details = await this.fetchVideoDetails(videoIds);
    return details
      .map((d) =>
        this.normalizeDetail(d, options?.genre, options?.language, {
          maxDurationSec: options?.maxDurationSec,
        })
      )
      .filter((s): s is SongDTO => Boolean(s));
  }

  /**
   * Direct paginated YouTube Music query for catalog discovery & playlist gap expansion.
   */
  async searchPaginated(params: {
    query: string;
    genre?: string;
    language?: string;
    maxPages?: number;
    maxResultsPerPage?: number;
    maxDurationSec?: number;
    order?: "relevance" | "date" | "viewCount";
  }): Promise<SongDTO[]> {
    const apiKey = this.getApiKey();
    if (!apiKey || !params.query.trim()) return [];

    const maxPages = Math.min(Math.max(1, params.maxPages ?? 1), 3);
    const maxResults = Math.min(Math.max(10, params.maxResultsPerPage ?? 50), 50);
    const collectedIds: string[] = [];
    let pageToken = "";

    for (let page = 0; page < maxPages; page++) {
      const url = new URL("https://www.googleapis.com/youtube/v3/search");
      url.searchParams.set("part", "snippet");
      url.searchParams.set("type", "video");
      url.searchParams.set("videoCategoryId", "10");
      url.searchParams.set("videoEmbeddable", "true");
      url.searchParams.set("regionCode", "IN");
      url.searchParams.set("maxResults", String(maxResults));
      url.searchParams.set("q", params.query.trim());
      if (params.order) url.searchParams.set("order", params.order);
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      url.searchParams.set("key", apiKey);

      const res = await this.fetchImpl(url.toString(), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        if (res.status === 429 || res.status === 403) {
          let detailMsg = `YouTube search quota/rate limit reached (${res.status}).`;
          try {
            const errJson = (await res.json()) as { error?: { message?: string } };
            if (errJson.error?.message) detailMsg = errJson.error.message;
          } catch {
            // fallback
          }
          throw new YouTubeQuotaError(detailMsg, res.status);
        }
        throw new Error(`YouTube search API failed (${res.status})`);
      }

      const json = (await res.json()) as { nextPageToken?: string; items?: YouTubeSearchItem[] };
      for (const item of json.items || []) {
        const vid = item.id?.videoId;
        if (vid) collectedIds.push(vid);
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }

    if (collectedIds.length === 0) return [];
    const details = await this.fetchVideoDetails(collectedIds);
    return details
      .map((d) =>
        this.normalizeDetail(d, params.genre, params.language, {
          maxDurationSec: params.maxDurationSec,
        })
      )
      .filter((s): s is SongDTO => Boolean(s));
  }

  private isLikelyCompilationAlbum(album?: string): boolean {
    if (!album) return true;
    const trimmed = album.trim();
    if (!trimmed || trimmed.length > 42) return true;
    if (/^(single|unknown|youtube official release)$/i.test(trimmed)) return true;
    if (/[:|]/.test(trimmed)) return true;
    return /\b(hits|best of|greatest|collection|essentials|anthems|classics|trending|party|mood|playlist|jukebox|non\s*stop|mixtape|mix|vol\.?\s*\d+|edition|evergreen|superhits|top\s+\d+|rewind|retro\s+hits|romantic\s+hits|sad\s+hits|dance\s+hits|20\d{2})\b/i.test(
      trimmed
    );
  }

  private cleanSearchTitle(title: string): string {
    return title
      .replace(/\s*[-–|]\s*(new year|trending|party|best of|hits|lofi|lo-fi|remaster(?:ed)?|ost|original motion picture).*$/i, "")
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  private async runSearchQuery(q: string, limit: number, fallbackGenre?: string): Promise<SongDTO[]> {
    const apiKey = this.getApiKey();
    if (!apiKey || !q.trim()) return [];

    const cacheKey = `${q.trim().toLowerCase()}|${limit}|${fallbackGenre || ""}`;
    const cached = searchQueryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.songs.filter((s) => !this.isVideoKnownDead(s.youtubeVideoId));
    }

    const url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("type", "video");
    url.searchParams.set("videoCategoryId", "10"); // Music category only
    url.searchParams.set("videoEmbeddable", "true");
    url.searchParams.set("maxResults", String(limit));
    url.searchParams.set("q", q.trim());
    url.searchParams.set("key", apiKey);

    if (this.isQuotaCooldownActive()) {
      throw new YouTubeQuotaError(
        `YouTube search quota cooldown active (${this.getQuotaCooldownRemainingSec()}s remaining).`,
        429
      );
    }

    const res = await this.fetchImpl(url.toString(), { signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      if (res.status === 429 || res.status === 403) {
        let detailMsg = `YouTube search quota/rate limit reached (${res.status}).`;
        try {
          const errJson = (await res.json()) as { error?: { message?: string } };
          if (errJson.error?.message) {
            detailMsg = errJson.error.message;
          }
        } catch {
          // keep safe fallback message
        }
        quotaExhaustedUntil = Date.now() + QUOTA_COOLDOWN_MS;
        throw new YouTubeQuotaError(detailMsg, res.status);
      }
      throw new Error(`YouTube search API failed (${res.status})`);
    }

    const json = (await res.json()) as { items?: YouTubeSearchItem[] };
    const videoIds = (json.items || [])
      .map((item) => item.id?.videoId)
      .filter((id): id is string => Boolean(id));

    if (videoIds.length === 0) {
      searchQueryCache.set(cacheKey, { expiresAt: Date.now() + 60 * 60 * 1000, songs: [] });
      return [];
    }

    const details = await this.fetchVideoDetails(videoIds);
    const songs = details
      .map((d) => this.normalizeDetail(d, fallbackGenre))
      .filter((s): s is SongDTO => Boolean(s));
    searchQueryCache.set(cacheKey, { expiresAt: Date.now() + 60 * 60 * 1000, songs });
    return songs;
  }

  /**
   * Finds, strictly validates, and ranks verified official full-length YouTube matches
   * with rejection tracking and search-quota conservation (stops after query 1 if strong match found).
   */
  async findFullTrackMatchesDetailed(
    title: string,
    artist: string,
    targetDurationSec: number,
    album?: string,
    options?: { excludeVideoIds?: string[]; maxCandidates?: number }
  ): Promise<YouTubeMatchSearchResult> {
    const empty: YouTubeMatchSearchResult = {
      matches: [],
      rejectedCount: 0,
      rejectReasons: {},
      queriesUsed: 0,
    };
    if (!this.isConfigured() || !title.trim()) return empty;

    const maxCandidates = Math.min(Math.max(1, options?.maxCandidates ?? 4), 6);
    const excludeSet = new Set((options?.excludeVideoIds || []).map((id) => id.trim()).filter(Boolean));

    const cleanTitle = this.cleanSearchTitle(title) || title.trim();
    const primaryArtist = artist.split(/[,&]/)[0]?.trim() || "";
    const realAlbum = !this.isLikelyCompilationAlbum(album)
      ? (album || "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").trim()
      : "";
    const fromMovieMatch = title.match(/\(\s*from\s+["']?([^"')]+)["']?\s*\)/i);
    const hintAlbum = realAlbum || fromMovieMatch?.[1]?.trim() || "";

    const normTitle = normalizeText(cleanTitle);
    const titleTokens = normTitle.split(" ").filter((t) => t.length >= 2);
    const normArtistTokens = normalizeText(artist)
      .split(" ")
      .filter((t) => t.length >= 3);
    const normAlbumTokens = normalizeText(hintAlbum)
      .split(" ")
      .filter((t) => t.length >= 3);

    // Allow edition keywords only if the catalog song itself requests that edition
    const targetLower = title.toLowerCase();
    const allowRemix = /\bremix\b/.test(targetLower);
    const allowLofi = /\b(lofi|lo-fi|slowed|reverb)\b/.test(targetLower);
    const allowLive = /\blive\b/.test(targetLower);
    const allowCover = /\bcover\b/.test(targetLower);
    const allowUnplugged = /\b(unplugged|acoustic)\b/.test(targetLower);

    let rejectedCount = 0;
    const rejectReasons: Record<string, number> = {};
    const recordReject = (reason: string) => {
      rejectedCount += 1;
      rejectReasons[reason] = (rejectReasons[reason] || 0) + 1;
    };

    const scoreCandidates = (candidates: SongDTO[]): YouTubeTrackCandidateMatch[] => {
      const scored: YouTubeTrackCandidateMatch[] = [];

      for (const candidate of candidates) {
        const videoId = candidate.youtubeVideoId;
        if (!videoId) continue;
        if (excludeSet.has(videoId) || this.isVideoKnownDead(videoId)) {
          recordReject("excluded_or_dead");
          continue;
        }
        if (candidate.duration < 60) {
          recordReject("too_short_preview_or_clip");
          continue;
        }
        if (candidate.duration > 720) {
          recordReject("too_long_compilation");
          continue;
        }

        const candTitle = normalizeText(candidate.title);
        const candChannel = normalizeText(candidate.artist);
        const candRawLower = candidate.title.toLowerCase();

        // Reject trailers, teasers, Shorts, karaoke, reactions, snippets, unrelated remixes/covers/lofi
        if (/\b(karaoke|reaction|status|whatsapp|ringtone|tutorial|piano cover|guitar cover|8d|teaser|trailer|shorts|promo|making of|behind the scenes|interview|dialogue|snippet|preview|jukebox|mashup|megamix|full album)\b/i.test(candRawLower)) {
          recordReject("non_song_clip_or_promo");
          continue;
        }
        if (!allowRemix && /\b(remix|dj mix|club mix|trap mix)\b/i.test(candRawLower)) {
          recordReject("unrelated_remix");
          continue;
        }
        if (!allowLofi && /\b(lofi|lo-fi|slowed|reverb|sped up)\b/i.test(candRawLower)) {
          recordReject("unrelated_lofi_or_slowed");
          continue;
        }
        if (!allowLive && /\b(live concert|live performance|live at|stage show)\b/i.test(candRawLower)) {
          recordReject("unrelated_live_clip");
          continue;
        }
        if (!allowCover && /\b(cover by|cover version|female cover|male cover)\b/i.test(candRawLower)) {
          recordReject("unrelated_cover");
          continue;
        }
        if (!allowUnplugged && /\b(unplugged|acoustic cover)\b/i.test(candRawLower)) {
          recordReject("unrelated_acoustic");
          continue;
        }

        // Require strong title overlap
        const matchingTitleTokens = titleTokens.filter((t) => candTitle.includes(t));
        const titleRatio = titleTokens.length > 0 ? matchingTitleTokens.length / titleTokens.length : 0;
        if (titleRatio < 0.65) {
          recordReject("title_mismatch");
          continue;
        }

        // Check artist or movie soundtrack association in title or channel
        const albumMatched =
          normAlbumTokens.length > 0 && normAlbumTokens.some((tok) => candTitle.includes(tok));
        let artistMatched = false;
        if (normArtistTokens.length > 0) {
          artistMatched = normArtistTokens.some(
            (tok) => candTitle.includes(tok) || candChannel.includes(tok)
          );
        } else {
          artistMatched = true;
        }
        const isOfficialLabel = OFFICIAL_LABEL_CHANNEL_REGEX.test(candidate.artist);
        if (!artistMatched && !(albumMatched && isOfficialLabel)) {
          recordReject("artist_and_movie_mismatch");
          continue;
        }

        // Strict dynamic duration validation against official track metadata
        let durationDiff = 0;
        if (targetDurationSec > 60 && candidate.duration > 0) {
          durationDiff = Math.abs(candidate.duration - targetDurationSec);
          const minAllowed = Math.max(60, Math.round(targetDurationSec * 0.72));
          const maxAllowed = Math.min(720, Math.round(targetDurationSec * 1.32));
          const maxDiff = Math.max(30, Math.min(75, Math.round(targetDurationSec * 0.25)));
          if (
            candidate.duration < minAllowed ||
            candidate.duration > maxAllowed ||
            durationDiff > maxDiff
          ) {
            recordReject("duration_mismatch");
            continue;
          }
        }

        // Prefer official music videos / full audio over lyrical videos
        const officialChannelBonus = isOfficialLabel ? 14 : 0;
        const fullVideoBonus = /\b(full video|official video|official music video|full audio|official audio|full song)\b/i.test(
          candidate.title
        )
          ? 10
          : /\b(lyrical|lyric video)\b/i.test(candidate.title)
          ? 4
          : 0;
        const durationScore =
          targetDurationSec > 60 ? Math.max(0, 26 - Math.round(durationDiff * 0.5)) : 12;

        const rawScore =
          titleRatio * 40 +
          (artistMatched ? 15 : 0) +
          (albumMatched ? 12 : 0) +
          durationScore +
          officialChannelBonus +
          fullVideoBonus;
        const score = Math.min(100, Math.round(rawScore));

        scored.push({
          videoId,
          durationSec: candidate.duration,
          externalUrl: candidate.externalUrl,
          channelTitle: candidate.artist,
          matchScore: score,
          verificationStatus: "verified_match",
          isOfficialLabel,
          matchReason: `Verified match (score ${score}/100): title ${Math.round(titleRatio * 100)}%${albumMatched ? ", movie matched" : ""}${isOfficialLabel ? ", official label" : ""}${targetDurationSec > 60 ? `, Δ${durationDiff}s` : ""}, channel "${candidate.artist}".`,
        });
      }

      return scored.sort((a, b) => b.matchScore - a.matchScore);
    };

    const queries: string[] = [];
    if (hintAlbum) {
      queries.push(`${cleanTitle} ${primaryArtist} ${hintAlbum} official song`.trim());
      queries.push(`${cleanTitle} ${hintAlbum} full song`.trim());
    } else {
      queries.push(`${cleanTitle} ${primaryArtist} official audio song`.trim());
      queries.push(`${cleanTitle} ${primaryArtist}`.trim());
    }

    const seenQueries = new Set<string>();
    const collected = new Map<string, YouTubeTrackCandidateMatch>();
    let queriesUsed = 0;

    for (const q of queries) {
      const key = q.toLowerCase();
      if (!q || seenQueries.has(key)) continue;
      seenQueries.add(key);

      queriesUsed += 1;
      const candidates = await this.runSearchQuery(q, 10);
      const matches = scoreCandidates(candidates);
      for (const m of matches) {
        const existing = collected.get(m.videoId);
        if (!existing || m.matchScore > existing.matchScore) {
          collected.set(m.videoId, m);
        }
      }

      // Quota conservation: if query 1 already yields a high-confidence verified match, skip query 2!
      const bestSoFar = Array.from(collected.values()).sort((a, b) => b.matchScore - a.matchScore)[0];
      if (bestSoFar && (bestSoFar.matchScore >= 78 || collected.size >= maxCandidates)) {
        break;
      }
    }

    return {
      matches: Array.from(collected.values())
        .sort((a, b) => b.matchScore - a.matchScore)
        .slice(0, maxCandidates),
      rejectedCount,
      rejectReasons,
      queriesUsed,
    };
  }

  /**
   * Finds and ranks up to `maxCandidates` verified, embeddable, region-valid full-length YouTube matches.
   */
  async findFullTrackMatches(
    title: string,
    artist: string,
    targetDurationSec: number,
    album?: string,
    options?: { excludeVideoIds?: string[]; maxCandidates?: number }
  ): Promise<YouTubeTrackCandidateMatch[]> {
    const res = await this.findFullTrackMatchesDetailed(title, artist, targetDurationSec, album, options);
    return res.matches;
  }


  /**
   * Finds and verifies an exact, embeddable, full-length YouTube match for a catalog track
   * using title, artist, optional real (non-compilation) album name, duration proximity, and upload filtering.
   */
  async findFullTrackMatch(
    title: string,
    artist: string,
    targetDurationSec: number,
    album?: string
  ): Promise<YouTubeTrackCandidateMatch | null> {
    const matches = await this.findFullTrackMatches(title, artist, targetDurationSec, album, {
      maxCandidates: 1,
    });
    return matches[0] ?? null;
  }

  async getTrackMetadata(providerTrackId: string): Promise<SongDTO | null> {
    if (!this.isConfigured()) return null;
    const cleanId = providerTrackId.replace(/^youtube:/, "").trim();
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(cleanId)) return null;
    const details = await this.fetchVideoDetails([cleanId]);
    return details[0] ? this.normalizeDetail(details[0]) : null;
  }

  getPlaybackAvailability(track: SongDTO): PlaybackAvailability {
    const hasVideoId = Boolean(track.youtubeVideoId);
    return {
      playable: hasVideoId,
      playbackType: hasVideoId ? "full" : "unavailable",
      fullPlaybackAvailable: hasVideoId,
      playbackSource: hasVideoId ? "youtube_iframe" : "none",
      fullTrackStatus: hasVideoId ? "full_youtube_iframe" : "metadata_only",
      audioUrl: "",
      youtubeVideoId: track.youtubeVideoId,
      externalUrl: track.externalUrl,
      reason: hasVideoId
        ? "Full-length playback via official YouTube IFrame Player API."
        : "No embeddable YouTube video ID attached.",
    };
  }

  getArtwork(track: SongDTO): string {
    return track.coverUrl;
  }

  getLicenseInfo(track: SongDTO): LicenseInfo {
    return track.license;
  }
}
