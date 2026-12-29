import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { ArrowDown, Maximize2, Minimize2 } from "lucide-react";
import type { LyricsResult, Song, SyncedLyricLine } from "../../types/music";
import { lyricsService } from "../../services/lyricsService";
import { useAudioPlayer, useAudioProgress } from "../../context/AudioPlayerContext";
import { useAuth } from "../../context/AuthContext";
import { useLyricsClock } from "../../hooks/useLyricsClock";
import {
  computeLineRevealState,
  findTimelinePosition,
  getLineEndTimeSec,
} from "../../utils/lyricsTimeline";
import { OvaraLoader } from "../common/OvaraLogo";

type LyricsTextSize = "sm" | "md" | "lg";

const TEXT_SIZE_KEY = "ovara_lyrics_text_size";
const INDIC_SCRIPT_RE = /[\u0900-\u097f\u0a00-\u0a7f]/;

interface LyricsPanelProps {
  track: Song;
  onSeek: (seconds: number) => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

const SIZE_CLASSES: Record<
  LyricsTextSize,
  { active: string; inactive: string; plain: string }
> = {
  sm: {
    active: "text-[21px] sm:text-[25px] font-bold tracking-[-0.02em]",
    inactive: "text-[17px] sm:text-[20px] font-semibold tracking-[-0.012em]",
    plain: "text-[16px] sm:text-[18px] font-normal",
  },
  md: {
    active: "text-[25px] sm:text-[31px] font-bold tracking-[-0.025em]",
    inactive: "text-[20px] sm:text-[24px] font-semibold tracking-[-0.016em]",
    plain: "text-[18px] sm:text-[20px] font-normal",
  },
  lg: {
    active: "text-[30px] sm:text-[38px] font-bold tracking-[-0.03em]",
    inactive: "text-[24px] sm:text-[28px] font-semibold tracking-[-0.02em]",
    plain: "text-[21px] sm:text-[24px] font-normal",
  },
};

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/**
 * Generates proportional per-word timing spans for line-synced lyrics so the
 * luminous sweep flows continuously left-to-right across wrapped lines without
 * slicing horizontally across multiple rows. Never breaks Devanagari/Gurmukhi glyphs.
 */
function buildContinuousWordSpans(
  line: SyncedLyricLine,
  lineEndSec: number
): Array<{ text: string; startSec: number; endSec: number }> {
  const words = line.text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const start = line.timeSec;
  const end = lineEndSec > start + 0.15 ? lineEndSec : start + Math.max(1.2, words.length * 0.42);
  const totalSpan = Math.max(0.2, end - start);

  // Use weighted character length (+2 base per word for natural syllable pacing)
  const weights = words.map((w) => Math.max(2, w.length) + 1.8);
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  let cursor = start;
  return words.map((text, idx) => {
    const dur = (weights[idx] / totalWeight) * totalSpan;
    const wStart = cursor;
    cursor += dur;
    return {
      text,
      startSec: wStart,
      endSec: idx === words.length - 1 ? end : cursor,
    };
  });
}

/**
 * Minimal breathing wave indicator shown during intros and instrumental breaks
 * so the lyrics view feels continuously alive with the music.
 */
function InstrumentalPulse({ isLight }: { isLight: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="flex items-center gap-2 py-2 pl-4 select-none"
    >
      {[0, 1, 2].map((dot) => (
        <span
          key={dot}
          className={`w-2 h-2 rounded-full ${
            isLight ? "bg-[#111111]/45" : "bg-white/65"
          } animate-pulse`}
          style={{
            animationDelay: `${dot * 220}ms`,
            animationDuration: "1300ms",
          }}
        />
      ))}
    </div>
  );
}

/**
 * Renders a continuously animated, liquid word-by-word glowing lyric line driven
 * strictly by authoritative playback time. Supports both exact word-level timestamps
 * and continuous proportional sweeps for line-synced tracks.
 */
const ActiveLyricText = memo(function ActiveLyricText({
  line,
  lineEndSec,
  liveTime,
  reducedMotion,
  isLight,
}: {
  line: SyncedLyricLine;
  lineEndSec: number;
  liveTime: number;
  reducedMotion: boolean;
  isLight: boolean;
}) {
  const derivedWords = useMemo(
    () => buildContinuousWordSpans(line, lineEndSec),
    [line, lineEndSec]
  );

  if (reducedMotion) {
    return <span className="text-[#111111] dark:text-white">{line.text}</span>;
  }

  const reveal = computeLineRevealState(line, lineEndSec, liveTime);
  const activeHex = isLight ? "#111111" : "#FFFFFF";
  const pendingRgba = isLight ? "rgba(17,17,17,0.24)" : "rgba(255,255,255,0.30)";
  const glowShadow = isLight ? "none" : "0 0 22px rgba(255,255,255,0.22)";

  // 1. Exact word-synced path
  if (reveal.mode === "word" && Array.isArray(line.words) && line.words.length >= 2) {
    return (
      <span className="inline">
        {line.words.map((word, idx) => {
          const progress = reveal.wordProgress[idx] ?? 0;
          const pct = Math.round(progress * 1000) / 10;
          const tail = Math.min(100, pct + 14);
          const isFullyRevealed = progress >= 1;
          const isUpcoming = progress <= 0;

          return (
            <span key={`${line.lyricEventId || line.timeSec}-w-${idx}`}>
              {isFullyRevealed ? (
                <span
                  className="text-[#111111] dark:text-white"
                  style={{ textShadow: glowShadow }}
                >
                  {word.text}
                </span>
              ) : isUpcoming ? (
                <span className="text-[#111111]/25 dark:text-white/30">{word.text}</span>
              ) : (
                <span
                  style={{
                    backgroundImage: `linear-gradient(90deg, ${activeHex} 0%, ${activeHex} ${pct}%, ${pendingRgba} ${tail}%, ${pendingRgba} 100%)`,
                    WebkitBackgroundClip: "text",
                    backgroundClip: "text",
                    color: "transparent",
                    filter: isLight ? "none" : "drop-shadow(0 0 14px rgba(255,255,255,0.18))",
                  }}
                >
                  {word.text}
                </span>
              )}
              {idx < line.words!.length - 1 ? " " : ""}
            </span>
          );
        })}
      </span>
    );
  }

  // 2. Continuous word-by-word sweep for line-synced lyrics (never slices wrapped rows)
  if (derivedWords.length === 0) {
    return <span className="text-[#111111] dark:text-white">{line.text}</span>;
  }

  return (
    <span className="inline">
      {derivedWords.map((word, idx) => {
        const span = Math.max(0.05, word.endSec - word.startSec);
        const progress = clamp01((liveTime - word.startSec) / span);
        const pct = Math.round(progress * 1000) / 10;
        const tail = Math.min(100, pct + 16);
        const isFullyRevealed = progress >= 0.995;
        const isUpcoming = progress <= 0.005;

        return (
          <span key={`${line.lyricEventId || line.timeSec}-cw-${idx}`}>
            {isFullyRevealed ? (
              <span
                className="text-[#111111] dark:text-white"
                style={{ textShadow: glowShadow }}
              >
                {word.text}
              </span>
            ) : isUpcoming ? (
              <span className="text-[#111111]/25 dark:text-white/30">{word.text}</span>
            ) : (
              <span
                style={{
                  backgroundImage: `linear-gradient(90deg, ${activeHex} 0%, ${activeHex} ${pct}%, ${pendingRgba} ${tail}%, ${pendingRgba} 100%)`,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                  filter: isLight ? "none" : "drop-shadow(0 0 14px rgba(255,255,255,0.18))",
                }}
              >
                {word.text}
              </span>
            )}
            {idx < derivedWords.length - 1 ? " " : ""}
          </span>
        );
      })}
    </span>
  );
});

export function LyricsPanel({
  track,
  onSeek,
  isExpanded = false,
  onToggleExpand,
}: LyricsPanelProps) {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    currentLyrics: contextLyrics,
    lyricsLoading: contextLoading,
    getExactPlaybackTime,
    subscribePlaybackClock,
  } = useAudioPlayer();
  const { currentTime: progressCurrentTime, duration } = useAudioProgress();
  const { settings } = useAuth();
  const isLight = settings.theme === "light";
  const prefersReducedMotion = Boolean(useReducedMotion());

