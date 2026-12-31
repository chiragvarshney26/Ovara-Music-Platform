import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Music2, X } from "lucide-react";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { api } from "../../services/api";
import { musicService } from "../../services/musicService";
import type { Artist } from "../../types/music";
import { Artwork } from "../common/Artwork";
import { ArtistAvatar } from "../common/ArtistAvatar";
import { formatTime } from "../../utils/format";
import { toRenderableText } from "../../utils/errorUtils";

export function TrackInfoModal() {
  const { infoSong, openTrackInfo } = useAudioPlayer();
  const [artistMeta, setArtistMeta] = useState<Artist | null>(null);
  const [directors, setDirectors] = useState<string[]>([]);

  const primaryArtistName = infoSong
    ? (infoSong.singer || infoSong.artist || "").split(/[,;&/]|\bfeat\.?\b|\bft\.?\b/i)[0].trim()
    : "";

  useEffect(() => {
    if (!infoSong) {
      setArtistMeta(null);
      setDirectors([]);
      return;
    }
    let active = true;
    if (primaryArtistName) {
      musicService
        .getArtists(primaryArtistName, 1)
        .then((list) => {
          if (!active) return;
          const hit =
            list.find((a) => a.name.toLowerCase() === primaryArtistName.toLowerCase()) ||
            list[0] ||
            null;
          setArtistMeta(hit);
        })
        .catch(() => {
          if (active) setArtistMeta(null);
        });
    } else {
      setArtistMeta(null);
    }

    api
      .post<{
        credits?: Record<string, { musicDirectors?: string[]; directorCreditVerified?: boolean }>;
      }>("/unfolded/enrich-credits", {
        tracks: [
          {
            songId: infoSong.id,
            title: infoSong.title,
            artist: infoSong.artist,
            album: infoSong.album,
            releaseYear: infoSong.releaseYear,
          },
        ],
        artistNames: primaryArtistName ? [primaryArtistName] : [],
      })
      .then(({ data }) => {
        if (!active) return;
        const c = data?.credits?.[infoSong.id];
        if (c?.directorCreditVerified && Array.isArray(c.musicDirectors)) {
          setDirectors(c.musicDirectors);
        } else {
          setDirectors([]);
        }
      })
      .catch(() => {
        if (active) setDirectors([]);
      });

    return () => {
      active = false;
    };
  }, [infoSong?.id, primaryArtistName]);

  return (
    <AnimatePresence>
      {infoSong && (
        <div
          className="fixed inset-0 z-[78] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Song information"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => openTrackInfo(null)}
            className="absolute inset-0 bg-black/45 dark:bg-black/75 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.1] p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Music2 className="w-4 h-4 text-[#FF1738]" />
                <h3 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Song Info</h3>
              </div>
              <button
                type="button"
                onClick={() => openTrackInfo(null)}
                aria-label="Close song info"
                className="w-9 h-9 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.06]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-4">
              <Artwork
                src={infoSong.coverUrl}
                alt={infoSong.title}
                className="w-16 h-16 rounded-2xl shrink-0"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-display text-base font-bold text-[#111111] dark:text-white truncate">{infoSong.title}</p>
                  {infoSong.explicit && (
                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-black/[0.08] dark:bg-white/[0.12] text-[10px] font-bold uppercase tracking-wide text-[#333333] dark:text-white/80">
                      E
                    </span>
                  )}
                </div>
                <p className="text-sm text-[#666666] dark:text-[#A1A1A1] truncate">{infoSong.artist}</p>
                <p className="text-xs text-[#7A7A7A] dark:text-[#A1A1A1]/80 truncate mt-0.5">
                  {infoSong.album}
                  {infoSong.releaseYear ? ` · ${infoSong.releaseYear}` : ""}
                </p>
              </div>
            </div>

            <dl className="divide-y divide-black/[0.07] dark:divide-white/[0.07] text-sm border-y border-black/[0.07] dark:border-white/[0.07]">
              <div className="flex items-center justify-between py-2.5 gap-4">
                <dt className="text-[#666666] dark:text-[#A1A1A1]">Artist</dt>
                <dd className="flex items-center gap-2 min-w-0 justify-end">
                  <ArtistAvatar
                    src={artistMeta?.profileImage || artistMeta?.coverUrl}
                    alt={primaryArtistName || infoSong.artist}
                    cropPosition={artistMeta?.cropPosition}
                    imageVerificationStatus={artistMeta?.imageVerificationStatus}
                    displayWidth={96}
                    className="w-6 h-6 rounded-full ring-1 ring-black/[0.1] dark:ring-white/[0.14]"
                  />
                  <span className="text-[#111111] dark:text-white font-medium text-right truncate max-w-[200px]">
                    {infoSong.singer || infoSong.artist}
                  </span>
                </dd>
              </div>
              {directors.length > 0 && (
                <div className="flex items-center justify-between py-2.5 gap-4">
                  <dt className="text-[#666666] dark:text-[#A1A1A1]">Music Director</dt>
                  <dd className="text-[#111111] dark:text-white font-medium text-right truncate max-w-[220px]">
                    {directors.join(", ")}
                  </dd>
                </div>
              )}
              {infoSong.album && (
                <div className="flex items-center justify-between py-2.5 gap-4">
                  <dt className="text-[#666666] dark:text-[#A1A1A1]">Album</dt>
                  <dd className="text-[#111111] dark:text-white text-right truncate max-w-[220px]">{infoSong.album}</dd>
                </div>
              )}
              {infoSong.releaseYear && (
                <div className="flex items-center justify-between py-2.5 gap-4">
                  <dt className="text-[#666666] dark:text-[#A1A1A1]">Release Year</dt>
                  <dd className="text-[#111111] dark:text-white tabular-nums">{infoSong.releaseYear}</dd>
                </div>
              )}
              <div className="flex items-center justify-between py-2.5 gap-4">
                <dt className="text-[#666666] dark:text-[#A1A1A1]">Duration</dt>
                <dd className="text-[#111111] dark:text-white tabular-nums">{formatTime(infoSong.duration)}</dd>
              </div>
              {infoSong.genre && (
                <div className="flex items-center justify-between py-2.5 gap-4">
                  <dt className="text-[#666666] dark:text-[#A1A1A1]">Genre</dt>
                  <dd className="text-[#111111] dark:text-white">{infoSong.genre}</dd>
                </div>
              )}
              {infoSong.language && (
                <div className="flex items-center justify-between py-2.5 gap-4">
                  <dt className="text-[#666666] dark:text-[#A1A1A1]">Language</dt>
                  <dd className="text-[#111111] dark:text-white">{infoSong.language}</dd>
                </div>
              )}
              {(infoSong.providerLabel || infoSong.provider) && (
                <div className="flex items-center justify-between py-2.5 gap-4">
                  <dt className="text-[#666666] dark:text-[#A1A1A1]">Provider</dt>
                  <dd className="text-[#111111] dark:text-white text-right">
                    {infoSong.providerLabel ||
                      (infoSong.provider === "jamendo"
                        ? "Jamendo"
                        : infoSong.provider === "youtube"
                        ? "YouTube IFrame"
                        : infoSong.provider === "spotify"
                        ? "Spotify"
                        : "iTunes")}
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between py-2.5 gap-4">
                <dt className="text-[#666666] dark:text-[#A1A1A1]">Playback</dt>
                <dd className="text-[#111111] dark:text-white font-medium text-right">
                  {infoSong.fullPlaybackAvailable
                    ? "Full-Length Track"
                    : infoSong.playbackType === "preview" || infoSong.isPreviewOnly
                    ? "30-Second Preview"
                    : "Catalog Metadata"}
                </dd>
              </div>
              {toRenderableText(infoSong.reason) && !infoSong.fullPlaybackAvailable && (
                <div className="py-2.5">
                  <dt className="text-[#666666] dark:text-[#A1A1A1] text-xs mb-1">Availability Notice</dt>
                  <dd className="text-xs text-[#444444] dark:text-white/80 leading-relaxed">
                    {toRenderableText(infoSong.reason)}
                  </dd>
                </div>
              )}
            </dl>

            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => openTrackInfo(null)}
                className="px-4 min-h-[42px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-[#111111] dark:text-white text-sm font-medium transition-colors"
              >
                Close
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
