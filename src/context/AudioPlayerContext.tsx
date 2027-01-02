import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type {
  AutoMixProviderCapabilities,
  DjTransitionPlan,
  EqPresetId,
  EqSettings,
  LyricsResult,
  PlaybackStatus,
  RepeatMode,
  Song,
  TransitionIntensity,
} from "../types/music";
import { musicService, type ResolvedPlaybackResponse } from "../services/musicService";
import { aiDjService } from "../services/aiDjService";
import { lyricsService } from "../services/lyricsService";
import { findTimelinePosition } from "../utils/lyricsTimeline";
import { triggerHaptic } from "../utils/haptics";
import { youtubePlayerAdapter } from "../services/youtubePlayerAdapter";
import { analyzeDirectAudioStream } from "../utils/audioAnalyzer";
import {
  cacheCoreMixAnalysis,
  clearCoreMixCache,
  evaluateCoreMixPlaybackTick,
  resolveCoreMixWindow,
} from "../services/dj/CoreMixWindowManager";
import { type TransitionStage } from "../services/dj/TransitionScheduler";
import {
  evaluateMeaningfulListen,
  getLocalCalendarParts,
  getUserLocalTimezone,
  normalizeGenreBucket,
  normalizeLanguageBucket,
} from "../services/unfoldedAnalytics";
import type { ListeningEventRecord } from "../types/unfolded";
import { useLibrary } from "./LibraryContext";
import { useToast } from "./ToastContext";

export type ActiveEngine = "none" | "html5" | "youtube";
export const PLAYBACK_SESSION_ENDED_EVENT = "ovara:playback-session-ended";
const DJ_SESSION_STORAGE_KEY = "ovara_ai_dj_session_v2";

export const EQ_FREQUENCIES = [60, 230, 910, 3600, 14000] as const;
export const EQ_LABELS = ["60Hz", "230Hz", "910Hz", "3.6kHz", "14kHz"] as const;

export const EQ_PRESETS: Record<
  Exclude<EqPresetId, "custom">,
  { label: string; bands: [number, number, number, number, number] }
> = {
  flat: { label: "Flat", bands: [0, 0, 0, 0, 0] },
  bass_boost: { label: "Bass Boost", bands: [6, 4, 0, -1, 0] },
  treble: { label: "Treble", bands: [0, 0, 1, 4, 6] },
  vocal: { label: "Vocal", bands: [-2, 1, 4, 3, 1] },
  classical: { label: "Classical", bands: [4, 2, 0, 2, 4] },
  pop: { label: "Pop", bands: [-1, 2, 4, 2, -1] },
  rock: { label: "Rock", bands: [5, 2, -1, 3, 5] },
};

interface DjQueueOptions {
  autoMix?: boolean;
  playBestSection?: boolean;
  avoidTuneEnabled?: boolean;
  avoidStartingEnabled?: boolean;
  transitionDurationSec?: number;
  intensity?: TransitionIntensity;
  crossfadeMode?: "auto" | "manual";
}

interface AudioPlayerContextValue {
  currentTrack: Song | null;
  queue: Song[];
  currentIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  playbackStatus: PlaybackStatus;
  activeEngine: ActiveEngine;
  volume: number;
  isMuted: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  isFullScreenOpen: boolean;
  isQueueOpen: boolean;
  eqSettings: EqSettings;
  eqSupported: boolean;
  eqUnsupportedReason: string | null;
  isGeneratingAiMix: boolean;
  autoMixEnabled: boolean;
  autoMixPlayBestSection: boolean;
  avoidTuneEnabled: boolean;
  avoidStartingEnabled: boolean;
  autoMixTransitionSec: number;
  autoMixIntensity: TransitionIntensity;
  autoMixCrossfadeMode: "auto" | "manual";
  isTransitionFading: boolean;
  transitionProgress: number;
  transitionStage: TransitionStage;
  isFullTrackOverride: boolean;
  providerCapabilities: AutoMixProviderCapabilities;
  setAutoMixEnabled: (enabled: boolean) => void;
  setAutoMixPlayBestSection: (bestSection: boolean) => void;
  setAvoidTuneEnabled: (enabled: boolean) => void;
  setAvoidStartingEnabled: (enabled: boolean) => void;
  setAutoMixTransitionSec: (seconds: number) => void;
  setAutoMixIntensity: (intensity: TransitionIntensity) => void;
  setAutoMixCrossfadeMode: (mode: "auto" | "manual") => void;
  playCurrentTrackFull: () => void;
  playTrack: (song: Song, contextQueue?: Song[]) => void;
  togglePlay: () => void;
  pause: () => void;
  nextTrack: (force?: boolean | unknown) => void;
  prevTrack: (force?: boolean | unknown) => void;
  seek: (seconds: number) => void;
  getPlaybackTime: () => { currentTime: number; duration: number };
  getExactPlaybackTime: () => number;
  subscribePlaybackClock: (listener: (ev: PlaybackClockEvent) => void) => () => void;
  setVolume: (value: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  addToQueue: (song: Song) => void;
  playNextInQueue: (song: Song) => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  saveQueueAsPlaylist: (title?: string) => boolean;
  clearQueue: () => void;
  endPlaybackSession: () => void;
  setQueueAndPlay: (songs: Song[], startIndex?: number, startSeconds?: number) => void;
  setDjQueueAndPlay: (songs: Song[], startIndex?: number, options?: DjQueueOptions) => void;
  updateQueueTrackWindow: (
    trackId: string,
    startSec: number,
    endSec: number,
    sectionLabel?: string,
    metaPatch?: {
      analysisProvenance?: Song["analysisProvenance"];
      transitionPlan?: DjTransitionPlan;
      aiReason?: string;
      avoidSegments?: Song["avoidSegments"];
    }
  ) => void;
  applyTrackRangesPatch: (patches: Array<Partial<Song> & { id: string }>) => void;
  replaceUpcomingQueue: (upcomingSongs: Song[]) => void;
  setFullScreenOpen: (open: boolean) => void;
  setQueueOpen: (open: boolean) => void;
  setEqEnabled: (enabled: boolean) => void;
  setEqPreset: (preset: EqPresetId) => void;
  setEqBandGain: (bandIndex: number, gainDb: number) => void;
  triggerAiMix: () => Promise<void>;
  playlistPickerSong: Song | null;
  openPlaylistPicker: (song: Song | null) => void;
  infoSong: Song | null;
  openTrackInfo: (song: Song | null) => void;
  currentLyrics: LyricsResult | null;
  lyricsLoading: boolean;
}

export interface PlaybackClockEvent {
  type:
    | "timeupdate"
    | "seeking"
    | "seeked"
    | "play"
    | "pause"
    | "waiting"
    | "playing"
    | "ended"
    | "ratechange"
    | "trackchange";
  currentTime: number;
  duration: number;
  playbackRate: number;
  isPlaying: boolean;
  isBuffering: boolean;
  isSeeking: boolean;
}

interface AudioPlayerProgressValue {
  currentTime: number;
  duration: number;
  activeLyricIndex: number;
}

const AudioPlayerContext = createContext<AudioPlayerContextValue | undefined>(undefined);
const AudioPlayerProgressContext = createContext<AudioPlayerProgressValue | undefined>(undefined);

const VOLUME_KEY = "ovara_volume";
const EQ_KEY = "ovara_eq_settings";
const PLAYER_STATE_KEY = "ovara_player_state_v1";

const MEDIA_SESSION_ACTIONS: MediaSessionAction[] = [
  "play",
  "pause",
  "previoustrack",
  "nexttrack",
  "seekto",
  "seekbackward",
  "seekforward",
  "stop",
];

function resolveMediaArtworkUrl(rawUrl?: string): string {
  if (!rawUrl) return "";
  try {
    if (/^https?:\/\//i.test(rawUrl) || rawUrl.startsWith("data:")) return rawUrl;
    if (typeof window !== "undefined" && window.location?.origin) {
      return new URL(rawUrl, window.location.origin).href;
    }
  } catch {
    // Ignore malformed artwork URLs
  }
  return rawUrl;
}

function inferArtworkMimeType(url: string): string {
  const clean = url.toLowerCase().split("?")[0] || "";
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".avif")) return "image/avif";
  return "image/jpeg";
}

function isAutoplayBlockedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String((err as { name?: unknown }).name || "") : "";
  const msg = "message" in err ? String((err as { message?: unknown }).message || "") : "";
  return name === "NotAllowedError" || /notallowed|interact|autoplay/i.test(msg);
}

interface PersistedPlayerState {
  queue: Song[];
  currentIndex: number;
  currentTime: number;
  isShuffle: boolean;
  repeatMode: RepeatMode;
}

