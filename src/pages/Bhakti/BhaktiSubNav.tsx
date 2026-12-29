import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  Heart,
  ListPlus,
  Pause,
  Play,
  Search,
  Sparkles,
} from "lucide-react";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import type { Song } from "../../types/music";
import { formatTime } from "../../utils/format";
import { Artwork } from "../../components/common/Artwork";

export function BhaktiSubNav({
  activeSearchQuery = "",
  isRoot = false,
  currentLabel,
}: {
  activeSearchQuery?: string;
  isRoot?: boolean;
  currentLabel?: string;
}) {
  const navigate = useNavigate();

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-black/[0.08] dark:border-white/[0.08]">
      <div className="flex items-center gap-2 text-xs sm:text-sm text-[#666666] dark:text-white/60 overflow-x-auto no-scrollbar">
        <Link
          to="/playlists"
          className="inline-flex items-center gap-1.5 text-[#4A4A4A] dark:text-white/70 hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4 text-[#FF253A]" />
          <span>Collections</span>
        </Link>
        <span className="text-black/25 dark:text-white/25">/</span>
        {isRoot ? (
          <span className="font-semibold text-[#B45309] dark:text-[#F5B942] whitespace-nowrap">
            Bhajan Collection
          </span>
        ) : (
          <Link
            to="/playlists/bhajan-collection"
            className="text-[#333333] dark:text-white/80 hover:text-[#B45309] dark:hover:text-[#F5B942] font-medium transition-colors whitespace-nowrap shrink-0"
          >
            Bhajan Collection
          </Link>
        )}
        {currentLabel && !isRoot && (
          <>
            <span className="text-black/25 dark:text-white/25">/</span>
            <span className="font-semibold text-[#111111] dark:text-[#FFF4E0] truncate max-w-[220px] sm:max-w-xs">
              {currentLabel}
            </span>
          </>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const input = e.currentTarget.elements.namedItem("bhaktiQ") as HTMLInputElement | null;
          const q = (input?.value || "").trim();
          navigate(
            q
              ? `/playlists/bhajan-collection/search?q=${encodeURIComponent(q)}`
              : "/playlists/bhajan-collection/search"
          );
        }}
        className="relative w-full sm:w-72"
      >
        <Search className="w-4 h-4 text-[#B45309]/75 dark:text-[#F5B942]/75 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          name="bhaktiQ"
          type="search"
          defaultValue={activeSearchQuery}
          placeholder="Search bhajan singers, deities, songs..."
          aria-label="Search Bhajan Collection"
          className="w-full h-10 pl-10 pr-3.5 rounded-xl bg-white dark:bg-[#121010] border border-black/[0.1] dark:border-white/[0.1] text-sm text-[#111111] dark:text-[#FFF4E0] placeholder:text-[#666666]/70 dark:placeholder:text-white/40 focus:outline-none focus:border-[#D97706] dark:focus:border-[#FF7A18]"
        />
      </form>
    </div>
  );
}

