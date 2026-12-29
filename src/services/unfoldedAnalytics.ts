import { api } from "./api";
import type { ListeningHistoryEntry, Song } from "../types/music";
import type {
  EnrichedUnfoldedCreditsResponse,
  ListeningEventRecord,
  ListeningOutcome,
  UnfoldedArtistStat,
  UnfoldedDirectorStat,
  UnfoldedDistributionStat,
  UnfoldedMilestoneItem,
  UnfoldedPersonality,
  UnfoldedSongStat,
  UnfoldedYearRecap,
} from "../types/unfolded";

export const UNFOLDED_MIN_MEANINGFUL_SEC = 25;
export const UNFOLDED_SHORT_TRACK_RATIO = 0.5;
export const UNFOLDED_SHORT_TRACK_MIN_SEC = 10;
export const UNFOLDED_COMPLETED_RATIO = 0.8;
export const UNFOLDED_MIN_PLAYS_FOR_READY = 3;

const EVENTS_KEY_PREFIX = "ovara_unfolded_events_v1:";
const RECAP_KEY_PREFIX = "ovara_unfolded_recaps_v1:";
const OPENED_KEY_PREFIX = "ovara_unfolded_opened_v1:";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const NON_VOCALIST_TOKENS = new Set([
  "unknown artist",
  "various artists",
  "t-series",
  "zee music",
  "sony music",
  "sony music india",
  "shahrukh khan",
  "shah rukh khan",
  "salman khan",
  "deepika padukone",
  "ranbir kapoor",
  "alia bhatt",
  "katrina kaif",
  "aamir khan",
  "akshay kumar",
  "hrithik roshan",
  "arjun rampal",
  "shreyas talpade",
  "tusshar kapoor",
  "kareena kapoor",
  "priyanka chopra",
  "anushka sharma",
  "shraddha kapoor",
  "kriti sanon",
]);

export function getUserLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function getLocalCalendarParts(isoTimestamp: string): {
  year: number;
  monthIndex: number;
  weekdayIndex: number;
} {
  const date = new Date(isoTimestamp);
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  return {
    year: safe.getFullYear(),
    monthIndex: safe.getMonth(),
    weekdayIndex: safe.getDay(),
  };
}

export function evaluateMeaningfulListen(params: {
  durationSec: number;
  listenedSec: number;
  endedNormally?: boolean;
}): {
  outcome: ListeningOutcome;
  meaningful: boolean;
  completed: boolean;
  skipped: boolean;
  completionRatio: number;
} {
  const safeDur = Math.max(0, Number(params.durationSec) || 0);
  const safeListened = Math.max(0, Math.round(Number(params.listenedSec) || 0));
  const ratio =
    safeDur > 0 ? Math.min(1, safeListened / safeDur) : safeListened >= 180 ? 1 : 0;

  const isCompleted =
    Boolean(params.endedNormally && safeListened >= UNFOLDED_SHORT_TRACK_MIN_SEC) ||
    (safeDur > 0 && ratio >= UNFOLDED_COMPLETED_RATIO && safeListened >= UNFOLDED_SHORT_TRACK_MIN_SEC);

  const shortThreshold =
    safeDur > 0 && safeDur < 50
      ? Math.max(UNFOLDED_SHORT_TRACK_MIN_SEC, Math.round(safeDur * UNFOLDED_SHORT_TRACK_RATIO))
      : UNFOLDED_MIN_MEANINGFUL_SEC;

  const isMeaningful = isCompleted || safeListened >= shortThreshold;
  const isSkipped = !isMeaningful;

  const outcome: ListeningOutcome = isCompleted
    ? "completed"
    : isMeaningful
      ? "meaningful"
      : safeListened >= 8
        ? "partial"
        : "skipped";

  return {
    outcome,
    meaningful: isMeaningful,
    completed: isCompleted,
    skipped: isSkipped,
    completionRatio: Number(ratio.toFixed(3)),
  };
}

export function splitRealArtistNames(song: Pick<Song, "artist" | "singer" | "artists">): string[] {
  const rawList: string[] = [];
  if (song.singer) rawList.push(song.singer);
  if (Array.isArray(song.artists) && song.artists.length > 0) {
    rawList.push(...song.artists);
  }
  if (song.artist) {
    rawList.push(
      ...song.artist
        .split(/,|&|\||\b(?:featuring|feat|ft)\.?(?=\s|$)/i)
        .map((p) => p.replace(/^[.\s]+|[.\s]+$/g, "").trim())
    );
  }
  const dedup = new Map<string, string>();
  for (const raw of rawList) {
    const clean = raw.replace(/\s+/g, " ").trim();
    if (!clean || clean.length < 2 || clean.length > 48) continue;
    const lower = clean.toLowerCase();
    if (NON_VOCALIST_TOKENS.has(lower)) continue;
    if (!dedup.has(lower)) {
      dedup.set(lower, clean);
    }
  }
  const out = Array.from(dedup.values());
  if (out.length === 0 && song.artist) {
    return [song.artist.trim()];
  }
  return out.slice(0, 4);
}

