import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, RefreshCw } from "lucide-react";
import { ArtistAvatar } from "../common/ArtistAvatar";
import { SongCard } from "../music/SongCard";
import type { HomeArtistItem, Song } from "../../types/music";
import { toRenderableText } from "../../utils/errorUtils";

interface BecauseYouListenSectionProps {
  mode: "personalized" | "discovery";
  heading: string;
  seedArtist: string;
  seedArtistsAvailable: string[];
  artists: HomeArtistItem[];
  songs: Song[];
  onSwitchSeedArtist: (artistName: string) => void;
  onStartRadio: (artistName: string) => void;
}

export const BecauseYouListenSection = memo(function BecauseYouListenSection({
  mode,
  heading,
  seedArtist,
  seedArtistsAvailable,
  artists,
  songs,
  onSwitchSeedArtist,
  onStartRadio,
}: BecauseYouListenSectionProps) {
  if (artists.length === 0 && songs.length === 0) return null;

  const canSwitchArtists = seedArtistsAvailable.length > 1;
  const nextSeedArtist = canSwitchArtists
    ? seedArtistsAvailable[
        (seedArtistsAvailable.findIndex((a) => a.toLowerCase() === seedArtist.toLowerCase()) + 1) %
          seedArtistsAvailable.length
      ]
    : null;

  return (
    <section className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#FF1738] uppercase tracking-[0.12em]">
            {mode === "personalized" ? "Taste Match" : "Artist Spotlight"}
          </p>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-white tracking-tight mt-0.5 truncate">
            {heading}
          </h2>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {nextSeedArtist && (
            <button
              type="button"
              onClick={() => onSwitchSeedArtist(nextSeedArtist)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-xl bg-white dark:bg-[#111111] hover:bg-[#FAFAFA] dark:hover:bg-[#171717] border border-black/[0.09] dark:border-white/[0.10] text-xs font-medium text-[#333333] dark:text-[#CCCCCC] hover:text-[#111111] dark:hover:text-white shadow-xs dark:shadow-none transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#FF1738]" />
              <span>Switch to {nextSeedArtist}</span>
            </button>
          )}
          <Link
            to={`/search?q=${encodeURIComponent(seedArtist)}`}
            className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-[#666666] dark:text-[#999999] hover:text-[#FF1738] whitespace-nowrap transition-colors"
          >
            <span>More</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Multi-artist selector tabs when user listens to several artists */}
      {canSwitchArtists && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {seedArtistsAvailable.map((candidate) => {
            const active = candidate.toLowerCase() === seedArtist.toLowerCase();
            return (
              <button
                key={candidate}
                type="button"
                onClick={() => onSwitchSeedArtist(candidate)}
                className={`px-3.5 min-h-[34px] rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                  active
                    ? "bg-[#111111] text-white border-[#111111] dark:bg-white dark:text-[#080808] dark:border-white font-semibold"
                    : "bg-white dark:bg-[#111111] text-[#666666] dark:text-[#999999] hover:text-[#111111] dark:hover:text-white border-black/[0.09] dark:border-white/[0.08]"
                }`}
              >
                {candidate}
              </button>
            );
          })}
        </div>
      )}

      {/* Recommended Similar Artists */}
      {artists.length > 0 && (
        <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
          {artists.map((artist) => (
            <button
              key={`rec-artist-${artist.id}`}
              type="button"
              onClick={() => onStartRadio(artist.name)}
              className="group flex items-center gap-3 min-w-[215px] max-w-[245px] shrink-0 p-2.5 pr-4 rounded-2xl bg-white dark:bg-[#111111] hover:bg-[#FAFAFA] dark:hover:bg-[#171717] border border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.15] dark:hover:border-white/[0.14] shadow-xs dark:shadow-none text-left transition-all duration-200"
            >
              <ArtistAvatar
                src={artist.profileImage || artist.coverUrl}
                alt={artist.name}
                cropPosition={artist.cropPosition}
                imageVerificationStatus={artist.imageVerificationStatus}
                variant={artist.isBhakti ? "bhakti" : "default"}
                className="w-12 h-12 rounded-full border border-black/[0.08] dark:border-white/[0.1] group-hover:border-[#FF1738]/55 transition-colors"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#111111] dark:text-white group-hover:text-[#FF1738] truncate transition-colors">
                  {artist.name}
                </p>
                <p className="text-xs text-[#666666] dark:text-[#999999] truncate mt-0.5">{toRenderableText(artist.reason)}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Recommended Songs Row */}
      {songs.length > 0 && (
        <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
          {songs.map((song) => (
            <div key={`because-song-${song.id}`} className="w-[154px] sm:w-[174px] lg:w-[186px] shrink-0">
              <SongCard song={song} queue={songs} hideProvider />
            </div>
          ))}
        </div>
      )}
    </section>
  );
});
