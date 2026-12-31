import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  Disc3,
  Loader2,
  Lock,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Sliders,
  ThumbsDown,
  Trash2,
  Unlock,
  Users,
  X,
} from "lucide-react";
import { DJ_MODES, HERO_DJ_IMAGE } from "../../utils/catalog";
import type {
  DjArtistOption,
  DjModeId,
  DjSessionResponse,
  SkippedTrackFeedback,
  Song,
} from "../../types/music";
import { aiService } from "../../services/aiService";
import { musicService } from "../../services/musicService";
import { api, extractApiError } from "../../services/api";
import { useAudioPlayer, useAudioProgress } from "../../context/AudioPlayerContext";
import { useLibrary } from "../../context/LibraryContext";
import { useToast } from "../../context/ToastContext";
import { Artwork } from "../../components/common/Artwork";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { TrackOptionsMenu } from "../../components/common/TrackOptionsMenu";
import { LiveDjConsole } from "../../components/dj/LiveDjConsole";
import { formatTime } from "../../utils/format";
import { toRenderableText } from "../../utils/errorUtils";

const DJ_SESSION_STORAGE_KEY = "ovara_ai_dj_session_v2";
const QUEUE_WAVEFORM_BARS = 56;

const RETRO_DECADES: Array<{ id: string; label: string }> = [
  { id: "all", label: "All Retro" },
  { id: "70s", label: "70s" },
  { id: "80s", label: "80s" },
  { id: "90s", label: "90s" },
];

const PREPARATION_STEPS = [
  "Choosing songs for your mode",
  "Finding best song moments",
  "Matching tempo & energy",
  "Preparing your mix",
];

interface PersistedDjSession {
  mode: DjModeId;
  retroDecade: string;
  selectedArtists: string[];
  strictArtistsOnly: boolean;
  moodInput: string;
  session: DjSessionResponse | null;
  lockedIds: string[];
  skippedTracks: SkippedTrackFeedback[];
  transitionCues: Record<string, number>;
  agentMessage: string;
}

function readPersistedDjSession(): Partial<PersistedDjSession> | null {
  try {
    const raw = sessionStorage.getItem(DJ_SESSION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<PersistedDjSession>;
  } catch {
    return null;
  }
}

function buildMiniWaveform(seedText: string): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < QUEUE_WAVEFORM_BARS; i += 1) {
    hash ^= i * 31 + 17;
    hash = Math.imul(hash, 16777619);
    const norm = ((hash >>> 0) % 1000) / 1000;
    const envelope = Math.sin((i / QUEUE_WAVEFORM_BARS) * Math.PI) * 0.42 + 0.58;
    bars.push(Number(Math.max(0.2, Math.min(1, (0.28 + norm * 0.72) * envelope)).toFixed(3)));
  }
  return bars;
}

