import {
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useAudioPlayer, useAudioProgress } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import { formatTime } from "../../utils/format";
import { Artwork } from "../common/Artwork";
import { VolumeControl } from "./VolumeControl";

export function DesktopPlayerBar() {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    playbackStatus,
    volume,
    isMuted,
    isShuffle,
    repeatMode,
    isQueueOpen,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    setQueueOpen,
    setFullScreenOpen,
  } = useAudioPlayer();
  const { currentTime, duration } = useAudioProgress();
  const { isLiked, toggleLike } = useLibrary();
  const { showToast } = useToast();

  if (!currentTrack) {
    return (
      <div className="hidden lg:flex fixed bottom-0 left-0 right-0 z-50 h-[82px] px-6 items-center justify-between bg-white/95 dark:bg-[#0C0C0C]/95 backdrop-blur-md border-t border-black/[0.09] dark:border-white/[0.08]">
        <div className="flex items-center gap-3 text-sm text-[#666666] dark:text-[#A1A1A1]">
          <div className="w-11 h-11 rounded-xl bg-[#F0F0F0] dark:bg-[#191919] border border-black/[0.07] dark:border-white/[0.06]" />
          <span>Select any track to begin playback</span>
        </div>
        <div className="flex items-center gap-5 text-[#999999] dark:text-[#A1A1A1]/40">
          <SkipBack className="w-4 h-4" />
          <div className="w-10 h-10 rounded-full bg-black/[0.06] dark:bg-white/[0.06] flex items-center justify-center">
            <Play className="w-4 h-4 ml-0.5" />
          </div>
          <SkipForward className="w-4 h-4" />
        </div>
        <div className="w-44" />
      </div>
    );
  }

  const liked = isLiked(currentTrack.id);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <footer
      aria-label="Audio player"
      className="hidden lg:grid fixed bottom-0 left-0 right-0 z-50 h-[84px] px-6 grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] items-center gap-6 bg-white/95 dark:bg-[#0C0C0C]/95 backdrop-blur-md border-t border-black/[0.09] dark:border-white/[0.08] shadow-[0_-6px_24px_rgba(0,0,0,0.04)] dark:shadow-none"
    >
      {/* Left: Artwork + Title + Like */}
      <div className="flex items-center gap-3.5 min-w-0">
        <button
          type="button"
          onClick={() => setFullScreenOpen(true)}
          aria-label="Open full-screen player"
          className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 group bg-[#EFEFEF] dark:bg-[#191919]"
        >
          <Artwork src={currentTrack.coverUrl} alt={currentTrack.title} className="w-full h-full" />
          <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
            <Maximize2 className="w-4 h-4 text-white" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => setFullScreenOpen(true)}
          className="min-w-0 flex-1 text-left group"
        >
          <p className="text-sm font-semibold text-[#111111] dark:text-white group-hover:text-[#FF1738] transition-colors truncate leading-snug">
            {currentTrack.title}
          </p>
          <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">
            {currentTrack.artist}
            {playbackStatus === "failed" ? (
              <span className="text-[#D91028] dark:text-[#FF6B80]"> · Audio unavailable</span>
            ) : currentTrack.playbackType === "preview" || currentTrack.isPreviewOnly ? (
              <span className="text-[#7A7A7A] dark:text-white/50"> · 30s Preview</span>
            ) : null}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            const added = toggleLike(currentTrack);
            showToast(added ? "Saved to Liked Songs" : "Removed from Liked Songs");
          }}
          aria-label={liked ? "Remove from liked songs" : "Add to liked songs"}
          className={`w-9 h-9 flex items-center justify-center rounded-xl shrink-0 transition-colors ${
            liked ? "text-[#FF1738]" : "text-[#666666] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white"
          }`}
        >
          <Heart className={`w-4 h-4 ${liked ? "fill-[#FF1738]" : ""}`} />
        </button>
      </div>

      {/* Center: Playback Controls + Seek Bar */}
      <div className="flex flex-col items-center justify-center gap-1.5 w-full max-w-xl mx-auto">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={toggleShuffle}
            aria-label="Toggle shuffle"
            aria-pressed={isShuffle}
            className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors ${
              isShuffle ? "text-[#FF1738]" : "text-[#666666] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white"
            }`}
          >
            <Shuffle className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => prevTrack(true)}
            aria-label="Previous track"
            className="w-9 h-9 flex items-center justify-center rounded-lg text-[#111111] hover:bg-black/[0.05] dark:text-white dark:hover:bg-white/[0.06] transition-colors"
          >
            <SkipBack className="w-[18px] h-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="w-10 h-10 rounded-full bg-[#FF1738] hover:bg-[#D91028] text-white flex items-center justify-center transition-all shadow-[0_6px_18px_rgba(255,23,56,0.32)] dark:shadow-[0_0_20px_rgba(255,23,56,0.4)] active:scale-95"
          >
            {isBuffering ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-4 h-4 fill-white" />
            ) : (
              <Play className="w-4 h-4 fill-white ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => nextTrack(true)}
            aria-label="Next track"
            className="w-9 h-9 flex items-center justify-center rounded-lg text-[#111111] hover:bg-black/[0.05] dark:text-white dark:hover:bg-white/[0.06] transition-colors"
          >
            <SkipForward className="w-[18px] h-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={cycleRepeat}
            aria-label={`Repeat mode: ${repeatMode}`}
            className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors ${
              repeatMode !== "off" ? "text-[#FF1738]" : "text-[#666666] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white"
            }`}
          >
            {repeatMode === "one" ? <Repeat1 className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
          </button>
        </div>

        <div className="w-full flex items-center gap-2.5">
          <span className="text-[11px] text-[#666666] dark:text-[#A1A1A1] tabular-nums w-9 text-right">
            {formatTime(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 0}
            step={0.1}
            value={duration > 0 ? Math.min(currentTime, duration) : 0}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="Seek audio position"
            className="ovara-range flex-1 h-4"
            style={{
              background: `linear-gradient(to right, #FF1738 ${progressPct}%, var(--ovara-track-bg) ${progressPct}%)`,
              height: "4px",
              borderRadius: "9999px",
            }}
          />
          <span className="text-[11px] text-[#666666] dark:text-[#A1A1A1] tabular-nums w-9">
            {formatTime(duration)}
          </span>
        </div>
      </div>

      {/* Right: Queue & Volume + Live % + Expand */}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setQueueOpen(!isQueueOpen)}
          aria-label="Toggle queue"
          aria-pressed={isQueueOpen}
          className={`w-9 h-9 flex items-center justify-center rounded-xl transition-colors ${
            isQueueOpen
              ? "text-[#FF1738] bg-[#FF1738]/10"
              : "text-[#666666] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white"
          }`}
        >
          <ListMusic className="w-[18px] h-[18px]" />
        </button>

        <VolumeControl
          volume={volume}
          isMuted={isMuted}
          onChange={setVolume}
          onToggleMute={toggleMute}
          variant="bar"
        />

        <button
          type="button"
          onClick={() => setFullScreenOpen(true)}
          aria-label="Expand full screen player"
          className="w-9 h-9 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.05] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
      </div>
    </footer>
  );
}
