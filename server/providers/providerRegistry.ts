import { JamendoProvider } from "./jamendoProvider.ts";
import { sharedSpotifyProvider, SpotifyProvider } from "./spotifyProvider.ts";
import { ITunesProvider } from "./itunesProvider.ts";
import { YouTubeProvider } from "./youtubeProvider.ts";
import type {
  ArtistDTO,
  MusicProvider,
  ProviderId,
  ProviderSearchParams,
  ProviderSearchResult,
  ProviderStatus,
  SongDTO,
} from "./types.ts";
import {
  canonicalizeArtistName,
  getVerifiedArtistPortrait,
  isNonArtistCreditName,
  slugifyArtistName,
} from "../services/artistPortraitService.ts";

const jamendo = new JamendoProvider();
const spotify = sharedSpotifyProvider;
const itunes = new ITunesProvider();
const youtube = new YouTubeProvider();

const providers: Record<ProviderId, MusicProvider> = {
  jamendo,
  spotify,
  itunes,
  youtube,
};

// Lightweight TTL cache (5 minutes) so catalogue browsing across pages stays fast
const cache = new Map<string, { expiresAt: number; value: ProviderSearchResult }>();

export function getProviderStatuses(): ProviderStatus[] {
  return [
    jamendo.getStatus(),
    youtube.getStatus(),
    spotify.getStatus(),
    itunes.getStatus(),
  ];
}

export function getITunesProvider(): ITunesProvider {
  return itunes;
}

export function getJamendoProvider(): JamendoProvider {
  return jamendo;
}

export function getSpotifyProvider(): SpotifyProvider {
  return spotify;
}

export function getYouTubeProvider(): YouTubeProvider {
  return youtube;
}

export async function getTrackById(id: string): Promise<SongDTO | null> {
  if (id.startsWith("jamendo:")) return jamendo.getTrackMetadata(id);
  if (id.startsWith("spotify:")) return spotify.getTrackMetadata(id);
  if (id.startsWith("youtube:")) return youtube.getTrackMetadata(id);
  if (id.startsWith("itunes:") || /^\d+$/.test(id)) return itunes.getTrackMetadata(id);
  return null;
}

export async function searchCatalogue(
  params: ProviderSearchParams & { provider?: ProviderId | "all" }
): Promise<
  ProviderSearchResult & {
    providersUsed: ProviderId[];
    providerErrors?: Array<{ provider: ProviderId; errorType?: string; message: string }>;
  }
> {
  const page = Math.max(1, params.page || 1);
  const limit = Math.min(Math.max(1, params.limit || 20), 50);
  const selectedProvider = params.provider || "all";

  const cacheKey = JSON.stringify({
    q: (params.query || "").toLowerCase(),
    g: (params.genre || "").toLowerCase(),
    a: (params.artist || "").toLowerCase(),
    p: page,
    l: limit,
    pr: selectedProvider,
    c: params.country || "IN",
  });

  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.value,
      providersUsed: selectedProvider === "all" ? getActiveProviderIds() : [selectedProvider],
    };
  }

  if (selectedProvider !== "all") {
    const target = providers[selectedProvider];
    const result = await target.search({ ...params, page, limit });
    cache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, value: result });
    return { ...result, providersUsed: [selectedProvider] };
  }

  // Prioritize full-length Jamendo tracks & official YouTube IFrame when configured,
  // supplemented by Spotify metadata & iTunes catalog metadata/30s previews
  const active: MusicProvider[] = [];
  const providerErrors: Array<{ provider: ProviderId; errorType?: string; message: string }> = [];
  if (jamendo.isConfigured()) active.push(jamendo);
  if (spotify.isConfigured()) {
    if (spotify.isAvailableForAutoSearch()) {
      active.push(spotify);
    } else {
      const skip = spotify.getAutoSearchSkipReason();
      if (skip) {
        providerErrors.push({
          provider: "spotify",
          errorType: skip.errorType,
          message: skip.message,
        });
      }
    }
  }
  active.push(itunes);

  const settled = await Promise.allSettled(
    active.map((p) => p.search({ ...params, page, limit }))
  );

  const merged: SongDTO[] = [];
  const seenKey = new Set<string>();
  let total = 0;
  let hasMore = false;
  const used: ProviderId[] = [];

  settled.forEach((entry, idx) => {
    const provider = active[idx];
    if (entry.status !== "fulfilled") {
      const errObj = entry.reason as { errorType?: string; message?: string } | undefined;
      providerErrors.push({
        provider: provider.id,
        errorType: errObj?.errorType,
        message: errObj?.message || `${provider.name} search failed.`,
      });
      return;
    }
    if (entry.value.songs.length > 0) used.push(provider.id);
    total += entry.value.total;
    if (entry.value.hasMore) hasMore = true;

    for (const song of entry.value.songs) {
      const dedupeKey = `${song.title.toLowerCase().trim()}::${song.artist.toLowerCase().trim()}`;
      if (!seenKey.has(dedupeKey)) {
        seenKey.add(dedupeKey);
        merged.push(song);
      }
    }
  });

  const value: ProviderSearchResult = {
    songs: merged.slice(0, Math.max(limit, 30)),
    total: Math.max(total, merged.length),
    hasMore,
  };

  // Avoid caching degraded partial results when a provider errored out
  if (providerErrors.length === 0) {
    cache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, value });
  }
  return {
    ...value,
    providersUsed: used,
    ...(providerErrors.length > 0 ? { providerErrors } : {}),
  };
}

function getActiveProviderIds(): ProviderId[] {
  const ids: ProviderId[] = [];
  if (jamendo.isConfigured()) ids.push("jamendo");
  if (youtube.isConfigured()) ids.push("youtube");
  if (spotify.isConfigured() && spotify.isAvailableForAutoSearch()) ids.push("spotify");
  ids.push("itunes");
  return ids;
}

export function deriveArtists(songs: SongDTO[]): ArtistDTO[] {
  const map = new Map<string, ArtistDTO>();
  const usedIds = new Set<string>();
  for (const s of songs) {
    const raw = (s.singers?.[0] || s.artist.split(/[,;]/)[0] || s.artist).split(";")[0].trim();
    const canon = canonicalizeArtistName(raw) || raw;
    if (!canon || isNonArtistCreditName(canon)) continue;
    const slug = slugifyArtistName(canon);
    if (map.has(slug)) continue;
    const rawSlug = `artist:${slug}`;
    const candidateId = s.artistId && !s.artistId.endsWith(":") && !/^artist:/.test(s.artistId) ? s.artistId : rawSlug;
    const id = usedIds.has(candidateId) ? rawSlug : candidateId;
    if (usedIds.has(id)) continue;
    usedIds.add(id);
    const portrait = getVerifiedArtistPortrait(canon);
    map.set(slug, {
      id,
      name: canon,
      normalizedName: canon.toLowerCase(),
      genre: s.genre,
      coverUrl: portrait.profileImage,
      profileImage: portrait.profileImage,
      originalImageUrl: portrait.originalImageUrl,
      optimizedImageUrl: portrait.optimizedImageUrl,
      imageSource: portrait.imageSource,
      imageAttribution: portrait.imageAttribution,
      imageVerificationStatus: portrait.imageVerificationStatus,
      imageQualityStatus: portrait.imageQualityStatus,
      cropPosition: portrait.cropPosition,
      lastImageVerifiedAt: portrait.lastImageVerifiedAt,
      sampleTrack: s.title,
      provider: s.provider,
      externalUrl: s.externalUrl,
    });
  }
  return Array.from(map.values());
}