  const isContextTrack = Boolean(currentTrack && currentTrack.id === track.id);

  const [fallbackLyrics, setFallbackLyrics] = useState<LyricsResult | null>(null);
  const [fallbackLoading, setFallbackLoading] = useState(!isContextTrack);
  const [manualScrollPaused, setManualScrollPaused] = useState(false);
  const [textSize, setTextSize] = useState<LyricsTextSize>(() => {
    const saved = localStorage.getItem(TEXT_SIZE_KEY);
    return saved === "sm" || saved === "md" || saved === "lg" ? saved : "md";
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const resumeTimerRef = useRef<number | null>(null);
  const programmaticScrollTimerRef = useRef<number | null>(null);
  const programmaticScrollRef = useRef(false);
  const lastCenteredIndexRef = useRef<number>(-2);
  const lastTargetTopRef = useRef<number>(0);

  useEffect(() => {
    localStorage.setItem(TEXT_SIZE_KEY, textSize);
  }, [textSize]);

  useEffect(() => {
    setManualScrollPaused(false);
    lastCenteredIndexRef.current = -2;
    lineRefs.current = [];
    if (isContextTrack) {
      setFallbackLyrics(null);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setFallbackLyrics(null);
    setFallbackLoading(true);
    lyricsService
      .getTrackLyrics(track, { signal: controller.signal })
      .then((res) => {
        if (!cancelled) setFallbackLyrics(res);
      })
      .catch(() => {
        // Aborted stale request
      })
      .finally(() => {
        if (!cancelled) setFallbackLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isContextTrack, track.id, track.youtubeVideoId, track.duration]);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current) window.clearTimeout(resumeTimerRef.current);
      if (programmaticScrollTimerRef.current) window.clearTimeout(programmaticScrollTimerRef.current);
    };
  }, []);

  const lyrics = isContextTrack ? contextLyrics : fallbackLyrics;
  const loading = isContextTrack ? contextLoading : fallbackLoading;
  const isSynced = Boolean(
    lyrics?.isSynced &&
      lyrics.lines.length > 0 &&
      lyrics.synchronizationStatus !== "VERSION_MISMATCH"
  );
  const hasIndicScript = useMemo(
    () => INDIC_SCRIPT_RE.test(lyrics?.plainText || ""),
    [lyrics?.plainText]
  );

  // Authoritative real-time playback clock strictly tied to media events & player currentTime
  const liveTime = useLyricsClock({
    enabled: isSynced && isContextTrack,
    isPlaying: isContextTrack && isPlaying,
    isBuffering: isContextTrack && isBuffering,
    trackId: `${track.id}|${track.youtubeVideoId || ""}`,
    getExactTime: getExactPlaybackTime,
    subscribePlaybackClock,
    fallbackTime: progressCurrentTime,
  });

  const safeTrackDuration = duration > 0 ? duration : track.duration > 0 ? track.duration : 0;

  const lineEndTimes = useMemo(() => {
    if (!lyrics?.lines || lyrics.lines.length === 0) return [];
    return lyrics.lines.map((_, idx) =>
      getLineEndTimeSec(lyrics.lines, idx, safeTrackDuration)
    );
  }, [lyrics?.lines, safeTrackDuration]);

  // O(log n) lookup respecting repeated occurrences & instrumental breaks
  const { activeIndex: activeLineIndex, lastPassedIndex } = useMemo(() => {
    if (!isSynced || !lyrics?.lines.length) {
      return { activeIndex: -1, lastPassedIndex: -1 };
    }
    return findTimelinePosition(lyrics.lines, liveTime);
  }, [isSynced, liveTime, lyrics?.lines]);

  const markProgrammaticScroll = useCallback((durationMs: number) => {
    programmaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current) {
      window.clearTimeout(programmaticScrollTimerRef.current);
    }
    programmaticScrollTimerRef.current = window.setTimeout(() => {
      programmaticScrollRef.current = false;
      programmaticScrollTimerRef.current = null;
    }, durationMs);
  }, []);

