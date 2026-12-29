import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Loader2, Pause, Play } from "lucide-react";
import { useAudioPlayer, useAudioProgress } from "../../context/AudioPlayerContext";
import { useAuth } from "../../context/AuthContext";
import type { Song } from "../../types/music";
import { extractAmbientPalette } from "../../utils/colorExtract";
import { Artwork } from "../common/Artwork";
import { triggerHaptic } from "../../utils/haptics";

const FAST_MORPH_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const SWIPE_THRESHOLD_PX = 26;
const SWIPE_COOLDOWN_MS = 360;

export function MobileMiniPlayer() {
  const {
    currentTrack,
    queue,
    currentIndex,
    repeatMode,
    isPlaying,
    isBuffering,
    playbackStatus,
    isFullScreenOpen,
    togglePlay,
    nextTrack,
    prevTrack,
    setFullScreenOpen,
  } = useAudioPlayer();
  const { currentTime, duration } = useAudioProgress();
  const { settings } = useAuth();
  const isLight = settings.theme === "light";

  const prefersReducedMotion = useReducedMotion();
  const [isCompactSquare, setIsCompactSquare] = useState(false);

  // Extracted cover color RGB for dynamic border shadow & cursor-tracking spotlight
  const [coverRgb, setCoverRgb] = useState<string>("255, 23, 56");
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number; active: boolean }>({
    x: 160,
    y: 33,
    active: false,
  });

  // Vertical swipe gesture state for stacked rectangular card
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [swipeDir, setSwipeDir] = useState<"up" | "down">("up");

  const cardRef = useRef<HTMLDivElement | null>(null);
  const pointerActiveRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const startYRef = useRef(0);
  const startXRef = useRef(0);
  const startTimeRef = useRef(0);
  const movedBeyondTapRef = useRef(false);
  const swipeLockUntilRef = useRef(0);
  const suppressNextClickRef = useRef(false);

  const lastScrollYRef = useRef(0);
  const downAccumRef = useRef(0);
  const upAccumRef = useRef(0);

  // Extract dominant color from active song cover image
  useEffect(() => {
    let cancelled = false;
    if (!currentTrack) return;
    extractAmbientPalette(currentTrack.coverUrl).then((palette) => {
      if (!cancelled) {
        setCoverRgb(palette.accentRgb || "255, 23, 56");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, currentTrack?.coverUrl]);

  // Scroll-triggered Rectangle -> Right Floating Square transformation with hysteresis
  useEffect(() => {
    lastScrollYRef.current =
      typeof window !== "undefined" ? Math.max(0, window.scrollY || 0) : 0;
    let rafId: number | null = null;

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const y = Math.max(0, window.scrollY || document.documentElement.scrollTop || 0);
        const delta = y - lastScrollYRef.current;
        lastScrollYRef.current = y;

        if (y <= 40) {
          downAccumRef.current = 0;
          upAccumRef.current = 0;
          setIsCompactSquare((prev) => (prev ? false : prev));
          return;
        }

        if (delta > 0) {
          downAccumRef.current += delta;
          upAccumRef.current = 0;
          if (y > 84 && downAccumRef.current >= 22) {
            downAccumRef.current = 0;
            setIsCompactSquare(true);
          }
        } else if (delta < 0) {
          upAccumRef.current += -delta;
          downAccumRef.current = 0;
          if (upAccumRef.current >= 28) {
            upAccumRef.current = 0;
            setIsCompactSquare(false);
          }
        }
      });
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Adjacent tracks for stacked depth cards
  const { prevSong, nextSong } = useMemo<{ prevSong: Song | null; nextSong: Song | null }>(() => {
    if (!currentTrack || queue.length <= 1) {
      return { prevSong: null, nextSong: null };
    }
    const prevIdx =
      currentIndex > 0
        ? currentIndex - 1
        : repeatMode === "all"
        ? queue.length - 1
        : -1;
    const nextIdx =
      currentIndex + 1 < queue.length
        ? currentIndex + 1
        : repeatMode === "all"
        ? 0
        : -1;

    return {
      prevSong: prevIdx >= 0 && prevIdx !== currentIndex ? queue[prevIdx] : null,
      nextSong: nextIdx >= 0 && nextIdx !== currentIndex ? queue[nextIdx] : null,
    };
  }, [currentIndex, currentTrack, queue, repeatMode]);

  // Preload adjacent track artwork
  useEffect(() => {
    const urls = [prevSong?.coverUrl, nextSong?.coverUrl].filter(
      (u): u is string => Boolean(u)
    );
    for (const url of urls) {
      const img = new Image();
      img.referrerPolicy = "no-referrer";
      img.src = url;
    }
  }, [prevSong?.coverUrl, nextSong?.coverUrl]);

  useEffect(() => {
    if (isCompactSquare || isFullScreenOpen) {
      pointerActiveRef.current = false;
      pointerIdRef.current = null;
      setIsDragging(false);
      setDragY(0);
    }
  }, [isCompactSquare, isFullScreenOpen]);

  const triggerSwipeNext = useCallback(() => {
    const now = Date.now();
    if (!nextSong || now < swipeLockUntilRef.current) return false;
    swipeLockUntilRef.current = now + SWIPE_COOLDOWN_MS;
    triggerHaptic("trackSwipe");
    setSwipeDir("up");
    nextTrack(true);
    return true;
  }, [nextSong, nextTrack]);

  const triggerSwipePrev = useCallback(() => {
    const now = Date.now();
    if (!prevSong || now < swipeLockUntilRef.current) return false;
    swipeLockUntilRef.current = now + SWIPE_COOLDOWN_MS;
    triggerHaptic("trackSwipe");
    setSwipeDir("down");
    prevTrack(true);
    return true;
  }, [prevSong, prevTrack]);

  const updateCursorSpotlight = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    setCursorPos({
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
      active: true,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    updateCursorSpotlight(e);
    if (isCompactSquare) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button")) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;

    pointerActiveRef.current = true;
    pointerIdRef.current = e.pointerId;
    startYRef.current = e.clientY;
    startXRef.current = e.clientX;
    startTimeRef.current = performance.now();
    movedBeyondTapRef.current = false;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    updateCursorSpotlight(e);

    if (!pointerActiveRef.current || pointerIdRef.current !== e.pointerId || isCompactSquare) {
      return;
    }

    const dy = e.clientY - startYRef.current;
    const dx = e.clientX - startXRef.current;

    if (!movedBeyondTapRef.current && Math.abs(dy) > 7 && Math.abs(dy) >= Math.abs(dx)) {
      movedBeyondTapRef.current = true;
      setIsDragging(true);
    }

    if (movedBeyondTapRef.current) {
      const canMoveUp = Boolean(nextSong);
      const canMoveDown = Boolean(prevSong);
      let damped = dy;
      if (dy < 0 && !canMoveUp) damped = dy * 0.22;
      if (dy > 0 && !canMoveDown) damped = dy * 0.22;
      setDragY(Math.max(-52, Math.min(52, damped)));
    }
  };

  const finalizePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerActiveRef.current || pointerIdRef.current !== e.pointerId) return;
    pointerActiveRef.current = false;
    pointerIdRef.current = null;

    const dy = e.clientY - startYRef.current;
    const dt = Math.max(1, performance.now() - startTimeRef.current);
    const velocityY = Math.abs(dy) / dt;
    const wasSwipe = movedBeyondTapRef.current;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    setIsDragging(false);
    setDragY(0);

    if (wasSwipe) {
      suppressNextClickRef.current = true;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 160);

      const triggered =
        Math.abs(dy) >= SWIPE_THRESHOLD_PX || (velocityY > 0.36 && Math.abs(dy) >= 16);
      if (triggered) {
        if (dy < 0) {
          triggerSwipeNext();
        } else {
          triggerSwipePrev();
        }
      }
    }
  };

  if (!currentTrack || isFullScreenOpen) return null;

  const pct = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0;
  const morphDuration = prefersReducedMotion ? 0.1 : 0.28;

  const dragUpRatio = dragY < 0 && nextSong ? Math.min(1, Math.abs(dragY) / 42) : 0;
  const dragDownRatio = dragY > 0 && prevSong ? Math.min(1, dragY / 42) : 0;

  return (
    <div
      className={`fixed inset-x-0 bottom-[78px] lg:bottom-6 z-40 px-3 sm:px-6 pb-safe pointer-events-none flex ${
        isCompactSquare ? "justify-end" : "justify-center"
      }`}
    >
      <motion.div
        ref={cardRef}
        layout
        role="button"
        tabIndex={0}
        data-miniplayer-mode={isCompactSquare ? "square" : "stacked-rectangle"}
        aria-label={
          isCompactSquare
            ? `Open player: ${currentTrack.title} by ${currentTrack.artist}`
            : `Now playing ${currentTrack.title} by ${currentTrack.artist}. Tap to open player, swipe up for next song, swipe down for previous song.`
        }
        onClick={() => {
          if (suppressNextClickRef.current) return;
          setFullScreenOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setFullScreenOpen(true);
          } else if (!isCompactSquare && e.key === "ArrowUp") {
            e.preventDefault();
            triggerSwipeNext();
          } else if (!isCompactSquare && e.key === "ArrowDown") {
            e.preventDefault();
            triggerSwipePrev();
          }
        }}
        onPointerEnter={updateCursorSpotlight}
        onPointerLeave={() => setCursorPos((prev) => ({ ...prev, active: false }))}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finalizePointer}
        onPointerCancel={finalizePointer}
        transition={{
          layout: { duration: morphDuration, ease: FAST_MORPH_EASE },
        }}
        style={{
          touchAction: isCompactSquare ? "auto" : "none",
          willChange: "transform",
        }}
        className={`pointer-events-auto relative cursor-pointer select-none ${
          isCompactSquare
            ? "w-[64px] h-[64px] rounded-2xl"
            : "w-[min(324px,calc(100vw-24px))] h-[66px] rounded-2xl"
        }`}
      >
        {/* Solid Opaque Stacked Back Cards (Edge-Peek Only — Prevents Text Overlap & Bleed-Through) */}
        {!isCompactSquare && (
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
            {prevSong && (
              <div
                className="absolute inset-0 rounded-2xl bg-[#ECECEC] dark:bg-[#161616] border border-black/[0.08] dark:border-white/[0.08] px-2.5 flex items-center gap-2.5 overflow-hidden shadow-[0_-4px_14px_rgba(0,0,0,0.08)] dark:shadow-[0_-4px_14px_rgba(0,0,0,0.45)] transition-[transform,opacity] duration-150"
                style={{
                  zIndex: dragY > 0 ? 3 : 1,
                  transform: `translate3d(0, ${-6 + dragDownRatio * 4}px, 0) scale(${0.93 + dragDownRatio * 0.05})`,
                  opacity: 1,
                }}
              >
                <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 bg-[#E0E0E0] dark:bg-[#1F1F1F] opacity-75">
                  <Artwork
                    src={prevSong.coverUrl}
                    alt={prevSong.title}
                    className="w-full h-full"
                  />
                </div>
                {dragDownRatio > 0.25 && (
                  <div
                    className="min-w-0 flex-1 transition-opacity duration-150"
                    style={{ opacity: dragDownRatio }}
                  >
                    <p className="text-[11px] font-medium text-[#111111]/80 dark:text-white/80 truncate">
                      {prevSong.title}
                    </p>
                  </div>
                )}
              </div>
            )}

            {nextSong && (
              <div
                className="absolute inset-0 rounded-2xl bg-[#F2F2F2] dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] px-2.5 flex items-center gap-2.5 overflow-hidden shadow-[0_6px_16px_rgba(0,0,0,0.10)] dark:shadow-[0_6px_16px_rgba(0,0,0,0.55)] transition-[transform,opacity] duration-150"
                style={{
                  zIndex: dragY < 0 ? 3 : 2,
                  transform: `translate3d(0, ${6 - dragUpRatio * 4}px, 0) scale(${0.95 + dragUpRatio * 0.04})`,
                  opacity: 1,
                }}
              >
                <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 bg-[#E2E2E2] dark:bg-[#1D1D1D] opacity-75">
                  <Artwork
                    src={nextSong.coverUrl}
                    alt={nextSong.title}
                    className="w-full h-full"
                  />
                </div>
                {dragUpRatio > 0.25 && (
                  <div
                    className="min-w-0 flex-1 transition-opacity duration-150"
                    style={{ opacity: dragUpRatio }}
                  >
                    <p className="text-[11px] font-medium text-[#111111]/80 dark:text-white/80 truncate">
                      {nextSong.title}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Active Foreground Card: 100% Opaque Surface + Cover-Color Border & Cursor Spotlight */}
        <motion.div
          animate={{
            y: isCompactSquare ? 0 : dragY,
          }}
          transition={
            isDragging
              ? { duration: 0 }
              : { duration: 0.2, ease: FAST_MORPH_EASE }
          }
          style={{
            boxShadow: isLight
              ? cursorPos.active
                ? `0 12px 30px rgba(0, 0, 0, 0.14), 0 0 22px rgba(${coverRgb}, 0.26)`
                : `0 10px 26px rgba(0, 0, 0, 0.11), 0 0 12px rgba(${coverRgb}, 0.12)`
              : cursorPos.active
              ? `0 12px 30px rgba(0, 0, 0, 0.9), 0 0 24px rgba(${coverRgb}, 0.38)`
              : `0 12px 28px rgba(0, 0, 0, 0.85), 0 0 14px rgba(${coverRgb}, 0.16)`,
          }}
          className="relative z-10 w-full h-full rounded-2xl overflow-hidden bg-white dark:bg-[#0E0E0E] border border-black/[0.09] dark:border-white/[0.09] transition-shadow duration-200"
        >
          {/* Cursor-Following Cover Color Spotlight Over Card Surface */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 transition-opacity duration-200"
            style={{
              opacity: cursorPos.active ? 1 : 0,
              background: `radial-gradient(125px circle at ${cursorPos.x}px ${cursorPos.y}px, rgba(${coverRgb}, ${isLight ? 0.14 : 0.24}), transparent 72%)`,
            }}
          />

          {/* Cursor-Tracking Song Cover Color Border Light */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-30 rounded-2xl transition-opacity duration-200"
            style={{
              opacity: cursorPos.active ? 1 : 0.35,
              padding: "1.5px",
              background: cursorPos.active
                ? `radial-gradient(115px circle at ${cursorPos.x}px ${cursorPos.y}px, rgba(${coverRgb}, 0.98), rgba(${coverRgb}, 0.34) 48%, rgba(${coverRgb}, 0.08) 78%)`
                : `linear-gradient(135deg, rgba(${coverRgb}, 0.42), rgba(${coverRgb}, 0.12))`,
              WebkitMask:
                "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
              WebkitMaskComposite: "xor",
              maskComposite: "exclude",
            }}
          />

          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={currentTrack.id}
              initial={
                prefersReducedMotion
                  ? { opacity: 1 }
                  : {
                      y: swipeDir === "up" ? "100%" : "-100%",
                      opacity: 1,
                    }
              }
              animate={{ y: 0, opacity: 1 }}
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : {
                      y: swipeDir === "up" ? "-100%" : "100%",
                      opacity: 1,
                    }
              }
              transition={{ duration: 0.22, ease: FAST_MORPH_EASE }}
              className={`relative z-10 w-full h-full bg-white dark:bg-[#0E0E0E] flex items-center ${
                isCompactSquare ? "justify-center" : "gap-2.5 pl-2.5 pr-2 pb-[2px]"
              }`}
            >
              {/* Artwork: scales smoothly between thumbnail and full square */}
              <motion.div
                layout
                transition={{ duration: morphDuration, ease: FAST_MORPH_EASE }}
                className={`overflow-hidden shrink-0 bg-[#EFEFEF] dark:bg-[#161616] ${
                  isCompactSquare
                    ? "w-full h-full rounded-2xl"
                    : "w-11 h-11 rounded-xl ring-1 ring-black/[0.08] dark:ring-white/[0.08]"
                }`}
              >
                <Artwork
                  src={currentTrack.coverUrl}
                  alt={currentTrack.title}
                  className="w-full h-full"
                  priority
                />
              </motion.div>

              {/* Song Title & Artist (Expanded Rectangular State Only) */}
              {!isCompactSquare && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  className="min-w-0 flex-1"
                >
                  <p className="text-[13px] font-semibold text-[#111111] dark:text-white truncate leading-tight">
                    {currentTrack.title}
                  </p>
                  <p className="text-[11px] text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">
                    {currentTrack.artist}
                    {playbackStatus === "failed" ? (
                      <span className="text-[#D91028] dark:text-[#FF6B80]"> · Unavailable</span>
                    ) : currentTrack.playbackType === "preview" || currentTrack.isPreviewOnly ? (
                      <span className="text-[#7A7A7A] dark:text-white/50"> · 30s Preview</span>
                    ) : null}
                  </p>
                </motion.div>
              )}

              {/* Scrim over square artwork so Play/Pause & progress stay crisp */}
              {isCompactSquare && (
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent pointer-events-none"
                />
              )}

              {/* Single Play/Pause Control (No Next button) */}
              <motion.div
                layout="position"
                transition={{ duration: morphDuration, ease: FAST_MORPH_EASE }}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className={
                  isCompactSquare
                    ? "absolute bottom-1.5 right-1.5 z-10"
                    : "shrink-0 flex items-center"
                }
              >
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? "Pause" : "Play"}
                  className={
                    isCompactSquare
                      ? "w-7 h-7 rounded-full bg-black/70 backdrop-blur-sm border border-white/15 text-white flex items-center justify-center active:scale-95 transition-transform"
                      : "w-10 h-10 flex items-center justify-center rounded-full active:scale-95 transition-transform"
                  }
                >
                  {isCompactSquare ? (
                    isBuffering ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF1738]" />
                    ) : isPlaying ? (
                      <Pause className="w-3 h-3 fill-white" />
                    ) : (
                      <Play className="w-3 h-3 fill-white ml-0.5" />
                    )
                  ) : (
                    <span className="w-8 h-8 rounded-full bg-[#FF1738] hover:bg-[#D91028] text-white flex items-center justify-center transition-colors">
                      {isBuffering ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : isPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-white" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                      )}
                    </span>
                  )}
                </button>
              </motion.div>
            </motion.div>
          </AnimatePresence>

          {/* Thin Crimson Progress Indicator on Both Rectangular and Square States */}
          <div className="absolute left-0 right-0 bottom-0 h-[2.5px] bg-black/[0.08] dark:bg-white/[0.1] z-20 pointer-events-none">
            <div
              className="h-full bg-[#FF1738] transition-[width] duration-150"
              style={{ width: `${pct}%` }}
            />
          </div>
        </motion.div>
      </motion.div>
    </div>
  );
}
