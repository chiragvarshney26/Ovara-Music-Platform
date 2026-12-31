import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Mic2, Play, Search } from "lucide-react";
import { musicService } from "../../services/musicService";
import { extractApiError } from "../../services/api";
import { useDebounce } from "../../hooks/useDebounce";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { TrackRow } from "../../components/music/TrackRow";
import { SongCardSkeleton, TrackRowSkeleton } from "../../components/common/Skeletons";
import { EmptyState } from "../../components/common/EmptyState";
import type { Artist, Song } from "../../types/music";

export function ArtistsPage() {
  const { setQueueAndPlay } = useAudioPlayer();
  const [artists, setArtists] = useState<Artist[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const debouncedTerm = useDebounce(searchTerm, 300);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(36);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const [selectedArtist, setSelectedArtist] = useState<Artist | null>(null);
  const [artistSongs, setArtistSongs] = useState<Song[]>([]);
  const [loadingTracks, setLoadingTracks] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setVisibleCount(36);
    musicService
      .getArtists(debouncedTerm.trim() || undefined, 160)
      .then((list) => {
        if (!cancelled) setArtists(list);
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err, "Could not load artists."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedTerm]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || visibleCount >= artists.length || loading || selectedArtist) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(artists.length, prev + 36));
        }
      },
      { rootMargin: "300px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [artists.length, loading, selectedArtist, visibleCount]);

  const openArtist = (artist: Artist) => {
    setSelectedArtist(artist);
    setLoadingTracks(true);
    musicService
      .getArtistDiscography(artist.name)
      .then(async (discog) => {
        if (discog.tracks.length > 0) {
          setArtistSongs(discog.tracks);
          return;
        }
        const tracks = await musicService.getArtistTracks(artist.name);
        if (tracks.length > 0) {
          setArtistSongs(tracks);
          return;
        }
        const res = await musicService.search(artist.name, 20);
        setArtistSongs(res.songs);
      })
      .catch(() => setArtistSongs([]))
      .finally(() => setLoadingTracks(false));
  };

  if (selectedArtist) {
    return (
      <div className="space-y-7">
        <button
          type="button"
          onClick={() => setSelectedArtist(null)}
          className="inline-flex items-center gap-2 text-sm text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>All Artists</span>
        </button>

        <div className="flex flex-col sm:flex-row sm:items-center gap-6 p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none">
          <ArtistAvatar
            src={selectedArtist.profileImage || selectedArtist.coverUrl}
            alt={selectedArtist.name}
            cropPosition={selectedArtist.cropPosition}
            imageVerificationStatus={selectedArtist.imageVerificationStatus}
            className="w-28 h-28 sm:w-36 sm:h-36 rounded-full shrink-0 border border-black/[0.1] dark:border-white/[0.1]"
            priority
          />
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#FF253A]">
              Artist · {selectedArtist.genre}
              {typeof selectedArtist.trackCount === "number"
                ? ` · ${selectedArtist.trackCount} songs`
                : ""}
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111111] dark:text-white tracking-tight">
              {selectedArtist.name}
            </h1>
            {artistSongs.length > 0 && (
              <button
                type="button"
                onClick={() => setQueueAndPlay(artistSongs, 0)}
                className="mt-2 inline-flex items-center gap-2 px-6 min-h-[44px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>Play Top Tracks</span>
              </button>
            )}
          </div>
        </div>

        {loadingTracks ? (
          <TrackRowSkeleton count={6} />
        ) : (
          <div className="space-y-1">
            {artistSongs.map((song, idx) => (
              <TrackRow key={song.id} song={song} queue={artistSongs} index={idx} showIndex subtitleExtra={song.album} />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#111111] dark:text-white tracking-tight">Artists</h1>
          <p className="text-sm text-[#666666] dark:text-[#A1A1A1] mt-1">
            Playback singers, composers, and icons.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter artists..."
            aria-label="Filter artists"
            className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/70 focus:outline-none focus:border-[#FF253A] shadow-xs dark:shadow-none"
          />
        </div>
      </div>

      {loading ? (
        <SongCardSkeleton count={12} />
      ) : error ? (
        <EmptyState icon={<Mic2 className="w-5 h-5" />} title="Artists unavailable" description={error} />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {artists.slice(0, visibleCount).map((artist, idx) => (
              <button
                key={artist.id}
                type="button"
                onClick={() => openArtist(artist)}
                className="group min-w-0 w-full overflow-hidden p-4 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.07] dark:border-white/[0.06] hover:border-black/[0.15] dark:hover:border-white/[0.14] text-center transition-colors shadow-xs dark:shadow-none"
              >
                <ArtistAvatar
                  src={artist.profileImage || artist.coverUrl}
                  alt={artist.name}
                  cropPosition={artist.cropPosition}
                  imageVerificationStatus={artist.imageVerificationStatus}
                  priority={idx < 12}
                  displayWidth={180}
                  className="w-24 h-24 rounded-full mx-auto mb-3 border border-black/[0.08] dark:border-white/[0.08] transition-transform duration-300 group-hover:scale-[1.04]"
                />
                <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{artist.name}</p>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">
                  {artist.genre}
                  {typeof artist.trackCount === "number" ? ` · ${artist.trackCount}` : ""}
                </p>
              </button>
            ))}
          </div>

          {visibleCount < artists.length && (
            <div ref={loadMoreRef} className="flex justify-center pt-2 pb-4">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => Math.min(artists.length, prev + 36))}
                className="px-6 min-h-[42px] rounded-xl bg-white dark:bg-white/[0.06] hover:bg-[#F0F0F0] dark:hover:bg-white/[0.12] border border-black/[0.1] dark:border-white/[0.1] text-[#111111] dark:text-white text-sm font-medium transition-colors shadow-xs dark:shadow-none"
              >
                Show More Artists ({Math.min(visibleCount, artists.length)} of {artists.length})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
