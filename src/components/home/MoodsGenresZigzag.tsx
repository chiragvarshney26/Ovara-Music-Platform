import { memo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Loader2, Play } from "lucide-react";
import { Artwork } from "../common/Artwork";
import type { HomeMoodGenreItem } from "../../types/music";

interface MoodsGenresZigzagProps {
  items: HomeMoodGenreItem[];
  onQuickPlayMood: (mood: HomeMoodGenreItem) => Promise<void> | void;
}

const SPAN_CLASSES: Record<HomeMoodGenreItem["size"], string> = {
  wide: "col-span-2 md:col-span-3 lg:col-span-5 min-h-[126px] sm:min-h-[144px]",
  tall: "col-span-1 md:col-span-3 lg:col-span-4 min-h-[146px] sm:min-h-[164px]",
  narrow: "col-span-1 md:col-span-2 lg:col-span-3 min-h-[126px] sm:min-h-[136px]",
};

const THEME_CLASSES: Record<HomeMoodGenreItem["theme"], string> = {
  black: "bg-[#141414] dark:bg-[#121212] text-white border-black/10 dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/[0.2]",
  white: "bg-[#FFFFFF] text-[#080808] border-black/[0.1] dark:border-white hover:bg-[#FAFAFA] dark:hover:bg-[#F3F3F3] shadow-xs dark:shadow-none",
  crimson: "bg-[#FF1738] text-white border-[#FF1738] hover:bg-[#E61230]",
};

export const MoodsGenresZigzag = memo(function MoodsGenresZigzag({
  items,
  onQuickPlayMood,
}: MoodsGenresZigzagProps) {
  const [expanded, setExpanded] = useState(false);
  const [playingMoodId, setPlayingMoodId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const visibleItems = expanded ? items : items.slice(0, 12);
  const hasMore = items.length > 12;

  const handlePlay = async (e: React.MouseEvent, item: HomeMoodGenreItem) => {
    e.preventDefault();
    e.stopPropagation();
    setPlayingMoodId(item.id);
    try {
      await onQuickPlayMood(item);
    } finally {
      setPlayingMoodId(null);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-white tracking-tight">
            Moods &amp; Genres
          </h2>
          <p className="text-xs sm:text-sm text-[#666666] dark:text-[#999999] mt-0.5">
            Tap a mood to open its mix, or hit play to jump straight in.
          </p>
        </div>
        {hasMore && (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="text-xs sm:text-sm font-medium text-[#666666] dark:text-[#999999] hover:text-[#FF1738] whitespace-nowrap shrink-0 transition-colors"
          >
            {expanded ? "Show fewer" : `Show all (${items.length})`}
          </button>
        )}
      </div>

      {/* Asymmetric Zigzag Architectural Grid */}
      <div className="ovara-perspective grid grid-cols-2 md:grid-cols-6 lg:grid-cols-12 gap-3 sm:gap-3.5 items-stretch">
        {visibleItems.map((item, idx) => {
          const isWhite = item.theme === "white";
          const isCrimson = item.theme === "crimson";
          const isBusy = playingMoodId === item.id;
          // Zigzag offset for architectural cadence on larger viewports
          const offsetClass =
            idx % 4 === 1
              ? "lg:translate-y-2"
              : idx % 4 === 3
              ? "lg:-translate-y-1.5"
              : "";

          return (
            <div
              key={item.id}
              className={`flex min-w-0 ${SPAN_CLASSES[item.size]} ${offsetClass}`}
            >
              <div
                className={`ovara-tilt-card group relative w-full min-w-0 overflow-hidden rounded-2xl border p-4 sm:p-5 flex flex-col justify-between transition-colors ${THEME_CLASSES[item.theme]}`}
              >
                <Link
                  to={item.targetUrl}
                  aria-label={`Open ${item.label} mix`}
                  className="absolute inset-0 z-10 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF1738]"
                />

                {/* Subtle angled cover art watermark on Black/Crimson surfaces */}
                {item.coverUrl && !isWhite && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-4 -bottom-4 w-28 h-28 sm:w-32 sm:h-32 rounded-xl overflow-hidden rotate-[12deg] opacity-20 group-hover:opacity-35 transition-opacity duration-300"
                  >
                    <Artwork src={item.coverUrl} alt="" className="w-full h-full" />
                  </div>
                )}

                <div className="relative z-20 pointer-events-none flex items-start justify-between gap-2 min-w-0">
                  <span
                    className={`text-[11px] font-semibold uppercase tracking-[0.12em] tabular-nums truncate ${
                      isWhite
                        ? "text-[#080808]/60"
                        : isCrimson
                        ? "text-white/80"
                        : "text-[#999999]"
                    }`}
                  >
                    {item.trackCount} tracks
                  </span>

                  <button
                    type="button"
                    onClick={(e) => handlePlay(e, item)}
                    aria-label={`Play ${item.label} mix`}
                    className={`pointer-events-auto relative z-20 w-8 h-8 rounded-full flex items-center justify-center transition-transform duration-200 hover:scale-105 shrink-0 ${
                      isWhite
                        ? "bg-[#080808] text-white"
                        : isCrimson
                        ? "bg-white text-[#FF1738]"
                        : "bg-white/[0.1] hover:bg-[#FF1738] text-white"
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    )}
                  </button>
                </div>

                <div className="relative z-10 pointer-events-none pt-4 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h3 className="font-display text-lg sm:text-xl font-extrabold tracking-tight leading-none truncate">
                      {item.label}
                    </h3>
                    <ArrowUpRight className="w-4 h-4 opacity-0 group-hover:opacity-80 transition-opacity shrink-0" />
                  </div>
                  <p
                    className={`text-xs mt-1.5 line-clamp-1 ${
                      isWhite
                        ? "text-[#080808]/70"
                        : isCrimson
                        ? "text-white/85"
                        : "text-[#999999]"
                    }`}
                  >
                    {item.subtitle}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
});
