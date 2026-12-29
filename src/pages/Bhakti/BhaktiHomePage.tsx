import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Play, Search, Shuffle, Users } from "lucide-react";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { bhaktiService } from "../../services/bhaktiService";
import type { BhaktiArtist, BhaktiCategory, BhaktiOverviewResponse } from "../../types/bhakti";
import { Artwork } from "../../components/common/Artwork";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { OvaraPageLoader } from "../../components/common/Skeletons";
import { BHAKTI_ASSETS } from "./bhaktiAssets";
import { BhaktiSubNav, BhaktiTrackRow } from "./BhaktiSubNav";

const BHAJAN_CARD_COVER = "/src/assets/images/playlist_bhajan_1797613402542.webp";

interface DiscoveryCardSpec {
  slug: string;
  title: string;
  subtitle: string;
  fallbackCover: string;
  matchSlugs: string[];
}

const CORE_DISCOVERY_COLLECTIONS: DiscoveryCardSpec[] = [
  {
    slug: "krishna-bhajans",
    title: "Krishna Bhajans",
    subtitle: "Banke Bihari, Govind & Vrindavan melodies",
    fallbackCover: BHAKTI_ASSETS.krishnaFlute,
    matchSlugs: ["krishna-bhajans"],
  },
  {
    slug: "radha-krishna-bhajans",
    title: "Radha Krishna Bhajans",
    subtitle: "Sacred Barsana ras & Yugal Sarkar kirtans",
    fallbackCover: BHAKTI_ASSETS.krishnaFlute,
    matchSlugs: ["radha-krishna-bhajans"],
  },
  {
    slug: "ram-bhajans",
    title: "Ram Bhajans",
    subtitle: "Ayodhya dhuns, Ramcharitmanas & Siya Ram",
    fallbackCover: BHAKTI_ASSETS.kirtanSanctuary,
    matchSlugs: ["ram-bhajans"],
  },
  {
    slug: "shiv-bhajans",
    title: "Shiv Bhajans",
    subtitle: "Om Namah Shivaya, Tandav & Kailash dhyan",
    fallbackCover: BHAKTI_ASSETS.shivMeditation,
    matchSlugs: ["shiv-bhajans"],
  },
  {
    slug: "hanuman-bhajans",
    title: "Hanuman Bhajans",
    subtitle: "Hanuman Chalisa, Bajrang Baan & Sankat Mochan",
    fallbackCover: BHAKTI_ASSETS.kirtanSanctuary,
    matchSlugs: ["hanuman-bhajans"],
  },
  {
    slug: "mata-rani-durga-bhajans",
    title: "Mata Rani Bhajans",
    subtitle: "Navratri bhents, Durga Stuti & Vaishno Devi",
    fallbackCover: BHAKTI_ASSETS.morningAarti,
    matchSlugs: ["mata-rani-durga-bhajans"],
  },
  {
    slug: "aarti-and-mantras",
    title: "Aarti and Mantras",
    subtitle: "Temple aartis, Gayatri & Mahamrityunjaya chants",
    fallbackCover: BHAKTI_ASSETS.morningAarti,
    matchSlugs: ["aarti-and-mantras"],
  },
  {
    slug: "morning-and-evening-bhajans",
    title: "Morning and Evening Bhajans",
    subtitle: "Dawn prabhati bhajans & peaceful Sandhya prayers",
    fallbackCover: BHAKTI_ASSETS.heroSanctuary,
    matchSlugs: ["morning-bhajans", "aarti-and-mantras"],
  },
];