function readSavedPlayerState(): PersistedPlayerState | null {
  try {
    const raw = localStorage.getItem(PLAYER_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPlayerState>;
    if (!Array.isArray(parsed.queue) || parsed.queue.length === 0) return null;
    const idx =
      typeof parsed.currentIndex === "number" &&
      parsed.currentIndex >= 0 &&
      parsed.currentIndex < parsed.queue.length
        ? parsed.currentIndex
        : 0;
    return {
      queue: parsed.queue.slice(0, 50),
      currentIndex: idx,
      currentTime:
        typeof parsed.currentTime === "number" && Number.isFinite(parsed.currentTime)
          ? Math.max(0, parsed.currentTime)
          : 0,
      isShuffle: Boolean(parsed.isShuffle),
      repeatMode:
        parsed.repeatMode === "all" || parsed.repeatMode === "one" ? parsed.repeatMode : "off",
    };
  } catch {
    return null;
  }
}

function readSavedEq(): EqSettings {
  try {
    const raw = localStorage.getItem(EQ_KEY);
    if (!raw) return { enabled: false, preset: "flat", bands: [0, 0, 0, 0, 0] };
    const parsed = JSON.parse(raw) as Partial<EqSettings>;
    const bands = Array.isArray(parsed.bands) && parsed.bands.length === 5
      ? (parsed.bands.map((b) => Math.max(-12, Math.min(12, Number(b) || 0))) as [
          number,
          number,
          number,
          number,
          number,
        ])
      : ([0, 0, 0, 0, 0] as [number, number, number, number, number]);
    return {
      enabled: Boolean(parsed.enabled),
      preset: parsed.preset || "flat",
      bands,
    };
  } catch {
    return { enabled: false, preset: "flat", bands: [0, 0, 0, 0, 0] };
  }
}

export function AudioPlayerProvider({ children }: { children: React.ReactNode }) {
  // Primary CORS-capable HTML5 Audio element (mounted persistently in DOM, used for Web Audio EQ when enabled)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Direct HTML5 Audio element without crossOrigin or AudioContext routing (native background playback pipeline)
  const directAudioRef = useRef<HTMLAudioElement | null>(null);
  const usingFallbackAudioRef = useRef(true);

  const webAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);

  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const pauseFadeTimerRef = useRef<number | null>(null);
  const resumeFadeTimerRef = useRef<number | null>(null);
  const isPauseFadingRef = useRef(false);
  const pauseFadeCurrentRatioRef = useRef(1);
  const pauseFadeLastYtIntRef = useRef(-1);
  const playRequestIdRef = useRef(0);
  const activeEngineRef = useRef<ActiveEngine>("none");
  const lastPersistTsRef = useRef(0);

  const {
    recordPlayed,
    recordListeningSessionEvent,
    addListenedSeconds,
    flushListenedToCloud,
    createPlaylist,
    recentlyPlayed,
  } = useLibrary();
  const { showToast } = useToast();

  interface ActiveListeningSession {
    eventId: string;
    sessionId: string;
    song: Song;
    startedAtIso: string;
    activeSec: number;
    lastActiveMs: number | null;
    endedNormally: boolean;
    hasFlushedMeaningful: boolean;
    playedInBackground: boolean;
    repeatedInSession: number;
    hasLoggedAnything: boolean;
  }

  interface PlaybackPositionTracker {
    trackId: string;
    lastPosSec: number;
    lastAdvanceWallMs: number;
    active: boolean;
  }

  const activeSessionRef = useRef<ActiveListeningSession | null>(null);
  const sessionTrackCountRef = useRef<Map<string, number>>(new Map());
  const posTrackerRef = useRef<PlaybackPositionTracker | null>(null);
  const pendingListenedBufferRef = useRef(0);
  const lastLibraryFlushMsRef = useRef(0);
  const playbackStatusRef = useRef<PlaybackStatus>("idle");
  const sessionTrackCountSig = sessionTrackCountRef.current;
  void sessionTrackCountSig;

  const initialRestored = useRef<PersistedPlayerState | null>(readSavedPlayerState());

  const [queue, setQueue] = useState<Song[]>(() => initialRestored.current?.queue || []);
  const [currentIndex, setCurrentIndex] = useState<number>(
    () => initialRestored.current?.currentIndex ?? -1
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackStatus>("idle");
  playbackStatusRef.current = playbackStatus;
  const [activeEngine, setActiveEngineState] = useState<ActiveEngine>("none");
  const failedYoutubeIdsRef = useRef<Map<string, Set<string>>>(new Map());
  const failedAudioUrlsRef = useRef<Map<string, Set<string>>>(new Map());
  const recoveryCountRef = useRef<Map<string, number>>(new Map());
  const recoveryInFlightRef = useRef<string | null>(null);
  const [currentTime, setCurrentTime] = useState<number>(
    () => initialRestored.current?.currentTime ?? 0
  );
  const [duration, setDuration] = useState<number>(() => {
    const r = initialRestored.current;
    if (!r) return 0;
    return r.queue[r.currentIndex]?.duration || 0;
  });

  const initialVol = (() => {
    const saved = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 0.72;
  })();
  const [volume, setVolumeState] = useState<number>(initialVol);
  const lastNonZeroVolumeRef = useRef<number>(initialVol > 0 ? initialVol : 0.72);
  const volumeSaveTimerRef = useRef<number | null>(null);
  const [isMuted, setIsMuted] = useState(initialVol === 0);

  const [isShuffle, setIsShuffle] = useState<boolean>(
    () => initialRestored.current?.isShuffle ?? false
  );
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(
    () => initialRestored.current?.repeatMode ?? "off"
  );
  const [isFullScreenOpen, setFullScreenOpen] = useState(false);
  const [isQueueOpen, setQueueOpen] = useState(false);
  const [playlistPickerSong, openPlaylistPicker] = useState<Song | null>(null);
  const [infoSong, openTrackInfo] = useState<Song | null>(null);
  const [isGeneratingAiMix, setIsGeneratingAiMix] = useState(false);

  const [eqSettings, setEqSettings] = useState<EqSettings>(() => readSavedEq());
  const [streamSupportsEq, setStreamSupportsEq] = useState(false);

  const [autoMixEnabled, setAutoMixEnabled] = useState(false);
  const [autoMixPlayBestSection, setAutoMixPlayBestSectionState] = useState(true);
  const [avoidTuneEnabled, setAvoidTuneEnabledState] = useState(true);
  const [avoidStartingEnabled, setAvoidStartingEnabledState] = useState(true);
  const [autoMixTransitionSec, setAutoMixTransitionSec] = useState(5);
  const [autoMixIntensity, setAutoMixIntensity] = useState<TransitionIntensity>("balanced");
  const [autoMixCrossfadeMode, setAutoMixCrossfadeMode] = useState<"auto" | "manual">("auto");
  const [isTransitionFading, setIsTransitionFading] = useState(false);
  const [transitionProgress, setTransitionProgress] = useState(0);
  const [transitionStage, setTransitionStage] = useState<TransitionStage>("idle");
  const [isFullTrackOverride, setIsFullTrackOverride] = useState(false);
  const autoMixTriggeredIdRef = useRef<string | null>(null);
  const autoMixTriggeredReqRef = useRef<string | null>(null);
  const hasEnteredCoreWindowRef = useRef<boolean>(false);
  const expectedStartSecRef = useRef<number>(0);
  const skippedAvoidSegmentIdsRef = useRef<Set<string>>(new Set());
  const lastAvoidSkipMsRef = useRef<number>(0);
  const avoidStartingRef = useRef(true);
  const avoidTuneRef = useRef(true);
  avoidStartingRef.current = avoidStartingEnabled;
  avoidTuneRef.current = avoidTuneEnabled;

  const setAvoidTuneEnabled = useCallback((enabled: boolean) => {
    avoidTuneRef.current = enabled;
    setAvoidTuneEnabledState(enabled);
    setAutoMixPlayBestSectionState(enabled || avoidStartingRef.current);
  }, []);

  const setAvoidStartingEnabled = useCallback((enabled: boolean) => {
    avoidStartingRef.current = enabled;
    setAvoidStartingEnabledState(enabled);
    setAutoMixPlayBestSectionState(avoidTuneRef.current || enabled);
  }, []);

  const setAutoMixPlayBestSection = useCallback((bestSection: boolean) => {
    avoidTuneRef.current = bestSection;
    avoidStartingRef.current = bestSection;
    setAvoidTuneEnabledState(bestSection);
    setAvoidStartingEnabledState(bestSection);
    setAutoMixPlayBestSectionState(bestSection);
  }, []);
  const prewarmedNextIdRef = useRef<string | null>(null);
  const prewarmedHtml5AudioRef = useRef<HTMLAudioElement | null>(null);
  const prewarmedHtml5UrlRef = useRef<string | null>(null);
  const crossfadeDeckBRef = useRef<HTMLAudioElement | null>(null);
  const crossfadeTrackIdRef = useRef<string | null>(null);
  const tailFadeIntervalRef = useRef<number | null>(null);
  const coreMixMonitorRef = useRef<((posSec: number, durOverrideSec?: number) => void) | null>(null);

  const eqSupported = activeEngine === "html5" && streamSupportsEq;
  const eqUnsupportedReason =
    activeEngine === "youtube"
      ? "Equalizer isn't available for this track."
      : activeEngine === "html5" && !streamSupportsEq
      ? "Equalizer isn't available for this track."
      : activeEngine === "none"
      ? "Start playing a supported track to customize equalizer settings."
      : null;

  const setActiveEngine = useCallback((engine: ActiveEngine) => {
    activeEngineRef.current = engine;
    setActiveEngineState(engine);
  }, []);

  const currentTrack =
    currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;

  const [currentLyrics, setCurrentLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const lyricsReqIdRef = useRef(0);
  const playbackClockListenersRef = useRef(new Set<(ev: PlaybackClockEvent) => void>());
  const isSeekingRef = useRef(false);

  const emitPlaybackClock = useCallback((type: PlaybackClockEvent["type"], overrideTime?: number) => {
    const engine = activeEngineRef.current;
    const html5Audio = usingFallbackAudioRef.current ? directAudioRef.current : audioRef.current;
    const liveTime =
      overrideTime !== undefined && Number.isFinite(overrideTime)
        ? Math.max(0, overrideTime)
        : engine === "youtube"
        ? youtubePlayerAdapter.getCurrentTime()
        : engine === "html5" && html5Audio && Number.isFinite(html5Audio.currentTime)
        ? html5Audio.currentTime
        : stateRef.current.currentTime;
    const liveRate =
      engine === "youtube"
        ? youtubePlayerAdapter.getPlaybackRate()
        : engine === "html5" && html5Audio && Number.isFinite(html5Audio.playbackRate)
        ? html5Audio.playbackRate
        : 1;
    const ev: PlaybackClockEvent = {
      type,
      currentTime: liveTime,
      duration: stateRef.current.duration,
      playbackRate: liveRate > 0 ? liveRate : 1,
      isPlaying: stateRef.current.isPlaying,
      isBuffering:
        type === "waiting" ? true : type === "playing" || type === "play" ? false : stateRef.current.isBuffering,
      isSeeking: type === "seeking" ? true : type === "seeked" ? false : isSeekingRef.current,
    };
    playbackClockListenersRef.current.forEach((fn) => {
      try {
        fn(ev);
      } catch {
        // Isolate subscriber errors from audio engine
      }
    });
  }, []);

  const getLiveTrackPositionSec = useCallback((): number => {
    if (activeEngineRef.current === "youtube") {
      const t = youtubePlayerAdapter.getCurrentTime();
      return Number.isFinite(t) && t >= 0 ? t : stateRef.current.currentTime;
    }
    if (activeEngineRef.current === "html5") {
      const audio = usingFallbackAudioRef.current ? directAudioRef.current : audioRef.current;
      if (audio && Number.isFinite(audio.currentTime) && audio.currentTime >= 0) {
        return audio.currentTime;
      }
    }
    return Number.isFinite(stateRef.current.currentTime) && stateRef.current.currentTime >= 0
      ? stateRef.current.currentTime
      : 0;
  }, []);

  interface SampleProgressOptions {
    allowCommit?: boolean;
    flushLibrary?: boolean;
    flushCloud?: boolean;
    overridePos?: number;
    resetToPos?: number;
    nextActive?: boolean;
  }

  const samplePlaybackProgress = useCallback(
    (opts: SampleProgressOptions = {}) => {
      const nowMs = Date.now();
      const activeSong =
        stateRef.current.queue[stateRef.current.currentIndex] ?? activeSessionRef.current?.song;
      const trackId = activeSong?.id ?? posTrackerRef.current?.trackId ?? "";
      const livePos =
        typeof opts.overridePos === "number" && Number.isFinite(opts.overridePos)
          ? Math.max(0, opts.overridePos)
          : getLiveTrackPositionSec();

      const tracker = posTrackerRef.current;
      let countedSec = 0;

      if (
        opts.allowCommit &&
        tracker &&
        tracker.active &&
        (!trackId || tracker.trackId === trackId) &&
        !isSeekingRef.current
      ) {
        const deltaPos = livePos - tracker.lastPosSec;
        const deltaWall = Math.max(0, (nowMs - tracker.lastAdvanceWallMs) / 1000);
        const activeAudio =
          activeEngineRef.current === "html5"
            ? usingFallbackAudioRef.current
              ? directAudioRef.current
              : audioRef.current
            : null;
        const rawRate = activeAudio?.playbackRate ?? 1;
        const rate = Number.isFinite(rawRate) && rawRate > 0.25 && rawRate <= 4 ? rawRate : 1;

        if (deltaPos > 0.001) {
          // Reject seek jumps that exceed elapsed wall time scaled by playback rate
          const maxNaturalDelta = deltaWall * rate + 1.5;
          if (deltaPos <= maxNaturalDelta) {
            countedSec = Math.min(deltaPos, deltaWall * rate + 0.5);
          }
          tracker.lastPosSec = livePos;
          tracker.lastAdvanceWallMs = nowMs;
        } else if (deltaPos < -0.001) {
          // Backward seek or loop restart: do not count skipped/repeated jump as wall duration
          tracker.lastPosSec = livePos;
          tracker.lastAdvanceWallMs = nowMs;
        } else if (deltaWall > 2.5) {
          // Playback stalled / buffered / browser suspended without advancing position: discard stalled wall interval
          tracker.lastAdvanceWallMs = nowMs;
        }
      }

      if (countedSec > 0) {
        pendingListenedBufferRef.current += countedSec;
        if (activeSessionRef.current && (!trackId || activeSessionRef.current.song.id === trackId)) {
          activeSessionRef.current.activeSec += countedSec;
          activeSessionRef.current.lastActiveMs = opts.nextActive === false ? null : nowMs;
        }
      }

      const anchorPos =
        typeof opts.resetToPos === "number" && Number.isFinite(opts.resetToPos)
          ? Math.max(0, opts.resetToPos)
          : livePos;

      if (!posTrackerRef.current || (trackId && posTrackerRef.current.trackId !== trackId)) {
        if (trackId) {
          posTrackerRef.current = {
            trackId,
            lastPosSec: anchorPos,
            lastAdvanceWallMs: nowMs,
            active: typeof opts.nextActive === "boolean" ? opts.nextActive : false,
          };
        }
      } else {
        if (typeof opts.resetToPos === "number" && Number.isFinite(opts.resetToPos)) {
          posTrackerRef.current.lastPosSec = anchorPos;
          posTrackerRef.current.lastAdvanceWallMs = nowMs;
        }
        if (typeof opts.nextActive === "boolean") {
          posTrackerRef.current.active = opts.nextActive;
          if (opts.nextActive) {
            posTrackerRef.current.lastPosSec = anchorPos;
            posTrackerRef.current.lastAdvanceWallMs = nowMs;
          }
        }
      }

      const wholeSec = Math.floor(pendingListenedBufferRef.current);
      const shouldFlushLibrary =
        wholeSec > 0 &&
        (Boolean(opts.flushLibrary) || Boolean(opts.flushCloud) || wholeSec >= 1);

      if (shouldFlushLibrary) {
        pendingListenedBufferRef.current -= wholeSec;
        lastLibraryFlushMsRef.current = nowMs;
        addListenedSeconds(wholeSec, Boolean(opts.flushCloud));
      } else if (opts.flushCloud) {
        void flushListenedToCloud();
      }
    },
    [addListenedSeconds, flushListenedToCloud, getLiveTrackPositionSec]
  );

  const buildSessionEventRecord = useCallback((sess: ActiveListeningSession): ListeningEventRecord => {
    const roundedSec = Math.max(0, Math.round(sess.activeSec));
    const liveDur =
      stateRef.current.duration > 0
        ? Math.round(stateRef.current.duration)
        : sess.song.duration > 0
          ? Math.round(sess.song.duration)
          : 0;
    const evaluation = evaluateMeaningfulListen({
      durationSec: liveDur,
      listenedSec: roundedSec,
      endedNormally: sess.endedNormally,
    });
    const { year, monthIndex, weekdayIndex } = getLocalCalendarParts(sess.startedAtIso);

    return {
      eventId: sess.eventId,
      sessionId: sess.sessionId,
      songId: sess.song.id,
      title: sess.song.title,
      artist: sess.song.artist,
      singer: sess.song.singer,
      artists: sess.song.artists,
      album: sess.song.album || "",
      coverUrl: sess.song.coverUrl || "",
      durationSec: liveDur,
      listenedSec: roundedSec,
      completionRatio: evaluation.completionRatio,
      genre: normalizeGenreBucket(sess.song.genre, sess.song.title),
      language: normalizeLanguageBucket(sess.song.language, sess.song.genre),
      releaseYear: sess.song.releaseYear || "",
      provider: sess.song.provider,
      playbackType: sess.song.playbackType,
      musicDirectors: [],
      directorCreditVerified: false,
      outcome: evaluation.outcome,
      skipped: evaluation.skipped,
      completed: evaluation.completed,
      repeatedInSession: sess.repeatedInSession,
      playedInBackground: sess.playedInBackground,
      playedAtIso: sess.startedAtIso,
      year,
      monthIndex,
      weekdayIndex,
      timezone: getUserLocalTimezone(),
    };
  }, []);

  const flushActiveListeningSession = useCallback(
    (keepClockRunning = false, markEnded = false) => {
      const sess = activeSessionRef.current;
      if (!sess) return;
      if (posTrackerRef.current?.active) {
        samplePlaybackProgress({
          allowCommit: true,
          flushLibrary: true,
          flushCloud: !keepClockRunning,
          nextActive: keepClockRunning,
        });
      } else if (!keepClockRunning) {
        void flushListenedToCloud();
      }
      if (!keepClockRunning) {
        sess.lastActiveMs = null;
      }
      if (markEnded) {
        sess.endedNormally = true;
      }

      const roundedSec = Math.round(sess.activeSec);
      if (roundedSec < 2 && !sess.endedNormally) return;

      const record = buildSessionEventRecord(sess);
      if (record.outcome === "meaningful" || record.outcome === "completed") {
        if (!sess.hasFlushedMeaningful) {
          void musicService.recordSoundtrackListen({
            songId: sess.song.id,
            album: sess.song.album,
            title: sess.song.title,
            durationSec: roundedSec,
          });
        }
        sess.hasFlushedMeaningful = true;
      }
      sess.hasLoggedAnything = true;
      recordListeningSessionEvent(record);
    },
    [
      buildSessionEventRecord,
      flushListenedToCloud,
      recordListeningSessionEvent,
      samplePlaybackProgress,
    ]
  );

  const startNewListeningSession = useCallback((song: Song) => {
    const prevCount = sessionTrackCountRef.current.get(song.id) || 0;
    const nextCount = prevCount + 1;
    sessionTrackCountRef.current.set(song.id, nextCount);

    const safeNonce = Math.random().toString(36).slice(2, 8);
    const id = `ev_${Date.now()}_${safeNonce}`;
    activeSessionRef.current = {
      eventId: id,
      sessionId: id,
      song,
      startedAtIso: new Date().toISOString(),
      activeSec: 0,
      lastActiveMs: null,
      endedNormally: false,
      hasFlushedMeaningful: false,
      playedInBackground: typeof document !== "undefined" ? document.hidden : false,
      repeatedInSession: nextCount,
      hasLoggedAnything: false,
    };
  }, []);

  // Track exact active listening state transitions (start/stop position tracker strictly on genuine playback)
  useEffect(() => {
    const sess = activeSessionRef.current;
    const trulyPlaying =
      isPlaying &&
      !isBuffering &&
      playbackStatus === "playing" &&
      !isPauseFadingRef.current &&
      !isSeekingRef.current;
    samplePlaybackProgress({
      allowCommit: Boolean(posTrackerRef.current?.active),
      flushLibrary: !trulyPlaying,
      flushCloud: !trulyPlaying,
      nextActive: trulyPlaying,
    });
    if (sess) {
      sess.lastActiveMs = trulyPlaying ? Date.now() : null;
    }
  }, [isBuffering, isPlaying, playbackStatus, samplePlaybackProgress]);

  // Periodic heartbeat while genuine playback runs + pagehide/visibilitychange persistence
  useEffect(() => {
    const heartbeat = window.setInterval(() => {
      const trulyPlaying =
        stateRef.current.isPlaying &&
        !stateRef.current.isBuffering &&
        playbackStatusRef.current === "playing" &&
        !isPauseFadingRef.current &&
        !isSeekingRef.current;
      if (!trulyPlaying) return;

      samplePlaybackProgress({
        allowCommit: true,
        flushLibrary: true,
        nextActive: true,
      });

      const sess = activeSessionRef.current;
      if (!sess) return;
      if (typeof document !== "undefined" && document.hidden) {
        sess.playedInBackground = true;
      }
      const dur =
        stateRef.current.duration > 0 ? stateRef.current.duration : sess.song.duration || 0;
      const evalRes = evaluateMeaningfulListen({
        durationSec: dur,
        listenedSec: Math.round(sess.activeSec),
        endedNormally: sess.endedNormally,
      });
      if (
        (evalRes.meaningful && !sess.hasFlushedMeaningful) ||
        (sess.hasFlushedMeaningful && Math.round(sess.activeSec) % 30 === 0)
      ) {
        flushActiveListeningSession(true, false);
      }
    }, 1000);

    const handleVisibilityOrExit = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) {
        const sess = activeSessionRef.current;
        if (sess && posTrackerRef.current?.active) {
          sess.playedInBackground = true;
        }
        samplePlaybackProgress({
          allowCommit: Boolean(posTrackerRef.current?.active),
          flushLibrary: true,
          flushCloud: true,
        });
        flushActiveListeningSession(true, false);
        return;
      }

      // Returning to foreground: resync UI & Media Session state from the authoritative engine
      if (stateRef.current.eqSettings.enabled && webAudioCtxRef.current?.state === "suspended") {
        void webAudioCtxRef.current.resume().catch(() => {});
      }

      const engine = activeEngineRef.current;
      if (engine === "html5") {
        const el = usingFallbackAudioRef.current ? directAudioRef.current : audioRef.current;
        if (el && el.src) {
          const liveTime = Number.isFinite(el.currentTime) && el.currentTime >= 0 ? el.currentTime : 0;
          const liveDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
          const actuallyPlaying = !el.paused && !el.ended;
          setCurrentTime(liveTime);
          if (liveDur > 0) setDuration(liveDur);
          if (!isPauseFadingRef.current) {
            setIsPlaying(actuallyPlaying);
            if (actuallyPlaying) {
              setIsBuffering(el.readyState < 3);
              setPlaybackStatus("playing");
              playbackStatusRef.current = "playing";
              samplePlaybackProgress({ allowCommit: false, resetToPos: liveTime, nextActive: true });
            } else if (!recoveryInFlightRef.current && playbackStatusRef.current === "playing") {
              setIsBuffering(false);
              setPlaybackStatus("paused");
              playbackStatusRef.current = "paused";
            }
          }
          if ("mediaSession" in navigator) {
            try {
              navigator.mediaSession.playbackState = actuallyPlaying ? "playing" : "paused";
            } catch {
              // ignore
            }
          }
          emitPlaybackClock(actuallyPlaying ? "timeupdate" : "pause", liveTime);
        }
      } else if (engine === "youtube") {
        const ytTime = youtubePlayerAdapter.getCurrentTime();
        const ytDur = youtubePlayerAdapter.getDuration();
        const ytState = youtubePlayerAdapter.getPlayerState();
        if (Number.isFinite(ytTime) && ytTime >= 0) {
          setCurrentTime(ytTime);
        }
        if (Number.isFinite(ytDur) && ytDur > 0) {
          setDuration(ytDur);
        }
        // YT.PlayerState: 1 = PLAYING, 2 = PAUSED, 3 = BUFFERING
        if (!isPauseFadingRef.current) {
          if (ytState === 1) {
            setIsPlaying(true);
            setIsBuffering(false);
            setPlaybackStatus("playing");
            playbackStatusRef.current = "playing";
          } else if (ytState === 2 && !recoveryInFlightRef.current) {
            setIsPlaying(false);
            setIsBuffering(false);
            setPlaybackStatus("paused");
            playbackStatusRef.current = "paused";
          } else if (ytState === 3) {
            setIsBuffering(true);
          }
        }
        emitPlaybackClock(ytState === 1 ? "timeupdate" : "pause", ytTime);
      }
    };
    const handlePageHide = () => {
      samplePlaybackProgress({
        allowCommit: Boolean(posTrackerRef.current?.active),
        flushLibrary: true,
        flushCloud: true,
        nextActive: false,
      });
      flushActiveListeningSession(false, false);
    };

    document.addEventListener("visibilitychange", handleVisibilityOrExit);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", handleVisibilityOrExit);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [emitPlaybackClock, flushActiveListeningSession, samplePlaybackProgress]);

  const subscribePlaybackClock = useCallback((listener: (ev: PlaybackClockEvent) => void) => {
    playbackClockListenersRef.current.add(listener);
    return () => {
      playbackClockListenersRef.current.delete(listener);
    };
  }, []);

  // Re-fetch lyrics strictly when track identity or audio version changes (never abort/wipe on minor duration ticks)
  const lyricsVersionKey = useMemo(() => {
    if (!currentTrack) return "";
    return `${currentTrack.id}|${currentTrack.youtubeVideoId || ""}|${currentTrack.playbackSource || ""}|${currentTrack.isPreviewOnly ? "prev" : "full"}`;
  }, [
    currentTrack?.id,
    currentTrack?.youtubeVideoId,
    currentTrack?.playbackSource,
    currentTrack?.isPreviewOnly,
  ]);

  useEffect(() => {
    const reqId = ++lyricsReqIdRef.current;
    // Immediately clear stale lyrics from the previous song/version to prevent cross-track bleed
    setCurrentLyrics(null);
    emitPlaybackClock("trackchange", stateRef.current.currentTime);

    if (!currentTrack) {
      setLyricsLoading(false);
      return;
    }

    const controller = new AbortController();
    setLyricsLoading(true);
    const activeDur =
      stateRef.current.duration > 0
        ? stateRef.current.duration
        : currentTrack.duration > 0
        ? currentTrack.duration
        : undefined;

    void lyricsService
      .getTrackLyrics(currentTrack, {
        signal: controller.signal,
        durationOverrideSec: activeDur,
      })
      .then((res) => {
        if (lyricsReqIdRef.current === reqId && !controller.signal.aborted) {
          setCurrentLyrics(res);
        }
      })
      .catch(() => {
        // Aborted stale request — ignore silently
      })
      .finally(() => {
        if (lyricsReqIdRef.current === reqId && !controller.signal.aborted) {
          setLyricsLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyricsVersionKey, emitPlaybackClock]);

  // Pure binary search with ZERO artificial lead offset (+0.0s)
  const activeLyricIndex = useMemo(() => {
    if (!currentLyrics?.isSynced || currentLyrics.lines.length === 0) return -1;
    return findTimelinePosition(currentLyrics.lines, currentTime).activeIndex;
  }, [currentLyrics, currentTime]);

  const providerCapabilities = useMemo<AutoMixProviderCapabilities>(() => {
    if (activeEngine === "youtube") {
      return {
        activeEngine: "youtube",
        trueCrossfadeSupported: false,
        precisionSeekSupported: true,
        audioAnalysisSupported: false,
        limitationNotice: "",
      };
    }
    if (activeEngine === "html5") {
      return {
        activeEngine: "html5",
        trueCrossfadeSupported: true,
        precisionSeekSupported: true,
        audioAnalysisSupported: streamSupportsEq,
        limitationNotice: "",
      };
    }
    return {
      activeEngine: "none",
      trueCrossfadeSupported: false,
      precisionSeekSupported: true,
      audioAnalysisSupported: false,
      limitationNotice: "",
    };
  }, [activeEngine, streamSupportsEq]);

  const stateRef = useRef({
    queue,
    currentIndex,
    currentTime,
    isShuffle,
    repeatMode,
    volume,
    isMuted,
    duration,
    isPlaying,
    isBuffering,
    eqSettings,
    autoMixEnabled,
    autoMixPlayBestSection,
    avoidTuneEnabled,
    avoidStartingEnabled,
    autoMixTransitionSec,
  });
  stateRef.current = {
    queue,
    currentIndex,
    currentTime,
    isShuffle,
    repeatMode,
    volume,
    isMuted,
    duration,
    isPlaying,
    isBuffering,
    eqSettings,
    autoMixEnabled,
    autoMixPlayBestSection,
    avoidTuneEnabled,
    avoidStartingEnabled,
    autoMixTransitionSec,
  };

  const getActiveHtml5Audio = useCallback(() => {
    return usingFallbackAudioRef.current ? directAudioRef.current : audioRef.current;
  }, []);

  // Initialize or update 5-band Web Audio BiquadFilterNode EQ on primary CORS-capable Audio element
  const syncWebAudioFilters = useCallback((settings: EqSettings) => {
    const filters = filtersRef.current;
    if (!filters.length) return;
    filters.forEach((filter, idx) => {
      const targetGain = settings.enabled ? settings.bands[idx] ?? 0 : 0;
      try {
        filter.gain.setTargetAtTime(
          targetGain,
          webAudioCtxRef.current?.currentTime || 0,
          0.02
        );
      } catch {
        filter.gain.value = targetGain;
      }
    });
  }, []);

  const ensureWebAudioGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || typeof window === "undefined") return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!webAudioCtxRef.current) {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audio);
      const filters: BiquadFilterNode[] = EQ_FREQUENCIES.map((freq, idx) => {
        const filter = ctx.createBiquadFilter();
        filter.frequency.value = freq;
        if (idx === 0) {
          filter.type = "lowshelf";
        } else if (idx === EQ_FREQUENCIES.length - 1) {
          filter.type = "highshelf";
        } else {
          filter.type = "peaking";
          filter.Q.value = 1.1;
        }
        return filter;
      });

      let prevNode: AudioNode = source;
      for (const f of filters) {
        prevNode.connect(f);
        prevNode = f;
      }
      prevNode.connect(ctx.destination);

      webAudioCtxRef.current = ctx;
      mediaSourceRef.current = source;
      filtersRef.current = filters;
      syncWebAudioFilters(stateRef.current.eqSettings);

      ctx.onstatechange = () => {
        if (
          ctx.state === "interrupted" ||
          (ctx.state === "suspended" && stateRef.current.isPlaying && stateRef.current.eqSettings.enabled)
        ) {
          void ctx.resume().catch(() => {});
        }
      };
    }

    if (webAudioCtxRef.current.state === "suspended" || (webAudioCtxRef.current.state as string) === "interrupted") {
      void webAudioCtxRef.current.resume().catch(() => {});
    }
  }, [syncWebAudioFilters]);

  const switchHtml5Pipeline = useCallback(
    (useEqPipeline: boolean) => {
      if (activeEngineRef.current !== "html5") return;
      const corsAudio = audioRef.current;
      const directAudio = directAudioRef.current;
      if (!corsAudio || !directAudio) return;

      const currentlyOnDirect = usingFallbackAudioRef.current;
      if (useEqPipeline && !currentlyOnDirect) return;
      if (!useEqPipeline && currentlyOnDirect) return;

      const fromEl = currentlyOnDirect ? directAudio : corsAudio;
      const toEl = useEqPipeline ? corsAudio : directAudio;
      const src = fromEl.currentSrc || fromEl.src;
      if (!src) return;

      const wasPlaying = !fromEl.paused && !fromEl.ended;
      const resumeTime = Number.isFinite(fromEl.currentTime) ? fromEl.currentTime : 0;
      const targetVol = stateRef.current.isMuted ? 0 : stateRef.current.volume;

      if (useEqPipeline) {
        ensureWebAudioGraph();
      }

      fromEl.pause();
      usingFallbackAudioRef.current = !useEqPipeline;
      toEl.volume = targetVol;
      if (toEl.src !== src) {
        toEl.src = src;
        toEl.load();
      }
      const applyPos = () => {
        try {
          if (resumeTime > 0.25) toEl.currentTime = resumeTime;
        } catch {
          // ignore seek race
        }
      };
      if (toEl.readyState >= 1) {
        applyPos();
      } else {
        toEl.addEventListener("loadedmetadata", applyPos, { once: true });
      }
      if (wasPlaying) {
        void toEl.play().catch((err) => {
          if (useEqPipeline && !isAutoplayBlockedError(err)) {
            // Fall back transparently to direct native audio pipeline if CORS fails
            usingFallbackAudioRef.current = true;
            setStreamSupportsEq(false);
            directAudio.src = src;
            directAudio.volume = targetVol;
            if (resumeTime > 0.25) {
              directAudio.addEventListener(
                "loadedmetadata",
                () => {
                  try {
                    directAudio.currentTime = resumeTime;
                  } catch {
                    // ignore
                  }
                },
                { once: true }
              );
            }
            void directAudio.play().catch(() => {});
          }
        });
      }
    },
    [ensureWebAudioGraph]
  );

  useEffect(() => {
    localStorage.setItem(EQ_KEY, JSON.stringify(eqSettings));
    syncWebAudioFilters(eqSettings);
    if (eqSettings.enabled) {
      if (activeEngineRef.current === "html5" && streamSupportsEq) {
        switchHtml5Pipeline(true);
      }
    } else if (activeEngineRef.current === "html5" && !usingFallbackAudioRef.current) {
      // Return to native HTML5 pipeline without AudioContext for reliable mobile background audio
      switchHtml5Pipeline(false);
    }
  }, [eqSettings, streamSupportsEq, switchHtml5Pipeline, syncWebAudioFilters]);

  // Persist playback queue, current index & timestamp cleanly across reloads/navigation
  const persistStateNow = useCallback((timeOverride?: number) => {
    const s = stateRef.current;
    try {
      if (s.queue.length === 0 || s.currentIndex < 0) {
        localStorage.removeItem(PLAYER_STATE_KEY);
        return;
      }
      const payload: PersistedPlayerState = {
        queue: s.queue.slice(0, 50),
        currentIndex: Math.min(s.currentIndex, Math.min(s.queue.length, 50) - 1),
        currentTime: timeOverride !== undefined ? timeOverride : s.currentTime,
        isShuffle: s.isShuffle,
        repeatMode: s.repeatMode,
      };
      localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  useEffect(() => {
    persistStateNow();
  }, [queue, currentIndex, isShuffle, repeatMode, isPlaying, persistStateNow]);

  useEffect(() => {
    const now = Date.now();
    if (now - lastPersistTsRef.current >= 2000) {
      lastPersistTsRef.current = now;
      persistStateNow(currentTime);
    }
  }, [currentTime, persistStateNow]);

  const fadeToVolume = useCallback(
    (target: number, durationMs = 240) => {
      const audio = getActiveHtml5Audio();
      if (!audio) return;
      if (fadeTimerRef.current) {
        window.clearInterval(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      // Avoid timer-based volume ramps in background tabs (mobile browsers throttle setInterval).
      if ((typeof document !== "undefined" && document.hidden) || durationMs <= 0) {
        audio.volume = Math.max(0, Math.min(1, target));
        return;
      }
      const start = audio.volume;
      const steps = 10;
      const stepMs = durationMs / steps;
      let count = 0;
      fadeTimerRef.current = window.setInterval(() => {
        count += 1;
        const ratio = count / steps;
        audio.volume = Math.max(0, Math.min(1, start + (target - start) * ratio));
        if (count >= steps && fadeTimerRef.current) {
          window.clearInterval(fadeTimerRef.current);
          fadeTimerRef.current = null;
        }
      }, stepMs);
    },
    [getActiveHtml5Audio]
  );

  const clearPauseFade = useCallback(
    (restoreOutputVolume = true) => {
      if (pauseFadeTimerRef.current !== null) {
        window.clearInterval(pauseFadeTimerRef.current);
        pauseFadeTimerRef.current = null;
      }
      isPauseFadingRef.current = false;
      pauseFadeCurrentRatioRef.current = 1;
      pauseFadeLastYtIntRef.current = -1;
      if (restoreOutputVolume) {
        const target = stateRef.current.isMuted ? 0 : stateRef.current.volume;
        const audio = getActiveHtml5Audio();
        if (audio) audio.volume = target;
        youtubePlayerAdapter.restoreAudioSettings();
      }
    },
    [getActiveHtml5Audio]
  );

  const clearResumeFade = useCallback(() => {
    if (resumeFadeTimerRef.current !== null) {
      window.clearInterval(resumeFadeTimerRef.current);
      resumeFadeTimerRef.current = null;
    }
  }, []);

  const rampOutputVolumeToTarget = useCallback(
    (startRatio: number, durationMs = 220) => {
      clearResumeFade();
      const clampedStart = Math.max(0, Math.min(1, startRatio));
      const startTime = performance.now();
      let lastYtInt = -1;
      resumeFadeTimerRef.current = window.setInterval(() => {
        const elapsed = performance.now() - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        const ratio = clampedStart + (1 - clampedStart) * progress;
        const baseVol = stateRef.current.isMuted ? 0 : stateRef.current.volume;
        const outVol = Math.max(0, Math.min(1, baseVol * ratio));

        if (activeEngineRef.current === "youtube") {
          const ytInt = Math.round(outVol * 100);
          if (ytInt !== lastYtInt) {
            lastYtInt = ytInt;
            youtubePlayerAdapter.setRawOutputVolume(outVol);
          }
        } else {
          const audio = getActiveHtml5Audio();
          if (audio) audio.volume = outVol;
        }

        if (progress >= 1) {
          clearResumeFade();
          if (activeEngineRef.current === "youtube") {
            youtubePlayerAdapter.restoreAudioSettings();
          } else {
            const audio = getActiveHtml5Audio();
            if (audio) audio.volume = baseVol;
          }
        }
      }, 24);
    },
    [clearResumeFade, getActiveHtml5Audio]
  );

  const smoothPauseWithFade = useCallback(() => {
    const engine = activeEngineRef.current;
    const audio = getActiveHtml5Audio();

    if (engine === "none") return;
    // Halt any overlapping crossfade Deck B immediately so pausing never leaves a second stream playing
    if (crossfadeDeckBRef.current) {
      try {
        crossfadeDeckBRef.current.pause();
        crossfadeDeckBRef.current.volume = 0;
      } catch {
        // ignore
      }
      crossfadeDeckBRef.current = null;
      crossfadeTrackIdRef.current = null;
      setIsTransitionFading(false);
      setTransitionStage("idle");
      setTransitionProgress(0);
    }
    samplePlaybackProgress({
      allowCommit: true,
      flushLibrary: true,
      flushCloud: true,
      nextActive: false,
    });
    if (engine === "html5" && (!audio || audio.paused)) {
      clearPauseFade(true);
      setIsPlaying(false);
      if (!recoveryInFlightRef.current) setPlaybackStatus("paused");
      return;
    }
    // Already fading down to pause — let it finish smoothly
    if (isPauseFadingRef.current) return;

    clearResumeFade();
    if (fadeTimerRef.current) {
      window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }

    const baseVol = stateRef.current.isMuted ? 0 : stateRef.current.volume;
    if (baseVol <= 0.01) {
      clearPauseFade(true);
      if (engine === "youtube") {
        youtubePlayerAdapter.pause();
      } else if (audio) {
        audio.pause();
      }
      setIsPlaying(false);
      if (!recoveryInFlightRef.current) setPlaybackStatus("paused");
      return;
    }

    // Update UI immediately so Play icon responds instantaneously while audio fades over 1 second
    isPauseFadingRef.current = true;
    pauseFadeCurrentRatioRef.current = 1;
    pauseFadeLastYtIntRef.current = Math.round(baseVol * 100);
    setIsPlaying(false);
    if (!recoveryInFlightRef.current) {
      setPlaybackStatus("paused");
    }

    const FADE_OUT_MS = 1000;
    const startTime = performance.now();

    pauseFadeTimerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - startTime;
      const progress = Math.min(1, elapsed / FADE_OUT_MS);
      // Smooth perceptual curve (natural decay to silence over 1 second)
      const gain = Math.pow(1 - progress, 1.8);
      pauseFadeCurrentRatioRef.current = gain;

      const liveBase = stateRef.current.isMuted ? 0 : stateRef.current.volume;
      const outVol = Math.max(0, Math.min(1, liveBase * gain));

      if (activeEngineRef.current === "youtube") {
        const ytInt = Math.round(outVol * 100);
        if (ytInt !== pauseFadeLastYtIntRef.current) {
          pauseFadeLastYtIntRef.current = ytInt;
          youtubePlayerAdapter.setRawOutputVolume(outVol);
        }
      } else {
        const activeAudio = getActiveHtml5Audio();
        if (activeAudio) {
          activeAudio.volume = outVol;
        }
      }

      if (progress >= 1) {
        if (pauseFadeTimerRef.current !== null) {
          window.clearInterval(pauseFadeTimerRef.current);
          pauseFadeTimerRef.current = null;
        }
        isPauseFadingRef.current = false;
        pauseFadeCurrentRatioRef.current = 1;
        pauseFadeLastYtIntRef.current = -1;

        if (activeEngineRef.current === "youtube") {
          youtubePlayerAdapter.pause();
        } else {
          const activeAudio = getActiveHtml5Audio();
          if (activeAudio) {
            activeAudio.pause();
            activeAudio.volume = stateRef.current.isMuted ? 0 : stateRef.current.volume;
          }
        }
      }
    }, 32);
  }, [clearPauseFade, clearResumeFade, getActiveHtml5Audio, samplePlaybackProgress]);

  const cleanupCrossfadeDeckB = useCallback(() => {
    const deckB = crossfadeDeckBRef.current;
    if (deckB) {
      try {
        deckB.pause();
        deckB.volume = 0;
      } catch {
        // ignore cleanup error
      }
      crossfadeDeckBRef.current = null;
    }
    crossfadeTrackIdRef.current = null;
  }, []);

  const stopAllEngines = useCallback(() => {
    if (fadeTimerRef.current) {
      window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (tailFadeIntervalRef.current) {
      window.clearInterval(tailFadeIntervalRef.current);
      tailFadeIntervalRef.current = null;
    }
    cleanupCrossfadeDeckB();
    clearResumeFade();
    clearPauseFade(true);
    try {
      audioRef.current?.pause();
    } catch {
      // ignore
    }
    try {
      directAudioRef.current?.pause();
    } catch {
      // ignore
    }
    youtubePlayerAdapter.stop();
  }, [cleanupCrossfadeDeckB, clearPauseFade, clearResumeFade]);

  const startHtml5FullStream = useCallback(
    (song: Song, streamUrl: string, reqId: number, startSeconds = 0, isPrewarmed = false) => {
      const corsAudio = audioRef.current;
      const directAudio = directAudioRef.current;
      if (!corsAudio || !directAudio || reqId !== playRequestIdRef.current) return;

      youtubePlayerAdapter.stop();
      // Only route HTML5 audio through Web Audio AudioContext when the user actively enables EQ.
      // When EQ is disabled, use directAudio (native browser media pipeline) for reliable Android Chrome background playback.
      const useEqPipeline = stateRef.current.eqSettings.enabled;
      const canUseEq = !song.isPreviewOnly && song.playbackSource === "jamendo_stream";
      if (useEqPipeline && canUseEq) {
        directAudio.pause();
        ensureWebAudioGraph();
      } else {
        corsAudio.pause();
      }

      usingFallbackAudioRef.current = !(useEqPipeline && canUseEq);
      setStreamSupportsEq(canUseEq);
      setActiveEngine("html5");
      setDuration(song.duration > 0 ? song.duration : song.isPreviewOnly ? 30 : 0);
      if (!isPrewarmed) {
        setIsBuffering(true);
        setPlaybackStatus("loading");
      }

      const targetVol = stateRef.current.isMuted ? 0 : stateRef.current.volume;
      const isHidden = typeof document !== "undefined" && document.hidden;
      expectedStartSecRef.current = startSeconds;

      const beginPlay = (el: HTMLAudioElement, supportsEq: boolean) => {
        usingFallbackAudioRef.current = el === directAudio;
        setStreamSupportsEq(supportsEq);
        if (el.src !== streamUrl) {
          el.src = streamUrl;
          el.load();
        } else if (el.readyState === 0) {
          el.load();
        }
        el.volume = isHidden ? targetVol : 0;

        const verifySeekAtStart = () => {
          if (startSeconds <= 0.5) return;
          try {
            if (Math.abs((el.currentTime || 0) - startSeconds) > 1.4) {
              isSeekingRef.current = true;
              el.currentTime = startSeconds;
            }
          } catch {
            // ignore pre-seek failure until metadata loads
          }
        };

        if (startSeconds > 0.5) {
          if (el.readyState >= 1) {
            verifySeekAtStart();
          } else {
            el.addEventListener("loadedmetadata", verifySeekAtStart, { once: true });
          }
        }

        el.play()
          .then(() => {
            if (reqId !== playRequestIdRef.current) return;
            verifySeekAtStart();
            if (isHidden) {
              isSeekingRef.current = false;
              hasEnteredCoreWindowRef.current = true;
              el.volume = targetVol;
            } else if (startSeconds > 0.5 && Math.abs((el.currentTime || 0) - startSeconds) > 1.6) {
              el.addEventListener(
                "seeked",
                () => {
                  if (reqId !== playRequestIdRef.current) return;
                  isSeekingRef.current = false;
                  hasEnteredCoreWindowRef.current = true;
                  fadeToVolume(targetVol, 120);
                },
                { once: true }
              );
            } else {
              isSeekingRef.current = false;
              hasEnteredCoreWindowRef.current = true;
              fadeToVolume(targetVol, isPrewarmed ? 110 : 170);
            }
            setIsPlaying(true);
            setIsBuffering(false);
            setPlaybackStatus("playing");
            recordPlayed(song);
            if (canUseEq && !isHidden) {
              void analyzeDirectAudioStream(song.id, streamUrl).then((measurement) => {
                if (!measurement) return;
                void aiDjService.saveTrackAudioAnalysis(measurement);
                setQueue((prev) =>
                  prev.map((qItem) =>
                    qItem.id === song.id
                      ? {
                          ...qItem,
                          bpm: measurement.measuredBpm || qItem.bpm,
                          estimatedTempoBpm: measurement.measuredBpm || qItem.estimatedTempoBpm,
                          bpmSource: measurement.measuredBpm ? "verified_audio" : qItem.bpmSource,
                          energyScore: measurement.energyScore,
                          danceabilityScore: measurement.danceabilityScore,
                          waveformPeaks: measurement.waveformPeaks || qItem.waveformPeaks,
                          vocalActivityCurve:
                            measurement.vocalActivityCurve || qItem.vocalActivityCurve,
                          beatGridSec: measurement.beatGridSec || qItem.beatGridSec,
                        }
                      : qItem
                  )
                );
              });
            }
          })
          .catch((err: unknown) => {
            if (reqId !== playRequestIdRef.current) return;
            // Respect browser autoplay policies instead of triggering broken-stream recovery loops
            if (isAutoplayBlockedError(err)) {
              el.volume = targetVol;
              setIsPlaying(false);
              setIsBuffering(false);
              setPlaybackStatus("paused");
              showToast("Tap Play to resume audio playback.", "default");
              return;
            }
            // If CORS audio failed before playback started, transparently retry on non-CORS direct element
            if (el === corsAudio) {
              corsAudio.pause();
              corsAudio.removeAttribute("src");
              beginPlay(directAudio, false);
              return;
            }
            // Trigger backend fallback recovery if HTML5 stream URL is dead or expired
            if (recoverRuntimeRef.current) {
              void recoverRuntimeRef.current("Audio stream failed to start", {
                audioUrl: streamUrl,
              });
              return;
            }
            setIsPlaying(false);
            setIsBuffering(false);
            setPlaybackStatus("failed");
            showToast("Audio unavailable for this track.", "error");
          });
      };

      if (useEqPipeline && canUseEq) {
        beginPlay(corsAudio, true);
      } else {
        beginPlay(directAudio, canUseEq);
      }
    },
    [ensureWebAudioGraph, fadeToVolume, recordPlayed, setActiveEngine, showToast]
  );

  const startYouTubeFullStream = useCallback(
    async (song: Song, videoId: string, reqId: number, startSeconds = 0) => {
      if (reqId !== playRequestIdRef.current) return;
      const prewarmed = youtubePlayerAdapter.isPrewarmedFor(videoId);
      audioRef.current?.pause();
      directAudioRef.current?.pause();
      setStreamSupportsEq(false);
      setActiveEngine("youtube");
      setDuration(song.duration > 0 ? song.duration : 0);
      if (!prewarmed) {
        setIsBuffering(true);
        setPlaybackStatus("loading");
      }
      youtubePlayerAdapter.setVolume(stateRef.current.volume);
      youtubePlayerAdapter.setMuted(stateRef.current.isMuted);

      try {
        await youtubePlayerAdapter.loadAndPlay(videoId, startSeconds);
        if (reqId !== playRequestIdRef.current) return;
        recordPlayed(song);
      } catch {
        if (reqId !== playRequestIdRef.current) return;
        if (recoverRuntimeRef.current) {
          void recoverRuntimeRef.current("Video playback could not start", { videoId });
          return;
        }
        setIsBuffering(false);
        setIsPlaying(false);
        setPlaybackStatus("failed");
        showToast("Audio unavailable for this track.", "error");
      }
    },
    [recordPlayed, setActiveEngine, showToast]
  );

  const applyResolvedPlayback = useCallback(
    async (song: Song, resolved: ResolvedPlaybackResponse, reqId: number, startSeconds = 0) => {
      if (reqId !== playRequestIdRef.current) return;

      if (
        resolved.fullPlaybackAvailable &&
        resolved.playbackSource === "jamendo_stream" &&
        resolved.audioUrl
      ) {
        const enriched: Song = {
          ...song,
          provider: "jamendo",
          providerLabel: "Jamendo",
          providerTrackId: resolved.providerTrackId,
          duration: resolved.durationSec || song.duration,
          durationMs: (resolved.durationSec || song.duration) * 1000,
          audioUrl: resolved.audioUrl,
          playbackType: "full",
          isPreviewOnly: false,
          playbackSource: "jamendo_stream",
          playbackAvailability: "full_available",
          verificationStatus: resolved.verificationStatus,
          verifiedAt: resolved.verifiedAt,
          fullPlaybackAvailable: true,
          externalUrl: resolved.externalUrl || song.externalUrl,
        };
        setQueue((prev) => prev.map((item) => (item.id === song.id ? enriched : item)));
        const finalStart = stateRef.current.autoMixEnabled
          ? resolveCoreMixWindow(enriched, enriched.duration).startSec
          : startSeconds;
        expectedStartSecRef.current = finalStart;
        startHtml5FullStream(enriched, resolved.audioUrl, reqId, finalStart);
        return;
      }

      if (
        resolved.fullPlaybackAvailable &&
        resolved.playbackSource === "youtube_iframe" &&
        resolved.youtubeVideoId
      ) {
        const enriched: Song = {
          ...song,
          provider: "youtube",
          providerLabel: "YouTube IFrame",
          providerTrackId: resolved.providerTrackId,
          youtubeVideoId: resolved.youtubeVideoId,
          fallbackYoutubeVideoIds: resolved.fallbackYoutubeVideoIds,
          duration: resolved.durationSec || song.duration,
          durationMs: (resolved.durationSec || song.duration) * 1000,
          audioUrl: song.audioUrl || "",
          playbackType: "full",
          isPreviewOnly: false,
          playbackSource: "youtube_iframe",
          playbackAvailability: "full_available",
          verificationStatus: resolved.verificationStatus,
          verifiedAt: resolved.verifiedAt,
          matchScore: resolved.matchScore,
          fullPlaybackAvailable: true,
          externalUrl: resolved.externalUrl || song.externalUrl,
        };
        setQueue((prev) => prev.map((item) => (item.id === song.id ? enriched : item)));
        const finalStart = stateRef.current.autoMixEnabled
          ? resolveCoreMixWindow(enriched, enriched.duration).startSec
          : startSeconds;
        expectedStartSecRef.current = finalStart;
        await startYouTubeFullStream(enriched, resolved.youtubeVideoId, reqId, finalStart);
        return;
      }

      const previewStream = resolved.verifiedPreviewUrl || resolved.audioUrl;
      if (resolved.playbackType === "preview" && previewStream) {
        const previewSec = resolved.previewDurationSec || 30;
        const previewSong: Song = {
          ...song,
          provider: resolved.provider || song.provider || "itunes",
          providerLabel:
            song.providerLabel || (resolved.provider === "itunes" ? "iTunes" : song.providerLabel),
          duration: previewSec,
          durationMs: previewSec * 1000,
          audioUrl: previewStream,
          youtubeVideoId: undefined,
          playbackType: "preview",
          isPreviewOnly: true,
          playbackSource: "itunes_preview",
          playbackAvailability: "preview_only",
          verificationStatus: resolved.verificationStatus,
          verifiedAt: resolved.verifiedAt,
          fullPlaybackAvailable: false,
          externalUrl: resolved.externalUrl || song.externalUrl,
        };
        setQueue((prev) => prev.map((item) => (item.id === song.id ? previewSong : item)));
        const previewStart = stateRef.current.autoMixEnabled ? 0 : Math.min(startSeconds, 24);
        expectedStartSecRef.current = previewStart;
        startHtml5FullStream(previewSong, previewStream, reqId, previewStart);
        return;
      }

      const unavailableSong: Song = {
        ...song,
        audioUrl: "",
        youtubeVideoId: undefined,
        playbackType: "unavailable",
        isPreviewOnly: false,
        playbackSource: "unavailable",
        playbackAvailability: "unavailable",
        verificationStatus: "unavailable",
        fullPlaybackAvailable: false,
        reason: resolved.reason,
      };
      setQueue((prev) => prev.map((item) => (item.id === song.id ? unavailableSong : item)));
      setActiveEngine("none");
      setIsBuffering(false);
      setIsPlaying(false);
      setPlaybackStatus("failed");
      showToast(resolved.reason || `Audio unavailable for "${song.title}".`, "error");
      openTrackInfo(unavailableSong);
    },
    [setActiveEngine, showToast, startHtml5FullStream, startYouTubeFullStream]
  );

  const recoverRuntimeRef = useRef<
    ((reason: string, failed: { videoId?: string; audioUrl?: string }) => Promise<void>) | null
  >(null);

  const recoverRuntimePlaybackFailure = useCallback(
    async (reason: string, failed: { videoId?: string; audioUrl?: string }) => {
      const s = stateRef.current;
      const song = s.queue[s.currentIndex];
      if (!song) {
        setIsBuffering(false);
        setIsPlaying(false);
        setPlaybackStatus("failed");
        return;
      }
      if (recoveryInFlightRef.current === song.id) return;

      const attempts = recoveryCountRef.current.get(song.id) || 0;
      const vidSet = failedYoutubeIdsRef.current.get(song.id) || new Set<string>();
      const urlSet = failedAudioUrlsRef.current.get(song.id) || new Set<string>();
      if (failed.videoId) vidSet.add(failed.videoId);
      if (failed.audioUrl) urlSet.add(failed.audioUrl);
      failedYoutubeIdsRef.current.set(song.id, vidSet);
      failedAudioUrlsRef.current.set(song.id, urlSet);

      const failUnavailable = () => {
        setActiveEngine("none");
        setIsBuffering(false);
        setIsPlaying(false);
        setPlaybackStatus("failed");
        setQueue((prev) =>
          prev.map((item) =>
            item.id === song.id
              ? {
                  ...item,
                  playbackType: "unavailable",
                  playbackAvailability: "unavailable",
                  playbackSource: "unavailable",
                  fullPlaybackAvailable: false,
                  isPreviewOnly: false,
                }
              : item
          )
        );
        showToast(`Audio unavailable for "${song.title}".`, "error");
      };

      if (attempts >= 4) {
        failUnavailable();
        return;
      }

      recoveryCountRef.current.set(song.id, attempts + 1);
      recoveryInFlightRef.current = song.id;
      const reqId = playRequestIdRef.current;
      const resumeSec =
        activeEngineRef.current === "youtube"
          ? youtubePlayerAdapter.getCurrentTime()
          : getActiveHtml5Audio()?.currentTime ?? s.currentTime;

      try {
        setIsBuffering(true);
        setPlaybackStatus("loading");

        // Fast-path: try any unused pre-verified fallback YouTube candidate immediately
        const nextFallbackId = (song.fallbackYoutubeVideoIds || []).find(
          (id) => Boolean(id) && !vidSet.has(id)
        );
        if (nextFallbackId) {
          void musicService
            .reportPlaybackFailure(song.id, {
              failedVideoId: failed.videoId,
              reason,
              excludeVideoIds: Array.from(vidSet),
            })
            .catch(() => {});

          const remaining = (song.fallbackYoutubeVideoIds || []).filter(
            (id) => id !== nextFallbackId && !vidSet.has(id)
          );
          const promoted: Song = {
            ...song,
            youtubeVideoId: nextFallbackId,
            fallbackYoutubeVideoIds: remaining,
          };
          setQueue((prev) => prev.map((item) => (item.id === song.id ? promoted : item)));
          await startYouTubeFullStream(
            promoted,
            nextFallbackId,
            reqId,
            resumeSec > 2 ? resumeSec : 0
          );
          return;
        }

        const res = await musicService.reportPlaybackFailure(song.id, {
          failedVideoId: failed.videoId,
          failedAudioUrl: failed.audioUrl,
          reason,
          excludeVideoIds: Array.from(vidSet),
          excludeAudioUrls: Array.from(urlSet),
        });
        if (reqId !== playRequestIdRef.current) return;
        await applyResolvedPlayback(
          song,
          res.playback,
          reqId,
          resumeSec > 2 ? resumeSec : 0
        );
      } catch {
        if (reqId === playRequestIdRef.current) {
          failUnavailable();
        }
      } finally {
        if (recoveryInFlightRef.current === song.id) {
          recoveryInFlightRef.current = null;
        }
      }
    },
    [
      applyResolvedPlayback,
      getActiveHtml5Audio,
      setActiveEngine,
      showToast,
      startYouTubeFullStream,
    ]
  );
  recoverRuntimeRef.current = recoverRuntimePlaybackFailure;

  const loadAndPlayIndex = useCallback(
    async (list: Song[], idx: number, startSeconds = 0) => {
      const song = list[idx];
      if (!song) return;

      samplePlaybackProgress({
        allowCommit: true,
        flushLibrary: true,
        flushCloud: true,
        nextActive: false,
      });
      flushActiveListeningSession(false, false);
      posTrackerRef.current = null;
      startNewListeningSession(song);

      const reqId = ++playRequestIdRef.current;
      recoveryCountRef.current.set(song.id, 0);
      recoveryInFlightRef.current = null;
      cacheCoreMixAnalysis(song);
      expectedStartSecRef.current = startSeconds;
      hasEnteredCoreWindowRef.current = startSeconds <= 1.5;
      autoMixTriggeredIdRef.current = null;
      autoMixTriggeredReqRef.current = null;
      hasEnteredCoreWindowRef.current = true;
      autoMixTriggeredReqRef.current = null;
      const excludedVideos = Array.from(failedYoutubeIdsRef.current.get(song.id) || []);
      const excludedAudios = Array.from(failedAudioUrlsRef.current.get(song.id) || []);

      const isYoutubePrewarmed = Boolean(
        song.youtubeVideoId &&
          !excludedVideos.includes(song.youtubeVideoId) &&
          youtubePlayerAdapter.isPrewarmedFor(song.youtubeVideoId)
      );
      const isHtml5Prewarmed = Boolean(
        song.audioUrl &&
          !excludedAudios.includes(song.audioUrl) &&
          prewarmedHtml5UrlRef.current === song.audioUrl &&
          (prewarmedHtml5AudioRef.current?.readyState ?? 0) >= 2
      );

      // Only stop HTML5 immediately if we aren't handing straight off between YouTube decks;
      // YouTube-to-YouTube transitions hand off directly inside youtubePlayerAdapter for 0ms gap.
      if (!song.youtubeVideoId || excludedVideos.includes(song.youtubeVideoId)) {
        stopAllEngines();
      } else {
        if (fadeTimerRef.current) {
          window.clearInterval(fadeTimerRef.current);
          fadeTimerRef.current = null;
        }
        audioRef.current?.pause();
        directAudioRef.current?.pause();
      }

      stateRef.current.queue = list;
      stateRef.current.currentIndex = idx;
      setQueue(list);
      setCurrentIndex(idx);
      setCurrentTime(startSeconds);
      setDuration(song.duration > 0 ? song.duration : 0);
      if (!isYoutubePrewarmed && !isHtml5Prewarmed) {
        setIsPlaying(false);
        setIsBuffering(true);
        setPlaybackStatus("loading");
      }

      // 1. Direct verified full-length HTML5 stream (Jamendo CC)
      if (
        song.provider === "jamendo" &&
        song.playbackType === "full" &&
        song.fullPlaybackAvailable &&
        song.audioUrl &&
        !excludedAudios.includes(song.audioUrl)
      ) {
        startHtml5FullStream(song, song.audioUrl, reqId, startSeconds, isHtml5Prewarmed);
        return;
      }

      // 2. Direct verified official YouTube IFrame video ID attached to track
      if (song.youtubeVideoId && !excludedVideos.includes(song.youtubeVideoId)) {
        await startYouTubeFullStream(song, song.youtubeVideoId, reqId, startSeconds);
        return;
      }

      // 3. Otherwise resolve & verify playback via backend (Jamendo > YouTube > Verified 30s preview > Unavailable)
      try {
        const resolved = await musicService.resolvePlayback(song.id, {
          excludeVideoIds: excludedVideos,
          excludeAudioUrls: excludedAudios,
        });
        await applyResolvedPlayback(song, resolved, reqId, startSeconds);
      } catch {
        if (reqId !== playRequestIdRef.current) return;
        setActiveEngine("none");
        setIsBuffering(false);
        setIsPlaying(false);
        setPlaybackStatus("failed");
        showToast(`Audio unavailable for "${song.title}".`, "error");
        openTrackInfo({
          ...song,
          playbackType: "unavailable",
          playbackAvailability: "unavailable",
          verificationStatus: "unavailable",
          fullPlaybackAvailable: false,
        });
      }
    },
    [
      applyResolvedPlayback,
      flushActiveListeningSession,
      samplePlaybackProgress,
      setActiveEngine,
      showToast,
      startHtml5FullStream,
      startNewListeningSession,
      startYouTubeFullStream,
      stopAllEngines,
    ]
  );

  const nextTrack = useCallback(
    (force?: boolean | unknown) => {
      const forceAdvance = force === true;
      const {
        queue: q,
        currentIndex: idx,
        isShuffle: shuffle,
        repeatMode: repeat,
        autoMixEnabled: isAutoMix,
      } = stateRef.current;
      if (q.length === 0) return;

      const getEntryStartSec = (candidate?: Song) => {
        if (isAutoMix && candidate) {
          return resolveCoreMixWindow(candidate, candidate.duration).startSec;
        }
        return 0;
      };

      if (repeat === "one" && !forceAdvance) {
        clearResumeFade();
        clearPauseFade(true);
        const repeatStart = getEntryStartSec(q[idx]);
        expectedStartSecRef.current = repeatStart;
        hasEnteredCoreWindowRef.current = repeatStart <= 1.5;
        autoMixTriggeredIdRef.current = null;
        autoMixTriggeredReqRef.current = null;
        samplePlaybackProgress({
          allowCommit: true,
          flushLibrary: true,
          flushCloud: true,
        });
        flushActiveListeningSession(false, true);
        startNewListeningSession(q[idx]);
        samplePlaybackProgress({
          allowCommit: false,
          resetToPos: repeatStart,
          nextActive: true,
        });
        if (activeEngineRef.current === "youtube") {
          youtubePlayerAdapter.seekTo(repeatStart);
          youtubePlayerAdapter.play();
        } else {
          const audio = getActiveHtml5Audio();
          if (audio) {
            audio.currentTime = repeatStart;
            audio.play().catch(() => {});
          } else {
            void loadAndPlayIndex(q, idx, repeatStart);
          }
        }
        setCurrentTime(repeatStart);
        return;
      }

      if (shuffle && q.length > 1) {
        let nextIdx = idx;
        while (nextIdx === idx) {
          nextIdx = Math.floor(Math.random() * q.length);
        }
        void loadAndPlayIndex(q, nextIdx, getEntryStartSec(q[nextIdx]));
        return;
      }

      if (idx + 1 < q.length) {
        void loadAndPlayIndex(q, idx + 1, getEntryStartSec(q[idx + 1]));
      } else if (repeat === "all") {
        void loadAndPlayIndex(q, 0, getEntryStartSec(q[0]));
      } else {
        const endResetPos = isAutoMix ? getEntryStartSec(q[idx]) : 0;
        samplePlaybackProgress({
          allowCommit: true,
          flushLibrary: true,
          flushCloud: true,
          nextActive: false,
        });
        flushActiveListeningSession(false, true);
        setIsPlaying(false);
        setPlaybackStatus("paused");
        setIsTransitionFading(false);
        setTransitionProgress(0);
        setTransitionStage("idle");
        if (activeEngineRef.current === "youtube") {
          youtubePlayerAdapter.pause();
          youtubePlayerAdapter.seekTo(endResetPos);
        } else {
          const audio = getActiveHtml5Audio();
          if (audio) {
            audio.pause();
            audio.currentTime = endResetPos;
          }
        }
        samplePlaybackProgress({
          allowCommit: false,
          resetToPos: endResetPos,
          nextActive: false,
        });
        setCurrentTime(endResetPos);
      }
    },
    [
      clearPauseFade,
      clearResumeFade,
      flushActiveListeningSession,
      getActiveHtml5Audio,
      loadAndPlayIndex,
      samplePlaybackProgress,
      startNewListeningSession,
    ]
  );

  const prevTrack = useCallback(
    (force?: boolean | unknown) => {
      const forcePrev = force === true;
      const { queue: q, currentIndex: idx, repeatMode: repeat, autoMixEnabled: isAutoMix } =
        stateRef.current;
      const activeSong = q[idx];
      const coreInSec =
        isAutoMix && activeSong ? resolveCoreMixWindow(activeSong, activeSong.duration).startSec : 0;

      const currTime =
        activeEngineRef.current === "youtube"
          ? youtubePlayerAdapter.getCurrentTime()
          : getActiveHtml5Audio()?.currentTime ?? stateRef.current.currentTime;

      if (!forcePrev && currTime > coreInSec + 3) {
        samplePlaybackProgress({
          allowCommit: true,
          flushLibrary: true,
          overridePos: currTime,
          resetToPos: coreInSec,
        });
        if (activeEngineRef.current === "youtube") {
          youtubePlayerAdapter.seekTo(coreInSec);
        } else {
          const audio = getActiveHtml5Audio();
          if (audio) audio.currentTime = coreInSec;
        }
        setCurrentTime(coreInSec);
        return;
      }
      if (q.length === 0) return;
      const getPrevStart = (candidate?: Song) =>
        isAutoMix && candidate ? resolveCoreMixWindow(candidate, candidate.duration).startSec : 0;
      if (idx > 0) {
        void loadAndPlayIndex(q, idx - 1, getPrevStart(q[idx - 1]));
      } else if (!forcePrev || repeat === "all") {
        if (q.length > 1) {
          void loadAndPlayIndex(q, q.length - 1, getPrevStart(q[q.length - 1]));
        }
      }
    },
    [getActiveHtml5Audio, loadAndPlayIndex, samplePlaybackProgress]
  );

  // Bind persistent app-level DOM <audio> elements + official YouTube IFrame Player Adapter once
  useEffect(() => {
    const corsAudio = audioRef.current;
    const directAudio = directAudioRef.current;
    if (!corsAudio || !directAudio) return;

    corsAudio.crossOrigin = "anonymous";
    corsAudio.preload = "auto";
    directAudio.preload = "auto";

    const makeHandlers = (isFallbackEl: boolean) => ({
      handleTime: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          const t = el.currentTime || 0;
          setCurrentTime(t);
          if (
            !isSeekingRef.current &&
            !isPauseFadingRef.current &&
            playbackStatusRef.current === "playing" &&
            !el.paused
          ) {
            samplePlaybackProgress({ allowCommit: true, overridePos: t });
            coreMixMonitorRef.current?.(
              t,
              Number.isFinite(el.duration) && el.duration > 0 ? el.duration : undefined
            );
          }
          emitPlaybackClock("timeupdate", t);
        }
      },
      handleSeeking: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          isSeekingRef.current = true;
          const t = el.currentTime || 0;
          samplePlaybackProgress({ allowCommit: false, resetToPos: t, nextActive: false });
          setCurrentTime(t);
          emitPlaybackClock("seeking", t);
        }
      },
      handleSeeked: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          isSeekingRef.current = false;
          const t = el.currentTime || 0;
          if (expectedStartSecRef.current > 0.5 && t >= expectedStartSecRef.current - 1.5) {
            hasEnteredCoreWindowRef.current = true;
          }
          samplePlaybackProgress({
            allowCommit: false,
            resetToPos: t,
            nextActive: !el.paused && playbackStatusRef.current === "playing" && !isPauseFadingRef.current,
          });
          setCurrentTime(t);
          emitPlaybackClock("seeked", t);
        }
      },
      handleMeta: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          }
        }
      },
      handleWaiting: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          samplePlaybackProgress({
            allowCommit: true,
            flushLibrary: true,
            overridePos: el.currentTime || 0,
            nextActive: false,
          });
          setIsBuffering(true);
          emitPlaybackClock("waiting", el.currentTime || 0);
        }
      },
      handlePlaying: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          const t = el.currentTime || 0;
          isSeekingRef.current = false;
          setIsBuffering(false);
          if (!isPauseFadingRef.current) {
            setIsPlaying(true);
            setPlaybackStatus("playing");
            playbackStatusRef.current = "playing";
            samplePlaybackProgress({ allowCommit: false, resetToPos: t, nextActive: true });
            coreMixMonitorRef.current?.(
              t,
              Number.isFinite(el.duration) && el.duration > 0 ? el.duration : undefined
            );
          }
          emitPlaybackClock("playing", t);
        }
      },
      handleCanPlay: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          setIsBuffering(false);
        }
      },
      handlePlay: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          const t = el.currentTime || 0;
          if (!isPauseFadingRef.current) {
            setIsPlaying(true);
            setPlaybackStatus("playing");
            playbackStatusRef.current = "playing";
            samplePlaybackProgress({ allowCommit: false, resetToPos: t, nextActive: true });
          }
          setIsBuffering(false);
          emitPlaybackClock("play", t);
        }
      },
      handlePause: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          const t = el.currentTime || 0;
          samplePlaybackProgress({
            allowCommit: true,
            flushLibrary: true,
            flushCloud: true,
            overridePos: t,
            nextActive: false,
          });
          clearPauseFade(false);
          setIsPlaying(false);
          if (!recoveryInFlightRef.current) {
            setPlaybackStatus("paused");
            playbackStatusRef.current = "paused";
          }
          emitPlaybackClock("pause", t);
        }
      },
      handleEnded: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          const t = el.currentTime || 0;
          samplePlaybackProgress({
            allowCommit: true,
            flushLibrary: true,
            flushCloud: true,
            overridePos: t,
            nextActive: false,
          });
          emitPlaybackClock("ended", t);
          flushActiveListeningSession(false, true);
          nextTrack();
        }
      },
      handleRateChange: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          emitPlaybackClock("ratechange", el.currentTime || 0);
        }
      },
      handleError: () => {
        if (activeEngineRef.current !== "html5" || usingFallbackAudioRef.current !== isFallbackEl) {
          return;
        }
        // Only surface error if directAudio also failed or stream actually broke
        if (!isFallbackEl && corsAudio.src && directAudioRef.current) {
          const src = corsAudio.src;
          const resumeTime = corsAudio.currentTime || 0;
          usingFallbackAudioRef.current = true;
          setStreamSupportsEq(false);
          directAudio.src = src;
          directAudio.load();
          directAudio.volume = stateRef.current.isMuted ? 0 : stateRef.current.volume;
          if (resumeTime > 0) {
            directAudio.addEventListener(
              "loadedmetadata",
              () => {
                try {
                  directAudio.currentTime = resumeTime;
                } catch {
                  // ignore
                }
              },
              { once: true }
            );
          }
          directAudio.play().catch(() => {
            if (recoverRuntimeRef.current) {
              void recoverRuntimeRef.current("HTML5 playback failed after CORS fallback", {
                audioUrl: src,
              });
              return;
            }
            setIsBuffering(false);
            setIsPlaying(false);
            setPlaybackStatus("failed");
            showToast("Audio unavailable for this track.", "error");
          });
          return;
        }
        const brokenSrc = (isFallbackEl ? directAudio : corsAudio).src || undefined;
        if (recoverRuntimeRef.current) {
          void recoverRuntimeRef.current("HTML5 media stream error", {
            audioUrl: brokenSrc,
          });
          return;
        }
        setIsBuffering(false);
        setIsPlaying(false);
        setPlaybackStatus("failed");
        showToast("Audio unavailable for this track.", "error");
      },
      handleStalled: () => {
        if (activeEngineRef.current === "html5" && usingFallbackAudioRef.current === isFallbackEl) {
          const el = isFallbackEl ? directAudio : corsAudio;
          if (!el.paused && el.readyState < 3) {
            setIsBuffering(true);
            emitPlaybackClock("waiting", el.currentTime || 0);
          }
        }
      },
    });

    const corsH = makeHandlers(false);
    const directH = makeHandlers(true);

    const bind = (el: HTMLAudioElement, h: ReturnType<typeof makeHandlers>) => {
      el.addEventListener("timeupdate", h.handleTime);
      el.addEventListener("seeking", h.handleSeeking);
      el.addEventListener("seeked", h.handleSeeked);
      el.addEventListener("loadedmetadata", h.handleMeta);
      el.addEventListener("waiting", h.handleWaiting);
      el.addEventListener("stalled", h.handleStalled);
      el.addEventListener("playing", h.handlePlaying);
      el.addEventListener("canplay", h.handleCanPlay);
      el.addEventListener("play", h.handlePlay);
      el.addEventListener("pause", h.handlePause);
      el.addEventListener("ended", h.handleEnded);
      el.addEventListener("ratechange", h.handleRateChange);
      el.addEventListener("error", h.handleError);
    };
    const unbind = (el: HTMLAudioElement, h: ReturnType<typeof makeHandlers>) => {
      el.removeEventListener("timeupdate", h.handleTime);
      el.removeEventListener("seeking", h.handleSeeking);
      el.removeEventListener("seeked", h.handleSeeked);
      el.removeEventListener("loadedmetadata", h.handleMeta);
      el.removeEventListener("waiting", h.handleWaiting);
      el.removeEventListener("stalled", h.handleStalled);
      el.removeEventListener("playing", h.handlePlaying);
      el.removeEventListener("canplay", h.handleCanPlay);
      el.removeEventListener("play", h.handlePlay);
      el.removeEventListener("pause", h.handlePause);
      el.removeEventListener("ended", h.handleEnded);
      el.removeEventListener("ratechange", h.handleRateChange);
      el.removeEventListener("error", h.handleError);
    };

    bind(corsAudio, corsH);
    bind(directAudio, directH);

    if (ytContainerRef.current) {
      youtubePlayerAdapter.attach(ytContainerRef.current, {
        onPlay: () => {
          if (activeEngineRef.current === "youtube") {
            const t = youtubePlayerAdapter.getCurrentTime();
            isSeekingRef.current = false;
            if (!isPauseFadingRef.current) {
              setIsPlaying(true);
              setPlaybackStatus("playing");
              playbackStatusRef.current = "playing";
              samplePlaybackProgress({ allowCommit: false, resetToPos: t, nextActive: true });
              coreMixMonitorRef.current?.(t, youtubePlayerAdapter.getDuration() || undefined);
            }
            setIsBuffering(false);
            emitPlaybackClock("playing", t);
          }
        },
        onPause: () => {
          if (activeEngineRef.current === "youtube") {
            const t = youtubePlayerAdapter.getCurrentTime();
            samplePlaybackProgress({
              allowCommit: true,
              flushLibrary: true,
              flushCloud: true,
              overridePos: t,
              nextActive: false,
            });
            clearPauseFade(false);
            setIsPlaying(false);
            if (!recoveryInFlightRef.current) {
              setPlaybackStatus("paused");
              playbackStatusRef.current = "paused";
            }
            emitPlaybackClock("pause", t);
          }
        },
        onBuffering: (buffering) => {
          if (activeEngineRef.current === "youtube") {
            const t = youtubePlayerAdapter.getCurrentTime();
            if (buffering) {
              samplePlaybackProgress({
                allowCommit: true,
                flushLibrary: true,
                overridePos: t,
                nextActive: false,
              });
            } else {
              samplePlaybackProgress({
                allowCommit: false,
                resetToPos: t,
                nextActive: stateRef.current.isPlaying && !isPauseFadingRef.current,
              });
            }
            setIsBuffering(buffering);
            emitPlaybackClock(buffering ? "waiting" : "playing", t);
          }
        },
        onEnded: () => {
          if (activeEngineRef.current === "youtube") {
            const t = youtubePlayerAdapter.getCurrentTime();
            samplePlaybackProgress({
              allowCommit: true,
              flushLibrary: true,
              flushCloud: true,
              overridePos: t,
              nextActive: false,
            });
            emitPlaybackClock("ended", t);
            flushActiveListeningSession(false, true);
            nextTrack();
          }
        },
        onTimeUpdate: (sec) => {
          if (activeEngineRef.current === "youtube") {
            setCurrentTime(sec);
            if (
              !isSeekingRef.current &&
              !isPauseFadingRef.current &&
              playbackStatusRef.current === "playing" &&
              stateRef.current.isPlaying &&
              !stateRef.current.isBuffering
            ) {
              samplePlaybackProgress({ allowCommit: true, overridePos: sec });
              coreMixMonitorRef.current?.(sec, youtubePlayerAdapter.getDuration() || undefined);
            }
            emitPlaybackClock("timeupdate", sec);
          }
        },
        onDuration: (dur) => {
          if (activeEngineRef.current === "youtube") setDuration(dur);
        },
        onError: (code, message) => {
          if (activeEngineRef.current !== "youtube") return;
          samplePlaybackProgress({
            allowCommit: true,
            flushLibrary: true,
            flushCloud: true,
            nextActive: false,
          });
          const activeSong = stateRef.current.queue[stateRef.current.currentIndex];
          if (recoverRuntimeRef.current && activeSong) {
            void recoverRuntimeRef.current(`YouTube IFrame error ${code}: ${message}`, {
              videoId: activeSong.youtubeVideoId,
            });
            return;
          }
          setIsPlaying(false);
          setIsBuffering(false);
          setPlaybackStatus("failed");
          showToast("Audio unavailable for this track.", "error");
        },
      });
    }

    return () => {
      if (fadeTimerRef.current) window.clearInterval(fadeTimerRef.current);
      if (pauseFadeTimerRef.current !== null) window.clearInterval(pauseFadeTimerRef.current);
      if (resumeFadeTimerRef.current !== null) window.clearInterval(resumeFadeTimerRef.current);
      corsAudio.pause();
      directAudio.pause();
      unbind(corsAudio, corsH);
      unbind(directAudio, directH);
      youtubePlayerAdapter.destroy();
      if (webAudioCtxRef.current) {
        void webAudioCtxRef.current.close().catch(() => {});
      }
    };
  }, [clearPauseFade, emitPlaybackClock, flushActiveListeningSession, nextTrack, samplePlaybackProgress, showToast]);

  const togglePlay = useCallback(() => {
    if (!currentTrack) return;
    triggerHaptic("playPause");
    if (webAudioCtxRef.current?.state === "suspended") {
      void webAudioCtxRef.current.resume().catch(() => {});
    }

    // If user presses Play during the 2-second pause fade-out, cancel fade & smoothly ramp back up!
    if (isPauseFadingRef.current) {
      const currentRatio = pauseFadeCurrentRatioRef.current;
      clearPauseFade(false);
      setIsPlaying(true);
      setPlaybackStatus("playing");
      playbackStatusRef.current = "playing";
      samplePlaybackProgress({ allowCommit: false, nextActive: true });
      if (activeEngineRef.current === "youtube") {
        youtubePlayerAdapter.play();
      } else {
        getActiveHtml5Audio()?.play().catch(() => {});
      }
      rampOutputVolumeToTarget(currentRatio, 220);
      return;
    }

    if (activeEngineRef.current === "youtube") {
      if (isPlaying) {
        smoothPauseWithFade();
      } else {
        clearResumeFade();
        clearPauseFade(false);
        youtubePlayerAdapter.play();
        youtubePlayerAdapter.restoreAudioSettings();
      }
      return;
    }
    const audio = getActiveHtml5Audio();
    if (activeEngineRef.current === "html5" && audio && audio.src) {
      if (audio.paused) {
        clearResumeFade();
        clearPauseFade(false);
        audio.volume = isMuted ? 0 : Math.min(audio.volume, volume);
        audio.play().catch(() => {});
        fadeToVolume(isMuted ? 0 : volume, 180);
      } else {
        smoothPauseWithFade();
      }
      return;
    }
    void loadAndPlayIndex(queue, currentIndex, stateRef.current.currentTime);
  }, [
    clearPauseFade,
    clearResumeFade,
    currentIndex,
    currentTrack,
    fadeToVolume,
    getActiveHtml5Audio,
    isMuted,
    isPlaying,
    loadAndPlayIndex,
    queue,
    rampOutputVolumeToTarget,
    samplePlaybackProgress,
    smoothPauseWithFade,
    volume,
  ]);

  const playTrack = useCallback(
    (song: Song, contextQueue?: Song[]) => {
      if (currentTrack?.id === song.id) {
        togglePlay();
        return;
      }

      if (contextQueue && contextQueue.length > 0) {
        const foundIdx = contextQueue.findIndex((s) => s.id === song.id);
        if (foundIdx >= 0) {
          void loadAndPlayIndex(contextQueue, foundIdx, 0);
          return;
        }
        void loadAndPlayIndex([song, ...contextQueue], 0, 0);
        return;
      }

      const existingIdx = queue.findIndex((s) => s.id === song.id);
      if (existingIdx >= 0) {
        void loadAndPlayIndex(queue, existingIdx, 0);
      } else {
        const nextList = [...queue, song];
        void loadAndPlayIndex(nextList, nextList.length - 1, 0);
      }
    },
    [currentTrack, loadAndPlayIndex, queue, togglePlay]
  );

  const playNow = useCallback(() => {
    const s = stateRef.current;
    const active = s.queue[s.currentIndex];
    if (!active) return;
    if (s.eqSettings.enabled && webAudioCtxRef.current?.state === "suspended") {
      void webAudioCtxRef.current.resume().catch(() => {});
    }
    clearResumeFade();
    clearPauseFade(true);

    if (activeEngineRef.current === "youtube") {
      youtubePlayerAdapter.restoreAudioSettings();
      youtubePlayerAdapter.play();
      return;
    }
    const audio = getActiveHtml5Audio();
    if (activeEngineRef.current === "html5" && audio && audio.src) {
      audio.volume = s.isMuted ? 0 : s.volume;
      void audio.play().catch((err: unknown) => {
        if (isAutoplayBlockedError(err)) {
          setIsPlaying(false);
          setIsBuffering(false);
          setPlaybackStatus("paused");
        }
      });
      return;
    }
    void loadAndPlayIndex(s.queue, s.currentIndex, s.currentTime);
  }, [clearPauseFade, clearResumeFade, getActiveHtml5Audio, loadAndPlayIndex]);

  const pauseImmediate = useCallback(() => {
    clearResumeFade();
    clearPauseFade(true);
    samplePlaybackProgress({
      allowCommit: true,
      flushLibrary: true,
      flushCloud: true,
      nextActive: false,
    });
    if (crossfadeDeckBRef.current) {
      try {
        crossfadeDeckBRef.current.pause();
        crossfadeDeckBRef.current.volume = 0;
      } catch {
        // ignore
      }
      crossfadeDeckBRef.current = null;
      crossfadeTrackIdRef.current = null;
      setIsTransitionFading(false);
      setTransitionStage("idle");
      setTransitionProgress(0);
    }
    if (activeEngineRef.current === "youtube") {
      youtubePlayerAdapter.pause();
    } else {
      const audio = getActiveHtml5Audio();
      if (audio) audio.pause();
    }
    setIsPlaying(false);
    if (!recoveryInFlightRef.current) {
      setPlaybackStatus("paused");
      playbackStatusRef.current = "paused";
    }
  }, [clearPauseFade, clearResumeFade, getActiveHtml5Audio, samplePlaybackProgress]);

  const pause = useCallback(() => {
    if (typeof document !== "undefined" && document.hidden) {
      pauseImmediate();
      return;
    }
    smoothPauseWithFade();
  }, [pauseImmediate, smoothPauseWithFade]);

  const seek = useCallback(
    (seconds: number) => {
      cleanupCrossfadeDeckB();
      setIsTransitionFading(false);
      setTransitionProgress(0);
      setTransitionStage("idle");
      autoMixTriggeredIdRef.current = null;
      // Synchronize Avoid Tune skip state with user manual seek position
      const activeTrackForSeek = stateRef.current.queue[stateRef.current.currentIndex];
      if (activeTrackForSeek?.avoidSegments?.length) {
        for (const seg of activeTrackForSeek.avoidSegments) {
          if (seconds < seg.startSec - 1) {
            skippedAvoidSegmentIdsRef.current.delete(seg.id);
          } else {
            // Either scrubbed past it or directly inside it — avoid immediately bouncing user seek
            skippedAvoidSegmentIdsRef.current.add(seg.id);
          }
        }
      }
      if (activeEngineRef.current === "youtube") {
        samplePlaybackProgress({ allowCommit: true, flushLibrary: true });
        const maxDur = youtubePlayerAdapter.getDuration() || stateRef.current.duration || 0;
        const clamped =
          maxDur > 0 ? Math.max(0, Math.min(seconds, maxDur)) : Math.max(0, seconds);
        isSeekingRef.current = true;
        samplePlaybackProgress({ allowCommit: false, resetToPos: clamped, nextActive: false });
        youtubePlayerAdapter.seekTo(clamped);
        setCurrentTime(clamped);
        emitPlaybackClock("seeked", clamped);
        isSeekingRef.current = false;
        samplePlaybackProgress({
          allowCommit: false,
          resetToPos: clamped,
          nextActive: stateRef.current.isPlaying && !stateRef.current.isBuffering && !isPauseFadingRef.current,
        });
        return;
      }
      const audio = getActiveHtml5Audio();
      if (activeEngineRef.current === "html5" && audio) {
        samplePlaybackProgress({
          allowCommit: true,
          flushLibrary: true,
          overridePos: Number.isFinite(audio.currentTime) ? audio.currentTime : undefined,
        });
        const maxDur =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : stateRef.current.duration;
        const clamped =
          maxDur > 0 ? Math.max(0, Math.min(seconds, maxDur)) : Math.max(0, seconds);
        isSeekingRef.current = true;
        samplePlaybackProgress({ allowCommit: false, resetToPos: clamped, nextActive: false });
        audio.currentTime = clamped;
        setCurrentTime(clamped);
        emitPlaybackClock("seeking", clamped);
        return;
      }
      // Allow seeking saved track timestamp before starting playback
      const maxDur = stateRef.current.duration || 0;
      const clamped =
        maxDur > 0 ? Math.max(0, Math.min(seconds, maxDur)) : Math.max(0, seconds);
      samplePlaybackProgress({ allowCommit: false, resetToPos: clamped, nextActive: false });
      setCurrentTime(clamped);
      emitPlaybackClock("seeked", clamped);
    },
    [cleanupCrossfadeDeckB, emitPlaybackClock, getActiveHtml5Audio, samplePlaybackProgress]
  );

  const setVolume = useCallback(
    (value: number) => {
      const clamped = Math.max(0, Math.min(1, value));
      if (clamped > 0) {
        lastNonZeroVolumeRef.current = clamped;
      }
      setVolumeState(clamped);
      setIsMuted(clamped === 0);
      if (isPauseFadingRef.current) {
        // Keep the active 2s fade smooth while scaling from the updated slider value
        stateRef.current.volume = clamped;
        stateRef.current.isMuted = clamped === 0;
      } else {
        const audio = getActiveHtml5Audio();
        if (audio) {
          audio.volume = clamped;
        }
        youtubePlayerAdapter.setVolume(clamped);
      }
      if (volumeSaveTimerRef.current !== null) {
        window.clearTimeout(volumeSaveTimerRef.current);
      }
      volumeSaveTimerRef.current = window.setTimeout(() => {
        volumeSaveTimerRef.current = null;
        try {
          localStorage.setItem(VOLUME_KEY, String(clamped));
        } catch {
          // Ignore storage quota errors
        }
      }, 150);
    },
    [getActiveHtml5Audio]
  );

  const toggleMute = useCallback(() => {
    const audio = getActiveHtml5Audio();
    if (isMuted || volume === 0) {
      const restore =
        lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 0.72;
      setVolumeState(restore);
      setIsMuted(false);
      if (volumeSaveTimerRef.current !== null) {
        window.clearTimeout(volumeSaveTimerRef.current);
        volumeSaveTimerRef.current = null;
      }
      try {
        localStorage.setItem(VOLUME_KEY, String(restore));
      } catch {
        // Ignore storage errors
      }
      if (audio) audio.volume = restore;
      youtubePlayerAdapter.setVolume(restore);
      youtubePlayerAdapter.setMuted(false);
    } else {
      lastNonZeroVolumeRef.current = volume;
      setIsMuted(true);
      if (audio) audio.volume = 0;
      youtubePlayerAdapter.setMuted(true);
    }
  }, [getActiveHtml5Audio, isMuted, volume]);

  const toggleShuffle = useCallback(() => {
    setIsShuffle((prev) => !prev);
  }, []);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((prev) => (prev === "off" ? "all" : prev === "all" ? "one" : "off"));
  }, []);

  const addToQueue = useCallback(
    (song: Song) => {
      const currentQueue = stateRef.current.queue;
      if (currentQueue.length === 0) {
        void loadAndPlayIndex([song], 0, 0);
        showToast(`Added "${song.title}" to queue`, "success");
        return;
      }
      const upcomingStart = Math.max(0, stateRef.current.currentIndex + 1);
      if (currentQueue.slice(upcomingStart).some((s) => s.id === song.id)) {
        showToast(`"${song.title}" is already queued up next`, "default");
        return;
      }
      const next = [...currentQueue, song];
      stateRef.current.queue = next;
      setQueue(next);
      showToast(`Added "${song.title}" to queue`, "success");
    },
    [loadAndPlayIndex, showToast]
  );

  const playNextInQueue = useCallback(
    (song: Song) => {
      const currentQueue = stateRef.current.queue;
      if (currentQueue.length === 0) {
        void loadAndPlayIndex([song], 0, 0);
        showToast(`"${song.title}" will play next`, "success");
        return;
      }
      const currIdx = stateRef.current.currentIndex;
      const beforeAndCurrent = currentQueue.slice(0, currIdx + 1);
      const upcomingWithoutDup = currentQueue.slice(currIdx + 1).filter((s) => s.id !== song.id);
      const next = [...beforeAndCurrent, song, ...upcomingWithoutDup];
      stateRef.current.queue = next;
      setQueue(next);
      showToast(`"${song.title}" will play next`, "success");
    },
    [loadAndPlayIndex, showToast]
  );

  const endPlaybackSession = useCallback(() => {
    // 1. Commit any genuine elapsed listening time before resetting session state
    samplePlaybackProgress({
      allowCommit: true,
      flushLibrary: true,
      flushCloud: true,
      nextActive: false,
    });
    flushActiveListeningSession(false, false);

    // 2. Invalidate every in-flight resolve, preload, or loadAndPlayIndex promise
    playRequestIdRef.current += 1;

    // 3. Cancel pending volume save or fade/transition timers
    if (volumeSaveTimerRef.current !== null) {
      window.clearTimeout(volumeSaveTimerRef.current);
      volumeSaveTimerRef.current = null;
    }
    if (fadeTimerRef.current) {
      window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (tailFadeIntervalRef.current) {
      window.clearInterval(tailFadeIntervalRef.current);
      tailFadeIntervalRef.current = null;
    }

    // 4. Halt crossfade Deck B and release any prewarmed HTML5 standby audio
    cleanupCrossfadeDeckB();
    const prewarmedAudio = prewarmedHtml5AudioRef.current;
    if (prewarmedAudio) {
      try {
        prewarmedAudio.pause();
        prewarmedAudio.volume = 0;
        prewarmedAudio.removeAttribute("src");
        prewarmedAudio.load();
      } catch {
        // ignore cleanup error
      }
      prewarmedHtml5AudioRef.current = null;
    }
    prewarmedHtml5UrlRef.current = null;

    // 5. Stop both HTML5 elements and both YouTube decks, releasing buffered resources
    stopAllEngines();
    for (const el of [audioRef.current, directAudioRef.current]) {
      if (!el) continue;
      try {
        el.pause();
        el.removeAttribute("src");
        el.load();
      } catch {
        // ignore release error
      }
    }

    // 6. Reset Core Mix & transition tracking refs
    clearCoreMixCache();
    posTrackerRef.current = null;
    activeSessionRef.current = null;
    autoMixTriggeredIdRef.current = null;
    autoMixTriggeredReqRef.current = null;
    prewarmedNextIdRef.current = null;
    hasEnteredCoreWindowRef.current = false;
    expectedStartSecRef.current = 0;
    skippedAvoidSegmentIdsRef.current.clear();
    lastAvoidSkipMsRef.current = 0;
    isPauseFadingRef.current = false;
    recoveryInFlightRef.current = null;
    usingFallbackAudioRef.current = false;

    // 7. Synchronously clear stateRef so concurrent listeners see inactive state immediately
    stateRef.current.queue = [];
    stateRef.current.currentIndex = -1;
    stateRef.current.isPlaying = false;
    stateRef.current.isBuffering = false;
    stateRef.current.currentTime = 0;
    stateRef.current.duration = 0;
    stateRef.current.autoMixEnabled = false;

    // 8. Clear React playback, DJ, overlay, and lyrics state
    setActiveEngine("none");
    setStreamSupportsEq(false);
    setQueue([]);
    setCurrentIndex(-1);
    setIsPlaying(false);
    setIsBuffering(false);
    setPlaybackStatus("idle");
    setCurrentTime(0);
    setDuration(0);
    setAutoMixEnabled(false);
    setIsTransitionFading(false);
    setTransitionProgress(0);
    setTransitionStage("idle");
    setIsFullTrackOverride(false);
    setFullScreenOpen(false);
    setQueueOpen(false);
    setCurrentLyrics(null);
    setLyricsLoading(false);

    // 9. Clear OS MediaSession metadata, playbackState & action handlers
    try {
      if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
        const ms = navigator.mediaSession;
        ms.metadata = null;
        ms.playbackState = "none";
        for (const action of MEDIA_SESSION_ACTIONS) {
          try {
            ms.setActionHandler(action, null);
          } catch {
            // ignore unsupported action
          }
        }
      }
    } catch {
      // ignore unsupported mediaSession
    }

    // 10. Remove persisted player & DJ session state so nothing auto-restarts
    try {
      localStorage.removeItem(PLAYER_STATE_KEY);
    } catch {
      // ignore storage errors
    }
    try {
      sessionStorage.removeItem(DJ_SESSION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }

    // 11. Broadcast termination so active DJ console/session views clear immediately
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(PLAYBACK_SESSION_ENDED_EVENT));
    }
  }, [
    cleanupCrossfadeDeckB,
    flushActiveListeningSession,
    samplePlaybackProgress,
    setActiveEngine,
    stopAllEngines,
  ]);

  const clearQueue = useCallback(() => {
    endPlaybackSession();
  }, [endPlaybackSession]);

  const removeFromQueue = useCallback(
    (index: number) => {
      const prev = stateRef.current.queue;
      const curr = stateRef.current.currentIndex;
      if (index < 0 || index >= prev.length) return;

      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) {
        clearQueue();
        return;
      }

      if (index === curr) {
        const nextIdx = Math.min(curr, next.length - 1);
        const target = next[nextIdx];
        const startSec = stateRef.current.autoMixEnabled
          ? resolveCoreMixWindow(target, target.duration).startSec
          : 0;
        void loadAndPlayIndex(next, nextIdx, startSec);
        return;
      }

      const nextCurr = index < curr ? curr - 1 : curr;
      stateRef.current.queue = next;
      stateRef.current.currentIndex = nextCurr;
      setQueue(next);
      setCurrentIndex(nextCurr);
    },
    [clearQueue, loadAndPlayIndex]
  );

  const reorderQueue = useCallback((fromIndex: number, toIndex: number) => {
    const prev = stateRef.current.queue;
    const curr = stateRef.current.currentIndex;
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= prev.length ||
      toIndex >= prev.length
    ) {
      return;
    }
    const next = [...prev];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);

    let nextCurr = curr;
    if (curr === fromIndex) nextCurr = toIndex;
    else if (fromIndex < curr && toIndex >= curr) nextCurr = curr - 1;
    else if (fromIndex > curr && toIndex <= curr) nextCurr = curr + 1;

    stateRef.current.queue = next;
    stateRef.current.currentIndex = nextCurr;
    setQueue(next);
    setCurrentIndex(nextCurr);
  }, []);

  const saveQueueAsPlaylist = useCallback(
    (title?: string) => {
      const s = stateRef.current;
      if (s.queue.length === 0) return false;
      const active = s.queue[s.currentIndex];
      const defaultTitle = active
        ? `${active.title} Mix`
        : `OVARA Queue (${s.queue.length})`;
      const pl = createPlaylist(
        title?.trim() || defaultTitle,
        `Saved from play queue · ${s.queue.length} tracks`,
        s.queue
      );
      showToast(`Saved "${pl.title}" to Playlists`, "success");
      return true;
    },
    [createPlaylist, showToast]
  );

  const setQueueAndPlay = useCallback(
    (songs: Song[], startIndex = 0, startSeconds = 0) => {
      if (songs.length === 0) return;
      const safeIdx = Math.max(0, Math.min(startIndex, songs.length - 1));
      const target = songs[safeIdx];
      const isExistingDjQueue =
        stateRef.current.autoMixEnabled && songs === stateRef.current.queue;
      if (!isExistingDjQueue) {
        setAutoMixEnabled(false);
      }
      const computedStart =
        startSeconds > 0
          ? startSeconds
          : isExistingDjQueue
            ? resolveCoreMixWindow(target, target.duration).startSec
            : 0;
      void loadAndPlayIndex(songs, safeIdx, computedStart);
    },
    [loadAndPlayIndex]
  );

  const setDjQueueAndPlay = useCallback(
    (songs: Song[], startIndex = 0, options?: DjQueueOptions) => {
      if (songs.length === 0) return;
      if (webAudioCtxRef.current?.state === "suspended") {
        void webAudioCtxRef.current.resume().catch(() => {});
      }
      setAutoMixEnabled(true);
      setAvoidTuneEnabledState(true);
      setAvoidStartingEnabledState(true);
      avoidTuneRef.current = true;
      avoidStartingRef.current = true;
      setAutoMixPlayBestSectionState(true);
      setIsFullTrackOverride(false);
      if (options?.intensity) {
        setAutoMixIntensity(options.intensity);
      }
      if (options?.crossfadeMode) {
        setAutoMixCrossfadeMode(options.crossfadeMode);
      }
      if (typeof options?.transitionDurationSec === "number" && options.transitionDurationSec > 0) {
        setAutoMixTransitionSec(Math.max(2, Math.min(12, options.transitionDurationSec)));
      }
      for (const s of songs) {
        cacheCoreMixAnalysis(s);
      }
      // Warm server pre-analysis cache silently for queued tracks
      void aiDjService.preanalyzeDjQueue(songs.slice(0, 12)).catch(() => {});

      const safeIdx = Math.max(0, Math.min(startIndex, songs.length - 1));
      const target = songs[safeIdx];
      const computedStart = resolveCoreMixWindow(target, target.duration).startSec;
      void loadAndPlayIndex(songs, safeIdx, computedStart);
    },
    [loadAndPlayIndex]
  );

  const updateQueueTrackWindow = useCallback(
    (
      trackId: string,
      startSec: number,
      endSec: number,
      sectionLabel?: string,
      metaPatch?: {
        analysisProvenance?: Song["analysisProvenance"];
        transitionPlan?: DjTransitionPlan;
        aiReason?: string;
        avoidSegments?: Song["avoidSegments"];
      }
    ) => {
      if (stateRef.current.queue[stateRef.current.currentIndex]?.id === trackId) {
        setIsFullTrackOverride(false);
      }
      setQueue((prev) =>
        prev.map((song) =>
          song.id === trackId
            ? {
                ...song,
                selectedStartSec: Math.max(0, Math.round(startSec)),
                selectedEndSec: Math.max(Math.round(startSec) + 12, Math.round(endSec)),
                recommendedTransitionSec: Math.max(Math.round(startSec) + 12, Math.round(endSec)),
                activeSectionLabel: sectionLabel || song.activeSectionLabel,
                analysisProvenance:
                  metaPatch?.analysisProvenance ??
                  (sectionLabel && sectionLabel !== "Custom Range"
                    ? song.analysisProvenance
                    : "manual_override"),
                transitionPlan: metaPatch?.transitionPlan ?? song.transitionPlan,
                aiReason: metaPatch?.aiReason ?? song.aiReason,
                avoidSegments:
                  metaPatch?.avoidSegments !== undefined
                    ? metaPatch.avoidSegments
                    : sectionLabel === "Custom Range"
                      ? []
                      : song.avoidSegments,
              }
            : song
        )
      );
    },
    []
  );

  const applyTrackRangesPatch = useCallback(
    (patches: Array<Partial<Song> & { id: string }>) => {
      if (!patches || patches.length === 0) return;
      const byId = new Map(patches.map((p) => [p.id, p]));
      skippedAvoidSegmentIdsRef.current.clear();
      setQueue((prev) =>
        prev.map((song) => {
          const patch = byId.get(song.id);
          return patch ? { ...song, ...patch } : song;
        })
      );
    },
    []
  );

  const playCurrentTrackFull = useCallback(() => {
    const active = stateRef.current.queue[stateRef.current.currentIndex];
    if (!active) return;

    setIsFullTrackOverride(true);
    setIsTransitionFading(false);

    // Restore full master volume cleanly in case a mix-out fade had started
    const targetVol = stateRef.current.isMuted ? 0 : stateRef.current.volume;
    if (activeEngineRef.current === "youtube") {
      youtubePlayerAdapter.setVolume(targetVol);
    } else {
      const audio = getActiveHtml5Audio();
      if (audio) audio.volume = targetVol;
    }

    // If track started at a later DJ cue and is still near that entry window, rewind cleanly to 0:00
    const startCue = active.selectedStartSec || 0;
    const nowPos = stateRef.current.currentTime;
    if (startCue > 5 && nowPos >= Math.max(0, startCue - 2) && nowPos <= startCue + 10) {
      seek(0);
    }

    // Ensure playback is active
    if (!stateRef.current.isPlaying) {
      togglePlay();
    }
  }, [getActiveHtml5Audio, seek, togglePlay]);

  const replaceUpcomingQueue = useCallback((upcomingSongs: Song[]) => {
    setQueue((prev) => {
      const currIdx = stateRef.current.currentIndex;
      if (prev.length === 0 || currIdx < 0) {
        return prev;
      }
      const kept = prev.slice(0, currIdx + 1);
      const currentId = prev[currIdx]?.id;
      const seen = new Set<string>(currentId ? [currentId] : []);
      const sanitizedUpcoming: Song[] = [];
      for (const song of upcomingSongs) {
        if (!song?.id || seen.has(song.id)) continue;
        seen.add(song.id);
        sanitizedUpcoming.push(song);
      }
      return [...kept, ...sanitizedUpcoming];
    });
  }, []);

  const setEqEnabled = useCallback((enabled: boolean) => {
    if (webAudioCtxRef.current?.state === "suspended") {
      void webAudioCtxRef.current.resume().catch(() => {});
    }
    setEqSettings((prev) => ({ ...prev, enabled }));
  }, []);

  const setEqPreset = useCallback((preset: EqPresetId) => {
    if (webAudioCtxRef.current?.state === "suspended") {
      void webAudioCtxRef.current.resume().catch(() => {});
    }
    if (preset === "custom") {
      setEqSettings((prev) => ({ ...prev, enabled: true, preset: "custom" }));
      return;
    }
    const presetCfg = EQ_PRESETS[preset];
    setEqSettings({
      enabled: preset !== "flat" ? true : false,
      preset,
      bands: [...presetCfg.bands] as [number, number, number, number, number],
    });
  }, []);

  const setEqBandGain = useCallback((bandIndex: number, gainDb: number) => {
    if (bandIndex < 0 || bandIndex >= 5) return;
    if (webAudioCtxRef.current?.state === "suspended") {
      void webAudioCtxRef.current.resume().catch(() => {});
    }
    const clamped = Math.max(-12, Math.min(12, Number(gainDb.toFixed(1))));
    setEqSettings((prev) => {
      const nextBands = [...prev.bands] as [number, number, number, number, number];
      nextBands[bandIndex] = clamped;
      return {
        enabled: true,
        preset: "custom",
        bands: nextBands,
      };
    });
  }, []);

  const triggerAiMix = useCallback(async () => {
    const active = stateRef.current.queue[stateRef.current.currentIndex];
    if (!active || isGeneratingAiMix) return;
    setIsGeneratingAiMix(true);
    try {
      const isBhakti = Boolean(
        active.deity ||
          active.bhaktiCategory ||
          /devotional|bhajan/i.test(active.genre || "")
      );
      const excludeIds = stateRef.current.queue.map((s) => s.id);
      const excludeTitles = stateRef.current.queue.map((s) => s.title);
      const recentlyPlayedIds = recentlyPlayed.map((s) => s.id);

      const suggestions = await aiDjService.getNextSuggestions({
        currentTrack: {
          id: active.id,
          title: active.title,
          artist: active.artist,
          singer: active.singer,
          artists: active.artists,
          genre: active.genre,
          releaseYear: active.releaseYear,
          language: active.language,
          album: active.album,
          bpm: active.bpm,
        },
        mode: isBhakti ? "Devotional" : "Smart Flow",
        excludeIds,
        excludeTitles,
        recentlyPlayedIds,
        limit: 10,
      });

      if (!suggestions.length) {
        showToast("No additional AI Mix matches available right now.", "default");
        return;
      }

      setQueue((prev) => {
        const currIdx = stateRef.current.currentIndex;
        const kept = prev.slice(0, Math.max(0, currIdx + 1));
        const seen = new Set(kept.map((s) => s.id));
        const fresh = suggestions.filter((s) => !seen.has(s.id));
        return [...kept, ...fresh];
      });
      showToast(`AI Mix queued ${suggestions.length} matching tracks after "${active.title}"`, "success");
    } catch {
      showToast("Could not build AI Mix right now.", "error");
    } finally {
      setIsGeneratingAiMix(false);
    }
  }, [isGeneratingAiMix, recentlyPlayed, showToast]);

  // Media Session API integration for OS media keys, Android Chrome notification & lock screen controls
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;

    if (!currentTrack) {
      ms.metadata = null;
      ms.playbackState = "none";
      return;
    }

    if (typeof MediaMetadata !== "undefined") {
      const resolvedArt = resolveMediaArtworkUrl(currentTrack.coverUrl);
      const fallbackIcon = resolveMediaArtworkUrl("/pwa-512x512.png");
      const fallbackIcon192 = resolveMediaArtworkUrl("/pwa-192x192.png");
      const artwork: MediaImage[] = [];

      if (resolvedArt) {
        const mime = inferArtworkMimeType(resolvedArt);
        artwork.push(
          { src: resolvedArt, sizes: "512x512", type: mime },
          { src: resolvedArt, sizes: "256x256", type: mime },
          { src: resolvedArt, sizes: "192x192", type: mime }
        );
      } else if (fallbackIcon) {
        artwork.push(
          { src: fallbackIcon, sizes: "512x512", type: "image/png" },
          { src: fallbackIcon192, sizes: "192x192", type: "image/png" }
        );
      }

      try {
        ms.metadata = new MediaMetadata({
          title: currentTrack.title || "OVARA Track",
          artist: currentTrack.artist || "Unknown Artist",
          album: currentTrack.album || "OVARA",
          artwork,
        });
      } catch {
        // Ignore MediaMetadata errors on partial implementations
      }
    }

    try {
      ms.playbackState = isPlaying ? "playing" : "paused";
    } catch {
      // Ignore read-only playbackState errors
    }
  }, [currentTrack, isPlaying]);

  const hasActiveTrack = Boolean(currentTrack);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!hasActiveTrack) return;
    const ms = navigator.mediaSession;
    const safeRegister = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Some browsers reject specific optional MediaSession handlers
      }
    };

    safeRegister("play", () => playNow());
    safeRegister("pause", () => pauseImmediate());
    safeRegister("previoustrack", () => prevTrack());
    safeRegister("nexttrack", () => nextTrack());
    safeRegister("seekto", (details) => {
      if (typeof details.seekTime !== "number" || !Number.isFinite(details.seekTime)) return;
      const target = Math.max(0, details.seekTime);
      const activeAudio = activeEngineRef.current === "html5" ? getActiveHtml5Audio() : null;
      if (details.fastSeek && activeAudio && typeof activeAudio.fastSeek === "function") {
        try {
          activeAudio.fastSeek(target);
          setCurrentTime(target);
          emitPlaybackClock("seeked", target);
          return;
        } catch {
          // Fall through to standard seek
        }
      }
      seek(target);
    });
    safeRegister("seekbackward", (details) => {
      const offset = typeof details.seekOffset === "number" && details.seekOffset > 0 ? details.seekOffset : 10;
      seek(Math.max(0, stateRef.current.currentTime - offset));
    });
    safeRegister("seekforward", (details) => {
      const offset = typeof details.seekOffset === "number" && details.seekOffset > 0 ? details.seekOffset : 10;
      const dur = stateRef.current.duration || 0;
      const nextPos = stateRef.current.currentTime + offset;
      seek(dur > 0 ? Math.min(dur, nextPos) : nextPos);
    });
    safeRegister("stop", () => {
      pauseImmediate();
      seek(0);
    });
  }, [emitPlaybackClock, getActiveHtml5Audio, hasActiveTrack, nextTrack, pauseImmediate, playNow, prevTrack, seek]);

  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !("mediaSession" in navigator) ||
      typeof navigator.mediaSession.setPositionState !== "function"
    ) {
      return;
    }
    if (!currentTrack || !Number.isFinite(duration) || duration <= 0) return;
    if (!Number.isFinite(currentTime) || currentTime < 0) return;
    try {
      const engineRate =
        activeEngineRef.current === "html5"
          ? getActiveHtml5Audio()?.playbackRate || 1
          : youtubePlayerAdapter.getPlaybackRate();
      const safeRate = Number.isFinite(engineRate) && engineRate > 0 ? engineRate : 1;
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: safeRate,
        position: Math.max(0, Math.min(currentTime, duration)),
      });
    } catch {
      // Ignore transient seek states
    }
  }, [currentTime, currentTrack, duration, getActiveHtml5Audio]);

  // Auto-Mix Core Mix Window monitor, Deck B pre-bufferer, & dual-deck crossfade handoff
  useEffect(() => {
    autoMixTriggeredIdRef.current = null;
    autoMixTriggeredReqRef.current = null;
    prewarmedNextIdRef.current = null;
    skippedAvoidSegmentIdsRef.current.clear();
    lastAvoidSkipMsRef.current = 0;
    cleanupCrossfadeDeckB();
    setIsTransitionFading(false);
    setTransitionProgress(0);
    setTransitionStage("idle");
    setIsFullTrackOverride(false);
    if (currentTrack) {
      cacheCoreMixAnalysis(currentTrack);
    }
    // Restore master volume smoothly when track switches
    const targetVol = stateRef.current.isMuted ? 0 : stateRef.current.volume;
    if (activeEngineRef.current === "youtube") {
      youtubePlayerAdapter.setVolume(targetVol);
    } else {
      const audio = getActiveHtml5Audio();
      if (audio) audio.volume = targetVol;
    }
  }, [cleanupCrossfadeDeckB, currentTrack?.id, getActiveHtml5Audio]);

  const prewarmStandbyCandidate = useCallback(
    (cand: Song) => {
      if (!cand) return;
      const nextStartSec = stateRef.current.autoMixEnabled
        ? resolveCoreMixWindow(cand, cand.duration).startSec
        : 0;

      if (cand.youtubeVideoId) {
        void youtubePlayerAdapter.prewarmNext(cand.youtubeVideoId, nextStartSec);
      } else if (
        (cand.playbackSource === "jamendo_stream" || cand.playbackSource === "itunes_preview") &&
        cand.audioUrl &&
        prewarmedHtml5UrlRef.current !== cand.audioUrl
      ) {
        try {
          prewarmedHtml5UrlRef.current = cand.audioUrl;
          const standbyAudio = prewarmedHtml5AudioRef.current || new Audio();
          standbyAudio.crossOrigin = "anonymous";
          standbyAudio.preload = "auto";
          standbyAudio.src = cand.audioUrl;
          standbyAudio.volume = 0;
          if (nextStartSec > 0.5) {
            const seekStandby = () => {
              try {
                standbyAudio.currentTime = nextStartSec;
              } catch {
                // ignore standby seek failure
              }
            };
            if (standbyAudio.readyState >= 1) {
              seekStandby();
            } else {
              standbyAudio.addEventListener("loadedmetadata", seekStandby, { once: true });
            }
          }
          standbyAudio.load();
          prewarmedHtml5AudioRef.current = standbyAudio;
        } catch {
          // ignore standby HTML5 prebuffer failure
        }
      }
    },
    []
  );

  // Pre-resolve & pre-buffer Deck B immediately while Deck A plays
  useEffect(() => {
    if (!isPlaying || !currentTrack || isBuffering) return;

    const upcomingOffsets = [1, 2];
    for (const offset of upcomingOffsets) {
      const targetIdx =
        currentIndex + offset < queue.length
          ? currentIndex + offset
          : repeatMode === "all" && queue.length > 1
            ? (currentIndex + offset) % queue.length
            : -1;
      const cand = targetIdx >= 0 ? queue[targetIdx] : null;
      if (!cand) continue;

      if (!cand.audioUrl && !cand.youtubeVideoId && prewarmedNextIdRef.current !== cand.id) {
        if (offset === 1) prewarmedNextIdRef.current = cand.id;
        const prewarmReqId = playRequestIdRef.current;
        void musicService
          .resolvePlayback(cand.id)
          .then((resolved) => {
            if (
              prewarmReqId !== playRequestIdRef.current ||
              stateRef.current.queue.length === 0 ||
              !stateRef.current.isPlaying
            ) {
              return;
            }
            if (!resolved.fullPlaybackAvailable && !resolved.audioUrl) return;
            const enrichedCand: Song = {
              ...cand,
              provider:
                resolved.playbackSource === "jamendo_stream"
                  ? "jamendo"
                  : resolved.playbackSource === "itunes_preview"
                    ? "itunes"
                    : "youtube",
              providerTrackId: resolved.providerTrackId,
              audioUrl: resolved.audioUrl || cand.audioUrl,
              youtubeVideoId: resolved.youtubeVideoId || cand.youtubeVideoId,
              fallbackYoutubeVideoIds: resolved.fallbackYoutubeVideoIds,
              playbackSource: resolved.playbackSource,
              playbackType: resolved.playbackType,
              isPreviewOnly: resolved.playbackType === "preview",
              fullPlaybackAvailable: resolved.fullPlaybackAvailable,
              duration: resolved.durationSec || cand.duration,
            };
            setQueue((prev) => prev.map((item) => (item.id === cand.id ? enrichedCand : item)));
            if (offset === 1) {
              prewarmStandbyCandidate(enrichedCand);
            }
          })
          .catch(() => {});
      }

      if (offset === 1 && (cand.youtubeVideoId || cand.audioUrl)) {
        prewarmStandbyCandidate(cand);
      }
    }
  }, [
    currentIndex,
    currentTrack,
    isBuffering,
    isPlaying,
    prewarmStandbyCandidate,
    queue,
    repeatMode,
  ]);

  // Real-time event-driven Core Mix Window enforcer (called directly from audio timeupdate/playing events)
  coreMixMonitorRef.current = (posSec: number, durOverrideSec?: number) => {
    const s = stateRef.current;
    if (!s.autoMixEnabled || !s.isPlaying || s.isBuffering || isPauseFadingRef.current) return;
    const track = s.queue[s.currentIndex];
    if (!track) return;

    const triggerKey = `${playRequestIdRef.current}:${track.id}`;
    const effDur = durOverrideSec && durOverrideSec > 0 ? durOverrideSec : s.duration || track.duration || 210;

    const nextIdx =
      s.currentIndex + 1 < s.queue.length
        ? s.currentIndex + 1
        : s.repeatMode === "all" && s.queue.length > 1
          ? 0
          : -1;
    const nextSong = nextIdx >= 0 ? s.queue[nextIdx] : null;

    const decision = evaluateCoreMixPlaybackTick({
      track,
      currentTimeSec: posSec,
      durationSec: effDur,
      nextTrack: nextSong,
      hasEnteredWindow: hasEnteredCoreWindowRef.current,
      alreadyTriggered:
        autoMixTriggeredReqRef.current === triggerKey ||
        autoMixTriggeredIdRef.current === track.id,
      isPlaying: s.isPlaying,
      isBuffering: s.isBuffering,
      isSeeking: isSeekingRef.current,
      isTransitionFading,
      lastAvoidSkipMs: lastAvoidSkipMsRef.current,
      nowMs: Date.now(),
      skippedAvoidIds: skippedAvoidSegmentIdsRef.current,
      crossfadeMode: autoMixCrossfadeMode,
      manualCrossfadeSec: s.autoMixTransitionSec,
      intensity: autoMixIntensity,
    });

    if (
      !hasEnteredCoreWindowRef.current &&
      decision.window.startSec > 2 &&
      posSec >= decision.window.startSec - 1.5
    ) {
      hasEnteredCoreWindowRef.current = true;
    }

    if (decision.action === "noop") return;

    if (decision.action === "enforce_in_boundary") {
      hasEnteredCoreWindowRef.current = true;
      isSeekingRef.current = true;
      const seekIn = decision.seekToSec;
      samplePlaybackProgress({
        allowCommit: false,
        resetToPos: seekIn,
        nextActive: true,
      });
      if (activeEngineRef.current === "youtube") {
        youtubePlayerAdapter.seekTo(seekIn);
      } else {
        const audio = getActiveHtml5Audio();
        if (audio) audio.currentTime = seekIn;
      }
      isSeekingRef.current = false;
      setCurrentTime(seekIn);
      emitPlaybackClock("seeked", seekIn);
      return;
    }

    if (decision.action === "skip_avoid_segment") {
      skippedAvoidSegmentIdsRef.current.add(decision.segmentId);
      lastAvoidSkipMsRef.current = Date.now();
      const jumpTo = decision.jumpToSec;
      samplePlaybackProgress({
        allowCommit: true,
        flushLibrary: true,
        overridePos: posSec,
        resetToPos: jumpTo,
        nextActive: true,
      });
      isSeekingRef.current = true;
      if (activeEngineRef.current === "youtube") {
        youtubePlayerAdapter.setRawOutputVolume((s.isMuted ? 0 : s.volume) * 0.25);
        youtubePlayerAdapter.seekTo(jumpTo);
        rampOutputVolumeToTarget(0.25, 180);
      } else {
        const audio = getActiveHtml5Audio();
        if (audio) {
          audio.volume = (s.isMuted ? 0 : s.volume) * 0.25;
          audio.currentTime = jumpTo;
          rampOutputVolumeToTarget(0.25, 180);
        }
      }
      isSeekingRef.current = false;
      setCurrentTime(jumpTo);
      emitPlaybackClock("seeked", jumpTo);
      return;
    }

    if (decision.action === "prepare_next") {
      if (webAudioCtxRef.current?.state === "suspended") {
        void webAudioCtxRef.current.resume().catch(() => {});
      }
      if (nextSong) {
        prewarmStandbyCandidate(nextSong);
      }
      if (transitionStage !== "preparing") {
        setTransitionStage("preparing");
        setTransitionProgress(0);
        setIsTransitionFading(false);
      }
      return;
    }

    if (decision.action === "crossfade" && nextSong) {
      setIsTransitionFading(true);
      setTransitionStage("crossfading");
      setTransitionProgress(decision.progress);

      const baseVol = s.isMuted ? 0 : s.volume;
      if (activeEngineRef.current === "youtube") {
        youtubePlayerAdapter.setVolume(Math.max(0, baseVol * decision.deckAGain));
      } else {
        const audio = getActiveHtml5Audio();
        if (audio) audio.volume = Math.max(0, baseVol * decision.deckAGain);
      }

      const canDualHtml5Overlap =
        activeEngineRef.current === "html5" &&
        Boolean(nextSong.audioUrl) &&
        (nextSong.playbackSource === "jamendo_stream" || nextSong.playbackSource === "itunes_preview");

      if (canDualHtml5Overlap && nextSong.audioUrl) {
        if (crossfadeTrackIdRef.current !== nextSong.id) {
          crossfadeTrackIdRef.current = nextSong.id;
          const deckB =
            prewarmedHtml5AudioRef.current && prewarmedHtml5UrlRef.current === nextSong.audioUrl
              ? prewarmedHtml5AudioRef.current
              : new Audio();
          if (deckB.src !== nextSong.audioUrl) {
            deckB.crossOrigin = "anonymous";
            deckB.preload = "auto";
            deckB.src = nextSong.audioUrl;
          }
          deckB.volume = 0;
          const nextEntrySec = decision.nextStartSec;
          const startDeckB = () => {
            if (crossfadeTrackIdRef.current !== nextSong.id) return;
            try {
              if (nextEntrySec > 0.5 && Math.abs((deckB.currentTime || 0) - nextEntrySec) > 1.2) {
                deckB.currentTime = nextEntrySec;
              }
            } catch {
              // ignore seek race
            }
            void deckB.play().catch(() => {
              try {
                deckB.removeAttribute("crossorigin");
                deckB.load();
                deckB.volume = Math.max(0, baseVol * decision.deckBGain);
                void deckB.play().catch(() => {});
              } catch {
                // ignore
              }
            });
          };
          crossfadeDeckBRef.current = deckB;
          if (deckB.readyState >= 1) {
            startDeckB();
          } else {
            deckB.addEventListener("loadedmetadata", startDeckB, { once: true });
            deckB.load();
          }
        }
        if (crossfadeDeckBRef.current) {
          crossfadeDeckBRef.current.volume = Math.max(0, Math.min(1, baseVol * decision.deckBGain));
        }
      }
      return;
    }

    if (decision.action === "complete_transition") {
      autoMixTriggeredReqRef.current = triggerKey;
      autoMixTriggeredIdRef.current = track.id;
      setIsTransitionFading(false);
      setTransitionStage("completing");
      setTransitionProgress(1);

      const deckB = crossfadeDeckBRef.current;
      const promotedDeckBOffset =
        deckB &&
        !deckB.paused &&
        Number.isFinite(deckB.currentTime) &&
        deckB.currentTime >= Math.max(0, decision.nextStartSec - 0.5)
          ? deckB.currentTime
          : undefined;

      if (deckB) {
        try {
          if (tailFadeIntervalRef.current) {
            window.clearInterval(tailFadeIntervalRef.current);
          }
          let step = 0;
          const totalSteps = 5;
          const startBVol = deckB.volume;
          crossfadeDeckBRef.current = null;
          crossfadeTrackIdRef.current = null;
          tailFadeIntervalRef.current = window.setInterval(() => {
            step += 1;
            deckB.volume = Math.max(0, startBVol * (1 - step / totalSteps));
            if (step >= totalSteps) {
              deckB.pause();
              deckB.src = "";
              if (tailFadeIntervalRef.current) {
                window.clearInterval(tailFadeIntervalRef.current);
                tailFadeIntervalRef.current = null;
              }
            }
          }, 50);
        } catch {
          cleanupCrossfadeDeckB();
        }
      } else if (
        activeEngineRef.current === "html5" &&
        nextSong?.playbackSource === "jamendo_stream" &&
        !(typeof document !== "undefined" && document.hidden)
      ) {
        const activeAudio = getActiveHtml5Audio();
        if (activeAudio && activeAudio.src) {
          try {
            if (tailFadeIntervalRef.current) {
              window.clearInterval(tailFadeIntervalRef.current);
            }
            const tail = new Audio(activeAudio.src);
            if (!usingFallbackAudioRef.current) {
              tail.crossOrigin = "anonymous";
            }
            tail.currentTime = activeAudio.currentTime;
            tail.volume = activeAudio.volume;
            void tail.play().catch(() => {});
            let step = 0;
            const totalSteps = 8;
            const startTailVol = tail.volume;
            tailFadeIntervalRef.current = window.setInterval(() => {
              step += 1;
              tail.volume = Math.max(0, startTailVol * (1 - step / totalSteps));
              if (step >= totalSteps) {
                tail.pause();
                tail.src = "";
                if (tailFadeIntervalRef.current) {
                  window.clearInterval(tailFadeIntervalRef.current);
                  tailFadeIntervalRef.current = null;
                }
              }
            }, 70);
          } catch {
            // ignore tail clone failure
          }
        }
      }

      if (typeof promotedDeckBOffset === "number" && nextIdx >= 0) {
        void loadAndPlayIndex(s.queue, nextIdx, promotedDeckBOffset);
      } else if (nextIdx >= 0 && nextSong) {
        void loadAndPlayIndex(s.queue, nextIdx, decision.nextStartSec);
      } else {
        nextTrack();
      }
      return;
    }

    if (decision.action === "complete_queue_end") {
      autoMixTriggeredReqRef.current = triggerKey;
      autoMixTriggeredIdRef.current = track.id;
      nextTrack();
      return;
    }

    if (decision.action === "reset_idle" && transitionStage !== "idle") {
      setIsTransitionFading(false);
      setTransitionProgress(0);
      setTransitionStage("idle");
    }
  };

  // Clear crossfade state cleanly whenever DJ auto-mix turns off or playback pauses
  useEffect(() => {
    if (!autoMixEnabled || !isPlaying || !currentTrack) {
      cleanupCrossfadeDeckB();
      setIsTransitionFading(false);
      setTransitionProgress(0);
      setTransitionStage("idle");
    }
  }, [autoMixEnabled, cleanupCrossfadeDeckB, currentTrack, isPlaying]);

  const getPlaybackTime = useCallback(
    () => ({
      currentTime: stateRef.current.currentTime,
      duration: stateRef.current.duration,
    }),
    []
  );

  const getExactPlaybackTime = useCallback(() => {
    const engine = activeEngineRef.current;
    if (engine === "youtube") {
      const ytTime = youtubePlayerAdapter.getCurrentTime();
      if (Number.isFinite(ytTime) && ytTime >= 0) return ytTime;
    } else if (engine === "html5") {
      const audio = getActiveHtml5Audio();
      if (audio && Number.isFinite(audio.currentTime) && audio.currentTime >= 0) {
        return audio.currentTime;
      }
    }
    return stateRef.current.currentTime;
  }, [getActiveHtml5Audio]);

  const playerContextValue = useMemo<AudioPlayerContextValue>(
    () => ({
      currentTrack,
      queue,
      currentIndex,
      isPlaying,
      isBuffering,
      playbackStatus,
      activeEngine,
      volume,
      isMuted,
      isShuffle,
      repeatMode,
      isFullScreenOpen,
      isQueueOpen,
      eqSettings,
      eqSupported,
      eqUnsupportedReason,
      isGeneratingAiMix,
      autoMixEnabled,
      autoMixPlayBestSection,
      avoidTuneEnabled,
      avoidStartingEnabled,
      autoMixTransitionSec,
      autoMixIntensity,
      autoMixCrossfadeMode,
      isTransitionFading,
      transitionProgress,
      transitionStage,
      isFullTrackOverride,
      providerCapabilities,
      setAutoMixEnabled,
      setAutoMixPlayBestSection,
      setAvoidTuneEnabled,
      setAvoidStartingEnabled,
      setAutoMixTransitionSec,
      setAutoMixIntensity,
      setAutoMixCrossfadeMode,
      playCurrentTrackFull,
      playTrack,
      togglePlay,
      pause,
      nextTrack,
      prevTrack,
      seek,
      getPlaybackTime,
      getExactPlaybackTime,
      subscribePlaybackClock,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      addToQueue,
      playNextInQueue,
      removeFromQueue,
      reorderQueue,
      saveQueueAsPlaylist,
      clearQueue,
      endPlaybackSession,
      setQueueAndPlay,
      setDjQueueAndPlay,
      updateQueueTrackWindow,
      applyTrackRangesPatch,
      replaceUpcomingQueue,
      setFullScreenOpen,
      setQueueOpen,
      setEqEnabled,
      setEqPreset,
      setEqBandGain,
      triggerAiMix,
      playlistPickerSong,
      openPlaylistPicker,
      infoSong,
      openTrackInfo,
      currentLyrics,
      lyricsLoading,
    }),
    [
      currentTrack,
      queue,
      currentIndex,
      isPlaying,
      isBuffering,
      playbackStatus,
      activeEngine,
      volume,
      isMuted,
      isShuffle,
      repeatMode,
      isFullScreenOpen,
      isQueueOpen,
      eqSettings,
      eqSupported,
      eqUnsupportedReason,
      isGeneratingAiMix,
      autoMixEnabled,
      autoMixPlayBestSection,
      avoidTuneEnabled,
      avoidStartingEnabled,
      autoMixTransitionSec,
      autoMixIntensity,
      autoMixCrossfadeMode,
      isTransitionFading,
      transitionProgress,
      transitionStage,
      isFullTrackOverride,
      providerCapabilities,
      setAutoMixEnabled,
      setAutoMixPlayBestSection,
      setAvoidTuneEnabled,
      setAvoidStartingEnabled,
      setAutoMixTransitionSec,
      setAutoMixIntensity,
      setAutoMixCrossfadeMode,
      playCurrentTrackFull,
      playTrack,
      togglePlay,
      pause,
      nextTrack,
      prevTrack,
      seek,
      getPlaybackTime,
      getExactPlaybackTime,
      subscribePlaybackClock,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      addToQueue,
      playNextInQueue,
      removeFromQueue,
      reorderQueue,
      saveQueueAsPlaylist,
      clearQueue,
      endPlaybackSession,
      setQueueAndPlay,
      setDjQueueAndPlay,
      updateQueueTrackWindow,
      applyTrackRangesPatch,
      replaceUpcomingQueue,
      setFullScreenOpen,
      setQueueOpen,
      setEqEnabled,
      setEqPreset,
      setEqBandGain,
      triggerAiMix,
      playlistPickerSong,
      openPlaylistPicker,
      infoSong,
      openTrackInfo,
      currentLyrics,
      lyricsLoading,
    ]
  );

  const progressContextValue = useMemo<AudioPlayerProgressValue>(
    () => ({
      currentTime,
      duration,
      activeLyricIndex,
    }),
    [currentTime, duration, activeLyricIndex]
  );

  return (
    <AudioPlayerContext.Provider value={playerContextValue}>
      <AudioPlayerProgressContext.Provider value={progressContextValue}>
        {children}
      </AudioPlayerProgressContext.Provider>
      {/* Persistent app-level HTML5 Audio elements (never recreated/destroyed on route changes) */}
      <audio
        ref={directAudioRef}
        preload="auto"
        aria-hidden="true"
        className="hidden"
      />
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="auto"
        aria-hidden="true"
        className="hidden"
      />
      {/* Single hidden official YouTube IFrame mount managed solely by OVARA's player controller */}
      <div
        ref={ytContainerRef}
        aria-hidden="true"
        className="fixed bottom-0 right-0 w-[240px] h-[135px] opacity-0 pointer-events-none -z-10 overflow-hidden"
      />
    </AudioPlayerContext.Provider>
  );
}

export function useAudioPlayer() {
  const ctx = useContext(AudioPlayerContext);
  if (!ctx) throw new Error("useAudioPlayer must be used within AudioPlayerProvider");
  return ctx;
}

export function useAudioProgress() {
  const ctx = useContext(AudioPlayerProgressContext);
  if (!ctx) throw new Error("useAudioProgress must be used within AudioPlayerProvider");
  return ctx;
}
