import {
  getITunesProvider,
  getJamendoProvider,
  getYouTubeProvider,
} from "../providers/providerRegistry.ts";
import { YouTubeQuotaError } from "../providers/youtubeProvider.ts";
import type {
  FullTrackStatus,
  PlaybackAvailabilityStatus,
  PlaybackSource,
  SongDTO,
  VerificationStatus,
} from "../providers/types.ts";
import {
  getCachedPlaybackRecord,
  recordRejections,
  setCachedPlaybackRecord,
} from "./soundtrackPlaybackCache.ts";

export interface ResolvedPlaybackResult {
  songId: string;
  providerTrackId: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  fullPlaybackAvailable: boolean;
  playableFullLength: boolean;
  playbackType: "full" | "preview" | "unavailable";
  playbackAvailability: PlaybackAvailabilityStatus;
  verificationStatus: VerificationStatus;
  verifiedAt?: string;
  matchScore?: number;
  playbackSource: PlaybackSource;
  fullTrackStatus: FullTrackStatus;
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
  provider: SongDTO["provider"];
  reason: string;
  previewOnlyAvailable: boolean;
  resolvedAt: string;
  lastPlaybackCheckedAt?: string;
  channelTitle?: string;
  rejectedCandidatesCount?: number;
  rejectReasons?: Record<string, number>;
  cached?: boolean;
}

export interface ResolvePlaybackOptions {
  excludeVideoIds?: string[];
  excludeAudioUrls?: string[];
  skipCache?: boolean;
  movieSlug?: string;
  skipLiveYouTubeSearch?: boolean;
}

const playbackCache = new Map<string, { expiresAt: number; value: ResolvedPlaybackResult }>();

export function invalidatePlaybackCache(songId: string): void {
  playbackCache.delete(songId);
}

export function clearPlaybackCache(): void {
  playbackCache.clear();
}

