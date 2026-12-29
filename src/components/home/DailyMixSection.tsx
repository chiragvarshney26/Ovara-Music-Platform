import { memo } from "react";
import { Pause, Play, Shuffle } from "lucide-react";
import { Artwork } from "../common/Artwork";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { formatTime } from "../../utils/format";
import type { Song } from "../../types/music";

interface DailyMixSectionProps {
  title: string;
  subtitle: string;
  isPersonalized: boolean;
  coverUrls: string[];
  tracks: Song[];
}

export const DailyMixSection = memo(function DailyMixSection({
  title,
  subtitle,
  isPersonalized,
  coverUrls,
  tracks,
}: DailyMixSectionProps) {
  const { currentTrack, isPlaying, setQueueAndPlay, playTrack, togglePlay } = useAudioPlayer();

  if (tracks.length === 0) return null;

  const previewTracks = tracks.slice(0, 5);
  const isMixActive = Boolean(currentTrack && tracks.some((t) => t.id === currentTrack.id));
  const covers = [
    coverUrls[0] || tracks[0]?.coverUrl,
    coverUrls[1] || tracks[1]?.coverUrl || coverUrls[0],
    coverUrls[2] || tracks[2]?.coverUrl || coverUrls[0],
    coverUrls[3] || tracks[3]?.coverUrl || coverUrls[1],
  ];

  const handleShuffleMix = () => {
    const shuffled = [...tracks];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setQueueAndPlay(shuffled, 0);
  };

  return (
    <section className="rounded-3xl bg-white dark:bg-[#111111] border border-black/[0.09] dark:border-white/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] dark:shadow-none p-5 sm:p-7">
      <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-6 lg:gap-8 items-center">
        {/* Left Mix Cover & Actions */}
        <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-start gap-5">
          <div className="ovara-tilt-card relative w-36 h-36 sm:w-44 sm:h-44 lg:w-full lg:max-w-[240px] lg:h-[240px] rounded-2xl overflow-hidden bg-[#EBEBEB] dark:bg-[#151515] border border-black/[0.08] dark:border-white/[0.1] shadow-[0_14px_30px_rgba(0,0,0,0.14)] dark:shadow-[0_18px_40px_rgba(0,0,0,0.65)] shrink-0 grid grid-cols-2 grid-rows-2 gap-0.5">
            {covers.map((src, i) => (
              <div key={`mix-cov-${i}`} className="w-full h-full overflow-hidden bg-[#E5E5E5] dark:bg-[#191919]">
                <Artwork src={src} alt="" className="w-full h-full" />
              </div>
            ))}
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#FF1738]">
              {isPersonalized ? "Updated For You" : "Daily Rotation"}
            </p>
            <h2 className="font-display text-2xl font-bold text-[#111111] dark:text-white tracking-tight">{title}</h2>
            <p className="text-xs sm:text-sm text-[#666666] dark:text-[#999999] leading-relaxed">{subtitle}</p>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  if (isMixActive) {
                    togglePlay();
                  } else {
                    setQueueAndPlay(tracks, 0);
                  }
                }}
                className="inline-flex items-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors"
              >
                {isMixActive && isPlaying ? (
                  <Pause className="w-4 h-4 fill-white" />
                ) : (
                  <Play className="w-4 h-4 fill-white ml-0.5" />
                )}
                <span>{isMixActive && isPlaying ? "Pause Mix" : "Play Mix"}</span>
              </button>

              <button
                type="button"
                onClick={handleShuffleMix}
                className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.09] dark:hover:bg-white/[0.11] border border-black/[0.08] dark:border-white/[0.08] text-[#111111] dark:text-white text-sm font-medium transition-colors"
              >
                <Shuffle className="w-4 h-4 text-[#666666] dark:text-[#999999]" />
                <span>Shuffle</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Compact Preview Tracklist */}
        <div className="space-y-1.5">
          {previewTracks.map((song, idx) => {
            const isCurrent = currentTrack?.id === song.id;
            return (
              <button
                key={`daily-${song.id}`}
                type="button"
                onClick={() => {
                  if (isCurrent) {
                    togglePlay();
                  } else {
                    playTrack(song, tracks);
                  }
                }}
                className={`group w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl text-left transition-colors ${
                  isCurrent
                    ? "bg-[#FFF1F3] dark:bg-[#191214] border border-[#FF1738]/35"
                    : "hover:bg-[#F5F5F5] dark:hover:bg-[#171717] border border-transparent"
                }`}
              >
                <span className="w-5 text-xs font-medium text-[#666666] dark:text-[#999999] tabular-nums text-center shrink-0">
                  {isCurrent && isPlaying ? (
                    <Pause className="w-3.5 h-3.5 text-[#FF1738] mx-auto" />
                  ) : (
                    `0${idx + 1}`
                  )}
                </span>

                <Artwork
                  src={song.coverUrl}
                  alt={song.title}
                  className="w-11 h-11 rounded-xl shrink-0"
                />

                <div className="min-w-0 flex-1">
                  <p
                    className={`text-sm font-semibold truncate ${
                      isCurrent ? "text-[#FF1738]" : "text-[#111111] dark:text-white"
                    }`}
                  >
                    {song.title}
                  </p>
                  <p className="text-xs text-[#666666] dark:text-[#999999] truncate mt-0.5">
                    {song.artist}
                    {song.genre ? ` · ${song.genre}` : ""}
                  </p>
                </div>

                {song.duration > 0 && (
                  <span className="text-xs text-[#666666] dark:text-[#999999] tabular-nums shrink-0 hidden sm:inline">
                    {formatTime(song.duration)}
                  </span>
                )}
              </button>
            );
          })}
          {tracks.length > 5 && (
            <p className="px-3 pt-1.5 text-xs text-[#666666] dark:text-[#999999] tabular-nums">
              +{tracks.length - 5} more tracks queued when you hit Play Mix
            </p>
          )}
        </div>
      </div>
    </section>
  );
});
