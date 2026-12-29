import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { bhaktiService } from "../../services/bhaktiService";
import type { BhaktiArtist } from "../../types/bhakti";
import type { Song } from "../../types/music";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { BhaktiSubNav, BhaktiTrackRow } from "./BhaktiSubNav";

const DEITY_FILTERS = [
  { id: "", label: "All Deities" },
  { id: "krishna", label: "Krishna" },
  { id: "radha-krishna", label: "Radha Krishna" },
  { id: "ram", label: "Shri Ram" },
  { id: "shiv", label: "Mahadev" },
  { id: "hanuman", label: "Hanuman" },
  { id: "durga", label: "Mata Rani" },
  { id: "ganesh", label: "Ganesh" },
  { id: "vishnu", label: "Vishnu" },
  { id: "sai-baba", label: "Sai Baba" },
  { id: "shyam-baba", label: "Khatu Shyam" },
];

export function BhaktiSearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQ = searchParams.get("q") || "";

  const [query, setQuery] = useState(initialQ);
  const [deity, setDeity] = useState("");
  const [language, setLanguage] = useState("all");
  const [sort, setSort] = useState("popular");
  const [page, setPage] = useState(1);

  const [songs, setSongs] = useState<Song[]>([]);
  const [artists, setArtists] = useState<BhaktiArtist[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const paramQ = searchParams.get("q") || "";
    setQuery(paramQ);
  }, [searchParams]);

  useEffect(() => {
    setPage(1);
  }, [query, deity, language, sort]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      bhaktiService
        .search({
          q: query.trim() || undefined,
          deity: deity || undefined,
          language: language === "all" ? undefined : language,
          sort,
          page,
          limit: 30,
        })
        .then((res) => {
          if (!active) return;
          setSongs((prev) => (page === 1 ? res.songs : [...prev, ...res.songs]));
          if (page === 1) setArtists(res.artists || []);
          setTotal(res.total);
          setHasMore(res.hasMore);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, deity, language, sort, page]);

  return (
    <div className="space-y-7 pb-8">
      <BhaktiSubNav activeSearchQuery={query} currentLabel="Search" />

      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-[#FFF4E0]">
              Search Bhajans & Singers
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              aria-label="Filter by language"
              className="h-10 px-3 rounded-xl bg-white dark:bg-[#150F0B] border border-black/[0.1] dark:border-[#F5B942]/20 text-xs text-[#111111] dark:text-[#FFF4E0] focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
            >
              <option value="all">All Languages</option>
              <option value="Hindi">Hindi</option>
              <option value="Sanskrit">Sanskrit</option>
              <option value="Braj">Braj</option>
              <option value="Awadhi">Awadhi</option>
            </select>

            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort results"
              className="h-10 px-3 rounded-xl bg-white dark:bg-[#150F0B] border border-black/[0.1] dark:border-[#F5B942]/20 text-xs text-[#111111] dark:text-[#FFF4E0] focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
            >
              <option value="popular">Popular</option>
              <option value="newest">Newest</option>
              <option value="title">Title (A–Z)</option>
              <option value="duration">Longest</option>
            </select>
          </div>
        </div>

        <div className="relative">
          <Search className="w-5 h-5 text-[#B45309] dark:text-[#F5B942] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              const val = e.target.value;
              setQuery(val);
              setSearchParams(val.trim() ? { q: val } : {}, { replace: true });
            }}
            placeholder="Search Krishna, Hanuman Chalisa, Indresh Upadhyay, Shiv Tandav, Bhagavad Gita..."
            aria-label="Search devotional catalog"
            className="w-full h-12 pl-12 pr-4 rounded-2xl bg-white dark:bg-[#150F0B] border border-black/[0.1] dark:border-[#F5B942]/25 text-sm text-[#111111] dark:text-[#FFF4E0] placeholder:text-[#666666]/70 dark:placeholder:text-[#A1907A] shadow-xs dark:shadow-none focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {DEITY_FILTERS.map((df) => (
            <button
              key={df.id || "all"}
              type="button"
              onClick={() => setDeity(df.id)}
              className={`px-3.5 h-8 rounded-xl text-xs font-medium transition-colors ${
                deity === df.id
                  ? "bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#0B0705] font-semibold"
                  : "bg-white text-[#4A4A4A] hover:text-[#111111] border border-black/[0.09] dark:bg-[#150F0B] dark:text-[#C8B8A2] dark:hover:text-[#FFF4E0] dark:border-white/[0.06] shadow-xs dark:shadow-none"
              }`}
            >
              {df.label}
            </button>
          ))}
        </div>
      </div>

      {/* Matching Devotional Artists */}
      {query.trim() && artists.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-[#111111] dark:text-[#FFF4E0]">Matching Artists</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {artists.slice(0, 6).map((a) => (
              <Link
                key={a.slug}
                to={`/playlists/bhajan-collection/singer/${a.slug}`}
                className="group flex items-center gap-3 p-2.5 rounded-2xl bg-white hover:bg-[#FFF9F2] dark:bg-[#140E0A] dark:hover:bg-[#1E140D] border border-black/[0.08] hover:border-[#D97706]/40 dark:border-white/[0.06] dark:hover:border-[#F5B942]/30 shadow-xs dark:shadow-none transition-colors"
              >
                <ArtistAvatar
                  src={a.profileImage || a.imageUrl}
                  alt={a.name}
                  cropPosition={a.cropPosition}
                  imageVerificationStatus={a.imageVerificationStatus}
                  variant="bhakti"
                  className="w-11 h-11 rounded-full shrink-0 ring-1 ring-black/[0.1] dark:ring-white/[0.1] group-hover:ring-[#D97706]/50 dark:group-hover:ring-[#F5B942]/45 transition-all duration-200"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#111111] dark:text-[#FFF4E0] truncate">{a.name}</p>
                  <p className="text-[11px] text-[#666666] dark:text-[#B9A78E] truncate">{a.trackCount} bhajans</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Results */}
      <section className="space-y-3">
        <p className="text-xs text-[#666666] dark:text-[#B9A78E] tabular-nums">
          {total.toLocaleString()} bhajans
        </p>

        {loading && page === 1 ? (
          <div className="space-y-2 animate-pulse">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-16 rounded-2xl bg-black/[0.05] dark:bg-white/[0.04]" />
            ))}
          </div>
        ) : songs.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#140E0A] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none p-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#111111] dark:text-[#FFF4E0]">No devotional recordings matched.</p>
            <p className="text-xs text-[#666666] dark:text-[#A1907A]">Try clearing a deity or language filter.</p>
          </div>
        ) : (
          <div className="space-y-1">
            {songs.map((song, idx) => (
              <BhaktiTrackRow key={song.id} song={song} index={idx} queue={songs} />
            ))}
          </div>
        )}

        {hasMore && (
          <div className="flex justify-center pt-3">
            <button
              type="button"
              disabled={loading}
              onClick={() => setPage((p) => p + 1)}
              className="px-6 h-11 rounded-2xl bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#D97706]/35 text-[#9A3412] dark:bg-[#3B0B14]/70 dark:hover:bg-[#5C1420] dark:border-[#F5B942]/30 text-sm font-semibold dark:text-[#FFF4E0] transition-colors"
            >
              {loading ? "Loading..." : `Load More (${songs.length} of ${total})`}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
