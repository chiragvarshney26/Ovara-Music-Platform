import { memo } from "react";
import { Heart, Pause, Play } from "lucide-react";
import type { Song } from "../../types/music";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import { formatTime } from "../../utils/format";
import { Artwork } from "../common/Artwork";
import { PlayingWaveform } from "../common/OvaraLogo";
import { TrackOptionsMenu } from "../common/TrackOptionsMenu";

interface TrackRowProps {
  song: Song;
  queue?: Song[];
  index?: number;
  showIndex?: boolean;
  subtitleExtra?: string;
  hideProvider?: boolean;
  onRemoveFromPlaylist?: () => void;
}

export const TrackRow = memo(function TrackRow({
  song,
  queue,
  index,
  showIndex = false,
  subtitleExtra,
  hideProvider = false,
  onRemoveFromPlaylist,
}: TrackRowProps) {
  const { currentTrack, isPlaying, playTrack } = useAudioPlayer();
  const { isLiked, toggleLike } = useLibrary();
  const { showToast } = useToast();

  const isCurrent = currentTrack?.id === song.id;
  const liked = isLiked(song.id);
  const isUnavailable =
    song.playbackType === "unavailable" ||
    song.playbackAvailability === "unavailable" ||
    song.playable === false;
  const isPreviewOnly =
    !isUnavailable &&
    !song.fullPlaybackAvailable &&
    (Boolean(song.isPreviewOnly) ||
      song.playbackType === "preview" ||
      song.playbackAvailability === "preview_only" ||
      song.playbackSource === "itunes_preview" ||
      song.playbackSource === "preview_only");

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => playTrack(song, queue)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          playTrack(song, queue);
        }
      }}
      className={`group flex items-center gap-3 px-2.5 py-2 rounded-2xl transition-colors cursor-pointer ${
        isCurrent
          ? "bg-black/[0.06] dark:bg-white/[0.06]"
          : "hover:bg-black/[0.04] dark:hover:bg-white/[0.04]"
      } ${isUnavailable ? "opacity-70" : ""}`}
    >
      {showIndex && typeof index === "number" && (
        <div className="w-6 text-center shrink-0">
          {isCurrent && isPlaying ? (
            <PlayingWaveform className="justify-center" />
          ) : (
            <span className={`text-xs tabular-nums ${isCurrent ? "text-[#FF1738] font-semibold" : "text-[#666666] dark:text-[#A1A1A1]"}`}>
              {index + 1}
            </span>
          )}
        </div>
      )}

      <div className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 bg-[#EAEAEA] dark:bg-[#191919]">
        <Artwork src={song.coverUrl} alt={song.title} displayWidth={180} className="w-full h-full" />
        <div
          className={`absolute inset-0 bg-black/50 flex items-center justify-center transition-opacity ${
            isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          {isCurrent && isPlaying ? (
            <Pause className="w-4 h-4 fill-white text-white" />
          ) : (
            <Play className="w-4 h-4 fill-white text-white ml-0.5" />
          )}
        </div>
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <p
            className={`text-sm font-medium truncate leading-snug ${
              isCurrent ? "text-[#FF1738]" : "text-[#111111] dark:text-white"
            }`}
          >
            {song.title}
          </p>
          {!hideProvider && isPreviewOnly && (
            <span
              className="shrink-0 text-[10px] font-medium text-[#555555] dark:text-[#A1A1A1] border border-black/[0.14] dark:border-white/[0.12] px-1.5 py-0.5 rounded-md leading-none"
              title="Full playback currently unavailable. Plays a verified 30-second preview."
            >
              30s preview
            </span>
          )}
          {!hideProvider && isUnavailable && (
            <span
              className="shrink-0 text-[10px] font-medium text-[#777777] dark:text-[#8A8A8A] border border-black/[0.12] dark:border-white/[0.1] px-1.5 py-0.5 rounded-md leading-none"
              title="Full playback currently unavailable."
            >
              Unavailable
            </span>
          )}
        </div>
        <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">
          <span>{song.artist}</span>
          {subtitleExtra && (
            <>
              <span aria-hidden="true"> · </span>
              <span>{subtitleExtra}</span>
            </>
          )}
        </p>
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const added = toggleLike(song);
            showToast(added ? `Saved to Liked Songs` : `Removed from Liked Songs`);
          }}
          aria-label={liked ? `Unlike ${song.title}` : `Like ${song.title}`}
          className={`w-10 h-10 flex items-center justify-center rounded-xl transition-colors ${
            liked ? "text-[#FF1738]" : "text-[#666666] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white"
          }`}
        >
          <Heart className={`w-4 h-4 ${liked ? "fill-[#FF1738]" : ""}`} />
        </button>

        <span
          className="hidden sm:inline-block w-11 text-right text-xs text-[#666666] dark:text-[#A1A1A1] tabular-nums pr-1"
          title={
            isPreviewOnly
              ? `30-second preview (full song duration ${formatTime(song.duration)})`
              : isUnavailable
              ? "Full playback currently unavailable."
              : undefined
          }
        >
          {isUnavailable ? "--:--" : isPreviewOnly ? "0:30" : formatTime(song.duration)}
        </span>

        <TrackOptionsMenu song={song} onRemoveFromPlaylist={onRemoveFromPlaylist} />
      </div>
    </div>
  );
});
