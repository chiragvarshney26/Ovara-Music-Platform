import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ListMusic, Plus, X } from "lucide-react";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import { Artwork } from "./Artwork";

export function AddToPlaylistModal() {
  const { playlistPickerSong, openPlaylistPicker } = useAudioPlayer();
  const { userPlaylists, createPlaylist, addSongToPlaylist } = useLibrary();
  const { showToast } = useToast();
  const [newName, setNewName] = useState("");

  const handleClose = () => {
    setNewName("");
    openPlaylistPicker(null);
  };

  const handleCreateAndAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!playlistPickerSong || !newName.trim()) return;
    const pl = createPlaylist(newName.trim(), "Created from library");
    addSongToPlaylist(pl.id, playlistPickerSong);
    showToast(`Added to "${pl.title}"`, "success");
    handleClose();
  };

  return (
    <AnimatePresence>
      {playlistPickerSong && (
        <div
          className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add to playlist"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleClose}
            className="absolute inset-0 bg-black/45 dark:bg-black/75 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, y: 28, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.1] p-5 sm:p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Add to playlist</h3>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close"
                className="w-10 h-10 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.06]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#F4F4F4] dark:bg-[#191919] mb-4">
              <Artwork
                src={playlistPickerSong.coverUrl}
                alt={playlistPickerSong.title}
                className="w-11 h-11 rounded-xl shrink-0"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{playlistPickerSong.title}</p>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate">{playlistPickerSong.artist}</p>
              </div>
            </div>

            <form onSubmit={handleCreateAndAdd} className="flex gap-2 mb-4">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New playlist name..."
                className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#F2F2F2] dark:bg-[#191919] border border-black/[0.1] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#A1A1A1]/70 focus:outline-none focus:border-[#FF1738]"
              />
              <button
                type="submit"
                disabled={!newName.trim()}
                className="px-4 min-h-[44px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] disabled:opacity-40 text-white text-sm font-semibold flex items-center gap-1.5 transition-colors shrink-0"
              >
                <Plus className="w-4 h-4" />
                Create
              </button>
            </form>

            <div className="max-h-56 overflow-y-auto space-y-1">
              {userPlaylists.length === 0 ? (
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] py-4 text-center">
                  Create your first playlist above to start organizing tracks.
                </p>
              ) : (
                userPlaylists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      const added = addSongToPlaylist(pl.id, playlistPickerSong);
                      showToast(
                        added ? `Added to "${pl.title}"` : `Already in "${pl.title}"`,
                        added ? "success" : "default"
                      );
                      handleClose();
                    }}
                    className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-left transition-colors"
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#EFEFEF] dark:bg-[#191919] flex items-center justify-center overflow-hidden shrink-0">
                      {pl.coverUrl ? (
                        <Artwork src={pl.coverUrl} alt={pl.title} className="w-full h-full" />
                      ) : (
                        <ListMusic className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[#111111] dark:text-white truncate">{pl.title}</p>
                      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] tabular-nums">
                        {pl.songs?.length || 0} songs
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