function extractRawProviderId(song: SongDTO): string {
  if (song.providerTrackId) return song.providerTrackId;
  const idx = song.id.indexOf(":");
  return idx >= 0 ? song.id.slice(idx + 1) : song.id;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(from|original motion picture soundtrack|ost|feat|ft|version|remaster(?:ed)?)\b/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isConfidentMatch(
  targetTitle: string,
  targetArtist: string,
  targetDurationSec: number,
  candidate: SongDTO
): boolean {
  const normTargetTitle = normalizeText(targetTitle);
  const normCandTitle = normalizeText(candidate.title);
  if (!normTargetTitle || !normCandTitle) return false;

  const targetTitleTokens = normTargetTitle.split(" ").filter((t) => t.length >= 2);
  const matchingTitle = targetTitleTokens.filter((t) => normCandTitle.includes(t));
  if (targetTitleTokens.length === 0 || matchingTitle.length / targetTitleTokens.length < 0.8) {
    return false;
  }

  const targetArtistTokens = normalizeText(targetArtist)
    .split(" ")
    .filter((t) => t.length >= 3);
  const normCandArtist = normalizeText(candidate.artist);
  if (targetArtistTokens.length > 0) {
    const artistOk = targetArtistTokens.some((tok) => normCandArtist.includes(tok));
    if (!artistOk) return false;
  }

  if (targetDurationSec > 60 && candidate.duration > 0) {
    if (Math.abs(candidate.duration - targetDurationSec) > 20) return false;
  }

  return true;
}

/**
 * Intelligent verified playback resolver.
 * Priority:
 *  1. Verified live full-length Jamendo Creative Commons stream (HEAD/Range checked)
 *  2. Attached verified official YouTube video IDs (excluding known dead/blocked IDs)
 *  3. Cross-provider Jamendo full-length match (live stream checked)
 *  4. Cross-provider official YouTube Data API v3 verified multi-candidate match
 *  5. Live-verified 30s licensed iTunes preview (honestly flagged playbackType: "preview", isPreviewOnly: true, fullPlaybackAvailable: false)
 *  6. Otherwise explicitly marks playback UNAVAILABLE (never returns broken/expired URLs)
 */
export async function resolveFullLengthPlayback(
  song: SongDTO,
  options?: ResolvePlaybackOptions
): Promise<ResolvedPlaybackResult> {
  const jamendo = getJamendoProvider();
  const itunes = getITunesProvider();
  const youtube = getYouTubeProvider();

  const excludeVideoSet = new Set(
    (options?.excludeVideoIds || []).map((v) => v.trim()).filter(Boolean)
  );
  const excludeAudioSet = new Set(
    (options?.excludeAudioUrls || []).map((u) => u.trim()).filter(Boolean)
  );

  for (const deadVid of excludeVideoSet) {
    youtube.markVideoDead(deadVid, "Reported unavailable during playback");
  }
  for (const deadAudio of excludeAudioSet) {
    itunes.markPreviewUrlDead(deadAudio, "Reported unavailable during playback");
    jamendo.markStreamUrlDead(deadAudio, "Reported unavailable during playback");
  }

  if (!options?.skipCache) {
    const cached = playbackCache.get(song.id);
    if (cached && cached.expiresAt > Date.now()) {
      const c = cached.value;
      const vidDead =
        c.youtubeVideoId &&
        (excludeVideoSet.has(c.youtubeVideoId) || youtube.isVideoKnownDead(c.youtubeVideoId));
      const audioDead =
        (c.audioUrl &&
          (excludeAudioSet.has(c.audioUrl) ||
            itunes.isPreviewUrlKnownDead(c.audioUrl) ||
            jamendo.isStreamUrlKnownDead(c.audioUrl))) ||
        (c.verifiedPreviewUrl &&
          (excludeAudioSet.has(c.verifiedPreviewUrl) ||
            itunes.isPreviewUrlKnownDead(c.verifiedPreviewUrl)));

      if (!vidDead && !audioDead) {
        return { ...c, cached: true };
      }
      playbackCache.delete(song.id);
    }
  }

  const nowIso = new Date().toISOString();

  // 0. Check persistent disk-backed verified playback cache first (survives restarts & saves YouTube quota!)
  if (!options?.skipCache) {
    const persisted = getCachedPlaybackRecord(song.id);
    if (
      persisted &&
      persisted.fullPlaybackAvailable &&
      persisted.playbackSource === "youtube_iframe" &&
      persisted.youtubeVideoId &&
      !excludeVideoSet.has(persisted.youtubeVideoId) &&
      !youtube.isVideoKnownDead(persisted.youtubeVideoId)
    ) {
      const fallbacks = (persisted.fallbackYoutubeVideoIds || []).filter(
        (id) => !excludeVideoSet.has(id) && !youtube.isVideoKnownDead(id)
      );
      const res: ResolvedPlaybackResult = {
        songId: song.id,
        providerTrackId: persisted.youtubeVideoId,
        title: song.title,
        artist: song.artist,
        album: song.album,
        durationSec: persisted.durationSec || song.duration,
        fullPlaybackAvailable: true,
        playableFullLength: true,
        playbackType: "full",
        playbackAvailability: "full_available",
        verificationStatus: persisted.verificationStatus,
        verifiedAt: persisted.lastPlaybackCheckedAt,
        matchScore: persisted.matchScore,
        playbackSource: "youtube_iframe",
        fullTrackStatus: "full_youtube_iframe",
        youtubeVideoId: persisted.youtubeVideoId,
        fallbackYoutubeVideoIds: fallbacks.length > 0 ? fallbacks : undefined,
        youtubeEmbedUrl: `https://www.youtube.com/embed/${encodeURIComponent(persisted.youtubeVideoId)}?enablejsapi=1`,
        externalUrl: persisted.externalUrl || `https://www.youtube.com/watch?v=${encodeURIComponent(persisted.youtubeVideoId)}`,
        channelTitle: persisted.channelTitle,
        licenseName: "YouTube Official IFrame Embed",
        licenseTerms: "Played strictly through the official YouTube IFrame Player API.",
        provider: "youtube",
        reason: persisted.matchReason || "Verified official full-length video cached for YouTube IFrame playback.",
        previewOnlyAvailable: false,
        isPreviewOnly: false,
        resolvedAt: nowIso,
        lastPlaybackCheckedAt: persisted.lastPlaybackCheckedAt,
        cached: true,
      };
      playbackCache.set(song.id, { expiresAt: Date.now() + 30 * 60 * 1000, value: res });
      return res;
    }
  }

  // 1. Track itself carries a full-length Jamendo stream -> verify live reachability
  if (
    song.provider === "jamendo" &&
    song.playbackType === "full" &&
    song.audioUrl &&
    !excludeAudioSet.has(song.audioUrl) &&
    !jamendo.isStreamUrlKnownDead(song.audioUrl)
  ) {
    const check = await jamendo.verifyStreamUrl(song.audioUrl, { skipCache: options?.skipCache });
    if (check.ok) {
      const res: ResolvedPlaybackResult = {
        songId: song.id,
        providerTrackId: extractRawProviderId(song),
        title: song.title,
        artist: song.artist,
        album: song.album,
        durationSec: song.duration,
        fullPlaybackAvailable: true,
        playableFullLength: true,
        playbackType: "full",
        playbackAvailability: "full_available",
        verificationStatus: "verified_direct",
        verifiedAt: song.verifiedAt || nowIso,
        matchScore: 100,
        playbackSource: "jamendo_stream",
        fullTrackStatus: "full_stream",
        audioUrl: song.audioUrl,
        externalUrl: song.externalUrl,
        licenseName: song.license.name,
        licenseTerms: song.license.terms,
        provider: "jamendo",
        reason: "Verified full-length Creative Commons audio stream via Jamendo.",
        previewOnlyAvailable: false,
        isPreviewOnly: false,
        resolvedAt: nowIso,
        lastPlaybackCheckedAt: nowIso,
      };
      playbackCache.set(song.id, { expiresAt: Date.now() + 30 * 60 * 1000, value: res });
      return res;
    }
  }

  // 2. Track itself carries verified official YouTube video IDs (skip any excluded/dead IDs)
  const attachedYoutubeCandidates = [
    ...(song.youtubeVideoId ? [song.youtubeVideoId] : []),
    ...(song.fallbackYoutubeVideoIds || []),
    ...((song.playbackSources || [])
      .map((s) => s.youtubeVideoId)
      .filter((id): id is string => Boolean(id))),
  ].filter((id, idx, arr) => arr.indexOf(id) === idx && !excludeVideoSet.has(id) && !youtube.isVideoKnownDead(id));

  if (attachedYoutubeCandidates.length > 0) {
    const primaryVideoId = attachedYoutubeCandidates[0];
    const fallbackIds = attachedYoutubeCandidates.slice(1);
    const res: ResolvedPlaybackResult = {
      songId: song.id,
      providerTrackId: primaryVideoId,
      title: song.title,
      artist: song.artist,
      album: song.album,
      durationSec: song.duration,
      fullPlaybackAvailable: true,
      playableFullLength: true,
      playbackType: "full",
      playbackAvailability: "full_available",
      verificationStatus: song.verificationStatus === "verified_match" ? "verified_match" : "verified_direct",
      verifiedAt: song.verifiedAt || nowIso,
      matchScore: song.verificationStatus === "verified_match" ? undefined : 100,
      playbackSource: "youtube_iframe",
      fullTrackStatus: "full_youtube_iframe",
      youtubeVideoId: primaryVideoId,
      fallbackYoutubeVideoIds: fallbackIds.length > 0 ? fallbackIds : undefined,
      youtubeEmbedUrl: `https://www.youtube.com/embed/${encodeURIComponent(primaryVideoId)}?enablejsapi=1`,
      externalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(primaryVideoId)}`,
      licenseName: "YouTube Official IFrame Embed",
      licenseTerms: "Played strictly through the official YouTube IFrame Player API.",
      provider: "youtube",
      reason: "Verified embeddable full-length video via official YouTube IFrame Player API.",
      previewOnlyAvailable: false,
      isPreviewOnly: false,
      resolvedAt: nowIso,
      lastPlaybackCheckedAt: nowIso,
    };
    playbackCache.set(song.id, { expiresAt: Date.now() + 30 * 60 * 1000, value: res });
    return res;
  }

  // 3. Cross-provider lookup on Jamendo for an exact full-length Creative Commons match
  if (jamendo.isConfigured()) {
    try {
      const jamRes = await jamendo.search({
        query: song.title,
        artist: song.artist.split(",")[0]?.trim(),
        limit: 5,
      });
      const exactMatch = jamRes.songs.find(
        (c) =>
          Boolean(c.audioUrl) &&
          !excludeAudioSet.has(c.audioUrl) &&
          !jamendo.isStreamUrlKnownDead(c.audioUrl) &&
          isConfidentMatch(song.title, song.artist, song.duration, c)
      );
      if (exactMatch && exactMatch.audioUrl) {
        const check = await jamendo.verifyStreamUrl(exactMatch.audioUrl);
        if (check.ok) {
          const res: ResolvedPlaybackResult = {
            songId: song.id,
            providerTrackId: exactMatch.providerTrackId || extractRawProviderId(exactMatch),
            title: song.title,
            artist: song.artist,
            album: song.album,
            durationSec: exactMatch.duration || song.duration,
            fullPlaybackAvailable: true,
            playableFullLength: true,
            playbackType: "full",
            playbackAvailability: "full_available",
            verificationStatus: "verified_match",
            verifiedAt: nowIso,
            matchScore: 95,
            playbackSource: "jamendo_stream",
            fullTrackStatus: "full_stream",
            audioUrl: exactMatch.audioUrl,
            externalUrl: exactMatch.externalUrl || song.externalUrl,
            licenseName: exactMatch.license.name,
            licenseTerms: exactMatch.license.terms,
            provider: "jamendo",
            reason: "Verified exact full-length Creative Commons stream match on Jamendo.",
            previewOnlyAvailable: false,
            isPreviewOnly: false,
            resolvedAt: nowIso,
            lastPlaybackCheckedAt: nowIso,
          };
          playbackCache.set(song.id, { expiresAt: Date.now() + 30 * 60 * 1000, value: res });
          return res;
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  // 4. Cross-provider lookup via official YouTube Data API v3 (multi-candidate ranked fallback)
  let youtubeQuotaHit = youtube.isQuotaCooldownActive();
  let rejectedCandidatesCount = 0;
  let rejectReasons: Record<string, number> | undefined;

  if (youtube.isConfigured() && !options?.skipLiveYouTubeSearch && !youtubeQuotaHit) {
    try {
      const cleanAlbumContext = String(song.album || "")
        .replace(/\((?:original motion picture soundtrack|original soundtrack|motion picture soundtrack|ost|hindi|tamil|telugu|punjabi|haryanvi)\)/gi, " ")
        .replace(/\[(?:original motion picture soundtrack|original soundtrack|soundtrack)\]/gi, " ")
        .replace(/\s+/g, " ")
        .trim();

      const ytSearch = await youtube.findFullTrackMatchesDetailed(
        song.title,
        song.artist,
        song.duration,
        cleanAlbumContext || song.album,
        {
          excludeVideoIds: Array.from(excludeVideoSet),
          maxCandidates: 4,
        }
      );
      rejectedCandidatesCount = ytSearch.rejectedCount;
      rejectReasons = Object.keys(ytSearch.rejectReasons).length > 0 ? ytSearch.rejectReasons : undefined;

      const ytMatch = ytSearch.matches[0];
      if (ytMatch) {
        const fallbackIds = ytSearch.matches.slice(1).map((m) => m.videoId);
        const res: ResolvedPlaybackResult = {
          songId: song.id,
          providerTrackId: ytMatch.videoId,
          title: song.title,
          artist: song.artist,
          album: song.album,
          durationSec: ytMatch.durationSec || song.duration,
          fullPlaybackAvailable: true,
          playableFullLength: true,
          playbackType: "full",
          playbackAvailability: "full_available",
          verificationStatus: ytMatch.verificationStatus,
          verifiedAt: nowIso,
          matchScore: ytMatch.matchScore,
          playbackSource: "youtube_iframe",
          fullTrackStatus: "full_youtube_iframe",
          youtubeVideoId: ytMatch.videoId,
          fallbackYoutubeVideoIds: fallbackIds.length > 0 ? fallbackIds : undefined,
          youtubeEmbedUrl: `https://www.youtube.com/embed/${encodeURIComponent(ytMatch.videoId)}?enablejsapi=1`,
          externalUrl: ytMatch.externalUrl,
          channelTitle: ytMatch.channelTitle,
          licenseName: "YouTube Official IFrame Embed",
          licenseTerms: "Played strictly through the official YouTube IFrame Player API.",
          provider: "youtube",
          reason: ytMatch.matchReason,
          previewOnlyAvailable: false,
          isPreviewOnly: false,
          resolvedAt: nowIso,
          lastPlaybackCheckedAt: nowIso,
          rejectedCandidatesCount,
          rejectReasons,
        };
        setCachedPlaybackRecord({
          songId: song.id,
          providerTrackId: ytMatch.videoId,
          youtubeVideoId: ytMatch.videoId,
          fallbackYoutubeVideoIds: fallbackIds.length > 0 ? fallbackIds : undefined,
          externalUrl: ytMatch.externalUrl,
          channelTitle: ytMatch.channelTitle,
          durationSec: ytMatch.durationSec || song.duration,
          expectedDurationSec: song.duration,
          verificationStatus: ytMatch.verificationStatus,
          playbackType: "full",
          playbackSource: "youtube_iframe",
          fullTrackStatus: "full_youtube_iframe",
          fullPlaybackAvailable: true,
          matchScore: ytMatch.matchScore,
          matchReason: ytMatch.matchReason,
          rejectedCandidatesCount,
          rejectReasons,
          movieSlug: options?.movieSlug,
          checkedVia: "youtube_api",
          lastPlaybackCheckedAt: nowIso,
        });
        playbackCache.set(song.id, { expiresAt: Date.now() + 60 * 60 * 1000, value: res });
        return res;
      } else if (rejectedCandidatesCount > 0) {
        recordRejections(rejectedCandidatesCount, rejectReasons);
      }
    } catch (err) {
      if (err instanceof YouTubeQuotaError) {
        youtubeQuotaHit = true;
      }
      // Fall through cleanly to verified preview or unavailable
    }
  }

  // 5. Fallback to verified 30-second licensed preview if live accessible (STRICTLY marked preview, NEVER full!)
  const previewCandidates = [
    ...(song.provider === "itunes" && song.audioUrl ? [song.audioUrl] : []),
    ...((song.playbackSources || [])
      .filter((s) => s.isPreview && s.audioUrl)
      .map((s) => s.audioUrl as string)),
  ].filter(
    (u, idx, arr) =>
      arr.indexOf(u) === idx && !excludeAudioSet.has(u) && !itunes.isPreviewUrlKnownDead(u)
  );

  let previewDeadReason = "";
  for (const previewUrl of previewCandidates) {
    const verifyRes = await itunes.verifyPreviewUrl(previewUrl, { skipCache: options?.skipCache });
    if (verifyRes.ok) {
      const res: ResolvedPlaybackResult = {
        songId: song.id,
        providerTrackId: extractRawProviderId(song),
        title: song.title,
        artist: song.artist,
        album: song.album,
        durationSec: song.duration,
        fullPlaybackAvailable: false,
        playableFullLength: false,
        playbackType: "preview",
        playbackAvailability: "preview_only",
        verificationStatus: "verified_direct",
        verifiedAt: nowIso,
        playbackSource: "itunes_preview",
        fullTrackStatus: "preview_only",
        audioUrl: previewUrl,
        verifiedPreviewUrl: previewUrl,
        previewDurationSec: 30,
        isPreviewOnly: true,
        externalUrl: song.externalUrl,
        licenseName: song.license.name,
        licenseTerms: song.license.terms,
        provider: song.provider,
        reason: youtubeQuotaHit
          ? "Full playback currently unavailable (YouTube search quota reached). Playing verified 30-second preview."
          : "Full playback currently unavailable. Playing verified 30-second preview.",
        previewOnlyAvailable: true,
        resolvedAt: nowIso,
        lastPlaybackCheckedAt: nowIso,
        rejectedCandidatesCount,
        rejectReasons,
      };
      playbackCache.set(song.id, {
        expiresAt: Date.now() + (youtubeQuotaHit ? 2 * 60 * 1000 : 15 * 60 * 1000),
        value: res,
      });
      return res;
    } else if (verifyRes.reason) {
      previewDeadReason = verifyRes.reason;
    }
  }

  // 6. No verified full-length source and no live preview — strictly mark unavailable
  const unavailableReason = previewDeadReason
    ? `Full playback currently unavailable. Preview failed verification (${previewDeadReason}).`
    : youtubeQuotaHit
    ? "Full playback currently unavailable (YouTube Data API daily search quota reached)."
    : "Full playback currently unavailable.";

  const res: ResolvedPlaybackResult = {
    songId: song.id,
    providerTrackId: extractRawProviderId(song),
    title: song.title,
    artist: song.artist,
    album: song.album,
    durationSec: song.duration,
    fullPlaybackAvailable: false,
    playableFullLength: false,
    playbackType: "unavailable",
    playbackAvailability: "unavailable",
    verificationStatus: "unavailable",
    playbackSource: "none",
    fullTrackStatus: "metadata_only",
    isPreviewOnly: false,
    externalUrl: song.externalUrl,
    licenseName: song.license.name,
    licenseTerms: song.license.terms,
    provider: song.provider,
    reason: unavailableReason,
    previewOnlyAvailable: false,
    resolvedAt: nowIso,
    lastPlaybackCheckedAt: nowIso,
    rejectedCandidatesCount,
    rejectReasons,
  };
  playbackCache.set(song.id, {
    expiresAt: Date.now() + (youtubeQuotaHit ? 60 * 1000 : 10 * 60 * 1000),
    value: res,
  });
  return res;
}
