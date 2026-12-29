import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { OvaraLogo } from "../../components/common/OvaraLogo";
import {
  FinalPosterSlide,
  IntroSlide,
  MusicDirectorsSlide,
  MusicalMomentSlide,
  MusicalWorldSlide,
  NumberOneSongSlide,
  NumbersSlide,
  PersonalitySlide,
  TopArtistsSlide,
} from "../../components/unfolded/slides/UnfoldedSlides";
import { useAuth } from "../../context/AuthContext";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import {
  downloadUnfoldedPoster,
  shareUnfoldedPoster,
} from "../../utils/unfoldedPosterGenerator";
import {
  getOptimizedArtworkSources,
  getOptimizedPortraitSources,
  markImageLoaded,
} from "../../utils/imageOptimizer";

type SlideId =
  | "intro"
  | "numbers"
  | "artists"
  | "topSong"
  | "directors"
  | "world"
  | "personality"
  | "moment"
  | "final";

export function UnfoldedExperiencePage() {
  const { year: yearParam } = useParams<{ year?: string }>();
  const navigate = useNavigate();
  const prefersReduced = useReducedMotion();
  const { user } = useAuth();
  const { currentTrack, isPlaying, playTrack, togglePlay } = useAudioPlayer();
  const {
    availableUnfoldedYears,
    activeUnfoldedYear,
    getRecapForYear,
    markRecapOpened,
    refreshUnfoldedRecaps,
  } = useLibrary();
  const { showToast } = useToast();

  const parsedYear = yearParam ? Number(yearParam) : NaN;
  const targetYear =
    Number.isFinite(parsedYear) && parsedYear >= 2020 && parsedYear <= 2040
      ? parsedYear
      : activeUnfoldedYear;

  const recap = useMemo(() => getRecapForYear(targetYear), [getRecapForYear, targetYear]);

  const slides = useMemo<SlideId[]>(() => {
    if (recap.currentMeaningfulPlays === 0) {
      return ["intro"];
    }
    const ordered: SlideId[] = ["intro", "numbers"];
    if (recap.topArtists.length > 0) ordered.push("artists");
    if (recap.topSong) ordered.push("topSong");
    ordered.push("directors");
    if (recap.topGenres.length > 0) ordered.push("world");
    if (recap.personality) ordered.push("personality");
    if (recap.milestones.length > 0) ordered.push("moment");
    ordered.push("final");
    return ordered;
  }, [recap]);

  const [slideIndex, setSlideIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [sharingBusy, setSharingBusy] = useState(false);
  const [downloadingBusy, setDownloadingBusy] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setSlideIndex(0);
    setDirection(1);
    void refreshUnfoldedRecaps();
  }, [targetYear]);

  useEffect(() => {
    if (slideIndex >= slides.length) {
      setSlideIndex(Math.max(0, slides.length - 1));
    }
  }, [slideIndex, slides.length]);

  useEffect(() => {
    if (recap.status === "ready") {
      markRecapOpened(targetYear);
    }
  }, [markRecapOpened, recap.status, targetYear]);

  // Preload optimized artwork/portraits for upcoming slides cleanly
  useEffect(() => {
    const nextSlides = [slides[slideIndex + 1], slides[slideIndex + 2]].filter(Boolean);
    if (nextSlides.length === 0) return;
    const urls: string[] = [];
    for (const nextId of nextSlides) {
      if (nextId === "artists") {
        recap.topArtists.forEach((a, idx) => {
          const opt = getOptimizedPortraitSources(a.profileImage, idx === 0 ? 384 : 180).src;
          if (opt) urls.push(opt);
        });
      } else if (nextId === "topSong" && recap.topSong?.coverUrl) {
        const opt = getOptimizedArtworkSources(recap.topSong.coverUrl, 320).src;
        if (opt) urls.push(opt);
      } else if (nextId === "directors") {
        recap.topDirectors.forEach((d) => {
          const opt = getOptimizedPortraitSources(d.profileImage, 180).src;
          if (opt) urls.push(opt);
        });
      } else if (nextId === "moment" && recap.summary.topDiscoveryTrack?.coverUrl) {
        const opt = getOptimizedArtworkSources(recap.summary.topDiscoveryTrack.coverUrl, 180).src;
        if (opt) urls.push(opt);
      }
    }
    Array.from(new Set(urls))
      .slice(0, 8)
      .forEach((src) => {
        const img = new Image();
        img.referrerPolicy = "no-referrer";
        img.onload = () => markImageLoaded(src);
        img.src = src;
      });
  }, [recap, slideIndex, slides]);

  const goNext = useCallback(() => {
    if (slideIndex < slides.length - 1) {
      setDirection(1);
      setSlideIndex((i) => Math.min(slides.length - 1, i + 1));
    }
  }, [slideIndex, slides.length]);

  const goPrev = useCallback(() => {
    if (slideIndex > 0) {
      setDirection(-1);
      setSlideIndex((i) => Math.max(0, i - 1));
    }
  }, [slideIndex]);

  const handleReplay = useCallback(() => {
    setDirection(-1);
    setSlideIndex(0);
  }, []);

  const handleExit = useCallback(() => {
    navigate("/");
  }, [navigate]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "Escape") {
        e.preventDefault();
        handleExit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goNext, goPrev, handleExit]);

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) goNext();
      else goPrev();
    }
  };

  const handleShare = async () => {
    if (sharingBusy) return;
    setSharingBusy(true);
    try {
      const outcome = await shareUnfoldedPoster(recap, user?.name);
      if (outcome === "shared") showToast("Story shared", "success");
      else if (outcome === "copied") showToast("Recap summary copied to clipboard", "success");
      else showToast(`Saved OVARA UNFOLDED ${recap.year} poster`, "success");
    } catch {
      showToast("Unable to share poster right now", "error");
    } finally {
      setSharingBusy(false);
    }
  };

  const handleDownload = async () => {
    if (downloadingBusy) return;
    setDownloadingBusy(true);
    try {
      await downloadUnfoldedPoster(recap, user?.name);
      showToast(`Downloaded ovara-unfolded-${recap.year}.png`, "success");
    } catch {
      showToast("Unable to export poster image", "error");
    } finally {
      setDownloadingBusy(false);
    }
  };

  const currentSlideId = slides[slideIndex] || "intro";
  const isTopSongPlaying = Boolean(
    recap.topSong && currentTrack?.id === recap.topSong.songId && isPlaying
  );

  return (
    <div
      className="fixed inset-0 z-40 bg-[#070707] text-white flex flex-col overflow-hidden select-none"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Subtle Ambient Background Lighting */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(circle at 78% 20%, rgba(255, 23, 56, 0.2), transparent 48%), radial-gradient(circle at 18% 84%, rgba(169, 0, 32, 0.16), transparent 46%)",
        }}
      />

      {/* Rising subtle metallic/crimson particles on Intro */}
      {!prefersReduced && currentSlideId === "intro" && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {[14, 32, 54, 72, 86].map((leftPct, i) => (
            <span
              key={leftPct}
              className="absolute bottom-6 w-1.5 h-1.5 rounded-full bg-[#FF1738]/60 animate-ovara-particle"
              style={{
                left: `${leftPct}%`,
                animationDelay: `${i * 1.4}s`,
              }}
            />
          ))}
        </div>
      )}

      {/* Top Segmented Story Progress + Brand Controls */}
      <header className="relative z-20 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-4 pb-2 space-y-3 shrink-0">
        {slides.length > 1 && (
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${slides.length}, minmax(0, 1fr))` }}>
            {slides.map((id, idx) => {
              const filled = idx <= slideIndex;
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={`Go to chapter ${idx + 1}`}
                  onClick={() => {
                    setDirection(idx >= slideIndex ? 1 : -1);
                    setSlideIndex(idx);
                  }}
                  className="py-1.5 focus:outline-none group"
                >
                  <span
                    className={`block h-1 rounded-full transition-colors duration-200 ${
                      idx === slideIndex
                        ? "bg-[#FF1738]"
                        : filled
                          ? "bg-[#C8C8C8]"
                          : "bg-white/[0.16] group-hover:bg-white/[0.3]"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <OvaraLogo size="sm" forceLight />
            <span className="text-xs font-semibold uppercase tracking-[0.2em] text-[#C8C8C8] whitespace-nowrap">
              UNFOLDED
            </span>
            {availableUnfoldedYears.length > 1 ? (
              <div className="flex items-center gap-1 bg-white/[0.06] rounded-lg p-0.5">
                {availableUnfoldedYears.map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => navigate(`/unfolded/${yr}`)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold tabular-nums transition-colors ${
                      yr === targetYear
                        ? "bg-[#FF1738] text-white"
                        : "text-[#C8C8C8] hover:text-white"
                    }`}
                  >
                    {yr}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-xs font-semibold text-[#FF1738] tabular-nums">{targetYear}</span>
            )}
          </div>

          <button
            type="button"
            onClick={handleExit}
            aria-label="Exit OVARA UNFOLDED"
            className="w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.1] flex items-center justify-center text-white transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Centered Story Stage */}
      <main
        className="relative z-10 flex-1 min-h-0 flex items-center justify-center overflow-y-auto no-scrollbar py-3"
        onClick={(e) => {
          if (slides.length <= 1) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
          if (relX < 0.28) goPrev();
          else if (relX > 0.72) goNext();
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${targetYear}-${currentSlideId}`}
            initial={
              prefersReduced
                ? { opacity: 1 }
                : { opacity: 0, x: direction > 0 ? 32 : -32 }
            }
            animate={{ opacity: 1, x: 0 }}
            exit={
              prefersReduced
                ? { opacity: 1 }
                : { opacity: 0, x: direction > 0 ? -32 : 32 }
            }
            transition={
              prefersReduced
                ? { duration: 0 }
                : { duration: 0.24, ease: [0.16, 1, 0.3, 1] }
            }
            className="w-full"
          >
            {currentSlideId === "intro" && (
              <IntroSlide
                recap={recap}
                onBegin={goNext}
                onExploreMusic={() => navigate("/explore")}
              />
            )}
            {currentSlideId === "numbers" && <NumbersSlide recap={recap} />}
            {currentSlideId === "artists" && <TopArtistsSlide recap={recap} />}
            {currentSlideId === "topSong" && (
              <NumberOneSongSlide
                recap={recap}
                isPlayingCurrent={isTopSongPlaying}
                onPlayTopSong={(song) => {
                  if (currentTrack?.id === song.id) togglePlay();
                  else playTrack(song);
                }}
              />
            )}
            {currentSlideId === "directors" && <MusicDirectorsSlide recap={recap} />}
            {currentSlideId === "world" && <MusicalWorldSlide recap={recap} />}
            {currentSlideId === "personality" && <PersonalitySlide recap={recap} />}
            {currentSlideId === "moment" && <MusicalMomentSlide recap={recap} />}
            {currentSlideId === "final" && (
              <FinalPosterSlide
                recap={recap}
                listenerName={user?.name}
                sharingBusy={sharingBusy}
                downloadingBusy={downloadingBusy}
                onShare={() => void handleShare()}
                onDownload={() => void handleDownload()}
                onReplay={handleReplay}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Bottom Navigation Controls */}
      {slides.length > 1 && (
        <footer className="relative z-20 w-full max-w-5xl mx-auto px-4 sm:px-6 pb-5 pt-2 flex items-center justify-between gap-4 shrink-0">
          <button
            type="button"
            onClick={goPrev}
            disabled={slideIndex === 0}
            className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-30 disabled:pointer-events-none text-xs sm:text-sm font-medium text-white transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          <span className="text-xs text-[#888888] tabular-nums">
            {slideIndex + 1} / {slides.length}
          </span>

          {slideIndex < slides.length - 1 ? (
            <button
              type="button"
              onClick={goNext}
              className="inline-flex items-center gap-1.5 min-h-[42px] px-5 rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleExit}
              className="inline-flex items-center gap-1.5 min-h-[42px] px-5 rounded-xl bg-white/[0.1] hover:bg-white/[0.18] text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              <span>Done</span>
            </button>
          )}
        </footer>
      )}
    </div>
  );
}