export function normalizeGenreBucket(rawGenre?: string, title?: string): string {
  const g = `${rawGenre || ""} ${title || ""}`.toLowerCase();
  if (/bhajan|devotional|aarti|mantra|chalisa|stotra|kirtan|bhakti/.test(g)) return "Devotional";
  if (/punjabi|bhangra/.test(g)) return "Punjabi";
  if (/haryanvi/.test(g)) return "Haryanvi";
  if (/bhojpuri/.test(g)) return "Bhojpuri";
  if (/retro|70s|80s|90s|classic|golden/.test(g)) return "Retro Classics";
  if (/romantic|love|ballad/.test(g)) return "Romantic";
  if (/sad|heartbreak/.test(g)) return "Soul & Sad";
  if (/party|dance|club|edm|electronic|workout/.test(g)) return "Dance & Party";
  if (/hip[\s-]?hop|rap/.test(g)) return "Hip-Hop";
  if (/lofi|lo-fi|chill|ambient|acoustic|instrumental/.test(g)) return "Chill & Lo-Fi";
  if (/sufi|qawwali|ghazal/.test(g)) return "Sufi & Ghazal";
  if (/indie/.test(g)) return "Indie";
  if (/hollywood|english|pop|rock/.test(g)) return "Pop & Global";
  if (/bollywood|hindi/.test(g)) return "Bollywood";
  const cleaned = String(rawGenre || "Bollywood").trim();
  return cleaned || "Bollywood";
}

export function normalizeLanguageBucket(rawLang?: string, genre?: string): string {
  const l = `${rawLang || ""} ${genre || ""}`.toLowerCase();
  if (/sanskrit|mantra|stotra|chalisa/.test(l)) return "Sanskrit";
  if (/punjabi/.test(l)) return "Punjabi";
  if (/haryanvi/.test(l)) return "Haryanvi";
  if (/bhojpuri/.test(l)) return "Bhojpuri";
  if (/marathi/.test(l)) return "Marathi";
  if (/tamil/.test(l)) return "Tamil";
  if (/telugu/.test(l)) return "Telugu";
  if (/english|hollywood|pop|edm|hip-hop/.test(l) && !/hindi|bollywood/.test(l)) return "English";
  return rawLang && rawLang.trim() ? rawLang.trim() : "Hindi";
}

function normalizeDisplayArtistKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\u0900-\u097F\u0A00-\u0A7F]+/g, " ")
    .toLowerCase()
    .trim();
}

function resolvePortraitFromMap(
  portraitsMap: Record<string, { name: string; profileImage?: string; cropPosition?: import("../types/music").ArtistCropPosition; imageVerificationStatus?: import("../types/music").ArtistImageVerificationStatus }> | undefined,
  rawName: string,
  normalizedKey: string
) {
  if (!portraitsMap) return undefined;
  const direct = portraitsMap[rawName.toLowerCase()] || portraitsMap[normalizedKey];
  if (direct) return direct;
  const collapsed = normalizedKey.replace(/\s+/g, "");
  if (!collapsed) return undefined;
  for (const [k, val] of Object.entries(portraitsMap)) {
    const kNorm = normalizeDisplayArtistKey(k).replace(/\s+/g, "");
    if (kNorm && kNorm === collapsed) return val;
  }
  return undefined;
}

