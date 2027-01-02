import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ListMusic,
  Lock,
  Maximize2,
  Pause,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import type {
  DjModeId,
  Song,
  TransitionIntensity,
} from "../../types/music";
import type { TransitionStage } from "../../services/dj/TransitionScheduler";
import { resolveCoreMixWindow } from "../../services/dj/CoreMixWindowManager";
import { Artwork } from "../common/Artwork";
import { OvaraLogo } from "../common/OvaraLogo";
import { formatTime } from "../../utils/format";
import { musicService } from "../../services/musicService";
import { api } from "../../services/api";

interface LiveDjConsoleProps {
  open: boolean;
  onClose: () => void;
  onEndSession: () => void;
  onChangeConfig: () => void;
  mode: DjModeId;
  retroDecade?: string;
  selectedArtists: string[];
  tracks: Song[];
  currentTrack: Song | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  transitionIntensity: TransitionIntensity;
  crossfadeMode: "auto" | "manual";
  crossfadeSec: number;
  transitionProgress: number;
  transitionStage: TransitionStage;
  lockedTrackIds: Set<string>;
  isRegenerating: boolean;
  isTransitionFading: boolean;
  onChangeTransitionIntensity: (intensity: TransitionIntensity) => void;
  onChangeCrossfadeMode: (mode: "auto" | "manual") => void;
  onChangeCrossfadeSec: (sec: number) => void;
  onTogglePlay: () => void;
  onSeek: (sec: number) => void;
  onPlayTrackAtIndex: (index: number) => void;
  onSkipWithLearning: () => void;
  onPlayNextNow: () => void;
  onRemoveTrack: (trackId: string) => void;
  onMoveTrack: (fromIndex: number, toIndex: number) => void;
  onToggleLock: (trackId: string) => void;
  onAddTrack: (song: Song, position?: "next" | "end") => void;
  onRegenerateUpcoming: () => void;
  onOpenFullPlayer: () => void;
}

const WAVEFORM_BAR_COUNT = 76;

function resampleWaveform(peaks: number[], targetCount: number): number[] {
  if (!peaks.length) return [];
  const out: number[] = [];
  for (let i = 0; i < targetCount; i += 1) {
    const pos = (i / Math.max(1, targetCount - 1)) * (peaks.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(peaks.length - 1, lo + 1);
    const frac = pos - lo;
    const val = peaks[lo] * (1 - frac) + peaks[hi] * frac;
    out.push(Number(Math.max(0.1, Math.min(1, val)).toFixed(3)));
  }
  return out;
}

function generateDeterministicWaveform(seedText: string): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < WAVEFORM_BAR_COUNT; i += 1) {
    hash ^= i * 37 + 13;
    hash = Math.imul(hash, 16777619);
    const norm = ((hash >>> 0) % 1000) / 1000;
    const envelope = Math.sin((i / WAVEFORM_BAR_COUNT) * Math.PI) * 0.45 + 0.55;
    const amplitude = Math.max(0.16, Math.min(1, (0.24 + norm * 0.76) * envelope));
    bars.push(Number(amplitude.toFixed(3)));
  }
  return bars;
}

