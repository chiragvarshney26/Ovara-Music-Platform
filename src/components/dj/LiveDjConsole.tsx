import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ListMusic,
  Lock,
  Maximize2,
  Pause,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import type {
  AutoMixProviderCapabilities,
  DjModeId,
  Song,
  TransitionType,
} from "../../types/music";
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
  strictArtistsOnly: boolean;
  tracks: Song[];
  currentTrack: Song | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  isFullTrackOverride: boolean;
  lockedTrackIds: Set<string>;
  transitionCues: Record<string, number>;
  agentMessage: string;
  limitationNotice?: string;
  isRegenerating: boolean;
  isTransitionFading: boolean;
  providerCapabilities: AutoMixProviderCapabilities;
  onTogglePlay: () => void;
  onSeek: (sec: number) => void;
  onPlayFullTrack: () => void;
  onPlayTrackAtIndex: (index: number) => void;
  onSkipWithLearning: () => void;
  onPlayNextNow: () => void;
  onRemoveTrack: (trackId: string) => void;
  onMoveTrack: (fromIndex: number, toIndex: number) => void;
  onToggleLock: (trackId: string) => void;
  onAddTrack: (song: Song, position?: "next" | "end") => void;
  onRegenerateUpcoming: () => void;
  onUpdateTrackWindow: (
    trackId: string,
    startSec: number,
    endSec: number,
    sectionLabel?: string
  ) => void;
  onOpenFullPlayer: () => void;
}

const WAVEFORM_BAR_COUNT = 76;

