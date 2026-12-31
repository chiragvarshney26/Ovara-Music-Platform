import { useEffect, useMemo, useState } from "react";
import { Heart, ListPlus, Pause, Play, RefreshCw, TrendingUp } from "lucide-react";
import { musicService } from "../../services/musicService";
import { extractApiError } from "../../services/api";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import { Artwork } from "../../components/common/Artwork";
import { TrackRow } from "../../components/music/TrackRow";
import { SongCardSkeleton, TrackRowSkeleton } from "../../components/common/Skeletons";
import { EmptyState } from "../../components/common/EmptyState";
import type { TrendingSectionsData, TrendingSong } from "../../types/music";

type TrendingFocusTab = "india" | "hindi" | "reels" | "punjabi" | "haryanvi";

const FOCUS_TABS: Array<{ id: TrendingFocusTab; label: string }> = [
  { id: "india", label: "Trending in India" },
  { id: "hindi", label: "Viral Hindi" },
  { id: "reels", label: "Bollywood Trending" },
  { id: "punjabi", label: "Punjabi" },
  { id: "haryanvi", label: "Haryanvi" },
];

function TrendingCard({
  song,
  queue,
  rank,
}: {
  song: TrendingSong;
  queue: TrendingSong[];
  rank: number;
}) {
  const { currentTrack, isPlaying, playTrack, addToQueue } = useAudioPlayer();
  const { isLiked, toggleLike } = useLibrary();
  const { showToast } = useToast();

  const isCurrent = currentTrack?.id === song.id;
  const liked = isLiked(song.id);

  return (
    <div className="group min-w-0 w-full flex flex-col rounded-2xl p-2.5 bg-white dark:bg-[#121212] hover:bg-[#FAFAFA] dark:hover:bg-[#191919] border border-black/[0.08] dark:border-white/[0.06] hover:border-black/[0.15] dark:hover:border-white/[0.12] shadow-xs dark:shadow-none transition-[transform,background-color,border-color] duration-200 ease-out hover:-translate-y-0.5">
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#EBEBEB] dark:bg-[#191919] mb-3">
        <button
          type="button"
          onClick={() => playTrack(song, queue)}
          aria-label={`Play ${song.title}`}
          className="w-full h-full block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF253A] cursor-pointer"
        >
          <Artwork
            src={song.coverUrl}
            alt={song.title}
            className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
          />
        </button>
        <span className="pointer-events-none absolute left-2 top-2 px-2 py-0.5 rounded-md bg-black/75 text-[11px] font-semibold text-white tabular-nums">
          #{rank}
        </span>

        {/* Top-right Favourite button */}
        <button
          type="button"
          onClick={() => {
            const added = toggleLike(song);
            showToast(added ? `Saved "${song.title}" to Liked Songs` : `Removed from Liked Songs`);
          }}
          aria-label={liked ? `Remove ${song.title} from favourites` : `Favourite ${song.title}`}
          className={`absolute right-2 top-2 z-10 w-8 h-8 rounded-full bg-black/70 hover:bg-black flex items-center justify-center transition-opacity ${
            liked ? "opacity-100 text-[#FF253A]" : "opacity-0 group-hover:opacity-100 text-white"
          }`}
        >
          <Heart className={`w-4 h-4 ${liked ? "fill-[#FF253A]" : ""}`} />
        </button>

        {/* Bottom-right Queue + Play buttons */}
        <div className="absolute right-2 bottom-2 z-10 flex items-center gap-1.5 pointer-events-none">
          <button
            type="button"
            onClick={() => {
              addToQueue(song);
              showToast(`Added "${song.title}" to queue`);
            }}
            aria-label={`Add ${song.title} to queue`}
            className="pointer-events-auto w-9 h-9 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
          >
            <ListPlus className="w-4 h-4" />
          </button>
          <span
            aria-hidden="true"
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-all duration-200 ${
              isCurrent
                ? "bg-[#FF253A] text-white opacity-100 shadow-[0_0_20px_rgba(255,37,58,0.5)]"
                : "bg-[#FF253A] text-white opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 shadow-lg"
            }`}
          >
            {isCurrent && isPlaying ? (
              <Pause className="w-4 h-4 fill-white" />
            ) : (
              <Play className="w-4 h-4 fill-white ml-0.5" />
            )}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => playTrack(song, queue)}
        className="w-full min-w-0 text-left focus:outline-none"
      >
        <p
          className={`text-sm font-semibold truncate leading-snug ${
            isCurrent ? "text-[#FF253A]" : "text-[#111111] dark:text-white"
          }`}
        >
          {song.title}
        </p>
        <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">{song.artist}</p>
        {song.language && (
          <p className="text-[11px] font-medium truncate mt-0.5 text-[#777777] dark:text-[#A1A1A1]/80">
            {song.language}
          </p>
        )}
      </button>
    </div>
  );
}

function TrendingCardSection({
  title,
  subtitle,
  tracks,
  onPlayAll,
  maxItems = 12,
}: {
  title: string;
  subtitle?: string;
  tracks: TrendingSong[];
  onPlayAll: (list: TrendingSong[]) => void;
  maxItems?: number;
}) {
  if (tracks.length === 0) return null;
  const visible = tracks.slice(0, maxItems);
  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white tracking-tight">{title}</h2>
          {subtitle && <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => onPlayAll(tracks)}
          className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A] whitespace-nowrap transition-colors"
        >
          Play all
        </button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4">
        {visible.map((song, idx) => (
          <TrendingCard key={`${title}-${song.id}`} song={song} queue={tracks} rank={idx + 1} />
        ))}
      </div>
    </section>
  );
}

export function TrendingPage() {
  const { setQueueAndPlay } = useAudioPlayer();
  const { showToast } = useToast();

  const [data, setData] = useState<TrendingSectionsData | null>(null);
  const [activeTab, setActiveTab] = useState<TrendingFocusTab>("india");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTrending = async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await musicService.getTrendingSections(24, forceRefresh);
      setData(res);
      if (forceRefresh) {
        showToast("Trending in India refreshed");
      }
    } catch (err) {
      setError(extractApiError(err, "Unable to load trending music right now."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadTrending(false);
  }, []);

  const heroTracks = useMemo(() => {
    if (!data) return [];
    switch (activeTab) {
      case "hindi":
        return data.viralHindiSongs;
      case "reels":
        return data.bollywoodTrending || data.bollywoodReelsHits;
      case "punjabi":
        return data.punjabiTrending;
      case "haryanvi":
        return data.haryanviTrending;
      default:
        return data.trendingInIndia;
    }
  }, [data, activeTab]);

  return (
    <div className="space-y-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#111111] dark:text-white tracking-tight">
            Trending in India
          </h1>
          <p className="text-sm text-[#666666] dark:text-[#A1A1A1] mt-1">
            Hindi, Punjabi, and Haryanvi hits rising right now.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadTrending(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-2 px-3.5 min-h-[42px] rounded-xl bg-white dark:bg-[#121212] hover:bg-[#FAFAFA] dark:hover:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-xs font-medium text-[#111111] dark:text-white shadow-xs dark:shadow-none transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-[#FF253A]" : ""}`} />
            <span>{refreshing ? "Refreshing" : "Refresh"}</span>
          </button>

          {heroTracks.length > 0 && (
            <button
              type="button"
              onClick={() => setQueueAndPlay(heroTracks, 0)}
              className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>Play All</span>
            </button>
          )}
        </div>
      </div>

      {/* Section 1: Trending in India (Featured Tabbed Grid) */}
      <section className="space-y-4">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
          {FOCUS_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 min-h-[38px] rounded-xl text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors border ${
                  isActive
                    ? "bg-[#FF253A] border-[#FF253A] text-white"
                    : "bg-white dark:bg-[#121212] border-black/[0.08] dark:border-white/[0.07] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-[#FAFAFA] dark:hover:bg-[#191919]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {loading ? (
          <SongCardSkeleton count={12} />
        ) : error ? (
          <EmptyState
            icon={<TrendingUp className="w-5 h-5" />}
            title="Trending unavailable"
            description={error}
            actionLabel="Retry"
            onAction={() => void loadTrending(false)}
          />
        ) : heroTracks.length === 0 ? (
          <EmptyState
            icon={<TrendingUp className="w-5 h-5" />}
            title="No tracks available in this feed right now"
            description="Try switching to Trending in India or refreshing."
          />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4">
            {heroTracks.slice(0, 18).map((song, idx) => (
              <TrendingCard
                key={`${activeTab}-${song.id}`}
                song={song}
                queue={heroTracks}
                rank={idx + 1}
              />
            ))}
          </div>
        )}
      </section>

      {!loading && !error && data && (
        <>
          {/* Section 2: Viral Hindi Songs */}
          <TrendingCardSection
            title="Viral Hindi Songs"
            tracks={data.viralHindiSongs}
            onPlayAll={(list) => setQueueAndPlay(list, 0)}
            maxItems={12}
          />

          {/* Section 3: Bollywood Trending */}
          <TrendingCardSection
            title="Bollywood Trending"
            tracks={data.bollywoodTrending || data.bollywoodReelsHits}
            onPlayAll={(list) => setQueueAndPlay(list, 0)}
            maxItems={12}
          />

          {/* Section 4: Punjabi Trending */}
          <TrendingCardSection
            title="Punjabi Trending"
            tracks={data.punjabiTrending}
            onPlayAll={(list) => setQueueAndPlay(list, 0)}
            maxItems={6}
          />

          {/* Section 5: Haryanvi Trending */}
          <TrendingCardSection
            title="Haryanvi Trending"
            tracks={data.haryanviTrending}
            onPlayAll={(list) => setQueueAndPlay(list, 0)}
            maxItems={6}
          />

          {/* Section 6: Rising Fast */}
          <TrendingCardSection
            title="Rising Fast"
            tracks={data.risingFast}
            onPlayAll={(list) => setQueueAndPlay(list, 0)}
            maxItems={12}
          />

          {/* Section 7: Trending This Week */}
          {(data.trendingThisWeek || data.viralThisWeek).length > 0 && (
            <section className="space-y-3">
              <div className="flex items-end justify-between">
                <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white tracking-tight">
                  Trending This Week
                </h2>
                <button
                  type="button"
                  onClick={() => setQueueAndPlay(data.trendingThisWeek || data.viralThisWeek, 0)}
                  className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A] transition-colors"
                >
                  Queue all
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
                {(data.trendingThisWeek || data.viralThisWeek).slice(0, 14).map((song, idx) => (
                  <TrackRow
                    key={`weekly-${song.id}`}
                    song={song}
                    queue={data.trendingThisWeek || data.viralThisWeek}
                    index={idx}
                    showIndex
                    hideProvider
                    subtitleExtra={song.language || song.genre}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {loading && <TrackRowSkeleton count={6} />}
    </div>
  );
}
