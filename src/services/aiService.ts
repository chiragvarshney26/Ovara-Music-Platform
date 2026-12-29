import { api } from "./api";
import { auth } from "./firebase";
import type {
  AiDjMix,
  DjArtistOption,
  DjSessionPayload,
  DjSessionResponse,
  SkippedTrackFeedback,
  Song,
  SongSection,
  TransitionPreset,
  TransitionType,
} from "../types/music";

export interface GenerateMixPayload {
  mode: string;
  mood: string;
  currentTrack?: Partial<
    Pick<Song, "id" | "title" | "artist" | "singer" | "artists" | "genre" | "releaseYear" | "language" | "album" | "bpm">
  >;
  excludeIds?: string[];
  excludeTitles?: string[];
  trackCount?: number;
}

export interface NextSuggestionsPayload {
  currentTrack: Partial<
    Pick<Song, "id" | "title" | "artist" | "singer" | "artists" | "genre" | "releaseYear" | "language" | "album" | "bpm">
  > & { title: string };
  mode?: string;
  phase?: string;
  retroDecade?: string;
  moodPrompt?: string;
  selectedArtists?: string[];
  strictArtistsOnly?: boolean;
  excludeIds?: string[];
  excludeTitles?: string[];
  recentlyPlayedIds?: string[];
  skippedTracks?: SkippedTrackFeedback[];
  limit?: number;
  offset?: number;
}

export interface NextSuggestionsResponse {
  suggestions: Song[];
  totalCandidates: number;
  hasMore: boolean;
  cached: boolean;
  latencyMs: number;
}

export interface TrackAnalysisResult {
  analysis: {
    trackId: string;
    durationSec: number;
    estimatedTempoBpm: number | null;
    bpmSource: "verified_audio" | "metadata" | "estimated" | "unknown";
    musicalKey: string | null;
    camelotKey: string | null;
    energyScore: number;
    danceabilityScore: number;
    styleCluster: string;
    verifiedStructure: boolean;
    sections: SongSection[];
  };
  window: {
    selectedStartSec: number;
    selectedEndSec: number;
    recommendedDurationSec: number;
    activeSectionLabel: string;
    activeSectionType: SongSection["type"];
    activeSectionConfidence: "verified_lyrics" | "verified_audio" | "estimated_unverified";
    transitionType: TransitionType;
    transitionDurationSec: number;
    transitionNote: string;
  };
}

export interface SaveTrackMeasurementPayload {
  trackId: string;
  measuredBpm?: number;
  energyScore?: number;
  danceabilityScore?: number;
  peakStartSec?: number;
  peakEndSec?: number;
  durationSec?: number;
}

export const aiService = {
  async getDjArtists(params?: { mode?: string; q?: string; limit?: number }): Promise<DjArtistOption[]> {
    const { data } = await api.get<{ artists: DjArtistOption[] }>("/ai-dj/artists", {
      params,
      timeout: 8000,
    });
    return data.artists || [];
  },

  async generateMix(payload: GenerateMixPayload): Promise<AiDjMix> {
    const { data } = await api.post<{ mix: AiDjMix }>("/ai-dj/mix", payload, {
      timeout: 15000,
    });
    return data.mix;
  },

  async startDjSession(payload: DjSessionPayload): Promise<DjSessionResponse> {
    const { data } = await api.post<{ session: DjSessionResponse }>("/ai-dj/session", payload, {
      timeout: 15000,
    });
    return data.session;
  },

  async regenerateDjSession(payload: DjSessionPayload): Promise<DjSessionResponse> {
    const { data } = await api.post<{ session: DjSessionResponse }>(
      "/ai-dj/session/regenerate",
      payload,
      {
        timeout: 15000,
      }
    );
    return data.session;
  },

  async getNextSuggestions(payload: NextSuggestionsPayload): Promise<Song[]> {
    const { data } = await api.post<NextSuggestionsResponse>(
      "/ai-dj/next",
      { ...payload, limit: payload.limit ?? 10 },
      { timeout: 8000 }
    );
    return data.suggestions || [];
  },

  async getNextSuggestionsDetailed(payload: NextSuggestionsPayload): Promise<NextSuggestionsResponse> {
    const { data } = await api.post<NextSuggestionsResponse>(
      "/ai-dj/next",
      { ...payload, limit: payload.limit ?? 10 },
      { timeout: 8000 }
    );
    return data;
  },

  async analyzeTrackStructure(payload: {
    trackId?: string;
    song?: Partial<Song>;
    mode?: string;
    phase?: string;
    transitionPreset?: TransitionPreset;
    playBestSection?: boolean;
  }): Promise<TrackAnalysisResult> {
    const { data } = await api.post<TrackAnalysisResult>("/ai-dj/analyze-track", payload, {
      timeout: 8000,
    });
    return data;
  },

  async analyzeBatchTracks(payload: {
    tracks: Array<Partial<Song>>;
    mode?: string;
    phase?: string;
    transitionPreset?: TransitionPreset;
    playBestSection?: boolean;
  }): Promise<Array<Partial<Song> & { id: string }>> {
    const { data } = await api.post<{ tracks: Array<Partial<Song> & { id: string }> }>(
      "/ai-dj/analyze-batch",
      payload,
      { timeout: 10000 }
    );
    return data.tracks || [];
  },

  async saveTrackAudioAnalysis(payload: SaveTrackMeasurementPayload): Promise<void> {
    if (!auth.currentUser) return;
    await api.post("/ai-dj/track-analysis", payload, { timeout: 5000 }).catch(() => {});
  },
};

export const aiDjService = aiService;
