import { useEffect, useRef, useState } from "react";
import { Heart, Info, ListEnd, ListPlus, MoreHorizontal, Play, SkipForward } from "lucide-react";
import type { Song } from "../../types/music";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";

interface TrackOptionsMenuProps {
  song: Song;
  onRemoveFromPlaylist?: () => void;
  removeLabel?: string;
}

export function TrackOptionsMenu({ song, onRemoveFromPlaylist, removeLabel }: TrackOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { playTrack, addToQueue, playNextInQueue, openPlaylistPicker, openTrackInfo } = useAudioPlayer();
  const { isLiked, toggleLike } = useLibrary();
  const { showToast } = useToast();
  const liked = isLiked(song.id);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const handleToggleMenu = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next && menuRef.current) {
        const rect = menuRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        setOpenUpward(spaceBelow < 260 && rect.top > 240);
      }
      return next;
    });
  };

  return (
    <div ref={menuRef} className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={handleToggleMenu}
        aria-label={`More options for ${song.title}`}
        aria-expanded={open}
        aria-haspopup="menu"
        className="w-10 h-10 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.05] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>

      {open && (
        <div
          className={`absolute right-0 w-56 rounded-2xl bg-white dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.1] shadow-xl dark:shadow-2xl py-1.5 z-50 ${
            openUpward ? "bottom-full mb-1" : "top-full mt-1"
          }`}
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              playTrack(song);
              setOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-[#111111] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-left transition-colors"
          >
            <Play className="w-4 h-4 text-[#FF1738]" />
            <span>Play now</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              playNextInQueue(song);
              setOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-[#111111] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-left transition-colors"
          >
            <SkipForward className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1]" />
            <span>Play next</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              addToQueue(song);
              setOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-[#111111] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-left transition-colors"
          >
            <ListEnd className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1]" />
            <span>Add to queue</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              openPlaylistPicker(song);
              setOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-[#111111] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-left transition-colors"
          >
            <ListPlus className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1]" />
            <span>Add to playlist</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const added = toggleLike(song);
              showToast(added ? `Saved "${song.title}" to Liked Songs` : `Removed from Liked Songs`);
              setOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-[#111111] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-left transition-colors"
          >
            <Heart className={`w-4 h-4 ${liked ? "fill-[#FF1738] text-[#FF1738]" : "text-[#666666] dark:text-[#A1A1A1]"}`} />
            <span>{liked ? "Remove from liked" : "Like song"}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              openTrackInfo(song);
              setOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-[#111111] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-left transition-colors border-t border-black/[0.07] dark:border-white/[0.07] mt-1 pt-2.5"
          >
            <Info className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1]" />
            <span>Song info</span>
          </button>
          {onRemoveFromPlaylist && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRemoveFromPlaylist();
                setOpen(false);
              }}
              className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-[#FF1738] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-left transition-colors"
            >
              <span>{removeLabel || "Remove from playlist"}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
