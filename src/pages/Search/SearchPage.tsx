import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Clock, Disc3, ListMusic, Loader2, Search, Trash2, X } from "lucide-react";
import { musicService, type CatalogSortOption } from "../../services/musicService";
import { extractApiError } from "../../services/api";
import { useDebounce } from "../../hooks/useDebounce";
import { useLibrary } from "../../context/LibraryContext";
import { TrackRow } from "../../components/music/TrackRow";
import { Artwork } from "../../components/common/Artwork";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { TrackRowSkeleton } from "../../components/common/Skeletons";
import { EmptyState } from "../../components/common/EmptyState";
import { CATALOG_CATEGORIES } from "../../utils/catalog";
import type { Album, Artist, PlaylistMeta, Song } from "../../types/music";

const QUICK_SEARCH_TERMS = [
  "Kesariya",
  "Arijit Singh",
  "Diljit Dosanjh",
  "The Weeknd",
  "केसरिया",
  "Krishna Bhajan",
  "Tum Hi Ho",
  "AP Dhillon",
];

const LANGUAGE_OPTIONS = [
  { id: "all", label: "All languages" },
  { id: "Hindi", label: "Hindi" },
  { id: "Punjabi", label: "Punjabi" },
  { id: "English", label: "English" },
  { id: "Devotional", label: "Devotional" },
  { id: "Instrumental", label: "Instrumental" },
];

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { searchHistory, addSearchHistory, clearSearchHistory } = useLibrary();

  const [query, setQuery] = useState(searchParams.get("q") || "");
  const [genreFilter, setGenreFilter] = useState(searchParams.get("genre") || "");
  const [languageFilter, setLanguageFilter] = useState(searchParams.get("language") || "all");
  const [artistFilter, setArtistFilter] = useState(searchParams.get("artist") || "");
  const [sortBy, setSortBy] = useState<CatalogSortOption>("popular");
  const [playableOnly, setPlayableOnly] = useState(false);
  const debouncedQuery = useDebounce(query, 220);

  const [songs, setSongs] = useState<Song[]>([]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [artists, setArtists] = useState<Artist[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistMeta[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"all" | "songs" | "albums" | "artists" | "playlists">("all");

  const hasFilters = Boolean(
    debouncedQuery.trim() || genreFilter || artistFilter || (languageFilter && languageFilter !== "all")
  );

  useEffect(() => {
    const nextParams: Record<string, string> = {};
    if (debouncedQuery.trim()) nextParams.q = debouncedQuery.trim();
    if (genreFilter) nextParams.genre = genreFilter;
    if (languageFilter && languageFilter !== "all") nextParams.language = languageFilter;
    if (artistFilter) nextParams.artist = artistFilter;
    setSearchParams(nextParams, { replace: true });

    if (!hasFilters) {
      setSongs([]);
      setAlbums([]);
      setArtists([]);
      setPlaylists([]);
      setTotal(0);
      setHasMore(false);
      setPage(1);
      setError(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setPage(1);

    musicService
      .search(debouncedQuery.trim(), 20, {
        genre: genreFilter || undefined,
        language: languageFilter !== "all" ? languageFilter : undefined,
        artist: artistFilter || undefined,
        sort: sortBy,
        fullOnly: playableOnly,
        page: 1,
        signal: controller.signal,
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setSongs(res.songs);
        setAlbums(res.albums);
        setArtists(res.artists);
        setPlaylists(res.playlists || []);
        setTotal(res.total);
        setHasMore(res.hasMore);
        if (debouncedQuery.trim().length >= 2) {
          addSearchHistory(debouncedQuery.trim());
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(extractApiError(err, "Search failed. Please retry."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [debouncedQuery, genreFilter, languageFilter, artistFilter, sortBy, playableOnly]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const res = await musicService.search(debouncedQuery.trim(), 20, {
        genre: genreFilter || undefined,
        language: languageFilter !== "all" ? languageFilter : undefined,
        artist: artistFilter || undefined,
        sort: sortBy,
        fullOnly: playableOnly,
        page: nextPage,
      });
      setSongs((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        return [...prev, ...res.songs.filter((s) => !seen.has(s.id))];
      });
      setPage(nextPage);
      setHasMore(res.hasMore);
      setTotal(res.total);
    } catch {
      // keep existing items visible
    } finally {
      setLoadingMore(false);
    }
  };

  const noResults =
    hasFilters && !loading && !error && songs.length === 0 && albums.length === 0 && playlists.length === 0;

  return (
    <div className="space-y-7">
      <div className="space-y-4">
        <h1 className="font-display text-3xl font-bold text-[#111111] dark:text-white tracking-tight">Search</h1>
        <div className="relative max-w-2xl">
          <Search className="w-5 h-5 text-[#666666] dark:text-[#A1A1A1] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search songs, singers, albums, Hindi or English titles..."
            aria-label="Search OVARA catalog"
            className="w-full min-h-[52px] pl-12 pr-12 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.1] dark:border-white/[0.1] text-base text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/70 focus:outline-none focus:border-[#FF253A] transition-colors shadow-xs dark:shadow-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-xl text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Language, Genre, Artist & Sort Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 max-w-4xl">
          <select
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            aria-label="Filter by language"
            className="min-h-[42px] px-3.5 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white focus:outline-none focus:border-[#FF253A] shadow-xs dark:shadow-none"
          >
            {LANGUAGE_OPTIONS.map((lang) => (
              <option key={lang.id} value={lang.id}>
                {lang.label}
              </option>
            ))}
          </select>

          <select
            value={genreFilter}
            onChange={(e) => setGenreFilter(e.target.value)}
            aria-label="Filter by genre"
            className="min-h-[42px] px-3.5 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white focus:outline-none focus:border-[#FF253A] shadow-xs dark:shadow-none"
          >
            <option value="">All genres</option>
            {CATALOG_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.label}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={artistFilter}
            onChange={(e) => setArtistFilter(e.target.value)}
            placeholder="Filter by singer..."
            aria-label="Filter by artist"
            className="min-h-[42px] px-3.5 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/65 dark:placeholder:text-[#A1A1A1]/65 focus:outline-none focus:border-[#FF253A] shadow-xs dark:shadow-none"
          />

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as CatalogSortOption)}
            aria-label="Sort results"
            className="min-h-[42px] px-3.5 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white focus:outline-none focus:border-[#FF253A] shadow-xs dark:shadow-none"
          >
            <option value="popular">Best match</option>
            <option value="newest">Newest</option>
            <option value="oldest">Classic</option>
            <option value="title">A–Z</option>
            <option value="duration">Duration</option>
          </select>
        </div>
      </div>

      {!hasFilters ? (
        <div className="space-y-8">
          {searchHistory.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between max-w-2xl">
                <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Recent searches</h2>
                <button
                  type="button"
                  onClick={clearSearchHistory}
                  className="inline-flex items-center gap-1.5 text-xs text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {searchHistory.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => setQuery(term)}
                    className="inline-flex items-center gap-2 px-3.5 min-h-[38px] rounded-xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white transition-colors shadow-xs dark:shadow-none"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#666666] dark:text-[#A1A1A1]" />
                    <span>{term}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Popular searches</h2>
            <div className="flex flex-wrap gap-2">
              {QUICK_SEARCH_TERMS.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => setQuery(term)}
                  className="px-4 min-h-[40px] rounded-xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white transition-colors shadow-xs dark:shadow-none"
                >
                  {term}
                </button>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Browse categories</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {CATALOG_CATEGORIES.map((cat) => (
                <Link
                  key={cat.id}
                  to={`/explore?category=${cat.id}`}
                  className="min-w-0 overflow-hidden p-4 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.08] dark:border-white/[0.06] hover:border-[#FF253A]/40 transition-colors shadow-xs dark:shadow-none"
                >
                  <p className="font-display text-base font-semibold text-[#111111] dark:text-white truncate">{cat.label}</p>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-1 line-clamp-1">{cat.description}</p>
                </Link>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "songs", label: `Songs (${songs.length})` },
                  { id: "artists", label: `Singers (${artists.length})` },
                  { id: "albums", label: `Albums (${albums.length})` },
                  { id: "playlists", label: `Playlists (${playlists.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-4 min-h-[38px] rounded-xl text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    activeTab === tab.id
                      ? "bg-[#FF253A] text-white"
                      : "bg-white dark:bg-[#121212] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white border border-black/[0.09] dark:border-white/[0.07]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {total > 0 && (
              <p className="text-xs text-[#666666] dark:text-[#A1A1A1] tabular-nums">
                Showing {songs.length} of {total} matches
              </p>
            )}
          </div>

          {loading ? (
            <TrackRowSkeleton count={7} />
          ) : error ? (
            <EmptyState icon={<Search className="w-5 h-5" />} title="Search unavailable" description={error} />
          ) : noResults ? (
            <EmptyState
              icon={<Search className="w-5 h-5" />}
              title="No results found"
              description="Try a different song, singer, or clear filters."
              actionLabel="Reset filters"
              onAction={() => {
                setQuery("");
                setGenreFilter("");
                setLanguageFilter("all");
                setArtistFilter("");
                setPlayableOnly(false);
              }}
            />
          ) : (
            <div className="space-y-9">
              {(activeTab === "all" || activeTab === "songs") && songs.length > 0 && (
                <section className="space-y-3">
                  <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Songs</h2>
                  <div className="space-y-1">
                    {(activeTab === "all" ? songs.slice(0, 12) : songs).map((song) => (
                      <TrackRow key={song.id} song={song} queue={songs} subtitleExtra={song.album} />
                    ))}
                  </div>

                  {hasMore && (
                    <div className="pt-2 flex justify-center">
                      <button
                        type="button"
                        onClick={handleLoadMore}
                        disabled={loadingMore}
                        className="inline-flex items-center gap-2 px-6 min-h-[44px] rounded-xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.1] dark:border-white/[0.1] text-sm font-medium text-[#111111] dark:text-white transition-colors disabled:opacity-50 shadow-xs dark:shadow-none"
                      >
                        {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>{loadingMore ? "Loading..." : "Load more songs"}</span>
                      </button>
                    </div>
                  )}
                </section>
              )}

              {(activeTab === "all" || activeTab === "artists") && artists.length > 0 && (
                <section className="space-y-3">
                  <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Singers</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3.5">
                    {artists.slice(0, 6).map((artist) => (
                      <button
                        key={artist.id}
                        type="button"
                        onClick={() => setArtistFilter(artist.name)}
                        className="group min-w-0 w-full overflow-hidden p-3 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.08] dark:border-white/[0.06] text-center transition-colors shadow-xs dark:shadow-none"
                      >
                        <ArtistAvatar
                          src={artist.profileImage || artist.coverUrl}
                          alt={artist.name}
                          cropPosition={artist.cropPosition}
                          imageVerificationStatus={artist.imageVerificationStatus}
                          className="w-20 h-20 rounded-full mx-auto mb-3 border border-black/[0.08] dark:border-white/[0.08]"
                        />
                        <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{artist.name}</p>
                        <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">{artist.genre}</p>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {(activeTab === "all" || activeTab === "albums") && albums.length > 0 && (
                <section className="space-y-3">
                  <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Albums</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5">
                    {albums.map((album) => (
                      <Link
                        key={album.id}
                        to={`/albums?album=${encodeURIComponent(album.id)}`}
                        className="min-w-0 w-full overflow-hidden p-2.5 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.08] dark:border-white/[0.06] transition-colors shadow-xs dark:shadow-none"
                      >
                        <div className="aspect-square rounded-xl overflow-hidden mb-2.5 bg-[#EAEAEA] dark:bg-[#191919]">
                          <Artwork src={album.coverUrl} alt={album.title} className="w-full h-full" />
                        </div>
                        <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{album.title}</p>
                        <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">
                          {album.artist}
                          {album.releaseYear ? ` · ${album.releaseYear}` : ""}
                        </p>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {(activeTab === "all" || activeTab === "playlists") && playlists.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center gap-2">
                    <ListMusic className="w-4 h-4 text-[#FF253A]" />
                    <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Playlists</h2>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {playlists.map((pl) => (
                      <Link
                        key={pl.id}
                        to={`/playlists/${pl.slug}`}
                        className="min-w-0 w-full overflow-hidden flex items-center gap-3 p-3 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.08] dark:border-white/[0.06] transition-colors shadow-xs dark:shadow-none"
                      >
                        <Artwork src={pl.coverUrl} alt={pl.title} className="w-12 h-12 rounded-xl shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{pl.title}</p>
                          <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">{pl.categoryTag}</p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {activeTab === "albums" && albums.length === 0 && (
                <EmptyState
                  icon={<Disc3 className="w-5 h-5" />}
                  title="No matching albums"
                  description="Try broadening your search keyword."
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
