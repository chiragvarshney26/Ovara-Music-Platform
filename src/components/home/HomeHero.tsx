import { memo, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, Compass, Pause, Play, Radio, Search, X } from "lucide-react";
import { Artwork } from "../common/Artwork";
import { ArtistAvatar } from "../common/ArtistAvatar";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useAuth } from "../../context/AuthContext";
import { useDebounce } from "../../hooks/useDebounce";
import { musicService } from "../../services/musicService";
import { extractAmbientPalette, type AmbientPalette } from "../../utils/colorExtract";
import { formatGreeting } from "../../utils/format";
import type { SearchSuggestItem, Song } from "../../types/music";

interface HomeHeroProps {
  userName?: string;
  featuredTrack?: Song;
  backingQueue: Song[];
  reason?: string;
  isPersonalized?: boolean;
}

export const HomeHero = memo(function HomeHero({
  userName,
  featuredTrack,
  backingQueue,
  reason = "Featured Today",
  isPersonalized = false,
}: HomeHeroProps) {
  const navigate = useNavigate();
  const { currentTrack, isPlaying, playTrack, togglePlay } = useAudioPlayer();
  const { settings } = useAuth();
  const isLight = settings.theme === "light";

  const [palette, setPalette] = useState<AmbientPalette | null>(null);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query, 200);
  const [suggestions, setSuggestions] = useState<SearchSuggestItem[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);

  const firstName = userName?.trim().split(/\s+/)[0] || "";
  const isHeroPlaying = Boolean(featuredTrack && currentTrack?.id === featuredTrack.id && isPlaying);

  useEffect(() => {
    let active = true;
    if (!featuredTrack?.coverUrl) {
      setPalette(null);
      return;
    }
    extractAmbientPalette(featuredTrack.coverUrl).then((res) => {
      if (active) setPalette(res);
    });
    return () => {
      active = false;
    };
  }, [featuredTrack?.coverUrl]);

  useEffect(() => {
    const trimmed = debouncedQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    musicService
      .suggestSearch(trimmed, "all", 6, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setSuggestions(res.suggestions);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSuggestions([]);
      });
    return () => {
      controller.abort();
    };
  }, [debouncedQuery]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      navigate("/search");
      return;
    }
    setSearchFocused(false);
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
  };

  const handlePlayHero = () => {
    if (!featuredTrack) return;
    if (currentTrack?.id === featuredTrack.id) {
      togglePlay();
      return;
    }
    playTrack(featuredTrack, backingQueue.length > 0 ? backingQueue : [featuredTrack]);
  };

  const secondCover = backingQueue[1]?.coverUrl || featuredTrack?.coverUrl;
  const thirdCover = backingQueue[2]?.coverUrl || secondCover;

  return (
    <section className="space-y-5">
      {/* Top Personalized Greeting + Compact Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#FF1738]">
            {isPersonalized ? "Curated For Your Sound" : "OVARA Discovery"}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white tracking-tight mt-0.5 truncate">
            {formatGreeting()}
            {firstName ? `, ${firstName}` : ""}
          </h1>
        </div>

        <form onSubmit={handleSearchSubmit} className="relative w-full md:max-w-sm shrink-0">
          <Search className="w-4 h-4 text-[#666666] dark:text-[#999999] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
            placeholder="Search songs, singers, moods..."
            aria-label="Search music"
            className="w-full min-h-[44px] pl-10 pr-10 rounded-2xl bg-white dark:bg-[#111111] border border-black/[0.09] dark:border-white/[0.09] text-sm text-[#111111] dark:text-white placeholder:text-[#777777] dark:placeholder:text-[#999999]/75 shadow-xs dark:shadow-none focus:outline-none focus:border-[#FF1738] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSuggestions([]);
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-[#666666] dark:text-[#999999] hover:text-[#111111] dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}

          {searchFocused && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-2 rounded-2xl bg-white dark:bg-[#171717] border border-black/[0.09] dark:border-white/[0.1] shadow-[0_18px_40px_rgba(0,0,0,0.14)] dark:shadow-2xl overflow-hidden z-40">
              {suggestions.map((item) => (
                <button
                  key={`${item.kind}-${item.id}`}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (item.song) {
                      const songQueue = suggestions
                        .map((s) => s.song)
                        .filter((s): s is Song => Boolean(s));
                      playTrack(item.song, songQueue);
                    } else if (item.targetUrl) {
                      navigate(item.targetUrl);
                    }
                    setSearchFocused(false);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] text-left transition-colors"
                >
                  {item.kind === "artist" ? (
                    <ArtistAvatar
                      src={item.profileImage || item.coverUrl}
                      alt={item.title}
                      cropPosition={item.cropPosition}
                      imageVerificationStatus={item.imageVerificationStatus}
                      displayWidth={96}
                      className="w-9 h-9 rounded-full shrink-0"
                    />
                  ) : (
                    <Artwork src={item.coverUrl} alt={item.title} displayWidth={180} className="w-9 h-9 rounded-lg shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#111111] dark:text-white truncate">{item.title}</p>
                    <p className="text-xs text-[#666666] dark:text-[#999999] truncate">{item.subtitle}</p>
                  </div>
                </button>
              ))}
              <button
                type="submit"
                onMouseDown={(e) => e.preventDefault()}
                className="w-full px-3.5 py-2.5 text-xs font-medium text-[#FF1738] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] border-t border-black/[0.07] dark:border-white/[0.06] text-left"
              >
                See all results for "{query.trim()}"
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Cinematic 3D Layered Spotlight */}
      <div
        className="relative overflow-hidden rounded-3xl bg-white dark:bg-[#111111] border border-black/[0.09] dark:border-white/[0.08] shadow-[0_12px_36px_rgba(0,0,0,0.06)] dark:shadow-none p-5 sm:p-8 lg:p-9"
        style={{
          backgroundImage: isLight
            ? palette
              ? `radial-gradient(circle at 82% 28%, rgba(255, 23, 56, 0.12), transparent 55%), radial-gradient(circle at 12% 92%, rgba(0, 0, 0, 0.04), transparent 50%)`
              : "radial-gradient(circle at 84% 25%, rgba(255, 23, 56, 0.11), transparent 55%)"
            : palette
              ? `radial-gradient(circle at 82% 28%, ${palette.primary}, transparent 55%), radial-gradient(circle at 14% 92%, ${palette.secondary}, transparent 48%)`
              : "radial-gradient(circle at 84% 25%, rgba(255, 23, 56, 0.22), transparent 55%)",
        }}
      >
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[1.25fr_auto] gap-7 lg:gap-10 items-center">
          {/* Editorial Copy & Actions */}
          <div className="min-w-0 space-y-4">
            <div className="flex items-center gap-2 text-xs font-medium text-[#FF1738]">
              <span className="w-2 h-2 rounded-full bg-[#FF1738] shrink-0" aria-hidden="true" />
              <span className="truncate">{reason}</span>
            </div>

            {featuredTrack ? (
              <>
                <h2 className="font-display text-2xl sm:text-4xl lg:text-[2.65rem] font-bold text-[#111111] dark:text-white leading-[1.08] tracking-tight text-balance line-clamp-2">
                  {featuredTrack.title}
                </h2>
                <p className="text-sm sm:text-base text-[#555555] dark:text-[#C2C2C2] truncate">
                  {featuredTrack.artist}
                  {featuredTrack.album && !/^(single|unknown)$/i.test(featuredTrack.album)
                    ? ` · ${featuredTrack.album}`
                    : ""}
                  {featuredTrack.genre ? ` · ${featuredTrack.genre}` : ""}
                </p>
              </>
            ) : (
              <>
                <h2 className="font-display text-2xl sm:text-4xl font-bold text-[#111111] dark:text-white leading-[1.08] tracking-tight">
                  Sound Crafted Around Your Rhythm
                </h2>
                <p className="text-sm sm:text-base text-[#666666] dark:text-[#999999] max-w-lg">
                  Explore trending Bollywood, Punjabi, Haryanvi, Indie, and Devotional tracks built for uninterrupted listening.
                </p>
              </>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handlePlayHero}
                disabled={!featuredTrack}
                className="inline-flex items-center gap-2.5 px-6 min-h-[46px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] disabled:opacity-50 text-white text-sm font-semibold whitespace-nowrap transition-transform duration-200 active:scale-[0.98] shadow-[0_12px_28px_rgba(255,23,56,0.28)]"
              >
                {isHeroPlaying ? (
                  <Pause className="w-4 h-4 fill-white" />
                ) : (
                  <Play className="w-4 h-4 fill-white ml-0.5" />
                )}
                <span>{isHeroPlaying ? "Pause Track" : "Play Now"}</span>
              </button>

              <Link
                to="/explore"
                className="inline-flex items-center gap-2 px-5 min-h-[46px] rounded-xl bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.13] border border-black/[0.08] dark:border-white/[0.08] text-[#111111] dark:text-white text-sm font-medium whitespace-nowrap transition-colors"
              >
                <Compass className="w-4 h-4 text-[#666666] dark:text-[#999999]" />
                <span>Explore</span>
              </Link>

              <Link
                to="/ai-dj"
                className="inline-flex items-center gap-1.5 px-4 min-h-[46px] rounded-xl text-sm font-medium text-[#555555] dark:text-[#C8C8C8] hover:text-[#111111] dark:hover:text-white transition-colors"
              >
                <Radio className="w-4 h-4 text-[#FF1738]" />
                <span>AI DJ</span>
                <ArrowUpRight className="w-3.5 h-3.5 opacity-70" />
              </Link>
            </div>
          </div>

          {/* Layered 3D Album Artwork Stack */}
          <div className="ovara-perspective flex justify-center lg:justify-end">
            <button
              type="button"
              onClick={handlePlayHero}
              aria-label={featuredTrack ? `Play ${featuredTrack.title}` : "Play featured song"}
              className="group relative w-[200px] sm:w-[230px] lg:w-[244px] aspect-square text-left focus:outline-none"
            >
              {/* Back Depth Layer 2 */}
              <div
                aria-hidden="true"
                className="absolute inset-0 rounded-2xl overflow-hidden bg-[#E6E6E6] dark:bg-[#181818] border border-black/[0.07] dark:border-white/[0.06] opacity-70 dark:opacity-55 translate-x-4 -translate-y-2.5 rotate-[5deg] scale-[0.9] transition-transform duration-300 group-hover:translate-x-5 group-hover:-translate-y-3"
              >
                {thirdCover && <Artwork src={thirdCover} alt="" displayWidth={180} className="w-full h-full opacity-75 dark:opacity-70" />}
              </div>

              {/* Back Depth Layer 1 */}
              <div
                aria-hidden="true"
                className="absolute inset-0 rounded-2xl overflow-hidden bg-[#ECECEC] dark:bg-[#151515] border border-black/[0.09] dark:border-white/[0.08] opacity-85 dark:opacity-80 -translate-x-3 translate-y-2 -rotate-[4deg] scale-[0.95] transition-transform duration-300 group-hover:-translate-x-4 group-hover:translate-y-2.5"
              >
                {secondCover && <Artwork src={secondCover} alt="" displayWidth={180} className="w-full h-full opacity-85 dark:opacity-80" />}
              </div>

              {/* Primary 3D Artwork Card */}
              <div
                className="ovara-tilt-card relative z-10 w-full h-full rounded-2xl overflow-hidden bg-[#EBEBEB] dark:bg-[#151515] border border-black/[0.1] dark:border-white/[0.14]"
                style={{
                  boxShadow: isLight
                    ? "0 20px 44px rgba(0, 0, 0, 0.18), 0 0 28px rgba(255, 23, 56, 0.12)"
                    : palette
                      ? `0 24px 48px rgba(0, 0, 0, 0.72), 0 0 36px ${palette.accentGlow}`
                      : "0 24px 48px rgba(0, 0, 0, 0.72)",
                }}
              >
                <Artwork
                  src={featuredTrack?.coverUrl}
                  alt={featuredTrack?.title || "Featured cover"}
                  className="w-full h-full"
                  displayWidth={320}
                  priority
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-end justify-between p-3.5"
                >
                  <span className="text-xs font-medium text-white truncate pr-2">
                    {featuredTrack?.title || "Play Track"}
                  </span>
                  <span className="w-9 h-9 rounded-full bg-[#FF1738] text-white flex items-center justify-center shrink-0 shadow-lg">
                    {isHeroPlaying ? (
                      <Pause className="w-4 h-4 fill-white" />
                    ) : (
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    )}
                  </span>
                </div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
});
