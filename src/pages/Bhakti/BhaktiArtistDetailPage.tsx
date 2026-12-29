import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Disc3, ListMusic, Play, Search, Shuffle, Sparkles, X } from "lucide-react";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { bhaktiService } from "../../services/bhaktiService";
import type { BhaktiArtist } from "../../types/bhakti";
import type { Song } from "../../types/music";
import { Artwork } from "../../components/common/Artwork";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { BhaktiSubNav, BhaktiTrackRow } from "./BhaktiSubNav";

type ArtistSortMode = "popular" | "newest" | "title" | "duration";

export function BhaktiArtistDetailPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { setQueueAndPlay } = useAudioPlayer();

  const [artist, setArtist] = useState<BhaktiArtist | null>(null);
  const [recommendations, setRecommendations] = useState<{
    tracks: Song[];
    contextSummary: string;
  }>({ tracks: [], contextSummary: "" });
  const [loading, setLoading] = useState(true);

  const [trackQuery, setTrackQuery] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState("all");
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<ArtistSortMode>("popular");
  const [visibleCount, setVisibleCount] = useState(50);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setTrackQuery("");
    setSelectedLanguage("all");
    setSelectedAlbum(null);
    setSortBy("popular");
    setVisibleCount(50);

    bhaktiService
      .getArtistProfile(slug)
      .then((res) => {
        if (!active) return;
        setArtist(res.artist);
        setRecommendations(res.recommendations);
      })
      .catch(() => {
        if (active) setArtist(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const availableLanguages = useMemo(() => {
    if (!artist) return [];
    const langs = new Set<string>();
    for (const track of artist.popularBhajans) {
      if (track.language) langs.add(track.language);
    }
    return Array.from(langs);
  }, [artist]);

  const topPopularHighlights = useMemo(() => {
    if (!artist) return [];
    return artist.popularBhajans.slice(0, 5);
  }, [artist]);

  const filteredTracks = useMemo(() => {
    if (!artist) return [];
    let list = [...artist.popularBhajans];

    if (selectedAlbum) {
      const targetAlb = selectedAlbum.toLowerCase();
      list = list.filter((t) => (t.album || "").toLowerCase() === targetAlb);
    }
    if (selectedLanguage !== "all") {
      const targetLang = selectedLanguage.toLowerCase();
      list = list.filter((t) => (t.language || "").toLowerCase() === targetLang);
    }
    if (trackQuery.trim()) {
      const q = trackQuery.trim().toLowerCase();
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.album || "").toLowerCase().includes(q) ||
          (t.deity || "").toLowerCase().includes(q) ||
          (t.mood || "").toLowerCase().includes(q)
      );
    }

    if (sortBy === "newest") {
      list.sort((a, b) => (b.releaseYear || "").localeCompare(a.releaseYear || ""));
    } else if (sortBy === "title") {
      list.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === "duration") {
      list.sort((a, b) => b.duration - a.duration);
    }

    return list;
  }, [artist, selectedAlbum, selectedLanguage, trackQuery, sortBy]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-10 rounded-xl bg-black/[0.05] dark:bg-white/[0.04] w-1/2" />
        <div className="h-56 rounded-3xl bg-black/[0.06] dark:bg-[#16100B]" />
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-16 rounded-2xl bg-black/[0.05] dark:bg-white/[0.04]" />
          ))}
        </div>
      </div>
    );
  }

  if (!artist) {
    return (
      <div className="space-y-6 pb-8">
        <BhaktiSubNav currentLabel="Singer Not Found" />
        <div className="rounded-3xl bg-white dark:bg-[#110F0E] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none p-10 text-center space-y-3">
          <h1 className="font-display text-2xl font-bold text-[#111111] dark:text-[#FFF4E0]">Bhajan Singer Not Found</h1>
          <p className="text-sm text-[#666666] dark:text-white/60">
            We could not locate this devotional artist in the Bhajan Collection.
          </p>
          <Link
            to="/playlists/bhajan-collection"
            className="inline-flex items-center gap-2 px-5 h-10 rounded-xl bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#080808] text-sm font-bold"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Bhajan Collection</span>
          </Link>
        </div>
      </div>
    );
  }

  const playAll = (tracks: Song[]) => {
    if (tracks.length === 0) return;
    setQueueAndPlay(tracks, 0);
  };

  const shufflePlay = (tracks: Song[]) => {
    if (tracks.length === 0) return;
    const shuffled = [...tracks].sort(() => Math.random() - 0.5);
    setQueueAndPlay(shuffled, 0);
  };

  return (
    <div className="space-y-9 pb-8">
      <BhaktiSubNav currentLabel={artist.name} />

      <div className="flex items-center justify-between gap-4">
        <Link
          to="/playlists/bhajan-collection"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#666666] hover:text-[#B45309] dark:text-white/65 dark:hover:text-[#F5B942] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Explore Bhajan Singers</span>
        </Link>
        <Link
          to="/playlists/bhajan-collection/singers"
          className="text-xs font-medium text-[#B45309] hover:text-[#92400E] dark:text-[#F5B942]/80 dark:hover:text-[#F5B942] transition-colors"
        >
          All Bhajan Singers Directory
        </Link>
      </div>

      {/* Artist Biography & Controls Header */}
      <section className="rounded-3xl bg-gradient-to-br from-[#FFF7ED] via-white to-[#FAFAFA] dark:from-[#2E0A10]/70 dark:via-[#140E0A] dark:to-[#080808] border border-black/[0.08] dark:border-[#F5B942]/20 shadow-md dark:shadow-none p-6 sm:p-8 flex flex-col md:flex-row gap-6 items-start md:items-end">
        <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-full overflow-hidden bg-[#ECEAE6] dark:bg-[#1D1510] border-2 border-[#D97706]/30 dark:border-[#F5B942]/35 shadow-2xl shrink-0">
          <ArtistAvatar
            src={artist.profileImage || artist.imageUrl}
            alt={artist.name}
            cropPosition={artist.cropPosition}
            imageVerificationStatus={artist.imageVerificationStatus}
            variant="bhakti"
            className="w-full h-full rounded-full"
            priority
          />
        </div>

        <div className="flex-1 min-w-0 space-y-3">
          <p className="text-xs font-semibold text-[#B45309] dark:text-[#F5B942]">
            {artist.role} · {artist.tradition}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111111] dark:text-[#FFF4E0]">
            {artist.name}
          </h1>
          <p className="text-sm text-[#4A4A4A] dark:text-white/80 leading-relaxed max-w-3xl">{artist.bio}</p>
          <p className="text-xs text-[#666666] dark:text-white/60 tabular-nums">
            {artist.deitySpecialty.join(", ")} · {artist.trackCount} bhajans
            {artist.languages.length > 0 ? ` · ${artist.languages.join(", ")}` : ""}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={artist.popularBhajans.length === 0}
              onClick={() => playAll(artist.popularBhajans)}
              className="inline-flex items-center gap-2 px-5 h-10 rounded-xl bg-[#FF253A] hover:bg-[#E01B2E] disabled:opacity-40 text-white text-sm font-bold transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>Play All</span>
            </button>

            <button
              type="button"
              disabled={artist.popularBhajans.length === 0}
              onClick={() => shufflePlay(artist.popularBhajans)}
              className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-[#D97706]/10 hover:bg-[#D97706]/18 text-[#9A3412] border border-[#D97706]/30 dark:bg-[#FF7A18]/15 dark:hover:bg-[#FF7A18]/25 disabled:opacity-40 dark:text-[#FFF4E0] dark:border-[#F5B942]/30 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Shuffle className="w-4 h-4 text-[#B45309] dark:text-[#F5B942]" />
              <span>Shuffle</span>
            </button>
          </div>
        </div>
      </section>

      {/* Popular Bhajans Top Highlights */}
      {topPopularHighlights.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold text-[#111111] dark:text-[#FFF4E0]">Popular Bhajans</h2>
            <button
              type="button"
              onClick={() => playAll(topPopularHighlights)}
              className="text-xs font-semibold text-[#B45309] hover:text-[#111111] dark:text-[#F5B942] dark:hover:text-[#FFF4E0] inline-flex items-center gap-1"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Play Top {topPopularHighlights.length}</span>
            </button>
          </div>
          <div className="space-y-1">
            {topPopularHighlights.map((song, idx) => (
              <BhaktiTrackRow
                key={`pop-${song.id}`}
                song={song}
                index={idx}
                queue={topPopularHighlights}
              />
            ))}
          </div>
        </section>
      )}

      {/* Albums & Devotional Collections */}
      {(artist.featuredAlbums.length > 0 || artist.playlists.length > 0) && (
        <section className="space-y-6">
          {artist.playlists.length > 0 && (
            <div className="space-y-3">
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-[#FFF4E0] flex items-center gap-2">
                <ListMusic className="w-5 h-5 text-[#B45309] dark:text-[#F5B942]" />
                <span>Devotional Collections</span>
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {artist.playlists.map((pl) => (
                  <div
                    key={pl.slug}
                    className="rounded-2xl bg-white dark:bg-[#110F0E] border border-black/[0.08] dark:border-[#F5B942]/18 shadow-xs dark:shadow-none p-5 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <h3 className="font-display text-base font-bold text-[#111111] dark:text-[#FFF4E0] truncate">
                        {pl.title}
                      </h3>
                      <p className="text-xs text-[#666666] dark:text-white/60 line-clamp-2">{pl.subtitle}</p>
                      <p className="text-xs text-[#B45309] dark:text-[#F5B942]/85 tabular-nums pt-1">
                        {pl.tracks.length} bhajans
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQueueAndPlay(pl.tracks, 0)}
                      aria-label={`Play ${pl.title}`}
                      className="w-11 h-11 rounded-full bg-[#D97706] hover:bg-[#B45309] text-white dark:bg-[#FF7A18] dark:hover:bg-[#E86510] dark:text-[#080808] flex items-center justify-center shrink-0 transition-transform active:scale-95"
                    >
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {artist.featuredAlbums.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-xl font-bold text-[#111111] dark:text-[#FFF4E0] flex items-center gap-2">
                  <Disc3 className="w-5 h-5 text-[#D97706] dark:text-[#FF7A18]" />
                  <span>Albums & Temple Releases</span>
                </h2>
                {selectedAlbum && (
                  <button
                    type="button"
                    onClick={() => setSelectedAlbum(null)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#B45309] hover:text-[#111111] dark:text-[#F5B942] dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Clear album filter</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                {artist.featuredAlbums.map((alb) => {
                  const isActiveAlbum =
                    selectedAlbum?.toLowerCase() === alb.title.toLowerCase();
                  return (
                    <button
                      key={alb.title}
                      type="button"
                      onClick={() =>
                        setSelectedAlbum((prev) =>
                          prev?.toLowerCase() === alb.title.toLowerCase() ? null : alb.title
                        )
                      }
                      className={`group text-left rounded-2xl p-3 border transition-all space-y-2.5 shadow-xs dark:shadow-none ${
                        isActiveAlbum
                          ? "bg-[#FFF7ED] border-[#D97706] dark:bg-[#22140D] dark:border-[#FF7A18]"
                          : "bg-white hover:bg-[#FFF9F2] border-black/[0.08] hover:border-[#D97706]/40 dark:bg-[#110F0E] dark:hover:bg-[#191310] dark:border-white/[0.06] dark:hover:border-[#F5B942]/35"
                      }`}
                    >
                      <div className="aspect-square rounded-xl overflow-hidden bg-[#ECEAE6] dark:bg-[#1D1510]">
                        <Artwork
                          src={alb.coverUrl}
                          alt={alb.title}
                          className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#111111] dark:text-[#FFF4E0] truncate">{alb.title}</p>
                        <p className="text-xs text-[#666666] dark:text-white/55 truncate">
                          {alb.trackCount} {alb.trackCount === 1 ? "track" : "tracks"}
                          {alb.releaseYear ? ` · ${alb.releaseYear}` : ""}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Complete Verified Bhajans with Search & Sorting */}
      <section className="space-y-4 pt-2 border-t border-black/[0.08] dark:border-white/[0.08]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-[#111111] dark:text-[#FFF4E0]">
              All Bhajans by {artist.name} ({filteredTracks.length})
            </h2>
            {selectedAlbum && (
              <p className="text-xs text-[#B45309] dark:text-[#F5B942] mt-0.5">
                Filtered by album: {selectedAlbum}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="w-4 h-4 text-[#B45309]/75 dark:text-[#F5B942]/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={trackQuery}
                onChange={(e) => setTrackQuery(e.target.value)}
                placeholder="Search singer's bhajans..."
                aria-label={`Search bhajans by ${artist.name}`}
                className="w-full h-9 pl-9 pr-3 rounded-xl bg-white dark:bg-[#121010] border border-black/[0.1] dark:border-white/[0.1] text-xs text-[#111111] dark:text-[#FFF4E0] placeholder:text-[#666666]/70 dark:placeholder:text-white/40 focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
              />
            </div>

            {availableLanguages.length > 1 && (
              <select
                value={selectedLanguage}
                onChange={(e) => setSelectedLanguage(e.target.value)}
                aria-label="Filter by language"
                className="h-9 px-3 rounded-xl bg-white dark:bg-[#121010] border border-black/[0.1] dark:border-white/[0.1] text-xs text-[#111111] dark:text-[#FFF4E0] focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
              >
                <option value="all">All Languages</option>
                {availableLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            )}

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ArtistSortMode)}
              aria-label="Sort artist bhajans"
              className="h-9 px-3 rounded-xl bg-white dark:bg-[#121010] border border-black/[0.1] dark:border-white/[0.1] text-xs text-[#111111] dark:text-[#FFF4E0] focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
            >
              <option value="popular">Sort: Popular</option>
              <option value="newest">Sort: Newest</option>
              <option value="title">Sort: Title (A–Z)</option>
              <option value="duration">Sort: Longest</option>
            </select>

            <button
              type="button"
              disabled={filteredTracks.length === 0}
              onClick={() => playAll(filteredTracks)}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white dark:bg-[#FF7A18] dark:hover:bg-[#E86510] disabled:opacity-40 dark:text-[#080808] text-xs font-bold whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Play List</span>
            </button>
          </div>
        </div>

        {filteredTracks.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#110F0E] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none p-8 text-center space-y-3">
            <p className="text-sm text-[#111111] dark:text-[#FFF4E0]">
              No bhajans matched your current search or filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setTrackQuery("");
                setSelectedLanguage("all");
                setSelectedAlbum(null);
                setSortBy("popular");
              }}
              className="px-4 h-9 rounded-xl bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#080808] text-xs font-bold"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              {filteredTracks.slice(0, visibleCount).map((song, idx) => (
                <BhaktiTrackRow
                  key={song.id}
                  song={song}
                  index={idx}
                  queue={filteredTracks}
                />
              ))}
            </div>
            {visibleCount < filteredTracks.length && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 50)}
                  className="px-6 h-10 rounded-xl bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#D97706]/35 text-[#9A3412] dark:bg-[#3B0B14]/70 dark:hover:bg-[#5C1420] dark:border-[#F5B942]/30 text-xs font-semibold dark:text-[#FFF4E0] transition-colors"
                >
                  Load More Bhajans ({Math.min(visibleCount, filteredTracks.length)} of {filteredTracks.length})
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Related Devotional Recommendations */}
      {recommendations.tracks.length > 0 && (
        <section className="space-y-4 pt-2 border-t border-black/[0.08] dark:border-white/[0.08]">
          <div>
            <h2 className="font-display text-xl font-bold text-[#111111] dark:text-[#FFF4E0]">
              {recommendations.contextSummary || "Similar Devotional Music"}
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {recommendations.tracks.map((song, idx) => (
              <BhaktiTrackRow
                key={song.id}
                song={song}
                index={idx}
                queue={recommendations.tracks}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
