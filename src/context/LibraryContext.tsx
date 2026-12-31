import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAuth } from "./AuthContext";
import {
  addTrackToPlaylistInFirestore,
  clearHistoryInFirestore,
  createPlaylistInFirestore,
  deleteLikedSong,
  deletePlaylistInFirestore,
  incrementListeningTimeInFirestore,
  loadHistoryFromFirestore,
  loadLikedSongsFromFirestore,
  loadListeningEventsFromFirestore,
  loadListeningStatsFromFirestore,
  loadPlaylistsFromFirestore,
  loadUnfoldedRecapsFromFirestore,
  markUnfoldedOpenedInFirestore,
  recordPlayedInFirestore,
  removeTrackFromPlaylistInFirestore,
  renamePlaylistInFirestore,
  saveLikedSong,
  saveListeningEventInFirestore,
  saveUnfoldedRecapInFirestore,
} from "../services/firestoreSync";
import {
  buildUnfoldedYearRecap,
  clearLocalUnfoldedData,
  enrichCreditsAndPortraitsForEvents,
  getAvailableRecapYears,
  hasOpenedUnfoldedYear,
  markUnfoldedYearOpened,
  mergeEventsWithLegacyHistory,
  readCachedYearRecap,
  readStoredListeningEvents,
  upsertStoredListeningEvent,
  writeCachedYearRecap,
  writeStoredListeningEvents,
} from "../services/unfoldedAnalytics";
import type { ListeningHistoryEntry, PlaylistMeta, Song } from "../types/music";
import type {
  EnrichedUnfoldedCreditsResponse,
  ListeningEventRecord,
  UnfoldedYearRecap,
} from "../types/unfolded";

const LIKED_KEY = "ovara_liked_songs";
const RECENT_KEY = "ovara_recently_played";
const HISTORY_KEY = "ovara_listening_history";
const SEARCH_HISTORY_KEY = "ovara_search_history";
const USER_PLAYLISTS_KEY = "ovara_user_playlists";
const TOTAL_LISTENED_KEY_PREFIX = "ovara_total_listened_sec_v1:";
const PENDING_CLOUD_SEC_KEY_PREFIX = "ovara_pending_listen_sec_v1:";

function readStoredNonNegInt(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
  } catch {
    return 0;
  }
}

function writeStoredNonNegInt(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(Math.max(0, Math.round(value))));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

interface LibraryContextValue {
  likedSongs: Song[];
  recentlyPlayed: Song[];
  listeningHistory: ListeningHistoryEntry[];
  searchHistory: string[];
  userPlaylists: PlaylistMeta[];
  cloudSyncing: boolean;
  listeningEvents: ListeningEventRecord[];
  totalListenedSeconds: number;
  unfoldedRecaps: Record<number, UnfoldedYearRecap>;
  availableUnfoldedYears: number[];
  activeUnfoldedYear: number;
  unfoldedLoading: boolean;
  isLiked: (songId: string) => boolean;
  toggleLike: (song: Song) => boolean;
  recordPlayed: (song: Song) => void;
  addListenedSeconds: (deltaSeconds: number, flushToCloud?: boolean) => void;
  flushListenedToCloud: () => Promise<void>;
  clearRecentlyPlayed: () => void;
  addSearchHistory: (query: string) => void;
  clearSearchHistory: () => void;
  createPlaylist: (title: string, subtitle?: string, initialSongs?: Song[]) => PlaylistMeta;
  renamePlaylist: (id: string, title: string, subtitle?: string) => void;
  deletePlaylist: (id: string) => void;
  addSongToPlaylist: (playlistId: string, song: Song) => boolean;
  removeSongFromPlaylist: (playlistId: string, songId: string) => void;
  recordListeningSessionEvent: (event: ListeningEventRecord) => void;
  getRecapForYear: (year: number) => UnfoldedYearRecap;
  markRecapOpened: (year: number) => void;
  refreshUnfoldedRecaps: () => Promise<void>;
}

