import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Pause, Play } from "lucide-react";
import { Artwork } from "../common/Artwork";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import type { Song } from "../../types/music";

interface ContinueListeningRowProps {
  tracks: Song[];
}

export const ContinueListeningRow = memo(function ContinueListeningRow({
  tracks,
}: ContinueListeningRowProps) {
  const { currentTrack, isPlaying, playTrack, togglePlay } = useAudioPlayer();

  // Strictly hidden when no real listening history exists
  if (tracks.length === 0) return null;

  const visibleTracks = tracks.slice(0, 10);

  return (
    <section className="space-y-3.5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-white tracking-tight">
            Pick Up Where You Left Off
          </h2>
        </div>
        <Link
          to="/library"
          className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-[#666666] dark:text-[#999999] hover:text-[#FF1738] whitespace-nowrap shrink-0 transition-colors"
        >
          <span>History</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
        {visibleTracks.map((song) => {
          const isCurrent = currentTrack?.id === song.id;
          return (
            <button
              key={`resume-${song.id}`}
              type="button"
              onClick={() => {
                if (isCurrent) {
                  togglePlay();
                } else {
                  playTrack(song, visibleTracks);
                }
              }}
              className={`group flex items-center gap-3 w-[236px] sm:w-[258px] shrink-0 p-2.5 rounded-2xl border text-left transition-all duration-200 shadow-xs dark:shadow-none ${
                isCurrent
                  ? "bg-[#FFF1F3] dark:bg-[#181214] border-[#FF1738]/45"
                  : "bg-white dark:bg-[#111111] hover:bg-[#FAFAFA] dark:hover:bg-[#171717] border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.15] dark:hover:border-white/[0.14]"
              }`}
            >
              <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-[#EBEBEB] dark:bg-[#171717] shrink-0">
                <Artwork src={song.coverUrl} alt={song.title} className="w-full h-full" />
                <span
                  aria-hidden="true"
                  className={`absolute inset-0 bg-black/45 flex items-center justify-center transition-opacity ${
                    isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  {isCurrent && isPlaying ? (
                    <Pause className="w-4 h-4 text-[#FF1738] fill-[#FF1738]" />
                  ) : (
                    <Play className="w-4 h-4 text-white fill-white ml-0.5" />
                  )}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p
                  className={`text-sm font-semibold truncate ${
                    isCurrent ? "text-[#FF1738]" : "text-[#111111] dark:text-white"
                  }`}
                >
                  {song.title}
                </p>
                <p className="text-xs text-[#666666] dark:text-[#999999] truncate mt-0.5">{song.artist}</p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
});