const TRANSITION_LABELS: Record<TransitionType, string> = {
  crossfade: "Crossfade",
  beat_aligned: "Beat-Aligned",
  phrase_aligned: "Phrase-Aligned",
  outro_to_intro: "Outro to Intro",
  hook_to_hook: "Hook-to-Hook",
  energy_matched: "Energy-Matched",
};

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
  strictArtistsOnly: _strictArtistsOnly,
  tracks,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  isFullTrackOverride,
  lockedTrackIds,
  transitionCues,
  agentMessage,
  limitationNotice: _limitationNotice,
  isRegenerating,
  isTransitionFading,
  providerCapabilities: _providerCapabilities,
  onTogglePlay,
  onSeek,
  onPlayFullTrack,
  onPlayTrackAtIndex,
  onSkipWithLearning,
  onPlayNextNow,
  onRemoveTrack,
  onMoveTrack,
  onToggleLock,
  onAddTrack,
  onRegenerateUpcoming,
  onUpdateTrackWindow,
  onOpenFullPlayer,
}: LiveDjConsoleProps) {
  const [showRangeEditor, setShowRangeEditor] = useState(false);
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

  const startCueSec = useMemo(() => {
    if (!deckASong || isFullTrackOverride) return 0;
    const raw = deckASong.selectedStartSec ?? 0;
    return Math.max(0, Math.min(effectiveDuration - 20, raw));
  }, [deckASong, effectiveDuration, isFullTrackOverride]);

  const defaultEndCue = useMemo(() => {
    if (!deckASong) return Math.max(20, Math.round(effectiveDuration * 0.85));
    if (isFullTrackOverride) return effectiveDuration;
    const backendEnd =
      deckASong.selectedEndSec ?? deckASong.recommendedTransitionSec;
    if (backendEnd && backendEnd > startCueSec + 14 && backendEnd <= effectiveDuration) {
      return backendEnd;
    }
    return Math.max(
      startCueSec + 16,
      Math.min(effectiveDuration - 4, Math.round(effectiveDuration * 0.85))
    );
  }, [deckASong, effectiveDuration, isFullTrackOverride, startCueSec]);

  const endCueSec = deckASong
    ? isFullTrackOverride
      ? effectiveDuration
      : Math.max(
          startCueSec + 14,
          Math.min(
            effectiveDuration,
            transitionCues[deckASong.id] ?? defaultEndCue
          )
        )
    : defaultEndCue;

  const waveformBars = useMemo(
    () =>
      generateDeterministicWaveform(
        `${deckASong?.id || "ovara"}-${deckASong?.title || "mix"}`
      ),
    [deckASong?.id, deckASong?.title]
  );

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

  const progressRatio = Math.max(0, Math.min(1, clampedTime / effectiveDuration));
  const startRatio = Math.max(0, Math.min(0.92, startCueSec / effectiveDuration));
  const endCueRatio = Math.max(
    startRatio + 0.05,
    Math.min(1, endCueSec / effectiveDuration)
  );
  const languageTag = (deckASong.language || "Hindi").toUpperCase();
  const displayBpm = deckASong.estimatedTempoBpm || deckASong.bpm;
  const artistSummary =
    selectedArtists.length === 0
      ? "Auto Artists"
      : selectedArtists.length === 1
        ? selectedArtists[0]
        : `${selectedArtists[0]} +${selectedArtists.length - 1}`;

  const rangeStartForSlider =
    isFullTrackOverride ? deckASong.selectedStartSec ?? 0 : startCueSec;
  const rangeEndForSlider = isFullTrackOverride
    ? Math.max(
        rangeStartForSlider + 14,
        Math.min(
          effectiveDuration,
          transitionCues[deckASong.id] ??
            deckASong.selectedEndSec ??
            effectiveDuration - 4
        )
      )
    : endCueSec;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#F5F5F5] dark:bg-[#080808] text-[#111111] dark:text-white flex flex-col overflow-y-auto"
      role="dialog"
      aria-label="OVARA Live AI DJ Console"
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
          {/* DECK A — LIVE */}
          <section className="lg:col-span-7 space-y-5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-bold tracking-[0.16em] uppercase">
                <span className="text-[#666666] dark:text-[#A1A1A1]">Deck A</span>
                <span className="text-black/25 dark:text-white/30" aria-hidden="true">·</span>
                <span className="text-[#FF1738]">
                  {isTransitionFading
                    ? "Mixing Out"
                    : isPlaying
                      ? "Live"
                      : "Paused"}
                </span>
                {isFullTrackOverride && (
                  <>
                    <span className="text-black/25 dark:text-white/30" aria-hidden="true">·</span>
                    <span className="text-[#111111] dark:text-white">Full Track</span>
                  </>
                )}
              </div>

              <div className="text-[#666666] dark:text-[#A1A1A1] tabular-nums">
                Track {deckIndex + 1} of {tracks.length}
                {typeof displayBpm === "number" && displayBpm > 0
                  ? ` · ${displayBpm} BPM`
                  : ""}
                {deckASong.energyLabel
                  ? ` · ${deckASong.energyLabel}`
                  : typeof deckASong.energyScore === "number"
                    ? ` · ${deckASong.energyScore}% Energy`
                    : ""}
              </div>
            </div>

            {/* Artwork + Dominant Uppercase Title + Singer */}
            <div className="flex items-start gap-4 sm:gap-5">
              <Artwork
                src={deckASong.coverUrl}
                alt={deckASong.title}
                className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border border-black/[0.08] dark:border-white/[0.1] shrink-0"
              />
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-[#111111] dark:text-white leading-[1.02] line-clamp-2">
                  {deckASong.title}
                </h1>
                <p className="text-base sm:text-xl text-[#666666] dark:text-[#A1A1A1] font-medium mt-2 truncate">
                  {deckASong.singer || deckASong.artist}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#666666] dark:text-[#A1A1A1] mt-1.5 tabular-nums">
                  <span className="text-[#111111] dark:text-white/90 font-medium">
                    {isFullTrackOverride
                      ? "Full Track"
                      : deckASong.activeSectionLabel || "Full Track"}
                  </span>
                </div>
              </div>
            </div>

            {/* NAUX-Style Waveform with Aligned IN / OUT Markers */}
            <div className="space-y-3 pt-1">
              {/* Aligned IN / OUT Marker Callouts above Waveform */}
              <div className="relative h-6 select-none text-xs font-extrabold tracking-wide tabular-nums">
                {isFullTrackOverride ? (
                  <div className="flex items-center justify-between text-[#FF1738]">
                    <span>0:00</span>
                    <span>{formatTime(effectiveDuration)}</span>
                  </div>
                ) : endCueRatio - startRatio < 0.26 ? (
                  <span
                    className="absolute top-0 text-[#FF1738] whitespace-nowrap"
                    style={{ left: `${Math.max(0, Math.min(64, startRatio * 100))}%` }}
                  >
                    IN {formatTime(startCueSec)} · OUT {formatTime(endCueSec)}
                  </span>
                ) : (
                  <>
                    <span
                      className="absolute top-0 text-[#FF1738] whitespace-nowrap"
                      style={{ left: `${Math.max(0, Math.min(72, startRatio * 100))}%` }}
                    >
                      IN {formatTime(startCueSec)}
                    </span>
                    <span
                      className="absolute top-0 text-[#FF1738] whitespace-nowrap"
                      style={{ right: `${Math.max(0, Math.min(72, (1 - endCueRatio) * 100))}%` }}
                    >
                      OUT {formatTime(endCueSec)}
                    </span>
                  </>
                )}
              </div>

              {/* Interactive Waveform Canvas */}
              <div
                className="relative h-24 flex items-center gap-[3px] select-none cursor-pointer rounded-xl overflow-hidden"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  onSeek(Math.round(pct * effectiveDuration));
                }}
                role="slider"
                aria-label="Track playback position waveform"
                aria-valuemin={0}
                aria-valuemax={effectiveDuration}
                aria-valuenow={Math.round(clampedTime)}
              >
                {/* Crimson IN / OUT Bracket Overlay */}
                {!isFullTrackOverride && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 bottom-0 bg-[#FF1738]/10 border-x-2 border-[#FF1738]"
                    style={{
                      left: `${startRatio * 100}%`,
                      width: `${Math.max(4, (endCueRatio - startRatio) * 100)}%`,
                    }}
                  />
                )}

                {waveformBars.map((amp, i) => {
                  const barPos = (i + 0.5) / waveformBars.length;
                  const isPlayed = barPos <= progressRatio;
                  const inWindow =
                    isFullTrackOverride || (barPos >= startRatio && barPos <= endCueRatio);
                  return (
                    <div
                      key={i}
                      className="relative z-10 flex-1 h-full flex items-center"
                    >
                      <div
                        className={`w-full rounded-full transition-colors ${
                          isPlayed
                            ? "bg-[#FF1738]"
                            : inWindow
                              ? "bg-[#111111]/65 hover:bg-[#111111] dark:bg-white/75 dark:hover:bg-white"
                              : "bg-black/15 hover:bg-black/30 dark:bg-white/15 dark:hover:bg-white/30"
                        }`}
                        style={{ height: `${Math.round(amp * 100)}%` }}
                      />
                    </div>
                  );
                })}

                {/* Playhead Needle */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute z-20 top-0 bottom-0 w-0.5 bg-[#111111] dark:bg-white shadow-[0_0_8px_rgba(0,0,0,0.35)] dark:shadow-[0_0_8px_rgba(255,255,255,0.85)]"
                  style={{ left: `${progressRatio * 100}%` }}
                />
              </div>

              {/* Clean Footer Under Waveform: Duration + Optional Edit Range Trigger */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#666666] dark:text-[#A1A1A1] tabular-nums">
                <span>
                  0:00 <span className="text-black/25 dark:text-white/30">·</span>{" "}
                  {isFullTrackOverride
                    ? "Full Track"
                    : `${formatTime(startCueSec)} → ${formatTime(endCueSec)}`}{" "}
                  <span className="text-black/25 dark:text-white/30">·</span> {formatTime(effectiveDuration)}
                </span>

                <button
                  type="button"
                  onClick={() => setShowRangeEditor((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
                    showRangeEditor
                      ? "bg-[#FF1738]/12 dark:bg-[#FF1738]/15 border-[#FF1738] text-[#111111] dark:text-white"
                      : "bg-white dark:bg-[#141414] border-black/[0.1] dark:border-white/[0.1] text-[#555555] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white"
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#FF1738]" />
                  <span>{showRangeEditor ? "Hide Range Editor" : "Edit Song Range"}</span>
                </button>
              </div>

              {/* Optional Manual Song Range Editor Drawer */}
              {showRangeEditor && (
                <div className="rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] p-4 space-y-3.5 shadow-sm dark:shadow-none">
                  {deckASong.sections && deckASong.sections.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1]">
                        Jump to detected section:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {deckASong.sections.slice(0, 8).map((sec) => {
                          const active =
                            !isFullTrackOverride &&
                            Math.abs(sec.startSec - rangeStartForSlider) <= 4 &&
                            deckASong.activeSectionLabel === sec.label;
                          return (
                            <button
                              key={sec.id}
                              type="button"
                              onClick={() => {
                                const nextEnd = Math.max(
                                  sec.startSec + 20,
                                  Math.min(effectiveDuration - 2, sec.endSec)
                                );
                                onUpdateTrackWindow(deckASong.id, sec.startSec, nextEnd, sec.label);
                                onSeek(sec.startSec);
                              }}
                              className={`px-3 min-h-[34px] rounded-lg text-xs font-medium border tabular-nums whitespace-nowrap transition-colors ${
                                active
                                  ? "bg-[#FF1738] border-[#FF1738] text-white"
                                  : "bg-[#F4F4F4] dark:bg-[#0B0B0B] border-black/[0.08] dark:border-white/[0.08] text-[#555555] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white"
                              }`}
                            >
                              {sec.label} ({formatTime(sec.startSec)}–{formatTime(sec.endSec)})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="flex items-center gap-2.5">
                      <label
                        htmlFor="dj-in-cue-slider"
                        className="text-xs font-semibold text-[#666666] dark:text-[#A1A1A1] whitespace-nowrap"
                      >
                        IN
                      </label>
                      <input
                        id="dj-in-cue-slider"
                        type="range"
                        min={0}
                        max={Math.max(10, rangeEndForSlider - 14)}
                        value={rangeStartForSlider}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          onUpdateTrackWindow(
                            deckASong.id,
                            val,
                            Math.max(val + 14, rangeEndForSlider)
                          );
                        }}
                        className="flex-1 min-w-[90px] accent-[#FF1738] cursor-pointer"
                      />
                      <span className="text-xs font-bold text-[#111111] dark:text-white tabular-nums whitespace-nowrap">
                        {formatTime(rangeStartForSlider)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <label
                        htmlFor="dj-out-cue-slider"
                        className="text-xs font-semibold text-[#666666] dark:text-[#A1A1A1] whitespace-nowrap"
                      >
                        OUT
                      </label>
                      <input
                        id="dj-out-cue-slider"
                        type="range"
                        min={rangeStartForSlider + 14}
                        max={Math.max(rangeStartForSlider + 18, effectiveDuration)}
                        value={rangeEndForSlider}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          onUpdateTrackWindow(deckASong.id, rangeStartForSlider, val);
                        }}
                        className="flex-1 min-w-[90px] accent-[#FF1738] cursor-pointer"
                      />
                      <span className="text-xs font-bold text-[#111111] dark:text-white tabular-nums whitespace-nowrap">
                        {formatTime(rangeEndForSlider)}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* DECK B — QUEUING */}
          <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] p-5 sm:p-6 space-y-4 min-w-0 shadow-sm dark:shadow-none">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold tracking-[0.16em] uppercase">
                <span className="text-[#666666] dark:text-[#A1A1A1]">Deck B</span>
                <span className="text-black/25 dark:text-white/25" aria-hidden="true">·</span>
                <span className={isNextLocked ? "text-[#FF1738]" : "text-[#666666] dark:text-[#A1A1A1]"}>
                  {isNextLocked ? "Locked Next" : "Queuing"}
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
                    className="w-14 h-14 rounded-xl border border-black/[0.08] dark:border-white/[0.08] shrink-0 opacity-90"
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display text-2xl sm:text-3xl font-extrabold uppercase tracking-tight text-[#111111]/65 dark:text-white/60 leading-tight line-clamp-2">
                      {deckBSong.title}
                    </h2>
                    <p className="text-sm sm:text-base text-[#666666] dark:text-[#A1A1A1] mt-1 truncate">
                      {deckBSong.singer || deckBSong.artist}
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.06] space-y-2 text-xs text-[#666666] dark:text-[#A1A1A1] tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      IN{" "}
                      <strong className="text-[#111111] dark:text-white">
                        {formatTime(deckBSong.selectedStartSec || 0)}
                      </strong>{" "}
                      → OUT{" "}
                      <strong className="text-[#111111] dark:text-white">
                        {formatTime(
                          deckBSong.selectedEndSec ??
                            deckBSong.recommendedTransitionSec ??
                            deckBSong.duration
                        )}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {deckBSong.activeSectionLabel || "Full Track"}
                    </span>
                    {typeof (deckBSong.estimatedTempoBpm || deckBSong.bpm) === "number" &&
                      (deckBSong.estimatedTempoBpm || deckBSong.bpm)! > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{deckBSong.estimatedTempoBpm || deckBSong.bpm} BPM</span>
                        </>
                      )}
                    {(deckBSong.energyLabel || typeof deckBSong.energyScore === "number") && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {deckBSong.energyLabel || `${deckBSong.energyScore}% Energy`}
                        </span>
                      </>
                    )}
                    {deckBSong.transitionType && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{TRANSITION_LABELS[deckBSong.transitionType]}</span>
                      </>
                    )}
                  </div>
                  {deckBSong.transitionNote && (
                    <p className="text-xs text-[#666666] dark:text-[#A1A1A1]/85 leading-relaxed">
                      {deckBSong.transitionNote}
                    </p>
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

        {/* AI DJ AGENT BAR */}
        <section className="border-y border-black/[0.09] dark:border-white/[0.1] py-3.5">
          <div className="flex flex-wrap items-baseline gap-3">
            <span className="text-xs font-extrabold tracking-[0.18em] text-[#FF1738] uppercase shrink-0">
              AI DJ
            </span>
            <p className="font-display text-sm sm:text-base font-bold uppercase tracking-wide text-[#111111] dark:text-white/95 flex-1 min-w-[200px]">
              {agentMessage}
            </p>
          </div>
        </section>

        {/* NAUX-STYLE DUAL PRIMARY ACTION BUTTONS: SKIP + PLAY FULL */}
        <section className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={onSkipWithLearning}
              className="w-full min-h-[70px] rounded-2xl bg-[#FF1738] hover:bg-[#E01230] active:scale-[0.99] text-white font-display text-2xl sm:text-3xl font-extrabold uppercase tracking-wider flex items-center justify-center gap-3 shadow-[0_12px_34px_rgba(255,23,56,0.28)] whitespace-nowrap transition-all"
            >
              <span>SKIP</span>
            </button>

            <button
              type="button"
              onClick={onPlayFullTrack}
              className={`w-full min-h-[70px] rounded-2xl border-2 active:scale-[0.99] font-display text-2xl sm:text-3xl font-extrabold uppercase tracking-wider flex items-center justify-center gap-3 whitespace-nowrap transition-all ${
                isFullTrackOverride
                  ? "bg-black/[0.06] dark:bg-white/[0.1] border-[#FF1738] text-[#111111] dark:text-white"
                  : "bg-white hover:bg-[#F2F2F2] dark:bg-[#0D0D0D] dark:hover:bg-[#161616] border-black/20 hover:border-black/45 dark:border-white/25 dark:hover:border-white/50 text-[#111111]/85 hover:text-[#111111] dark:text-white/80 dark:hover:text-white"
              }`}
            >
              {isFullTrackOverride && <Check className="w-6 h-6 text-[#FF1738]" />}
              <span>{isFullTrackOverride ? "FULL TRACK" : "PLAY FULL"}</span>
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
                        {song.activeSectionLabel ? ` · ${song.activeSectionLabel}` : ""}
                        {typeof song.selectedStartSec === "number" &&
                        typeof song.selectedEndSec === "number"
                          ? ` · IN ${formatTime(song.selectedStartSec)} → OUT ${formatTime(song.selectedEndSec)}`
                          : ` · ${formatTime(song.duration)}`}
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
