import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, ChevronDown, ChevronUp, Disc3, ListMusic, Mic2, Play, Search, X } from "lucide-react";
import { CATALOG_CATEGORIES } from "../../utils/catalog";
import { musicService, type CatalogSortOption } from "../../services/musicService";
import { extractApiError } from "../../services/api";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useDebounce } from "../../hooks/useDebounce";
import { TrackRow } from "../../components/music/TrackRow";
import { SongCard } from "../../components/music/SongCard";
import { Artwork } from "../../components/common/Artwork";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { EmptyState } from "../../components/common/EmptyState";
import { SongCardSkeleton, TrackRowSkeleton } from "../../components/common/Skeletons";
import { toRenderableText } from "../../utils/errorUtils";
import type {
  Album,
  Artist,
  PlaylistMeta,
  SearchSuggestItem,
  Song,
  TrendingSong,
} from "../../types/music";

const LANGUAGE_FILTERS = [
  { id: "all", label: "All Languages" },
  { id: "Hindi", label: "Hindi" },
  { id: "Punjabi", label: "Punjabi" },
  { id: "Haryanvi", label: "Haryanvi" },
  { id: "English", label: "English" },
  { id: "Devotional", label: "Devotional" },
  { id: "Instrumental", label: "Instrumental" },
];

type NewReleaseSubFilter =
  | "all"
  | "hindi"
  | "punjabi"
  | "english"
  | "haryanvi"
  | "devotional";

const NEW_RELEASE_FILTERS: Array<{ id: NewReleaseSubFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "hindi", label: "Hindi New Releases" },
  { id: "punjabi", label: "Punjabi New Releases" },
  { id: "english", label: "English New Releases" },
  { id: "haryanvi", label: "Haryanvi New Releases" },
  { id: "devotional", label: "Bhajan & Devotional New Releases" },
];

function formatReleaseDateLabel(dateStr?: string, yearFallback?: string): string {
  if (dateStr) {
    const parsed = Date.parse(dateStr);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    }
  }
  return yearFallback || "Latest";
}

