import { Link } from "react-router-dom";
import { ArrowRight, Clock, Disc3, Heart, ListMusic, Mic2, Trash2 } from "lucide-react";
import { useLibrary } from "../../context/LibraryContext";
import { TrackRow } from "../../components/music/TrackRow";
import { PlaylistCard } from "../../components/music/PlaylistCard";
import { EmptyState } from "../../components/common/EmptyState";

export function LibraryPage() {
  const { likedSongs, recentlyPlayed, userPlaylists, clearRecentlyPlayed } = useLibrary();

  return (
    <div className="space-y-9">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#111111] dark:text-white tracking-tight">Library</h1>
        <p className="text-sm text-[#666666] dark:text-[#A1A1A1] mt-1">
          Your saved songs, custom playlists, and listening history.
        </p>
      </div>

      {/* Quick Collection Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Link
          to="/liked"
          className="p-5 rounded-2xl bg-[#FFF1F3] dark:bg-[#191012] border border-[#FF253A]/25 hover:border-[#FF253A]/60 transition-colors flex flex-col justify-between min-h-[120px]"
        >
          <Heart className="w-6 h-6 text-[#FF253A] fill-[#FF253A]" />
          <div>
            <p className="font-display text-lg font-bold text-[#111111] dark:text-white">Liked Songs</p>
            <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5 tabular-nums">{likedSongs.length} tracks</p>
          </div>
        </Link>

        <Link
          to="/playlists"
          className="p-5 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.2] dark:hover:border-white/[0.2] shadow-xs dark:shadow-none transition-colors flex flex-col justify-between min-h-[120px]"
        >
          <ListMusic className="w-6 h-6 text-[#111111] dark:text-white" />
          <div>
            <p className="font-display text-lg font-bold text-[#111111] dark:text-white">Playlists</p>
            <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5 tabular-nums">
              {userPlaylists.length} custom
            </p>
          </div>
        </Link>

        <Link
          to="/artists"
          className="p-5 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.2] dark:hover:border-white/[0.2] shadow-xs dark:shadow-none transition-colors flex flex-col justify-between min-h-[120px]"
        >
          <Mic2 className="w-6 h-6 text-[#111111] dark:text-white" />
          <div>
            <p className="font-display text-lg font-bold text-[#111111] dark:text-white">Artists</p>
            <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">Browse directory</p>
          </div>
        </Link>

        <Link
          to="/albums"
          className="p-5 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.2] dark:hover:border-white/[0.2] shadow-xs dark:shadow-none transition-colors flex flex-col justify-between min-h-[120px]"
        >
          <Disc3 className="w-6 h-6 text-[#111111] dark:text-white" />
          <div>
            <p className="font-display text-lg font-bold text-[#111111] dark:text-white">Albums</p>
            <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">Full releases</p>
          </div>
        </Link>
      </div>

      {/* Custom Playlists */}
      {userPlaylists.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Your Playlists</h2>
            <Link
              to="/playlists"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A]"
            >
              <span>Manage</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
            {userPlaylists.slice(0, 5).map((pl) => (
              <PlaylistCard key={pl.id} playlist={pl} />
            ))}
          </div>
        </section>
      )}

      {/* Recently Played */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Recently Played</h2>
          {recentlyPlayed.length > 0 && (
            <button
              type="button"
              onClick={clearRecentlyPlayed}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A] transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear history</span>
            </button>
          )}
        </div>

        {recentlyPlayed.length === 0 ? (
          <EmptyState
            icon={<Clock className="w-5 h-5" />}
            title="No playback history yet"
            description="Tracks you listen to will appear here automatically so you can jump back in anytime."
          />
        ) : (
          <div className="space-y-1">
            {recentlyPlayed.map((song) => (
              <TrackRow key={song.id} song={song} queue={recentlyPlayed} subtitleExtra={song.album} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
