import { api } from "./api";
import type {
  MovieSoundtrackListeningStats,
  MovieSoundtrackPlaybackSummary,
  PlaylistMeta,
  Song,
} from "../types/music";

export interface PlaylistDetailResponse {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  categoryTag?: string;
  coverUrl?: string;
  secondaryCovers?: string[];
  movieTitle?: string;
  releaseYear?: string;
  language?: string;
  musicDirectors?: string[];
  directorCreditVerified?: boolean;
  topSingers?: string[];
  playbackSummary?: MovieSoundtrackPlaybackSummary;
  listeningStats?: MovieSoundtrackListeningStats;
  isMovieSoundtrack?: boolean;
  total?: number;
  page?: number;
  limit?: number;
  hasMore?: boolean;
  songs: Song[];
}

export const playlistService = {
  /** Live curated playlist endpoint served by `/api/music/playlists/:slug` */
  async getCuratedPlaylist(
    slug: string,
    page = 1,
    limit = 50
  ): Promise<PlaylistDetailResponse> {
    const { data } = await api.get<{ playlist: PlaylistDetailResponse }>(
      `/music/playlists/${encodeURIComponent(slug)}?page=${page}&limit=${limit}`
    );
    return data.playlist;
  },

  /** Persistent PostgreSQL user library endpoints (require signed-in Bearer session) */
  async getUserPlaylists(): Promise<PlaylistMeta[]> {
    const { data } = await api.get<{ playlists: PlaylistMeta[] }>("/playlists");
    return data.playlists || [];
  },

  async createUserPlaylist(title: string, subtitle = "", songs: Song[] = []): Promise<PlaylistMeta> {
    const { data } = await api.post<{ playlist: PlaylistMeta }>("/playlists", {
      title,
      subtitle,
      songs,
    });
    return data.playlist;
  },

  async renameUserPlaylist(id: string, title: string, subtitle?: string): Promise<void> {
    await api.patch(`/playlists/${encodeURIComponent(id)}`, { title, subtitle });
  },

  async deleteUserPlaylist(id: string): Promise<void> {
    await api.delete(`/playlists/${encodeURIComponent(id)}`);
  },

  async addSongToUserPlaylist(playlistId: string, song: Song): Promise<void> {
    await api.post(`/playlists/${encodeURIComponent(playlistId)}/songs`, { song });
  },

  async removeSongFromUserPlaylist(playlistId: string, songId: string): Promise<void> {
    await api.delete(
      `/playlists/${encodeURIComponent(playlistId)}/songs/${encodeURIComponent(songId)}`
    );
  },

  async getLikedSongs(): Promise<Song[]> {
    const { data } = await api.get<{ songs: Song[] }>("/liked-songs");
    return data.songs || [];
  },

  async syncLikedSongs(songIds: string[], songs?: Song[]): Promise<void> {
    await api.put("/liked-songs", { songIds, songs });
  },

  async syncRecentlyPlayed(song: Song): Promise<void> {
    await api.post("/recently-played", { song, playedAt: new Date().toISOString() });
  },
};