export function ExplorePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeCategory = (searchParams.get("category") || "trending").toLowerCase();
  const { setQueueAndPlay, playTrack } = useAudioPlayer();
  const { recentlyPlayed, likedSongs } = useLibrary();
  const newReleasesRef = useRef<HTMLElement | null>(null);

  // Explore Search State
  const [exploreQuery, setExploreQuery] = useState(searchParams.get("q") || "");
  const debouncedQuery = useDebounce(exploreQuery, 220);
  const [languageFilter, setLanguageFilter] = useState(searchParams.get("language") || "all");
  const [searchFocused, setSearchFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<SearchSuggestItem[]>([]);

  // Search Results inside Explore
  const [searchSongs, setSearchSongs] = useState<Song[]>([]);
  const [searchArtists, setSearchArtists] = useState<Artist[]>([]);
  const [searchAlbums, setSearchAlbums] = useState<Album[]>([]);
  const [searchPlaylists, setSearchPlaylists] = useState<PlaylistMeta[]>([]);
  const [searchCategories, setSearchCategories] = useState<
    Array<{ id: string; label: string; description: string }>
  >([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Integrated New Releases State (inside Explore)
  const [nrFilter, setNrFilter] = useState<NewReleaseSubFilter>("all");
  const [nrSongs, setNrSongs] = useState<Song[]>([]);
  const [nrPage, setNrPage] = useState(1);
  const [nrHasMore, setNrHasMore] = useState(false);
  const [nrLoading, setNrLoading] = useState(true);
  const [nrLoadingMore, setNrLoadingMore] = useState(false);
  const [nrExpanded, setNrExpanded] = useState(() => location.hash === "#new-releases");

  // Trending Music, Popular Albums, Recommended Artists, Personalized Picks
  const [trendingSpotlight, setTrendingSpotlight] = useState<TrendingSong[]>([]);
  const [popularAlbums, setPopularAlbums] = useState<Album[]>([]);
  const [recommendedArtists, setRecommendedArtists] = useState<Artist[]>([]);
  const [personalizedSongs, setPersonalizedSongs] = useState<Song[]>([]);
  const [personalizedBasis, setPersonalizedBasis] = useState("");

  // Category Browse State
  const [songs, setSongs] = useState<Song[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [sortBy, setSortBy] = useState<CatalogSortOption>("popular");

  const activeMeta = CATALOG_CATEGORIES.find((c) => c.id === activeCategory) || CATALOG_CATEGORIES[0];
  const isSearching = Boolean(debouncedQuery.trim());

  // Scroll cleanly to integrated New Releases section when navigated via /new-releases redirect (#new-releases)
  useEffect(() => {
    if (location.hash === "#new-releases") {
      setNrExpanded(true);
      window.setTimeout(() => {
        newReleasesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    }
  }, [location.hash]);

  // Instant suggestions with AbortController
  useEffect(() => {
    const trimmed = debouncedQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    musicService
      .suggestSearch(trimmed, languageFilter, 7, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setSuggestions(res.suggestions);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSuggestions([]);
      });
    return () => controller.abort();
  }, [debouncedQuery, languageFilter]);

  // Unified In-Page Search Results inside Explore
  useEffect(() => {
    const trimmed = debouncedQuery.trim();
    if (!trimmed) {
      setSearchSongs([]);
      setSearchArtists([]);
      setSearchAlbums([]);
      setSearchPlaylists([]);
      setSearchCategories([]);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    setSearchLoading(true);
    setSearchError(null);

    musicService
      .search(trimmed, 24, {
        language: languageFilter !== "all" ? languageFilter : undefined,
        sort: sortBy,
        signal: controller.signal,
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setSearchSongs(res.songs);
        setSearchArtists(res.artists);
        setSearchAlbums(res.albums);
        setSearchPlaylists(res.playlists || []);
        setSearchCategories(res.categories || []);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setSearchError(extractApiError(err, "Unable to search Explore catalog."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setSearchLoading(false);
      });

    return () => controller.abort();
  }, [debouncedQuery, languageFilter, sortBy]);

  // Load Integrated New Releases inside Explore
  useEffect(() => {
    const controller = new AbortController();
    setNrLoading(true);
    const apiCat = nrFilter;
    const initialLimit = nrExpanded ? 24 : 12;

    musicService
      .getNewReleases(apiCat, initialLimit, 1, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setNrSongs(res.songs || []);
        setNrPage(1);
        setNrHasMore(Boolean(res.hasMore));
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setNrSongs([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setNrLoading(false);
      });

    return () => controller.abort();
  }, [nrFilter, nrExpanded]);

  const handleLoadMoreReleases = async () => {
    if (nrLoadingMore || !nrHasMore) return;
    const nextPage = nrPage + 1;
    setNrLoadingMore(true);
    try {
      const res = await musicService.getNewReleases(nrFilter, 24, nextPage);
      setNrSongs((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        return [...prev, ...(res.songs || []).filter((s) => !seen.has(s.id))];
      });
      setNrPage(nextPage);
      setNrHasMore(Boolean(res.hasMore));
    } finally {
      setNrLoadingMore(false);
    }
  };

  // Load Trending Music, Popular Albums & Recommended Artists for Explore Discovery
  useEffect(() => {
    let active = true;
    Promise.allSettled([
      musicService.getTrendingSections(12, false),
      musicService.getAlbums(),
      musicService.getArtists(),
    ]).then(([trendRes, albumsRes, artistsRes]) => {
      if (!active) return;
      if (trendRes.status === "fulfilled") {
        setTrendingSpotlight(trendRes.value.trendingInIndia || trendRes.value.songs || []);
      }
      if (albumsRes.status === "fulfilled") {
        setPopularAlbums((albumsRes.value || []).slice(0, 12));
      }
      if (artistsRes.status === "fulfilled") {
        setRecommendedArtists((artistsRes.value || []).slice(0, 12));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Personalized Explore Picks from listening history & likes
  useEffect(() => {
    if (recentlyPlayed.length === 0 && likedSongs.length === 0 && languageFilter === "all") {
      setPersonalizedSongs([]);
      setPersonalizedBasis("");
      return;
    }
    const controller = new AbortController();
    musicService
      .getPersonalizedExplore({
        recentlyPlayed,
        likedSongs,
        preferredLanguage: languageFilter !== "all" ? languageFilter : undefined,
        limit: 12,
        signal: controller.signal,
      })
      .then((res) => {
        if (!controller.signal.aborted) {
          setPersonalizedSongs(res.songs);
          setPersonalizedBasis(res.basisSummary);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [recentlyPlayed, likedSongs, languageFilter]);

  // Category Browse Feed (when not searching)
  useEffect(() => {
    if (isSearching) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setPage(1);

    const loadCategory = async () => {
      if (activeCategory === "trending" && languageFilter === "all" && sortBy === "popular") {
        const trendingRes = await musicService.getTrendingSections(24, false);
        return {
          songs: trendingRes.songs,
          total: trendingRes.songs.length,
          hasMore: false,
        };
      }
      if (activeCategory === "trending" || languageFilter !== "all") {
        return musicService.getCatalogSongs({
          genre: activeCategory !== "trending" ? activeCategory : undefined,
          language: languageFilter !== "all" ? languageFilter : undefined,
          page: 1,
          limit: 24,
          sort: sortBy,
          signal: controller.signal,
        });
      }
      return musicService.getByCategory(activeCategory, 24, 1, "all", {
        sort: sortBy,
      });
    };

    loadCategory()
      .then((res) => {
        if (controller.signal.aborted) return;
        setSongs(res.songs);
        setHasMore(Boolean(res.hasMore));
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(extractApiError(err, "Unable to load this category."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [activeCategory, languageFilter, sortBy, isSearching]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore || isSearching) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const res =
        activeCategory === "trending" || languageFilter !== "all"
          ? await musicService.getCatalogSongs({
              genre: activeCategory !== "trending" ? activeCategory : undefined,
              language: languageFilter !== "all" ? languageFilter : undefined,
              page: nextPage,
              limit: 24,
              sort: sortBy,
            })
          : await musicService.getByCategory(activeCategory, 24, nextPage, "all", {
              sort: sortBy,
            });
      setSongs((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        return [...prev, ...res.songs.filter((s) => !seen.has(s.id))];
      });
      setPage(nextPage);
      setHasMore(res.hasMore);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="space-y-9">
      {/* Header + Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#111111] dark:text-white tracking-tight">Explore</h1>
          <p className="text-sm text-[#666666] dark:text-[#A1A1A1] mt-1">
            {isSearching
              ? `Results for "${debouncedQuery.trim()}"`
              : "Discover fresh releases, trending hits, albums, artists, and genres."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            aria-label="Filter by language"
            className="min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] text-xs font-medium text-[#111111] dark:text-white focus:outline-none focus:border-[#FF253A] shadow-xs dark:shadow-none"
          >
            {LANGUAGE_FILTERS.map((lang) => (
              <option key={lang.id} value={lang.id}>
                {lang.label}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as CatalogSortOption)}
            aria-label="Sort catalog"
            className="min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] text-xs font-medium text-[#111111] dark:text-white focus:outline-none focus:border-[#FF253A] shadow-xs dark:shadow-none"
          >
            <option value="popular">Popular</option>
            <option value="newest">Newest</option>
            <option value="oldest">Classic</option>
            <option value="title">A–Z</option>
            <option value="duration">Duration</option>
          </select>

          {(isSearching ? searchSongs : songs).length > 0 && (
            <button
              type="button"
              onClick={() => setQueueAndPlay(isSearching ? searchSongs : songs, 0)}
              className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>Play All</span>
            </button>
          )}

          {!isSearching && (
            <div className="flex items-center p-1 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] shadow-xs dark:shadow-none">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`px-3 min-h-[34px] rounded-lg text-xs font-medium transition-colors ${
                  viewMode === "grid"
                    ? "bg-[#EFEFEF] dark:bg-[#191919] text-[#111111] dark:text-white"
                    : "text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
                }`}
              >
                Grid
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`px-3 min-h-[34px] rounded-lg text-xs font-medium transition-colors ${
                  viewMode === "list"
                    ? "bg-[#EFEFEF] dark:bg-[#191919] text-[#111111] dark:text-white"
                    : "text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
                }`}
              >
                List
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 1. Prominent Search Bar with Instant Suggestions */}
      <div className="relative max-w-3xl">
        <Search className="w-5 h-5 text-[#666666] dark:text-[#A1A1A1] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={exploreQuery}
          onChange={(e) => setExploreQuery(e.target.value)}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
          placeholder="Search songs, singers, albums and playlists..."
          aria-label="Search songs, singers, albums and playlists"
          className="w-full min-h-[50px] pl-12 pr-12 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.1] dark:border-white/[0.1] text-sm sm:text-base text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/70 focus:outline-none focus:border-[#FF253A] transition-colors shadow-xs dark:shadow-none"
        />
        {exploreQuery && (
          <button
            type="button"
            onClick={() => {
              setExploreQuery("");
              setSuggestions([]);
            }}
            aria-label="Clear explore search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-xl text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {searchFocused && suggestions.length > 0 && (
          <div className="absolute left-0 right-0 top-full mt-2 rounded-2xl bg-white dark:bg-[#161616] border border-black/[0.09] dark:border-white/[0.1] shadow-2xl overflow-hidden z-40">
            {suggestions.map((item) => (
              <button
                key={`exp-sug-${item.kind}-${item.id}`}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (item.song) {
                    const qList = suggestions.map((s) => s.song).filter((s): s is Song => Boolean(s));
                    playTrack(item.song, qList);
                  } else if (item.kind === "artist") {
                    setExploreQuery(item.title);
                  } else if (item.targetUrl) {
                    navigate(item.targetUrl);
                  }
                  setSearchFocused(false);
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 hover:bg-black/[0.045] dark:hover:bg-white/[0.06] text-left transition-colors"
              >
                {item.kind === "artist" ? (
                  <ArtistAvatar
                    src={item.profileImage || item.coverUrl}
                    alt={item.title}
                    cropPosition={item.cropPosition}
                    imageVerificationStatus={item.imageVerificationStatus}
                    className="w-9 h-9 rounded-full shrink-0"
                  />
                ) : (
                  <Artwork src={item.coverUrl} alt={item.title} className="w-9 h-9 rounded-lg shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[#111111] dark:text-white truncate">{item.title}</p>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate">{item.subtitle}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Search Results Mode OR Structured Explore Discovery Mode */}
      {isSearching ? (
        searchLoading ? (
          <TrackRowSkeleton count={8} />
        ) : searchError ? (
          <EmptyState icon={<Search className="w-5 h-5" />} title="Search unavailable" description={searchError} />
        ) : searchSongs.length === 0 &&
          searchArtists.length === 0 &&
          searchAlbums.length === 0 &&
          searchPlaylists.length === 0 ? (
          <EmptyState
            icon={<Search className="w-5 h-5" />}
            title="No results found"
            description="Try a different song, singer, or filter."
            actionLabel="Clear Search"
            onAction={() => {
              setExploreQuery("");
              setLanguageFilter("all");
            }}
          />
        ) : (
          <div className="space-y-9">
            {searchSongs.length > 0 && (
              <section className="space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Songs</h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
                  {searchSongs.slice(0, 16).map((song) => (
                    <TrackRow key={song.id} song={song} queue={searchSongs} subtitleExtra={song.album} />
                  ))}
                </div>
              </section>
            )}

            {searchArtists.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <Mic2 className="w-4 h-4 text-[#FF253A]" />
                  <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Singers</h2>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3.5">
                  {searchArtists.slice(0, 6).map((artist) => (
                    <button
                      key={artist.id}
                      type="button"
                      onClick={() => setExploreQuery(artist.name)}
                      className="min-w-0 w-full overflow-hidden p-3 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.08] dark:border-white/[0.06] text-center transition-[transform,background-color] duration-200 hover:-translate-y-0.5 shadow-xs dark:shadow-none"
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

            {searchAlbums.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <Disc3 className="w-4 h-4 text-[#FF253A]" />
                  <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Albums</h2>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5">
                  {searchAlbums.slice(0, 6).map((album) => (
                    <Link
                      key={album.id}
                      to={`/albums?album=${encodeURIComponent(album.id)}`}
                      className="min-w-0 w-full overflow-hidden p-2.5 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.08] dark:border-white/[0.06] transition-[transform,background-color] duration-200 hover:-translate-y-0.5 shadow-xs dark:shadow-none"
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

            {searchPlaylists.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <ListMusic className="w-4 h-4 text-[#FF253A]" />
                  <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Playlists</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {searchPlaylists.map((pl) => (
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

            {searchCategories.length > 0 && (
              <section className="space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Genres & Moods</h2>
                <div className="flex flex-wrap gap-2">
                  {searchCategories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setExploreQuery("");
                        setSearchParams({ category: cat.id });
                      }}
                      className="px-4 min-h-[40px] rounded-xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm font-medium text-[#111111] dark:text-white transition-colors shadow-xs dark:shadow-none"
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )
      ) : (
        <div className="space-y-11">
          {/* 2. Integrated New Releases Section (No separate route) */}
          <section id="new-releases" ref={newReleasesRef} className="space-y-4 scroll-mt-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white tracking-tight">
                  New Releases
                </h2>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                  Verified first-time releases from the last 30 days across Hindi, Punjabi, English, Haryanvi, and Bhajan
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {nrSongs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQueueAndPlay(nrSongs, 0)}
                    className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap"
                  >
                    Play all
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setNrExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-xs font-semibold text-[#FF253A] transition-colors whitespace-nowrap shadow-xs dark:shadow-none"
                >
                  <span>{nrExpanded ? "Show Less" : "See All"}</span>
                  {nrExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Interactive New Releases Category Filters */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
              {NEW_RELEASE_FILTERS.map((tab) => {
                const isActive = nrFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setNrFilter(tab.id)}
                    className={`px-3.5 min-h-[38px] rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors border ${
                      isActive
                        ? "bg-[#FF253A] border-[#FF253A] text-white"
                        : "bg-white dark:bg-[#121212] border-black/[0.09] dark:border-white/[0.07] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-[#F0F0F0] dark:hover:bg-[#191919]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {nrLoading ? (
              <SongCardSkeleton count={6} />
            ) : nrSongs.length === 0 ? (
              <EmptyState
                icon={<Disc3 className="w-5 h-5" />}
                title="No releases in this category yet"
                description="Switch categories or check back after the next daily update."
              />
            ) : nrExpanded ? (
              <div className="space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4">
                  {nrSongs.map((song) => (
                    <SongCard
                      key={`nr-exp-${song.id}`}
                      song={song}
                      queue={nrSongs}
                      hideProvider
                      showAvailability
                      subtitleExtra={formatReleaseDateLabel(song.originalReleaseDate || song.releaseDate, song.releaseYear)}
                    />
                  ))}
                </div>
                {nrHasMore && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => void handleLoadMoreReleases()}
                      disabled={nrLoadingMore}
                      className="px-6 min-h-[42px] rounded-xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.1] dark:border-white/[0.1] text-xs sm:text-sm font-medium text-[#111111] dark:text-white transition-colors disabled:opacity-50 shadow-xs dark:shadow-none"
                    >
                      {nrLoadingMore ? "Loading releases..." : "Load more releases"}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
                {nrSongs.slice(0, 12).map((song) => (
                  <div key={`exp-nr-${song.id}`} className="w-[152px] sm:w-[172px] shrink-0">
                    <SongCard
                      song={song}
                      queue={nrSongs}
                      hideProvider
                      showAvailability
                      subtitleExtra={formatReleaseDateLabel(song.originalReleaseDate || song.releaseDate, song.releaseYear)}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 3. Trending Music */}
          {trendingSpotlight.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white tracking-tight">
                    Trending Music
                  </h2>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                    Hindi Bollywood, Punjabi, and Haryanvi hits moving fastest right now
                  </p>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <button
                    type="button"
                    onClick={() => setQueueAndPlay(trendingSpotlight, 0)}
                    className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap"
                  >
                    Play all
                  </button>
                  <Link
                    to="/trending"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF253A] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap"
                  >
                    <span>Full Charts</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
              <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
                {trendingSpotlight.slice(0, 12).map((song) => (
                  <div key={`exp-tr-${song.id}`} className="w-[152px] sm:w-[172px] shrink-0">
                    <SongCard
                      song={song}
                      queue={trendingSpotlight}
                      hideProvider
                      subtitleExtra={song.language || undefined}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 4. Popular Albums */}
          {popularAlbums.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white tracking-tight">
                    Popular Albums
                  </h2>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                    Full-length soundtracks, studio albums, and essential EPs
                  </p>
                </div>
                <Link
                  to="/albums"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF253A] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap"
                >
                  <span>Browse Albums</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
                {popularAlbums.slice(0, 10).map((album) => (
                  <Link
                    key={`exp-alb-${album.id}`}
                    to={`/albums?album=${encodeURIComponent(album.id)}`}
                    className="group w-[152px] sm:w-[172px] shrink-0 flex flex-col rounded-2xl p-2.5 bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.07] dark:border-white/[0.05] hover:border-black/[0.14] dark:hover:border-white/[0.1] transition-[transform,background-color,border-color] duration-200 hover:-translate-y-0.5 shadow-xs dark:shadow-none"
                  >
                    <div className="aspect-square w-full rounded-xl overflow-hidden bg-[#EAEAEA] dark:bg-[#191919] mb-2.5">
                      <Artwork
                        src={album.coverUrl}
                        alt={album.title}
                        className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
                      />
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

          {/* 5. Recommended Artists */}
          {recommendedArtists.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white tracking-tight">
                    Recommended Artists
                  </h2>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                    Voices shaping Bollywood, Punjabi, Hindi Indie, and Devotional music
                  </p>
                </div>
                <Link
                  to="/artists"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF253A] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap"
                >
                  <span>All Artists</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
                {recommendedArtists.slice(0, 12).map((artist) => (
                  <Link
                    key={`exp-art-${artist.id}`}
                    to={`/artists?artist=${encodeURIComponent(artist.name)}`}
                    className="group w-[136px] sm:w-[152px] shrink-0 p-3 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.07] dark:border-white/[0.05] hover:border-black/[0.14] dark:hover:border-white/[0.1] text-center transition-[transform,background-color,border-color] duration-200 hover:-translate-y-0.5 shadow-xs dark:shadow-none"
                  >
                    <div className="w-24 h-24 rounded-full overflow-hidden mx-auto mb-3 bg-[#EAEAEA] dark:bg-[#191919] border border-black/[0.08] dark:border-white/[0.08]">
                      <ArtistAvatar
                        src={artist.profileImage || artist.coverUrl}
                        alt={artist.name}
                        cropPosition={artist.cropPosition}
                        imageVerificationStatus={artist.imageVerificationStatus}
                        className="w-full h-full rounded-full transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>
                    <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{artist.name}</p>
                    <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">{artist.genre}</p>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* Personalized Discovery Row from Listening History & Likes */}
          {personalizedSongs.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white tracking-tight">
                    Picked for Your Taste
                  </h2>
                  {personalizedBasis && (
                    <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">{personalizedBasis}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setQueueAndPlay(personalizedSongs, 0)}
                  className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A] transition-colors"
                >
                  Play all
                </button>
              </div>
              <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
                {personalizedSongs.slice(0, 10).map((song) => (
                  <div key={`pers-${song.id}`} className="w-[152px] sm:w-[172px] shrink-0">
                    <SongCard song={song} queue={personalizedSongs} hideProvider />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 6. Genre & Mood Discovery */}
          <section className="space-y-5">
            <div>
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white tracking-tight">
                Genre & Mood Discovery
              </h2>
              <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">{activeMeta.description}</p>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
              {CATALOG_CATEGORIES.map((cat) => {
                const isActive = cat.id === activeCategory;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSearchParams({ category: cat.id })}
                    className={`px-4 min-h-[40px] rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-all border ${
                      isActive
                        ? "bg-[#FF253A] border-[#FF253A] text-white shadow-[0_0_20px_rgba(255,37,58,0.28)]"
                        : "bg-white dark:bg-[#121212] border-black/[0.09] dark:border-white/[0.07] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-[#F0F0F0] dark:hover:bg-[#191919]"
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            {loading ? (
              viewMode === "grid" ? <SongCardSkeleton count={12} /> : <TrackRowSkeleton count={8} />
            ) : error ? (
              <div className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] p-8 text-center shadow-xs dark:shadow-none">
                <p className="text-sm text-[#666666] dark:text-[#A1A1A1] mb-4">
                  {toRenderableText(error, "Unable to load this category.")}
                </p>
                <button
                  type="button"
                  onClick={() => setSearchParams({ category: activeCategory })}
                  className="px-5 min-h-[42px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold"
                >
                  Try Again
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {viewMode === "grid" ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4">
                    {songs.map((song) => (
                      <SongCard key={song.id} song={song} queue={songs} hideProvider />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {songs.map((song, idx) => (
                      <TrackRow
                        key={song.id}
                        song={song}
                        queue={songs}
                        index={idx}
                        showIndex
                        hideProvider
                        subtitleExtra={song.album}
                      />
                    ))}
                  </div>
                )}

                {hasMore && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={handleLoadMore}
                      disabled={loadingMore}
                      className="px-6 min-h-[44px] rounded-xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.1] dark:border-white/[0.1] text-sm font-medium text-[#111111] dark:text-white transition-colors disabled:opacity-50 shadow-xs dark:shadow-none"
                    >
                      {loadingMore ? "Loading more..." : "Load more tracks"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