export function BhaktiHomePage() {
  const { setQueueAndPlay } = useAudioPlayer();

  const [overview, setOverview] = useState<BhaktiOverviewResponse | null>(null);
  const [allArtists, setAllArtists] = useState<BhaktiArtist[]>([]);
  const [loading, setLoading] = useState(true);
  const [singerQuery, setSingerQuery] = useState("");
  const [singerScope, setSingerScope] = useState<"masters" | "all">("masters");

  useEffect(() => {
    let active = true;
    Promise.all([bhaktiService.getOverview(), bhaktiService.getArtists(undefined, 140)])
      .then(([ov, artists]) => {
        if (!active) return;
        setOverview(ov);
        setAllArtists(artists);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const displayedSingers = useMemo(() => {
    const source =
      allArtists.length > 0
        ? allArtists
        : overview?.featuredArtists || [];

    const q = singerQuery.trim().toLowerCase();
    if (q) {
      return source.filter(
        (artist) =>
          artist.name.toLowerCase().includes(q) ||
          artist.role.toLowerCase().includes(q) ||
          artist.tradition.toLowerCase().includes(q) ||
          artist.deitySpecialty.some((d) => d.toLowerCase().includes(q))
      );
    }

    if (singerScope === "masters") {
      const masters = source.filter((a) => a.isFeaturedMaster);
      return masters.length > 0 ? masters : source;
    }

    return source;
  }, [allArtists, overview?.featuredArtists, singerQuery, singerScope]);

  const mastersCount = useMemo(() => {
    const source = allArtists.length > 0 ? allArtists : overview?.featuredArtists || [];
    return source.filter((a) => a.isFeaturedMaster).length;
  }, [allArtists, overview?.featuredArtists]);

  const coreDiscoveryItems = useMemo(() => {
    const categoriesBySlug = new Map<string, BhaktiCategory>();
    for (const c of overview?.categories || []) {
      categoriesBySlug.set(c.slug, c);
    }

    return CORE_DISCOVERY_COLLECTIONS.map((spec) => {
      const matchedCats = spec.matchSlugs
        .map((s) => categoriesBySlug.get(s))
        .filter((c): c is BhaktiCategory => Boolean(c));
      const primaryCat = matchedCats[0];
      const combinedCount =
        spec.slug === "morning-and-evening-bhajans"
          ? matchedCats.reduce((sum, c) => sum + c.trackCount, 0)
          : primaryCat?.trackCount || 0;
      const combinedPlayable =
        spec.slug === "morning-and-evening-bhajans"
          ? matchedCats.reduce((sum, c) => sum + c.playableCount, 0)
          : primaryCat?.playableCount || 0;

      return {
        ...spec,
        coverUrl: primaryCat?.coverImage || spec.fallbackCover,
        trackCount: combinedCount,
        playableCount: combinedPlayable,
      };
    });
  }, [overview?.categories]);

  const secondaryCategories = useMemo(() => {
    const coreSet = new Set(CORE_DISCOVERY_COLLECTIONS.map((c) => c.slug));
    coreSet.add("morning-bhajans");
    return (overview?.categories || []).filter((c) => !coreSet.has(c.slug));
  }, [overview?.categories]);

  const playableQueue = useMemo(() => {
    const tracks = overview?.featuredBhajans || [];
    return tracks.filter((s) => s.fullPlaybackAvailable !== false);
  }, [overview?.featuredBhajans]);

  const handlePlayAll = () => {
    const target = playableQueue.length > 0 ? playableQueue : overview?.featuredBhajans || [];
    if (target.length > 0) setQueueAndPlay(target, 0);
  };

  const handleShuffle = () => {
    const target = playableQueue.length > 0 ? playableQueue : overview?.featuredBhajans || [];
    if (target.length === 0) return;
    const shuffled = [...target].sort(() => Math.random() - 0.5);
    setQueueAndPlay(shuffled, 0);
  };

  if (loading) {
    return (
      <div className="space-y-8">
        <OvaraPageLoader label="loading bhajan collection" />
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 animate-pulse">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="h-52 rounded-2xl bg-black/[0.05] dark:bg-white/[0.04]" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-11 pb-8">
      <BhaktiSubNav isRoot />

      {/* Dedicated Bhajan Collection Hero */}
      <section className="relative rounded-3xl overflow-hidden border border-black/[0.09] dark:border-[#F5B942]/20 bg-[#0E0A08] shadow-md dark:shadow-none">
        <img
          src={BHAKTI_ASSETS.heroSanctuary}
          alt="Bhajan Collection temple sanctuary"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#080808] via-[#17090A]/90 to-[#080808]/65"
        />

        <div className="relative z-10 p-6 sm:p-9 lg:p-10 flex flex-col md:flex-row md:items-end gap-6 sm:gap-8">
          <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl overflow-hidden border border-[#F5B942]/30 bg-[#120D0A] shadow-2xl shrink-0">
            <img
              src={BHAJAN_CARD_COVER}
              alt="Bhajan Collection"
              className="w-full h-full object-cover"
            />
          </div>

          <div className="flex-1 min-w-0 space-y-4">
            <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold text-[#FFF4E0] leading-[1.1]">
              Bhajan Collection
            </h1>

            <p className="text-sm sm:text-base text-white/75 leading-relaxed max-w-2xl">
              Bhajans, aartis, mantras, and live kirtans across revered singers and traditions.
            </p>

            {overview && (
              <p className="text-xs text-[#F5B942]/85 tabular-nums">
                {overview.stats.totalBhajans.toLocaleString()} bhajans ·{" "}
                {allArtists.length || overview.stats.artistCount} singers
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handlePlayAll}
                className="inline-flex items-center gap-2 px-5 h-11 rounded-2xl bg-[#FF253A] hover:bg-[#E01B2E] text-white text-sm font-bold shadow-[0_10px_28px_rgba(255,37,58,0.35)] transition-all active:scale-95 whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>Play All</span>
              </button>

              <button
                type="button"
                onClick={handleShuffle}
                className="inline-flex items-center gap-2 px-5 h-11 rounded-2xl bg-[#FF7A18]/15 hover:bg-[#FF7A18]/25 text-[#FFF4E0] border border-[#F5B942]/35 text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Shuffle className="w-4 h-4 text-[#F5B942]" />
                <span>Shuffle Flow</span>
              </button>

              <Link
                to="/playlists/bhajan-collection/experience/morning-bhakti"
                className="inline-flex items-center gap-1.5 px-4 h-11 rounded-2xl text-sm font-medium text-[#F5B942] hover:text-[#FFF4E0] hover:bg-white/[0.06] transition-colors whitespace-nowrap"
              >
                <span>Morning Bhakti Queue</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Primary Centerpiece: Explore Bhajan Singers */}
      <section className="space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-[#FFF4E0]">
              Bhajan Singers
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-60">
              <Search className="w-4 h-4 text-[#B45309]/75 dark:text-[#F5B942]/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={singerQuery}
                onChange={(e) => setSingerQuery(e.target.value)}
                placeholder="Find singer or deity..."
                aria-label="Filter bhajan singers"
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-white dark:bg-[#121010] border border-black/[0.1] dark:border-white/[0.1] text-sm text-[#111111] dark:text-[#FFF4E0] placeholder:text-[#666666]/70 dark:placeholder:text-white/40 focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
              />
            </div>

            <div className="inline-flex rounded-xl bg-white dark:bg-[#121010] p-1 border border-black/[0.09] dark:border-white/[0.08] shadow-xs dark:shadow-none">
              <button
                type="button"
                onClick={() => setSingerScope("masters")}
                className={`px-3 h-8 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  singerScope === "masters" && !singerQuery.trim()
                    ? "bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#080808]"
                    : "text-[#666666] hover:text-[#111111] dark:text-white/65 dark:hover:text-white"
                }`}
              >
                Featured Singers ({mastersCount})
              </button>
              <button
                type="button"
                onClick={() => setSingerScope("all")}
                className={`px-3 h-8 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  singerScope === "all" || singerQuery.trim()
                    ? "bg-[#FF253A] text-white"
                    : "text-[#666666] hover:text-[#111111] dark:text-white/65 dark:hover:text-white"
                }`}
              >
                All Singers ({allArtists.length})
              </button>
            </div>

            <Link
              to="/playlists/bhajan-collection/singers"
              className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl bg-black/[0.05] hover:bg-black/[0.1] dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-xs font-semibold text-[#B45309] dark:text-[#F5B942] transition-colors whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Full Directory</span>
            </Link>
          </div>
        </div>

        {displayedSingers.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#121010] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none p-8 text-center space-y-2">
            <p className="text-sm font-medium text-[#111111] dark:text-[#FFF4E0]">
              No bhajan singers matched &ldquo;{singerQuery}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => setSingerQuery("")}
              className="px-4 h-9 rounded-xl bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#080808] text-xs font-bold"
            >
              Show All Singers
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {displayedSingers.map((artist) => (
              <Link
                key={artist.slug}
                to={`/playlists/bhajan-collection/singer/${artist.slug}`}
                className="group rounded-2xl p-4 bg-white hover:bg-[#FFF9F2] dark:bg-[#110F0E] dark:hover:bg-[#191310] border border-black/[0.08] hover:border-[#D97706]/45 dark:border-white/[0.07] dark:hover:border-[#F5B942]/40 shadow-xs dark:shadow-none transition-all flex flex-col items-center text-center space-y-3"
              >
                <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full overflow-hidden bg-[#ECEAE6] dark:bg-[#1D1612] border border-[#D97706]/25 group-hover:border-[#D97706]/60 dark:border-[#F5B942]/25 dark:group-hover:border-[#FF7A18]/60 transition-colors">
                  <ArtistAvatar
                    src={artist.profileImage || artist.imageUrl}
                    alt={artist.name}
                    cropPosition={artist.cropPosition}
                    imageVerificationStatus={artist.imageVerificationStatus}
                    variant="bhakti"
                    className="w-full h-full rounded-full group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <div className="w-full min-w-0 space-y-1">
                  <h3 className="font-display text-sm sm:text-base font-bold text-[#111111] dark:text-[#FFF4E0] truncate group-hover:text-[#B45309] dark:group-hover:text-[#F5B942] transition-colors">
                    {artist.name}
                  </h3>
                  <p className="text-xs text-[#C2410C] dark:text-[#FF7A18]/90 truncate">
                    {artist.deitySpecialty.slice(0, 2).join(" · ") || artist.role}
                  </p>
                  <p className="text-[11px] text-[#666666] dark:text-white/55 tabular-nums">
                    {artist.trackCount} {artist.trackCount === 1 ? "bhajan" : "bhajans"}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Deity & Daily Devotional Collections */}
      <section className="space-y-5 pt-2 border-t border-black/[0.08] dark:border-white/[0.08]">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-[#FFF4E0]">
            Deity & Daily Devotional Collections
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {coreDiscoveryItems.map((col) => (
            <Link
              key={col.slug}
              to={`/playlists/bhajan-collection/category/${col.slug}`}
              className="group rounded-2xl overflow-hidden bg-white hover:bg-[#FFF9F2] dark:bg-[#110F0E] dark:hover:bg-[#191310] border border-black/[0.08] hover:border-[#D97706]/45 dark:border-white/[0.07] dark:hover:border-[#FF7A18]/45 shadow-xs dark:shadow-none transition-all"
            >
              <div className="aspect-[16/10] overflow-hidden bg-[#ECEAE6] dark:bg-[#1A1410]">
                <Artwork
                  src={col.coverUrl}
                  alt={col.title}
                  className="w-full h-full group-hover:scale-105 transition-transform duration-500"
                />
              </div>
              <div className="p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-bold text-[#111111] dark:text-[#FFF4E0] group-hover:text-[#B45309] dark:group-hover:text-[#F5B942] truncate transition-colors">
                    {col.title}
                  </h3>
                  <ArrowRight className="w-4 h-4 text-[#666666] dark:text-white/40 group-hover:text-[#D97706] dark:group-hover:text-[#FF7A18] shrink-0 transition-colors" />
                </div>
                <p className="text-xs text-[#666666] dark:text-white/60 line-clamp-1">{col.subtitle}</p>
                <p className="text-[11px] text-[#B45309] dark:text-[#F5B942]/80 tabular-nums pt-0.5">
                  {col.trackCount} bhajans
                </p>
              </div>
            </Link>
          ))}
        </div>

        {secondaryCategories.length > 0 && (
          <div className="space-y-3 pt-2">
            <h3 className="text-sm font-semibold text-[#4A4A4A] dark:text-white/75">
              More Devotional Traditions & Live Kirtans
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {secondaryCategories.map((cat) => (
                <Link
                  key={cat.slug}
                  to={`/playlists/bhajan-collection/category/${cat.slug}`}
                  className="group flex items-center gap-3.5 p-3 rounded-2xl bg-white hover:bg-[#FFF9F2] dark:bg-[#110F0E] dark:hover:bg-[#191310] border border-black/[0.08] hover:border-[#D97706]/40 dark:border-white/[0.06] dark:hover:border-[#F5B942]/35 shadow-xs dark:shadow-none transition-all"
                >
                  <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#ECEAE6] dark:bg-[#1A1410] shrink-0">
                    <Artwork src={cat.coverImage} alt={cat.title} className="w-full h-full" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-display text-sm font-bold text-[#111111] dark:text-[#FFF4E0] group-hover:text-[#B45309] dark:group-hover:text-[#F5B942] truncate">
                      {cat.title}
                    </p>
                    <p className="text-xs text-[#666666] dark:text-white/55 truncate mt-0.5">
                      {cat.deityFocus} · {cat.trackCount} tracks
                    </p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#666666] dark:text-white/35 group-hover:text-[#D97706] dark:group-hover:text-[#FF7A18] shrink-0" />
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Popular Verified Bhajans */}
      {overview && overview.featuredBhajans.length > 0 && (
        <section className="space-y-4 pt-2 border-t border-black/[0.08] dark:border-white/[0.08]">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-[#FFF4E0]">
                Popular Bhajans
              </h2>
            </div>
            <button
              type="button"
              onClick={handlePlayAll}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white dark:bg-[#FF7A18] dark:hover:bg-[#E86510] dark:text-[#080808] text-xs font-bold transition-colors shrink-0 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Play All</span>
            </button>
          </div>

          <div className="space-y-1">
            {overview.featuredBhajans.map((song, idx) => (
              <BhaktiTrackRow
                key={song.id}
                song={song}
                index={idx}
                queue={overview.featuredBhajans}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
