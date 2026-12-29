import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useLibrary } from "../../context/LibraryContext";
import { formatRecapDurationCompact } from "../../services/unfoldedAnalytics";
import { UnfoldedVinyl3D } from "./UnfoldedVinyl3D";

export interface OvaraUnfoldedBannerProps {
  year?: number;
  yearTabs?: number[];
  onSelectYear?: (year: number) => void;
}

const OUTER_CHAMFER_CLIP =
  "polygon(0 0, calc(100% - 32px) 0, 100% 32px, 100% 100%, 24px 100%, 0 calc(100% - 24px))";

const STAGE_CHAMFER_CLIP =
  "polygon(20px 0, 100% 0, 100% calc(100% - 20px), calc(100% - 20px) 100%, 0 100%, 0 20px)";

export function OvaraUnfoldedBanner({
  year,
  yearTabs,
  onSelectYear,
}: OvaraUnfoldedBannerProps = {}) {
  const { settings } = useAuth();
  const isLight = settings.theme === "light";
  const { activeUnfoldedYear, getRecapForYear, listeningHistory } = useLibrary();
  const targetYear = year ?? activeUnfoldedYear;
  const recap = getRecapForYear(targetYear);

  const isReady = recap.status === "ready";
  const isCollecting = recap.status === "collecting";

  const timeText =
    recap.summary.totalHoursDecimal >= 1
      ? `${recap.summary.totalHoursDecimal} hrs`
      : formatRecapDurationCompact(recap.summary.totalListeningSeconds);

  const artistsLabel = `${recap.summary.uniqueArtistsCount} ${
    recap.summary.uniqueArtistsCount === 1 ? "artist" : "artists"
  }`;

  const personalityOrStatus = isReady
    ? recap.personality?.title || `${recap.summary.uniqueSongsCount} tracks`
    : isCollecting
      ? `${recap.currentMeaningfulPlays}/${recap.minimumMeaningfulPlaysRequired} listens`
      : "Your Sound Archive";

  const infoItems = [
    { label: String(recap.year), emphasize: true },
    { label: timeText, emphasize: false },
    { label: artistsLabel, emphasize: false },
    { label: personalityOrStatus, emphasize: false },
  ];

  // Resolve real song artwork strictly from the user's recap / listening history
  const yearHistorySongs = listeningHistory
    .filter((entry) => new Date(entry.playedAt).getFullYear() === recap.year)
    .map((entry) => entry.song)
    .filter((song) => Boolean(song?.coverUrl));

  const primaryCover =
    recap.topSong?.coverUrl ||
    recap.summary.topDiscoveryTrack?.coverUrl ||
    yearHistorySongs[0]?.coverUrl ||
    undefined;

  const secondaryCoverCandidates = [
    recap.summary.topDiscoveryTrack?.coverUrl,
    ...yearHistorySongs.map((s) => s.coverUrl),
  ].filter((url): url is string => Boolean(url && url !== primaryCover));

  const secondaryCover = secondaryCoverCandidates[0];
  const featuredTrackTitle =
    recap.topSong?.title || recap.summary.topDiscoveryTrack?.title || "";

  return (
    <section
      aria-label={`OVARA UNFOLDED ${recap.year}`}
      className="relative group/banner animate-ovara-unfolded-enter overflow-x-clip"
    >
      {/* Offset background architectural plane for asymmetric layered depth */}
      <div
        aria-hidden="true"
        className="hidden sm:block pointer-events-none absolute -top-2 right-3 left-10 bottom-2 bg-[#E9E9E6] dark:bg-[#171717]/80 border border-black/[0.07] dark:border-white/[0.07]"
        style={{ clipPath: STAGE_CHAMFER_CLIP }}
      />

      {/* Sculpted outer 1px metallic border frame wrapping primary luxury surface */}
      <div
        className="relative p-[1px] transition-[filter] duration-300"
        style={{
          clipPath: OUTER_CHAMFER_CLIP,
          background: isLight
            ? "linear-gradient(132deg, rgba(17,17,17,0.18) 0%, rgba(17,17,17,0.08) 45%, rgba(17,17,17,0.18) 100%)"
            : "linear-gradient(132deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.09) 45%, rgba(200,200,200,0.2) 100%)",
        }}
      >
        <div
          className="relative overflow-hidden bg-white dark:bg-[#111111]"
          style={{ clipPath: OUTER_CHAMFER_CLIP }}
        >
          {/* Monochrome studio lighting & soft top metallic light sweep */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage: isLight
                ? "radial-gradient(circle at 80% 34%, rgba(0,0,0,0.055) 0%, rgba(0,0,0,0.02) 38%, transparent 66%), radial-gradient(circle at 10% 92%, rgba(0,0,0,0.03) 0%, transparent 48%)"
                : "radial-gradient(circle at 80% 34%, rgba(200,200,200,0.12) 0%, rgba(255,255,255,0.03) 38%, transparent 66%), radial-gradient(circle at 10% 92%, rgba(255,255,255,0.04) 0%, transparent 48%)",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-0 group-hover/banner:opacity-100 transition-opacity duration-500 motion-reduce:hidden"
            style={{
              background: isLight
                ? "linear-gradient(115deg, transparent 22%, rgba(0,0,0,0.028) 48%, transparent 74%)"
                : "linear-gradient(115deg, transparent 22%, rgba(255,255,255,0.045) 48%, transparent 74%)",
            }}
          />

          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[1.22fr_0.98fr] items-stretch gap-6 lg:gap-8 p-5 sm:p-8 lg:px-10 lg:py-8">
            {/* Left Asymmetric Editorial Block */}
            <div className="min-w-0 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                {/* Brand Lockup + Optional Year Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-black/[0.1] dark:border-white/[0.12]">
                  <p className="flex items-center flex-wrap gap-x-2 text-[11px] sm:text-xs uppercase leading-none">
                    <span className="font-semibold tracking-[0.22em] text-[#666666] dark:text-[#A5A5A5]">
                      OVARA
                    </span>
                    <span className="font-display font-bold tracking-[0.34em] text-[#111111] dark:text-white">
                      UNFOLDED
                    </span>
                    <span className="text-[#888888] dark:text-[#A5A5A5]" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-medium tracking-[0.2em] text-[#444444] dark:text-[#C8C8C8] tabular-nums">
                      {recap.year}
                    </span>
                  </p>

                  {yearTabs && yearTabs.length > 1 && onSelectYear && (
                    <div
                      role="tablist"
                      aria-label="OVARA UNFOLDED years"
                      className="flex items-center gap-4"
                    >
                      {yearTabs.map((yr) => {
                        const active = yr === recap.year;
                        return (
                          <button
                            key={yr}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => onSelectYear(yr)}
                            className={`pb-0.5 text-xs font-medium tabular-nums transition-colors border-b focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#111111] dark:focus-visible:outline-white ${
                              active
                                ? "text-[#111111] dark:text-white border-[#111111] dark:border-white"
                                : "text-[#666666] dark:text-[#A5A5A5] border-transparent hover:text-[#111111] dark:hover:text-white"
                            }`}
                          >
                            {yr}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Bold Editorial Headline */}
                <h2 className="font-display text-2xl sm:text-[2rem] lg:text-[2.25rem] font-bold text-[#111111] dark:text-white tracking-[-0.025em] leading-[1.08] text-balance">
                  Relive Your Musical Journey.
                </h2>

                {/* Clean Horizontal Information Row (Year · Listening Time · Unique Artists · Personality) */}
                <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-[13px] text-[#666666] dark:text-[#A5A5A5] tabular-nums">
                  {infoItems.map((item, idx) => (
                    <span
                      key={`${item.label}-${idx}`}
                      className="inline-flex items-center gap-2.5"
                    >
                      {idx > 0 && (
                        <span className="text-black/20 dark:text-white/25" aria-hidden="true">
                          ·
                        </span>
                      )}
                      <span className={item.emphasize ? "text-[#111111] dark:text-white font-medium" : "text-[#4A4A4A] dark:text-[#C8C8C8]"}>
                        {item.label}
                      </span>
                    </span>
                  ))}
                </p>
              </div>

              {/* Luxury Monochrome CTA */}
              <div className="flex flex-wrap items-center gap-5 pt-1">
                <Link
                  to={`/unfolded/${recap.year}`}
                  className="group/cta inline-flex items-center justify-center gap-3 min-h-[46px] px-6 rounded-[4px] bg-[#111111] hover:bg-[#242424] text-white dark:bg-white dark:hover:bg-[#E5E5E5] dark:text-[#080808] text-xs font-bold tracking-[0.2em] uppercase whitespace-nowrap shrink-0 transition-[background-color,transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0 shadow-[0_10px_24px_rgba(0,0,0,0.14)] dark:shadow-[0_10px_24px_rgba(255,255,255,0.08)] hover:shadow-[0_16px_32px_rgba(0,0,0,0.2)] dark:hover:shadow-[0_16px_36px_rgba(200,200,200,0.18)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111] dark:focus-visible:outline-white motion-reduce:transition-none motion-reduce:transform-none"
                >
                  <span>UNFOLD MY YEAR</span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 ease-out group-hover/cta:translate-x-1 motion-reduce:transform-none" />
                </Link>

                {featuredTrackTitle && (
                  <p className="text-xs text-[#666666] dark:text-[#A5A5A5] truncate max-w-[240px] sm:max-w-[280px]">
                    <span className="text-[#4A4A4A] dark:text-[#C8C8C8]">Featured:</span>{" "}
                    <span className="text-[#111111] dark:text-white/90">{featuredTrackTitle}</span>
                  </p>
                )}
              </div>
            </div>

            {/* Right Asymmetric Layered Stage with 3D Vinyl & User Song Artwork */}
            <div className="flex items-center justify-center lg:justify-end">
              <div
                className="relative w-full max-w-[380px] p-[1px]"
                style={{
                  clipPath: STAGE_CHAMFER_CLIP,
                  background: isLight
                    ? "linear-gradient(155deg, rgba(17,17,17,0.14) 0%, rgba(17,17,17,0.06) 60%, rgba(17,17,17,0.12) 100%)"
                    : "linear-gradient(155deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.06) 60%, rgba(200,200,200,0.14) 100%)",
                }}
              >
                <div
                  className="relative bg-[#F1F1EE] dark:bg-[#171717] px-5 py-6 sm:px-7 sm:py-7 flex flex-col items-center justify-center min-h-[188px] sm:min-h-[214px] overflow-hidden"
                  style={{ clipPath: STAGE_CHAMFER_CLIP }}
                >
                  {/* Soft metallic top spotlight inside exhibition frame */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background: isLight
                        ? "radial-gradient(circle at 50% 18%, rgba(255,255,255,0.75) 0%, transparent 62%)"
                        : "radial-gradient(circle at 50% 18%, rgba(255,255,255,0.09) 0%, transparent 62%)",
                    }}
                  />

                  <div className="relative z-10 flex items-center justify-center transition-transform duration-500 ease-out group-hover/banner:scale-[1.02] motion-reduce:transition-none motion-reduce:transform-none">
                    <UnfoldedVinyl3D
                      coverUrl={primaryCover}
                      secondaryCoverUrl={secondaryCover}
                      alt={featuredTrackTitle || `OVARA UNFOLDED ${recap.year}`}
                      size="md"
                      spinning={isReady || Boolean(primaryCover)}
                      theme="monochrome"
                      preserveAspectRatio
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
