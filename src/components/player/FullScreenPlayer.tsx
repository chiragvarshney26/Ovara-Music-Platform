import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ChevronDown,
  Heart,
  Info,
  ListMusic,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Quote,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useAudioPlayer, useAudioProgress } from "../../context/AudioPlayerContext";
import { useAuth } from "../../context/AuthContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import { useShakeToClose } from "../../hooks/useShakeToClose";
import { extractAmbientPalette, type AmbientPalette } from "../../utils/colorExtract";
import { triggerHaptic } from "../../utils/haptics";
import { getOptimizedArtworkSources } from "../../utils/imageOptimizer";
import { Artwork } from "../common/Artwork";
import { OvaraLogo } from "../common/OvaraLogo";
import { LyricsPanel } from "./LyricsPanel";
import { PillSeekBar } from "./PillSeekBar";
import { QueuePanelContent } from "./QueuePanelContent";
import { VolumeControl } from "./VolumeControl";

type StageView = "artwork" | "lyrics" | "queue";

const AMBIENT_PREF_KEY = "ovara_ambient_mode";

export function FullScreenPlayer() {
  const {
    currentTrack,
    isPlaying,
    isBuffering,
    playbackStatus,
    volume,
    isMuted,
    isShuffle,
    repeatMode,
    isFullScreenOpen,
    setFullScreenOpen,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    addToQueue,
    openPlaylistPicker,
    openTrackInfo,
  } = useAudioPlayer();
  const { currentTime, duration } = useAudioProgress();
  const { settings } = useAuth();
  const isLight = settings.theme === "light";
  const { isLiked, toggleLike } = useLibrary();
  const { showToast } = useToast();
  const prefersReducedMotion = useReducedMotion();

  const [activeStage, setActiveStage] = useState<StageView>("artwork");
  const [isLyricsExpanded, setIsLyricsExpanded] = useState(false);
  const [ambientEnabled, setAmbientEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem(AMBIENT_PREF_KEY);
    return saved === null ? true : saved === "true";
  });
  const [palette, setPalette] = useState<AmbientPalette>({
    primary: "rgba(128, 22, 34, 0.28)",
    secondary: "rgba(56, 14, 20, 0.16)",
    accentGlow: "rgba(255, 23, 56, 0.12)",
    accentRgb: "255, 23, 56",
    primaryRgb: "196, 32, 52",
    isDefault: true,
  });

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const artworkSwipeRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  const handleSkipPrev = () => {
    triggerHaptic("trackSwipe");
    prevTrack(true);
  };

  const handleSkipNext = () => {
    triggerHaptic("trackSwipe");
    nextTrack(true);
  };

  const handleArtworkTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    artworkSwipeRef.current = { x: touch.clientX, y: touch.clientY, active: true };
  };

  const handleArtworkTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = artworkSwipeRef.current;
    if (!start.active) return;
    artworkSwipeRef.current.active = false;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) {
        triggerHaptic("trackSwipe");
        nextTrack(true);
      } else {
        triggerHaptic("trackSwipe");
        prevTrack(true);
      }
    }
  };

  const isBhaktiTrack = Boolean(
    currentTrack?.deity ||
      currentTrack?.bhaktiCategory ||
      /devotional|bhajan/i.test(currentTrack?.genre || "")
  );

  useEffect(() => {
    let cancelled = false;
    if (!currentTrack) return;
    extractAmbientPalette(currentTrack.coverUrl, { isBhakti: isBhaktiTrack }).then((res) => {
      if (!cancelled) setPalette(res);
    });
    return () => {
      cancelled = true;
    };
  }, [currentTrack, isBhaktiTrack]);

  useEffect(() => {
    localStorage.setItem(AMBIENT_PREF_KEY, String(ambientEnabled));
  }, [ambientEnabled]);

  useEffect(() => {
    if (activeStage !== "lyrics") {
      setIsLyricsExpanded(false);
    }
  }, [activeStage]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!isFullScreenOpen) {
      setMenuOpen(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (menuOpen) {
          setMenuOpen(false);
        } else if (isLyricsExpanded) {
          setIsLyricsExpanded(false);
        } else {
          setFullScreenOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullScreenOpen, isLyricsExpanded, menuOpen, setFullScreenOpen]);

  const handleShakeDismiss = useCallback(() => {
    setMenuOpen(false);
    setIsLyricsExpanded(false);
    triggerHaptic("light");
    setFullScreenOpen(false);
  }, [setFullScreenOpen]);

  useShakeToClose({
    enabled: Boolean(settings.shakeToClose),
    isPlayerOpen: isFullScreenOpen && Boolean(currentTrack),
    sensitivity: settings.shakeSensitivity || "balanced",
    onShakeClose: handleShakeDismiss,
  });

  const handleShareTrack = async () => {
    if (!currentTrack) return;
    setMenuOpen(false);
    const shareText = `${currentTrack.title} — ${currentTrack.artist} on OVARA`;
    const shareUrl = currentTrack.externalUrl || window.location.href;
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: currentTrack.title,
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback to clipboard copy
      }
    }
    try {
      await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
      showToast("Track link copied to clipboard", "success");
    } catch {
      showToast("Could not copy track link", "error");
    }
  };

  const liked = currentTrack ? isLiked(currentTrack.id) : false;

  const toggleStage = (target: Exclude<StageView, "artwork">) => {
    setActiveStage((prev) => (prev === target ? "artwork" : target));
  };

  const isLyricsView = activeStage === "lyrics";
  const isQueueView = activeStage === "queue";
  const showBlurredBackdrop = isLyricsView && Boolean(currentTrack?.coverUrl);

  const ambientBackdropStyle = ambientEnabled
    ? {
        backgroundImage: isLight
          ? `radial-gradient(ellipse 90% 62% at 50% 14%, rgba(${palette.accentRgb || "255, 23, 56"}, 0.14) 0%, rgba(${palette.primaryRgb || "196, 32, 52"}, 0.06) 44%, rgba(245, 245, 245, 0.96) 82%)`
          : `radial-gradient(ellipse 90% 62% at 50% 14%, ${palette.primary} 0%, ${palette.secondary} 44%, rgba(8, 8, 8, 0.96) 82%)`,
      }
    : undefined;

  return (
    <AnimatePresence>
      {isFullScreenOpen && currentTrack && (
        <motion.div
          initial={prefersReducedMotion ? { opacity: 0 } : { y: "100%", opacity: 0.96 }}
          animate={{ y: 0, opacity: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { y: "100%", opacity: 0.96 }}
          transition={
            prefersReducedMotion
              ? { duration: 0.14 }
              : { duration: 0.28, ease: [0.16, 1, 0.3, 1] }
          }
          className="fixed inset-0 z-[70] h-[100dvh] max-h-[100dvh] overflow-hidden bg-[#F5F5F5] dark:bg-[#080808] flex flex-col"
          style={{
            paddingTop: "env(safe-area-inset-top, 0px)",
            paddingBottom: "env(safe-area-inset-bottom, 0px)",
          }}
          role="dialog"
          aria-modal="true"
          aria-label="OVARA Music Player"
        >
          {/* Subtle Ambient Dominant-Color Layer */}
          <div
            aria-hidden="true"
            style={ambientBackdropStyle}
            className="pointer-events-none fixed inset-0 transition-[background-image,opacity] duration-700 ease-out"
          />

          {/* Soft Blurred Album Artwork Layer for Lyrics Mode */}
          <AnimatePresence>
            {showBlurredBackdrop && (
              <motion.div
                key={`lyrics-bg-${currentTrack.id}`}
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.5, ease: "easeOut" }}
                className="pointer-events-none fixed inset-0 overflow-hidden"
              >
                <img
                  src={getOptimizedArtworkSources(currentTrack.coverUrl, 180).src}
                  alt=""
                  referrerPolicy="no-referrer"
                  decoding="async"
                  className="w-full h-full object-cover scale-125 blur-[76px] opacity-[0.16] dark:opacity-[0.22] saturate-110"
                />
                <div className="absolute inset-0 bg-[#F5F5F5]/78 dark:bg-[#080808]/68" />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Outer Content Container: Expands gracefully for desktop side-by-side lyrics */}
          <div
            className={`relative z-10 w-full h-full mx-auto px-5 sm:px-7 py-3 sm:py-4 flex flex-col min-h-0 overflow-hidden transition-[max-width] duration-300 ${
              isLyricsView && !isLyricsExpanded
                ? "max-w-[460px] lg:max-w-[980px]"
                : isLyricsExpanded
                ? "max-w-[780px]"
                : "max-w-[430px] sm:max-w-[460px]"
            }`}
          >
            {/* 1. Minimal Header */}
            <header className="flex items-center justify-between gap-3 h-11 shrink-0">
              <button
                type="button"
                onClick={() => setFullScreenOpen(false)}
                aria-label="Minimize player"
                className="w-9 h-9 flex items-center justify-center rounded-full text-[#555555] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/70 dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors shrink-0"
              >
                <ChevronDown className="w-5 h-5" />
              </button>

              {isLyricsExpanded ? (
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-md overflow-hidden shrink-0 bg-black/[0.06] dark:bg-white/[0.06]">
                    <Artwork src={currentTrack.coverUrl} alt={currentTrack.title} displayWidth={180} />
                  </div>
                  <div className="min-w-0 text-center">
                    <p className="text-xs font-semibold text-[#111111] dark:text-white truncate max-w-[200px] sm:max-w-[340px]">
                      {currentTrack.title}
                    </p>
                    <p className="text-[11px] text-[#666666] dark:text-white/48 truncate max-w-[200px] sm:max-w-[340px]">
                      {currentTrack.artist}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 select-none min-w-0">
                  <OvaraLogo size="sm" showWordmark={false} />
                  <span className="font-brand text-[16px] font-extrabold tracking-[0.08em] uppercase leading-none pt-[2px] text-[#111111] dark:text-[#EFEDEE]/95 whitespace-nowrap truncate">
                    OVARA
                  </span>
                </div>
              )}

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleStage("lyrics")}
                  aria-pressed={isLyricsView}
                  aria-label={isLyricsView ? "Show album artwork" : "Show lyrics"}
                  title={isLyricsView ? "Show artwork" : "Lyrics"}
                  className={`relative w-9 h-9 flex items-center justify-center rounded-full transition-colors shrink-0 ${
                    isLyricsView
                      ? "text-[#FF1738] bg-black/[0.06] dark:bg-white/[0.08]"
                      : "text-[#555555] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/65 dark:hover:text-white dark:hover:bg-white/[0.08]"
                  }`}
                >
                  <Quote className="w-[17px] h-[17px]" />
                  {isLyricsView && (
                    <span className="absolute bottom-1.5 w-1 h-1 rounded-full bg-[#FF1738]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => toggleStage("queue")}
                  aria-pressed={isQueueView}
                  aria-label="Toggle queue"
                  title="Queue"
                  className={`relative w-9 h-9 flex items-center justify-center rounded-full transition-colors shrink-0 ${
                    isQueueView
                      ? "text-[#FF1738] bg-black/[0.06] dark:bg-white/[0.08]"
                      : "text-[#555555] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/65 dark:hover:text-white dark:hover:bg-white/[0.08]"
                  }`}
                >
                  <ListMusic className="w-[18px] h-[18px]" />
                  {isQueueView && (
                    <span className="absolute bottom-1.5 w-1 h-1 rounded-full bg-[#FF1738]" />
                  )}
                </button>

                <div ref={menuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setMenuOpen((prev) => !prev)}
                    aria-label="Player options"
                    aria-expanded={menuOpen}
                    className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors shrink-0 ${
                      menuOpen
                        ? "bg-black/[0.08] text-[#111111] dark:bg-white/[0.12] dark:text-white"
                        : "text-[#555555] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/65 dark:hover:text-white dark:hover:bg-white/[0.08]"
                    }`}
                  >
                    <MoreHorizontal className="w-[19px] h-[19px]" />
                  </button>

                  {menuOpen && (
                    <div className="absolute right-0 mt-2 w-52 rounded-2xl bg-white/95 dark:bg-[#141414]/95 backdrop-blur-xl border border-black/[0.09] dark:border-white/[0.09] shadow-2xl p-1.5 z-40">
                      <button
                        type="button"
                        onClick={() => {
                          setAmbientEnabled((prev) => !prev);
                          setMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-[#222222] dark:text-white/88 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
                      >
                        <span>Ambient backdrop</span>
                        <span
                          className={`text-[11px] font-semibold ${
                            ambientEnabled ? "text-[#FF1738]" : "text-[#888888] dark:text-white/40"
                          }`}
                        >
                          {ambientEnabled ? "On" : "Off"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          addToQueue(currentTrack);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-[#222222] dark:text-white/88 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
                      >
                        <ListMusic className="w-3.5 h-3.5 text-[#777777] dark:text-white/55" />
                        <span>Add to queue</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          openPlaylistPicker(currentTrack);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-[#222222] dark:text-white/88 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
                      >
                        <ListPlus className="w-3.5 h-3.5 text-[#777777] dark:text-white/55" />
                        <span>Add to playlist</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          openTrackInfo(currentTrack);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-[#222222] dark:text-white/88 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
                      >
                        <Info className="w-3.5 h-3.5 text-[#777777] dark:text-white/55" />
                        <span>Track info</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleShareTrack}
                        className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-[#222222] dark:text-white/88 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
                      >
                        <Share2 className="w-3.5 h-3.5 text-[#777777] dark:text-white/55" />
                        <span>Share track</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>

            {/* 2. Body Layouts */}
            {isLyricsExpanded ? (
              /* Full-Screen Floating Lyrics Mode */
              <div className="flex-1 min-h-0 flex flex-col justify-between gap-3 pt-2">
                <div className="flex-1 min-h-0 flex flex-col">
                  <LyricsPanel
                    track={currentTrack}
                    onSeek={seek}
                    isExpanded
                    onToggleExpand={() => setIsLyricsExpanded(false)}
                  />
                </div>

                <div className="shrink-0 space-y-2.5 pt-2">
                  <PillSeekBar
                    currentTime={currentTime}
                    duration={duration}
                    onSeek={seek}
                    compact
                  />
                  <div className="flex items-center justify-center gap-7 pb-1">
                    <button
                      type="button"
                      onClick={handleSkipPrev}
                      aria-label="Previous track"
                      className="w-10 h-10 flex items-center justify-center rounded-full text-[#111111]/85 hover:text-[#111111] dark:text-white/85 dark:hover:text-white transition-colors"
                    >
                      <SkipBack className="w-5 h-5 fill-current" />
                    </button>

                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={isPlaying ? "Pause" : "Play"}
                      className="w-12 h-12 rounded-full bg-[#FF1738] hover:bg-[#E01331] text-white flex items-center justify-center shadow-[0_6px_18px_rgba(255,23,56,0.28)] active:scale-95 transition-all"
                    >
                      {isBuffering ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : isPlaying ? (
                        <Pause className="w-5 h-5 fill-white" />
                      ) : (
                        <Play className="w-5 h-5 fill-white ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleSkipNext}
                      aria-label="Next track"
                      className="w-10 h-10 flex items-center justify-center rounded-full text-[#111111]/85 hover:text-[#111111] dark:text-white/85 dark:hover:text-white transition-colors"
                    >
                      <SkipForward className="w-5 h-5 fill-current" />
                    </button>
                  </div>
                </div>
              </div>
            ) : isLyricsView ? (
              /* Balanced Lyrics Mode (Side-by-Side on Desktop, Full Focus on Mobile) */
              <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-12 pt-3 lg:pt-6">
                {/* Left Column on Desktop (Artwork + Track Info + Controls) */}
                <div className="hidden lg:flex flex-col justify-center gap-6 min-w-0">
                  <div className="w-full">
                    <Artwork
                      src={currentTrack.coverUrl}
                      alt={currentTrack.title}
                      label={currentTrack.title}
                      aspectMode="preserve"
                      priority
                    />
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h2 className="font-display text-2xl font-bold text-[#111111] dark:text-white truncate tracking-[-0.02em]">
                          {currentTrack.title}
                        </h2>
                        <p className="text-sm text-[#666666] dark:text-white/62 truncate mt-0.5">
                          {currentTrack.artist}
                          {playbackStatus === "failed" ? (
                            <span className="text-[#D91028] dark:text-[#FF6B80]"> · Audio unavailable</span>
                          ) : currentTrack.playbackType === "preview" ||
                            currentTrack.isPreviewOnly ? (
                            <span className="text-[#7A7A7A] dark:text-white/45"> · 30s Preview</span>
                          ) : null}
                        </p>
                        {(currentTrack.album || currentTrack.releaseYear) && (
                          <p className="text-xs text-[#7A7A7A] dark:text-white/38 truncate mt-0.5">
                            {currentTrack.album}
                            {currentTrack.album && currentTrack.releaseYear ? " · " : ""}
                            {currentTrack.releaseYear || ""}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const added = toggleLike(currentTrack);
                            showToast(
                              added ? "Saved to Liked Songs" : "Removed from Liked Songs"
                            );
                          }}
                          aria-label={liked ? "Remove from favourites" : "Save to favourites"}
                          className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors ${
                            liked
                              ? "text-[#FF1738]"
                              : "text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/62 dark:hover:text-white dark:hover:bg-white/[0.06]"
                          }`}
                        >
                          <Heart className={`w-[19px] h-[19px] ${liked ? "fill-[#FF1738]" : ""}`} />
                        </button>

                        <button
                          type="button"
                          onClick={() => openPlaylistPicker(currentTrack)}
                          aria-label="Add to playlist"
                          title="Add to playlist"
                          className="w-9 h-9 flex items-center justify-center rounded-full text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/62 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
                        >
                          <ListPlus className="w-[19px] h-[19px]" />
                        </button>
                      </div>
                    </div>

                    <PillSeekBar
                      currentTime={currentTime}
                      duration={duration}
                      onSeek={seek}
                    />

                    <div className="flex items-center justify-between px-1">
                      <button
                        type="button"
                        onClick={toggleShuffle}
                        aria-label="Shuffle"
                        aria-pressed={isShuffle}
                        className={`relative w-10 h-10 flex items-center justify-center rounded-full transition-colors ${
                          isShuffle
                            ? "text-[#FF1738]"
                            : "text-[#666666] hover:text-[#111111] dark:text-white/58 dark:hover:text-white"
                        }`}
                      >
                        <Shuffle className="w-[18px] h-[18px]" />
                        {isShuffle && (
                          <span className="absolute bottom-1 w-1 h-1 rounded-full bg-[#FF1738]" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleSkipPrev}
                        aria-label="Previous track"
                        className="w-11 h-11 flex items-center justify-center rounded-full text-[#111111] dark:text-white hover:opacity-75 active:scale-95 transition-all"
                      >
                        <SkipBack className="w-6 h-6 fill-current" />
                      </button>

                      <button
                        type="button"
                        onClick={togglePlay}
                        aria-label={isPlaying ? "Pause" : "Play"}
                        className="w-[58px] h-[58px] rounded-full bg-[#FF1738] hover:bg-[#E01331] text-white flex items-center justify-center shadow-[0_8px_24px_rgba(255,23,56,0.28)] active:scale-[0.94] transition-all"
                      >
                        {isBuffering ? (
                          <Loader2 className="w-6 h-6 animate-spin" />
                        ) : isPlaying ? (
                          <Pause className="w-6 h-6 fill-white" />
                        ) : (
                          <Play className="w-6 h-6 fill-white ml-0.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleSkipNext}
                        aria-label="Next track"
                        className="w-11 h-11 flex items-center justify-center rounded-full text-[#111111] dark:text-white hover:opacity-75 active:scale-95 transition-all"
                      >
                        <SkipForward className="w-6 h-6 fill-current" />
                      </button>

                      <button
                        type="button"
                        onClick={cycleRepeat}
                        aria-label={`Repeat: ${repeatMode}`}
                        className={`relative w-10 h-10 flex items-center justify-center rounded-full transition-colors ${
                          repeatMode !== "off"
                            ? "text-[#FF1738]"
                            : "text-[#666666] hover:text-[#111111] dark:text-white/58 dark:hover:text-white"
                        }`}
                      >
                        {repeatMode === "one" ? (
                          <Repeat1 className="w-[18px] h-[18px]" />
                        ) : (
                          <Repeat className="w-[18px] h-[18px]" />
                        )}
                        {repeatMode !== "off" && (
                          <span className="absolute bottom-1 w-1 h-1 rounded-full bg-[#FF1738]" />
                        )}
                      </button>
                    </div>

                    {/* Quiet Minimal Inline Volume */}
                    <div className="px-2 max-w-[260px] mx-auto w-full pt-0.5">
                      <VolumeControl
                        volume={volume}
                        isMuted={isMuted}
                        onChange={setVolume}
                        onToggleMute={toggleMute}
                        variant="inline"
                      />
                    </div>
                  </div>
                </div>

                {/* Floating Transparent Lyrics Column */}
                <div className="flex-1 min-h-0 flex flex-col">
                  {/* Mobile Compact Track Row inside Lyrics View */}
                  <div className="flex lg:hidden items-center justify-between gap-3 pb-2.5 shrink-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0 bg-black/[0.06] dark:bg-white/[0.06] shadow-md">
                        <Artwork src={currentTrack.coverUrl} alt={currentTrack.title} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">
                          {currentTrack.title}
                        </p>
                        <p className="text-xs text-[#666666] dark:text-white/52 truncate">{currentTrack.artist}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const added = toggleLike(currentTrack);
                        showToast(
                          added ? "Saved to Liked Songs" : "Removed from Liked Songs"
                        );
                      }}
                      aria-label={liked ? "Remove from favourites" : "Save to favourites"}
                      className={`w-9 h-9 flex items-center justify-center rounded-full shrink-0 transition-colors ${
                        liked ? "text-[#FF1738]" : "text-[#666666] hover:text-[#111111] dark:text-white/60 dark:hover:text-white"
                      }`}
                    >
                      <Heart className={`w-[18px] h-[18px] ${liked ? "fill-[#FF1738]" : ""}`} />
                    </button>
                  </div>

                  <div className="flex-1 min-h-0">
                    <LyricsPanel
                      track={currentTrack}
                      onSeek={seek}
                      isExpanded={false}
                      onToggleExpand={() => setIsLyricsExpanded(true)}
                    />
                  </div>

                  {/* Mobile Compact Bottom Controls inside Lyrics View */}
                  <div className="lg:hidden shrink-0 space-y-2 pt-2">
                    <PillSeekBar
                      currentTime={currentTime}
                      duration={duration}
                      onSeek={seek}
                      compact
                    />
                    <div className="flex items-center justify-between px-3 pb-0.5">
                      <button
                        type="button"
                        onClick={toggleShuffle}
                        aria-label="Shuffle"
                        aria-pressed={isShuffle}
                        className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors ${
                          isShuffle ? "text-[#FF1738]" : "text-[#666666] hover:text-[#111111] dark:text-white/55 dark:hover:text-white"
                        }`}
                      >
                        <Shuffle className="w-[17px] h-[17px]" />
                      </button>

                      <button
                        type="button"
                        onClick={handleSkipPrev}
                        aria-label="Previous track"
                        className="w-10 h-10 flex items-center justify-center rounded-full text-[#111111] dark:text-white"
                      >
                        <SkipBack className="w-5 h-5 fill-current" />
                      </button>

                      <button
                        type="button"
                        onClick={togglePlay}
                        aria-label={isPlaying ? "Pause" : "Play"}
                        className="w-12 h-12 rounded-full bg-[#FF1738] hover:bg-[#E01331] text-white flex items-center justify-center shadow-[0_6px_18px_rgba(255,23,56,0.28)] active:scale-95 transition-all"
                      >
                        {isBuffering ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : isPlaying ? (
                          <Pause className="w-5 h-5 fill-white" />
                        ) : (
                          <Play className="w-5 h-5 fill-white ml-0.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleSkipNext}
                        aria-label="Next track"
                        className="w-10 h-10 flex items-center justify-center rounded-full text-[#111111] dark:text-white"
                      >
                        <SkipForward className="w-5 h-5 fill-current" />
                      </button>

                      <button
                        type="button"
                        onClick={cycleRepeat}
                        aria-label={`Repeat: ${repeatMode}`}
                        className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors ${
                          repeatMode !== "off"
                            ? "text-[#FF1738]"
                            : "text-[#666666] hover:text-[#111111] dark:text-white/55 dark:hover:text-white"
                        }`}
                      >
                        {repeatMode === "one" ? (
                          <Repeat1 className="w-[17px] h-[17px]" />
                        ) : (
                          <Repeat className="w-[17px] h-[17px]" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* Primary Artwork OR Queue View */
              <div
                className={`flex-1 min-h-0 flex flex-col ${
                  isQueueView ? "justify-between gap-4 pt-2" : "justify-center gap-6 sm:gap-7"
                }`}
              >
                <div className={isQueueView ? "flex-1 min-h-0 w-full flex flex-col" : "w-full shrink-0"}>
                  <AnimatePresence mode="wait">
                    {isQueueView ? (
                      <motion.div
                        key="queue-stage"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                        className="flex-1 min-h-0 w-full rounded-2xl bg-white/85 dark:bg-[#121212]/72 backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.07] p-4 overflow-hidden flex flex-col shadow-sm dark:shadow-none"
                      >
                        <QueuePanelContent onClose={() => setActiveStage("artwork")} />
                      </motion.div>
                    ) : (
                      <motion.div
                        key={`artwork-${currentTrack.id}`}
                        initial={{ opacity: 0, scale: 0.985 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.985 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        onTouchStart={handleArtworkTouchStart}
                        onTouchEnd={handleArtworkTouchEnd}
                        className="w-full flex items-center justify-center touch-pan-y"
                      >
                        <Artwork
                          src={currentTrack.coverUrl}
                          alt={currentTrack.title}
                          label={currentTrack.title}
                          aspectMode="preserve"
                          priority
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Metadata, Actions, Pill Seek Bar, Controls & Quiet Volume */}
                <div className="shrink-0 flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h2 className="font-display text-[1.35rem] sm:text-[1.5rem] font-bold text-[#111111] dark:text-white truncate leading-tight tracking-[-0.02em]">
                        {currentTrack.title}
                      </h2>
                      <p className="text-sm text-[#666666] dark:text-white/64 truncate mt-0.5">
                        {currentTrack.artist}
                        {playbackStatus === "failed" ? (
                          <span className="text-[#D91028] dark:text-[#FF6B80]"> · Audio unavailable</span>
                        ) : currentTrack.playbackType === "preview" ||
                          currentTrack.isPreviewOnly ? (
                          <span className="text-[#7A7A7A] dark:text-white/46"> · 30s Preview</span>
                        ) : null}
                      </p>
                      {(currentTrack.album || currentTrack.releaseYear) && (
                        <p className="text-[11px] text-[#7A7A7A] dark:text-white/38 truncate mt-0.5">
                          {currentTrack.album}
                          {currentTrack.album && currentTrack.releaseYear ? " · " : ""}
                          {currentTrack.releaseYear || ""}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          const added = toggleLike(currentTrack);
                          showToast(
                            added ? "Saved to Liked Songs" : "Removed from Liked Songs"
                          );
                        }}
                        aria-label={liked ? "Remove from favourites" : "Save to favourites"}
                        className={`w-10 h-10 flex items-center justify-center rounded-full transition-colors ${
                          liked
                            ? "text-[#FF1738]"
                            : "text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/62 dark:hover:text-white dark:hover:bg-white/[0.06]"
                        }`}
                      >
                        <Heart className={`w-5 h-5 ${liked ? "fill-[#FF1738]" : ""}`} />
                      </button>

                      <button
                        type="button"
                        onClick={() => openPlaylistPicker(currentTrack)}
                        aria-label="Add to playlist"
                        title="Add to playlist"
                        className="w-10 h-10 flex items-center justify-center rounded-full text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/62 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
                      >
                        <ListPlus className="w-5 h-5" />
                      </button>
                    </div>
                  </div>

                  {/* Custom Elongated Pill Seek Bar */}
                  <PillSeekBar
                    currentTime={currentTime}
                    duration={duration}
                    onSeek={seek}
                  />

                  {/* Transport Controls */}
                  <div className="flex items-center justify-between px-1">
                    <button
                      type="button"
                      onClick={toggleShuffle}
                      aria-label="Shuffle"
                      aria-pressed={isShuffle}
                      className={`relative w-10 h-10 flex items-center justify-center rounded-full transition-colors ${
                        isShuffle
                          ? "text-[#FF1738]"
                          : "text-[#666666] hover:text-[#111111] dark:text-white/58 dark:hover:text-white"
                      }`}
                    >
                      <Shuffle className="w-[19px] h-[19px]" />
                      {isShuffle && (
                        <span className="absolute bottom-1 w-1 h-1 rounded-full bg-[#FF1738]" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleSkipPrev}
                      aria-label="Previous track"
                      className="w-11 h-11 flex items-center justify-center rounded-full text-[#111111] dark:text-white hover:opacity-75 active:scale-95 transition-all"
                    >
                      <SkipBack className="w-6 h-6 fill-current" />
                    </button>

                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={isPlaying ? "Pause" : "Play"}
                      className="w-[60px] h-[60px] rounded-full bg-[#FF1738] hover:bg-[#E01331] text-white flex items-center justify-center shadow-[0_8px_24px_rgba(255,23,56,0.28)] active:scale-[0.94] transition-all"
                    >
                      {isBuffering ? (
                        <Loader2 className="w-6 h-6 animate-spin" />
                      ) : isPlaying ? (
                        <Pause className="w-6 h-6 fill-white" />
                      ) : (
                        <Play className="w-6 h-6 fill-white ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleSkipNext}
                      aria-label="Next track"
                      className="w-11 h-11 flex items-center justify-center rounded-full text-[#111111] dark:text-white hover:opacity-75 active:scale-95 transition-all"
                    >
                      <SkipForward className="w-6 h-6 fill-current" />
                    </button>

                    <button
                      type="button"
                      onClick={cycleRepeat}
                      aria-label={`Repeat: ${repeatMode}`}
                      className={`relative w-10 h-10 flex items-center justify-center rounded-full transition-colors ${
                        repeatMode !== "off"
                          ? "text-[#FF1738]"
                          : "text-[#666666] hover:text-[#111111] dark:text-white/58 dark:hover:text-white"
                      }`}
                    >
                      {repeatMode === "one" ? (
                        <Repeat1 className="w-[19px] h-[19px]" />
                      ) : (
                        <Repeat className="w-[19px] h-[19px]" />
                      )}
                      {repeatMode !== "off" && (
                        <span className="absolute bottom-1 w-1 h-1 rounded-full bg-[#FF1738]" />
                      )}
                    </button>
                  </div>

                  {/* Quiet Minimal Inline Volume Row */}
                  <div className="max-w-[276px] mx-auto w-full pt-0.5">
                    <VolumeControl
                      volume={volume}
                      isMuted={isMuted}
                      onChange={setVolume}
                      onToggleMute={toggleMute}
                      variant="inline"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
