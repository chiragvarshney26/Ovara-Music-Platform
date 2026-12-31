import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from "firebase/firestore";
import { api } from "./api";
import {
  auth,
  db,
  ensureFirestoreOnline,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
  toFirestoreDocId,
} from "./firebase";
import type {
  ListeningHistoryEntry,
  PlaybackSource,
  PlaybackType,
  PlaylistMeta,
  ProviderId,
  Song,
} from "../types/music";
import type {
  ListeningEventRecord,
  ListeningOutcome,
  UnfoldedArtistStat,
  UnfoldedDirectorStat,
  UnfoldedDistributionStat,
  UnfoldedPersonality,
  UnfoldedRecapStatus,
  UnfoldedSongStat,
  UnfoldedYearRecap,
} from "../types/unfolded";

// Verbatim maxLength/enum constraints synchronized with firebase-blueprint.json
const VALID_PROVIDERS: ReadonlySet<ProviderId> = new Set([
  "jamendo",
  "youtube",
  "spotify",
  "itunes",
]);
const VALID_PLAYBACK_TYPES: ReadonlySet<PlaybackType> = new Set([
  "full",
  "preview",
  "unavailable",
]);
const VALID_PLAYBACK_SOURCES: ReadonlySet<PlaybackSource> = new Set([
  "jamendo_stream",
  "youtube_iframe",
  "preview_only",
  "unavailable",
]);

function clampStr(value: unknown, maxLen: number, fallback = ""): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  const str = trimmed.length > 0 ? trimmed : fallback;
  return str.slice(0, maxLen);
}

function clampUrl(value: unknown, maxLen: number): string {
  const str = typeof value === "string" ? value.trim() : "";
  if (!str) return "";
  const match = str.match(/^(https?):\/\/(.+)/i);
  if (!match) return "";
  return `${match[1].toLowerCase()}://${match[2]}`.slice(0, maxLen);
}

function clampPortraitUrl(value: unknown, maxLen: number): string {
  const str = typeof value === "string" ? value.trim() : "";
  if (!str) return "";
  if (/^\/assets\/artists\/[a-zA-Z0-9._-]+$/i.test(str)) {
    return str.slice(0, maxLen);
  }
  return clampUrl(str, maxLen);
}

const knownEventDocPaths = new Set<string>();
const knownRecapDocPaths = new Set<string>();
const recapHasOpenedCache = new Set<string>();
const knownProfilePrefPaths = new Set<string>();
const knownStatsDocPaths = new Set<string>();

function clampAvatarUrl(value: unknown): string {
  const str = typeof value === "string" ? value.trim() : "";
  if (!str) return "";
  if (/^https?:\/\/.+/i.test(str)) {
    return clampUrl(str, 500);
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(str)) {
    return str.length <= 65000 ? str : "";
  }
  return "";
}