export function BhaktiTrackRow({
  song,
  index,
  queue,
  onShowLyrics,
}: {
  song: Song;
  index: number;
  queue: Song[];
  onShowLyrics?: (song: Song) => void;
}) {
  const { currentTrack, isPlaying, playTrack, togglePlay, openPlaylistPicker, setFullScreenOpen } =
    useAudioPlayer();
  const { isLiked, toggleLike } = useLibrary();
  const { showToast } = useToast();

  const isCurrent = currentTrack?.id === song.id;
  const liked = isLiked(song.id);
  const hasLyrics = Boolean(song.syncedLyrics?.length || song.lyrics);

  return (
    <div
      className={`group flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-colors ${
        isCurrent
          ? "bg-gradient-to-r from-[#FF253A]/10 via-[#FFF7ED] to-transparent dark:from-[#FF253A]/15 dark:via-[#26120B]/70 dark:to-transparent border border-[#D97706]/35 dark:border-[#F5B942]/35"
          : "hover:bg-black/[0.04] dark:hover:bg-white/[0.04] border border-transparent"
      }`}
    >
      <div className="w-6 text-center text-xs tabular-nums text-[#666666] dark:text-white/45 shrink-0">
        {isCurrent && isPlaying ? (
          <Sparkles className="w-3.5 h-3.5 text-[#D97706] dark:text-[#FF7A18] mx-auto" />
        ) : (
          index + 1
        )}
      </div>

      <button
        type="button"
        onClick={() => {
          if (isCurrent) togglePlay();
          else playTrack(song, queue);
        }}
        className="relative w-12 h-12 rounded-xl overflow-hidden bg-[#ECEAE6] dark:bg-[#181412] shrink-0 group/cover"
        aria-label={isCurrent && isPlaying ? `Pause ${song.title}` : `Play ${song.title}`}
      >
        <Artwork src={song.coverUrl} alt={song.title} className="w-full h-full" />
        <div
          className={`absolute inset-0 bg-black/55 flex items-center justify-center transition-opacity ${
            isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          {isCurrent && isPlaying ? (
            <Pause className="w-4 h-4 text-[#FFF4E0] fill-[#FFF4E0]" />
          ) : (
            <Play className="w-4 h-4 text-[#FFF4E0] fill-[#FFF4E0] ml-0.5" />
          )}
        </div>
      </button>

      <div className="flex-1 min-w-0">
        <button
          type="button"
          onClick={() => {
            if (isCurrent) togglePlay();
            else playTrack(song, queue);
          }}
          className="text-left w-full"
        >
          <p
            className={`text-sm font-semibold truncate ${
              isCurrent ? "text-[#B45309] dark:text-[#F5B942]" : "text-[#111111] dark:text-[#FFF4E0]"
            }`}
          >
            {song.title}
          </p>
          <p className="text-xs text-[#666666] dark:text-white/55 truncate mt-0.5">
            {song.singer || song.artist}
            {song.album ? ` · ${song.album}` : ""}
            {song.language ? ` · ${song.language}` : ""}
          </p>
        </button>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {hasLyrics && (
          <button
            type="button"
            onClick={() => {
              if (onShowLyrics) {
                onShowLyrics(song);
              } else {
                if (!isCurrent) playTrack(song, queue);
                setFullScreenOpen(true);
              }
            }}
            aria-label={`Sacred text for ${song.title}`}
            title="View sacred lyrics"
            className="w-9 h-9 flex items-center justify-center rounded-xl text-[#B45309]/85 dark:text-[#F5B942]/80 hover:text-[#111111] dark:hover:text-[#FFF4E0] hover:bg-black/[0.06] dark:hover:bg-white/[0.06] transition-colors"
          >
            <BookOpen className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={() => openPlaylistPicker(song)}
          aria-label={`Add ${song.title} to playlist`}
          className="w-9 h-9 hidden sm:flex items-center justify-center rounded-xl text-[#666666] dark:text-white/55 hover:text-[#111111] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.06] transition-colors"
        >
          <ListPlus className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            const added = toggleLike(song);
            showToast(added ? "Saved to Liked Songs" : "Removed from Liked Songs");
          }}
          aria-label={liked ? "Unlike bhajan" : "Like bhajan"}
          className={`w-9 h-9 flex items-center justify-center rounded-xl transition-colors ${
            liked ? "text-[#FF253A]" : "text-[#666666] dark:text-white/55 hover:text-[#111111] dark:hover:text-white"
          }`}
        >
          <Heart className={`w-4 h-4 ${liked ? "fill-[#FF253A]" : ""}`} />
        </button>

        <span className="w-11 text-right text-xs text-[#666666] dark:text-white/45 tabular-nums hidden sm:inline-block">
          {formatTime(song.duration)}
        </span>
      </div>
    </div>
  );
}
