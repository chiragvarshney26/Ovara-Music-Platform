import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Disc3, Plus, Search } from "lucide-react";
import { FEATURED_PLAYLISTS } from "../../utils/catalog";
import { useAuth } from "../../context/AuthContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import { musicService } from "../../services/musicService";
import { PlaylistCard } from "../../components/music/PlaylistCard";
import { Artwork } from "../../components/common/Artwork";
import type { MovieSoundtrackSummaryCard } from "../../types/music";

const LANGUAGES = ["All", "Hindi", "Punjabi", "Tamil", "Telugu", "Haryanvi"];

export function PlaylistsPage() {
  const navigate = useNavigate();
  const { isAuthenticated, needsEmailVerification } = useAuth();
  const { userPlaylists, createPlaylist } = useLibrary();
  const { showToast } = useToast();
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");

  const [soundtracks, setSoundtracks] = useState<MovieSoundtrackSummaryCard[]>([]);
  const [soundtrackTotal, setSoundtrackTotal] = useState(0);
  const [soundtrackLang, setSoundtrackLang] = useState("All");
  const [soundtrackQuery, setSoundtrackQuery] = useState("");
  const [loadingSoundtracks, setLoadingSoundtracks] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoadingSoundtracks(true);
    musicService
      .getMovieSoundtracks({
        q: soundtrackQuery.trim() || undefined,
        language: soundtrackLang === "All" ? undefined : soundtrackLang,
        sort: "most_listened",
        limit: 36,
      })
      .then((res) => {
        if (cancelled) return;
        setSoundtracks(res.collections || []);
        setSoundtrackTotal(res.total || 0);
      })
      .catch(() => {
        if (!cancelled) setSoundtracks([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSoundtracks(false);
      });
    return () => {
      cancelled = true;
    };
  }, [soundtrackLang, soundtrackQuery]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated || needsEmailVerification) {
      navigate("/login?redirect=/playlists");
      return;
    }
    if (!title.trim()) return;
    const pl = createPlaylist(title.trim(), subtitle.trim());
    showToast(`Created "${pl.title}"`, "success");
    setTitle("");
    setSubtitle("");
    setShowForm(false);
  };

  return (
    <div className="space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#111111] dark:text-white tracking-tight">Playlists</h1>
          <p className="text-sm text-[#666666] dark:text-[#A1A1A1] mt-1">
            Curated OVARA mixes, official movie soundtracks, and your personal collections.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!isAuthenticated || needsEmailVerification) {
              navigate("/login?redirect=/playlists");
              return;
            }
            setShowForm((prev) => !prev);
          }}
          className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>New Playlist</span>
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.1] p-5 space-y-4 max-w-lg shadow-xs dark:shadow-none"
        >
          <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Create a playlist</h2>
          <div className="space-y-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Playlist title"
              required
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#F4F4F4] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/70 focus:outline-none focus:border-[#FF253A]"
            />
            <input
              type="text"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="Short description (optional)"
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#F4F4F4] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/70 focus:outline-none focus:border-[#FF253A]"
            />
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="submit"
              disabled={!title.trim()}
              className="px-5 min-h-[42px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] disabled:opacity-40 text-white text-sm font-semibold"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 min-h-[42px] rounded-xl text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white text-sm font-medium"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {userPlaylists.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Your Playlists</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {userPlaylists.map((pl) => (
              <PlaylistCard key={pl.id} playlist={pl} />
            ))}
          </div>
        </section>
      )}

      <section className="space-y-4">
        <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Popular Collections</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
          {FEATURED_PLAYLISTS.map((pl) => (
            <PlaylistCard key={pl.id} playlist={pl} />
          ))}
        </div>
      </section>

      <section id="soundtracks" className="space-y-5 pt-4 border-t border-black/[0.08] dark:border-white/[0.08]">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#666666] dark:text-[#A1A1A1]">
              <Disc3 className="w-3.5 h-3.5 text-[#111111] dark:text-white" />
              <span>Cinema OST Directory</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-[#111111] dark:text-white tracking-tight">
              Movie Soundtracks
            </h2>
            <p className="text-xs sm:text-sm text-[#666666] dark:text-[#A1A1A1]">
              {soundtrackTotal > 0
                ? `${soundtrackTotal} verified movie soundtrack collections with 2+ songs.`
                : "Verified film soundtracks across Indian cinema."}
            </p>
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-[#777777] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={soundtrackQuery}
              onChange={(e) => setSoundtrackQuery(e.target.value)}
              placeholder="Search movie or composer..."
              aria-label="Search movie soundtracks"
              className="w-full min-h-[42px] pl-10 pr-4 rounded-xl bg-white dark:bg-[#141414] border border-black/[0.1] dark:border-white/[0.1] text-sm text-[#111111] dark:text-white placeholder:text-[#777777] focus:outline-none focus:border-black/30 dark:focus:border-white/30 shadow-xs dark:shadow-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {LANGUAGES.map((lang) => {
            const active = soundtrackLang === lang;
            return (
              <button
                key={lang}
                type="button"
                onClick={() => setSoundtrackLang(lang)}
                className={`px-3.5 min-h-[34px] rounded-lg text-xs font-medium transition-colors border ${
                  active
                    ? "bg-[#111111] text-white border-[#111111] dark:bg-white dark:text-[#111111] dark:border-white"
                    : "bg-white dark:bg-[#121212] text-[#666666] dark:text-[#A1A1A1] border-black/[0.09] dark:border-white/[0.08] hover:text-[#111111] dark:hover:text-white hover:border-black/[0.2] dark:hover:border-white/[0.2]"
                }`}
              >
                {lang}
              </button>
            );
          })}
        </div>

        {loadingSoundtracks ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="rounded-2xl p-2.5 bg-white dark:bg-[#121212] border border-black/[0.07] dark:border-white/[0.05]">
                <div className="aspect-square rounded-xl bg-black/[0.06] dark:bg-white/[0.05] animate-pulse mb-3" />
                <div className="h-4 w-3/4 rounded bg-black/[0.07] dark:bg-white/[0.06] animate-pulse mb-1.5" />
                <div className="h-3 w-1/2 rounded bg-black/[0.05] dark:bg-white/[0.04] animate-pulse" />
              </div>
            ))}
          </div>
        ) : soundtracks.length === 0 ? (
          <p className="text-sm text-[#666666] dark:text-[#999999] py-6">No matching movie soundtracks found.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-4">
            {soundtracks.map((col) => (
              <Link
                key={col.slug}
                to={`/playlists/${col.slug}`}
                className="group flex flex-col rounded-2xl p-2.5 bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.07] dark:border-white/[0.05] hover:border-black/[0.14] dark:hover:border-white/[0.12] transition-all duration-200 hover:-translate-y-0.5 shadow-xs dark:shadow-none"
              >
                <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#EAEAEA] dark:bg-[#191919] mb-3">
                  <Artwork
                    src={col.coverUrl}
                    alt={col.movieTitle}
                    label={col.movieTitle}
                    displayWidth={240}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                  />
                </div>
                <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{col.movieTitle}</p>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5 tabular-nums">
                  {col.songCount} songs{col.releaseYear ? ` · ${col.releaseYear}` : ""}
                </p>
                <p className="text-[11px] text-[#777777] truncate mt-0.5">
                  {col.musicDirectors.length > 0 ? col.musicDirectors[0] : col.language}
                </p>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
