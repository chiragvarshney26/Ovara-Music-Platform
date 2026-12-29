import { useNavigate } from "react-router-dom";
import { Heart, Play, Shuffle } from "lucide-react";
import { useLibrary } from "../../context/LibraryContext";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { TrackRow } from "../../components/music/TrackRow";
import { EmptyState } from "../../components/common/EmptyState";

export function LikedSongsPage() {
  const navigate = useNavigate();
  const { likedSongs } = useLibrary();
  const { setQueueAndPlay, toggleShuffle, isShuffle } = useAudioPlayer();

  const handleShufflePlay = () => {
    if (likedSongs.length === 0) return;
    if (!isShuffle) toggleShuffle();
    const randomIdx = Math.floor(Math.random() * likedSongs.length);
    setQueueAndPlay(likedSongs, randomIdx);
  };

  return (
    <div className="space-y-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5 p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-[#FFF1F3] to-white dark:from-[#191012] dark:to-[#191012] border border-[#FF253A]/20">
        <div className="flex items-center gap-5">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[#FF253A]/15 dark:bg-[#FF253A]/20 border border-[#FF253A]/35 dark:border-[#FF253A]/40 flex items-center justify-center shrink-0">
            <Heart className="w-8 h-8 text-[#FF253A] fill-[#FF253A]" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#FF253A]">Collection</p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111111] dark:text-white tracking-tight mt-0.5">
              Liked Songs
            </h1>
            <p className="text-sm text-[#666666] dark:text-[#A1A1A1] mt-1 tabular-nums">
              {likedSongs.length} {likedSongs.length === 1 ? "song" : "songs"} saved
            </p>
          </div>
        </div>

        {likedSongs.length > 0 && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleShufflePlay}
              className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.06] dark:bg-white/[0.08] hover:bg-black/[0.1] dark:hover:bg-white/[0.14] text-[#111111] dark:text-white text-sm font-medium transition-colors"
            >
              <Shuffle className="w-4 h-4" />
              <span>Shuffle</span>
            </button>
            <button
              type="button"
              onClick={() => setQueueAndPlay(likedSongs, 0)}
              className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors shadow-[0_0_20px_rgba(255,37,58,0.3)]"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>Play All</span>
            </button>
          </div>
        )}
      </div>

      {likedSongs.length === 0 ? (
        <EmptyState
          icon={<Heart className="w-5 h-5" />}
          title="No liked songs yet"
          description="Tap the heart icon on any track to save it here for instant replay."
          actionLabel="Explore music"
          onAction={() => navigate("/explore")}
        />
      ) : (
        <div className="space-y-1">
          {likedSongs.map((song, idx) => (
            <TrackRow
              key={song.id}
              song={song}
              queue={likedSongs}
              index={idx}
              showIndex
              subtitleExtra={song.album}
            />
          ))}
        </div>
      )}
    </div>
  );
}
