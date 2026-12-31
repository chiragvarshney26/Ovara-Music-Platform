import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HomeHero } from "../../components/home/HomeHero";
import { ContinueListeningRow } from "../../components/home/ContinueListeningRow";
import { TopArtistsSection } from "../../components/home/TopArtistsSection";
import { ExploreCollectionsSection } from "../../components/home/ExploreCollectionsSection";
import { MostListenedPlaylistsSection } from "../../components/home/MostListenedPlaylistsSection";
import { BecauseYouListenSection } from "../../components/home/BecauseYouListenSection";
import { MoodsGenresZigzag } from "../../components/home/MoodsGenresZigzag";
import { DailyMixSection } from "../../components/home/DailyMixSection";
import { FreshFromIndiaSection } from "../../components/home/FreshFromIndiaSection";
import { DiscoverySpotlightSection } from "../../components/home/DiscoverySpotlightSection";
import { OvaraUnfoldedBanner } from "../../components/unfolded/OvaraUnfoldedBanner";
import { SongCardSkeleton, TrackRowSkeleton } from "../../components/common/Skeletons";
import { useAuth } from "../../context/AuthContext";
import { useLibrary } from "../../context/LibraryContext";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useToast } from "../../context/ToastContext";
import { extractApiError } from "../../services/api";
import { musicService } from "../../services/musicService";
import { playlistService } from "../../services/playlistService";
import type { HomeFeedData, HomeMoodGenreItem, Song } from "../../types/music";
import { toRenderableText } from "../../utils/errorUtils";

const HOME_FEED_CACHE_PREFIX = "ovara_home_feed_cache_v1:";

function isValidHomeFeed(value: unknown): value is HomeFeedData {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<HomeFeedData>;
  return Boolean(
    v.hero &&
      typeof v.hero === "object" &&
      Array.isArray(v.topArtists) &&
      Array.isArray(v.collections)
  );
}

