import { api } from "./api";
import { cachedFetch } from "../utils/requestCache";
import type { Song } from "../types/music";
import type {
  BhaktiArtist,
  BhaktiCategory,
  BhaktiExperience,
  BhaktiOverviewResponse,
  BhaktiSongsResponse,
} from "../types/bhakti";

export const bhaktiService = {
  async getOverview(): Promise<BhaktiOverviewResponse> {
    return cachedFetch("bhakti:overview", 3 * 60_000, async () => {
      const { data } = await api.get<BhaktiOverviewResponse>("/bhakti/overview");
      return data;
    });
  },

  async getCategories(): Promise<BhaktiCategory[]> {
    return cachedFetch("bhakti:categories", 5 * 60_000, async () => {
      const { data } = await api.get<{ categories: BhaktiCategory[] }>("/bhakti/categories");
      return data.categories || [];
    });
  },

  async getCategoryDetail(
    slug: string,
    params?: { singer?: string; language?: string; playableOnly?: boolean; sort?: string; page?: number; limit?: number }
  ): Promise<BhaktiSongsResponse & { category: BhaktiCategory }> {
    const key = `bhakti:cat:${slug}:${JSON.stringify(params || {})}`;
    return cachedFetch(key, 2 * 60_000, async () => {
      const { data } = await api.get<BhaktiSongsResponse & { category: BhaktiCategory }>(
        `/bhakti/categories/${encodeURIComponent(slug)}`,
        { params }
      );
      return data;
    });
  },

  async search(params: {
    q?: string;
    category?: string;
    deity?: string;
    singer?: string;
    language?: string;
    playableOnly?: boolean;
    sort?: string;
    page?: number;
    limit?: number;
  }): Promise<BhaktiSongsResponse & { artists: BhaktiArtist[] }> {
    const { data } = await api.get<BhaktiSongsResponse & { artists: BhaktiArtist[] }>("/bhakti/search", {
      params,
    });
    return data;
  },

  async getArtists(q?: string, limit = 100): Promise<BhaktiArtist[]> {
    return cachedFetch(`bhakti:artists:${(q || "").toLowerCase()}:${limit}`, 3 * 60_000, async () => {
      const { data } = await api.get<{ artists: BhaktiArtist[] }>("/bhakti/artists", {
        params: { q: q || undefined, limit },
      });
      return data.artists || [];
    });
  },

  async getArtistProfile(slug: string): Promise<{
    artist: BhaktiArtist;
    recommendations: { tracks: Song[]; contextSummary: string };
  }> {
    return cachedFetch(`bhakti:artist:${slug}`, 3 * 60_000, async () => {
      const { data } = await api.get<{
        artist: BhaktiArtist;
        recommendations: { tracks: Song[]; contextSummary: string };
      }>(`/bhakti/artists/${encodeURIComponent(slug)}`);
      return data;
    });
  },

  async getExperience(slug: string): Promise<BhaktiExperience> {
    return cachedFetch(`bhakti:exp:${slug}`, 3 * 60_000, async () => {
      const { data } = await api.get<{ experience: BhaktiExperience }>(
        `/bhakti/experiences/${encodeURIComponent(slug)}`
      );
      return data.experience;
    });
  },

  async getRecommendations(params: {
    currentTrack?: Partial<Song>;
    deity?: string;
    singer?: string;
    mood?: string;
    recentlyPlayedIds?: string[];
    excludeIds?: string[];
    limit?: number;
  }): Promise<{ tracks: Song[]; contextSummary: string }> {
    const { data } = await api.post<{ tracks: Song[]; contextSummary: string }>(
      "/bhakti/recommendations",
      params
    );
    return data;
  },
};
