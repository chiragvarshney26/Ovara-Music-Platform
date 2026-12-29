import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  ListMusic,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { Artwork } from "../common/Artwork";
import { PlayingWaveform } from "../common/OvaraLogo";
import { formatTime } from "../../utils/format";

interface QueuePanelContentProps {
  onClose?: () => void;
}

export function QueuePanelContent({ onClose }: QueuePanelContentProps) {
  const {
    queue,
    currentIndex,
    currentTrack,
    isPlaying,
    setQueueAndPlay,
    removeFromQueue,
    reorderQueue,
    saveQueueAsPlaylist,
    clearQueue,
  } = useAudioPlayer();

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const upNext = queue
    .map((song, idx) => ({ song, idx }))
    .filter(({ idx }) => idx > currentIndex);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-black/[0.08] dark:border-white/[0.08] shrink-0">
        <div className="min-w-0">
          <h3 className="font-display text-base sm:text-lg font-semibold text-[#111111] dark:text-white truncate">
            Play Queue
          </h3>
          <p className="text-[11px] text-[#666666] dark:text-white/50 tabular-nums">
            {upNext.length} upcoming {upNext.length === 1 ? "track" : "tracks"}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {queue.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => saveQueueAsPlaylist()}
                title="Save queue as playlist"
                className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-full bg-black/[0.05] hover:bg-black/[0.09] dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-xs font-medium text-[#111111] dark:text-white transition-colors"
              >
                <Save className="w-3.5 h-3.5 text-[#FF1738]" />
                <span>Save</span>
              </button>
              <button
                type="button"
                onClick={clearQueue}
                className="px-2.5 h-8 rounded-full text-xs font-medium text-[#666666] hover:text-[#FF1738] hover:bg-black/[0.05] dark:text-white/65 dark:hover:bg-white/[0.06] transition-colors"
              >
                Clear
              </button>
            </>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close queue"
              className="w-9 h-9 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/70 dark:hover:text-white dark:hover:bg-white/[0.08]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-4 space-y-5 pr-1">
        {currentTrack ? (
          <>
            <div>
              <p className="text-xs font-medium text-[#666666] dark:text-white/55 px-1 mb-2">Now Playing</p>
              <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-[#F4F4F4] border border-black/[0.07] dark:bg-white/[0.06] dark:border-white/[0.06]">
                <Artwork
                  src={currentTrack.coverUrl}
                  alt={currentTrack.title}
                  className="w-11 h-11 rounded-xl shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-[#FF1738] truncate">
                    {currentTrack.title}
                  </p>
                  <p className="text-xs text-[#666666] dark:text-white/65 truncate">{currentTrack.artist}</p>
                </div>
                {isPlaying && <PlayingWaveform className="mr-1" />}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-[#666666] dark:text-white/55 px-1 mb-2 tabular-nums">
                Up Next ({upNext.length})
              </p>
              {upNext.length === 0 ? (
                <p className="text-xs text-[#7A7A7A] dark:text-white/50 px-1 py-4 leading-relaxed">
                  Nothing queued next. Add tracks from Explore, Search, or AI DJ.
                </p>
              ) : (
                <div className="space-y-1">
                  {upNext.map(({ song, idx }, pos) => {
                    const isDragging = dragIndex === idx;
                    const isDragTarget = dragOverIndex === idx && dragIndex !== idx;
                    return (
                      <div
                        key={`${song.id}-${idx}`}
                        draggable
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverIndex !== idx) setDragOverIndex(idx);
                        }}
                        onDragLeave={() => {
                          if (dragOverIndex === idx) setDragOverIndex(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragIndex !== null && dragIndex !== idx) {
                            reorderQueue(dragIndex, idx);
                          }
                          setDragIndex(null);
                          setDragOverIndex(null);
                        }}
                        onDragEnd={() => {
                          setDragIndex(null);
                          setDragOverIndex(null);
                        }}
                        className={`group flex items-center gap-2 p-2 rounded-xl transition-colors ${
                          isDragTarget
                            ? "bg-[#FF1738]/12 dark:bg-[#FF1738]/15 border border-[#FF1738]/50"
                            : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06] border border-transparent"
                        } ${isDragging ? "opacity-50" : ""}`}
                      >
                        <span
                          className="text-black/25 group-hover:text-black/55 dark:text-white/30 dark:group-hover:text-white/60 cursor-grab active:cursor-grabbing shrink-0 hidden sm:flex"
                          title="Drag to reorder"
                        >
                          <GripVertical className="w-4 h-4" />
                        </span>

                        <button
                          type="button"
                          onClick={() => setQueueAndPlay(queue, idx)}
                          className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                        >
                          <Artwork
                            src={song.coverUrl}
                            alt={song.title}
                            className="w-10 h-10 rounded-lg shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-[#111111] dark:text-white truncate">
                              {song.title}
                            </p>
                            <p className="text-xs text-[#666666] dark:text-white/55 truncate">{song.artist}</p>
                          </div>
                        </button>

                        <span className="text-[11px] text-[#7A7A7A] dark:text-white/45 tabular-nums hidden sm:inline">
                          {formatTime(song.duration)}
                        </span>

                        {/* Touch & keyboard accessible reorder controls */}
                        <div className="flex items-center gap-0.5 shrink-0">
                          {pos > 0 && (
                            <button
                              type="button"
                              onClick={() => reorderQueue(idx, idx - 1)}
                              aria-label={`Move ${song.title} up`}
                              className="w-7 h-7 flex items-center justify-center rounded-lg text-[#7A7A7A] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/45 dark:hover:text-white dark:hover:bg-white/[0.08]"
                            >
                              <ChevronUp className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {pos < upNext.length - 1 && (
                            <button
                              type="button"
                              onClick={() => reorderQueue(idx, idx + 1)}
                              aria-label={`Move ${song.title} down`}
                              className="w-7 h-7 flex items-center justify-center rounded-lg text-[#7A7A7A] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/45 dark:hover:text-white dark:hover:bg-white/[0.08]"
                            >
                              <ChevronDown className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeFromQueue(idx)}
                            aria-label={`Remove ${song.title} from queue`}
                            className="w-7 h-7 flex items-center justify-center rounded-lg text-[#7A7A7A] hover:text-[#FF1738] hover:bg-black/[0.06] dark:text-white/45 dark:hover:bg-white/[0.08]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center text-center py-14 px-4">
            <ListMusic className="w-8 h-8 text-black/30 dark:text-white/40 mb-3" />
            <p className="text-sm font-medium text-[#111111] dark:text-white">Your queue is empty</p>
            <p className="text-xs text-[#666666] dark:text-white/55 mt-1">
              Pick a song or tap AI Mix to build a seamless queue.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