function readCachedHomeFeed(scopeId?: string): HomeFeedData | null {
  try {
    const raw = localStorage.getItem(`${HOME_FEED_CACHE_PREFIX}${scopeId || "guest"}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return isValidHomeFeed(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedHomeFeed(scopeId: string | undefined, data: HomeFeedData) {
  try {
    localStorage.setItem(`${HOME_FEED_CACHE_PREFIX}${scopeId || "guest"}`, JSON.stringify(data));
  } catch {
    // Ignore quota errors
  }
}

function readFollowedArtists(scopeId?: string): string[] {
  try {
    const raw = localStorage.getItem(`ovara_profile_ext_v1:${scopeId || "guest"}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { followedArtists?: unknown };
    return Array.isArray(parsed.followedArtists)
      ? parsed.followedArtists.map(String).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export function HomePage() {
  const { user, isAuthenticated } = useAuth();
  const { recentlyPlayed, listeningHistory, likedSongs } = useLibrary();
  const { setQueueAndPlay } = useAudioPlayer();
  const { showToast } = useToast();

  const scopeKey = user?.id || "guest";
  const prevScopeRef = useRef(scopeKey);
  const [feed, setFeed] = useState<HomeFeedData | null>(() => readCachedHomeFeed(scopeKey));
  const [loading, setLoading] = useState<boolean>(() => !readCachedHomeFeed(scopeKey));
  const [error, setError] = useState<string | null>(null);
  const [focusArtist, setFocusArtist] = useState<string | undefined>(undefined);
  const [loadingRadioArtist, setLoadingRadioArtist] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const followedArtists = useMemo(() => readFollowedArtists(user?.id), [user?.id]);

  const historySig = useMemo(
    () =>
      [
        recentlyPlayed.slice(0, 12).map((s) => s.id).join(","),
        likedSongs.slice(0, 15).map((s) => s.id).join(","),
        listeningHistory.slice(0, 15).map((h) => h.song?.id || "").join(","),
        followedArtists.slice(0, 12).join(","),
        focusArtist || "",
      ].join("|"),
    [recentlyPlayed, likedSongs, listeningHistory, followedArtists, focusArtist]
  );

  // Combine recentlyPlayed & listeningHistory into actual continuation list (strictly real history)
  const continueTracks = useMemo<Song[]>(() => {
    const seen = new Set<string>();
    const combined: Song[] = [];
    for (const song of recentlyPlayed) {
      if (song?.id && !seen.has(song.id)) {
        seen.add(song.id);
        combined.push(song);
      }
    }
    for (const entry of listeningHistory) {
      if (entry.song?.id && !seen.has(entry.song.id)) {
        seen.add(entry.song.id);
        combined.push(entry.song);
      }
    }
    return combined;
  }, [recentlyPlayed, listeningHistory]);

  useEffect(() => {
    const controller = new AbortController();
    let hasCachedFeed = Boolean(feed);
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      const scopedCache = readCachedHomeFeed(scopeKey);
      hasCachedFeed = Boolean(scopedCache);
      setFeed(scopedCache);
      setLoading(!scopedCache);
    } else if (!feed) {
      setLoading(true);
    }
    setError(null);

    musicService
      .getHomeFeed({
        recentlyPlayed,
        listeningHistory,
        likedSongs,
        followedArtists,
        focusArtist,
        signal: controller.signal,
        forceRefresh: retryToken > 0,
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          if (!isValidHomeFeed(data)) {
            throw new Error("Unexpected response format from OVARA home feed.");
          }
          setFeed(data);
          writeCachedHomeFeed(scopeKey, data);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !hasCachedFeed) {
          setError(extractApiError(err, "Unable to load your music discovery feed."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [historySig, retryToken, scopeKey]);

  const handleStartArtistRadio = useCallback(
    async (artistName: string) => {
      if (!artistName || loadingRadioArtist) return;
      setLoadingRadioArtist(artistName);
      try {
        const res = await musicService.startArtistRadio(artistName);
        if (res.tracks.length > 0) {
          setQueueAndPlay(res.tracks, 0);
          showToast(`Playing ${res.stationTitle}`, "success");
        } else {
          showToast(`No playable radio tracks found for ${artistName}`, "default");
        }
      } catch (err) {
        showToast(extractApiError(err, `Could not start ${artistName} Radio`), "error");
      } finally {
        setLoadingRadioArtist(null);
      }
    },
    [loadingRadioArtist, setQueueAndPlay, showToast]
  );

  const handleQuickPlayMood = useCallback(
    async (mood: HomeMoodGenreItem) => {
      if (mood.targetUrl.startsWith("/playlists/")) {
        try {
          const slug = mood.targetUrl.replace(/^\/playlists\//, "").trim();
          const detail = await playlistService.getCuratedPlaylist(slug);
          if (detail.songs.length > 0) {
            setQueueAndPlay(detail.songs, 0);
            showToast(`Playing ${detail.title}`, "success");
            return;
          }
        } catch {
          // Fallback to category query if playlist endpoint returns empty
        }
      }
      try {
        const catRes = await musicService.getByCategory(mood.id, 24, 1);
        if (catRes.songs.length > 0) {
          setQueueAndPlay(catRes.songs, 0);
          showToast(`Playing ${catRes.label} Mix`, "success");
        } else {
          showToast(`No playable tracks found for ${mood.label}`, "default");
        }
      } catch (err) {
        showToast(extractApiError(err, `Unable to start ${mood.label} mix`), "error");
      }
    },
    [setQueueAndPlay, showToast]
  );

  const personalizedName = isAuthenticated && user?.name ? user.name : undefined;

  if (loading && !feed) {
    return (
      <div className="space-y-9 sm:space-y-11">
        <HomeHero userName={personalizedName} backingQueue={[]} />
        <SongCardSkeleton count={6} />
        <TrackRowSkeleton count={4} />
      </div>
    );
  }

  if (error && !feed) {
    return (
      <div className="space-y-8">
        <HomeHero userName={personalizedName} backingQueue={[]} />
        <div className="rounded-3xl bg-white dark:bg-[#111111] border border-black/[0.09] dark:border-white/[0.08] shadow-xs dark:shadow-none p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">
              Discovery feed temporarily unavailable
            </h2>
            <p className="text-sm text-[#666666] dark:text-[#999999]">
              {toRenderableText(error, "Unable to load your music discovery feed.")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRetryToken((t) => t + 1)}
            className="px-5 min-h-[42px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-sm font-semibold shrink-0 transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!feed) return null;

  return (
    <div className="space-y-10 sm:space-y-12">
      {/* 1. Personalized Hero */}
      <HomeHero
        userName={personalizedName}
        featuredTrack={feed.hero.featuredTrack}
        backingQueue={feed.hero.backingQueue}
        reason={toRenderableText(feed.hero.reason)}
        isPersonalized={feed.hero.isPersonalized}
      />

      {/* OVARA UNFOLDED Featured Annual Story Banner */}
      <OvaraUnfoldedBanner />

      {/* 2. Pick Up Where You Left Off (strictly omitted when no listening history exists) */}
      <ContinueListeningRow tracks={continueTracks} />

      {/* 3. Your Top Artists (Top 5 with Start Radio) */}
      <TopArtistsSection
        artists={feed.topArtists}
        isPersonalized={feed.hero.isPersonalized}
        loadingRadioArtist={loadingRadioArtist}
        onStartRadio={handleStartArtistRadio}
      />

      {/* 4. Explore Your Music (Real non-empty curated collections) */}
      <ExploreCollectionsSection collections={feed.collections} />

      {/* 4b. Most Listened Playlists — White Editorial Movie Soundtracks */}
      <MostListenedPlaylistsSection data={feed.mostListenedPlaylists} />

      {/* 5. Because You Listen To [Artist Name] / Discover Artists You May Like */}
      <BecauseYouListenSection
        mode={feed.becauseYouListen.mode}
        heading={feed.becauseYouListen.heading}
        seedArtist={feed.becauseYouListen.seedArtist}
        seedArtistsAvailable={feed.becauseYouListen.seedArtistsAvailable}
        artists={feed.becauseYouListen.artists}
        songs={feed.becauseYouListen.songs}
        onSwitchSeedArtist={(name) => setFocusArtist(name)}
        onStartRadio={handleStartArtistRadio}
      />

      {/* 6. Moods & Genres — Zigzag Design */}
      <MoodsGenresZigzag items={feed.moodsAndGenres} onQuickPlayMood={handleQuickPlayMood} />

      {/* 7. Your Daily Mix */}
      <DailyMixSection
        title={feed.dailyMix.title}
        subtitle={feed.dailyMix.subtitle}
        isPersonalized={feed.dailyMix.isPersonalized}
        coverUrls={feed.dailyMix.coverUrls}
        tracks={feed.dailyMix.tracks}
      />

      {/* 8. Fresh From India */}
      <FreshFromIndiaSection data={feed.freshFromIndia} />

      {/* 9. Albums & AI DJ Discovery Bridge */}
      <DiscoverySpotlightSection albums={feed.discoverySpotlight.albums} />
    </div>
  );
}