  // Measure active line relative to the scroll viewport using getBoundingClientRect()
  // so centering is exact regardless of positioned ancestors, padding, or font sizes.
  const scrollLineIntoCenter = useCallback(
    (idx: number, smooth = true) => {
      const container = containerRef.current;
      if (!container) return;

      const useSmooth = smooth && !prefersReducedMotion;
      if (idx < 0) {
        lastTargetTopRef.current = 0;
        markProgrammaticScroll(useSmooth ? 950 : 120);
        container.scrollTo({ top: 0, behavior: useSmooth ? "smooth" : "auto" });
        return;
      }

      const el = lineRefs.current[idx];
      if (!el) return;

      const containerRect = container.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const elTopInScrollContent = elRect.top - containerRect.top + container.scrollTop;
      const targetTop = Math.max(
        0,
        Math.min(
          container.scrollHeight - container.clientHeight,
          elTopInScrollContent - container.clientHeight * 0.38 + elRect.height / 2
        )
      );

      if (Math.abs(container.scrollTop - targetTop) < 2) return;
      lastTargetTopRef.current = targetTop;
      markProgrammaticScroll(useSmooth ? 950 : 120);
      container.scrollTo({ top: targetTop, behavior: useSmooth ? "smooth" : "auto" });
    },
    [markProgrammaticScroll, prefersReducedMotion]
  );

