import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, Disc3, Play, Search } from "lucide-react";
import { musicService } from "../../services/musicService";
import { extractApiError } from "../../services/api";
import { useDebounce } from "../../hooks/useDebounce";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { Artwork } from "../../components/common/Artwork";
import { TrackRow } from "../../components/music/TrackRow";
import { SongCardSkeleton, TrackRowSkeleton } from "../../components/common/Skeletons";
import { EmptyState } from "../../components/common/EmptyState";
import type { Album, Song } from "../../types/music";

export function AlbumsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const albumParam = searchParams.get("album");
  const { setQueueAndPlay } = useAudioPlayer();

  const [albums, setAlbums] = useState<Album[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const debouncedTerm = useDebounce(searchTerm, 300);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedAlbum, setSelectedAlbum] = useState<Album | null>(null);
  const [tracks, setTracks] = useState<Song[]>([]);
  const [loadingTracks, setLoadingTracks] = useState(false);

  const openAlbum = (album: Album) => {
    setSelectedAlbum(album);
    setSearchParams({ album: album.id }, { replace: true });
    setLoadingTracks(true);
    musicService
      .getAlbumTracks(album.id)
      .then(async (list) => {
        if (list.length > 0) {
          setTracks(list);
          return;
        }
        const byTitle = await musicService.getAlbumTracks(album.title);
        setTracks(byTitle);
      })
      .catch(() => setTracks([]))
      .finally(() => setLoadingTracks(false));
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    musicService
      .getAlbums(debouncedTerm.trim() || undefined)
      .then((list) => {
        if (cancelled) return;
        setAlbums(list);
        if (albumParam && !selectedAlbum) {
          const found = list.find((a) => a.id === albumParam);
          if (found) openAlbum(found);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err, "Unable to load albums."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedTerm]);

  if (selectedAlbum) {
    return (
      <div className="space-y-7">
        <button
          type="button"
          onClick={() => {
            setSelectedAlbum(null);
            setSearchParams({}, { replace: true });
          }}
          className="inline-flex items-center gap-2 text-sm text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>All Albums</span>
        </button>

        <div className="flex flex-col sm:flex-row sm:items-end gap-6 p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none">
          <Artwork
            src={selectedAlbum.coverUrl}
            alt={selectedAlbum.title}
            className="w-32 h-32 sm:w-44 sm:h-44 rounded-2xl shrink-0 shadow-lg dark:shadow-2xl"
            priority
          />
          <div className="space-y-2 min-w-0">
            <p className="text-xs font-medium text-[#FF253A]">
              Album{selectedAlbum.releaseYear ? ` · ${selectedAlbum.releaseYear}` : ""}
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111111] dark:text-white tracking-tight">
              {selectedAlbum.title}
            </h1>
            <p className="text-sm text-[#666666] dark:text-[#A1A1A1]">
              {selectedAlbum.artist} · {selectedAlbum.genre}
            </p>
            {tracks.length > 0 && (
              <button
                type="button"
                onClick={() => setQueueAndPlay(tracks, 0)}
                className="mt-3 inline-flex items-center gap-2 px-6 min-h-[44px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>Play Album</span>
              </button>
            )}
          </div>
        </div>

        {loadingTracks ? (
          <TrackRowSkeleton count={8} />
        ) : tracks.length === 0 ? (
          <EmptyState
            icon={<Disc3 className="w-5 h-5" />}
            title="No tracks found"
            description="No tracks matched this album entry."
          />
        ) : (
          <div className="space-y-1">
            {tracks.map((song, idx) => (
              <TrackRow key={song.id} song={song} queue={tracks} index={idx} showIndex />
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
          <h1 className="font-display text-3xl font-bold text-[#111111] dark:text-white tracking-tight">Albums</h1>
          <p className="text-sm text-[#666666] dark:text-[#A1A1A1] mt-1">
            Soundtracks and studio albums.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter albums or movies..."
            aria-label="Filter albums"
            className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/70 focus:outline-none focus:border-[#FF253A] shadow-xs dark:shadow-none"
          />
        </div>
      </div>

      {loading ? (
        <SongCardSkeleton count={12} />
      ) : error ? (
        <EmptyState icon={<Disc3 className="w-5 h-5" />} title="Albums unavailable" description={error} />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-4">
          {albums.map((album) => (
            <button
              key={album.id}
              type="button"
              onClick={() => openAlbum(album)}
              className="group min-w-0 w-full overflow-hidden text-left p-2.5 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F0F0F0] dark:hover:bg-[#191919] border border-black/[0.07] dark:border-white/[0.06] hover:border-black/[0.15] dark:hover:border-white/[0.14] transition-colors shadow-xs dark:shadow-none"
            >
              <div className="aspect-square rounded-xl overflow-hidden bg-[#EAEAEA] dark:bg-[#191919] mb-3">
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
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
