import { memo, useCallback, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight, Loader2, Play } from "lucide-react";
import { Artwork } from "../common/Artwork";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useToast } from "../../context/ToastContext";
import { playlistService } from "../../services/playlistService";
import { musicService } from "../../services/musicService";
import type { MostListenedPlaylistsHomeBlock, MovieSoundtrackSummaryCard } from "../../types/music";

interface MostListenedPlaylistsSectionProps {
  data?: MostListenedPlaylistsHomeBlock;
}

export const MostListenedPlaylistsSection = memo(function MostListenedPlaylistsSection({
  data,
}: MostListenedPlaylistsSectionProps) {
  const { setQueueAndPlay } = useAudioPlayer();
  const { showToast } = useToast();
  const [loadingSlug, setLoadingSlug] = useState<string | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);

  const cards = useMemo<MovieSoundtrackSummaryCard[]>(() => {
    if (!data) return [];
    if (Array.isArray(data.items) && data.items.length > 0) return data.items;
    return [
      ...(data.featured ? [data.featured] : []),
      ...(data.supporting || []),
      ...(data.collections || []),
    ];
  }, [data]);

  const handlePlayCollection = useCallback(
    async (e: React.MouseEvent, card: MovieSoundtrackSummaryCard) => {
      e.preventDefault();
      e.stopPropagation();
      if (loadingSlug) return;
      setLoadingSlug(card.slug);
      try {
        const res = await playlistService.getCuratedPlaylist(card.slug, 1, 100);
        if (res.songs.length > 0) {
          setQueueAndPlay(res.songs, 0);
          void musicService.recordSoundtrackListen({
            slug: card.slug,
            songId: res.songs[0].id,
            album: card.movieTitle,
            title: res.songs[0].title,
            durationSec: 30,
          });
          showToast(`Playing ${card.movieTitle}`, "success");
        } else {
          showToast(`No playable tracks found in ${card.movieTitle}`, "default");
        }
      } catch {
        showToast(`Unable to start ${card.movieTitle}`, "error");
      } finally {
        setLoadingSlug(null);
      }
    },
    [loadingSlug, setQueueAndPlay, showToast]
  );

  const scrollRail = useCallback((dir: "left" | "right") => {
    const el = railRef.current;
    if (!el) return;
    const distance = Math.max(220, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: dir === "left" ? -distance : distance, behavior: "smooth" });
  }, []);

  if (!data || cards.length === 0) return null;

  return (
    <section
      aria-label="Most Listened Playlists"
      className="relative -mx-4 sm:mx-0 rounded-none sm:rounded-2xl bg-white dark:bg-[#F5F5F2] text-[#111111] px-4 py-5 sm:px-6 sm:py-6 border-y sm:border border-black/[0.09] shadow-[0_8px_28px_rgba(0,0,0,0.04)] dark:shadow-none overflow-hidden"
    >
      {/* Compact Header */}
      <div className="flex items-end justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h2 className="font-display text-lg sm:text-xl font-extrabold tracking-[-0.02em] leading-tight text-[#111111]">
            {data.title}
          </h2>
          <p className="text-xs text-[#666666] truncate mt-0.5">
            {data.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              aria-label="Scroll soundtracks left"
              onClick={() => scrollRail("left")}
              className="w-7 h-7 rounded-full bg-[#F5F5F5] dark:bg-white border border-black/[0.1] hover:border-black/[0.3] text-[#111111] flex items-center justify-center transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Scroll soundtracks right"
              onClick={() => scrollRail("right")}
              className="w-7 h-7 rounded-full bg-[#F5F5F5] dark:bg-white border border-black/[0.1] hover:border-black/[0.3] text-[#111111] flex items-center justify-center transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <Link
            to="/playlists#soundtracks"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#111111] hover:opacity-65 whitespace-nowrap transition-opacity"
          >
            <span>View All</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Compact Horizontal Poster Rail — consistent card proportions */}
      <div
        ref={railRef}
        className="flex gap-3 sm:gap-3.5 overflow-x-auto no-scrollbar pb-1 snap-x snap-mandatory"
      >
        {cards.map((card) => (
          <div
            key={card.slug}
            className="group relative snap-start flex flex-col w-[138px] sm:w-[158px] lg:w-[168px] shrink-0 rounded-xl bg-[#FAFAFA] dark:bg-[#FFFFFF] border border-black/[0.08] p-2 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:shadow-[0_10px_22px_rgba(0,0,0,0.09)] hover:-translate-y-0.5 transition-[transform,box-shadow,border-color] duration-200 ease-out"
          >
            <Link
              to={`/playlists/${card.slug}`}
              aria-label={`Open ${card.movieTitle}`}
              className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF1738]"
            />
            <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-[#EAEAE5] mb-2">
              <Artwork
                src={card.coverUrl}
                alt={card.movieTitle}
                label={card.movieTitle}
                displayWidth={240}
                className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
              />
              <button
                type="button"
                aria-label={`Play ${card.movieTitle} soundtrack`}
                onClick={(e) => handlePlayCollection(e, card)}
                disabled={loadingSlug === card.slug}
                className="absolute right-2 bottom-2 z-20 w-8 h-8 rounded-full bg-[#111111] hover:bg-[#2A2A2A] text-white flex items-center justify-center shadow-md sm:opacity-0 sm:translate-y-1 sm:group-hover:opacity-100 sm:group-hover:translate-y-0 transition-all duration-200 disabled:opacity-70"
              >
                {loadingSlug === card.slug ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                )}
              </button>
            </div>

            <div className="relative z-10 pointer-events-none px-0.5 min-w-0">
              <p className="font-display text-[13px] font-bold text-[#111111] truncate leading-snug">
                {card.movieTitle}
              </p>
              <p className="text-[11px] text-[#666666] truncate mt-0.5 tabular-nums">
                {card.releaseYear ? `${card.releaseYear} · ` : ""}
                {card.songCount} {card.songCount === 1 ? "song" : "songs"}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
});
