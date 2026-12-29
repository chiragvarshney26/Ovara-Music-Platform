import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type {
  FullTrackStatus,
  PlaybackSource,
  PlaybackType,
  VerificationStatus,
} from "../providers/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../data");
const CACHE_PATH = path.join(DATA_DIR, "soundtrackPlaybackCache.json");

export interface CachedSoundtrackPlaybackRecord {
  songId: string;
  providerTrackId: string;
  youtubeVideoId?: string;
  fallbackYoutubeVideoIds?: string[];
  audioUrl?: string;
  externalUrl?: string;
  channelTitle?: string;
  durationSec: number;
  expectedDurationSec?: number;
  verificationStatus: VerificationStatus;
  playbackType: PlaybackType;
  playbackSource: PlaybackSource;
  fullTrackStatus: FullTrackStatus;
  fullPlaybackAvailable: boolean;
  matchScore?: number;
  matchReason?: string;
  rejectedCandidatesCount?: number;
  rejectReasons?: Record<string, number>;
  movieSlug?: string;
  checkedVia: "youtube_api" | "jamendo_api" | "cross_catalog" | "direct_provider" | "itunes_preview";
  lastPlaybackCheckedAt: string;
}

interface PersistedPlaybackCacheFile {
  version: number;
  updatedAt: string;
  cumulativeRejectedVideos: number;
  rejectReasonsBreakdown: Record<string, number>;
  records: Record<string, CachedSoundtrackPlaybackRecord>;
}

let loaded = false;
let recordsMap = new Map<string, CachedSoundtrackPlaybackRecord>();
let cumulativeRejectedVideos = 0;
let rejectReasonsBreakdown: Record<string, number> = {};
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  try {
    if (!fs.existsSync(CACHE_PATH)) return;
    const raw = fs.readFileSync(CACHE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedPlaybackCacheFile>;
    if (parsed.records && typeof parsed.records === "object") {
      for (const [songId, rec] of Object.entries(parsed.records)) {
        if (rec && typeof rec.songId === "string" && rec.lastPlaybackCheckedAt) {
          recordsMap.set(songId, rec);
        }
      }
    }
    cumulativeRejectedVideos = Math.max(0, Number(parsed.cumulativeRejectedVideos) || 0);
    if (parsed.rejectReasonsBreakdown && typeof parsed.rejectReasonsBreakdown === "object") {
      rejectReasonsBreakdown = { ...parsed.rejectReasonsBreakdown };
    }
  } catch {
    recordsMap = new Map();
    cumulativeRejectedVideos = 0;
    rejectReasonsBreakdown = {};
  }
}

export function flushSoundtrackPlaybackCacheSync(): void {
  ensureLoaded();
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const records: Record<string, CachedSoundtrackPlaybackRecord> = {};
    for (const [k, v] of recordsMap.entries()) {
      records[k] = v;
    }
    const payload: PersistedPlaybackCacheFile = {
      version: 1,
      updatedAt: new Date().toISOString(),
      cumulativeRejectedVideos,
      rejectReasonsBreakdown,
      records,
    };
    const tmpPath = `${CACHE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmpPath, CACHE_PATH);
  } catch {
    // non-fatal disk write error
  }
}

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSoundtrackPlaybackCacheSync();
  }, 400);
}

export function getCachedPlaybackRecord(songId: string): CachedSoundtrackPlaybackRecord | null {
  ensureLoaded();
  return recordsMap.get(songId) || null;
}

export function getAllCachedPlaybackRecords(): CachedSoundtrackPlaybackRecord[] {
  ensureLoaded();
  return Array.from(recordsMap.values());
}

export function getPlaybackRejectionStats(): {
  cumulativeRejectedVideos: number;
  rejectReasonsBreakdown: Record<string, number>;
  cachedRecordCount: number;
  cachedFullCount: number;
  cachedPreviewCount: number;
  cachedUnavailableCount: number;
} {
  ensureLoaded();
  let cachedFullCount = 0;
  let cachedPreviewCount = 0;
  let cachedUnavailableCount = 0;
  for (const r of recordsMap.values()) {
    if (r.fullPlaybackAvailable) cachedFullCount += 1;
    else if (r.playbackType === "preview") cachedPreviewCount += 1;
    else cachedUnavailableCount += 1;
  }
  return {
    cumulativeRejectedVideos,
    rejectReasonsBreakdown: { ...rejectReasonsBreakdown },
    cachedRecordCount: recordsMap.size,
    cachedFullCount,
    cachedPreviewCount,
    cachedUnavailableCount,
  };
}

export function recordRejections(count: number, reasons?: Record<string, number>): void {
  ensureLoaded();
  if (count > 0) {
    cumulativeRejectedVideos += count;
  }
  if (reasons) {
    for (const [reason, n] of Object.entries(reasons)) {
      if (n > 0) {
        rejectReasonsBreakdown[reason] = (rejectReasonsBreakdown[reason] || 0) + n;
      }
    }
  }
  if (count > 0 || reasons) {
    scheduleSave();
  }
}

export function setCachedPlaybackRecord(
  record: CachedSoundtrackPlaybackRecord,
  options?: { allowDowngrade?: boolean; flushImmediately?: boolean }
): boolean {
  ensureLoaded();
  const existing = recordsMap.get(record.songId);
  // Protect verified full-length resolutions from being accidentally overwritten by preview/unavailable
  if (
    existing?.fullPlaybackAvailable &&
    !record.fullPlaybackAvailable &&
    !options?.allowDowngrade
  ) {
    return false;
  }
  recordsMap.set(record.songId, record);
  if (record.rejectedCandidatesCount && record.rejectedCandidatesCount > 0) {
    cumulativeRejectedVideos += record.rejectedCandidatesCount;
  }
  if (record.rejectReasons) {
    for (const [reason, n] of Object.entries(record.rejectReasons)) {
      if (n > 0) {
        rejectReasonsBreakdown[reason] = (rejectReasonsBreakdown[reason] || 0) + n;
      }
    }
  }
  if (options?.flushImmediately) {
    flushSoundtrackPlaybackCacheSync();
  } else {
    scheduleSave();
  }
  return true;
}

export function invalidateCachedPlaybackRecord(songId: string): void {
  ensureLoaded();
  if (recordsMap.delete(songId)) {
    scheduleSave();
  }
}

export function removeDeadVideoFromPlaybackCache(songId: string, deadVideoId: string): void {
  ensureLoaded();
  const existing = recordsMap.get(songId);
  if (!existing) return;
  const cleanDead = deadVideoId.trim();
  const remainingFallbacks = (existing.fallbackYoutubeVideoIds || []).filter((id) => id !== cleanDead);
  if (existing.youtubeVideoId === cleanDead) {
    if (remainingFallbacks.length > 0) {
      recordsMap.set(songId, {
        ...existing,
        youtubeVideoId: remainingFallbacks[0],
        providerTrackId: remainingFallbacks[0],
        fallbackYoutubeVideoIds: remainingFallbacks.slice(1),
        externalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(remainingFallbacks[0])}`,
        lastPlaybackCheckedAt: new Date().toISOString(),
      });
    } else {
      recordsMap.delete(songId);
    }
    scheduleSave();
  } else if (remainingFallbacks.length !== (existing.fallbackYoutubeVideoIds || []).length) {
    recordsMap.set(songId, {
      ...existing,
      fallbackYoutubeVideoIds: remainingFallbacks.length > 0 ? remainingFallbacks : undefined,
      lastPlaybackCheckedAt: new Date().toISOString(),
    });
    scheduleSave();
  }
}
