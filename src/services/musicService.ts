import { api } from "./api";
import { cachedFetch } from "../utils/requestCache";
import type {
  Album,
  Artist,
  ArtistDiscographyResponse,
  ArtistRadioResponse,
  HomeFeedData,
  ListeningHistoryEntry,
  MovieSoundtrackSummaryCard,
  NewReleasesFeedData,
  PlaylistMeta,
  ProviderId,
  ProviderStatus,
  SearchSuggestItem,
  Song,
  TrendingSectionsData,
} from "../types/music";

export type CatalogSortOption = "popular" | "newest" | "oldest" | "title" | "duration";

export interface SearchParams {
  query?: string;
  genre?: string;
  language?: string;
  artist?: string;
  album?: string;
  year?: string;
  provider?: ProviderId | "all";
  fullOnly?: boolean;
  sort?: CatalogSortOption;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
}

export interface SearchResponse {
  songs: Song[];
  albums: Album[];
  artists: Artist[];
  playlists?: PlaylistMeta[];
  categories?: Array<{ id: string; label: string; description: string }>;
  inferredLanguage?: string;
  effectiveLanguageFilter?: string;
  latencyMs?: number;
  cached?: boolean;
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  providersUsed: ProviderId[];
}

export interface CatalogueResponse {
  songs: Song[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  providersUsed: ProviderId[];
}

export interface ResolvedPlaybackResponse {
  songId: string;
  providerTrackId: string;
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  fullPlaybackAvailable: boolean;
  playableFullLength: boolean;
  playbackType: "full" | "preview" | "unavailable";
  playbackAvailability: "full_available" | "preview_only" | "unavailable";
  verificationStatus: "verified_direct" | "verified_match" | "unverified" | "unavailable";
  verifiedAt?: string;
  matchScore?: number;
  playbackSource: "jamendo_stream" | "youtube_iframe" | "itunes_preview" | "none";
  fullTrackStatus: "full_stream" | "full_youtube_iframe" | "preview_only" | "metadata_only";
  audioUrl?: string;
  verifiedPreviewUrl?: string;
  previewDurationSec?: number;
  isPreviewOnly?: boolean;
  youtubeVideoId?: string;
  fallbackYoutubeVideoIds?: string[];
  youtubeEmbedUrl?: string;
  externalUrl?: string;
  licenseName: string;
  licenseTerms: string;
  provider: ProviderId;
  reason: string;
  previewOnlyAvailable: boolean;
  resolvedAt: string;
  lastPlaybackCheckedAt?: string;
  cached?: boolean;
}

export const musicService = {
  async getProviders(): Promise<{
    providers: ProviderStatus[];
    aiDjConfigured: boolean;
    postgresConfigured: boolean;
  }> {
    const { data } = await api.get("/providers");
    return data;
  },

  async getCatalogue(params: SearchParams): Promise<CatalogueResponse> {
    const { data } = await api.get<CatalogueResponse>("/music/catalogue", {
      params: {
        q: params.query || undefined,
        genre: params.genre || undefined,
        artist: params.artist || undefined,
        provider: params.provider || "all",
        page: params.page || 1,
        limit: params.limit || 24,
      },
      signal: params.signal,
    });
    return data;
  },

  async getCatalogSongs(params: SearchParams): Promise<{
    songs: Song[];
    total: number;
    page: number;
    limit: number;
    hasMore: boolean;
  }> {
    const { data } = await api.get<{
      songs: Song[];
      total: number;
      page: number;
      limit: number;
      hasMore: boolean;
    }>("/catalog/songs", {
      params: {
        q: params.query || undefined,
        genre: params.genre || undefined,
        language: params.language || undefined,
        artist: params.artist || undefined,
        album: params.album || undefined,
        year: params.year || undefined,
        provider: params.provider || "all",
        fullOnly: params.fullOnly ? "true" : undefined,
        sort: params.sort || "popular",
        page: params.page || 1,
        limit: params.limit || 24,
      },
      signal: params.signal,
    });
    return {
      songs: data.songs || [],
      total: data.total || 0,
      page: data.page || 1,
      limit: data.limit || 24,
      hasMore: Boolean(data.hasMore),
    };
  },

  async search(
    query: string,
    limit = 20,
    options?: Omit<SearchParams, "query" | "limit">
  ): Promise<SearchResponse> {
    const { data } = await api.get<SearchResponse>("/music/search", {
      params: {
        q: query,
        limit,
        genre: options?.genre || undefined,
        language: options?.language || undefined,
        artist: options?.artist || undefined,
        provider: options?.provider || "all",
        fullOnly: options?.fullOnly ? "true" : undefined,
        sort: options?.sort || undefined,
        page: options?.page || 1,
      },
      signal: options?.signal,
    });
    return {
      songs: data.songs || [],
      albums: data.albums || [],
      artists: data.artists || [],
      playlists: data.playlists || [],
      categories: data.categories || [],
      inferredLanguage: data.inferredLanguage,
      effectiveLanguageFilter: data.effectiveLanguageFilter,
      latencyMs: data.latencyMs,
      cached: data.cached,
      page: data.page || 1,
      limit: data.limit || limit,
      total: data.total || 0,
      hasMore: Boolean(data.hasMore),
      providersUsed: data.providersUsed || [],
    };
  },

  async suggestSearch(
    query: string,
    language = "all",
    limit = 8,
    signal?: AbortSignal
  ): Promise<{ suggestions: SearchSuggestItem[]; latencyMs: number }> {
    const { data } = await api.get<{ suggestions: SearchSuggestItem[]; latencyMs: number }>(
      "/music/search/suggest",
      {
        params: { q: query, language, limit },
        signal,
      }
    );
    return {
      suggestions: data.suggestions || [],
      latencyMs: data.latencyMs || 0,
    };
  },

  async getPersonalizedExplore(params: {
    recentlyPlayed: Song[];
    likedSongs: Song[];
    preferredLanguage?: string;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<{ songs: Song[]; basisSummary: string }> {
    const compact = (list: Song[]) =>
      list.slice(0, 18).map((s) => ({
        id: s.id,
        title: s.title,
        artist: s.artist,
        genre: s.genre,
        language: s.language,
      }));
    const { data } = await api.post<{ songs: Song[]; basisSummary: string }>(
      "/music/explore/personalized",
      {
        recentlyPlayed: compact(params.recentlyPlayed),
        likedSongs: compact(params.likedSongs),
        preferredLanguage: params.preferredLanguage,
        limit: params.limit || 12,
      },
      { signal: params.signal }
    );
    return {
      songs: data.songs || [],
      basisSummary: data.basisSummary || "",
    };
  },

  async getSongById(id: string): Promise<Song> {
    const { data } = await api.get<{ song: Song }>(`/music/songs/${encodeURIComponent(id)}`);
    return data.song;
  },

  async getTrending(limit = 18): Promise<Song[]> {
    return cachedFetch(`music:trending:${limit}`, 2 * 60_000, async () => {
      const { data } = await api.get<{ songs: Song[] }>("/music/trending", {
        params: { limit },
      });
      return data.songs || [];
    });
  },

  async getTrendingSections(limit = 24, forceRefresh = false): Promise<TrendingSectionsData> {
    return cachedFetch(
      `music:trendingSections:${limit}`,
      2 * 60_000,
      async () => {
        const { data } = await api.get<TrendingSectionsData>("/music/trending", {
          params: {
            limit,
            refresh: forceRefresh ? "true" : undefined,
          },
        });
        return data;
      },
      { forceRefresh }
    );
  },

  async getByCategory(
    category: string,
    limit = 24,
    page = 1,
    provider: ProviderId | "all" = "all",
    options?: { fullOnly?: boolean; sort?: CatalogSortOption }
  ): Promise<{ label: string; songs: Song[]; total: number; hasMore: boolean; page: number }> {
    const cacheKey = `music:cat:${category}:${limit}:${page}:${provider}:${options?.fullOnly ? 1 : 0}:${options?.sort || ""}`;
    return cachedFetch(cacheKey, 2 * 60_000, async () => {
      const { data } = await api.get<{
        category: string;
        label: string;
        songs: Song[];
        total?: number;
        hasMore?: boolean;
        page?: number;
      }>(`/music/categories/${encodeURIComponent(category)}`, {
        params: {
          limit,
          page,
          provider,
          fullOnly: options?.fullOnly ? "true" : undefined,
          sort: options?.sort || undefined,
        },
      });
      return {
        label: data.label || category,
        songs: data.songs || [],
        total: data.total ?? (data.songs?.length || 0),
        hasMore: Boolean(data.hasMore),
        page: data.page || page,
      };
    });
  },

  async getAlbums(query?: string): Promise<Album[]> {
    return cachedFetch(`music:albums:${(query || "").toLowerCase()}`, 3 * 60_000, async () => {
      const { data } = await api.get<{ albums: Album[] }>("/music/albums", {
        params: query ? { q: query } : undefined,
      });
      return data.albums || [];
    });
  },

  async getAlbumTracks(albumId: string): Promise<Song[]> {
    return cachedFetch(`music:albumTracks:${albumId}`, 3 * 60_000, async () => {
      const { data } = await api.get<{ songs: Song[] }>(`/music/albums/${encodeURIComponent(albumId)}/tracks`);
      return data.songs || [];
    });
  },

  async getArtists(query?: string, limit?: number): Promise<Artist[]> {
    return cachedFetch(
      `music:artists:${(query || "").toLowerCase()}:${limit || ""}`,
      3 * 60_000,
      async () => {
        const params: Record<string, string | number> = {};
        if (query) params.q = query;
        if (limit) params.limit = limit;
        const { data } = await api.get<{ artists: Artist[] }>("/music/artists", {
          params: Object.keys(params).length > 0 ? params : undefined,
        });
        return data.artists || [];
      }
    );
  },

  async getArtistTracks(artistName: string): Promise<Song[]> {
    const { data } = await api.get<{ songs: Song[] }>(
      `/music/artists/${encodeURIComponent(artistName)}/tracks`
    );
    return data.songs || [];
  },

  async resolvePlayback(
    id: string,
    options?: { excludeVideoIds?: string[]; excludeAudioUrls?: string[]; skipCache?: boolean }
  ): Promise<ResolvedPlaybackResponse> {
    const { data } = await api.get<ResolvedPlaybackResponse>(
      `/music/songs/${encodeURIComponent(id)}/playback`,
      {
        params: {
          excludeVideoIds:
            options?.excludeVideoIds && options.excludeVideoIds.length > 0
              ? options.excludeVideoIds.join(",")
              : undefined,
          excludeAudioUrls:
            options?.excludeAudioUrls && options.excludeAudioUrls.length > 0
              ? options.excludeAudioUrls.join(",")
              : undefined,
          skipCache: options?.skipCache ? "1" : undefined,
        },
      }
    );
    return data;
  },

  async reportPlaybackFailure(
    id: string,
    payload: {
      failedVideoId?: string;
      failedAudioUrl?: string;
      reason?: string;
      excludeVideoIds?: string[];
      excludeAudioUrls?: string[];
    }
  ): Promise<{ recovered: boolean; playback: ResolvedPlaybackResponse }> {
    const { data } = await api.post<{ recovered: boolean; playback: ResolvedPlaybackResponse }>(
      `/music/songs/${encodeURIComponent(id)}/playback/report-failure`,
      payload
    );
    return data;
  },

  async getNewReleases(
    category = "all",
    limit = 24,
    page = 1,
    signal?: AbortSignal
  ): Promise<NewReleasesFeedData> {
    return cachedFetch(
      `music:newReleases:${category}:${limit}:${page}`,
      2 * 60_000,
      async () => {
        const { data } = await api.get<NewReleasesFeedData>("/music/new-releases", {
          params: { category, limit, page },
          signal,
        });
        return data;
      },
      { skipInFlightDedupe: Boolean(signal) }
    );
  },

  async getArtistDiscography(
    artistIdOrName: string,
    signal?: AbortSignal
  ): Promise<ArtistDiscographyResponse> {
    const { data } = await api.get<ArtistDiscographyResponse>(
      `/catalog/artists/${encodeURIComponent(artistIdOrName)}/discography`,
      { signal }
    );
    return data;
  },

  async getHomeFeed(params: {
    recentlyPlayed?: Song[];
    listeningHistory?: ListeningHistoryEntry[];
    likedSongs?: Song[];
    followedArtists?: string[];
    focusArtist?: string;
    signal?: AbortSignal;
    forceRefresh?: boolean;
  }): Promise<HomeFeedData> {
    const compactSong = (s: Song) => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      genre: s.genre,
      language: s.language,
      coverUrl: s.coverUrl,
      releaseYear: s.releaseYear,
    });
    const compactRecently = (params.recentlyPlayed || []).slice(0, 20).map(compactSong);
    const compactLiked = (params.likedSongs || []).slice(0, 25).map(compactSong);
    const compactHistory = (params.listeningHistory || []).slice(0, 30).map((entry) => ({
      playedAt: entry.playedAt,
      song: entry.song ? compactSong(entry.song) : undefined,
    }));
    const followed = (params.followedArtists || []).slice(0, 20);
    const sig = [
      compactRecently.map((s) => s.id).join(","),
      compactLiked.map((s) => s.id).join(","),
      compactHistory.map((h) => `${h.song?.id || ""}:${h.playedAt || ""}`).join(","),
      followed.join(","),
      params.focusArtist || "",
    ].join("|");

    return cachedFetch(
      `music:homeFeed:${sig}`,
      90_000,
      async () => {
        const { data } = await api.post<HomeFeedData>(
          "/music/home/feed",
          {
            recentlyPlayed: compactRecently,
            listeningHistory: compactHistory,
            likedSongs: compactLiked,
            followedArtists: followed,
            focusArtist: params.focusArtist,
          },
          { signal: params.signal }
        );
        return data;
      },
      { forceRefresh: params.forceRefresh, skipInFlightDedupe: Boolean(params.signal) }
    );
  },

  async startArtistRadio(artistName: string, excludeIds: string[] = []): Promise<ArtistRadioResponse> {
    const { data } = await api.post<ArtistRadioResponse>("/music/artist-radio", {
      artistName,
      excludeIds,
      limit: 22,
    });
    return data;
  },

  async getMovieSoundtracks(params?: {
    q?: string;
    language?: string;
    sort?: "most_listened" | "songs" | "newest" | "title";
    limit?: number;
  }): Promise<{
    rankingMode: "listening_30d" | "discovery";
    rankingNote?: string;
    total: number;
    collections: MovieSoundtrackSummaryCard[];
  }> {
    const key = `music:soundtracks:${params?.q || ""}:${params?.language || ""}:${params?.sort || "most_listened"}:${params?.limit || 48}`;
    return cachedFetch(key, 90_000, async () => {
      const { data } = await api.get<{
        rankingMode: "listening_30d" | "discovery";
        rankingNote?: string;
        total: number;
        collections: MovieSoundtrackSummaryCard[];
      }>("/music/soundtracks", {
        params: {
          q: params?.q || undefined,
          language: params?.language && params.language !== "all" ? params.language : undefined,
          sort: params?.sort || "most_listened",
          limit: params?.limit || 48,
        },
      });
      return data;
    });
  },

  async recordSoundtrackListen(payload: {
    slug?: string;
    songId?: string;
    album?: string;
    title?: string;
    listenerId?: string;
    durationSec?: number;
  }): Promise<void> {
    try {
      await api.post("/music/soundtracks/listen", payload);
    } catch {
      // non-blocking telemetry
    }
  },

  async getHealth(): Promise<{
    ok: boolean;
    aiConfigured?: boolean;
    providers?: string[];
    postgresConfigured?: boolean;
  }> {
    const { data } = await api.get("/health");
    return data;
  },
};