export function LiveDjConsole({
  open,
  onClose,
  onEndSession,
  onChangeConfig,
  mode,
  retroDecade,
  selectedArtists,
  tracks,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  transitionIntensity,
  crossfadeMode,
  crossfadeSec,
  transitionProgress,
  transitionStage,
  lockedTrackIds,
  isRegenerating,
  isTransitionFading,
  onChangeTransitionIntensity,
  onChangeCrossfadeMode,
  onChangeCrossfadeSec,
  onTogglePlay,
  onSeek,
  onPlayTrackAtIndex,
  onSkipWithLearning,
  onPlayNextNow,
  onRemoveTrack,
  onMoveTrack,
  onToggleLock,
  onAddTrack,
  onRegenerateUpcoming,
  onOpenFullPlayer,
}: LiveDjConsoleProps) {
  const [showQueuePanel, setShowQueuePanel] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [addResults, setAddResults] = useState<Song[]>([]);
  const [loadingAddSearch, setLoadingAddSearch] = useState(false);

  const deckIndex = useMemo(() => {
    if (!currentTrack) return 0;
    const idx = tracks.findIndex((t) => t.id === currentTrack.id);
    return idx >= 0 ? idx : 0;
  }, [currentTrack, tracks]);

  const deckASong = tracks[deckIndex] || currentTrack || tracks[0] || null;
  const deckBSong = tracks[deckIndex + 1] || null;
  const isNextLocked = deckBSong ? lockedTrackIds.has(deckBSong.id) : false;

  const effectiveDuration = Math.max(
    25,
    Math.round(duration || deckASong?.duration || 210)
  );
  const clampedTime = Math.max(0, Math.min(currentTime, effectiveDuration));

  // Exact same Core Mix Window source of truth used by AudioPlayerContext playback engine
  const coreWindow = useMemo(
    () => resolveCoreMixWindow(deckASong, effectiveDuration),
    [deckASong, effectiveDuration]
  );

  const waveformBars = useMemo(() => {
    if (deckASong?.waveformPeaks && deckASong.waveformPeaks.length >= 16) {
      return resampleWaveform(deckASong.waveformPeaks, WAVEFORM_BAR_COUNT);
    }
    return generateDeterministicWaveform(
      `${deckASong?.id || "ovara"}-${deckASong?.title || "mix"}`
    );
  }, [deckASong?.id, deckASong?.title, deckASong?.waveformPeaks]);

  // Search catalog / devotional tracks inside Add Song modal
  useEffect(() => {
    if (!showAddModal) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoadingAddSearch(true);
      try {
        if (mode === "Devotional") {
          const { data } = await api.get<{ songs: Song[] }>("/bhakti/songs", {
            params: { q: addQuery.trim() || undefined, limit: 24 },
          });
          if (!cancelled) {
            const existingIds = new Set(tracks.map((t) => t.id));
            setAddResults((data.songs || []).filter((s) => !existingIds.has(s.id)));
          }
        } else {
          const res = await musicService.getCatalogSongs({
            query: addQuery.trim() || undefined,
            fullOnly: true,
            limit: 24,
            sort: "popular",
          });
          if (!cancelled) {
            const existingIds = new Set(tracks.map((t) => t.id));
            setAddResults(res.songs.filter((s) => !existingIds.has(s.id)));
          }
        }
      } catch {
        if (!cancelled) setAddResults([]);
      } finally {
        if (!cancelled) setLoadingAddSearch(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [addQuery, mode, showAddModal, tracks]);

  if (!open || !deckASong) return null;

  const windowDuration = Math.max(1, coreWindow.effectiveDurationSec || effectiveDuration);
  const progressRatio = Math.max(0, Math.min(1, clampedTime / windowDuration));
  const coreStartRatio = Math.max(0, Math.min(1, coreWindow.startSec / windowDuration));
  const coreEndRatio = Math.max(
    coreStartRatio,
    Math.min(1, coreWindow.endSec / windowDuration)
  );
  const coreStartPct = coreStartRatio * 100;
  const coreEndPct = coreEndRatio * 100;
  const coreWidthPct = Math.max(0, coreEndPct - coreStartPct);
  const labelsClose = coreWidthPct < 22;
  const inLabelTransform = labelsClose
    ? coreStartPct > 18
      ? "translateX(-100%)"
      : "translateX(0%)"
    : coreStartPct < 10
      ? "translateX(0%)"
      : coreStartPct > 90
        ? "translateX(-100%)"
        : "translateX(-50%)";
  const outLabelTransform = labelsClose
    ? coreEndPct < 82
      ? "translateX(0%)"
      : "translateX(-100%)"
    : coreEndPct > 90
      ? "translateX(-100%)"
      : coreEndPct < 10
        ? "translateX(0%)"
        : "translateX(-50%)";
  const languageTag = (deckASong.language || "Hindi").toUpperCase();
  const displayBpm = deckASong.estimatedTempoBpm || deckASong.bpm;
  const displayEnergyPct =
    typeof deckASong.energyScore === "number"
      ? deckASong.energyScore <= 1
        ? Math.round(deckASong.energyScore * 100)
        : Math.round(deckASong.energyScore)
      : null;

  const artistSummary =
    selectedArtists.length === 0
      ? "Auto Artists"
      : selectedArtists.length === 1
        ? selectedArtists[0]
        : `${selectedArtists[0]} +${selectedArtists.length - 1}`;

  const deckBBpm = deckBSong ? deckBSong.estimatedTempoBpm || deckBSong.bpm : undefined;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#F5F5F5] dark:bg-[#080808] text-[#111111] dark:text-white flex flex-col overflow-y-auto"
      role="dialog"
      aria-label="OVARA Live DJ Console"
    >
      {/* Subtle crimson top radial stage ambient */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,23,56,0.06)_0%,transparent_55%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(255,23,56,0.1)_0%,transparent_55%)]"
      />

      {/* TOP BAR */}
      <header className="relative z-10 border-b border-black/[0.09] dark:border-white/[0.08] bg-white/95 dark:bg-[#0B0B0B]/95 backdrop-blur-md px-4 sm:px-8 py-3.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          {/* Left: OVARA DJ Wordmark */}
          <div className="flex items-center gap-2.5 shrink-0">
            <OvaraLogo size="sm" showWordmark={false} />
            <span className="font-brand text-lg font-extrabold tracking-wide text-[#FF1738] uppercase whitespace-nowrap">
              OVARA DJ
            </span>
          </div>

          {/* Center: Interactive Config Summary */}
          <button
            type="button"
            onClick={onChangeConfig}
            className="order-3 lg:order-2 w-full lg:w-auto inline-flex items-center justify-center gap-2 px-4 min-h-[40px] rounded-xl bg-[#F2F2F2] hover:bg-[#E8E8E8] dark:bg-[#141414] dark:hover:bg-[#1B1B1B] border border-black/[0.1] dark:border-white/[0.12] text-xs font-semibold tracking-wider uppercase transition-colors overflow-x-auto"
          >
            <span className="text-[#111111] dark:text-white/90 whitespace-nowrap">{languageTag}</span>
            <span className="text-black/25 dark:text-white/30" aria-hidden="true">·</span>
            <span className="text-[#111111] dark:text-white/90 whitespace-nowrap">
              {mode}
              {mode === "Retro" && retroDecade && retroDecade !== "all" ? ` ${retroDecade}` : ""}
            </span>
            <span className="text-black/25 dark:text-white/30" aria-hidden="true">·</span>
            <span className="text-[#111111] dark:text-white/90 whitespace-nowrap truncate max-w-[180px]">
              {artistSummary}
            </span>
            <span className="text-black/25 dark:text-white/30" aria-hidden="true">·</span>
            <span className="text-[#111111] dark:text-white/90 tabular-nums whitespace-nowrap">
              {tracks.length} Tracks
            </span>
            <span className="text-[#FF1738] font-bold whitespace-nowrap ml-1">CHANGE</span>
          </button>

          {/* Right: Play/Pause Timer + Full Player + Close */}
          <div className="order-2 lg:order-3 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onTogglePlay}
              className="inline-flex items-center gap-2.5 px-4 min-h-[44px] rounded-xl bg-[#F2F2F2] hover:bg-[#E8E8E8] dark:bg-[#141414] dark:hover:bg-[#1C1C1C] border border-black/[0.1] dark:border-white/[0.15] text-sm font-bold tabular-nums whitespace-nowrap transition-colors"
              aria-label={isPlaying ? "Pause playback" : "Resume playback"}
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 text-[#FF1738] fill-[#FF1738]" />
              ) : (
                <Play className="w-4 h-4 text-[#FF1738] fill-[#FF1738]" />
              )}
              <span>
                {formatTime(clampedTime)} <span className="text-black/35 dark:text-white/35">/</span>{" "}
                {formatTime(effectiveDuration)}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenFullPlayer}
              aria-label="Open full-screen music player"
              title="Open full-screen music player"
              className="w-11 h-11 rounded-xl bg-[#F2F2F2] hover:bg-[#E8E8E8] dark:bg-[#141414] dark:hover:bg-[#1F1F1F] border border-black/[0.1] dark:border-white/[0.12] flex items-center justify-center text-[#555555] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white transition-colors"
            >
              <Maximize2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Minimize DJ console"
              title="Minimize DJ console"
              className="w-11 h-11 rounded-xl bg-[#F2F2F2] hover:bg-[#E8E8E8] dark:bg-[#141414] dark:hover:bg-[#1F1F1F] border border-black/[0.1] dark:border-white/[0.12] flex items-center justify-center text-[#555555] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* MAIN STUDIO WORKSPACE */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 flex flex-col justify-between gap-6">
        {/* DECK A (LIVE) + DECK B (QUEUING) SPLIT */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* DECK A — CURRENTLY PLAYING */}
          <section className="lg:col-span-7 space-y-5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-bold tracking-[0.16em] uppercase">
                <span className="text-[#666666] dark:text-[#A1A1A1]">Deck A</span>
                <span className="text-black/25 dark:text-white/30" aria-hidden="true">·</span>
                <span className="text-[#FF1738]">
                  {isTransitionFading
                    ? "Mixing Out"
                    : transitionStage === "preparing"
                      ? "Preparing Next"
                      : isPlaying
                        ? "Live"
                        : "Paused"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[#666666] dark:text-[#A1A1A1] tabular-nums">
                <span>
                  Track {deckIndex + 1} of {tracks.length}
                </span>
                {typeof displayBpm === "number" && displayBpm > 0 && (
                  <span>· {displayBpm} BPM</span>
                )}
                {(deckASong.musicalKey || deckASong.camelotKey) && (
                  <span>· {deckASong.musicalKey || deckASong.camelotKey}</span>
                )}
                {displayEnergyPct !== null && (
                  <span>· {deckASong.energyLabel || `${displayEnergyPct}% Energy`}</span>
                )}
              </div>
            </div>

            {/* Artwork + Dominant Uppercase Title + Singer */}
            <div className="flex items-start gap-4 sm:gap-5">
              <Artwork
                src={deckASong.coverUrl}
                alt={deckASong.title}
                className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border border-black/[0.08] dark:border-white/[0.1] shrink-0"
              />
              <div className="min-w-0 flex-1 pt-0.5">
                <h1 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-[#111111] dark:text-white leading-[1.02] line-clamp-2">
                  {deckASong.title}
                </h1>
                <p className="text-base sm:text-xl text-[#666666] dark:text-[#A1A1A1] font-medium mt-2 truncate">
                  {deckASong.singer || deckASong.artist}
                </p>
              </div>
            </div>

            {/* Clean Interactive Waveform with Core Mix Range Visualization */}
            <div className="space-y-2 pt-2">
              <div className="relative h-5 w-full select-none">
                <span
                  className="absolute bottom-0 text-[11px] font-bold tracking-wide text-[#FF1738] tabular-nums whitespace-nowrap leading-none"
                  style={{
                    left: `${coreStartPct}%`,
                    transform: inLabelTransform,
                  }}
                >
                  IN {formatTime(coreWindow.startSec)}
                </span>
                <span
                  className="absolute bottom-0 text-[11px] font-bold tracking-wide text-[#FF1738] tabular-nums whitespace-nowrap leading-none"
                  style={{
                    left: `${coreEndPct}%`,
                    transform: outLabelTransform,
                  }}
                >
                  OUT {formatTime(coreWindow.endSec)}
                </span>
              </div>

              <div
                className="relative h-24 w-full flex items-center gap-[2px] sm:gap-[3px] select-none cursor-pointer rounded-xl overflow-hidden bg-black/[0.04] dark:bg-white/[0.03]"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  onSeek(Math.round(pct * windowDuration));
                }}
                role="slider"
                aria-label="Track playback position waveform"
                aria-valuemin={0}
                aria-valuemax={windowDuration}
                aria-valuenow={Math.round(clampedTime)}
              >
                {/* Dimmed inactive regions outside Core Mix Window */}
                {coreStartPct > 0.2 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 bottom-0 left-0 bg-black/[0.06] dark:bg-black/35 z-[5]"
                    style={{ width: `${coreStartPct}%` }}
                  />
                )}
                {coreEndPct < 99.8 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 bottom-0 right-0 bg-black/[0.06] dark:bg-black/35 z-[5]"
                    style={{ width: `${100 - coreEndPct}%` }}
                  />
                )}

                {/* Highlighted red Core Mix playback range segment */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 bg-[#FF1738]/[0.12] dark:bg-[#FF1738]/[0.16] border-x-[1.5px] border-[#FF1738] z-[15]"
                  style={{
                    left: `${coreStartPct}%`,
                    width: `${coreWidthPct}%`,
                  }}
                />

                {waveformBars.map((amp, i) => {
                  const barPos = (i + 0.5) / waveformBars.length;
                  const inCoreRange = barPos >= coreStartRatio && barPos <= coreEndRatio;
                  const isPlayedInCore = inCoreRange && barPos <= progressRatio;
                  return (
                    <div
                      key={i}
                      className="relative z-10 flex-1 h-full flex items-center"
                    >
                      <div
                        className={`w-full rounded-full transition-colors ${
                          !inCoreRange
                            ? "bg-black/[0.15] hover:bg-black/[0.28] dark:bg-white/[0.15] dark:hover:bg-white/[0.28]"
                            : isPlayedInCore
                              ? "bg-[#FF1738]"
                              : "bg-[#FF1738]/45 hover:bg-[#FF1738]/70 dark:bg-[#FF1738]/50 dark:hover:bg-[#FF1738]/75"
                        }`}
                        style={{ height: `${Math.round(amp * 100)}%` }}
                      />
                    </div>
                  );
                })}

                {/* Thin vertical live playback-position indicator */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute z-20 top-0 bottom-0 w-[2px] -translate-x-1/2 bg-[#111111] dark:bg-white shadow-[0_0_8px_rgba(0,0,0,0.35)] dark:shadow-[0_0_8px_rgba(255,255,255,0.85)]"
                  style={{ left: `${progressRatio * 100}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-xs font-medium text-[#666666] dark:text-[#A1A1A1] tabular-nums">
                <span>{formatTime(clampedTime)}</span>
                <span>{formatTime(windowDuration)}</span>
              </div>
            </div>
          </section>

          {/* DECK B — NEXT TRACK */}
          <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] p-5 sm:p-6 space-y-4 min-w-0 shadow-sm dark:shadow-none">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold tracking-[0.16em] uppercase">
                <span className="text-[#666666] dark:text-[#A1A1A1]">Deck B</span>
                <span className="text-black/25 dark:text-white/25" aria-hidden="true">·</span>
                <span className={isNextLocked ? "text-[#FF1738]" : "text-[#666666] dark:text-[#A1A1A1]"}>
                  {isNextLocked ? "Locked Next" : "Up Next"}
                </span>
              </div>

              {deckBSong && (
                <button
                  type="button"
                  onClick={() => onToggleLock(deckBSong.id)}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors ${
                    isNextLocked
                      ? "bg-[#FF1738]/12 dark:bg-[#FF1738]/20 border-[#FF1738] text-[#111111] dark:text-white"
                      : "bg-[#F4F4F4] dark:bg-[#0B0B0B] border-black/[0.1] dark:border-white/[0.1] text-[#555555] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white"
                  }`}
                >
                  {isNextLocked ? (
                    <Lock className="w-3.5 h-3.5 text-[#FF1738]" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5" />
                  )}
                  <span>{isNextLocked ? "Locked" : "Lock"}</span>
                </button>
              )}
            </div>

            {deckBSong ? (
              <>
                <div className="flex items-start gap-4">
                  <Artwork
                    src={deckBSong.coverUrl}
                    alt={deckBSong.title}
                    className="w-16 h-16 rounded-xl border border-black/[0.08] dark:border-white/[0.08] shrink-0 opacity-90"
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display text-2xl sm:text-3xl font-extrabold uppercase tracking-tight text-[#111111]/75 dark:text-white/75 leading-tight line-clamp-2">
                      {deckBSong.title}
                    </h2>
                    <p className="text-sm sm:text-base text-[#666666] dark:text-[#A1A1A1] mt-1 truncate">
                      {deckBSong.singer || deckBSong.artist}
                    </p>
                  </div>
                </div>

                {/* Clean musical metadata */}
                <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.06] space-y-2.5 text-xs text-[#666666] dark:text-[#A1A1A1] tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>{formatTime(deckBSong.duration)}</span>
                    {typeof deckBBpm === "number" && deckBBpm > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{deckBBpm} BPM</span>
                      </>
                    )}
                    {(deckBSong.musicalKey || deckBSong.camelotKey) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{deckBSong.musicalKey || deckBSong.camelotKey}</span>
                      </>
                    )}
                  </div>

                  {/* Minimal active crossfade bar */}
                  {transitionStage !== "idle" && (
                    <div className="space-y-1 pt-0.5">
                      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#FF1738]">
                        <span>
                          {transitionStage === "preparing"
                            ? "Preparing Next Track"
                            : "Mixing Into Deck B"}
                        </span>
                        <span>{Math.round(transitionProgress * 100)}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-black/[0.08] dark:bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full bg-[#FF1738] transition-all duration-150"
                          style={{
                            width: `${Math.max(
                              transitionStage === "preparing" ? 12 : 4,
                              Math.round(transitionProgress * 100)
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* PLAY NEXT + REMOVE NEXT controls */}
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={onPlayNextNow}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.08] dark:hover:bg-white/[0.15] border border-black/[0.1] dark:border-white/[0.12] text-[#111111] dark:text-white text-xs font-bold uppercase tracking-wider whitespace-nowrap transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 text-[#FF1738] fill-[#FF1738]" />
                    <span>Play Next</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveTrack(deckBSong.id)}
                    className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[#F4F4F4] hover:bg-[#E8E8E8] dark:bg-[#0B0B0B] dark:hover:bg-[#1E1E1E] border border-black/[0.1] dark:border-white/[0.1] text-[#555555] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white text-xs font-semibold uppercase tracking-wider whitespace-nowrap transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Next</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="py-6 space-y-3 text-sm text-[#666666] dark:text-[#A1A1A1]">
                <p className="font-semibold text-[#111111] dark:text-white">End of scheduled DJ queue</p>
                <p className="text-xs leading-relaxed">
                  Add another track manually or regenerate fresh upcoming tracks for {mode} mode.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(true)}
                    className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] text-[#111111] dark:text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Song</span>
                  </button>
                  <button
                    type="button"
                    onClick={onRegenerateUpcoming}
                    disabled={isRegenerating}
                    className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[#FF1738] hover:bg-[#E01230] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <RefreshCw className={`w-4 h-4 ${isRegenerating ? "animate-spin" : ""}`} />
                    <span>Regenerate Upcoming</span>
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* STREAMLINED MIX TRANSITION BAR (INTENSITY + CROSSFADE ONLY) */}
        <section className="rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] px-4 sm:px-5 py-3.5 shadow-sm dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Transition Intensity Selector */}
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#666666] dark:text-[#A1A1A1]">
                Transition Intensity
              </span>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F4] dark:bg-[#0B0B0B] border border-black/[0.08] dark:border-white/[0.08]">
                {(["smooth", "balanced", "energetic"] as TransitionIntensity[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => onChangeTransitionIntensity(lvl)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize transition-colors ${
                      transitionIntensity === lvl
                        ? "bg-[#FF1738] text-white"
                        : "text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            {/* Crossfade Duration: Auto or 2s-12s */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  onChangeCrossfadeMode(crossfadeMode === "auto" ? "manual" : "auto")
                }
                className={`px-3 min-h-[36px] rounded-xl text-xs font-semibold border transition-colors ${
                  crossfadeMode === "auto"
                    ? "bg-[#FF1738]/12 border-[#FF1738]/60 text-[#111111] dark:text-white"
                    : "bg-[#F4F4F4] dark:bg-[#0B0B0B] border-black/[0.1] dark:border-white/[0.1] text-[#666666] dark:text-[#A1A1A1]"
                }`}
              >
                Crossfade: {crossfadeMode === "auto" ? "Auto" : `${crossfadeSec}s`}
              </button>
              {crossfadeMode === "manual" && (
                <input
                  type="range"
                  min={2}
                  max={12}
                  step={1}
                  value={crossfadeSec}
                  aria-label="Manual crossfade duration seconds"
                  onChange={(e) => onChangeCrossfadeSec(Number(e.target.value))}
                  className="w-28 accent-[#FF1738] cursor-pointer"
                />
              )}
            </div>
          </div>
        </section>

        {/* PRIMARY PLAYBACK CONTROLS: PAUSE/PLAY + SKIP */}
        <section className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={onTogglePlay}
              className="w-full min-h-[68px] rounded-2xl border-2 border-black/15 hover:border-black/35 dark:border-white/20 dark:hover:border-white/45 bg-white hover:bg-[#F2F2F2] dark:bg-[#0D0D0D] dark:hover:bg-[#161616] active:scale-[0.99] text-[#111111] dark:text-white font-display text-2xl sm:text-3xl font-extrabold uppercase tracking-wider flex items-center justify-center gap-3 whitespace-nowrap transition-all"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-6 h-6 text-[#FF1738] fill-[#FF1738]" />
                  <span>PAUSE</span>
                </>
              ) : (
                <>
                  <Play className="w-6 h-6 text-[#FF1738] fill-[#FF1738]" />
                  <span>PLAY</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onSkipWithLearning}
              className="w-full min-h-[68px] rounded-2xl bg-[#FF1738] hover:bg-[#E01230] active:scale-[0.99] text-white font-display text-2xl sm:text-3xl font-extrabold uppercase tracking-wider flex items-center justify-center gap-3 shadow-[0_12px_34px_rgba(255,23,56,0.28)] whitespace-nowrap transition-all"
            >
              <span>SKIP</span>
            </button>
          </div>

          {/* Clean Secondary Queue & Session Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowQueuePanel((v) => !v)}
                className={`inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors ${
                  showQueuePanel
                    ? "bg-[#111111] text-white border-[#111111] dark:bg-white dark:text-[#080808] dark:border-white"
                    : "bg-white hover:bg-[#F2F2F2] dark:bg-[#141414] dark:hover:bg-[#1E1E1E] border-black/[0.1] dark:border-white/[0.1] text-[#111111] dark:text-white"
                }`}
              >
                <ListMusic className="w-4 h-4 text-[#FF1738]" />
                <span>Queue ({tracks.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-white hover:bg-[#F2F2F2] dark:bg-[#141414] dark:hover:bg-[#1E1E1E] border border-black/[0.1] dark:border-white/[0.1] text-xs font-semibold text-[#111111] dark:text-white whitespace-nowrap transition-colors"
              >
                <Plus className="w-4 h-4 text-[#FF1738]" />
                <span>Add Song</span>
              </button>

              <button
                type="button"
                onClick={onRegenerateUpcoming}
                disabled={isRegenerating}
                className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-white hover:bg-[#F2F2F2] dark:bg-[#141414] dark:hover:bg-[#1E1E1E] disabled:opacity-50 border border-black/[0.1] dark:border-white/[0.1] text-xs font-semibold text-[#111111] dark:text-white whitespace-nowrap transition-colors"
              >
                <RefreshCw
                  className={`w-4 h-4 text-[#FF1738] ${isRegenerating ? "animate-spin" : ""}`}
                />
                <span>{isRegenerating ? "Regenerating..." : "Regenerate Upcoming"}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onEndSession}
              className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-white hover:bg-[#FF1738]/10 dark:bg-[#141414] dark:hover:bg-[#FF1738]/20 border border-black/[0.1] dark:border-white/[0.1] hover:border-[#FF1738]/60 text-xs font-semibold text-[#555555] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white whitespace-nowrap transition-colors"
            >
              <Power className="w-4 h-4 text-[#FF1738]" />
              <span>End Session</span>
            </button>
          </div>
        </section>

        {/* COLLAPSIBLE QUEUE REORDER & LOCK PANEL */}
        {showQueuePanel && (
          <section className="rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] overflow-hidden shadow-sm dark:shadow-none">
            <div className="px-5 py-3.5 border-b border-black/[0.07] dark:border-white/[0.07] flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#111111] dark:text-white">
                  Live DJ Queue ({tracks.length} tracks)
                </h3>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1]">
                  Lock favorites before regenerating, reorder upcoming slots, or click a song to jump straight in.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowQueuePanel(false)}
                className="px-3 min-h-[40px] rounded-lg bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-xs font-medium text-[#111111] dark:text-white whitespace-nowrap"
              >
                Close Queue
              </button>
            </div>

            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.05] max-h-[340px] overflow-y-auto">
              {tracks.map((song, idx) => {
                const isCurrent = song.id === deckASong.id;
                const isLocked = lockedTrackIds.has(song.id);
                const canMoveUp = idx > deckIndex + 1;
                const canMoveDown = idx > deckIndex && idx < tracks.length - 1;
                return (
                  <div
                    key={song.id}
                    className={`flex items-center gap-3 px-4 py-3 transition-colors ${
                      isCurrent ? "bg-[#FF1738]/10 dark:bg-[#FF1738]/12" : "hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
                    }`}
                  >
                    <span className="w-6 text-center text-xs font-semibold text-[#666666] dark:text-[#A1A1A1] tabular-nums shrink-0">
                      {idx + 1}
                    </span>
                    <Artwork
                      src={song.coverUrl}
                      alt={song.title}
                      className="w-11 h-11 rounded-lg shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => onPlayTrackAtIndex(idx)}
                      className="flex-1 min-w-0 text-left"
                    >
                      <p
                        className={`text-sm font-semibold truncate ${
                          isCurrent ? "text-[#FF1738]" : "text-[#111111] dark:text-white"
                        }`}
                      >
                        {song.title}
                      </p>
                      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate tabular-nums">
                        {song.singer || song.artist}
                        {` · ${formatTime(song.duration)}`}
                        {typeof (song.estimatedTempoBpm || song.bpm) === "number" &&
                        (song.estimatedTempoBpm || song.bpm)! > 0
                          ? ` · ${song.estimatedTempoBpm || song.bpm} BPM`
                          : ""}
                        {song.energyLabel
                          ? ` · ${song.energyLabel}`
                          : typeof song.energyScore === "number"
                            ? ` · ${song.energyScore}% Energy`
                            : ""}
                      </p>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {!isCurrent && idx > deckIndex && (
                        <>
                          <button
                            type="button"
                            onClick={() => canMoveUp && onMoveTrack(idx, idx - 1)}
                            disabled={!canMoveUp}
                            aria-label={`Move ${song.title} up`}
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.08] disabled:opacity-25"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => canMoveDown && onMoveTrack(idx, idx + 1)}
                            disabled={!canMoveDown}
                            aria-label={`Move ${song.title} down`}
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.08] disabled:opacity-25"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleLock(song.id)}
                            aria-label={isLocked ? `Unlock ${song.title}` : `Lock ${song.title}`}
                            className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                              isLocked
                                ? "text-[#FF1738] bg-[#FF1738]/12 dark:bg-[#FF1738]/15"
                                : "text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.08]"
                            }`}
                          >
                            {isLocked ? (
                              <Lock className="w-4 h-4" />
                            ) : (
                              <Unlock className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveTrack(song.id)}
                            aria-label={`Remove ${song.title}`}
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#666666] hover:text-[#FF1738] hover:bg-black/[0.06] dark:text-[#A1A1A1] dark:hover:bg-white/[0.08]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      {isCurrent && (
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[#FF1738] px-2">
                          Deck A
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>

      {/* ADD SONG TO DJ QUEUE MODAL */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-[60] bg-black/45 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.1] dark:border-white/[0.12] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-black/[0.08] dark:border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                  Add Song to DJ Session
                </h3>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1]">
                  Insert directly into Deck B (Play Next) or append to the end of queue
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close Add Song dialog"
                className="w-10 h-10 rounded-xl bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] flex items-center justify-center text-[#111111] dark:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-black/[0.06] dark:border-white/[0.06]">
              <div className="relative">
                <Search className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={addQuery}
                  onChange={(e) => setAddQuery(e.target.value)}
                  placeholder={
                    mode === "Devotional"
                      ? "Search bhajans, Krishna, Shiva, Aarti, singer..."
                      : "Search Hindi, Bollywood, Punjabi songs or singers..."
                  }
                  className="w-full rounded-xl bg-[#F4F4F4] dark:bg-[#0B0B0B] border border-black/[0.1] dark:border-white/[0.1] pl-10 pr-4 py-2.5 text-sm text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#A1A1A1]/65 focus:outline-none focus:border-[#FF1738]"
                  autoFocus
                />
              </div>
            </div>

            <div className="max-h-[360px] overflow-y-auto divide-y divide-black/[0.06] dark:divide-white/[0.05]">
              {loadingAddSearch ? (
                <div className="p-8 text-center text-xs text-[#666666] dark:text-[#A1A1A1]">
                  Searching catalog...
                </div>
              ) : addResults.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#666666] dark:text-[#A1A1A1]">
                  No matching tracks found for "{addQuery}".
                </div>
              ) : (
                addResults.map((song) => (
                  <div
                    key={song.id}
                    className="flex items-center gap-3 p-3.5 hover:bg-black/[0.03] dark:hover:bg-white/[0.03] transition-colors"
                  >
                    <Artwork
                      src={song.coverUrl}
                      alt={song.title}
                      className="w-11 h-11 rounded-lg shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{song.title}</p>
                      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate tabular-nums">
                        {song.singer || song.artist} · {formatTime(song.duration)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onAddTrack(song, "next");
                          setAddResults((prev) => prev.filter((r) => r.id !== song.id));
                        }}
                        className="px-3 min-h-[36px] rounded-lg bg-[#FF1738] hover:bg-[#E01230] text-white text-xs font-semibold whitespace-nowrap"
                      >
                        Play Next
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAddTrack(song, "end");
                          setAddResults((prev) => prev.filter((r) => r.id !== song.id));
                        }}
                        className="px-3 min-h-[36px] rounded-lg bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.07] dark:hover:bg-white/[0.14] text-[#111111] dark:text-white text-xs font-medium whitespace-nowrap"
                      >
                        Add End
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