export function readStoredListeningEvents(scopeId: string): ListeningEventRecord[] {
  try {
    const raw = localStorage.getItem(`${EVENTS_KEY_PREFIX}${scopeId || "guest"}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ListeningEventRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeStoredListeningEvents(
  scopeId: string,
  events: ListeningEventRecord[]
): void {
  try {
    const bounded = events.slice(0, 4000);
    localStorage.setItem(`${EVENTS_KEY_PREFIX}${scopeId || "guest"}`, JSON.stringify(bounded));
  } catch {
    // Ignore quota failures silently
  }
}

export function upsertStoredListeningEvent(
  scopeId: string,
  nextEvent: ListeningEventRecord
): ListeningEventRecord[] {
  const existing = readStoredListeningEvents(scopeId);
  const idx = existing.findIndex((e) => e.eventId === nextEvent.eventId);
  let updated: ListeningEventRecord[];
  if (idx >= 0) {
    const prev = existing[idx];
    const mergedSec = Math.max(prev.listenedSec, nextEvent.listenedSec);
    const mergedRatio = Math.max(prev.completionRatio, nextEvent.completionRatio);
    const mergedCompleted = prev.completed || nextEvent.completed;
    const mergedSkipped = mergedCompleted ? false : nextEvent.skipped;
    updated = [...existing];
    updated[idx] = {
      ...prev,
      ...nextEvent,
      listenedSec: mergedSec,
      completionRatio: mergedRatio,
      completed: mergedCompleted,
      skipped: mergedSkipped,
      outcome: mergedCompleted
        ? "completed"
        : nextEvent.outcome === "meaningful" || prev.outcome === "meaningful"
          ? "meaningful"
          : nextEvent.outcome,
    };
  } else {
    updated = [nextEvent, ...existing];
  }
  writeStoredListeningEvents(scopeId, updated);
  return updated;
}

export function readCachedYearRecap(
  scopeId: string,
  year: number
): UnfoldedYearRecap | null {
  try {
    const raw = localStorage.getItem(`${RECAP_KEY_PREFIX}${scopeId || "guest"}:${year}`);
    if (!raw) return null;
    return JSON.parse(raw) as UnfoldedYearRecap;
  } catch {
    return null;
  }
}

export function writeCachedYearRecap(
  scopeId: string,
  recap: UnfoldedYearRecap
): void {
  try {
    localStorage.setItem(
      `${RECAP_KEY_PREFIX}${scopeId || "guest"}:${recap.year}`,
      JSON.stringify(recap)
    );
  } catch {
    // Ignore storage errors
  }
}

export function hasOpenedUnfoldedYear(scopeId: string, year: number): boolean {
  try {
    return localStorage.getItem(`${OPENED_KEY_PREFIX}${scopeId || "guest"}:${year}`) === "1";
  } catch {
    return false;
  }
}

export function markUnfoldedYearOpened(scopeId: string, year: number): void {
  try {
    localStorage.setItem(`${OPENED_KEY_PREFIX}${scopeId || "guest"}:${year}`, "1");
  } catch {
    // Ignore storage errors
  }
}

export function clearLocalUnfoldedData(scopeId: string): void {
  try {
    localStorage.removeItem(`${EVENTS_KEY_PREFIX}${scopeId}`);
    const prefix = `${RECAP_KEY_PREFIX}${scopeId}:`;
    const openPrefix = `${OPENED_KEY_PREFIX}${scopeId}:`;
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(prefix) || k.startsWith(openPrefix))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Converts legacy `ovara_listening_history` entries created before session-duration tracking
 * into conservative historical events if no matching detailed event already exists nearby.
 */
export function mergeEventsWithLegacyHistory(
  detailedEvents: ListeningEventRecord[],
  legacyHistory: ListeningHistoryEntry[]
): ListeningEventRecord[] {
  const merged = [...detailedEvents];
  const tz = getUserLocalTimezone();

  for (const item of legacyHistory) {
    if (!item?.song?.id || !item.playedAt) continue;
    const ts = new Date(item.playedAt).getTime();
    if (Number.isNaN(ts)) continue;

    // Avoid duplicating a track already captured in detailed events within +/- 3 minutes
    const alreadyCaptured = detailedEvents.some((ev) => {
      if (ev.songId !== item.song.id) return false;
      const evTs = new Date(ev.playedAtIso).getTime();
      return !Number.isNaN(evTs) && Math.abs(evTs - ts) <= 180_000;
    });
    if (alreadyCaptured) continue;

    const { year, monthIndex, weekdayIndex } = getLocalCalendarParts(item.playedAt);
    const estDuration =
      item.song.duration && item.song.duration > 0 ? Math.round(item.song.duration) : 180;
    const conservativeListened = Math.min(estDuration, Math.max(45, Math.round(estDuration * 0.65)));

    merged.push({
      eventId: `legacy_${item.id}`,
      sessionId: `legacy_${item.id}`,
      songId: item.song.id,
      title: item.song.title,
      artist: item.song.artist,
      singer: item.song.singer,
      artists: item.song.artists,
      album: item.song.album || "",
      coverUrl: item.song.coverUrl || "",
      durationSec: estDuration,
      listenedSec: conservativeListened,
      completionRatio: Number((conservativeListened / Math.max(1, estDuration)).toFixed(2)),
      genre: normalizeGenreBucket(item.song.genre, item.song.title),
      language: normalizeLanguageBucket(item.song.language, item.song.genre),
      releaseYear: item.song.releaseYear,
      provider: item.song.provider,
      playbackType: item.song.playbackType,
      musicDirectors: [],
      directorCreditVerified: false,
      outcome: "meaningful",
      skipped: false,
      completed: false,
      repeatedInSession: 1,
      playedInBackground: false,
      playedAtIso: item.playedAt,
      year,
      monthIndex,
      weekdayIndex,
      timezone: tz,
      isLegacyEstimate: true,
    });
  }

  return merged.sort(
    (a, b) => new Date(b.playedAtIso).getTime() - new Date(a.playedAtIso).getTime()
  );
}

/**
 * Rule-based deterministic Music Personality classification driven by actual listening profile.
 */
export function classifyMusicPersonality(params: {
  meaningfulEvents: ListeningEventRecord[];
  topGenres: UnfoldedDistributionStat[];
  topSongsCount: number;
  uniqueArtistsCount: number;
  totalMeaningfulPlays: number;
}): UnfoldedPersonality {
  const { meaningfulEvents, topGenres, uniqueArtistsCount, totalMeaningfulPlays } = params;
  const totalSec = Math.max(
    1,
    meaningfulEvents.reduce((acc, e) => acc + e.listenedSec, 0)
  );

  const shareForGenre = (matcher: RegExp) =>
    meaningfulEvents
      .filter((e) => matcher.test(`${e.genre} ${e.title}`))
      .reduce((acc, e) => acc + e.listenedSec, 0) / totalSec;

  const devotionalShare = shareForGenre(/devotional|bhajan|aarti|mantra|kirtan|sufi/i);
  const romanticShare = shareForGenre(/romantic|love|soul|sad|ghazal/i);
  const retroEvents = meaningfulEvents.filter((e) => {
    const yr = Number(e.releaseYear);
    return /retro/i.test(e.genre) || (Number.isFinite(yr) && yr > 1940 && yr <= 2005);
  });
  const retroShare =
    retroEvents.reduce((acc, e) => acc + e.listenedSec, 0) / totalSec;
  const energyShare = shareForGenre(/party|dance|hip-hop|punjabi|haryanvi|workout/i);

  const discoveryRatio =
    totalMeaningfulPlays > 0 ? uniqueArtistsCount / totalMeaningfulPlays : 0;

  if (devotionalShare >= 0.34) {
    return {
      id: "devotional_heart",
      title: "The Devotional Heart",
      subtitle: "Anchored in sacred melodies & serenity",
      description:
        "Sacred chants, bhajans, and spiritual vocals anchored your quietest hours—turning your OVARA sessions into a calm daily ritual.",
      supportingStatLabel: "Devotional Share",
      supportingStatValue: `${Math.round(devotionalShare * 100)}% of listening`,
      accentTone: "silver",
    };
  }

  if (retroShare >= 0.3) {
    return {
      id: "retro_explorer",
      title: "The Retro Explorer",
      subtitle: "Drawn to evergreen classics & timeless craft",
      description:
        "While new releases kept flowing, your heart consistently returned to golden-era arrangements, warm acoustics, and classic film melodies.",
      supportingStatLabel: "Classic Era Listening",
      supportingStatValue: `${Math.round(retroShare * 100)}% timeless tracks`,
      accentTone: "crimson",
    };
  }

  if (romanticShare >= 0.32) {
    return {
      id: "romantic_soul",
      title: "The Romantic Soul",
      subtitle: "Guided by feeling, lyricism & late-night ballads",
      description:
        "You gravitated toward expressive vocals, cinematic love themes, and deeply emotive verses that linger long after the chorus fades.",
      supportingStatLabel: "Expressive Ballads",
      supportingStatValue: `${Math.round(romanticShare * 100)}% of your time`,
      accentTone: "ruby",
    };
  }

  if (energyShare >= 0.36) {
    return {
      id: "beat_seeker",
      title: "The Beat Seeker",
      subtitle: "Powered by kinetic rhythm & bold drops",
      description:
        "High-tempo Punjabi hooks, Bollywood dancefloor anthems, and pulse-driven grooves defined your sharpest spikes of energy.",
      supportingStatLabel: "High-Energy Sound",
      supportingStatValue: `${Math.round(energyShare * 100)}% of plays`,
      accentTone: "crimson",
    };
  }

  if (discoveryRatio >= 0.58 && uniqueArtistsCount >= 5) {
    return {
      id: "musical_explorer",
      title: "The Musical Explorer",
      subtitle: "Curious across regions, voices & moods",
      description:
        "Rather than looping a single lane, you constantly crossed genres and discovered fresh voices throughout the year.",
      supportingStatLabel: "Artist Diversity",
      supportingStatValue: `${uniqueArtistsCount} unique voices`,
      accentTone: "emerald",
    };
  }

  const leadGenre = topGenres[0]?.label || "Bollywood";
  return {
    id: "melody_collector",
    title: "The Melody Collector",
    subtitle: "Intentional listener with unmistakable taste",
    description: `You stayed faithful to your favorite ${leadGenre} moments—replaying songs until every nuance and lyric felt personal.`,
    supportingStatLabel: "Signature Lane",
    supportingStatValue: `${leadGenre} (${topGenres[0]?.percentage || 100}%)`,
    accentTone: "silver",
  };
}

function computeLongestListeningStreakDays(events: ListeningEventRecord[]): number {
  if (events.length === 0) return 0;
  const dayKeys = new Set<string>();
  for (const ev of events) {
    const d = new Date(ev.playedAtIso);
    if (Number.isNaN(d.getTime())) continue;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    dayKeys.add(key);
  }
  const sortedDates = Array.from(dayKeys)
    .sort()
    .map((k) => {
      const [y, m, d] = k.split("-").map(Number);
      return new Date(y, m - 1, d).getTime();
    });
  let best = sortedDates.length > 0 ? 1 : 0;
  let current = 1;
  for (let i = 1; i < sortedDates.length; i++) {
    const diffDays = Math.round((sortedDates[i] - sortedDates[i - 1]) / 86_400_000);
    if (diffDays === 1) {
      current += 1;
      if (current > best) best = current;
    } else if (diffDays > 1) {
      current = 1;
    }
  }
  return best;
}

export function getAvailableRecapYears(events: ListeningEventRecord[]): number[] {
  const years = new Set<number>();
  for (const ev of events) {
    if (
      ev.year >= 2020 &&
      ev.year <= 2040 &&
      (ev.outcome === "meaningful" || ev.outcome === "completed")
    ) {
      years.add(ev.year);
    }
  }
  return Array.from(years).sort((a, b) => b - a);
}

export function buildUnfoldedYearRecap(params: {
  year: number;
  userId: string;
  events: ListeningEventRecord[];
  creditsMap?: EnrichedUnfoldedCreditsResponse["credits"];
  portraitsMap?: EnrichedUnfoldedCreditsResponse["portraits"];
  hasOpened?: boolean;
}): UnfoldedYearRecap {
  const { year, userId, events, creditsMap, portraitsMap } = params;
  const tz = getUserLocalTimezone();

  const yearEvents = events.filter((e) => e.year === year);
  const enrichedEvents = yearEvents.map((ev) => {
    const credit = creditsMap?.[ev.songId];
    if (credit && credit.directorCreditVerified && credit.musicDirectors.length > 0) {
      return {
        ...ev,
        musicDirectors: credit.musicDirectors,
        directorCreditVerified: true,
      };
    }
    return ev;
  });

  const meaningfulEvents = enrichedEvents.filter(
    (e) => e.outcome === "meaningful" || e.outcome === "completed"
  );
  const skippedEvents = enrichedEvents.filter((e) => e.outcome === "skipped");

  const hasLegacyEstimates = meaningfulEvents.some((e) => e.isLegacyEstimate);
  const totalListeningSeconds = meaningfulEvents.reduce((acc, e) => acc + e.listenedSec, 0);
  const totalMinutes = Math.round(totalListeningSeconds / 60);
  const totalHoursDecimal = Number((totalListeningSeconds / 3600).toFixed(1));
  const completedPlays = meaningfulEvents.filter((e) => e.completed).length;

  // Song aggregation
  const songMap = new Map<string, UnfoldedSongStat>();
  // Artist aggregation
  const artistMap = new Map<string, UnfoldedArtistStat & { songSecMap: Map<string, number> }>();
  // Music Director aggregation (strictly verified only)
  const directorMap = new Map<
    string,
    UnfoldedDirectorStat & { songIds: Set<string>; songSecMap: Map<string, number> }
  >();
  const genreMap = new Map<string, { sec: number; plays: number }>();
  const langMap = new Map<string, { sec: number; plays: number }>();
  const monthlySeconds = new Array<number>(12).fill(0);
  const weekdaySeconds = new Array<number>(7).fill(0);
  const uniqueMonthsUsed = new Set<number>();

  for (const ev of meaningfulEvents) {
    // Month & weekday
    if (ev.monthIndex >= 0 && ev.monthIndex < 12) {
      monthlySeconds[ev.monthIndex] += ev.listenedSec;
      uniqueMonthsUsed.add(ev.monthIndex);
    }
    if (ev.weekdayIndex >= 0 && ev.weekdayIndex < 7) {
      weekdaySeconds[ev.weekdayIndex] += ev.listenedSec;
    }

    // Song
    const existingSong = songMap.get(ev.songId);
    if (existingSong) {
      existingSong.listeningSeconds += ev.listenedSec;
      existingSong.playCount += 1;
      if (ev.completed) existingSong.completedCount += 1;
      if (!existingSong.coverUrl && ev.coverUrl) existingSong.coverUrl = ev.coverUrl;
      if (!existingSong.directorCreditVerified && ev.directorCreditVerified) {
        existingSong.musicDirectors = ev.musicDirectors;
        existingSong.directorCreditVerified = true;
      }
    } else {
      songMap.set(ev.songId, {
        songId: ev.songId,
        title: ev.title,
        artist: ev.artist,
        singer: ev.singer,
        album: ev.album,
        coverUrl: ev.coverUrl,
        releaseYear: ev.releaseYear,
        musicDirectors: ev.musicDirectors || [],
        directorCreditVerified: Boolean(ev.directorCreditVerified),
        listeningSeconds: ev.listenedSec,
        playCount: 1,
        completedCount: ev.completed ? 1 : 0,
        genre: ev.genre,
        language: ev.language,
      });
    }

    // Artists (split safely excluding actors/labels)
    const artists = splitRealArtistNames({
      artist: ev.artist,
      singer: ev.singer,
      artists: ev.artists,
    });
    for (const rawName of artists) {
      const key = normalizeDisplayArtistKey(rawName);
      if (!key) continue;
      const portrait = resolvePortraitFromMap(portraitsMap, rawName, key);
      const existing = artistMap.get(key);
      if (existing) {
        existing.listeningSeconds += ev.listenedSec;
        existing.playCount += 1;
        if (ev.completed) existing.completedCount += 1;
        existing.songSecMap.set(ev.title, (existing.songSecMap.get(ev.title) || 0) + ev.listenedSec);
        if (!existing.profileImage && portrait?.profileImage) {
          existing.profileImage = portrait.profileImage;
          existing.cropPosition = portrait.cropPosition;
          existing.imageVerificationStatus = portrait.imageVerificationStatus;
        }
      } else {
        const sMap = new Map<string, number>();
        sMap.set(ev.title, ev.listenedSec);
        artistMap.set(key, {
          name: portrait?.name || rawName,
          normalizedName: key,
          listeningSeconds: ev.listenedSec,
          playCount: 1,
          completedCount: ev.completed ? 1 : 0,
          profileImage: portrait?.profileImage,
          cropPosition: portrait?.cropPosition,
          imageVerificationStatus: portrait?.imageVerificationStatus,
          songSecMap: sMap,
        });
      }
    }

    // Verified Music Directors ONLY
    if (ev.directorCreditVerified && ev.musicDirectors.length > 0) {
      const srcLabel = creditsMap?.[ev.songId]?.verifiedSource || "Verified Soundtrack Credit";
      for (const dirName of ev.musicDirectors) {
        const key = normalizeDisplayArtistKey(dirName);
        if (!key) continue;
        const portrait = resolvePortraitFromMap(portraitsMap, dirName, key);
        const existing = directorMap.get(key);
        if (existing) {
          existing.listeningSeconds += ev.listenedSec;
          existing.playCount += 1;
          existing.songIds.add(ev.songId);
          existing.songSecMap.set(ev.title, (existing.songSecMap.get(ev.title) || 0) + ev.listenedSec);
          if (!existing.sampleAlbum && ev.album) existing.sampleAlbum = ev.album;
          if (!existing.profileImage && portrait?.profileImage) {
            existing.profileImage = portrait.profileImage;
            existing.cropPosition = portrait.cropPosition;
            existing.imageVerificationStatus = portrait.imageVerificationStatus;
          }
        } else {
          const sMap = new Map<string, number>();
          sMap.set(ev.title, ev.listenedSec);
          directorMap.set(key, {
            name: portrait?.name || dirName,
            normalizedName: key,
            listeningSeconds: ev.listenedSec,
            playCount: 1,
            songCount: 1,
            sampleAlbum: ev.album || undefined,
            profileImage: portrait?.profileImage,
            cropPosition: portrait?.cropPosition,
            imageVerificationStatus: portrait?.imageVerificationStatus,
            verifiedSource: srcLabel,
            songIds: new Set([ev.songId]),
            songSecMap: sMap,
          });
        }
      }
    }

    // Genre & Language
    const gBucket = normalizeGenreBucket(ev.genre, ev.title);
    const gPrev = genreMap.get(gBucket) || { sec: 0, plays: 0 };
    genreMap.set(gBucket, { sec: gPrev.sec + ev.listenedSec, plays: gPrev.plays + 1 });

    const lBucket = normalizeLanguageBucket(ev.language, ev.genre);
    const lPrev = langMap.get(lBucket) || { sec: 0, plays: 0 };
    langMap.set(lBucket, { sec: lPrev.sec + ev.listenedSec, plays: lPrev.plays + 1 });
  }

  // Sort ranked entities
  const sortedSongs = Array.from(songMap.values()).sort(
    (a, b) => b.listeningSeconds - a.listeningSeconds || b.playCount - a.playCount
  );

  const sortedArtists: UnfoldedArtistStat[] = Array.from(artistMap.values())
    .map((entry) => {
      let topSongTitle = "";
      let topSongSec = -1;
      entry.songSecMap.forEach((sec, title) => {
        if (sec > topSongSec) {
          topSongSec = sec;
          topSongTitle = title;
        }
      });
      return {
        name: entry.name,
        normalizedName: entry.normalizedName,
        listeningSeconds: entry.listeningSeconds,
        playCount: entry.playCount,
        completedCount: entry.completedCount,
        topSongTitle,
        profileImage: entry.profileImage,
        cropPosition: entry.cropPosition,
        imageVerificationStatus: entry.imageVerificationStatus,
      };
    })
    .sort((a, b) => b.listeningSeconds - a.listeningSeconds || b.playCount - a.playCount)
    .slice(0, 5);

  const sortedDirectors: UnfoldedDirectorStat[] = Array.from(directorMap.values())
    .map((entry) => {
      let topSongTitle = "";
      let topSongSec = -1;
      entry.songSecMap.forEach((sec, title) => {
        if (sec > topSongSec) {
          topSongSec = sec;
          topSongTitle = title;
        }
      });
      return {
        name: entry.name,
        normalizedName: entry.normalizedName,
        listeningSeconds: entry.listeningSeconds,
        playCount: entry.playCount,
        songCount: entry.songIds.size,
        topSongTitle,
        sampleAlbum: entry.sampleAlbum,
        profileImage: entry.profileImage,
        cropPosition: entry.cropPosition,
        imageVerificationStatus: entry.imageVerificationStatus,
        verifiedSource: entry.verifiedSource,
      };
    })
    .sort((a, b) => b.listeningSeconds - a.listeningSeconds || b.songCount - a.songCount)
    .slice(0, 4);

  const denomSec = Math.max(1, totalListeningSeconds);
  const topGenres: UnfoldedDistributionStat[] = Array.from(genreMap.entries())
    .map(([label, v]) => ({
      label,
      listeningSeconds: v.sec,
      playCount: v.plays,
      percentage: Math.max(1, Math.round((v.sec / denomSec) * 100)),
    }))
    .sort((a, b) => b.listeningSeconds - a.listeningSeconds)
    .slice(0, 6);

  const topLanguages: UnfoldedDistributionStat[] = Array.from(langMap.entries())
    .map(([label, v]) => ({
      label,
      listeningSeconds: v.sec,
      playCount: v.plays,
      percentage: Math.max(1, Math.round((v.sec / denomSec) * 100)),
    }))
    .sort((a, b) => b.listeningSeconds - a.listeningSeconds)
    .slice(0, 5);

  // Peak Month & Weekday
  let mostActiveMonthIndex = 0;
  let maxMonthSec = -1;
  monthlySeconds.forEach((sec, idx) => {
    if (sec > maxMonthSec) {
      maxMonthSec = sec;
      mostActiveMonthIndex = idx;
    }
  });

  let mostActiveWeekdayIndex = 0;
  let maxWeekdaySec = -1;
  weekdaySeconds.forEach((sec, idx) => {
    if (sec > maxWeekdaySec) {
      maxWeekdaySec = sec;
      mostActiveWeekdayIndex = idx;
    }
  });

  const chronologicalMeaningful = [...meaningfulEvents].sort(
    (a, b) => new Date(a.playedAtIso).getTime() - new Date(b.playedAtIso).getTime()
  );

  // Find a genuine, memorable discovery (either highest-replayed discovery after first play, or first completed song of the year)
  const firstTrack = chronologicalMeaningful.find((e) => e.completed) || chronologicalMeaningful[0];
  const topDiscoveryTrack = firstTrack
    ? {
        songId: firstTrack.songId,
        title: firstTrack.title,
        artist: firstTrack.artist,
        monthLabel: MONTH_NAMES[firstTrack.monthIndex] || MONTH_NAMES[mostActiveMonthIndex],
        coverUrl: firstTrack.coverUrl,
      }
    : undefined;

  const uniqueSongsCount = songMap.size;
  const uniqueArtistsCount = artistMap.size;
  const longestStreakDays = computeLongestListeningStreakDays(meaningfulEvents);
  const discoveryRatePct =
    meaningfulEvents.length > 0
      ? Math.min(100, Math.round((uniqueSongsCount / meaningfulEvents.length) * 100))
      : 0;

  const status =
    meaningfulEvents.length === 0
      ? "empty"
      : meaningfulEvents.length >= UNFOLDED_MIN_PLAYS_FOR_READY
        ? "ready"
        : "collecting";

  const isIncompleteHistorical =
    hasLegacyEstimates || (meaningfulEvents.length > 0 && uniqueMonthsUsed.size < 3);

  const historicalNote = hasLegacyEstimates
    ? "Includes earlier playback history logs; live listening-duration tracking powers newer sessions."
    : meaningfulEvents.length > 0 && uniqueMonthsUsed.size < 3
      ? `Based on your recorded ${year} OVARA listening sessions.`
      : undefined;

  const personality =
    meaningfulEvents.length >= 1
      ? classifyMusicPersonality({
          meaningfulEvents,
          topGenres,
          topSongsCount: uniqueSongsCount,
          uniqueArtistsCount,
          totalMeaningfulPlays: meaningfulEvents.length,
        })
      : null;

  const milestones: UnfoldedMilestoneItem[] = [];
  if (meaningfulEvents.length > 0) {
    milestones.push({
      label: "Peak Listening Month",
      value: MONTH_NAMES[mostActiveMonthIndex],
      detail: `${Math.max(1, Math.round(maxMonthSec / 60))} minutes streamed`,
    });
    if (longestStreakDays >= 2) {
      milestones.push({
        label: "Longest Listening Streak",
        value: `${longestStreakDays} Days`,
        detail: "Consecutive days tuning in on OVARA",
      });
    } else {
      milestones.push({
        label: "Favorite Listening Day",
        value: WEEKDAY_NAMES[mostActiveWeekdayIndex],
        detail: "Your highest concentration of music time",
      });
    }
    milestones.push({
      label: "Discovery Ratio",
      value: `${discoveryRatePct}%`,
      detail: `${uniqueSongsCount} unique tracks across ${meaningfulEvents.length} sessions`,
    });
  }

  return {
    year,
    userId,
    generatedAt: new Date().toISOString(),
    timezone: tz,
    status,
    hasOpened: Boolean(params.hasOpened),
    isIncompleteHistorical,
    historicalNote,
    minimumMeaningfulPlaysRequired: UNFOLDED_MIN_PLAYS_FOR_READY,
    currentMeaningfulPlays: meaningfulEvents.length,
    summary: {
      totalListeningSeconds,
      totalMinutes,
      totalHoursDecimal,
      meaningfulPlays: meaningfulEvents.length,
      completedPlays,
      skippedPlays: skippedEvents.length,
      uniqueSongsCount,
      uniqueArtistsCount,
      uniqueDirectorsCount: sortedDirectors.length,
      mostActiveMonthIndex,
      mostActiveMonthLabel: MONTH_NAMES[mostActiveMonthIndex],
      mostActiveMonthMinutes: Math.max(0, Math.round(maxMonthSec / 60)),
      mostActiveWeekdayIndex,
      mostActiveWeekdayLabel: WEEKDAY_NAMES[mostActiveWeekdayIndex],
      longestStreakDays,
      discoveryRatePct,
      topDiscoveryTrack,
    },
    topArtists: sortedArtists,
    topSong: sortedSongs[0] || null,
    topDirectors: sortedDirectors,
    topGenres,
    topLanguages,
    monthlyMinutes: monthlySeconds.map((s) => Math.round(s / 60)),
    personality,
    milestones,
  };
}

export async function enrichCreditsAndPortraitsForEvents(
  events: ListeningEventRecord[]
): Promise<EnrichedUnfoldedCreditsResponse> {
  if (events.length === 0) {
    return { credits: {}, portraits: {} };
  }
  const uniqueTracks = new Map<
    string,
    { songId: string; title: string; artist: string; album?: string; releaseYear?: string }
  >();
  const artistNames = new Set<string>();

  for (const ev of events) {
    if (!uniqueTracks.has(ev.songId)) {
      uniqueTracks.set(ev.songId, {
        songId: ev.songId,
        title: ev.title,
        artist: ev.artist,
        album: ev.album,
        releaseYear: ev.releaseYear,
      });
    }
    for (const a of splitRealArtistNames({
      artist: ev.artist,
      singer: ev.singer,
      artists: ev.artists,
    })) {
      artistNames.add(a);
    }
  }

  try {
    const { data } = await api.post<EnrichedUnfoldedCreditsResponse>("/unfolded/enrich-credits", {
      tracks: Array.from(uniqueTracks.values()).slice(0, 300),
      artistNames: Array.from(artistNames).slice(0, 120),
    });
    return {
      credits: data?.credits || {},
      portraits: data?.portraits || {},
    };
  } catch {
    return { credits: {}, portraits: {} };
  }
}

export function formatRecapDurationCompact(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const totalMin = Math.round(safe / 60);
  if (totalMin < 60) {
    return `${Math.max(1, totalMin)}m`;
  }
  const hrs = Math.floor(totalMin / 60);
  const rem = totalMin % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}