  // Release programmatic scroll lock cleanly as soon as smooth scroll finishes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onScrollEnd = () => {
      if (programmaticScrollRef.current) {
        if (programmaticScrollTimerRef.current) {
          window.clearTimeout(programmaticScrollTimerRef.current);
          programmaticScrollTimerRef.current = null;
        }
        programmaticScrollRef.current = false;
      }
    };
    container.addEventListener("scrollend", onScrollEnd);
    return () => container.removeEventListener("scrollend", onScrollEnd);
  }, []);

  // Scroll smoothly to active line (or last passed line during instrumental break)
  const scrollTargetIndex = activeLineIndex >= 0 ? activeLineIndex : lastPassedIndex;

  useEffect(() => {
    if (!isSynced || manualScrollPaused || !lyrics?.lines.length) return;
    if (lastCenteredIndexRef.current === scrollTargetIndex) return;
    const wasInitialized = lastCenteredIndexRef.current >= -1;
    lastCenteredIndexRef.current = scrollTargetIndex;
    const raf = window.requestAnimationFrame(() => {
      scrollLineIntoCenter(scrollTargetIndex, wasInitialized);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [scrollTargetIndex, isSynced, manualScrollPaused, lyrics?.lines.length, scrollLineIntoCenter]);

  // Re-center active line when text size, expand state, or loaded lines change
  useEffect(() => {
    if (!isSynced || manualScrollPaused || !lyrics?.lines.length) return;
    const raf = window.requestAnimationFrame(() => {
      scrollLineIntoCenter(scrollTargetIndex, false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [textSize, isExpanded, isSynced, lyrics?.lines, manualScrollPaused, scrollTargetIndex, scrollLineIntoCenter]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isSynced || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!manualScrollPaused && lastCenteredIndexRef.current >= 0) {
        scrollLineIntoCenter(lastCenteredIndexRef.current, false);
      }
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [isSynced, manualScrollPaused, scrollLineIntoCenter]);

  // Reset scroll cleanly when track changes
  useEffect(() => {
    lastCenteredIndexRef.current = -2;
    lastTargetTopRef.current = 0;
    const container = containerRef.current;
    if (container) {
      markProgrammaticScroll(180);
      container.scrollTop = 0;
    }
  }, [track.id, markProgrammaticScroll]);

  const pauseAutoScroll = useCallback(() => {
    if (!isSynced || programmaticScrollRef.current) return;
    setManualScrollPaused(true);
    if (resumeTimerRef.current) window.clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = window.setTimeout(() => {
      setManualScrollPaused(false);
    }, 6500);
  }, [isSynced]);

  const handleContainerScroll = useCallback(() => {
    if (programmaticScrollRef.current || !isSynced) return;
    const container = containerRef.current;
    if (!container) return;
    if (Math.abs(container.scrollTop - lastTargetTopRef.current) <= 44) return;
    pauseAutoScroll();
  }, [isSynced, pauseAutoScroll]);

  const handleReturnToActive = useCallback(() => {
    if (resumeTimerRef.current) window.clearTimeout(resumeTimerRef.current);
    setManualScrollPaused(false);
    lastCenteredIndexRef.current = scrollTargetIndex;
    scrollLineIntoCenter(scrollTargetIndex, true);
  }, [scrollTargetIndex, scrollLineIntoCenter]);

  const sizes = SIZE_CLASSES[textSize];
  const leadingClass = hasIndicScript ? "leading-[1.54]" : "leading-[1.32]";
  const focusAnchorIdx = activeLineIndex >= 0 ? activeLineIndex : lastPassedIndex;

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Ultra-minimal borderless controls (zero AI/sync buttons or clutter) */}
      <div className="flex items-center justify-end gap-2 pb-1.5 shrink-0 px-1">
        <div
          role="group"
          aria-label="Lyrics text size"
          className="flex items-center gap-0.5 text-[11px] font-semibold"
        >
          {(["sm", "md", "lg"] as LyricsTextSize[]).map((sz) => {
            const active = textSize === sz;
            const label = sz === "sm" ? "S" : sz === "md" ? "M" : "L";
            return (
              <button
                key={sz}
                type="button"
                onClick={() => setTextSize(sz)}
                aria-pressed={active}
                aria-label={`Lyrics size ${label}`}
                className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${
                  active
                    ? "bg-black/[0.10] text-[#111111] dark:bg-white/[0.14] dark:text-white"
                    : "text-[#7A7A7A] hover:text-[#111111] dark:text-white/40 dark:hover:text-white/80"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {onToggleExpand && (
          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={isExpanded ? "Exit full-screen lyrics" : "Expand lyrics full-screen"}
            title={isExpanded ? "Exit full-screen lyrics" : "Expand lyrics"}
            className="w-7 h-7 rounded-full flex items-center justify-center text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/50 dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors"
          >
            {isExpanded ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>

      {/* Floating Continuous Animated Lyrics Scroll Stage */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={containerRef}
          onWheel={pauseAutoScroll}
          onTouchMove={pauseAutoScroll}
          onScroll={handleContainerScroll}
          style={{
            WebkitMaskImage:
              "linear-gradient(to bottom, transparent 0%, black 12%, black 84%, transparent 100%)",
            maskImage:
              "linear-gradient(to bottom, transparent 0%, black 12%, black 84%, transparent 100%)",
          }}
          className={`h-full overflow-y-auto overscroll-contain px-2 sm:px-3 scrollbar-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
            isSynced ? "pt-[20vh] pb-[34vh]" : "py-8 sm:py-10"
          }`}
        >
          {loading ? (
            <div className="h-full min-h-[220px] flex items-center justify-center">
              <OvaraLoader size="sm" label="loading lyrics" />
            </div>
          ) : isSynced && lyrics ? (
            <div className={`max-w-3xl ${isExpanded ? "space-y-6 sm:space-y-8" : "space-y-5 sm:space-y-6"}`}>
              {/* Intro pulse while waiting for first vocal line */}
              {isPlaying && activeLineIndex === -1 && lastPassedIndex === -1 && (
                <InstrumentalPulse isLight={isLight} />
              )}

              {lyrics.lines.map((line, idx) => {
                const isActive = idx === activeLineIndex;
                const isPast =
                  activeLineIndex >= 0
                    ? idx < activeLineIndex
                    : lastPassedIndex >= 0 && idx <= lastPassedIndex;
                const distance =
                  focusAnchorIdx >= 0 ? Math.abs(idx - focusAnchorIdx) : idx;
                const eventKey = line.lyricEventId || `${idx}-${line.timeSec}`;

                // Continuous depth-of-field blur & scale focus around active vocal line
                const blurClass =
                  prefersReducedMotion || isActive || manualScrollPaused
                    ? "blur-0"
                    : distance === 1
                    ? "blur-[0.35px] group-hover:blur-0"
                    : distance === 2
                    ? "blur-[0.85px] group-hover:blur-0"
                    : "blur-[1.3px] group-hover:blur-0";

                const scaleClass =
                  prefersReducedMotion || isActive
                    ? "scale-100"
                    : distance === 1
                    ? "scale-[0.97] group-hover:scale-[0.99]"
                    : distance === 2
                    ? "scale-[0.95] group-hover:scale-[0.99]"
                    : "scale-[0.935] group-hover:scale-[0.99]";

                const toneClass = isPast
                  ? "text-[#111111]/[0.24] group-hover:text-[#111111]/[0.78] dark:text-white/[0.26] dark:group-hover:text-white/[0.82]"
                  : distance === 1
                  ? "text-[#111111]/[0.52] group-hover:text-[#111111]/[0.90] dark:text-white/[0.54] dark:group-hover:text-white/[0.92]"
                  : distance === 2
                  ? "text-[#111111]/[0.34] group-hover:text-[#111111]/[0.88] dark:text-white/[0.34] dark:group-hover:text-white/[0.90]"
                  : "text-[#111111]/[0.20] group-hover:text-[#111111]/[0.85] dark:text-white/[0.20] dark:group-hover:text-white/[0.88]";

                const showBreakPulseAfter =
                  isPlaying && activeLineIndex === -1 && lastPassedIndex === idx;

                return (
                  <div key={eventKey} className="space-y-4">
                    <button
                      ref={(el) => {
                        lineRefs.current[idx] = el;
                      }}
                      type="button"
                      data-lyric-event-id={eventKey}
                      data-occurrence-index={line.occurrenceIndex ?? 0}
                      onClick={() => {
                        if (resumeTimerRef.current) window.clearTimeout(resumeTimerRef.current);
                        setManualScrollPaused(false);
                        lastCenteredIndexRef.current = idx;
                        onSeek(line.timeSec);
                        scrollLineIntoCenter(idx, true);
                      }}
                      className={`group relative block w-full text-left pl-4 origin-left cursor-pointer focus:outline-none transition-[transform,filter,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${scaleClass} ${blurClass}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`absolute left-0 top-[0.2em] bottom-[0.2em] w-[3px] rounded-full transition-[opacity,transform,box-shadow] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isActive
                            ? "bg-[#FF1738] opacity-100 scale-y-100 shadow-[0_0_12px_rgba(255,23,56,0.55)]"
                            : "bg-[#FF1738] opacity-0 scale-y-50"
                        }`}
                      />
                      <span className={`block ${leadingClass}`}>
                        {isActive ? (
                          <span className={sizes.active}>
                            <ActiveLyricText
                              line={line}
                              lineEndSec={lineEndTimes[idx]}
                              liveTime={liveTime}
                              reducedMotion={prefersReducedMotion}
                              isLight={isLight}
                            />
                          </span>
                        ) : (
                          <span className={`transition-colors duration-300 ${sizes.inactive} ${toneClass}`}>
                            {line.text}
                          </span>
                        )}
                      </span>
                    </button>

                    {showBreakPulseAfter && <InstrumentalPulse isLight={isLight} />}
                  </div>
                );
              })}
            </div>
          ) : lyrics?.format === "plain" && lyrics.plainText ? (
            <div className="max-w-xl space-y-5 px-2">
              {lyrics.plainText
                .split(/\n{2,}/)
                .map((paragraph) => paragraph.trim())
                .filter(Boolean)
                .map((paragraph, i) => (
                  <p
                    key={i}
                    className={`whitespace-pre-line text-[#111111]/[0.85] dark:text-white/[0.84] ${leadingClass} ${sizes.plain}`}
                  >
                    {paragraph}
                  </p>
                ))}
            </div>
          ) : (
            <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-6">
              <p className="text-base font-medium text-[#111111]/85 dark:text-white/85">
                Lyrics not available
              </p>
              <p className="text-xs text-[#666666] dark:text-white/42 mt-1.5 max-w-[260px] leading-relaxed">
                No lyrics could be loaded for “{track.title}” right now.
              </p>
            </div>
          )}
        </div>

        {/* Floating Return-to-Active-Lyric Pill (only when user manually scrolls away) */}
        {manualScrollPaused && isSynced && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10">
            <button
              type="button"
              onClick={handleReturnToActive}
              className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-full bg-white/90 dark:bg-[#161616]/85 backdrop-blur-md border border-black/[0.12] dark:border-white/[0.12] hover:bg-[#FF1738] hover:border-[#FF1738] hover:text-white text-[#111111] dark:text-white text-xs font-medium shadow-lg transition-colors"
            >
              <ArrowDown className="w-3.5 h-3.5" />
              <span>Sync to song</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