function sanitizeUsername(value: unknown, fallback = "listener"): string {
  const cleaned = (typeof value === "string" ? value : "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, "")
    .slice(0, 40);
  return cleaned || fallback;
}

function sanitizeStringList(value: unknown, maxItems: number, maxItemLen = 80): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    const clean = clampStr(entry, maxItemLen, "");
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function clampNum(value: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function sanitizeProvider(value: unknown): ProviderId {
  if (typeof value === "string" && VALID_PROVIDERS.has(value as ProviderId)) {
    return value as ProviderId;
  }
  return "itunes";
}

function sanitizePlaybackType(value: unknown): PlaybackType {
  if (typeof value === "string" && VALID_PLAYBACK_TYPES.has(value as PlaybackType)) {
    return value as PlaybackType;
  }
  return "unavailable";
}

function sanitizePlaybackSource(song: Song): PlaybackSource {
  if (song.playbackSource && VALID_PLAYBACK_SOURCES.has(song.playbackSource)) {
    return song.playbackSource;
  }
  if (song.provider === "jamendo" && song.fullPlaybackAvailable && song.audioUrl) {
    return "jamendo_stream";
  }
  if (song.provider === "youtube" && song.youtubeVideoId) {
    return "youtube_iframe";
  }
  if (song.playbackType === "preview") {
    return "preview_only";
  }
  return "unavailable";
}

function sanitizeUserTrackFields(ownerId: string, song: Song) {
  const provider = sanitizeProvider(song.provider);
  const playbackType = sanitizePlaybackType(song.playbackType);
  return {
    ownerId: toFirestoreDocId(ownerId),
    songId: clampStr(song.id, 128, toFirestoreDocId(song.title)),
    title: clampStr(song.title, 200, "Untitled Track"),
    artist: clampStr(song.artist, 200, "Unknown Artist"),
    album: clampStr(song.album, 200, ""),
    coverUrl: clampUrl(song.coverUrl, 500),
    duration: clampNum(song.duration, 0, 36000, 0),
    genre: clampStr(song.genre, 80, "Hindi"),
    provider,
    playbackType,
    fullPlaybackAvailable: Boolean(song.fullPlaybackAvailable && playbackType === "full"),
    audioUrl: clampUrl(song.audioUrl, 1000),
    youtubeVideoId: clampStr(song.youtubeVideoId, 40, ""),
    externalUrl: clampUrl(song.externalUrl, 500),
  };
}

function docDataToSong(data: Record<string, unknown>): Song {
  const duration = Number(data.duration || 0);
  const durationMs = Number(data.durationMs || duration * 1000);
  return {
    id: String(data.songId || ""),
    title: String(data.title || "Untitled Track"),
    artist: String(data.artist || "Unknown Artist"),
    singers: data.singers ? String(data.singers) : undefined,
    album: String(data.album || ""),
    coverUrl: String(data.coverUrl || ""),
    duration,
    durationMs,
    genre: String(data.genre || "Hindi"),
    language: data.language ? String(data.language) : undefined,
    releaseYear: data.releaseYear ? String(data.releaseYear) : undefined,
    provider: sanitizeProvider(data.provider),
    playbackType: sanitizePlaybackType(data.playbackType),
    playbackSource:
      typeof data.playbackSource === "string" &&
      VALID_PLAYBACK_SOURCES.has(data.playbackSource as PlaybackSource)
        ? (data.playbackSource as PlaybackSource)
        : undefined,
    fullPlaybackAvailable: Boolean(data.fullPlaybackAvailable),
    audioUrl: String(data.audioUrl || ""),
    youtubeVideoId: data.youtubeVideoId ? String(data.youtubeVideoId) : undefined,
    externalUrl: data.externalUrl ? String(data.externalUrl) : undefined,
  };
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

async function withOfflineRetry<T>(operation: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (!isOfflineFirestoreError(error) || attempt >= maxRetries) {
        throw error;
      }
      attempt += 1;
      await ensureFirestoreOnline();
      await new Promise((resolve) => setTimeout(resolve, attempt * 600));
    }
  }
}

const pendingProfileSync = new Map<string, Promise<void>>();

export async function ensureUserProfileDocs(fbUser: User): Promise<void> {
  const uid = toFirestoreDocId(fbUser.uid);
  const existing = pendingProfileSync.get(uid);
  if (existing) return existing;

  const userPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;

  const task = (async () => {
    try {
      await withOfflineRetry(async () => {
        const userRef = doc(db, "users", uid);
        const privateRef = doc(db, "users", uid, "private", "info");
        const [userSnap, privateSnap] = await Promise.all([getDoc(userRef), getDoc(privateRef)]);

        const batch = writeBatch(db);
        let dirty = false;

        if (!userSnap.exists()) {
          batch.set(userRef, {
            uid,
            displayName: clampStr(fbUser.displayName || fbUser.email?.split("@")[0], 80, "Listener"),
            photoURL: clampUrl(fbUser.photoURL, 500),
            joinedYear: String(new Date().getFullYear()),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          dirty = true;
        }

        if (!privateSnap.exists()) {
          batch.set(privateRef, {
            uid,
            email: clampStr(fbUser.email, 160, ""),
            plan: "Cloud Sync",
            updatedAt: serverTimestamp(),
          });
          dirty = true;
        }

        if (dirty) {
          await batch.commit();
        }
      });
    } catch (error) {
      if (isOfflineFirestoreError(error)) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, `${userPath} / ${privatePath}`);
    } finally {
      pendingProfileSync.delete(uid);
    }
  })();

  pendingProfileSync.set(uid, task);
  return task;
}

export interface CloudProfilePreferences {
  displayName: string;
  username: string;
  bio: string;
  avatarUrl: string;
  favoriteArtists: string[];
  preferredGenres: string[];
  preferredLanguages: string[];
  followedArtists: string[];
  notifications: {
    trendingAlerts: boolean;
    playlistUpdates: boolean;
    aiDjSuggestions: boolean;
  };
  privacy: {
    privateListening: boolean;
    showListeningActivity: boolean;
    personalizedMixes: boolean;
  };
}

export interface CloudUserProfileResult {
  displayName?: string;
  photoURL?: string;
  preferences?: CloudProfilePreferences;
}

export async function loadUserProfileFromFirestore(
  uid: string
): Promise<CloudUserProfileResult | null> {
  const safeUid = toFirestoreDocId(uid);
  const userPath = `users/${safeUid}`;
  const prefPath = `users/${safeUid}/profile/preferences`;

  try {
    return await withOfflineRetry(async () => {
      const [userSnap, prefSnap] = await Promise.all([
        getDoc(doc(db, "users", safeUid)),
        getDoc(doc(db, "users", safeUid, "profile", "preferences")),
      ]);

      if (!userSnap.exists() && !prefSnap.exists()) {
        return null;
      }

      const userData = userSnap.exists() ? (userSnap.data() as Record<string, unknown>) : {};
      let preferences: CloudProfilePreferences | undefined;

      if (prefSnap.exists()) {
        knownProfilePrefPaths.add(prefPath);
        const p = prefSnap.data() as Record<string, unknown>;
        const notif = (p.notifications || {}) as Record<string, unknown>;
        const priv = (p.privacy || {}) as Record<string, unknown>;
        preferences = {
          displayName: clampStr(p.displayName, 80, clampStr(userData.displayName, 80, "OVARA Listener")),
          username: sanitizeUsername(p.username, "listener"),
          bio: clampStr(p.bio, 240, ""),
          avatarUrl: clampAvatarUrl(p.avatarUrl),
          favoriteArtists: sanitizeStringList(p.favoriteArtists, 25, 80),
          preferredGenres: sanitizeStringList(p.preferredGenres, 20, 60),
          preferredLanguages: sanitizeStringList(p.preferredLanguages, 20, 40),
          followedArtists: sanitizeStringList(p.followedArtists, 60, 80),
          notifications: {
            trendingAlerts: typeof notif.trendingAlerts === "boolean" ? notif.trendingAlerts : true,
            playlistUpdates: typeof notif.playlistUpdates === "boolean" ? notif.playlistUpdates : true,
            aiDjSuggestions: typeof notif.aiDjSuggestions === "boolean" ? notif.aiDjSuggestions : true,
          },
          privacy: {
            privateListening: typeof priv.privateListening === "boolean" ? priv.privateListening : false,
            showListeningActivity:
              typeof priv.showListeningActivity === "boolean" ? priv.showListeningActivity : true,
            personalizedMixes: typeof priv.personalizedMixes === "boolean" ? priv.personalizedMixes : true,
          },
        };
      }

      return {
        displayName:
          preferences?.displayName ||
          (typeof userData.displayName === "string" && userData.displayName.trim()
            ? userData.displayName.trim()
            : undefined),
        photoURL:
          preferences !== undefined
            ? preferences.avatarUrl
            : typeof userData.photoURL === "string"
            ? userData.photoURL
            : undefined,
        preferences,
      };
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.GET, `${userPath} / ${prefPath}`);
  }
}

export async function saveUserProfileToFirestore(
  uid: string,
  profile: CloudProfilePreferences
): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const userRef = doc(db, "users", safeUid);
  const prefRef = doc(db, "users", safeUid, "profile", "preferences");
  const prefPath = `users/${safeUid}/profile/preferences`;

  const displayName = clampStr(profile.displayName, 80, "OVARA Listener");
  const safeAvatar = clampAvatarUrl(profile.avatarUrl);
  const userDocPhotoUrl = /^https?:\/\//i.test(safeAvatar) ? clampUrl(safeAvatar, 500) : "";

  const mutablePrefs = {
    displayName,
    username: sanitizeUsername(profile.username, "listener"),
    bio: clampStr(profile.bio, 240, ""),
    avatarUrl: safeAvatar,
    favoriteArtists: sanitizeStringList(profile.favoriteArtists, 25, 80),
    preferredGenres: sanitizeStringList(profile.preferredGenres, 20, 60),
    preferredLanguages: sanitizeStringList(profile.preferredLanguages, 20, 40),
    followedArtists: sanitizeStringList(profile.followedArtists, 60, 80),
    notifications: {
      trendingAlerts: Boolean(profile.notifications?.trendingAlerts),
      playlistUpdates: Boolean(profile.notifications?.playlistUpdates),
      aiDjSuggestions: Boolean(profile.notifications?.aiDjSuggestions),
    },
    privacy: {
      privateListening: Boolean(profile.privacy?.privateListening),
      showListeningActivity: Boolean(profile.privacy?.showListeningActivity),
      personalizedMixes: Boolean(profile.privacy?.personalizedMixes),
    },
  };

  try {
    await withOfflineRetry(async () => {
      const [userSnap, prefSnap] = await Promise.all([getDoc(userRef), getDoc(prefRef)]);
      const batch = writeBatch(db);

      if (!userSnap.exists()) {
        batch.set(userRef, {
          uid: safeUid,
          displayName,
          photoURL: userDocPhotoUrl,
          joinedYear: String(new Date().getFullYear()),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(userRef, {
          displayName,
          photoURL: userDocPhotoUrl,
          updatedAt: serverTimestamp(),
        });
      }

      if (!prefSnap.exists()) {
        batch.set(prefRef, {
          ownerId: safeUid,
          ...mutablePrefs,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(prefRef, {
          ...mutablePrefs,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      knownProfilePrefPaths.add(prefPath);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, prefPath);
  }
}

export async function loadLikedSongsFromFirestore(uid: string): Promise<Song[]> {
  const safeUid = toFirestoreDocId(uid);
  const path = `users/${safeUid}/likedSongs`;
  try {
    return await withOfflineRetry(async () => {
      const q = query(
        collection(db, "users", safeUid, "likedSongs"),
        where("ownerId", "==", safeUid),
        orderBy("createdAt", "desc"),
        limit(100)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => docDataToSong(d.data()));
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveLikedSong(uid: string, song: Song): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const docId = toFirestoreDocId(song.id);
  const path = `users/${safeUid}/likedSongs/${docId}`;
  try {
    await withOfflineRetry(() =>
      setDoc(doc(db, "users", safeUid, "likedSongs", docId), {
        ...sanitizeUserTrackFields(safeUid, song),
        createdAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteLikedSong(uid: string, songId: string): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const docId = toFirestoreDocId(songId);
  const path = `users/${safeUid}/likedSongs/${docId}`;
  try {
    await withOfflineRetry(() => deleteDoc(doc(db, "users", safeUid, "likedSongs", docId)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadHistoryFromFirestore(uid: string): Promise<ListeningHistoryEntry[]> {
  const safeUid = toFirestoreDocId(uid);
  const path = `users/${safeUid}/listeningHistory`;
  try {
    return await withOfflineRetry(async () => {
      const q = query(
        collection(db, "users", safeUid, "listeningHistory"),
        where("ownerId", "==", safeUid),
        orderBy("playedAt", "desc"),
        limit(50)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          song: docDataToSong(data),
          playedAt: timestampToIso(data.playedAt),
        };
      });
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordPlayedInFirestore(uid: string, song: Song): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const entryId = toFirestoreDocId(`${song.id}_${Date.now()}`);
  const path = `users/${safeUid}/listeningHistory/${entryId}`;
  try {
    await withOfflineRetry(() =>
      setDoc(doc(db, "users", safeUid, "listeningHistory", entryId), {
        ...sanitizeUserTrackFields(safeUid, song),
        playedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function clearHistoryInFirestore(uid: string): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const path = `users/${safeUid}/listeningHistory`;
  try {
    await withOfflineRetry(async () => {
      const q = query(
        collection(db, "users", safeUid, "listeningHistory"),
        where("ownerId", "==", safeUid),
        limit(100)
      );
      const snap = await getDocs(q);
      if (snap.empty) return;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadPlaylistsFromFirestore(uid: string): Promise<PlaylistMeta[]> {
  const safeUid = toFirestoreDocId(uid);
  const path = `users/${safeUid}/playlists`;
  try {
    return await withOfflineRetry(async () => {
      const q = query(
        collection(db, "users", safeUid, "playlists"),
        where("ownerId", "==", safeUid),
        orderBy("createdAt", "desc"),
        limit(50)
      );
      const snap = await getDocs(q);
      const results = await Promise.all(
        snap.docs.map(async (plDoc): Promise<PlaylistMeta> => {
          const data = plDoc.data();
          const tracksQ = query(
            collection(db, "users", safeUid, "playlists", plDoc.id, "tracks"),
            where("ownerId", "==", safeUid),
            orderBy("addedAt", "asc"),
            limit(100)
          );
          const tracksSnap = await getDocs(tracksQ);
          const songs = tracksSnap.docs.map((t) => docDataToSong(t.data()));
          return {
            id: plDoc.id,
            slug: plDoc.id,
            title: String(data.title || "Untitled Playlist"),
            subtitle: String(data.subtitle || ""),
            coverUrl: data.coverUrl ? String(data.coverUrl) : songs[0]?.coverUrl,
            accentStyle: "party",
            categoryTag: String(data.categoryTag || "Custom"),
            isUserCreated: true,
            songs,
            trackCount: songs.length,
            createdAt: timestampToIso(data.createdAt),
          };
        })
      );

      return results;
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPlaylistInFirestore(
  uid: string,
  playlist: PlaylistMeta
): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const plId = toFirestoreDocId(playlist.id);
  const path = `users/${safeUid}/playlists/${plId}`;
  try {
    await withOfflineRetry(async () => {
      const songs = (playlist.songs || []).slice(0, 100);
      const batch = writeBatch(db);
      batch.set(doc(db, "users", safeUid, "playlists", plId), {
        ownerId: safeUid,
        title: clampStr(playlist.title, 120, "Untitled Playlist"),
        subtitle: clampStr(playlist.subtitle, 240, "Personal collection"),
        coverUrl: clampUrl(playlist.coverUrl || songs[0]?.coverUrl, 500),
        categoryTag: clampStr(playlist.categoryTag, 40, "Custom"),
        trackCount: songs.length,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const song of songs) {
        const trackDocId = toFirestoreDocId(song.id);
        batch.set(doc(db, "users", safeUid, "playlists", plId, "tracks", trackDocId), {
          ...sanitizeUserTrackFields(safeUid, song),
          playlistId: plId,
          addedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function renamePlaylistInFirestore(
  uid: string,
  playlistId: string,
  title: string,
  subtitle: string
): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const plId = toFirestoreDocId(playlistId);
  const path = `users/${safeUid}/playlists/${plId}`;
  try {
    await withOfflineRetry(() =>
      updateDoc(doc(db, "users", safeUid, "playlists", plId), {
        title: clampStr(title, 120, "Untitled Playlist"),
        subtitle: clampStr(subtitle, 240, ""),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePlaylistInFirestore(uid: string, playlistId: string): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const plId = toFirestoreDocId(playlistId);
  const path = `users/${safeUid}/playlists/${plId}`;
  try {
    await withOfflineRetry(async () => {
      const tracksSnap = await getDocs(
        query(
          collection(db, "users", safeUid, "playlists", plId, "tracks"),
          where("ownerId", "==", safeUid),
          limit(200)
        )
      );
      const batch = writeBatch(db);
      tracksSnap.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(doc(db, "users", safeUid, "playlists", plId));
      await batch.commit();
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function addTrackToPlaylistInFirestore(
  uid: string,
  playlistId: string,
  song: Song,
  nextTrackCount: number,
  nextCoverUrl: string
): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const plId = toFirestoreDocId(playlistId);
  const trackDocId = toFirestoreDocId(song.id);
  const path = `users/${safeUid}/playlists/${plId}/tracks/${trackDocId}`;
  try {
    await withOfflineRetry(async () => {
      const batch = writeBatch(db);
      batch.set(doc(db, "users", safeUid, "playlists", plId, "tracks", trackDocId), {
        ...sanitizeUserTrackFields(safeUid, song),
        playlistId: plId,
        addedAt: serverTimestamp(),
      });
      batch.update(doc(db, "users", safeUid, "playlists", plId), {
        coverUrl: clampUrl(nextCoverUrl, 500),
        trackCount: clampNum(nextTrackCount, 0, 10000, 0),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeTrackFromPlaylistInFirestore(
  uid: string,
  playlistId: string,
  songId: string,
  nextTrackCount: number,
  nextCoverUrl: string
): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const plId = toFirestoreDocId(playlistId);
  const trackDocId = toFirestoreDocId(songId);
  const path = `users/${safeUid}/playlists/${plId}/tracks/${trackDocId}`;
  try {
    await withOfflineRetry(async () => {
      const batch = writeBatch(db);
      batch.delete(doc(db, "users", safeUid, "playlists", plId, "tracks", trackDocId));
      batch.update(doc(db, "users", safeUid, "playlists", plId), {
        coverUrl: clampUrl(nextCoverUrl, 500),
        trackCount: clampNum(nextTrackCount, 0, 10000, 0),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface FirestoreCatalogStats {
  verifiedSongCount: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  fullLengthCount: number;
  previewOnlyCount: number;
  unavailableCount: number;
  lastSyncedAt: string | null;
}

export async function getFirestoreCatalogStats(): Promise<FirestoreCatalogStats> {
  let verifiedSongCount = 0;
  try {
    const countQuery = query(collection(db, "songs"), where("visibility", "==", "public"));
    const countSnap = await getCountFromServer(countQuery);
    verifiedSongCount = countSnap.data().count;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "songs");
  }

  let summary: Record<string, unknown> | null = null;
  try {
    const summarySnap = await getDoc(doc(db, "catalogMeta", "summary"));
    summary = summarySnap.exists() ? summarySnap.data() : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, "catalogMeta/summary");
  }

  return {
    verifiedSongCount,
    uniqueArtists: Number(summary?.uniqueArtists || 0),
    uniqueAlbums: Number(summary?.uniqueAlbums || 0),
    fullLengthCount: Number(summary?.fullLengthCount || 0),
    previewOnlyCount: Number(summary?.previewOnlyCount || 0),
    unavailableCount: Number(summary?.unavailableCount || 0),
    lastSyncedAt: summary?.lastSyncedAt ? timestampToIso(summary.lastSyncedAt) : null,
  };
}

export interface CatalogSyncResult {
  fetchedFromBackend: number;
  newlyWritten: number;
  skippedExisting: number;
  verifiedFirestoreCount: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  fullLengthCount: number;
  previewOnlyCount: number;
  unavailableCount: number;
}

function buildCatalogMutableFields(song: Song) {
  const provider = sanitizeProvider(song.provider);
  const playbackType = sanitizePlaybackType(song.playbackType);
  const playbackSource = sanitizePlaybackSource(song);
  const duration = clampNum(song.duration, 0, 36000, 0);
  const durationMs = clampNum(song.durationMs || duration * 1000, 0, 36000000, 0);

  return {
    title: clampStr(song.title, 200, "Untitled Track"),
    artist: clampStr(song.artist, 200, "Unknown Artist"),
    singers: clampStr(
      Array.isArray(song.singers) ? song.singers.join(", ") : song.singers || song.artist,
      200,
      ""
    ),
    album: clampStr(song.album, 200, ""),
    coverUrl: clampUrl(song.coverUrl, 500),
    duration,
    durationMs,
    genre: clampStr(song.genre, 80, "Hindi"),
    releaseYear: clampStr(song.releaseYear, 10, ""),
    language: clampStr(song.language || "Hindi", 40, "Hindi"),
    provider,
    playbackType,
    playbackSource,
    fullPlaybackAvailable: Boolean(song.fullPlaybackAvailable && playbackType === "full"),
    audioUrl: clampUrl(song.audioUrl, 1000),
    youtubeVideoId: clampStr(song.youtubeVideoId, 40, ""),
    externalUrl: clampUrl(song.externalUrl, 500),
    updatedAt: serverTimestamp(),
  };
}

function buildCatalogCreateFields(docId: string, song: Song) {
  return {
    songId: clampStr(song.id, 128, docId),
    visibility: "public" as const,
    ...buildCatalogMutableFields(song),
    createdAt: serverTimestamp(),
  };
}

export async function syncCatalogToFirestore(
  adminUid: string,
  onProgress?: (label: string, percent: number) => void
): Promise<CatalogSyncResult> {
  if (!auth.currentUser || !auth.currentUser.emailVerified) {
    handleFirestoreError(
      new Error("Verified admin sign-in is required to sync the shared catalog."),
      OperationType.WRITE,
      "songs"
    );
  }

  onProgress?.("Checking existing Firestore catalog...", 5);

  const existingIds = new Set<string>();
  try {
    let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
    for (let pageIdx = 0; pageIdx < 15; pageIdx++) {
      const q: Query<DocumentData> = lastDoc
        ? query(
            collection(db, "songs"),
            where("visibility", "==", "public"),
            startAfter(lastDoc),
            limit(1000)
          )
        : query(collection(db, "songs"), where("visibility", "==", "public"), limit(1000));
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      snap.docs.forEach((d) => existingIds.add(d.id));
      if (snap.docs.length < 1000) break;
      lastDoc = snap.docs[snap.docs.length - 1];
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "songs");
  }

  onProgress?.("Loading authorized catalog from OVARA backend...", 15);
  let allSongs: Song[] = [];
  const fetchPage = async (page: number) => {
    const { data } = await api.get<{
      songs: Song[];
      total: number;
      hasMore: boolean;
    }>("/catalog/songs", { params: { page, limit: 100 } });
    return data;
  };

  let first = await fetchPage(1);
  if ((first.total || 0) === 0) {
    onProgress?.("Running backend catalog importer (Jamendo, YouTube, iTunes)...", 20);
    await api.post("/catalog/import", { targetCount: 1400, includeYouTube: true });
    first = await fetchPage(1);
  }

  allSongs = [...(first.songs || [])];
  const totalPages = Math.ceil((first.total || allSongs.length) / 100);
  for (let page = 2; page <= totalPages; page++) {
    const next = await fetchPage(page);
    allSongs.push(...(next.songs || []));
    const pct = 20 + Math.round((page / Math.max(1, totalPages)) * 25);
    onProgress?.(`Fetched ${allSongs.length} songs from backend...`, pct);
  }

  const dedupedByDocId = new Map<string, Song>();
  for (const s of allSongs) {
    const docId = toFirestoreDocId(s.id);
    if (!dedupedByDocId.has(docId)) {
      dedupedByDocId.set(docId, s);
    }
  }

  const uniqueSongs = Array.from(dedupedByDocId.entries());
  const toCreate = uniqueSongs.filter(([docId]) => !existingIds.has(docId));
  const skippedExisting = uniqueSongs.length - toCreate.length;

  const BATCH_SIZE = 100;
  let newlyWritten = 0;
  try {
    for (let i = 0; i < toCreate.length; i += BATCH_SIZE) {
      const slice = toCreate.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      for (const [docId, song] of slice) {
        batch.set(doc(db, "songs", docId), buildCatalogCreateFields(docId, song));
      }
      try {
        await batch.commit();
      } catch (batchErr) {
        const msg = batchErr instanceof Error ? batchErr.message : String(batchErr);
        if (!/permission|insufficient|already exists/i.test(msg)) {
          throw batchErr;
        }
        // Fallback for slices containing pre-existing or legacy docs without visibility: "public"
        const repairBatch = writeBatch(db);
        for (const [docId, song] of slice) {
          const ref = doc(db, "songs", docId);
          const snap = await getDoc(ref);
          if (!snap.exists()) {
            repairBatch.set(ref, buildCatalogCreateFields(docId, song));
          } else {
            const existingData = snap.data() || {};
            if ("visibility" in existingData && "songId" in existingData && "createdAt" in existingData) {
              repairBatch.update(ref, buildCatalogMutableFields(song));
            } else {
              repairBatch.set(ref, buildCatalogCreateFields(docId, song));
            }
          }
        }
        await repairBatch.commit();
      }
      newlyWritten += slice.length;
      const pct = 45 + Math.round((newlyWritten / Math.max(1, toCreate.length)) * 45);
      onProgress?.(`Saved ${newlyWritten} / ${toCreate.length} new songs to Firestore...`, pct);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "songs");
  }

  const artists = new Set<string>();
  const albums = new Set<string>();
  let fullLengthCount = 0;
  let previewOnlyCount = 0;
  let unavailableCount = 0;

  for (const [, s] of uniqueSongs) {
    if (s.artist) artists.add(s.artist.trim().toLowerCase());
    if (s.album) albums.add(s.album.trim().toLowerCase());
    if (s.fullPlaybackAvailable && s.playbackType === "full") fullLengthCount++;
    else if (s.playbackType === "preview") previewOnlyCount++;
    else unavailableCount++;
  }

  onProgress?.("Verifying total document count in Firestore...", 95);
  let verifiedFirestoreCount = 0;
  try {
    const countSnap = await getCountFromServer(
      query(collection(db, "songs"), where("visibility", "==", "public"))
    );
    verifiedFirestoreCount = countSnap.data().count;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "songs");
  }

  const summaryRef = doc(db, "catalogMeta", "summary");
  let summaryExists = false;
  let summaryHasVisibility = false;
  try {
    const summarySnap = await getDoc(summaryRef);
    summaryExists = summarySnap.exists();
    summaryHasVisibility = Boolean(summaryExists && "visibility" in (summarySnap.data() || {}));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, "catalogMeta/summary");
  }

  const safeAdminUid = toFirestoreDocId(adminUid);
  if (summaryExists) {
    try {
      await updateDoc(summaryRef, {
        ...(summaryHasVisibility ? {} : { visibility: "public" }),
        totalSongs: verifiedFirestoreCount,
        uniqueArtists: artists.size,
        uniqueAlbums: albums.size,
        fullLengthCount,
        previewOnlyCount,
        unavailableCount,
        syncedBy: safeAdminUid,
        lastSyncedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, "catalogMeta/summary");
    }
  } else {
    try {
      await setDoc(summaryRef, {
        visibility: "public",
        totalSongs: verifiedFirestoreCount,
        uniqueArtists: artists.size,
        uniqueAlbums: albums.size,
        fullLengthCount,
        previewOnlyCount,
        unavailableCount,
        syncedBy: safeAdminUid,
        lastSyncedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, "catalogMeta/summary");
    }
  }

  onProgress?.(`Synced ${verifiedFirestoreCount} verified songs in Firestore.`, 100);
  return {
    fetchedFromBackend: uniqueSongs.length,
    newlyWritten,
    skippedExisting,
    verifiedFirestoreCount,
    uniqueArtists: artists.size,
    uniqueAlbums: albums.size,
    fullLengthCount,
    previewOnlyCount,
    unavailableCount,
  };
}

const VALID_OUTCOMES: ReadonlySet<ListeningOutcome> = new Set([
  "meaningful",
  "completed",
  "partial",
  "skipped",
]);

function clampFloat(value: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.min(max, Math.max(min, n)).toFixed(3));
}

function sanitizeListeningEventDoc(safeUid: string, ev: ListeningEventRecord) {
  const eventId = toFirestoreDocId(ev.eventId || ev.sessionId || `${ev.songId}_${Date.now()}`);
  const outcome: ListeningOutcome = VALID_OUTCOMES.has(ev.outcome) ? ev.outcome : "skipped";
  const directors = Array.isArray(ev.musicDirectors)
    ? ev.musicDirectors
        .map((d) => clampStr(d, 80, ""))
        .filter(Boolean)
        .slice(0, 6)
    : [];
  const durationSec = clampNum(ev.durationSec, 0, 36000, 0);
  const listenedSec = clampNum(ev.listenedSec, 0, 36000, 0);
  const completionRatio = clampFloat(ev.completionRatio, 0, 1, 0);
  const year = clampNum(ev.year, 2020, 2040, new Date().getFullYear());
  const monthIndex = clampNum(ev.monthIndex, 0, 11, new Date().getMonth());
  const weekdayIndex = clampNum(ev.weekdayIndex, 0, 6, new Date().getDay());

  return {
    eventId,
    mutable: {
      listenedSec,
      completionRatio,
      musicDirectors: directors,
      directorCreditVerified: Boolean(ev.directorCreditVerified && directors.length > 0),
      outcome,
      skipped: Boolean(ev.skipped),
      completed: Boolean(ev.completed),
    },
    full: {
      ownerId: safeUid,
      eventId,
      songId: clampStr(ev.songId, 128, toFirestoreDocId(ev.title)),
      title: clampStr(ev.title, 200, "Untitled Track"),
      artist: clampStr(ev.artist, 200, "Unknown Artist"),
      album: clampStr(ev.album, 200, ""),
      coverUrl: clampUrl(ev.coverUrl, 500),
      durationSec,
      listenedSec,
      completionRatio,
      genre: clampStr(ev.genre, 80, "Bollywood"),
      language: clampStr(ev.language, 40, "Hindi"),
      releaseYear: clampStr(ev.releaseYear, 10, ""),
      musicDirectors: directors,
      directorCreditVerified: Boolean(ev.directorCreditVerified && directors.length > 0),
      outcome,
      skipped: Boolean(ev.skipped),
      completed: Boolean(ev.completed),
      year,
      monthIndex,
      weekdayIndex,
      timezone: clampStr(ev.timezone, 80, "UTC"),
    },
  };
}

export async function loadListeningEventsFromFirestore(
  uid: string
): Promise<ListeningEventRecord[]> {
  const safeUid = toFirestoreDocId(uid);
  const path = `users/${safeUid}/listeningEvents`;
  try {
    return await withOfflineRetry(async () => {
      const q = query(
        collection(db, "users", safeUid, "listeningEvents"),
        where("ownerId", "==", safeUid),
        orderBy("playedAt", "desc"),
        limit(400)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        const evId = String(data.eventId || d.id);
        knownEventDocPaths.add(`users/${safeUid}/listeningEvents/${evId}`);
        const playedAtIso = timestampToIso(data.playedAt);
        const outcome: ListeningOutcome = VALID_OUTCOMES.has(data.outcome as ListeningOutcome)
          ? (data.outcome as ListeningOutcome)
          : "meaningful";
        return {
          eventId: evId,
          sessionId: evId,
          songId: String(data.songId || ""),
          title: String(data.title || "Untitled Track"),
          artist: String(data.artist || "Unknown Artist"),
          album: String(data.album || ""),
          coverUrl: String(data.coverUrl || ""),
          durationSec: Number(data.durationSec || 0),
          listenedSec: Number(data.listenedSec || 0),
          completionRatio: Number(data.completionRatio || 0),
          genre: String(data.genre || "Bollywood"),
          language: String(data.language || "Hindi"),
          releaseYear: data.releaseYear ? String(data.releaseYear) : "",
          musicDirectors: Array.isArray(data.musicDirectors)
            ? data.musicDirectors.map(String).filter(Boolean)
            : [],
          directorCreditVerified: Boolean(data.directorCreditVerified),
          outcome,
          skipped: Boolean(data.skipped),
          completed: Boolean(data.completed),
          repeatedInSession: 1,
          playedInBackground: false,
          playedAtIso,
          year: Number(data.year || new Date(playedAtIso).getFullYear()),
          monthIndex: Number(data.monthIndex ?? new Date(playedAtIso).getMonth()),
          weekdayIndex: Number(data.weekdayIndex ?? new Date(playedAtIso).getDay()),
          timezone: String(data.timezone || "UTC"),
        };
      });
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveListeningEventInFirestore(
  uid: string,
  event: ListeningEventRecord
): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const sanitized = sanitizeListeningEventDoc(safeUid, event);
  const ref = doc(db, "users", safeUid, "listeningEvents", sanitized.eventId);
  const path = `users/${safeUid}/listeningEvents/${sanitized.eventId}`;

  try {
    await withOfflineRetry(async () => {
      if (knownEventDocPaths.has(path)) {
        try {
          await updateDoc(ref, {
            ...sanitized.mutable,
            updatedAt: serverTimestamp(),
          });
          return;
        } catch (err) {
          const code = (err as { code?: string })?.code || "";
          if (!code.includes("not-found")) throw err;
          knownEventDocPaths.delete(path);
        }
      }

      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, {
          ...sanitized.mutable,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          ...sanitized.full,
          playedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      knownEventDocPaths.add(path);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function buildRecapFirestorePayload(recap: UnfoldedYearRecap) {
  const status: UnfoldedRecapStatus =
    recap.status === "ready" || recap.status === "collecting" ? recap.status : "empty";

  const summaryMap: Record<string, string | number> = {
    totalListeningSeconds: clampNum(recap.summary.totalListeningSeconds, 0, 100_000_000, 0),
    totalMinutes: clampNum(recap.summary.totalMinutes, 0, 2_000_000, 0),
    totalHoursDecimal: clampFloat(recap.summary.totalHoursDecimal, 0, 100_000, 0),
    meaningfulPlays: clampNum(recap.summary.meaningfulPlays, 0, 1_000_000, 0),
    completedPlays: clampNum(recap.summary.completedPlays, 0, 1_000_000, 0),
    skippedPlays: clampNum(recap.summary.skippedPlays, 0, 1_000_000, 0),
    uniqueSongsCount: clampNum(recap.summary.uniqueSongsCount, 0, 100_000, 0),
    uniqueArtistsCount: clampNum(recap.summary.uniqueArtistsCount, 0, 100_000, 0),
    uniqueDirectorsCount: clampNum(recap.summary.uniqueDirectorsCount, 0, 100_000, 0),
    mostActiveMonthIndex: clampNum(recap.summary.mostActiveMonthIndex, 0, 11, 0),
    mostActiveMonthLabel: clampStr(recap.summary.mostActiveMonthLabel, 24, "January"),
    mostActiveMonthMinutes: clampNum(recap.summary.mostActiveMonthMinutes, 0, 2_000_000, 0),
    mostActiveWeekdayIndex: clampNum(recap.summary.mostActiveWeekdayIndex, 0, 6, 0),
    mostActiveWeekdayLabel: clampStr(recap.summary.mostActiveWeekdayLabel, 24, "Sunday"),
    longestStreakDays: clampNum(recap.summary.longestStreakDays, 0, 366, 0),
    discoveryRatePct: clampNum(recap.summary.discoveryRatePct, 0, 100, 0),
  };

  if (recap.summary.topDiscoveryTrack) {
    summaryMap.topDiscoveryTitle = clampStr(recap.summary.topDiscoveryTrack.title, 200, "");
    summaryMap.topDiscoveryArtist = clampStr(recap.summary.topDiscoveryTrack.artist, 200, "");
    summaryMap.topDiscoveryMonth = clampStr(recap.summary.topDiscoveryTrack.monthLabel, 24, "");
    summaryMap.topDiscoveryCoverUrl = clampUrl(recap.summary.topDiscoveryTrack.coverUrl, 500);
  }

  const topSongMap: Record<string, unknown> = recap.topSong
    ? {
        empty: false,
        songId: clampStr(recap.topSong.songId, 128, ""),
        title: clampStr(recap.topSong.title, 200, ""),
        artist: clampStr(recap.topSong.artist, 200, ""),
        album: clampStr(recap.topSong.album, 200, ""),
        coverUrl: clampUrl(recap.topSong.coverUrl, 500),
        releaseYear: clampStr(recap.topSong.releaseYear, 10, ""),
        musicDirectors: (recap.topSong.musicDirectors || []).slice(0, 5).map((d) => clampStr(d, 80, "")),
        directorCreditVerified: Boolean(recap.topSong.directorCreditVerified),
        listeningSeconds: clampNum(recap.topSong.listeningSeconds, 0, 100_000_000, 0),
        playCount: clampNum(recap.topSong.playCount, 0, 1_000_000, 0),
        completedCount: clampNum(recap.topSong.completedCount, 0, 1_000_000, 0),
        genre: clampStr(recap.topSong.genre, 80, "Bollywood"),
        language: clampStr(recap.topSong.language, 40, "Hindi"),
      }
    : { empty: true };

  const personalityMap: Record<string, unknown> = recap.personality
    ? {
        empty: false,
        id: clampStr(recap.personality.id, 40, "melody_collector"),
        title: clampStr(recap.personality.title, 80, ""),
        subtitle: clampStr(recap.personality.subtitle, 160, ""),
        description: clampStr(recap.personality.description, 400, ""),
        supportingStatLabel: clampStr(recap.personality.supportingStatLabel, 80, ""),
        supportingStatValue: clampStr(recap.personality.supportingStatValue, 80, ""),
        accentTone: clampStr(recap.personality.accentTone, 24, "crimson"),
      }
    : { empty: true };

  const monthlyMinutes =
    Array.isArray(recap.monthlyMinutes) && recap.monthlyMinutes.length === 12
      ? recap.monthlyMinutes.map((m) => clampNum(m, 0, 100_000, 0))
      : new Array<number>(12).fill(0);

  return {
    status,
    hasOpened: Boolean(recap.hasOpened),
    timezone: clampStr(recap.timezone, 80, "UTC"),
    isIncompleteHistorical: Boolean(recap.isIncompleteHistorical),
    summary: summaryMap,
    topArtists: (recap.topArtists || []).slice(0, 5).map((a) => ({
      name: clampStr(a.name, 100, ""),
      normalizedName: clampStr(a.normalizedName, 100, ""),
      listeningSeconds: clampNum(a.listeningSeconds, 0, 100_000_000, 0),
      playCount: clampNum(a.playCount, 0, 1_000_000, 0),
      completedCount: clampNum(a.completedCount, 0, 1_000_000, 0),
      topSongTitle: clampStr(a.topSongTitle, 200, ""),
      profileImage: clampPortraitUrl(a.profileImage, 500),
    })),
    topDirectors: (recap.topDirectors || []).slice(0, 5).map((d) => ({
      name: clampStr(d.name, 100, ""),
      normalizedName: clampStr(d.normalizedName, 100, ""),
      listeningSeconds: clampNum(d.listeningSeconds, 0, 100_000_000, 0),
      playCount: clampNum(d.playCount, 0, 1_000_000, 0),
      songCount: clampNum(d.songCount, 0, 100_000, 0),
      topSongTitle: clampStr(d.topSongTitle, 200, ""),
      sampleAlbum: clampStr(d.sampleAlbum, 200, ""),
      profileImage: clampPortraitUrl(d.profileImage, 500),
      verifiedSource: clampStr(d.verifiedSource, 80, "Verified"),
    })),
    topGenres: (recap.topGenres || []).slice(0, 6).map((g) => ({
      label: clampStr(g.label, 80, ""),
      listeningSeconds: clampNum(g.listeningSeconds, 0, 100_000_000, 0),
      playCount: clampNum(g.playCount, 0, 1_000_000, 0),
      percentage: clampNum(g.percentage, 0, 100, 0),
    })),
    topLanguages: (recap.topLanguages || []).slice(0, 5).map((l) => ({
      label: clampStr(l.label, 40, ""),
      listeningSeconds: clampNum(l.listeningSeconds, 0, 100_000_000, 0),
      playCount: clampNum(l.playCount, 0, 1_000_000, 0),
      percentage: clampNum(l.percentage, 0, 100, 0),
    })),
    monthlyMinutes,
    topSong: topSongMap,
    personality: personalityMap,
  };
}

export async function loadUnfoldedRecapsFromFirestore(uid: string): Promise<UnfoldedYearRecap[]> {
  const safeUid = toFirestoreDocId(uid);
  const path = `users/${safeUid}/unfoldedRecaps`;
  try {
    return await withOfflineRetry(async () => {
      const q = query(
        collection(db, "users", safeUid, "unfoldedRecaps"),
        where("ownerId", "==", safeUid),
        orderBy("year", "desc"),
        limit(15)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        const s = (data.summary || {}) as Record<string, unknown>;
        const ts = (data.topSong || {}) as Record<string, unknown>;
        const ps = (data.personality || {}) as Record<string, unknown>;
        const hasTopSong = Boolean(ts && ts.empty === false && ts.songId);
        const hasPersonality = Boolean(ps && ps.empty === false && ps.title);

        const topSong: UnfoldedSongStat | null = hasTopSong
          ? {
              songId: String(ts.songId || ""),
              title: String(ts.title || ""),
              artist: String(ts.artist || ""),
              album: String(ts.album || ""),
              coverUrl: String(ts.coverUrl || ""),
              releaseYear: ts.releaseYear ? String(ts.releaseYear) : "",
              musicDirectors: Array.isArray(ts.musicDirectors) ? ts.musicDirectors.map(String) : [],
              directorCreditVerified: Boolean(ts.directorCreditVerified),
              listeningSeconds: Number(ts.listeningSeconds || 0),
              playCount: Number(ts.playCount || 0),
              completedCount: Number(ts.completedCount || 0),
              genre: String(ts.genre || "Bollywood"),
              language: String(ts.language || "Hindi"),
            }
          : null;

        const personality: UnfoldedPersonality | null = hasPersonality
          ? {
              id: String(ps.id || "melody_collector") as UnfoldedPersonality["id"],
              title: String(ps.title || ""),
              subtitle: String(ps.subtitle || ""),
              description: String(ps.description || ""),
              supportingStatLabel: String(ps.supportingStatLabel || ""),
              supportingStatValue: String(ps.supportingStatValue || ""),
              accentTone: (String(ps.accentTone || "crimson") as UnfoldedPersonality["accentTone"]),
            }
          : null;

        const topDiscoveryTitle = String(s.topDiscoveryTitle || "");
        const yrNum = Number(data.year || d.id);
        const recapDocPath = `users/${safeUid}/unfoldedRecaps/${yrNum}`;
        knownRecapDocPaths.add(recapDocPath);
        if (data.hasOpened) recapHasOpenedCache.add(recapDocPath);
        return {
          year: yrNum,
          userId: safeUid,
          generatedAt: timestampToIso(data.updatedAt),
          timezone: String(data.timezone || "UTC"),
          status: (data.status as UnfoldedRecapStatus) || "empty",
          hasOpened: Boolean(data.hasOpened),
          isIncompleteHistorical: Boolean(data.isIncompleteHistorical),
          minimumMeaningfulPlaysRequired: 3,
          currentMeaningfulPlays: Number(s.meaningfulPlays || 0),
          summary: {
            totalListeningSeconds: Number(s.totalListeningSeconds || 0),
            totalMinutes: Number(s.totalMinutes || 0),
            totalHoursDecimal: Number(s.totalHoursDecimal || 0),
            meaningfulPlays: Number(s.meaningfulPlays || 0),
            completedPlays: Number(s.completedPlays || 0),
            skippedPlays: Number(s.skippedPlays || 0),
            uniqueSongsCount: Number(s.uniqueSongsCount || 0),
            uniqueArtistsCount: Number(s.uniqueArtistsCount || 0),
            uniqueDirectorsCount: Number(s.uniqueDirectorsCount || 0),
            mostActiveMonthIndex: Number(s.mostActiveMonthIndex || 0),
            mostActiveMonthLabel: String(s.mostActiveMonthLabel || "January"),
            mostActiveMonthMinutes: Number(s.mostActiveMonthMinutes || 0),
            mostActiveWeekdayIndex: Number(s.mostActiveWeekdayIndex || 0),
            mostActiveWeekdayLabel: String(s.mostActiveWeekdayLabel || "Sunday"),
            longestStreakDays: Number(s.longestStreakDays || 0),
            discoveryRatePct: Number(s.discoveryRatePct || 0),
            topDiscoveryTrack: topDiscoveryTitle
              ? {
                  songId: "",
                  title: topDiscoveryTitle,
                  artist: String(s.topDiscoveryArtist || ""),
                  monthLabel: String(s.topDiscoveryMonth || ""),
                  coverUrl: String(s.topDiscoveryCoverUrl || ""),
                }
              : undefined,
          },
          topArtists: Array.isArray(data.topArtists) ? (data.topArtists as UnfoldedArtistStat[]) : [],
          topSong,
          topDirectors: Array.isArray(data.topDirectors) ? (data.topDirectors as UnfoldedDirectorStat[]) : [],
          topGenres: Array.isArray(data.topGenres) ? (data.topGenres as UnfoldedDistributionStat[]) : [],
          topLanguages: Array.isArray(data.topLanguages) ? (data.topLanguages as UnfoldedDistributionStat[]) : [],
          monthlyMinutes: Array.isArray(data.monthlyMinutes)
            ? data.monthlyMinutes.map(Number)
            : new Array<number>(12).fill(0),
          personality,
          milestones: [],
        };
      });
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveUnfoldedRecapInFirestore(
  uid: string,
  recap: UnfoldedYearRecap
): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const year = clampNum(recap.year, 2020, 2040, new Date().getFullYear());
  const yearStr = String(year);
  const ref = doc(db, "users", safeUid, "unfoldedRecaps", yearStr);
  const path = `users/${safeUid}/unfoldedRecaps/${yearStr}`;
  const mutable = buildRecapFirestorePayload(recap);

  try {
    await withOfflineRetry(async () => {
      if (knownRecapDocPaths.has(path)) {
        try {
          await updateDoc(ref, {
            ...mutable,
            hasOpened: Boolean(recapHasOpenedCache.has(path) || recap.hasOpened),
            updatedAt: serverTimestamp(),
          });
          if (recap.hasOpened) recapHasOpenedCache.add(path);
          return;
        } catch (err) {
          const code = (err as { code?: string })?.code || "";
          if (!code.includes("not-found")) throw err;
          knownRecapDocPaths.delete(path);
        }
      }

      const snap = await getDoc(ref);
      if (snap.exists()) {
        const opened = Boolean(snap.data()?.hasOpened || recap.hasOpened);
        await updateDoc(ref, {
          ...mutable,
          hasOpened: opened,
          updatedAt: serverTimestamp(),
        });
        if (opened) recapHasOpenedCache.add(path);
      } else {
        await setDoc(ref, {
          ownerId: safeUid,
          year,
          yearStr,
          ...mutable,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (recap.hasOpened) recapHasOpenedCache.add(path);
      }
      knownRecapDocPaths.add(path);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markUnfoldedOpenedInFirestore(uid: string, year: number): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const safeYear = clampNum(year, 2020, 2040, new Date().getFullYear());
  const yearStr = String(safeYear);
  const ref = doc(db, "users", safeUid, "unfoldedRecaps", yearStr);
  const path = `users/${safeUid}/unfoldedRecaps/${yearStr}`;

  if (recapHasOpenedCache.has(path)) return;

  try {
    await withOfflineRetry(async () => {
      if (knownRecapDocPaths.has(path)) {
        await updateDoc(ref, {
          hasOpened: true,
          updatedAt: serverTimestamp(),
        });
        recapHasOpenedCache.add(path);
        return;
      }
      const snap = await getDoc(ref);
      if (snap.exists()) {
        knownRecapDocPaths.add(path);
        await updateDoc(ref, {
          hasOpened: true,
          updatedAt: serverTimestamp(),
        });
        recapHasOpenedCache.add(path);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadListeningStatsFromFirestore(uid: string): Promise<number | null> {
  const safeUid = toFirestoreDocId(uid);
  const path = `users/${safeUid}/stats/listening`;
  try {
    return await withOfflineRetry(async () => {
      const snap = await getDoc(doc(db, "users", safeUid, "stats", "listening"));
      if (!snap.exists()) return null;
      knownStatsDocPaths.add(path);
      return clampNum(snap.data()?.totalListenedSeconds, 0, 1_000_000_000, 0);
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function incrementListeningTimeInFirestore(
  uid: string,
  deltaSeconds: number,
  baselineSeconds = 0
): Promise<void> {
  const safeUid = toFirestoreDocId(uid);
  const safeDelta = clampNum(deltaSeconds, 0, 86_400, 0);
  const safeBaseline = clampNum(baselineSeconds, 0, 1_000_000_000, 0);
  if (safeDelta <= 0 && safeBaseline <= 0) return;

  const statsRef = doc(db, "users", safeUid, "stats", "listening");
  const userRef = doc(db, "users", safeUid);
  const path = `users/${safeUid}/stats/listening`;

  try {
    await withOfflineRetry(async () => {
      if (knownStatsDocPaths.has(path) && safeDelta > 0) {
        try {
          await updateDoc(statsRef, {
            totalListenedSeconds: increment(safeDelta),
            updatedAt: serverTimestamp(),
          });
          return;
        } catch (err) {
          const code = (err as { code?: string })?.code || "";
          if (!code.includes("not-found")) throw err;
          knownStatsDocPaths.delete(path);
        }
      }

      const statsSnap = await getDoc(statsRef);
      if (statsSnap.exists()) {
        knownStatsDocPaths.add(path);
        if (safeDelta > 0) {
          await updateDoc(statsRef, {
            totalListenedSeconds: increment(safeDelta),
            updatedAt: serverTimestamp(),
          });
        }
        return;
      }

      const initialTotal = clampNum(safeBaseline + safeDelta, 0, 1_000_000_000, 0);
      if (initialTotal <= 0) return;

      const userSnap = await getDoc(userRef);
      const batch = writeBatch(db);
      if (!userSnap.exists()) {
        const fbUser = auth.currentUser;
        batch.set(userRef, {
          uid: safeUid,
          displayName: clampStr(fbUser?.displayName || fbUser?.email?.split("@")[0], 80, "Listener"),
          photoURL: clampUrl(fbUser?.photoURL, 500),
          joinedYear: String(new Date().getFullYear()),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(statsRef, {
        ownerId: safeUid,
        totalListenedSeconds: initialTotal,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      knownStatsDocPaths.add(path);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
