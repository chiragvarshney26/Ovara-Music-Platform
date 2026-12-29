import { memo } from "react";
import { Pause, Play } from "lucide-react";
import type { Song } from "../../types/music";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { Artwork } from "../common/Artwork";

interface SongCardProps {
  song: Song;
  queue?: Song[];
  className?: string;
  hideProvider?: boolean;
  subtitleExtra?: string;
  showAvailability?: boolean;
}

export const SongCard = memo(function SongCard({
  song,
  queue,
  className = "",
  subtitleExtra,
  showAvailability = false,
}: SongCardProps) {
  const { currentTrack, isPlaying, playTrack } = useAudioPlayer();
  const isCurrent = currentTrack?.id === song.id;
  const isFullPlayable = Boolean(
    song.fullPlaybackAvailable ||
      (song.playbackType === "full" && song.playbackSource && song.playbackSource !== "none")
  );
  const isPlayable = Boolean(
    isFullPlayable || song.audioUrl || song.youtubeVideoId || song.playbackType === "preview"
  );

  return (
    <button
      type="button"
      onClick={() => playTrack(song, queue)}
      className={`group text-left flex flex-col w-full rounded-2xl p-2.5 bg-white hover:bg-[#F7F7F7] dark:bg-[#121212] dark:hover:bg-[#191919] border border-black/[0.08] hover:border-black/[0.14] dark:border-white/[0.05] dark:hover:border-white/[0.1] shadow-[0_2px_10px_rgba(0,0,0,0.03)] dark:shadow-none transition-[transform,background-color,border-color,box-shadow] duration-200 ease-out hover:-translate-y-0.5 ${className}`}
    >
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#EAEAEA] dark:bg-[#191919] mb-3">
        <Artwork
          src={song.coverUrl}
          alt={song.title}
          className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <span
          aria-hidden="true"
          className={`absolute right-2.5 bottom-2.5 w-10 h-10 rounded-full flex items-center justify-center transition-all duration-200 ${
            isCurrent
              ? "bg-[#FF1738] text-white opacity-100 shadow-[0_6px_18px_rgba(255,23,56,0.45)]"
              : "bg-[#FF1738] text-white opacity-0 translate-y-1.5 group-hover:opacity-100 group-hover:translate-y-0 shadow-lg"
          }`}
        >
          {isCurrent && isPlaying ? (
            <Pause className="w-4 h-4 fill-white" />
          ) : (
            <Play className="w-4 h-4 fill-white ml-0.5" />
          )}
        </span>
      </div>
      <p className={`text-sm font-semibold truncate leading-snug ${isCurrent ? "text-[#FF1738]" : "text-[#111111] dark:text-white"}`}>
        {song.title}
      </p>
      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">
        {song.artist}
        {subtitleExtra ? ` · ${subtitleExtra}` : ""}
      </p>
      {showAvailability && (
        <p className="text-[10px] font-medium text-[#7A7A7A] dark:text-[#787878] mt-1 flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              isFullPlayable
                ? "bg-emerald-500"
                : isPlayable
                ? "bg-amber-400"
                : "bg-black/20 dark:bg-white/25"
            }`}
          />
          <span>
            {isFullPlayable ? "Playable" : isPlayable ? "Preview" : "Metadata only"}
          </span>
        </p>
      )}
    </button>
  );
});
