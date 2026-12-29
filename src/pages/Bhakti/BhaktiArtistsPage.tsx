import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { bhaktiService } from "../../services/bhaktiService";
import type { BhaktiArtist } from "../../types/bhakti";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { BhaktiSubNav } from "./BhaktiSubNav";

export function BhaktiArtistsPage() {
  const [query, setQuery] = useState("");
  const [artists, setArtists] = useState<BhaktiArtist[]>([]);
  const [loading, setLoading] = useState(true);
  const [onlyMasters, setOnlyMasters] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      bhaktiService
        .getArtists(query.trim() || undefined, 140)
        .then((list) => {
          if (active) setArtists(list);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const visible = onlyMasters ? artists.filter((a) => a.isFeaturedMaster) : artists;

  return (
    <div className="space-y-7 pb-8">
      <BhaktiSubNav currentLabel="Explore Bhajan Singers" />

      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-[#FFF4E0]">
            Bhajan Singers
          </h1>
          <p className="text-sm text-[#666666] dark:text-[#B9A78E] mt-1 tabular-nums">
            {artists.length} devotional voices
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#B45309]/75 dark:text-[#F5B942]/70 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter artist or deity..."
              aria-label="Filter devotional artists"
              className="w-full h-10 pl-10 pr-3.5 rounded-xl bg-white dark:bg-[#16110D] border border-black/[0.1] dark:border-[#F5B942]/20 text-sm text-[#111111] dark:text-[#FFF4E0] placeholder:text-[#666666]/70 dark:placeholder:text-[#A1907A] focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
            />
          </div>

          <button
            type="button"
            onClick={() => setOnlyMasters((prev) => !prev)}
            className={`px-3.5 h-10 rounded-xl text-xs font-semibold transition-colors ${
              onlyMasters
                ? "bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#0B0705]"
                : "bg-white text-[#4A4A4A] hover:text-[#111111] border border-black/[0.1] dark:bg-[#150F0B] dark:text-[#C8B8A2] dark:hover:text-[#FFF4E0] dark:border-[#F5B942]/20 shadow-xs dark:shadow-none"
            }`}
          >
            {onlyMasters ? "Showing Featured Masters" : "Featured Masters (16)"}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="h-32 rounded-2xl bg-black/[0.05] dark:bg-white/[0.04]" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#140E0A] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none p-8 text-center">
          <p className="text-sm text-[#111111] dark:text-[#FFF4E0] font-medium">No devotional artists matched "{query}".</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map((artist) => (
            <Link
              key={artist.slug}
              to={`/playlists/bhajan-collection/singer/${artist.slug}`}
              className="group flex items-center gap-4 p-4 rounded-2xl bg-white hover:bg-[#FFF9F2] dark:bg-[#130E0A] dark:hover:bg-[#1E140D] border border-black/[0.08] hover:border-[#D97706]/40 dark:border-white/[0.06] dark:hover:border-[#F5B942]/35 shadow-xs dark:shadow-none transition-all"
            >
              <div className="w-20 h-20 rounded-full overflow-hidden bg-[#ECEAE6] dark:bg-[#1D1510] border border-[#D97706]/25 dark:border-[#F5B942]/25 shrink-0">
                <ArtistAvatar
                  src={artist.profileImage || artist.imageUrl}
                  alt={artist.name}
                  cropPosition={artist.cropPosition}
                  imageVerificationStatus={artist.imageVerificationStatus}
                  variant="bhakti"
                  className="w-full h-full rounded-full group-hover:scale-105 transition-transform duration-300"
                />
              </div>

              <div className="flex-1 min-w-0 space-y-1">
                <h2 className="font-display text-base font-bold text-[#111111] dark:text-[#FFF4E0] group-hover:text-[#B45309] dark:group-hover:text-[#F5B942] truncate transition-colors">
                  {artist.name}
                </h2>
                <p className="text-xs text-[#B45309] dark:text-[#F5B942]/85 truncate">{artist.role}</p>
                <p className="text-xs text-[#666666] dark:text-[#B9A78E] truncate">
                  {artist.deitySpecialty.slice(0, 2).join(", ") || artist.tradition} · {artist.trackCount}{" "}
                  bhajans
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