export function AiDjPage() {
  const navigate = useNavigate();
  const {
    currentTrack,
    isPlaying,
    isTransitionFading,
    isFullTrackOverride,
    providerCapabilities,
    setAutoMixEnabled,
    playCurrentTrackFull,
    playTrack,
    togglePlay,
    seek,
    setDjQueueAndPlay,
    updateQueueTrackWindow,
    replaceUpcomingQueue,
    addToQueue,
    playNextInQueue,
    setFullScreenOpen,
  } = useAudioPlayer();
  const { currentTime, duration } = useAudioProgress();
  const { createPlaylist, recentlyPlayed } = useLibrary();
  const { showToast } = useToast();

  const saved = useMemo(() => readPersistedDjSession(), []);
  const validMode = DJ_MODES.some((m) => m.id === saved?.mode)
    ? (saved!.mode as DjModeId)
    : "Party";

  const [selectedMode, setSelectedMode] = useState<DjModeId>(validMode);
  const [retroDecade, setRetroDecade] = useState<string>(saved?.retroDecade || "all");
  const [selectedArtists, setSelectedArtists] = useState<string[]>(
    Array.isArray(saved?.selectedArtists) ? saved.selectedArtists : []
  );
  const [strictArtistsOnly, setStrictArtistsOnly] = useState<boolean>(
    Boolean(saved?.strictArtistsOnly)
  );
  const [moodInput, setMoodInput] = useState<string>(saved?.moodInput || "");

  // Dynamic artist directory state
  const [artistOptions, setArtistOptions] = useState<DjArtistOption[]>([]);
  const [artistSearch, setArtistSearch] = useState("");
  const [loadingArtists, setLoadingArtists] = useState(false);

  const [session, setSession] = useState<DjSessionResponse | null>(saved?.session || null);
  const [lockedIds, setLockedIds] = useState<string[]>(saved?.lockedIds || []);
  const [skippedTracks, setSkippedTracks] = useState<SkippedTrackFeedback[]>(
    saved?.skippedTracks || []
  );
  const [transitionCues, setTransitionCues] = useState<Record<string, number>>(
    saved?.transitionCues || {}
  );
  const [agentMessage, setAgentMessage] = useState<string>(
    saved?.agentMessage ||
      "Pick a mode, choose artists if you'd like, and press START DJ."
  );
  const [expandedEditId, setExpandedEditId] = useState<string | null>(null);

  const [isLiveConsoleOpen, setIsLiveConsoleOpen] = useState(false);
  const [startingDj, setStartingDj] = useState(false);
  const [prepStepIndex, setPrepStepIndex] = useState(0);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [seenIds, setSeenIds] = useState<string[]>([]);
  const [seenNextIds, setSeenNextIds] = useState<string[]>([]);
  const [seenTitles, setSeenTitles] = useState<string[]>([]);
  const [lastSeedId, setLastSeedId] = useState<string | null>(null);

  const [nextSuggestions, setNextSuggestions] = useState<Song[]>([]);
  const [loadingNext, setLoadingNext] = useState(false);
  const [nextError, setNextError] = useState<string | null>(null);

  // Quick Add Song modal for prepared queue view
  const [showAddSongModal, setShowAddSongModal] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [addResults, setAddResults] = useState<Song[]>([]);
  const [loadingAddSearch, setLoadingAddSearch] = useState(false);

  const configSectionRef = useRef<HTMLFormElement | null>(null);
  const currentTrackIdRef = useRef<string | null>(currentTrack?.id ?? null);
  currentTrackIdRef.current = currentTrack?.id ?? null;
  const sessionRef = useRef<DjSessionResponse | null>(session);
  sessionRef.current = session;
  const activeModeMeta = DJ_MODES.find((m) => m.id === selectedMode) || DJ_MODES[0];
  const lockedSet = useMemo(() => new Set(lockedIds), [lockedIds]);

  const selectedArtistNormalizedSet = useMemo(
    () => new Set(selectedArtists.map((a) => a.trim().toLowerCase())),
    [selectedArtists]
  );

  // Persist active session state cleanly across navigation
  useEffect(() => {
    try {
      const payload: PersistedDjSession = {
        mode: selectedMode,
        retroDecade,
        selectedArtists,
        strictArtistsOnly,
        moodInput,
        session,
        lockedIds,
        skippedTracks: skippedTracks.slice(-35),
        transitionCues,
        agentMessage,
      };
      sessionStorage.setItem(DJ_SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    agentMessage,
    lockedIds,
    moodInput,
    retroDecade,
    selectedArtists,
    selectedMode,
    session,
    skippedTracks,
    strictArtistsOnly,
    transitionCues,
  ]);

  // Fetch dynamic artist directory whenever mode or search changes
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoadingArtists(true);
      try {
        const list = await aiService.getDjArtists({
          mode: selectedMode,
          q: artistSearch.trim() || undefined,
          limit: 60,
        });
        if (!cancelled) {
          setArtistOptions(list);
        }
      } catch {
        if (!cancelled) {
          setArtistOptions([]);
        }
      } finally {
        if (!cancelled) setLoadingArtists(false);
      }
    }, artistSearch.trim() ? 180 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [artistSearch, selectedMode]);

  const activeDeckIndex = useMemo(() => {
    if (!session || session.tracks.length === 0) return -1;
    if (!currentTrack) return 0;
    const idx = session.tracks.findIndex((t) => t.id === currentTrack.id);
    return idx >= 0 ? idx : 0;
  }, [currentTrack, session]);

  useEffect(() => {
    if (!startingDj) {
      setPrepStepIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setPrepStepIndex((prev) => (prev < PREPARATION_STEPS.length - 1 ? prev + 1 : prev));
    }, 340);
    return () => window.clearInterval(timer);
  }, [startingDj]);

  const handleSelectMode = (modeId: DjModeId) => {
    const isPrevSample = DJ_MODES.some((m) => m.samplePrompt === moodInput.trim());
    const nextModeMeta = DJ_MODES.find((m) => m.id === modeId) || DJ_MODES[0];
    setSelectedMode(modeId);
    if (!moodInput.trim() || isPrevSample) {
      setMoodInput(nextModeMeta.samplePrompt);
    }
  };

  const handleToggleArtist = (artistName: string) => {
    const norm = artistName.trim().toLowerCase();
    setSelectedArtists((prev) => {
      const exists = prev.some((item) => item.trim().toLowerCase() === norm);
      if (exists) {
        return prev.filter((item) => item.trim().toLowerCase() !== norm);
      }
      return [...prev, artistName.trim()];
    });
  };

  const handleStartDj = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setStartingDj(true);
    setSessionError(null);

    try {
      const recentIds = recentlyPlayed.slice(0, 18).map((s) => s.id);
      const result = await aiService.startDjSession({
        mode: selectedMode,
        retroDecade: selectedMode === "Retro" ? retroDecade : undefined,
        selectedArtists,
        strictArtistsOnly: selectedArtists.length > 0 ? strictArtistsOnly : false,
        mood: moodInput.trim() || activeModeMeta.samplePrompt,
        playBestSection: true,
        currentTrack: currentTrack
          ? {
              id: currentTrack.id,
              title: currentTrack.title,
              artist: currentTrack.artist,
              singer: currentTrack.singer,
              artists: currentTrack.artists,
              genre: currentTrack.genre,
              releaseYear: currentTrack.releaseYear,
              language: currentTrack.language,
              album: currentTrack.album,
              bpm: currentTrack.bpm,
            }
          : undefined,
        excludeIds: Array.from(new Set([...seenIds.slice(-30), ...recentIds])),
        excludeTitles: seenTitles.slice(-18),
        skippedTracks,
      });

      setSession(result);
      setLockedIds([]);
      setTransitionCues({});
      setAgentMessage(result.agentMessage);

      if (result.tracks.length === 0) {
        setSessionError(
          "No tracks matched your selection. Try choosing another artist or mode."
        );
        return;
      }

      setSeenIds((prev) => [...prev, ...result.tracks.map((t) => t.id)].slice(-60));
      setSeenTitles((prev) => [...prev, ...result.tracks.map((t) => t.title)].slice(-40));

      setDjQueueAndPlay(result.tracks, 0, {
        autoMix: true,
        playBestSection: true,
        transitionDurationSec: result.transitionDurationSec || 4,
      });
      setIsLiveConsoleOpen(true);
      showToast(`${result.title} — ${result.tracks.length} tracks ready`, "success");

      // Silently enrich any unverified upcoming tracks (Deck B+) without interrupting active Deck A
      const activeDeckId = result.tracks[0]?.id;
      const pendingUpcoming = result.tracks
        .slice(1)
        .filter((t) => t.activeSectionConfidence === "estimated_unverified");
      if (pendingUpcoming.length > 0) {
        void aiService
          .analyzeBatchTracks({
            tracks: pendingUpcoming,
            mode: result.mode,
            phase: result.phase,
            transitionPreset: result.transitionPreset || "normal",
            playBestSection: true,
          })
          .then((updates) => {
            if (!updates.length) return;
            const currentSess = sessionRef.current;
            if (!currentSess || currentSess.sessionId !== result.sessionId) return;
            const byId = new Map(updates.map((u) => [u.id, u]));
            const liveId = currentTrackIdRef.current || activeDeckId;
            const upgradedTracks = currentSess.tracks.map((t, idx) => {
              if (idx === 0 || t.id === liveId) return t;
              const patch = byId.get(t.id);
              return patch ? { ...t, ...patch } : t;
            });
            setSession((prev) => {
              if (!prev || prev.sessionId !== result.sessionId) return prev;
              return { ...prev, tracks: upgradedTracks };
            });
            const pivotIdx = liveId ? upgradedTracks.findIndex((t) => t.id === liveId) : 0;
            if (pivotIdx >= 0) {
              replaceUpcomingQueue(upgradedTracks.slice(pivotIdx + 1));
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      setSessionError(extractApiError(err, "Could not prepare DJ session queue."));
    } finally {
      setStartingDj(false);
    }
  };

  const syncAudioUpcomingAfterSessionEdit = useCallback(
    (updatedTracks: Song[], pivotId?: string) => {
      const targetId = pivotId || currentTrackIdRef.current;
      if (!targetId) return;
      const pivotIdx = updatedTracks.findIndex((t) => t.id === targetId);
      if (pivotIdx >= 0) {
        replaceUpcomingQueue(updatedTracks.slice(pivotIdx + 1));
      }
    },
    [replaceUpcomingQueue]
  );

  const handleRegenerateUpcoming = useCallback(async () => {
    if (!session || isRegenerating) return;
    setIsRegenerating(true);
    try {
      const currIdx = Math.max(0, activeDeckIndex);
      const activeOrFirst = session.tracks[currIdx];
      const keptPrefix = session.tracks.slice(0, currIdx + 1);
      const upcomingCurrent = session.tracks.slice(currIdx + 1);

      const lockedUpcoming = upcomingCurrent
        .map((song, relIdx) => ({ index: relIdx, song }))
        .filter((entry) => lockedSet.has(entry.song.id));

      const remainingNeeded = Math.max(5, upcomingCurrent.length);
      const excludeIds = Array.from(
        new Set([
          ...keptPrefix.map((t) => t.id),
          ...skippedTracks.map((s) => s.id).filter((id): id is string => Boolean(id)),
          ...recentlyPlayed.slice(0, 12).map((s) => s.id),
        ])
      );

      const regenerated = await aiService.regenerateDjSession({
        mode: selectedMode,
        retroDecade: selectedMode === "Retro" ? retroDecade : undefined,
        selectedArtists,
        strictArtistsOnly: selectedArtists.length > 0 ? strictArtistsOnly : false,
        trackCount: remainingNeeded,
        mood: moodInput.trim() || activeModeMeta.samplePrompt,
        playBestSection: true,
        currentTrack: activeOrFirst
          ? {
              id: activeOrFirst.id,
              title: activeOrFirst.title,
              artist: activeOrFirst.artist,
              singer: activeOrFirst.singer,
              artists: activeOrFirst.artists,
              genre: activeOrFirst.genre,
              releaseYear: activeOrFirst.releaseYear,
              language: activeOrFirst.language,
              album: activeOrFirst.album,
              bpm: activeOrFirst.bpm,
            }
          : undefined,
        excludeIds,
        skippedTracks,
        lockedTracks: lockedUpcoming,
      });

      const mergedTracks = [...keptPrefix, ...regenerated.tracks];
      const nextMsg =
        lockedUpcoming.length > 0
          ? `Updated ${regenerated.tracks.length} upcoming tracks while keeping ${lockedUpcoming.length} locked picks.`
          : `Refreshed ${regenerated.tracks.length} tracks in ${selectedMode} Mode.`;

      setSession({
        ...session,
        tracks: mergedTracks,
        limitationNotice: regenerated.limitationNotice,
        agentMessage: nextMsg,
      });
      setAgentMessage(nextMsg);
      syncAudioUpcomingAfterSessionEdit(mergedTracks, activeOrFirst?.id);
      showToast("Upcoming DJ queue updated", "success");
    } catch (err) {
      showToast(extractApiError(err, "Could not regenerate upcoming tracks."), "error");
    } finally {
      setIsRegenerating(false);
    }
  }, [
    activeDeckIndex,
    activeModeMeta.samplePrompt,
    isRegenerating,
    lockedSet,
    moodInput,
    recentlyPlayed,
    retroDecade,
    selectedArtists,
    selectedMode,
    session,
    showToast,
    skippedTracks,
    strictArtistsOnly,
    syncAudioUpcomingAfterSessionEdit,
  ]);

  const handleToggleLock = useCallback(
    (trackId: string) => {
      setLockedIds((prev) => {
        const exists = prev.includes(trackId);
        const next = exists ? prev.filter((id) => id !== trackId) : [...prev, trackId];
        const song = session?.tracks.find((t) => t.id === trackId);
        if (song) {
          setAgentMessage(
            exists
              ? `Unlocked "${song.title}" — AI DJ can replace it during regeneration.`
              : `Locked "${song.title}" in queue.`
          );
        }
        return next;
      });
    },
    [session?.tracks]
  );

  const handleRemoveTrack = useCallback(
    (trackId: string) => {
      if (!session) return;
      const target = session.tracks.find((t) => t.id === trackId);
      const updated = session.tracks.filter((t) => t.id !== trackId);
      setSession({ ...session, tracks: updated });
      setLockedIds((prev) => prev.filter((id) => id !== trackId));
      syncAudioUpcomingAfterSessionEdit(updated);
      if (target) {
        setAgentMessage(`Removed "${target.title}" from the upcoming DJ queue.`);
        showToast(`Removed "${target.title}"`, "default");
      }
    },
    [session, showToast, syncAudioUpcomingAfterSessionEdit]
  );

  const handleMoveTrack = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (!session) return;
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= session.tracks.length ||
        toIndex >= session.tracks.length
      ) {
        return;
      }
      const next = [...session.tracks];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      setSession({ ...session, tracks: next });
      syncAudioUpcomingAfterSessionEdit(next);
      setAgentMessage(`Moved "${moved.title}" to slot #${toIndex + 1}.`);
    },
    [session, syncAudioUpcomingAfterSessionEdit]
  );

  const handleAddTrack = useCallback(
    (song: Song, position: "next" | "end" = "end") => {
      if (!session) {
        addToQueue(song);
        return;
      }
      if (session.tracks.some((t) => t.id === song.id)) {
        showToast(`"${song.title}" is already in the DJ session`, "default");
        return;
      }
      const currIdx = Math.max(0, activeDeckIndex);
      const insertAt =
        position === "next" ? Math.min(currIdx + 1, session.tracks.length) : session.tracks.length;
      const fallbackDur = Math.max(45, Math.round(song.duration || 210));
      const newTrack: Song = {
        ...song,
        selectedStartSec: 0,
        selectedEndSec: fallbackDur,
        recommendedTransitionSec: fallbackDur,
        activeSectionLabel: "Analyzing sections...",
        activeSectionConfidence: "estimated_unverified",
        transitionDurationSec: session.transitionDurationSec || 4,
        transitionNote: "Added manually to live DJ set",
      };
      const nextTracks = [...session.tracks];
      nextTracks.splice(insertAt, 0, newTrack);
      setSession({ ...session, tracks: nextTracks });
      setLockedIds((prev) => Array.from(new Set([...prev, song.id])));
      syncAudioUpcomingAfterSessionEdit(nextTracks);
      setAgentMessage(
        `Added "${song.title}" ${position === "next" ? "to Deck B (up next)" : "to the end of set"}.`
      );
      showToast(`Added "${song.title}" to DJ session`, "success");

      void aiService
        .analyzeTrackStructure({
          song,
          mode: selectedMode,
          playBestSection: true,
        })
        .then(({ analysis, window: win }) => {
          const prevSess = sessionRef.current;
          if (!prevSess) return;
          const applyAnalysis = (tracks: Song[]) =>
            tracks.map((t) =>
              t.id === song.id
                ? {
                    ...t,
                    estimatedTempoBpm: analysis.estimatedTempoBpm ?? t.bpm,
                    bpmSource: analysis.bpmSource,
                    camelotKey: analysis.camelotKey ?? undefined,
                    energyScore: analysis.energyScore,
                    danceabilityScore: analysis.danceabilityScore,
                    sections: analysis.sections,
                    verifiedStructure: analysis.verifiedStructure,
                    selectedStartSec: win.selectedStartSec,
                    selectedEndSec: win.selectedEndSec,
                    recommendedDurationSec: win.recommendedDurationSec,
                    recommendedTransitionSec: win.selectedEndSec,
                    activeSectionLabel: win.activeSectionLabel,
                    activeSectionType: win.activeSectionType,
                    activeSectionConfidence: win.activeSectionConfidence,
                    transitionType: win.transitionType,
                    transitionDurationSec: win.transitionDurationSec,
                    transitionNote: `Added & cued: ${win.transitionNote}`,
                  }
                : t
            );
          const enrichedSnapshot = applyAnalysis(prevSess.tracks);
          setSession((prev) => {
            if (!prev) return prev;
            return { ...prev, tracks: applyAnalysis(prev.tracks) };
          });
          syncAudioUpcomingAfterSessionEdit(enrichedSnapshot);
        })
        .catch(() => {});
    },
    [
      activeDeckIndex,
      addToQueue,
      selectedMode,
      session,
      showToast,
      syncAudioUpcomingAfterSessionEdit,
    ]
  );

  const handleSkipWithLearning = useCallback(() => {
    if (!session || session.tracks.length === 0) return;
    const currIdx = Math.max(0, activeDeckIndex);
    const skipped = session.tracks[currIdx];
    const nextIdx = currIdx + 1;

    if (skipped) {
      setSkippedTracks((prev) =>
        [
          ...prev,
          {
            id: skipped.id,
            title: skipped.title,
            artist: skipped.singer || skipped.artist,
            genre: skipped.genre,
            releaseYear: skipped.releaseYear,
          },
        ].slice(-35)
      );
    }

    if (nextIdx < session.tracks.length) {
      const nextSong = session.tracks[nextIdx];
      setDjQueueAndPlay(session.tracks, nextIdx, {
        autoMix: true,
        playBestSection: true,
        transitionDurationSec: session.transitionDurationSec || 4,
      });
      setAgentMessage(
        `Skipped "${skipped?.title || "track"}" — now live: "${nextSong.title}" (${nextSong.singer || nextSong.artist}).`
      );
    } else {
      showToast("Reached end of queue — regenerate upcoming for more tracks", "default");
      setAgentMessage("End of current queue reached. Regenerate upcoming to continue.");
    }
  }, [activeDeckIndex, session, setDjQueueAndPlay, showToast]);

  const handlePlayNextNow = useCallback(() => {
    if (!session) return;
    const currIdx = Math.max(0, activeDeckIndex);
    const nextIdx = currIdx + 1;
    if (nextIdx < session.tracks.length) {
      const nextSong = session.tracks[nextIdx];
      setDjQueueAndPlay(session.tracks, nextIdx, {
        autoMix: true,
        playBestSection: true,
        transitionDurationSec: session.transitionDurationSec || 4,
      });
      setAgentMessage(
        `Now playing Deck B: "${nextSong.title}" at ${formatTime(nextSong.selectedStartSec || 0)}.`
      );
    }
  }, [activeDeckIndex, session, setDjQueueAndPlay]);

  const handleUpdateTrackWindow = useCallback(
    (trackId: string, startSec: number, endSec: number, sectionLabel?: string) => {
      const safeStart = Math.max(0, Math.round(startSec));
      const safeEnd = Math.max(safeStart + 14, Math.round(endSec));
      setTransitionCues((prev) => ({ ...prev, [trackId]: safeEnd }));
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  selectedStartSec: safeStart,
                  selectedEndSec: safeEnd,
                  recommendedTransitionSec: safeEnd,
                  recommendedDurationSec: safeEnd - safeStart,
                  activeSectionLabel: sectionLabel || t.activeSectionLabel,
                }
              : t
          ),
        };
      });
      updateQueueTrackWindow(trackId, safeStart, safeEnd, sectionLabel);
      setAgentMessage(
        `Updated track range to IN ${formatTime(safeStart)} → OUT ${formatTime(safeEnd)}.`
      );
    },
    [updateQueueTrackWindow]
  );

  const handleEndSession = useCallback(() => {
    setIsLiveConsoleOpen(false);
    setAutoMixEnabled(false);
    setSession(null);
    setLockedIds([]);
    sessionStorage.removeItem(DJ_SESSION_STORAGE_KEY);
    setAgentMessage("DJ session ended cleanly.");
    showToast("DJ session ended", "default");
  }, [setAutoMixEnabled, showToast]);

  const handleSaveSessionAsPlaylist = () => {
    if (!session || session.tracks.length === 0) return;
    const pl = createPlaylist(
      session.title,
      `${session.mode} Mode · ${session.tracks.length} tracks`,
      session.tracks
    );
    showToast(`Saved "${pl.title}" to Playlists`, "success");
    navigate(`/playlists/${pl.slug}`);
  };

  const handleSmartNext = async (isRefresh = false) => {
    const seed = currentTrack || session?.tracks[0];
    if (!seed && selectedArtists.length === 0) {
      showToast("Play a song or select an artist first to get Smart Next picks.", "default");
      return;
    }
    setLoadingNext(true);
    setNextError(null);

    try {
      const activeSeed =
        seed ||
        ({
          id: "artist-seed",
          title: selectedArtists[0],
          artist: selectedArtists[0],
          singer: selectedArtists[0],
          genre: selectedMode === "Devotional" ? "Bhajan" : "Bollywood",
        } as Song);

      const seedChanged = lastSeedId !== activeSeed.id;
      const priorNextExclusions = seedChanged ? [] : seenNextIds;
      if (seedChanged) {
        setLastSeedId(activeSeed.id);
        setSeenNextIds([]);
      }

      const recentIds = recentlyPlayed.slice(0, 25).map((s) => s.id);
      const excludeIds = Array.from(
        new Set([
          ...priorNextExclusions,
          ...(isRefresh ? nextSuggestions.map((s) => s.id) : []),
          ...(session?.tracks.map((t) => t.id) || []),
          ...skippedTracks.map((s) => s.id).filter((id): id is string => Boolean(id)),
          ...recentIds,
          activeSeed.id,
        ])
      );

      const suggestions = await aiService.getNextSuggestions({
        currentTrack: {
          id: activeSeed.id,
          title: activeSeed.title,
          artist: activeSeed.artist,
          singer: activeSeed.singer,
          artists: activeSeed.artists,
          genre: activeSeed.genre,
          releaseYear: activeSeed.releaseYear,
          language: activeSeed.language,
          album: activeSeed.album,
          bpm: activeSeed.bpm,
        },
        mode: selectedMode,
        retroDecade: selectedMode === "Retro" ? retroDecade : undefined,
        selectedArtists,
        strictArtistsOnly: selectedArtists.length > 0 ? strictArtistsOnly : false,
        moodPrompt: moodInput.trim(),
        excludeIds,
        recentlyPlayedIds: recentIds,
        skippedTracks,
        limit: 8,
      });

      setSeenNextIds((prev) =>
        [...(seedChanged ? [] : prev), ...suggestions.map((t) => t.id)].slice(-80)
      );
      setNextSuggestions(suggestions);
      setSeenIds((prev) => [...prev, ...suggestions.map((t) => t.id)].slice(-60));

      if (suggestions.length > 0) {
        showToast(
          isRefresh ? "Refreshed Smart Next picks" : `Smart Next tuned for ${selectedMode} Mode`,
          "success"
        );
      } else if (strictArtistsOnly && selectedArtists.length > 0) {
        setNextError(
          `No more unplayed tracks found in ${selectedMode} Mode for ${selectedArtists.join(", ")}. Disable strict filter or choose additional artists.`
        );
      }
    } catch (err) {
      setNextError(extractApiError(err, "Could not fetch next-song recommendations."));
    } finally {
      setLoadingNext(false);
    }
  };

  const handleRejectSmartNext = (song: Song) => {
    const feedback: SkippedTrackFeedback = {
      id: song.id,
      title: song.title,
      artist: song.singer || song.artist,
      genre: song.genre,
      releaseYear: song.releaseYear,
    };
    setSkippedTracks((prev) => [...prev, feedback].slice(-35));
    setNextSuggestions((prev) => prev.filter((item) => item.id !== song.id));
    setAgentMessage(
      `Skipped suggestion "${song.title}" — tuning future picks away from that style.`
    );
    showToast("Feedback saved", "default");
  };

  // Search modal for page-level Add Song
  useEffect(() => {
    if (!showAddSongModal) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoadingAddSearch(true);
      try {
        if (selectedMode === "Devotional") {
          const { data } = await api.get<{ songs: Song[] }>("/bhakti/songs", {
            params: { q: addSearch.trim() || undefined, limit: 20 },
          });
          if (!cancelled) {
            const existing = new Set(session?.tracks.map((t) => t.id) || []);
            setAddResults((data.songs || []).filter((s) => !existing.has(s.id)));
          }
        } else {
          const res = await musicService.getCatalogSongs({
            query: addSearch.trim() || undefined,
            fullOnly: true,
            limit: 20,
            sort: "popular",
          });
          if (!cancelled) {
            const existing = new Set(session?.tracks.map((t) => t.id) || []);
            setAddResults(res.songs.filter((s) => !existing.has(s.id)));
          }
        }
      } catch {
        if (!cancelled) setAddResults([]);
      } finally {
        if (!cancelled) setLoadingAddSearch(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [addSearch, selectedMode, session?.tracks, showAddSongModal]);

  return (
    <div className="space-y-8 pb-6">
      {/* Studio Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl border border-black/[0.08] dark:border-white/[0.08] bg-[#141414] p-6 sm:p-8 shadow-md dark:shadow-none">
        <img
          src={HERO_DJ_IMAGE}
          alt="OVARA AI DJ Studio"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#080808] via-[#080808]/92 to-[#080808]/55"
        />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-2xl">
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-white tracking-tight text-balance">
              AI DJ
            </h1>
            <p className="text-sm sm:text-base text-[#A1A1A1] mt-2 leading-relaxed">
              Your music. Your flow.
            </p>
          </div>

          {session && session.tracks.length > 0 && (
            <button
              type="button"
              onClick={() => setIsLiveConsoleOpen(true)}
              className="self-start lg:self-center inline-flex items-center gap-2.5 px-5 min-h-[48px] rounded-2xl bg-[#FF1738] hover:bg-[#E01230] text-white text-sm font-bold uppercase tracking-wider whitespace-nowrap shadow-[0_0_28px_rgba(255,23,56,0.35)] transition-all"
            >
              <Disc3 className="w-5 h-5" />
              <span>Open Live Console</span>
            </button>
          )}
        </div>
      </section>

      {/* Choose DJ Mode */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Choose DJ Mode</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {DJ_MODES.map((mode) => {
            const active = mode.id === selectedMode;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => handleSelectMode(mode.id)}
                className={`text-left p-3.5 rounded-2xl border transition-all min-h-[78px] flex flex-col justify-between shadow-xs dark:shadow-none ${
                  active
                    ? "bg-[#FF1738]/10 dark:bg-[#FF1738]/15 border-[#FF1738] text-[#111111] dark:text-white shadow-[0_0_24px_rgba(255,23,56,0.16)] dark:shadow-[0_0_24px_rgba(255,23,56,0.2)]"
                    : "bg-white dark:bg-[#141414] border-black/[0.08] dark:border-white/[0.08] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#1B1B1B]"
                }`}
              >
                <span className="text-sm font-semibold text-[#111111] dark:text-white">{mode.label}</span>
                <span className="text-[11px] text-[#666666] dark:text-[#A1A1A1] line-clamp-2 mt-1 leading-snug">
                  {mode.tagline}
                </span>
              </button>
            );
          })}
        </div>

        {/* Era selector only for Retro Mode */}
        {selectedMode === "Retro" && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <span className="text-xs font-semibold text-[#666666] dark:text-[#A1A1A1]">Retro Era</span>
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none">
              {RETRO_DECADES.map((era) => {
                const active = retroDecade === era.id;
                return (
                  <button
                    key={era.id}
                    type="button"
                    onClick={() => setRetroDecade(era.id)}
                    className={`px-3.5 min-h-[36px] rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                      active
                        ? "bg-[#FF1738] text-white"
                        : "text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
                    }`}
                  >
                    {era.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Choose Your Artists + Mood Prompt + Smart Next & START DJ */}
      <form
        ref={configSectionRef}
        onSubmit={handleStartDj}
        className="rounded-3xl bg-white dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] p-5 sm:p-6 space-y-6 shadow-xs dark:shadow-none"
      >
        {/* Choose Your Artists Section */}
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-[#FF1738]" />
                <span>Choose Your Artists</span>
              </h2>
              <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                {selectedArtists.length === 0
                  ? `Choose artists or leave empty for automatic ${selectedMode} picks.`
                  : `${selectedArtists.length} artist${selectedArtists.length === 1 ? "" : "s"} selected`}
              </p>
            </div>

            {/* Selected Artists Only Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={strictArtistsOnly}
              onClick={() => setStrictArtistsOnly((v) => !v)}
              className={`self-start md:self-auto inline-flex items-center gap-3 px-4 min-h-[44px] rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors ${
                strictArtistsOnly
                  ? "bg-[#FF1738]/12 dark:bg-[#FF1738]/15 border-[#FF1738] text-[#111111] dark:text-white"
                  : "bg-[#F5F5F5] dark:bg-[#0B0B0B] border-black/[0.1] dark:border-white/[0.1] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-8 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                  strictArtistsOnly ? "bg-[#FF1738]" : "bg-black/20 dark:bg-white/20"
                }`}
              >
                <span
                  className={`w-3 h-3 rounded-full bg-white transition-transform shadow-xs ${
                    strictArtistsOnly ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </span>
              <span>Selected Artists Only</span>
            </button>
          </div>

          {/* Search + Selected Artist Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={artistSearch}
                onChange={(e) => setArtistSearch(e.target.value)}
                placeholder={
                  selectedMode === "Devotional"
                    ? "Search bhajan singers (Indresh Upadhyay, Anup Jalota, Jaya Kishori...)"
                    : "Search singers (Arijit Singh, Sonu Nigam, Badshah, Shreya Ghoshal...)"
                }
                aria-label="Search DJ artists"
                className="w-full rounded-xl bg-[#F5F5F5] dark:bg-[#0B0B0B] border border-black/[0.1] dark:border-white/[0.1] pl-10 pr-9 min-h-[44px] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/65 focus:outline-none focus:border-[#FF1738]"
              />
              {artistSearch && (
                <button
                  type="button"
                  onClick={() => setArtistSearch("")}
                  aria-label="Clear artist search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.08] flex items-center justify-center text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {selectedArtists.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedArtists([])}
                className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[#F5F5F5] dark:bg-[#0B0B0B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] border border-black/[0.1] dark:border-white/[0.1] text-xs font-semibold text-[#555555] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white whitespace-nowrap transition-colors"
              >
                <X className="w-3.5 h-3.5 text-[#FF1738]" />
                <span>Clear Selection ({selectedArtists.length})</span>
              </button>
            )}
          </div>

          {/* Active Selected Artists Interactive Strip */}
          {selectedArtists.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {selectedArtists.map((artistName) => (
                <button
                  key={artistName}
                  type="button"
                  onClick={() => handleToggleArtist(artistName)}
                  className="inline-flex items-center gap-2 px-3.5 min-h-[36px] rounded-xl bg-[#FF1738] hover:bg-[#E01230] text-white text-xs font-semibold whitespace-nowrap transition-colors"
                >
                  <span>{artistName}</span>
                  <X className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          )}

          {/* Dynamic Artist Directory Grid */}
          <div className="max-h-[280px] overflow-y-auto pr-1">
            {loadingArtists && artistOptions.length === 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-3 p-3 rounded-xl bg-[#F5F5F5] dark:bg-[#0B0B0B] border border-black/[0.06] dark:border-white/[0.06] animate-pulse"
                  >
                    <div className="w-10 h-10 rounded-lg bg-black/[0.07] dark:bg-white/[0.07] shrink-0" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3.5 w-2/3 rounded bg-black/[0.08] dark:bg-white/[0.08]" />
                      <div className="h-2.5 w-1/3 rounded bg-black/[0.05] dark:bg-white/[0.05]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : artistOptions.length === 0 ? (
              <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#0B0B0B] border border-black/[0.07] dark:border-white/[0.07] p-5 text-center text-xs text-[#666666] dark:text-[#A1A1A1]">
                No singers found matching "{artistSearch}" for {selectedMode} Mode.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {artistOptions.map((artist) => {
                  const isSelected = selectedArtistNormalizedSet.has(
                    artist.name.trim().toLowerCase()
                  );
                  return (
                    <button
                      key={artist.id}
                      type="button"
                      onClick={() => handleToggleArtist(artist.name)}
                      className={`flex items-center gap-3 p-2.5 rounded-xl border text-left transition-all min-h-[60px] ${
                        isSelected
                          ? "bg-[#FF1738]/10 dark:bg-[#FF1738]/15 border-[#FF1738] text-[#111111] dark:text-white"
                          : "bg-[#FAFAFA] dark:bg-[#0B0B0B] border-black/[0.08] dark:border-white/[0.08] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-[#F0F0F0] dark:hover:bg-[#181818]"
                      }`}
                    >
                      <ArtistAvatar
                        src={artist.profileImage || artist.coverUrl}
                        alt={artist.name}
                        cropPosition={artist.cropPosition}
                        imageVerificationStatus={artist.imageVerificationStatus}
                        className="w-10 h-10 rounded-full shrink-0 border border-black/[0.08] dark:border-white/[0.08]"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{artist.name}</p>
                        <p className="text-[11px] text-[#666666] dark:text-[#A1A1A1] tabular-nums truncate">
                          {artist.playableCount > 0
                            ? `${artist.playableCount} track${artist.playableCount === 1 ? "" : "s"}`
                            : "Ready"}
                        </p>
                      </div>
                      <div
                        aria-hidden="true"
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border ${
                          isSelected
                            ? "bg-[#FF1738] border-[#FF1738] text-white"
                            : "border-black/20 dark:border-white/20 text-transparent"
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Optional Mood / Occasion Input */}
        <div className="space-y-2 pt-2 border-t border-black/[0.07] dark:border-white/[0.07]">
          <label htmlFor="dj-mood" className="block text-sm font-semibold text-[#111111] dark:text-white">
            Describe your mood or occasion <span className="text-[#666666] dark:text-[#A1A1A1] font-normal">(optional)</span>
          </label>
          <textarea
            id="dj-mood"
            rows={2}
            value={moodInput}
            onChange={(e) => setMoodInput(e.target.value)}
            placeholder={activeModeMeta.samplePrompt}
            className="w-full rounded-xl bg-[#F5F5F5] dark:bg-[#0B0B0B] border border-black/[0.09] dark:border-white/[0.08] px-4 py-3 text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/65 focus:outline-none focus:border-[#FF1738] resize-none transition-colors"
          />
        </div>

        {/* Footer Row: Active Config Summary + Smart Next + START DJ */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-2 border-t border-black/[0.07] dark:border-white/[0.07]">
          <div className="text-xs text-[#666666] dark:text-[#A1A1A1]">
            <p>
              Mode: <span className="text-[#111111] dark:text-white font-semibold">{activeModeMeta.label}</span>
              {selectedMode === "Retro" && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>
                    Era:{" "}
                    <span className="text-[#111111] dark:text-white font-semibold">
                      {retroDecade === "all" ? "All Retro" : retroDecade}
                    </span>
                  </span>
                </>
              )}
              <span aria-hidden="true"> · </span>
              <span>
                Artists:{" "}
                <span className="text-[#111111] dark:text-white font-semibold">
                  {selectedArtists.length === 0 ? "Auto" : selectedArtists.join(", ")}
                </span>
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
            <button
              type="button"
              onClick={() => void handleSmartNext(false)}
              disabled={loadingNext || startingDj}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 min-h-[48px] rounded-xl bg-black/[0.06] dark:bg-white/[0.07] hover:bg-black/[0.11] dark:hover:bg-white/[0.13] disabled:opacity-50 text-[#111111] dark:text-white text-sm font-medium whitespace-nowrap transition-colors"
            >
              {loadingNext ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              <span>{loadingNext ? "Finding picks..." : "Smart Next"}</span>
            </button>

            <button
              type="submit"
              disabled={startingDj}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2.5 px-8 min-h-[48px] rounded-xl bg-[#FF1738] hover:bg-[#E01230] disabled:opacity-60 text-white text-sm font-extrabold uppercase tracking-wider whitespace-nowrap transition-all shadow-[0_0_28px_rgba(255,23,56,0.35)]"
            >
              {startingDj ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Disc3 className="w-4 h-4" />
              )}
              <span>{startingDj ? "Preparing Queue..." : "START DJ"}</span>
            </button>
          </div>
        </div>

        {/* Live Preparation Progress Indicator */}
        {startingDj && (
          <div className="rounded-2xl bg-[#F5F5F5] dark:bg-[#0B0B0B] border border-[#FF1738]/40 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#111111] dark:text-white">
              <span>Building your {selectedMode} mix...</span>
              <span className="text-[#FF1738] tabular-nums">
                Step {prepStepIndex + 1} / {PREPARATION_STEPS.length}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {PREPARATION_STEPS.map((label, idx) => (
                <div
                  key={label}
                  className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg border ${
                    idx <= prepStepIndex
                      ? "border-[#FF1738]/50 bg-[#FF1738]/10 dark:bg-[#FF1738]/12 text-[#111111] dark:text-white"
                      : "border-black/[0.07] dark:border-white/[0.06] bg-white dark:bg-white/[0.02] text-[#666666] dark:text-[#A1A1A1]"
                  }`}
                >
                  {idx < prepStepIndex ? (
                    <Check className="w-3.5 h-3.5 text-[#FF1738] shrink-0" />
                  ) : (
                    <Loader2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        idx === prepStepIndex ? "text-[#FF1738] animate-spin" : "opacity-30"
                      }`}
                    />
                  )}
                  <span className="truncate">{label}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </form>

      {/* Error Feedback */}
      {sessionError && (
        <div className="flex items-start gap-3 p-4 rounded-2xl bg-[#FFF2F4] dark:bg-[#1a0f11] border border-[#FF1738]/45 text-sm text-[#111111] dark:text-white">
          <AlertCircle className="w-5 h-5 text-[#FF1738] shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold">Could not start mix</p>
            <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-1 leading-relaxed">
              {toRenderableText(sessionError, "Could not prepare DJ session queue.")}
            </p>
          </div>
        </div>
      )}

      {/* Prepared AI DJ Queue Summary & Optional Manual Range Editor */}
      {session && session.tracks.length > 0 && (
        <section className="rounded-3xl bg-white dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] overflow-hidden shadow-xs dark:shadow-none">
          <div className="p-5 sm:p-6 border-b border-black/[0.07] dark:border-white/[0.07] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#FF1738] uppercase tracking-wider tabular-nums">
                {session.mode} Mode · {session.tracks.length} tracks
                {session.selectedArtists && session.selectedArtists.length > 0
                  ? ` · ${session.selectedArtists.join(", ")}`
                  : ""}
              </p>
              <h2 className="font-display text-2xl font-bold text-[#111111] dark:text-white">{session.title}</h2>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsLiveConsoleOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[#FF1738] hover:bg-[#E01230] text-white text-sm font-bold whitespace-nowrap shadow-[0_0_24px_rgba(255,23,56,0.3)] transition-colors"
              >
                <Sliders className="w-4 h-4" />
                <span>Live Console</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddSongModal(true)}
                className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.06] dark:bg-white/[0.07] hover:bg-black/[0.11] dark:hover:bg-white/[0.13] text-[#111111] dark:text-white text-sm font-medium whitespace-nowrap transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add Song</span>
              </button>

              <button
                type="button"
                onClick={() => void handleRegenerateUpcoming()}
                disabled={isRegenerating}
                className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.06] dark:bg-white/[0.07] hover:bg-black/[0.11] dark:hover:bg-white/[0.13] disabled:opacity-50 text-[#111111] dark:text-white text-sm font-medium whitespace-nowrap transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${isRegenerating ? "animate-spin" : ""}`} />
                <span>{isRegenerating ? "Updating..." : "Regenerate Upcoming"}</span>
              </button>

              <button
                type="button"
                onClick={handleSaveSessionAsPlaylist}
                className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.06] dark:bg-white/[0.07] hover:bg-black/[0.11] dark:hover:bg-white/[0.13] text-[#111111] dark:text-white text-sm font-medium whitespace-nowrap transition-colors"
              >
                <BookmarkPlus className="w-4 h-4" />
                <span>Save Playlist</span>
              </button>

              <button
                type="button"
                onClick={handleEndSession}
                aria-label="End DJ session"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl bg-black/[0.05] dark:bg-white/[0.05] hover:bg-[#FF1738]/15 dark:hover:bg-[#FF1738]/20 text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white text-xs font-semibold whitespace-nowrap transition-colors"
              >
                <Power className="w-4 h-4 text-[#FF1738]" />
                <span>End</span>
              </button>
            </div>
          </div>

          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.05]">
            {session.tracks.map((song, idx) => {
              const isCurrent = idx === activeDeckIndex && currentTrack?.id === song.id;
              const isNextUp = idx === Math.max(0, activeDeckIndex) + 1;
              const isLocked = lockedSet.has(song.id);
              const canMoveUp = idx > Math.max(0, activeDeckIndex) + 1;
              const canMoveDown =
                idx > Math.max(0, activeDeckIndex) && idx < session.tracks.length - 1;
              const songDur = Math.max(30, Math.round(song.duration || 210));
              const startSec = song.selectedStartSec ?? 0;
              const endSec =
                transitionCues[song.id] ??
                song.selectedEndSec ??
                song.recommendedTransitionSec ??
                songDur;
              const displayBpm = song.estimatedTempoBpm || song.bpm;
              const isEditorOpen = expandedEditId === song.id;
              const miniBars = buildMiniWaveform(`${song.id}-${song.title}`);
              const startRatio = Math.max(0, Math.min(0.9, startSec / songDur));
              const endRatio = Math.max(startRatio + 0.05, Math.min(1, endSec / songDur));

              return (
                <div
                  key={song.id}
                  className={`transition-colors ${
                    isCurrent
                      ? "bg-[#FF1738]/8 dark:bg-[#FF1738]/10"
                      : isNextUp
                        ? "bg-black/[0.02] dark:bg-white/[0.02]"
                        : ""
                  }`}
                >
                  <div
                    onClick={() =>
                      setDjQueueAndPlay(session.tracks, idx, {
                        autoMix: true,
                        playBestSection: true,
                        transitionDurationSec: session.transitionDurationSec || 4,
                      })
                    }
                    className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 hover:bg-black/[0.03] dark:hover:bg-white/[0.03] cursor-pointer"
                  >
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <span className="w-6 text-center text-xs font-semibold text-[#666666] dark:text-[#A1A1A1] tabular-nums shrink-0">
                        {idx + 1}
                      </span>
                      <Artwork
                        src={song.coverUrl}
                        alt={song.title}
                        className="w-12 h-12 rounded-xl shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <p
                            className={`text-sm font-semibold truncate ${
                              isCurrent ? "text-[#FF1738]" : "text-[#111111] dark:text-white"
                            }`}
                          >
                            {song.title}
                          </p>
                          {isCurrent && (
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[#FF1738] whitespace-nowrap">
                              Deck A · {isPlaying ? "Live" : "Paused"}
                            </span>
                          )}
                          {!isCurrent && isNextUp && (
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[#555555] dark:text-white/75 whitespace-nowrap">
                              Deck B · Next
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5 tabular-nums">
                          {song.singer || song.artist}
                          {song.activeSectionLabel ? ` · ${song.activeSectionLabel}` : ""}
                          {` · ${formatTime(songDur)}`}
                          {typeof displayBpm === "number" && displayBpm > 0
                            ? ` · ${displayBpm} BPM`
                            : ""}
                        </p>
                      </div>
                    </div>

                    <div
                      className="flex items-center justify-end gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedEditId(isEditorOpen ? null : song.id)}
                        className={`px-2.5 min-h-[36px] rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                          isEditorOpen
                            ? "bg-[#FF1738] text-white"
                            : "bg-black/[0.06] dark:bg-white/[0.06] text-[#555555] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-black/[0.11] dark:hover:bg-white/[0.12]"
                        }`}
                      >
                        {isEditorOpen ? "Done" : "Edit Range"}
                      </button>

                      {idx > Math.max(0, activeDeckIndex) && (
                        <>
                          <button
                            type="button"
                            onClick={() => canMoveUp && handleMoveTrack(idx, idx - 1)}
                            disabled={!canMoveUp}
                            aria-label={`Move ${song.title} up`}
                            className="w-9 h-9 flex items-center justify-center rounded-xl text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.06] disabled:opacity-25"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => canMoveDown && handleMoveTrack(idx, idx + 1)}
                            disabled={!canMoveDown}
                            aria-label={`Move ${song.title} down`}
                            className="w-9 h-9 flex items-center justify-center rounded-xl text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.06] disabled:opacity-25"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleLock(song.id)}
                            aria-label={isLocked ? `Unlock ${song.title}` : `Lock ${song.title}`}
                            title={isLocked ? "Unlock track" : "Lock track during regeneration"}
                            className={`w-9 h-9 flex items-center justify-center rounded-xl ${
                              isLocked
                                ? "text-[#FF1738] bg-[#FF1738]/15"
                                : "text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.06]"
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
                            onClick={() => handleRemoveTrack(song.id)}
                            aria-label={`Remove ${song.title} from DJ queue`}
                            className="w-9 h-9 flex items-center justify-center rounded-xl text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF1738] hover:bg-black/[0.06] dark:hover:bg-white/[0.06]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <TrackOptionsMenu song={song} />
                    </div>
                  </div>

                  {/* Optional Manual Song Range Editor with Waveform + IN / OUT Markers */}
                  {isEditorOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="px-4 pb-4 pt-3 border-t border-black/[0.06] dark:border-white/[0.05] bg-[#F7F7F7] dark:bg-[#0E0E0E] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                        <span className="font-semibold text-[#111111] dark:text-white">
                          {song.activeSectionLabel || "Custom Range"}
                        </span>
                        <span className="font-bold text-[#FF1738]">
                          IN {formatTime(startSec)} → OUT {formatTime(endSec)}
                        </span>
                      </div>

                      {/* Mini Waveform Preview with IN / OUT Highlight */}
                      <div className="relative h-14 flex items-center gap-[2px] rounded-xl bg-white dark:bg-[#080808] border border-black/[0.08] dark:border-white/[0.06] px-2 overflow-hidden">
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute top-0 bottom-0 bg-[#FF1738]/12 border-x border-[#FF1738]"
                          style={{
                            left: `${startRatio * 100}%`,
                            width: `${Math.max(4, (endRatio - startRatio) * 100)}%`,
                          }}
                        />
                        {miniBars.map((amp, barIdx) => {
                          const pos = (barIdx + 0.5) / miniBars.length;
                          const inWindow = pos >= startRatio && pos <= endRatio;
                          return (
                            <div
                              key={barIdx}
                              className="relative z-10 flex-1 h-full flex items-center"
                            >
                              <div
                                className={`w-full rounded-full ${
                                  inWindow
                                    ? "bg-[#111111]/80 dark:bg-white/80"
                                    : "bg-black/15 dark:bg-white/15"
                                }`}
                                style={{ height: `${Math.round(amp * 80)}%` }}
                              />
                            </div>
                          );
                        })}
                      </div>

                      {song.sections && song.sections.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-xs text-[#666666] dark:text-[#A1A1A1]">
                            Jump to detected section:
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {song.sections.map((sec) => (
                              <button
                                key={sec.id}
                                type="button"
                                onClick={() =>
                                  handleUpdateTrackWindow(
                                    song.id,
                                    sec.startSec,
                                    Math.max(sec.startSec + 20, Math.min(songDur - 2, sec.endSec)),
                                    sec.label
                                  )
                                }
                                className={`px-2.5 min-h-[32px] rounded-lg text-xs font-medium border tabular-nums whitespace-nowrap transition-colors ${
                                  Math.abs(sec.startSec - startSec) <= 3
                                    ? "bg-[#FF1738] border-[#FF1738] text-white"
                                    : "bg-white dark:bg-[#141414] border-black/[0.09] dark:border-white/[0.08] text-[#555555] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
                                }`}
                              >
                                {sec.label} ({formatTime(sec.startSec)}–{formatTime(sec.endSec)})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="flex items-center gap-2.5">
                          <span className="text-xs font-semibold text-[#666666] dark:text-[#A1A1A1] whitespace-nowrap">
                            IN
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={Math.max(10, endSec - 14)}
                            value={startSec}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              handleUpdateTrackWindow(song.id, v, Math.max(v + 14, endSec));
                            }}
                            className="flex-1 accent-[#FF1738] cursor-pointer"
                          />
                          <span className="text-xs font-semibold text-[#111111] dark:text-white tabular-nums whitespace-nowrap">
                            {formatTime(startSec)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="text-xs font-semibold text-[#666666] dark:text-[#A1A1A1] whitespace-nowrap">
                            OUT
                          </span>
                          <input
                            type="range"
                            min={startSec + 14}
                            max={Math.max(startSec + 18, songDur)}
                            value={endSec}
                            onChange={(e) =>
                              handleUpdateTrackWindow(song.id, startSec, Number(e.target.value))
                            }
                            className="flex-1 accent-[#FF1738] cursor-pointer"
                          />
                          <span className="text-xs font-semibold text-[#111111] dark:text-white tabular-nums whitespace-nowrap">
                            {formatTime(endSec)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Smart Next Recommendations */}
      {(loadingNext || nextError || nextSuggestions.length > 0) && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">
                Smart Next Suggestions
                {nextSuggestions.length > 0 ? ` (${nextSuggestions.length})` : ""}
              </h2>
              <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                Tuned to {selectedMode} Mode
                {selectedArtists.length > 0 ? ` · ${selectedArtists.join(", ")}` : ""}. Queue tracks or reject to refine recommendations.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSmartNext(true)}
              disabled={loadingNext}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FF1738] hover:underline disabled:opacity-50 whitespace-nowrap"
            >
              {loadingNext && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{loadingNext ? "Refreshing..." : "Refresh picks"}</span>
            </button>
          </div>

          {loadingNext && nextSuggestions.length === 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="flex items-center gap-3 p-3.5 rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.07] dark:border-white/[0.07] animate-pulse"
                >
                  <div className="w-14 h-14 rounded-xl bg-black/[0.06] dark:bg-white/[0.06] shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-2/3 rounded bg-black/[0.08] dark:bg-white/[0.08]" />
                    <div className="h-3 w-1/2 rounded bg-black/[0.05] dark:bg-white/[0.05]" />
                  </div>
                </div>
              ))}
            </div>
          ) : nextError ? (
            <div className="p-4 rounded-2xl bg-[#FFF2F4] dark:bg-[#1a0f11] border border-[#FF1738]/40 text-xs text-[#666666] dark:text-[#A1A1A1]">
              {toRenderableText(nextError, "Could not fetch next-song recommendations.")}
            </div>
          ) : (
            <div
              className={`grid grid-cols-1 md:grid-cols-2 gap-3 transition-opacity ${
                loadingNext ? "opacity-60" : ""
              }`}
            >
              {nextSuggestions.map((song) => (
                <div
                  key={song.id}
                  onClick={() => playTrack(song, nextSuggestions)}
                  className="flex items-center gap-3 p-3.5 rounded-2xl bg-white dark:bg-[#141414] hover:bg-[#F4F4F4] dark:hover:bg-[#1B1B1B] border border-black/[0.08] dark:border-white/[0.08] cursor-pointer transition-colors shadow-xs dark:shadow-none"
                >
                  <Artwork
                    src={song.coverUrl}
                    alt={song.title}
                    className="w-14 h-14 rounded-xl shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{song.title}</p>
                    <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate tabular-nums">
                      {song.singer || song.artist}
                      {typeof song.bpm === "number" && song.bpm > 0 ? ` · ${song.bpm} BPM` : ""}
                      {` · ${formatTime(song.duration)}`}
                    </p>
                    {toRenderableText(song.reason) && (
                      <p className="text-xs text-[#777777] dark:text-[#A1A1A1]/80 mt-1 line-clamp-1">
                        {toRenderableText(song.reason)}
                      </p>
                    )}
                  </div>

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (session) {
                          handleAddTrack(song, "next");
                        } else {
                          playNextInQueue(song);
                        }
                        setNextSuggestions((prev) => prev.filter((item) => item.id !== song.id));
                      }}
                      title="Play next"
                      aria-label={`Play ${song.title} next`}
                      className="w-10 h-10 flex items-center justify-center rounded-xl text-[#FF1738] hover:bg-[#FF1738]/15"
                    >
                      <Play className="w-4 h-4 fill-current" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (session) {
                          handleAddTrack(song, "end");
                        } else {
                          addToQueue(song);
                        }
                        setNextSuggestions((prev) => prev.filter((item) => item.id !== song.id));
                      }}
                      title="Add to queue"
                      aria-label={`Add ${song.title} to queue`}
                      className="w-10 h-10 flex items-center justify-center rounded-xl text-[#444444] dark:text-white/80 hover:text-[#111111] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRejectSmartNext(song)}
                      title="Skip & avoid similar vibe"
                      aria-label={`Reject ${song.title} suggestion`}
                      className="w-10 h-10 flex items-center justify-center rounded-xl text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF1738] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                    >
                      <ThumbsDown className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* NAUX-Inspired Live DJ Console */}
      {session && session.tracks.length > 0 && (
        <LiveDjConsole
          open={isLiveConsoleOpen}
          onClose={() => setIsLiveConsoleOpen(false)}
          onEndSession={handleEndSession}
          onChangeConfig={() => {
            setIsLiveConsoleOpen(false);
            window.setTimeout(() => {
              configSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
            }, 80);
          }}
          mode={selectedMode}
          retroDecade={selectedMode === "Retro" ? retroDecade : undefined}
          selectedArtists={selectedArtists}
          strictArtistsOnly={strictArtistsOnly}
          tracks={session.tracks}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          isFullTrackOverride={isFullTrackOverride}
          lockedTrackIds={lockedSet}
          transitionCues={transitionCues}
          agentMessage={agentMessage}
          limitationNotice={session.limitationNotice}
          isRegenerating={isRegenerating}
          isTransitionFading={isTransitionFading}
          providerCapabilities={providerCapabilities}
          onTogglePlay={togglePlay}
          onSeek={seek}
          onPlayFullTrack={() => {
            playCurrentTrackFull();
            if (currentTrack) {
              setAgentMessage(`Playing full track: "${currentTrack.title}".`);
            }
          }}
          onPlayTrackAtIndex={(idx) =>
            setDjQueueAndPlay(session.tracks, idx, {
              autoMix: true,
              playBestSection: true,
              transitionDurationSec: session.transitionDurationSec || 4,
            })
          }
          onSkipWithLearning={handleSkipWithLearning}
          onPlayNextNow={handlePlayNextNow}
          onRemoveTrack={handleRemoveTrack}
          onMoveTrack={handleMoveTrack}
          onToggleLock={handleToggleLock}
          onAddTrack={handleAddTrack}
          onRegenerateUpcoming={() => void handleRegenerateUpcoming()}
          onUpdateTrackWindow={handleUpdateTrackWindow}
          onOpenFullPlayer={() => {
            setIsLiveConsoleOpen(false);
            setFullScreenOpen(true);
          }}
        />
      )}

      {/* Page-level Add Song to Prepared Queue Modal */}
      {showAddSongModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 dark:bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAddSongModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.1] dark:border-white/[0.12] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-black/[0.08] dark:border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                  Add Song to DJ Queue
                </h3>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1]">
                  Search songs to add next or to the end of your mix
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddSongModal(false)}
                aria-label="Close Add Song modal"
                className="w-10 h-10 rounded-xl bg-black/[0.06] dark:bg-white/[0.06] hover:bg-black/[0.12] dark:hover:bg-white/[0.12] flex items-center justify-center text-[#111111] dark:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-black/[0.06] dark:border-white/[0.06]">
              <div className="relative">
                <Search className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={addSearch}
                  onChange={(e) => setAddSearch(e.target.value)}
                  placeholder="Search songs, artists, or bhajans..."
                  className="w-full rounded-xl bg-[#F5F5F5] dark:bg-[#0B0B0B] border border-black/[0.1] dark:border-white/[0.1] pl-10 pr-4 py-2.5 text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/70 dark:placeholder:text-[#A1A1A1]/65 focus:outline-none focus:border-[#FF1738]"
                  autoFocus
                />
              </div>
            </div>

            <div className="max-h-[340px] overflow-y-auto divide-y divide-black/[0.06] dark:divide-white/[0.05]">
              {loadingAddSearch ? (
                <div className="p-8 text-center text-xs text-[#666666] dark:text-[#A1A1A1]">
                  Searching songs...
                </div>
              ) : addResults.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#666666] dark:text-[#A1A1A1]">
                  No matching songs found.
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
                          handleAddTrack(song, "next");
                          setAddResults((prev) => prev.filter((r) => r.id !== song.id));
                        }}
                        className="px-3 min-h-[36px] rounded-lg bg-[#FF1738] hover:bg-[#E01230] text-white text-xs font-semibold whitespace-nowrap"
                      >
                        Play Next
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleAddTrack(song, "end");
                          setAddResults((prev) => prev.filter((r) => r.id !== song.id));
                        }}
                        className="px-3 min-h-[36px] rounded-lg bg-black/[0.06] dark:bg-white/[0.07] hover:bg-black/[0.12] dark:hover:bg-white/[0.14] text-[#111111] dark:text-white text-xs font-medium whitespace-nowrap"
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
