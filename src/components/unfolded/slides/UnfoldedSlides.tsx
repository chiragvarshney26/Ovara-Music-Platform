import { Disc3, Download, Music2, Pause, Play, RotateCcw, Share2 } from "lucide-react";
import { ArtistAvatar } from "../../common/ArtistAvatar";
import { Artwork } from "../../common/Artwork";
import { OvaraLogo } from "../../common/OvaraLogo";
import { AnimatedCounter } from "../AnimatedCounter";
import { UnfoldedVinyl3D } from "../UnfoldedVinyl3D";
import { formatRecapDurationCompact } from "../../../services/unfoldedAnalytics";
import type { Song } from "../../../types/music";
import type { UnfoldedYearRecap } from "../../../types/unfolded";

const SHORT_MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

interface SlideActionProps {
  recap: UnfoldedYearRecap;
  listenerName?: string;
}

export function IntroSlide({
  recap,
  onBegin,
  onExploreMusic,
}: {
  recap: UnfoldedYearRecap;
  onBegin: () => void;
  onExploreMusic: () => void;
}) {
  const isEmpty = recap.currentMeaningfulPlays === 0;
  const isCollecting = recap.status === "collecting";
  const progressPct = Math.min(
    100,
    Math.round((recap.currentMeaningfulPlays / Math.max(1, recap.minimumMeaningfulPlaysRequired)) * 100)
  );

  return (
    <div className="relative w-full max-w-4xl mx-auto flex flex-col items-center text-center px-4 py-4">
      <div className="mb-6 sm:mb-8">
        <UnfoldedVinyl3D
          coverUrl={recap.topSong?.coverUrl}
          alt={recap.topSong?.title || `OVARA UNFOLDED ${recap.year}`}
          size="lg"
          spinning
        />
      </div>

      <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.26em] text-[#C8C8C8] mb-2">
        OVARA UNFOLDED · {recap.year}
      </p>

      <h1 className="font-display text-4xl sm:text-6xl md:text-7xl font-extrabold tracking-tight text-white leading-[1.03] text-balance max-w-3xl">
        {isEmpty
          ? `Your ${recap.year} Story Is Waiting`
          : recap.hasOpened
            ? "Relive Your Musical Journey"
            : "Your Year Had a Sound"}
      </h1>

      <p className="mt-4 text-base sm:text-lg text-[#C8C8C8] max-w-xl leading-relaxed">
        Your Year. Your Sound. Your Story.
      </p>

      {isEmpty ? (
        <div
          className="mt-7 w-full max-w-md rounded-2xl bg-[#111111]/90 border border-white/[0.1] p-5 space-y-4"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="text-sm text-[#C8C8C8] leading-relaxed">
            No meaningful {recap.year} listens have been recorded yet. Stream at least{" "}
            <strong className="text-white">{recap.minimumMeaningfulPlaysRequired} songs</strong> on
            OVARA to unfold your genuine annual recap.
          </p>
          <button
            type="button"
            onClick={onExploreMusic}
            className="w-full min-h-[48px] px-6 rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-sm font-semibold tracking-wide transition-transform duration-150 active:scale-[0.98]"
          >
            EXPLORE MUSIC
          </button>
        </div>
      ) : (
        <div className="mt-7 flex flex-col items-center gap-4" onClick={(e) => e.stopPropagation()}>
          {isCollecting && (
            <div className="w-full max-w-xs space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#C8C8C8] tabular-nums">
                <span>Early {recap.year} preview</span>
                <span>
                  {recap.currentMeaningfulPlays} / {recap.minimumMeaningfulPlaysRequired} plays
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.1] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#FF1738] transition-transform duration-300 origin-left"
                  style={{ transform: `scaleX(${progressPct / 100})` }}
                />
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onBegin}
            className="min-h-[50px] px-8 rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-sm font-semibold tracking-[0.14em] uppercase transition-transform duration-150 active:scale-[0.98] shadow-[0_14px_38px_rgba(255,23,56,0.36)]"
          >
            LET&apos;S BEGIN
          </button>

          {recap.isIncompleteHistorical && recap.historicalNote && (
            <p className="text-xs text-[#999999] max-w-md">{recap.historicalNote}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function NumbersSlide({ recap }: SlideActionProps) {
  const { summary, monthlyMinutes } = recap;
  const maxMonthMin = Math.max(1, ...monthlyMinutes);
  const useHours = summary.totalHoursDecimal >= 1;

  return (
    <div className="w-full max-w-4xl mx-auto px-4 space-y-7 sm:space-y-9">
      <div className="space-y-2 text-center sm:text-left">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
          Chapter 01 · Your Year in Numbers
        </p>
        <h2 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight text-balance">
          Every Minute Felt Personal
        </h2>
      </div>

      {/* Primary Hero Metric + Supporting Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-[1.15fr_1fr] gap-5 items-stretch">
        <div className="rounded-3xl bg-[#111111] border border-[#FF1738]/30 p-6 sm:p-8 flex flex-col justify-between shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C8C8C8]">
            Verified Listening Time
          </p>
          <div className="my-4">
            <p className="font-display text-5xl sm:text-7xl font-extrabold text-white tracking-tight leading-none">
              <AnimatedCounter
                value={useHours ? summary.totalHoursDecimal : summary.totalMinutes}
                decimals={useHours ? 1 : 0}
              />
              <span className="text-2xl sm:text-3xl font-semibold text-[#FF1738] ml-2">
                {useHours ? "hrs" : "min"}
              </span>
            </p>
          </div>
          <p className="text-xs sm:text-sm text-[#999999] tabular-nums">
            {summary.meaningfulPlays} meaningful plays · {summary.completedPlays} completed tracks
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3.5">
          <div className="rounded-2xl bg-[#111111] border border-white/[0.08] p-5 flex flex-col justify-between">
            <span className="text-xs text-[#999999]">Unique Songs</span>
            <p className="font-display text-3xl sm:text-4xl font-bold text-white mt-2">
              <AnimatedCounter value={summary.uniqueSongsCount} />
            </p>
          </div>

          <div className="rounded-2xl bg-[#111111] border border-white/[0.08] p-5 flex flex-col justify-between">
            <span className="text-xs text-[#999999]">Unique Artists</span>
            <p className="font-display text-3xl sm:text-4xl font-bold text-white mt-2">
              <AnimatedCounter value={summary.uniqueArtistsCount} />
            </p>
          </div>

          <div className="col-span-2 rounded-2xl bg-[#111111] border border-white/[0.08] p-5 flex items-center justify-between gap-4">
            <div>
              <span className="text-xs text-[#999999]">Most Active Month</span>
              <p className="font-display text-2xl sm:text-3xl font-bold text-white mt-1">
                {summary.mostActiveMonthLabel}
              </p>
            </div>
            <p className="text-sm font-semibold text-[#FF1738] tabular-nums shrink-0">
              {summary.mostActiveMonthMinutes} min
            </p>
          </div>
        </div>
      </div>

      {/* 12-Month Rhythm Silhouette */}
      <div className="rounded-2xl bg-[#111111]/80 border border-white/[0.08] p-4 sm:p-5">
        <div className="flex items-center justify-between text-xs text-[#999999] mb-3">
          <span>Monthly Listening Cadence</span>
          <span className="tabular-nums">{recap.year}</span>
        </div>
        <div className="grid grid-cols-12 gap-1.5 sm:gap-2 items-end h-16">
          {monthlyMinutes.map((mins, idx) => {
            const ratio = Math.max(0.08, mins / maxMonthMin);
            const isPeak = idx === summary.mostActiveMonthIndex && mins > 0;
            return (
              <div key={SHORT_MONTHS[idx] + idx} className="flex flex-col items-center gap-1.5 h-full justify-end">
                <div className="w-full h-11 flex items-end">
                  <div
                    className={`w-full rounded-t-md transition-transform duration-500 origin-bottom ${
                      isPeak ? "bg-[#FF1738]" : mins > 0 ? "bg-[#C8C8C8]/65" : "bg-white/[0.08]"
                    }`}
                    style={{
                      height: "100%",
                      transform: `scaleY(${mins > 0 ? ratio : 0.12})`,
                    }}
                  />
                </div>
                <span
                  className={`text-[10px] tabular-nums ${
                    isPeak ? "text-[#FF1738] font-bold" : "text-[#888888]"
                  }`}
                >
                  {SHORT_MONTHS[idx]}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function TopArtistsSlide({ recap }: SlideActionProps) {
  const lead = recap.topArtists[0];
  const rest = recap.topArtists.slice(1, 5);
  const maxSec = Math.max(1, lead?.listeningSeconds || 1);

  return (
    <div className="w-full max-w-4xl mx-auto px-4 space-y-6 sm:space-y-8">
      <div className="space-y-2 text-center sm:text-left">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
          Chapter 02 · Your Top Artists
        </p>
        <h2 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight">
          The Voices You Kept Close
        </h2>
      </div>

      {lead ? (
        <div className="grid grid-cols-1 lg:grid-cols-[0.95fr_1.05fr] gap-5 items-stretch">
          {/* #1 Artist Spotlight */}
          <div className="rounded-3xl bg-gradient-to-br from-[#21070D] via-[#111111] to-[#0B0B0B] border border-[#FF1738]/35 p-6 sm:p-7 flex flex-col items-center text-center justify-center">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#FF1738] mb-4">
              #1 Most Listened Artist
            </p>
            <div className="relative mb-5">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-3 rounded-full bg-[#FF1738]/25 blur-xl"
              />
              <ArtistAvatar
                src={lead.profileImage}
                alt={lead.name}
                cropPosition={lead.cropPosition}
                imageVerificationStatus={lead.imageVerificationStatus}
                priority
                displayWidth={384}
                className="relative w-32 h-32 sm:w-40 sm:h-40 rounded-full border-2 border-[#FF1738]/70 shadow-[0_20px_50px_rgba(0,0,0,0.8)]"
              />
            </div>
            <h3 className="font-display text-2xl sm:text-3xl font-bold text-white truncate max-w-full">
              {lead.name}
            </h3>
            <p className="text-sm text-[#C8C8C8] mt-1.5 tabular-nums">
              {formatRecapDurationCompact(lead.listeningSeconds)} · {lead.playCount}{" "}
              {lead.playCount === 1 ? "play" : "plays"}
            </p>
            {lead.topSongTitle && (
              <p className="text-xs text-[#999999] mt-3 truncate max-w-full">
                Signature track: <span className="text-white">{lead.topSongTitle}</span>
              </p>
            )}
          </div>

          {/* #2 to #5 */}
          <div className="rounded-3xl bg-[#111111] border border-white/[0.08] p-5 flex flex-col justify-center gap-3.5">
            {rest.length === 0 ? (
              <p className="text-sm text-[#999999] text-center py-6">
                Stream additional artists across OVARA to fill out your Top 5 roster.
              </p>
            ) : (
              rest.map((artist, idx) => {
                const ratio = Math.max(0.14, artist.listeningSeconds / maxSec);
                return (
                  <div key={artist.normalizedName} className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-xs font-bold text-[#C8C8C8] w-4 tabular-nums">
                          {idx + 2}
                        </span>
                        <ArtistAvatar
                          src={artist.profileImage}
                          alt={artist.name}
                          cropPosition={artist.cropPosition}
                          imageVerificationStatus={artist.imageVerificationStatus}
                          priority
                          displayWidth={180}
                          className="w-13 h-13 sm:w-14 sm:h-14 rounded-full border border-white/[0.14] shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-sm sm:text-base font-semibold text-white truncate">
                            {artist.name}
                          </p>
                          {artist.topSongTitle && (
                            <p className="text-xs text-[#888888] truncate">{artist.topSongTitle}</p>
                          )}
                        </div>
                      </div>
                      <span className="text-xs font-medium text-[#C8C8C8] tabular-nums shrink-0">
                        {formatRecapDurationCompact(artist.listeningSeconds)}
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#FF1738] to-[#C8C8C8] origin-left"
                        style={{ transform: `scaleX(${ratio})` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <p className="text-sm text-[#999999]">Keep listening to uncover your Top Artists.</p>
      )}
    </div>
  );
}

export function NumberOneSongSlide({
  recap,
  isPlayingCurrent,
  onPlayTopSong,
}: SlideActionProps & {
  isPlayingCurrent: boolean;
  onPlayTopSong: (song: Song) => void;
}) {
  const topSong = recap.topSong;
  if (!topSong) {
    return (
      <div className="w-full max-w-3xl mx-auto px-4 text-center space-y-3">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
          Chapter 03 · Your Number One Song
        </p>
        <p className="text-sm text-[#999999]">Play songs to reveal your top track of {recap.year}.</p>
      </div>
    );
  }

  const playableSong: Song = {
    id: topSong.songId,
    title: topSong.title,
    artist: topSong.artist,
    singer: topSong.singer,
    album: topSong.album,
    coverUrl: topSong.coverUrl,
    duration: 0,
    durationMs: 0,
    genre: topSong.genre,
    language: topSong.language,
    releaseYear: topSong.releaseYear,
    provider: "youtube",
    playbackType: "full",
    fullPlaybackAvailable: true,
    audioUrl: "",
  };

  return (
    <div className="w-full max-w-4xl mx-auto px-4">
      <div className="grid grid-cols-1 lg:grid-cols-[auto_1fr] gap-8 sm:gap-12 items-center">
        <div className="flex justify-center">
          <UnfoldedVinyl3D
            coverUrl={topSong.coverUrl}
            alt={topSong.title}
            size="lg"
            spinning={isPlayingCurrent}
          />
        </div>

        <div className="space-y-4 text-center lg:text-left min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
            Chapter 03 · Your #1 Song of {recap.year}
          </p>

          <h2 className="font-display text-3xl sm:text-5xl font-extrabold text-white tracking-tight leading-[1.08] text-balance">
            {topSong.title}
          </h2>

          <div className="space-y-1.5 text-sm sm:text-base text-[#C8C8C8]">
            <p className="font-medium text-white">{topSong.singer || topSong.artist}</p>
            {topSong.directorCreditVerified && topSong.musicDirectors.length > 0 && (
              <p className="text-xs sm:text-sm text-[#999999]">
                Music by <span className="text-[#C8C8C8]">{topSong.musicDirectors.join(", ")}</span>
              </p>
            )}
            {topSong.album && !/^(single|unknown)$/i.test(topSong.album) && (
              <p className="text-xs text-[#888888]">{topSong.album}</p>
            )}
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-center lg:justify-start gap-6 text-sm text-[#C8C8C8] tabular-nums">
            <div>
              <span className="block text-xs text-[#888888]">Plays</span>
              <strong className="font-display text-2xl text-white">{topSong.playCount}</strong>
            </div>
            <div className="h-8 w-px bg-white/[0.1]" aria-hidden="true" />
            <div>
              <span className="block text-xs text-[#888888]">Time Spent</span>
              <strong className="font-display text-2xl text-white">
                {formatRecapDurationCompact(topSong.listeningSeconds)}
              </strong>
            </div>
          </div>

          <div className="pt-2" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => onPlayTopSong(playableSong)}
              className="inline-flex items-center gap-2.5 min-h-[46px] px-6 rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-sm font-semibold transition-transform duration-150 active:scale-[0.98] shadow-[0_12px_32px_rgba(255,23,56,0.3)]"
            >
              {isPlayingCurrent ? (
                <>
                  <Pause className="w-4 h-4 fill-white" />
                  <span>PAUSE TRACK</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-white ml-0.5" />
                  <span>PLAY AGAIN</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MusicDirectorsSlide({ recap }: SlideActionProps) {
  const directors = recap.topDirectors;

  return (
    <div className="w-full max-w-4xl mx-auto px-4 space-y-6 sm:space-y-8">
      <div className="space-y-2 text-center sm:text-left">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
          Chapter 04 · Verified Composers
        </p>
        <h2 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight text-balance">
          The Music Directors Who Scored Your Year
        </h2>
      </div>

      {directors.length === 0 ? (
        <div className="rounded-3xl bg-[#111111] border border-white/[0.08] p-7 sm:p-9 max-w-2xl space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FF1738]/12 border border-[#FF1738]/30 flex items-center justify-center text-[#FF1738]">
            <Music2 className="w-5 h-5" />
          </div>
          <h3 className="font-display text-xl font-semibold text-white">
            Verified Composer Credits Pending
          </h3>
          <p className="text-sm text-[#C8C8C8] leading-relaxed">
            OVARA separates playback vocalists from actual Music Directors. As you listen to songs
            from soundtrack albums with verified composer credits in {recap.year}, your top Music
            Directors will appear here accurately.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {directors.map((dir, index) => (
            <div
              key={dir.normalizedName}
              className={`rounded-2xl p-5 border flex items-center gap-4 ${
                index === 0
                  ? "bg-gradient-to-br from-[#21070D] via-[#111111] to-[#0C0C0C] border-[#FF1738]/40"
                  : "bg-[#111111] border-white/[0.08]"
              }`}
            >
              <ArtistAvatar
                src={dir.profileImage}
                alt={dir.name}
                cropPosition={dir.cropPosition}
                imageVerificationStatus={dir.imageVerificationStatus}
                priority
                displayWidth={180}
                className="w-16 h-16 sm:w-18 sm:h-18 rounded-full border border-white/[0.15] shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-semibold text-[#FF1738] tabular-nums">
                  #{index + 1} Composer
                </p>
                <h3 className="font-display text-lg sm:text-xl font-bold text-white truncate">
                  {dir.name}
                </h3>
                <p className="text-xs text-[#C8C8C8] tabular-nums">
                  {dir.songCount} {dir.songCount === 1 ? "song" : "songs"} ·{" "}
                  {formatRecapDurationCompact(dir.listeningSeconds)}
                </p>
                {dir.sampleAlbum && (
                  <p className="text-xs text-[#888888] truncate">Album: {dir.sampleAlbum}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MusicalWorldSlide({ recap }: SlideActionProps) {
  const leadGenre = recap.topGenres[0];

  return (
    <div className="w-full max-w-4xl mx-auto px-4 space-y-6 sm:space-y-8">
      <div className="space-y-2 text-center sm:text-left">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
          Chapter 05 · Your Musical World
        </p>
        <h2 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight text-balance">
          {leadGenre ? `Led by ${leadGenre.label}` : "Your Sound Spectrum"}
        </h2>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_0.8fr] gap-5">
        {/* Dynamic Sound Spectrum Bars */}
        <div className="rounded-3xl bg-[#111111] border border-white/[0.08] p-6 space-y-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C8C8C8]">
            Top Genres by Listening Time
          </p>
          <div className="space-y-3.5">
            {recap.topGenres.map((genre, idx) => (
              <div key={genre.label} className="space-y-1.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-white truncate pr-2">
                    {idx + 1}. {genre.label}
                  </span>
                  <span className="text-xs text-[#C8C8C8] tabular-nums shrink-0">
                    {genre.percentage}% · {formatRecapDurationCompact(genre.listeningSeconds)}
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className={`h-full rounded-full origin-left transition-transform duration-700 ${
                      idx === 0
                        ? "bg-[#FF1738]"
                        : idx === 1
                          ? "bg-[#C8C8C8]"
                          : "bg-white/45"
                    }`}
                    style={{ transform: `scaleX(${Math.max(0.08, genre.percentage / 100)})` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Languages Breakdown */}
        <div className="rounded-3xl bg-[#111111] border border-white/[0.08] p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C8C8C8]">
              Languages Streamed
            </p>
            <div className="space-y-3">
              {recap.topLanguages.map((lang, idx) => (
                <div
                  key={lang.label}
                  className="flex items-center justify-between py-2 border-b border-white/[0.06] last:border-b-0"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`text-xs font-bold tabular-nums w-4 ${
                        idx === 0 ? "text-[#FF1738]" : "text-[#888888]"
                      }`}
                    >
                      0{idx + 1}
                    </span>
                    <span className="text-sm font-medium text-white truncate">{lang.label}</span>
                  </div>
                  <span className="text-xs font-semibold text-[#C8C8C8] tabular-nums">
                    {lang.percentage}%
                  </span>
                </div>
              ))}
            </div>
          </div>

          <p className="text-xs text-[#888888] leading-relaxed">
            Derived strictly from tracks played past the meaningful listening threshold.
          </p>
        </div>
      </div>
    </div>
  );
}

export function PersonalitySlide({ recap }: SlideActionProps) {
  const personality = recap.personality;
  if (!personality) return null;

  return (
    <div className="w-full max-w-3xl mx-auto px-4 text-center space-y-6">
      <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
        Chapter 06 · Music Personality
      </p>

      <div className="rounded-3xl bg-gradient-to-b from-[#1B070C] via-[#111111] to-[#0A0A0A] border border-[#FF1738]/35 p-7 sm:p-11 space-y-5 shadow-[0_28px_70px_rgba(0,0,0,0.75)]">
        <h2 className="font-display text-3xl sm:text-5xl md:text-6xl font-extrabold text-white tracking-tight text-balance">
          {personality.title}
        </h2>
        <p className="text-base sm:text-lg font-medium text-[#FF1738]">{personality.subtitle}</p>
        <p className="text-sm sm:text-base text-[#C8C8C8] max-w-xl mx-auto leading-relaxed">
          {personality.description}
        </p>

        <div className="pt-4 border-t border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-4 text-sm">
          <span className="text-[#888888]">{personality.supportingStatLabel}</span>
          <span className="hidden sm:inline text-[#666666]" aria-hidden="true">
            ·
          </span>
          <span className="font-display font-bold text-white tabular-nums">
            {personality.supportingStatValue}
          </span>
        </div>
      </div>
    </div>
  );
}

export function MusicalMomentSlide({ recap }: SlideActionProps) {
  const { summary, milestones } = recap;
  const discovery = summary.topDiscoveryTrack;

  return (
    <div className="w-full max-w-4xl mx-auto px-4 space-y-6 sm:space-y-8">
      <div className="space-y-2 text-center sm:text-left">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
          Chapter 07 · Peak Moments
        </p>
        <h2 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight">
          When the Music Hit Deepest
        </h2>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {milestones.map((m) => (
          <div
            key={m.label}
            className="rounded-2xl bg-[#111111] border border-white/[0.08] p-5 space-y-2"
          >
            <p className="text-xs text-[#999999]">{m.label}</p>
            <p className="font-display text-2xl sm:text-3xl font-bold text-white tabular-nums">
              {m.value}
            </p>
            <p className="text-xs text-[#888888]">{m.detail}</p>
          </div>
        ))}
      </div>

      {discovery && (
        <div className="rounded-3xl bg-[#111111] border border-white/[0.1] p-5 sm:p-6 flex items-center gap-4 sm:gap-6">
          <Artwork
            src={discovery.coverUrl}
            alt={discovery.title}
            priority
            displayWidth={180}
            className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl shrink-0"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-semibold text-[#FF1738]">
              Standout Track · {discovery.monthLabel} {recap.year}
            </p>
            <h3 className="font-display text-lg sm:text-2xl font-bold text-white truncate">
              {discovery.title}
            </h3>
            <p className="text-xs sm:text-sm text-[#C8C8C8] truncate">{discovery.artist}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export function FinalPosterSlide({
  recap,
  listenerName,
  sharingBusy,
  downloadingBusy,
  onShare,
  onDownload,
  onReplay,
}: SlideActionProps & {
  sharingBusy: boolean;
  downloadingBusy: boolean;
  onShare: () => void;
  onDownload: () => void;
  onReplay: () => void;
}) {
  const topArtist = recap.topArtists[0];
  const topSong = recap.topSong;
  const topDirector = recap.topDirectors[0];
  const topGenre = recap.topGenres[0];

  return (
    <div className="w-full max-w-4xl mx-auto px-4">
      <div className="grid grid-cols-1 lg:grid-cols-[0.95fr_1.05fr] gap-7 items-center">
        {/* Campaign Poster Preview Card */}
        <div className="rounded-3xl bg-gradient-to-br from-[#1C070C] via-[#111111] to-[#070707] border border-[#C8C8C8]/25 p-6 space-y-5 shadow-[0_28px_72px_rgba(0,0,0,0.85)]">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
            <OvaraLogo size="sm" forceLight />
            <span className="text-xs font-semibold tracking-[0.18em] text-[#FF1738] uppercase tabular-nums">
              UNFOLDED · {recap.year}
            </span>
          </div>

          <div className="flex items-center gap-4">
            <Artwork
              src={topSong?.coverUrl}
              alt={topSong?.title || "Top cover"}
              priority
              displayWidth={180}
              className="w-20 h-20 rounded-2xl border border-white/[0.14] shrink-0"
            />
            {topArtist && (
              <ArtistAvatar
                src={topArtist.profileImage}
                alt={topArtist.name}
                cropPosition={topArtist.cropPosition}
                imageVerificationStatus={topArtist.imageVerificationStatus}
                priority
                displayWidth={180}
                className="w-16 h-16 rounded-full border-2 border-[#FF1738]/70 shrink-0"
              />
            )}
            <div className="min-w-0">
              <p className="text-xs text-[#999999] truncate">
                {listenerName ? `${listenerName}'s Year` : "Annual Edition"}
              </p>
              <p className="font-display text-lg font-bold text-white truncate">
                {recap.personality?.title || "Music Listener"}
              </p>
              <p className="text-xs text-[#FF1738] tabular-nums mt-0.5">
                {recap.summary.totalHoursDecimal >= 1
                  ? `${recap.summary.totalHoursDecimal} hours listened`
                  : `${recap.summary.totalMinutes} minutes listened`}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
            <div className="rounded-xl bg-black/40 border border-white/[0.06] p-3">
              <span className="text-[#888888] block">Top Artist</span>
              <strong className="text-sm text-white block truncate mt-0.5">
                {topArtist?.name || "—"}
              </strong>
            </div>
            <div className="rounded-xl bg-black/40 border border-white/[0.06] p-3">
              <span className="text-[#888888] block">Top Song</span>
              <strong className="text-sm text-white block truncate mt-0.5">
                {topSong?.title || "—"}
              </strong>
            </div>
            <div className="rounded-xl bg-black/40 border border-white/[0.06] p-3">
              <span className="text-[#888888] block">
                {topDirector ? "Top Composer" : "Lead Genre"}
              </span>
              <strong className="text-sm text-white block truncate mt-0.5">
                {topDirector?.name || topGenre?.label || "Bollywood"}
              </strong>
            </div>
            <div className="rounded-xl bg-black/40 border border-white/[0.06] p-3">
              <span className="text-[#888888] block">Unique Tracks</span>
              <strong className="text-sm text-white block tabular-nums mt-0.5">
                {recap.summary.uniqueSongsCount}
              </strong>
            </div>
          </div>

          <p className="text-xs font-semibold tracking-wide text-[#C8C8C8] pt-1">
            Your Year. Your Sound. Your Story.
          </p>
        </div>

        {/* Share / Export / Replay Actions */}
        <div className="space-y-5 text-center lg:text-left" onClick={(e) => e.stopPropagation()}>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#FF1738]">
              OVARA UNFOLDED · {recap.year}
            </p>
            <h2 className="font-display text-3xl sm:text-5xl font-extrabold text-white tracking-tight text-balance">
              Your Year, Your Story
            </h2>
            <p className="text-sm sm:text-base text-[#C8C8C8] leading-relaxed">
              Save your high-resolution campaign poster or share your {recap.year} music story directly.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col gap-3">
            <button
              type="button"
              onClick={onShare}
              disabled={sharingBusy}
              className="inline-flex items-center justify-center gap-2.5 min-h-[48px] px-6 rounded-xl bg-[#FF1738] hover:bg-[#D91028] disabled:opacity-60 text-white text-sm font-semibold tracking-wide transition-colors whitespace-nowrap"
            >
              <Share2 className="w-4 h-4" />
              <span>{sharingBusy ? "PREPARING SHARE..." : "SHARE MY STORY"}</span>
            </button>

            <button
              type="button"
              onClick={onDownload}
              disabled={downloadingBusy}
              className="inline-flex items-center justify-center gap-2.5 min-h-[48px] px-6 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] border border-white/[0.14] disabled:opacity-60 text-white text-sm font-semibold tracking-wide transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingBusy ? "RENDERING POSTER..." : "DOWNLOAD POSTER"}</span>
            </button>

            <button
              type="button"
              onClick={onReplay}
              className="inline-flex items-center justify-center gap-2.5 min-h-[44px] px-6 rounded-xl text-[#C8C8C8] hover:text-white text-sm font-medium transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              <span>REPLAY MY YEAR</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function UnfoldedEmptyPlaceholderIcon() {
  return <Disc3 className="w-5 h-5 text-[#FF1738]" />;
}