const LibraryContext = createContext<LibraryContextValue | undefined>(undefined);

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mergeDetailedListeningEvents(
  primary: ListeningEventRecord[],
  secondary: ListeningEventRecord[]
): ListeningEventRecord[] {
  const byId = new Map<string, ListeningEventRecord>();
  for (const ev of [...secondary, ...primary]) {
    if (!ev?.eventId) continue;
    const prev = byId.get(ev.eventId);
    if (!prev) {
      byId.set(ev.eventId, ev);
    } else {
      const mergedSec = Math.max(prev.listenedSec, ev.listenedSec);
      const mergedRatio = Math.max(prev.completionRatio, ev.completionRatio);
      const mergedCompleted = prev.completed || ev.completed;
      byId.set(ev.eventId, {
        ...prev,
        ...ev,
        listenedSec: mergedSec,
        completionRatio: mergedRatio,
        completed: mergedCompleted,
        skipped: mergedCompleted ? false : ev.skipped,
        musicDirectors:
          ev.directorCreditVerified && ev.musicDirectors.length > 0
            ? ev.musicDirectors
            : prev.musicDirectors,
        directorCreditVerified: prev.directorCreditVerified || ev.directorCreditVerified,
      });
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.playedAtIso).getTime() - new Date(a.playedAtIso).getTime()
  );
}

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const { authReady, firebaseUser } = useAuth();
  const cloudUid = authReady && firebaseUser?.emailVerified ? firebaseUser.uid : null;
  const statsScopeId = firebaseUser?.uid || "guest";
  const unfoldedScopeId = cloudUid || "guest";
  const currentCalendarYear = new Date().getFullYear();

  const [likedSongs, setLikedSongs] = useState<Song[]>(() => safeRead<Song[]>(LIKED_KEY, []));
  const [recentlyPlayed, setRecentlyPlayed] = useState<Song[]>(() => safeRead<Song[]>(RECENT_KEY, []));
  const [listeningHistory, setListeningHistory] = useState<ListeningHistoryEntry[]>(() =>
    safeRead<ListeningHistoryEntry[]>(HISTORY_KEY, [])
  );
  const [searchHistory, setSearchHistory] = useState<string[]>(() =>
    safeRead<string[]>(SEARCH_HISTORY_KEY, [])
  );
  const [userPlaylists, setUserPlaylists] = useState<PlaylistMeta[]>(() =>
    safeRead<PlaylistMeta[]>(USER_PLAYLISTS_KEY, [])
  );
  const [cloudSyncing, setCloudSyncing] = useState(false);

  const [totalListenedSeconds, setTotalListenedSeconds] = useState<number>(() =>
    readStoredNonNegInt(`${TOTAL_LISTENED_KEY_PREFIX}${firebaseUser?.uid || "guest"}`)
  );
  const [listeningEvents, setListeningEvents] = useState<ListeningEventRecord[]>(() =>
    readStoredListeningEvents("guest")
  );
  const [creditsCache, setCreditsCache] = useState<EnrichedUnfoldedCreditsResponse>({
    credits: {},
    portraits: {},
  });
  const [cloudRecapMeta, setCloudRecapMeta] = useState<Record<number, { hasOpened: boolean }>>({});
  const [unfoldedLoading, setUnfoldedLoading] = useState(false);

  const playlistsRef = useRef<PlaylistMeta[]>(userPlaylists);
  playlistsRef.current = userPlaylists;
  const creditsCacheRef = useRef(creditsCache);
  creditsCacheRef.current = creditsCache;
  const lastSavedCloudRecapSigRef = useRef<Map<number, string>>(new Map());
  const enrichedSongIdsRef = useRef<Set<string>>(new Set());
  const statsScopeIdRef = useRef(statsScopeId);
  statsScopeIdRef.current = statsScopeId;
  const cloudUidRef = useRef(cloudUid);
  cloudUidRef.current = cloudUid;
  const totalListenedRef = useRef(totalListenedSeconds);
  totalListenedRef.current = totalListenedSeconds;
  const pendingCloudDeltaRef = useRef<number>(
    cloudUid ? readStoredNonNegInt(`${PENDING_CLOUD_SEC_KEY_PREFIX}${cloudUid}`) : 0
  );
  const cloudFlushInFlightRef = useRef<Promise<void> | null>(null);
  const cloudFlushTimerRef = useRef<number | null>(null);

  useEffect(() => {
    localStorage.setItem(LIKED_KEY, JSON.stringify(likedSongs));
  }, [likedSongs]);

  useEffect(() => {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recentlyPlayed));
  }, [recentlyPlayed]);

  useEffect(() => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(listeningHistory));
  }, [listeningHistory]);

  useEffect(() => {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(searchHistory));
  }, [searchHistory]);

  useEffect(() => {
    localStorage.setItem(USER_PLAYLISTS_KEY, JSON.stringify(userPlaylists));
  }, [userPlaylists]);

  const prevCloudUidRef = useRef<string | null>(null);

  // Switch per-user cumulative listening time cleanly when authenticated account changes
  useEffect(() => {
    const cachedTotal = readStoredNonNegInt(`${TOTAL_LISTENED_KEY_PREFIX}${statsScopeId}`);
    setTotalListenedSeconds(cachedTotal);
    totalListenedRef.current = cachedTotal;
    pendingCloudDeltaRef.current = cloudUid
      ? readStoredNonNegInt(`${PENDING_CLOUD_SEC_KEY_PREFIX}${cloudUid}`)
      : 0;
  }, [cloudUid, statsScopeId]);

  const flushListenedToCloud = useCallback(async (baselineOverride = 0): Promise<void> => {
    const uid = cloudUidRef.current;
    if (!uid) return;

    if (cloudFlushTimerRef.current !== null) {
      window.clearTimeout(cloudFlushTimerRef.current);
      cloudFlushTimerRef.current = null;
    }

    if (cloudFlushInFlightRef.current) {
      await cloudFlushInFlightRef.current.catch(() => {});
    }

    const batchDelta = Math.max(0, Math.round(pendingCloudDeltaRef.current));
    const safeBaseline = Math.max(0, Math.round(baselineOverride));
    if (batchDelta <= 0 && safeBaseline <= 0) return;

    const run = (async () => {
      try {
        await incrementListeningTimeInFirestore(uid, batchDelta, safeBaseline);
        const remaining = Math.max(0, readStoredNonNegInt(`${PENDING_CLOUD_SEC_KEY_PREFIX}${uid}`) - batchDelta);
        writeStoredNonNegInt(`${PENDING_CLOUD_SEC_KEY_PREFIX}${uid}`, remaining);
        if (cloudUidRef.current === uid) {
          pendingCloudDeltaRef.current = Math.max(0, pendingCloudDeltaRef.current - batchDelta);
        }
      } catch {
        // Retain un-flushed delta in PENDING_CLOUD_SEC_KEY_PREFIX for next retry
      } finally {
        cloudFlushInFlightRef.current = null;
      }
    })();

    cloudFlushInFlightRef.current = run;
    await run;
  }, []);

  const addListenedSeconds = useCallback(
    (deltaSeconds: number, flushImmediately = false) => {
      const cleanDelta = Math.max(0, Math.round(deltaSeconds));
      if (cleanDelta <= 0) {
        if (flushImmediately && cloudUidRef.current && pendingCloudDeltaRef.current > 0) {
          void flushListenedToCloud();
        }
        return;
      }

      const scope = statsScopeIdRef.current;
      const nextTotal = totalListenedRef.current + cleanDelta;
      totalListenedRef.current = nextTotal;
      setTotalListenedSeconds(nextTotal);
      writeStoredNonNegInt(`${TOTAL_LISTENED_KEY_PREFIX}${scope}`, nextTotal);

      const uid = cloudUidRef.current;
      if (!uid) return;

      pendingCloudDeltaRef.current += cleanDelta;
      writeStoredNonNegInt(`${PENDING_CLOUD_SEC_KEY_PREFIX}${uid}`, pendingCloudDeltaRef.current);

      if (flushImmediately) {
        void flushListenedToCloud();
      } else if (cloudFlushTimerRef.current === null) {
        cloudFlushTimerRef.current = window.setTimeout(() => {
          cloudFlushTimerRef.current = null;
          void flushListenedToCloud();
        }, 12_000);
      }
    },
    [flushListenedToCloud]
  );

  // Hydrate library + listening events + stats from Firestore when verified user signs in; purge on logout
  useEffect(() => {
    const prevUid = prevCloudUidRef.current;
    prevCloudUidRef.current = cloudUid;

    if (!cloudUid) {
      if (prevUid) {
        setLikedSongs([]);
        setRecentlyPlayed([]);
        setListeningHistory([]);
        setUserPlaylists([]);
        setListeningEvents([]);
        setCloudRecapMeta({});
        clearLocalUnfoldedData(prevUid);
        try {
          localStorage.removeItem(LIKED_KEY);
          localStorage.removeItem(RECENT_KEY);
          localStorage.removeItem(HISTORY_KEY);
          localStorage.removeItem(USER_PLAYLISTS_KEY);
        } catch {
          // Ignore storage cleanup errors
        }
      } else {
        setListeningEvents(readStoredListeningEvents("guest"));
      }
      return;
    }

    let cancelled = false;
    setCloudSyncing(true);
    setUnfoldedLoading(true);

    const localScopedEvents = readStoredListeningEvents(cloudUid);
    const localGuestEvents = readStoredListeningEvents("guest");

    Promise.all([
      loadLikedSongsFromFirestore(cloudUid),
      loadHistoryFromFirestore(cloudUid),
      loadPlaylistsFromFirestore(cloudUid),
      loadListeningEventsFromFirestore(cloudUid).catch(() => []),
      loadUnfoldedRecapsFromFirestore(cloudUid).catch(() => []),
      loadListeningStatsFromFirestore(cloudUid).catch(() => null),
    ])
      .then(([cloudLiked, cloudHistory, cloudPlaylists, cloudEvents, cloudRecaps, cloudStatsSec]) => {
        if (cancelled) return;
        setLikedSongs(cloudLiked);
        setListeningHistory(cloudHistory);
        const dedupRecent: Song[] = [];
        const seen = new Set<string>();
        for (const item of cloudHistory) {
          if (!seen.has(item.song.id)) {
            seen.add(item.song.id);
            dedupRecent.push(item.song);
          }
          if (dedupRecent.length >= 24) break;
        }
        setRecentlyPlayed(dedupRecent);
        setUserPlaylists(cloudPlaylists);

        const mergedEvents = mergeDetailedListeningEvents(
          cloudEvents,
          mergeDetailedListeningEvents(localScopedEvents, localGuestEvents)
        );
        writeStoredListeningEvents(cloudUid, mergedEvents);
        setListeningEvents(mergedEvents);

        const queuedPending = Math.max(
          pendingCloudDeltaRef.current,
          readStoredNonNegInt(`${PENDING_CLOUD_SEC_KEY_PREFIX}${cloudUid}`)
        );
        pendingCloudDeltaRef.current = queuedPending;

        if (cloudStatsSec !== null) {
          const authoritativeTotal = cloudStatsSec + queuedPending;
          totalListenedRef.current = authoritativeTotal;
          setTotalListenedSeconds(authoritativeTotal);
          writeStoredNonNegInt(`${TOTAL_LISTENED_KEY_PREFIX}${cloudUid}`, authoritativeTotal);
          if (queuedPending > 0) {
            void flushListenedToCloud();
          }
        } else {
          // Migrate genuine tracked duration from verified listeningEvents only (never metadata durations)
          const trackedEventsBaseline = cloudEvents.reduce(
            (sum, ev) => sum + Math.max(0, Math.round(Number(ev.listenedSec || 0))),
            0
          );
          const authoritativeTotal = trackedEventsBaseline + queuedPending;
          totalListenedRef.current = authoritativeTotal;
          setTotalListenedSeconds(authoritativeTotal);
          writeStoredNonNegInt(`${TOTAL_LISTENED_KEY_PREFIX}${cloudUid}`, authoritativeTotal);
          if (authoritativeTotal > 0) {
            void flushListenedToCloud(trackedEventsBaseline);
          }
        }

        const metaMap: Record<number, { hasOpened: boolean }> = {};
        for (const r of cloudRecaps) {
          metaMap[r.year] = { hasOpened: Boolean(r.hasOpened) };
          if (r.hasOpened) {
            markUnfoldedYearOpened(cloudUid, r.year);
          }
        }
        setCloudRecapMeta(metaMap);
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err || "");
        if (!/client is offline|unavailable|network-request-failed/i.test(msg)) {
          console.error("Cloud library sync error:", err);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCloudSyncing(false);
          setUnfoldedLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cloudUid, flushListenedToCloud]);

  // Combine verified listening events + any uncaptured legacy playback history entries
  const combinedListeningEvents = useMemo(
    () => mergeEventsWithLegacyHistory(listeningEvents, listeningHistory),
    [listeningEvents, listeningHistory]
  );

  // Batch-enrich missing Music Director credits & verified portraits whenever new songs enter history
  useEffect(() => {
    const missingTracks = combinedListeningEvents.filter(
      (ev) => !enrichedSongIdsRef.current.has(ev.songId)
    );
    if (missingTracks.length === 0) return;

    let cancelled = false;
    missingTracks.forEach((t) => enrichedSongIdsRef.current.add(t.songId));

    void enrichCreditsAndPortraitsForEvents(combinedListeningEvents).then((res) => {
      if (cancelled) return;
      setCreditsCache((prev) => ({
        credits: { ...prev.credits, ...res.credits },
        portraits: { ...prev.portraits, ...res.portraits },
      }));
    });

    return () => {
      cancelled = true;
    };
  }, [combinedListeningEvents]);

  const availableUnfoldedYears = useMemo(() => {
    const years = getAvailableRecapYears(combinedListeningEvents);
    if (!years.includes(currentCalendarYear)) {
      return [currentCalendarYear, ...years].sort((a, b) => b - a);
    }
    return years;
  }, [combinedListeningEvents, currentCalendarYear]);

  const unfoldedRecaps = useMemo(() => {
    const recaps: Record<number, UnfoldedYearRecap> = {};
    for (const yr of availableUnfoldedYears) {
      const opened =
        Boolean(cloudRecapMeta[yr]?.hasOpened) || hasOpenedUnfoldedYear(unfoldedScopeId, yr);
      const built = buildUnfoldedYearRecap({
        year: yr,
        userId: unfoldedScopeId,
        events: combinedListeningEvents,
        creditsMap: creditsCache.credits,
        portraitsMap: creditsCache.portraits,
        hasOpened: opened,
      });
      recaps[yr] = built;
      writeCachedYearRecap(unfoldedScopeId, built);
    }
    return recaps;
  }, [
    availableUnfoldedYears,
    cloudRecapMeta,
    combinedListeningEvents,
    creditsCache.credits,
    creditsCache.portraits,
    unfoldedScopeId,
  ]);

  // Persist meaningful yearly recaps to Firestore cleanly without redundant writes
  useEffect(() => {
    if (!cloudUid) return;
    const timer = window.setTimeout(() => {
      for (const recap of Object.values(unfoldedRecaps)) {
        if (recap.currentMeaningfulPlays === 0) continue;
        const sig = `${recap.status}|${recap.summary.meaningfulPlays}|${recap.summary.totalListeningSeconds}|${recap.hasOpened}|${recap.topDirectors.length}`;
        if (lastSavedCloudRecapSigRef.current.get(recap.year) === sig) continue;
        lastSavedCloudRecapSigRef.current.set(recap.year, sig);
        void saveUnfoldedRecapInFirestore(cloudUid, recap).catch(() => {});
      }
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [cloudUid, unfoldedRecaps]);

  const activeUnfoldedYear = useMemo(() => {
    const readyYear = availableUnfoldedYears.find(
      (yr) => unfoldedRecaps[yr]?.status === "ready"
    );
    return readyYear ?? currentCalendarYear;
  }, [availableUnfoldedYears, currentCalendarYear, unfoldedRecaps]);

  const recordListeningSessionEvent = useCallback(
    (event: ListeningEventRecord) => {
      const next = upsertStoredListeningEvent(unfoldedScopeId, event);
      setListeningEvents(next);
      if (cloudUid && (event.outcome === "meaningful" || event.outcome === "completed" || event.listenedSec >= 10)) {
        void saveListeningEventInFirestore(cloudUid, event).catch(() => {});
      }
    },
    [cloudUid, unfoldedScopeId]
  );

  const getRecapForYear = useCallback(
    (year: number): UnfoldedYearRecap => {
      if (unfoldedRecaps[year]) return unfoldedRecaps[year];
      const cached = readCachedYearRecap(unfoldedScopeId, year);
      if (cached) return cached;
      return buildUnfoldedYearRecap({
        year,
        userId: unfoldedScopeId,
        events: combinedListeningEvents,
        creditsMap: creditsCacheRef.current.credits,
        portraitsMap: creditsCacheRef.current.portraits,
        hasOpened: hasOpenedUnfoldedYear(unfoldedScopeId, year),
      });
    },
    [combinedListeningEvents, unfoldedRecaps, unfoldedScopeId]
  );

  const markRecapOpened = useCallback(
    (year: number) => {
      markUnfoldedYearOpened(unfoldedScopeId, year);
      setCloudRecapMeta((prev) => ({
        ...prev,
        [year]: { hasOpened: true },
      }));
      if (cloudUid) {
        void markUnfoldedOpenedInFirestore(cloudUid, year).catch(() => {});
      }
    },
    [cloudUid, unfoldedScopeId]
  );

  const refreshUnfoldedRecaps = useCallback(async () => {
    setUnfoldedLoading(true);
    try {
      const enriched = await enrichCreditsAndPortraitsForEvents(combinedListeningEvents);
      setCreditsCache((prev) => ({
        credits: { ...prev.credits, ...enriched.credits },
        portraits: { ...prev.portraits, ...enriched.portraits },
      }));
    } finally {
      setUnfoldedLoading(false);
    }
  }, [combinedListeningEvents]);

  const likedRef = useRef<Song[]>(likedSongs);
  likedRef.current = likedSongs;

  const isLiked = useCallback(
    (songId: string) => likedSongs.some((s) => s.id === songId),
    [likedSongs]
  );

  const toggleLike = useCallback(
    (song: Song) => {
      const added = !likedRef.current.some((s) => s.id === song.id);
      setLikedSongs((prev) =>
        added ? [song, ...prev.filter((s) => s.id !== song.id)] : prev.filter((s) => s.id !== song.id)
      );
      if (cloudUid) {
        if (added) {
          void saveLikedSong(cloudUid, song).catch(() => {});
        } else {
          void deleteLikedSong(cloudUid, song.id).catch(() => {});
        }
      }
      return added;
    },
    [cloudUid]
  );

  const recordPlayed = useCallback(
    (song: Song) => {
      setRecentlyPlayed((prev) => [song, ...prev.filter((s) => s.id !== song.id)].slice(0, 24));
      setListeningHistory((prev) =>
        [
          {
            id: `${song.id}-${Date.now()}`,
            song,
            playedAt: new Date().toISOString(),
          },
          ...prev,
        ].slice(0, 100)
      );
      if (cloudUid) {
        void recordPlayedInFirestore(cloudUid, song).catch(() => {});
      }
    },
    [cloudUid]
  );

  const clearRecentlyPlayed = useCallback(() => {
    setRecentlyPlayed([]);
    setListeningHistory([]);
    if (cloudUid) {
      void clearHistoryInFirestore(cloudUid).catch(() => {});
    }
  }, [cloudUid]);

  const addSearchHistory = useCallback((query: string) => {
    const clean = query.trim();
    if (clean.length < 2) return;
    setSearchHistory((prev) =>
      [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 10)
    );
  }, []);

  const clearSearchHistory = useCallback(() => {
    setSearchHistory([]);
  }, []);

  const createPlaylist = useCallback(
    (title: string, subtitle = "", initialSongs: Song[] = []) => {
      const id = `pl-${Date.now()}`;
      const playlist: PlaylistMeta = {
        id,
        slug: id,
        title: title.trim() || "Untitled Playlist",
        subtitle: subtitle.trim() || "Personal collection",
        coverUrl: initialSongs[0]?.coverUrl,
        accentStyle: "party",
        categoryTag: "Custom",
        isUserCreated: true,
        songs: initialSongs,
        trackCount: initialSongs.length,
        createdAt: new Date().toISOString(),
      };
      setUserPlaylists((prev) => [playlist, ...prev]);
      if (cloudUid) {
        void createPlaylistInFirestore(cloudUid, playlist).catch(() => {});
      }
      return playlist;
    },
    [cloudUid]
  );

  const renamePlaylist = useCallback(
    (id: string, title: string, subtitle?: string) => {
      const cleanTitle = title.trim();
      if (!cleanTitle) return;
      const existingPl = playlistsRef.current.find((p) => p.id === id);
      const nextSubtitle =
        subtitle !== undefined ? subtitle.trim() || existingPl?.subtitle || "" : existingPl?.subtitle || "";
      setUserPlaylists((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                title: cleanTitle,
                subtitle: nextSubtitle,
              }
            : p
        )
      );
      if (cloudUid) {
        void renamePlaylistInFirestore(cloudUid, id, cleanTitle, nextSubtitle).catch(() => {});
      }
    },
    [cloudUid]
  );

  const deletePlaylist = useCallback(
    (id: string) => {
      setUserPlaylists((prev) => prev.filter((p) => p.id !== id));
      if (cloudUid) {
        void deletePlaylistInFirestore(cloudUid, id).catch(() => {});
      }
    },
    [cloudUid]
  );

  const addSongToPlaylist = useCallback(
    (playlistId: string, song: Song) => {
      const target = playlistsRef.current.find((p) => p.id === playlistId);
      if (!target) return false;
      const existing = target.songs || [];
      if (existing.some((s) => s.id === song.id)) return false;

      const nextSongs = [...existing, song];
      const nextCover = target.coverUrl || song.coverUrl || "";
      setUserPlaylists((prev) =>
        prev.map((p) =>
          p.id === playlistId
            ? {
                ...p,
                songs: nextSongs,
                trackCount: nextSongs.length,
                coverUrl: nextCover || undefined,
              }
            : p
        )
      );
      if (cloudUid) {
        void addTrackToPlaylistInFirestore(
          cloudUid,
          playlistId,
          song,
          nextSongs.length,
          nextCover
        ).catch(() => {});
      }
      return true;
    },
    [cloudUid]
  );

  const removeSongFromPlaylist = useCallback(
    (playlistId: string, songId: string) => {
      const target = playlistsRef.current.find((p) => p.id === playlistId);
      const nextSongs = (target?.songs || []).filter((s) => s.id !== songId);
      const nextCover = nextSongs[0]?.coverUrl || "";
      setUserPlaylists((prev) =>
        prev.map((p) =>
          p.id === playlistId
            ? {
                ...p,
                songs: nextSongs,
                trackCount: nextSongs.length,
                coverUrl: nextCover || undefined,
              }
            : p
        )
      );
      if (cloudUid) {
        void removeTrackFromPlaylistInFirestore(
          cloudUid,
          playlistId,
          songId,
          nextSongs.length,
          nextCover
        ).catch(() => {});
      }
    },
    [cloudUid]
  );

  return (
    <LibraryContext.Provider
      value={{
        likedSongs,
        recentlyPlayed,
        listeningHistory,
        searchHistory,
        userPlaylists,
        cloudSyncing,
        listeningEvents: combinedListeningEvents,
        totalListenedSeconds,
        unfoldedRecaps,
        availableUnfoldedYears,
        activeUnfoldedYear,
        unfoldedLoading,
        isLiked,
        toggleLike,
        recordPlayed,
        addListenedSeconds,
        flushListenedToCloud,
        clearRecentlyPlayed,
        addSearchHistory,
        clearSearchHistory,
        createPlaylist,
        renamePlaylist,
        deletePlaylist,
        addSongToPlaylist,
        removeSongFromPlaylist,
        recordListeningSessionEvent,
        getRecapForYear,
        markRecapOpened,
        refreshUnfoldedRecaps,
      }}
    >
      {children}
    </LibraryContext.Provider>
  );
}

export function useLibrary() {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error("useLibrary must be used within LibraryProvider");
  return ctx;
}
