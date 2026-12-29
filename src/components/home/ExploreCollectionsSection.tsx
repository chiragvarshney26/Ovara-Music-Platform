import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Play } from "lucide-react";
import { Artwork } from "../common/Artwork";
import type { HomeCollectionItem } from "../../types/music";

interface ExploreCollectionsSectionProps {
  collections: HomeCollectionItem[];
}

export const ExploreCollectionsSection = memo(function ExploreCollectionsSection({
  collections,
}: ExploreCollectionsSectionProps) {
  if (collections.length === 0) return null;

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-white tracking-tight">
            Explore Your Music
          </h2>
          <p className="text-xs sm:text-sm text-[#666666] dark:text-[#999999] mt-0.5">
            Curated collections across eras, regions, and moods.
          </p>
        </div>
        <Link
          to="/playlists"
          className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-[#666666] dark:text-[#999999] hover:text-[#FF1738] whitespace-nowrap shrink-0 transition-colors"
        >
          <span>All playlists</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      <div className="ovara-perspective flex gap-4 overflow-x-auto no-scrollbar pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
        {collections.map((col) => {
          const backCover = col.secondaryCovers[1] || col.coverUrl;
          return (
            <Link
              key={col.slug}
              to={`/playlists/${col.slug}`}
              className="ovara-tilt-card group relative flex flex-col w-[168px] sm:w-[192px] shrink-0 rounded-2xl p-3 bg-white dark:bg-[#111111] hover:bg-[#FAFAFA] dark:hover:bg-[#171717] border border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.15] dark:hover:border-white/[0.14] shadow-xs dark:shadow-none transition-colors"
            >
              {/* Layered 3D Cover Stack */}
              <div className="relative mb-3 pt-1.5 px-1">
                <div
                  aria-hidden="true"
                  className="absolute top-0 left-3 right-3 h-4 rounded-t-xl overflow-hidden bg-[#EAEAEA] dark:bg-[#1D1D1D] border border-black/[0.06] dark:border-white/[0.06] opacity-75"
                >
                  {backCover && <Artwork src={backCover} alt="" className="w-full h-full opacity-60 dark:opacity-55" />}
                </div>
                <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#EBEBEB] dark:bg-[#151515] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_10px_20px_rgba(0,0,0,0.12)] dark:shadow-[0_14px_26px_rgba(0,0,0,0.55)]">
                  <Artwork
                    src={col.coverUrl}
                    alt={col.title}
                    label={col.title}
                    fallbackVariant={col.accentStyle === "image" ? "default" : col.accentStyle}
                    className="w-full h-full transition-transform duration-300 group-hover:scale-[1.04]"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute right-2.5 bottom-2.5 w-9 h-9 rounded-full bg-[#FF1738] text-white flex items-center justify-center opacity-0 translate-y-1.5 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 shadow-lg"
                  >
                    <Play className="w-4 h-4 fill-white ml-0.5" />
                  </span>
                </div>
              </div>

              <p className="text-sm font-semibold text-[#111111] dark:text-white group-hover:text-[#FF1738] truncate transition-colors">
                {col.title}
              </p>
              <p className="text-xs text-[#666666] dark:text-[#999999] truncate mt-0.5 tabular-nums">
                {col.categoryTag} · {col.trackCount} tracks
              </p>
            </Link>
          );
        })}
      </div>
    </section>
  );
});
