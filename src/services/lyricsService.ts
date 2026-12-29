import { api } from "./api";
import type { LyricsResult, LyricsSyncStatus, Song } from "../types/music";

const clientLyricsCache = new Map<string, LyricsResult>();
const inFlightRequests = new Map<string, Promise<LyricsResult>>();

function buildClientLyricsCacheKey(song: Song, effectiveDurationSec?: number): string {
  const dur =
    effectiveDurationSec && effectiveDurationSec > 0
      ? Math.round(effectiveDurationSec / 2) * 2
      : song.duration > 0
      ? Math.round(song.duration / 2) * 2
      : 0;
  const preview = Boolean(song.isPreviewOnly || (dur > 0 && dur <= 35));
  return [
    song.id || "track",
    song.youtubeVideoId || song.playbackSource || "src",
    preview ? "prev" : "full",
    `${dur}s`,
    song.title.toLowerCase().trim(),
  ].join("::");
}

export interface GetTrackLyricsOptions {
  signal?: AbortSignal;
  durationOverrideSec?: number;
}

export const lyricsService = {
  buildCacheKey(song: Song, durationOverrideSec?: number): string {
    return buildClientLyricsCacheKey(song, durationOverrideSec);
  },

  async getTrackLyrics(song: Song, options?: GetTrackLyricsOptions): Promise<LyricsResult> {
    const effectiveDuration =
      options?.durationOverrideSec && options.durationOverrideSec > 0
        ? options.durationOverrideSec
        : song.duration > 0
        ? song.duration
        : undefined;
    const isPreview = Boolean(
      song.isPreviewOnly || (effectiveDuration && effectiveDuration > 0 && effectiveDuration <= 35)
    );

    if (song.syncedLyrics && song.syncedLyrics.length > 0 && !isPreview) {
      const hasWords = song.syncedLyrics.some(
        (l) => Array.isArray(l.words) && l.words.length >= 2
      );
      const status: LyricsSyncStatus = hasWords ? "VERIFIED_WORD_SYNC" : "VERIFIED_LINE_SYNC";
      return {
        trackId: song.id,
        title: song.title,
        artist: song.artist,
        language: song.language || "Hindi",
        format: "lrc",
        isSynced: true,
        timingMode: hasWords ? "word" : "line",
        hasWordTimestamps: hasWords,
        synchronizationStatus: status,
        source: song.lyricsSource || "OVARA Verified Text",
        lines: song.syncedLyrics,
        plainText: song.syncedLyrics.map((l) => l.text).join("\n"),
        cached: true,
      };
    }

    const cacheKey = buildClientLyricsCacheKey(song, effectiveDuration);
    const existing = clientLyricsCache.get(cacheKey);
    if (existing) return existing;

    // Only reuse an in-flight promise when caller didn't attach a dedicated abort signal
    if (!options?.signal) {
      const activePromise = inFlightRequests.get(cacheKey);
      if (activePromise) return activePromise;
    }

    const songWithIsrc = song as Song & { isrc?: string };

    const runFetch = async (attempt: number): Promise<LyricsResult> => {
      try {
        const { data } = await api.get<LyricsResult>("/lyrics", {
          params: {
            trackId: song.id,
            title: song.title,
            artist: song.artist,
            album: song.album,
            duration: effectiveDuration ? Math.round(effectiveDuration) : undefined,
            language: song.language || undefined,
            isrc: songWithIsrc.isrc || undefined,
            youtubeVideoId: song.youtubeVideoId || undefined,
            playbackSource: song.playbackSource || undefined,
            audioUrl: song.audioUrl || undefined,
            isPreviewOnly: isPreview ? "true" : undefined,
          },
          timeout: 18000,
          signal: options?.signal,
        });

        const lines = Array.isArray(data.lines) ? data.lines : [];
        const isSynced = Boolean(
          data.isSynced &&
            lines.length > 0 &&
            data.synchronizationStatus !== "VERSION_MISMATCH"
        );
        const derivedHasWords =
          typeof data.hasWordTimestamps === "boolean"
            ? data.hasWordTimestamps
            : isSynced &&
              lines.filter((l) => Array.isArray(l.words) && l.words.length >= 2).length >=
                Math.min(2, lines.length);
        const timingMode =
          data.timingMode ||
          (isSynced
            ? derivedHasWords
              ? "word"
              : "line"
            : data.format === "plain" && data.plainText
            ? "plain"
            : "none");
        const synchronizationStatus: LyricsSyncStatus =
          data.synchronizationStatus ||
          (isSynced
            ? derivedHasWords
              ? "VERIFIED_WORD_SYNC"
              : "VERIFIED_LINE_SYNC"
            : data.format === "plain" && data.plainText
            ? "NEEDS_ALIGNMENT"
            : "UNSYNCED");

        const normalized: LyricsResult = {
          trackId: data.trackId || song.id,
          title: data.title || song.title,
          artist: data.artist || song.artist,
          language: data.language || song.language || "Unknown",
          format: data.format || "none",
          isSynced,
          timingMode,
          hasWordTimestamps: derivedHasWords,
          synchronizationStatus,
          audioVersionId: data.audioVersionId,
          matchedDurationSec: data.matchedDurationSec,
          durationMismatchSec: data.durationMismatchSec,
          isrc: data.isrc,
          source: data.source || "none",
          lines: isSynced ? lines : [],
          plainText: data.plainText || "",
          rawLrc: data.rawLrc,
          diagnostics: data.diagnostics,
          cached: Boolean(data.cached),
        };

        if (normalized.isSynced || normalized.plainText) {
          clientLyricsCache.set(cacheKey, normalized);
          return normalized;
        }

        if (attempt === 0 && !options?.signal?.aborted) {
          await new Promise((r) => setTimeout(r, 700));
          if (!options?.signal?.aborted) {
            return runFetch(1);
          }
        }
        return normalized;
      } catch (err: any) {
        if (options?.signal?.aborted || err?.name === "CanceledError" || err?.name === "AbortError") {
          throw err;
        }
        if (attempt === 0 && !options?.signal?.aborted) {
          await new Promise((r) => setTimeout(r, 700));
          if (!options?.signal?.aborted) {
            return runFetch(1);
          }
        }
        if (song.lyrics && song.lyrics.trim()) {
          return {
            trackId: song.id,
            title: song.title,
            artist: song.artist,
            language: song.language || "Unknown",
            format: "plain" as const,
            isSynced: false,
            timingMode: "plain" as const,
            hasWordTimestamps: false,
            synchronizationStatus: "NEEDS_ALIGNMENT" as const,
            source: song.lyricsSource || "Track Metadata",
            lines: [],
            plainText: song.lyrics.trim(),
          };
        }
        return {
          trackId: song.id,
          title: song.title,
          artist: song.artist,
          language: song.language || "Unknown",
          format: "none" as const,
          isSynced: false,
          timingMode: "none" as const,
          hasWordTimestamps: false,
          synchronizationStatus: "UNSYNCED" as const,
          source: "none",
          lines: [],
          plainText: "",
        };
      }
    };

    const request = runFetch(0)
      .finally(() => {
        if (!options?.signal) {
          inFlightRequests.delete(cacheKey);
        }
      });

    if (!options?.signal) {
      inFlightRequests.set(cacheKey, request);
    }
    return request;
  },
};
