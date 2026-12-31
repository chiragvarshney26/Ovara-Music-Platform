import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Loader2, Radio } from "lucide-react";
import { ArtistAvatar } from "../common/ArtistAvatar";
import type { HomeArtistItem } from "../../types/music";
import { toRenderableText } from "../../utils/errorUtils";

interface TopArtistsSectionProps {
  artists: HomeArtistItem[];
  isPersonalized: boolean;
  loadingRadioArtist: string | null;
  onStartRadio: (artistName: string) => void;
}

export const TopArtistsSection = memo(function TopArtistsSection({
  artists,
  isPersonalized,
  loadingRadioArtist,
  onStartRadio,
}: TopArtistsSectionProps) {
  if (artists.length === 0) return null;

  const topFive = artists.slice(0, 5);

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-white tracking-tight">
            Your Top Artists
          </h2>
          <p className="text-xs sm:text-sm text-[#666666] dark:text-[#999999] mt-0.5">
            {isPersonalized
              ? "Ranked from your recent plays and favourites. Launch instant radio on any voice."
              : "Voices shaping today's Indian music landscape. Tap Start Radio to spin their sound."}
          </p>
        </div>
        <Link
          to="/artists"
          className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-[#666666] dark:text-[#999999] hover:text-[#FF1738] whitespace-nowrap shrink-0 transition-colors"
        >
          <span>All artists</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 sm:gap-4">
        {topFive.map((artist, idx) => {
          const isBusy = loadingRadioArtist === artist.name;
          return (
            <div
              key={artist.id}
              className="ovara-tilt-card group relative flex flex-col items-center text-center p-4 rounded-2xl bg-white dark:bg-[#111111] hover:bg-[#FAFAFA] dark:hover:bg-[#171717] border border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.15] dark:hover:border-white/[0.14] shadow-xs dark:shadow-none transition-colors"
            >
              <span className="absolute top-3 left-3 text-[11px] font-semibold tabular-nums text-[#666666] dark:text-[#999999]">
                0{idx + 1}
              </span>

              <Link
                to={`/search?q=${encodeURIComponent(artist.name)}`}
                className="block rounded-full focus:outline-none"
                aria-label={`Explore ${artist.name}`}
              >
                <ArtistAvatar
                  src={artist.profileImage || artist.coverUrl}
                  alt={artist.name}
                  cropPosition={artist.cropPosition}
                  imageVerificationStatus={artist.imageVerificationStatus}
                  variant={artist.isBhakti ? "bhakti" : "default"}
                  priority={idx < 3}
                  displayWidth={180}
                  className="w-24 h-24 sm:w-28 sm:h-28 rounded-full border border-black/[0.08] dark:border-white/[0.1] group-hover:border-[#FF1738]/55 transition-colors shadow-[0_10px_22px_rgba(0,0,0,0.12)] dark:shadow-[0_12px_28px_rgba(0,0,0,0.55)]"
                />
              </Link>

              <div className="w-full min-w-0 mt-3.5 space-y-1">
                <Link
                  to={`/search?q=${encodeURIComponent(artist.name)}`}
                  className="block text-sm sm:text-[15px] font-semibold text-[#111111] dark:text-white hover:text-[#FF1738] truncate transition-colors"
                >
                  {artist.name}
                </Link>
                <p className="text-xs text-[#666666] dark:text-[#999999] truncate">{toRenderableText(artist.reason)}</p>
              </div>

              <button
                type="button"
                onClick={() => onStartRadio(artist.name)}
                disabled={isBusy}
                className="mt-3.5 w-full inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-black/[0.05] dark:bg-white/[0.06] hover:bg-[#FF1738] text-[#111111] dark:text-white hover:text-white text-[11px] font-semibold tracking-[0.08em] uppercase transition-colors disabled:opacity-60"
              >
                {isBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Radio className="w-3.5 h-3.5" />
                )}
                <span>{isBusy ? "Tuning..." : "Start Radio"}</span>
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
});
