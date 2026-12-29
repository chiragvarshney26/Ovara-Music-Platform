import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Radio } from "lucide-react";
import { Artwork } from "../common/Artwork";
import type { Album } from "../../types/music";

interface DiscoverySpotlightSectionProps {
  albums: Album[];
}

export const DiscoverySpotlightSection = memo(function DiscoverySpotlightSection({
  albums,
}: DiscoverySpotlightSectionProps) {
  return (
    <section className="space-y-8">
      {albums.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-white tracking-tight">
                Albums &amp; Soundtracks
              </h2>
              <p className="text-xs sm:text-sm text-[#666666] dark:text-[#999999] mt-0.5">
                Full cinema albums and standout LPs ready to stream end-to-end.
              </p>
            </div>
            <Link
              to="/albums"
              className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-[#666666] dark:text-[#999999] hover:text-[#FF1738] whitespace-nowrap shrink-0 transition-colors"
            >
              <span>All albums</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="ovara-perspective flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
            {albums.map((album) => (
              <Link
                key={`home-alb-${album.id}`}
                to={`/albums?album=${encodeURIComponent(album.id)}`}
                className="ovara-tilt-card group flex flex-col w-[154px] sm:w-[174px] shrink-0 rounded-2xl p-2.5 bg-white dark:bg-[#111111] hover:bg-[#FAFAFA] dark:hover:bg-[#171717] border border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.14] dark:hover:border-white/[0.14] shadow-xs dark:shadow-none transition-colors"
              >
                <div className="aspect-square w-full rounded-xl overflow-hidden bg-[#EBEBEB] dark:bg-[#171717] mb-3">
                  <Artwork
                    src={album.coverUrl}
                    alt={album.title}
                    className="w-full h-full transition-transform duration-300 group-hover:scale-[1.04]"
                  />
                </div>
                <p className="text-sm font-semibold text-[#111111] dark:text-white group-hover:text-[#FF1738] truncate transition-colors">
                  {album.title}
                </p>
                <p className="text-xs text-[#666666] dark:text-[#999999] truncate mt-0.5">
                  {album.artist}
                  {album.releaseYear ? ` · ${album.releaseYear}` : ""}
                </p>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Compact AI DJ Studio Bridge */}
      <div className="rounded-2xl bg-white dark:bg-[#111111] border border-black/[0.09] dark:border-white/[0.08] shadow-xs dark:shadow-none p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#FF1738]/12 dark:bg-[#FF1738]/15 border border-[#FF1738]/25 dark:border-[#FF1738]/30 flex items-center justify-center text-[#FF1738] shrink-0">
            <Radio className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#111111] dark:text-white">
              Want a live seamless set?
            </h3>
            <p className="text-xs sm:text-sm text-[#666666] dark:text-[#999999] mt-0.5">
              Mix Bollywood, Punjabi, Retro, or Devotional flows automatically in OVARA AI DJ.
            </p>
          </div>
        </div>

        <Link
          to="/ai-dj"
          className="inline-flex items-center justify-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
        >
          <span>Open AI DJ</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </section>
  );
});
