import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Play, Shuffle } from "lucide-react";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { bhaktiService } from "../../services/bhaktiService";
import type { BhaktiCategory } from "../../types/bhakti";
import type { Song } from "../../types/music";
import { Artwork } from "../../components/common/Artwork";
import { BhaktiSubNav, BhaktiTrackRow } from "./BhaktiSubNav";

export function BhaktiCategoryPage() {
  const { slug = "krishna-bhajans" } = useParams<{ slug: string }>();
  const { setQueueAndPlay } = useAudioPlayer();

  const [category, setCategory] = useState<BhaktiCategory | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [language, setLanguage] = useState("all");
  const [sort, setSort] = useState("popular");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setPage(1);
  }, [slug, language, sort]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    bhaktiService
      .getCategoryDetail(slug, {
        language: language === "all" ? undefined : language,
        sort,
        page,
        limit: 30,
      })
      .then((res) => {
        if (!active) return;
        setCategory(res.category);
        setSongs((prev) => (page === 1 ? res.songs : [...prev, ...res.songs]));
        setTotal(res.total);
        setHasMore(res.hasMore);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, language, sort, page]);

  const shufflePlay = () => {
    if (songs.length === 0) return;
    const shuffled = [...songs].sort(() => Math.random() - 0.5);
    setQueueAndPlay(shuffled, 0);
  };

  return (
    <div className="space-y-7 pb-8">
      <BhaktiSubNav currentLabel={category?.title || "Sacred Collection"} />

      <Link
        to="/playlists/bhajan-collection"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#666666] hover:text-[#111111] dark:text-[#B9A78E] dark:hover:text-[#FFF4E0] transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Bhajan Collection</span>
      </Link>

      {category && (
        <section className="flex flex-col sm:flex-row items-start sm:items-end gap-6 p-6 rounded-3xl bg-gradient-to-br from-[#FFF7ED] via-white to-[#FAFAFA] dark:from-[#2B0B12]/70 dark:via-[#150E0A] dark:to-[#0D0A08] border border-black/[0.08] dark:border-[#F5B942]/20 shadow-md dark:shadow-none">
          <div className="w-32 h-32 sm:w-40 sm:h-40 rounded-2xl overflow-hidden bg-[#ECEAE6] dark:bg-[#1D1510] border border-[#D97706]/25 dark:border-[#F5B942]/25 shrink-0">
            <Artwork src={category.coverImage} alt={category.title} className="w-full h-full" />
          </div>
          <div className="space-y-3 flex-1 min-w-0">
            <p className="text-xs font-semibold text-[#B45309] dark:text-[#F5B942]">
              {category.deityFocus} · Sacred Collection
            </p>
            <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#111111] dark:text-[#FFF4E0]">
              {category.title}
            </h1>
            <p className="text-sm text-[#4A4A4A] dark:text-[#D6C5AF] max-w-2xl leading-relaxed">{category.subtitle}</p>
            <p className="text-xs text-[#666666] dark:text-[#B9A78E] tabular-nums">
              {total.toLocaleString()} bhajans
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={songs.length === 0}
                onClick={() => setQueueAndPlay(songs, 0)}
                className="inline-flex items-center gap-2 px-5 h-10 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white dark:bg-[#FF7A18] dark:hover:bg-[#E86510] disabled:opacity-40 dark:text-[#0B0705] text-sm font-bold transition-colors"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Play All</span>
              </button>
              <button
                type="button"
                disabled={songs.length === 0}
                onClick={shufflePlay}
                className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] disabled:opacity-40 dark:text-[#FFF4E0] text-sm font-medium transition-colors"
              >
                <Shuffle className="w-4 h-4 text-[#B45309] dark:text-[#F5B942]" />
                <span>Shuffle</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {["all", "Hindi", "Sanskrit", "Braj", "Awadhi"].map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => setLanguage(lang)}
              className={`px-3.5 h-9 rounded-xl text-xs font-medium transition-colors ${
                language === lang
                  ? "bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#0B0705] font-semibold"
                  : "bg-white text-[#4A4A4A] hover:text-[#111111] border border-black/[0.09] dark:bg-[#150F0B] dark:text-[#C8B8A2] dark:hover:text-[#FFF4E0] dark:border-white/[0.06] shadow-xs dark:shadow-none"
              }`}
            >
              {lang === "all" ? "All Languages" : lang}
            </button>
          ))}
        </div>

        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          aria-label="Sort devotional songs"
          className="h-9 px-3 rounded-xl bg-white dark:bg-[#150F0B] border border-black/[0.1] dark:border-[#F5B942]/20 text-xs text-[#111111] dark:text-[#FFF4E0] focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
        >
          <option value="popular">Sort: Popular</option>
          <option value="newest">Sort: Newest</option>
          <option value="title">Sort: Title (A–Z)</option>
          <option value="duration">Sort: Longest</option>
        </select>
      </div>

      {loading && page === 1 ? (
        <div className="space-y-2 animate-pulse">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-16 rounded-2xl bg-black/[0.05] dark:bg-white/[0.04]" />
          ))}
        </div>
      ) : songs.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#140E0A] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none p-8 text-center">
          <p className="text-sm text-[#111111] dark:text-[#FFF4E0] font-medium">No devotional tracks matched this filter.</p>
          <button
            type="button"
            onClick={() => setLanguage("all")}
            className="mt-3 px-4 h-9 rounded-xl bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#0B0705] text-xs font-bold"
          >
            Reset Language Filter
          </button>
        </div>
      ) : (
        <div className="space-y-1">
          {songs.map((song, idx) => (
            <BhaktiTrackRow key={song.id} song={song} index={idx} queue={songs} />
          ))}
        </div>
      )}

      {hasMore && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => setPage((p) => p + 1)}
            className="px-6 h-11 rounded-2xl bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#D97706]/35 text-[#9A3412] dark:bg-[#3B0B14]/70 dark:hover:bg-[#5C1420] dark:border-[#F5B942]/30 text-sm font-semibold dark:text-[#FFF4E0] transition-colors"
          >
            {loading ? "Loading..." : `Load More Bhajans (${songs.length} of ${total})`}
          </button>
        </div>
      )}
    </div>
  );
}
