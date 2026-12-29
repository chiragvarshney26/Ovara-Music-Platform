import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getStoredTrackLyrics, upsertStoredTrackLyrics } from "../db/index.ts";
import { BHAKTI_CATALOG } from "../data/bhaktiCatalog.ts";
import { getBhaktiSongById } from "./bhaktiService.ts";
import { getCatalogSongById } from "./catalogImporter.ts";
import {
  alignLyricsWithGemini,
  discoverAndSyncLyricsWithGemini,
  distributeLinesEvenly,
  fetchJioSaavnLyrics,
  fetchLyricsOvhFallback,
  fetchYouTubeTimedCaptions,
  transcribeDirectAudioLyrics,
} from "./aiLyricsEngine.ts";

export interface SyncedLyricWord {
  timeSec: number;
  endTimeSec?: number;
  text: string;
}

export interface SyncedLyricLine {
  lyricEventId: string;
  occurrenceIndex: number;
  timeSec: number;
  endTimeSec?: number;
  text: string;
  words?: SyncedLyricWord[];
}

export type LyricsTimingMode = "word" | "line" | "plain" | "none";

export type LyricsSyncStatus =
  | "VERIFIED_WORD_SYNC"
  | "VERIFIED_LINE_SYNC"
  | "NEEDS_ALIGNMENT"
  | "UNSYNCED"
  | "VERSION_MISMATCH";

export interface LyricsDiagnostics {
  synchronizationStatus: LyricsSyncStatus;
  source: string;
  audioVersionId: string;
  matchedTitle?: string;
  matchedArtist?: string;
  matchedAlbum?: string;
  matchedDurationSec?: number;
  requestedDurationSec?: number;
  durationMismatchSec?: number;
  timestampValid: boolean;
  timestampsMonotonic: boolean;
  totalOccurrences: number;
  uniqueLineCount: number;
  repeatedLineOccurrences: number;
  hasWordTimestamps: boolean;
  issues: string[];
}

export interface LyricsLookupResult {
  trackId: string;
  title: string;
  artist: string;
  language: string;
  format: "lrc" | "plain" | "none";
  isSynced: boolean;
  timingMode: LyricsTimingMode;
  hasWordTimestamps: boolean;
  synchronizationStatus: LyricsSyncStatus;
  audioVersionId: string;
  matchedDurationSec?: number;
  durationMismatchSec?: number;
  isrc?: string;
  source: string;
  lines: SyncedLyricLine[];
  plainText: string;
  rawLrc?: string;
  diagnostics: LyricsDiagnostics;
  cached?: boolean;
}

interface LrcLibRecord {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DISK_CACHE_PATH = path.resolve(__dirname, "../data/lyricsCache.json");
const MAX_DISK_CACHE_ENTRIES = 600;
const CACHE_SCHEMA_VERSION = 3;

const memoryCache = new Map<string, { expiresAt: number; data: LyricsLookupResult }>();
const inFlightLookups = new Map<string, Promise<LyricsLookupResult>>();
const diagnosticsLog = new Map<string, LyricsDiagnostics>();
const POSITIVE_TTL_MS = 1000 * 60 * 60 * 24; // 24h
const NEGATIVE_TTL_MS = 1000 * 60 * 20; // 20m

let diskCacheLoaded = false;
const diskCacheMap = new Map<
  string,
  { schemaVersion?: number; updatedAt: number; data: LyricsLookupResult }
>();
let diskWriteTimer: ReturnType<typeof setTimeout> | null = null;

function ensureDiskCacheLoaded(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    if (!fs.existsSync(DISK_CACHE_PATH)) return;
    const raw = fs.readFileSync(DISK_CACHE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Record<
      string,
      { schemaVersion?: number; updatedAt?: number; data?: LyricsLookupResult }
    >;
    for (const [key, entry] of Object.entries(parsed)) {
      // Only load schema v2 version-scoped entries; legacy meta:: keys caused version/duration drift!
      if (
        entry?.schemaVersion === CACHE_SCHEMA_VERSION &&
        entry?.data &&
        entry.data.format &&
        entry.data.format !== "none"
      ) {
        diskCacheMap.set(key, {
          schemaVersion: CACHE_SCHEMA_VERSION,
          updatedAt: Number(entry.updatedAt) || Date.now(),
          data: entry.data,
        });
      }
    }
  } catch {
    // Ignore corrupt disk cache and rebuild lazily
  }
}

function scheduleDiskPersist(): void {
  if (diskWriteTimer) return;
  diskWriteTimer = setTimeout(() => {
    diskWriteTimer = null;
    try {
      const entries = Array.from(diskCacheMap.entries())
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
        .slice(0, MAX_DISK_CACHE_ENTRIES);
      const out: Record<
        string,
        { schemaVersion: number; updatedAt: number; data: LyricsLookupResult }
      > = {};
      for (const [k, v] of entries) {
        out[k] = {
          schemaVersion: CACHE_SCHEMA_VERSION,
          updatedAt: v.updatedAt,
          data: v.data,
        };
      }
      fs.writeFileSync(DISK_CACHE_PATH, JSON.stringify(out), "utf8");
    } catch {
      // Non-fatal if filesystem is read-only
    }
  }, 600);
}

function saveToLayeredCaches(
  keys: string[],
  result: LyricsLookupResult,
  ttlMs: number
): void {
  const expiresAt = Date.now() + ttlMs;
  diagnosticsLog.set(result.audioVersionId || result.trackId, result.diagnostics);
  for (const k of keys) {
    if (!k) continue;
    memoryCache.set(k, { expiresAt, data: result });
    if (result.format !== "none" && result.synchronizationStatus !== "VERSION_MISMATCH") {
      ensureDiskCacheLoaded();
      diskCacheMap.set(k, {
        schemaVersion: CACHE_SCHEMA_VERSION,
        updatedAt: Date.now(),
        data: result,
      });
    }
  }
  if (result.format !== "none" && result.synchronizationStatus !== "VERSION_MISMATCH") {
    scheduleDiskPersist();
  }
}

export function getLyricsDiagnosticsSnapshot(trackIdOrVersion?: string): LyricsDiagnostics[] {
  if (trackIdOrVersion) {
    const exact = diagnosticsLog.get(trackIdOrVersion);
    if (exact) return [exact];
    return Array.from(diagnosticsLog.entries())
      .filter(([k]) => k.includes(trackIdOrVersion))
      .map(([, v]) => v);
  }
  return Array.from(diagnosticsLog.values()).slice(-50);
}

const GENERIC_LABEL_PATTERN =
  /^(t[\s-]?series|zee music(?:\s+company)?|sony music(?:\s+india)?|saregama|tips(?:\s+official)?|yrf|speed records|desi music factory|vevo|official|various artists|records|music india|times music|tseries)$/i;

/**
 * Extracts meaningful audio version modifiers that alter timing/arrangement.
 * NEVER strip these before version verification — Remix, Slowed, Live, Reprise,
 * Extended, etc. MUST NOT borrow timestamps from the original studio recording!
 */
const VERSION_MODIFIER_PATTERNS: Array<{ token: string; regex: RegExp }> = [
  { token: "slowed", regex: /\bslowed\b|\bslowed\s*(?:&|\+|and)\s*reverb\b/i },
  { token: "sped_up", regex: /\bsped\s*up\b|\bspeed\s*up\b|\bnightcore\b/i },
  { token: "remix", regex: /\bremix\b|\bedm\s*mix\b|\bclub\s*mix\b|\bdj\s*mix\b|\bmashup\b|\bflip\b/i },
  { token: "reprise", regex: /\breprise\b/i },
  { token: "live", regex: /\blive(?:\s+(?:at|from|in|version|session|performance|concert))?\b/i },
  { token: "unplugged", regex: /\bunplugged\b/i },
  { token: "acoustic", regex: /\bacoustic\b/i },
  { token: "lofi", regex: /\blo[\s-]?fi\b/i },
  { token: "extended", regex: /\bextended(?:\s+(?:mix|version|cut))?\b/i },
  { token: "radio_edit", regex: /\bradio\s*edit\b/i },
  { token: "instrumental", regex: /\binstrumental\b|\bkaraoke\b|\bminus\s*one\b/i },
  { token: "female_version", regex: /\bfemale\s*(?:version|ver\.?)\b/i },
  { token: "male_version", regex: /\bmale\s*(?:version|ver\.?)\b/i },
  { token: "duet", regex: /\bduet\s*(?:version|ver\.?)\b/i },
  { token: "movie_version", regex: /\b(?:movie|film|theatrical)\s*(?:version|ver\.?|cut)\b/i },
  { token: "rerecorded", regex: /\bre[\s-]?recorded\b|\btaylor'?s\s*version\b/i },
];

export function detectVersionModifiers(raw: string): string[] {
  if (!raw) return [];
  const mods: string[] = [];
  for (const entry of VERSION_MODIFIER_PATTERNS) {
    if (entry.regex.test(raw)) mods.push(entry.token);
  }
  return mods.sort();
}

/**
 * Strips ONLY platform/upload noise (e.g. "Official Video", "4K", "T-Series")
 * while leaving meaningful version indicators intact for strict matching.
 */
function stripUploadNoise(raw: string): string {
  return raw
    .replace(
      /\s*\((?:From|Feat\.?|Ft\.?|Official(?:\s+Music)?\s*(?:Video|Audio)?|Lyric(?:al)?\s*(?:Video)?|Video|Audio|Full\s*(?:Song|Video|Audio)?|8K|4K|HD|HQ)[^)]*\)/gi,
      ""
    )
    .replace(
      /\s*\[(?:Official|Lyric|Lyrical|Video|Audio|4K|8K|HD|HQ|Full\s+Song|MV)[^\]]*\]/gi,
      ""
    )
    .replace(
      /\s*\|\s*(?:Official|Full\s+Video|Full\s+Song|Lyrical|4K|HD|T-Series|Zee\s+Music|Sony\s+Music|YRF).*$/i,
      ""
    )
    .replace(
      /\b(?:Official\s+(?:Music\s+)?Video|Full\s+Video\s+Song|Lyrical\s+Video|Full\s+Audio|Video\s+Song)\b/gi,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();
}

function cleanCoreTitle(raw: string): string {
  return stripUploadNoise(raw)
    .replace(
      /\s*\((?:Remix|Reprise|Slowed|Reverb|Lo[\s-]?fi|Unplugged|Acoustic|Live|Extended|Radio\s*Edit|Club\s*Mix|Sped\s*Up|Female|Male|Duet|Movie\s*Version|Film\s*Version|Remaster(?:ed)?|Instrumental|Karaoke)[^)]*\)/gi,
      ""
    )
    .replace(
      /\s*-\s*(?:Remix|Reprise|Slowed|Reverb|Lo[\s-]?fi|Unplugged|Acoustic|Live|Extended|Radio\s*Edit|Original|Lyrical|Official|Full|Movie\s*Version|Film\s*Version).*$/i,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();
}

function buildTitleVariants(rawTitle: string): string[] {
  const variants: string[] = [];
  const add = (val: string) => {
    const t = val.replace(/^["'“”]+|["'“”]+$/g, "").trim();
    if (t.length >= 2 && !variants.some((v) => v.toLowerCase() === t.toLowerCase())) {
      variants.push(t);
    }
  };

  // Prefer title with version info preserved first, then core title ONLY when no version modifiers exist
  const cleanedKeepVersion = stripUploadNoise(rawTitle);
  add(cleanedKeepVersion);

  const hasMods = detectVersionModifiers(rawTitle).length > 0;
  const core = cleanCoreTitle(rawTitle);
  if (!hasMods) {
    add(core);
  }

  const pipeSplit = cleanedKeepVersion.split(/\s*[|–—]\s*/)[0];
  if (pipeSplit && pipeSplit.length >= 3) add(pipeSplit);

  if (!hasMods) {
    const dashSplit = core.split(/\s+-\s+/)[0];
    if (dashSplit && dashSplit.length >= 3) add(dashSplit);

    const colonSplit = core.includes(":") ? core.split(":").slice(1).join(":") : "";
    if (colonSplit && colonSplit.trim().length >= 3) add(colonSplit);

    const noParens = core.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
    if (noParens.length >= 3) add(noParens);

    const translit = noParens
      .replace(/aa/gi, "a")
      .replace(/ee/gi, "i")
      .replace(/oo/gi, "u")
      .replace(/\bmein\b/gi, "me")
      .replace(/\bnahin\b/gi, "nahi")
      .trim();
    if (translit.length >= 3 && translit.toLowerCase() !== noParens.toLowerCase()) {
      add(translit);
    }

    const reverseMein = noParens
      .replace(/\bme\b/gi, "mein")
      .replace(/\bnahi\b/gi, "nahin")
      .trim();
    if (reverseMein.length >= 3 && reverseMein.toLowerCase() !== noParens.toLowerCase()) {
      add(reverseMein);
    }
  }

  return variants.slice(0, 5);
}

function extractCandidateArtists(rawArtist: string): string[] {
  const parts = rawArtist
    .split(/[,;&/]|\bfeat\.?\b|\bft\.?\b|\bwith\b|\s+x\s+/i)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 2 && !GENERIC_LABEL_PATTERN.test(p));

  const unique: string[] = [];
  for (const p of parts) {
    if (!unique.some((u) => u.toLowerCase() === p.toLowerCase())) {
      unique.push(p);
    }
  }
  return unique.slice(0, 4);
}

function primaryArtistName(raw: string): string {
  const candidates = extractCandidateArtists(raw);
  if (candidates.length > 0) return candidates[0];
  const first = raw.split(/[,&]|\bfeat\.?\b|\bft\.?\b|\bwith\b|\//i)[0] || raw;
  return first.replace(/\s+/g, " ").trim();
}

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\u0a00-\u0a7f\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function detectLanguage(text: string, fallback = "Unknown"): string {
  if (/[\u0900-\u097f]/.test(text)) return "Hindi";
  if (/[\u0a00-\u0a7f]/.test(text)) return "Punjabi";
  return fallback;
}

function parseTimestampToken(
  minStr: string,
  secStr: string,
  fracRaw = "0",
  offsetSec = 0
): number | null {
  const minutes = Number(minStr);
  const seconds = Number(secStr);
  const fracSec =
    fracRaw.length === 3
      ? Number(fracRaw) / 1000
      : fracRaw.length === 2
      ? Number(fracRaw) / 100
      : fracRaw.length === 1
      ? Number(fracRaw) / 10
      : 0;
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || !Number.isFinite(fracSec)) {
    return null;
  }
  if (seconds < 0 || seconds >= 60 || minutes < 0) return null;
  return Math.max(0, Number((minutes * 60 + seconds + fracSec + offsetSec).toFixed(3)));
}

export function buildAudioVersionId(params: {
  trackId?: string;
  youtubeVideoId?: string;
  audioVersionId?: string;
  playbackSource?: string;
  isPreviewOnly?: boolean;
  isrc?: string;
  title: string;
  artist: string;
  durationSec?: number;
}): string {
  if (params.audioVersionId && params.audioVersionId.trim()) {
    return params.audioVersionId.trim().slice(0, 200);
  }
  const mods = detectVersionModifiers(params.title).join("+") || "orig";
  const durBucket =
    params.durationSec && params.durationSec > 0 ? `${Math.round(params.durationSec)}s` : "nodur";
  const previewFlag = params.isPreviewOnly ? "prev" : "full";
  const sourcePart = params.youtubeVideoId
    ? `yt:${params.youtubeVideoId}`
    : params.isrc
    ? `isrc:${params.isrc}`
    : params.playbackSource
    ? `src:${params.playbackSource}`
    : params.trackId || "track";
  return `${sourcePart}|${previewFlag}|${mods}|${durBucket}`.slice(0, 200);
}

/**
 * Enriches an ordered array of lyric lines with unique event IDs, repeated-line
 * occurrence indices (0, 1, 2...), and validated non-overlapping endTimeSec bounds.
 * NEVER deduplicates repeated lines!
 */
export function enrichLyricTimeline(
  rawLines: ReadonlyArray<{
    timeSec: number;
    endTimeSec?: number;
    text: string;
    words?: SyncedLyricWord[];
  }>,
  trackDurationSec?: number
): {
  lines: SyncedLyricLine[];
  totalOccurrences: number;
  uniqueLineCount: number;
  repeatedLineOccurrences: number;
  timestampsMonotonic: boolean;
  hasWordTimestamps: boolean;
} {
  const occurrenceCounts = new Map<string, number>();
  let timestampsMonotonic = true;
  let prevTime = -1;

  // Stable sort preserving original declaration order when timestamps are equal
  const indexed = rawLines
    .filter((l) => l && typeof l.text === "string" && l.text.trim().length > 0 && Number.isFinite(l.timeSec) && l.timeSec >= 0)
    .map((l, idx) => ({ l, idx }));

  for (const item of indexed) {
    if (item.l.timeSec < prevTime) timestampsMonotonic = false;
    prevTime = item.l.timeSec;
  }

  indexed.sort((a, b) => (a.l.timeSec !== b.l.timeSec ? a.l.timeSec - b.l.timeSec : a.idx - b.idx));

  const enriched: SyncedLyricLine[] = indexed.map(({ l }, seqIdx) => {
    const cleanText = l.text.replace(/\s+/g, " ").trim();
    const norm = normalizeToken(cleanText) || cleanText.toLowerCase();
    const occurrenceIndex = occurrenceCounts.get(norm) || 0;
    occurrenceCounts.set(norm, occurrenceIndex + 1);

    const next = indexed[seqIdx + 1]?.l;
    // Preserve explicit endTimeSec (e.g. from blank LRC instrumental-break marker)
    // and ensure it never bleeds past the next lyric event's start time
    let endTimeSec: number | undefined;
    if (typeof l.endTimeSec === "number" && Number.isFinite(l.endTimeSec) && l.endTimeSec > l.timeSec) {
      endTimeSec = next ? Math.min(l.endTimeSec, next.timeSec) : l.endTimeSec;
    } else if (next && next.timeSec > l.timeSec) {
      endTimeSec = next.timeSec;
    } else if (trackDurationSec && trackDurationSec > l.timeSec) {
      endTimeSec = trackDurationSec;
    }

    // Validate monotonic word timings if present
    let validWords: SyncedLyricWord[] | undefined;
    if (Array.isArray(l.words) && l.words.length > 0) {
      const cleanedWords: SyncedLyricWord[] = [];
      let lastWordStart = l.timeSec - 0.05;
      for (let wi = 0; wi < l.words.length; wi++) {
        const w = l.words[wi];
        if (!w || !w.text.trim() || !Number.isFinite(w.timeSec) || w.timeSec < 0) continue;
        if (w.timeSec < lastWordStart) continue; // drop corrupt backwards word tag
        const nextW = l.words[wi + 1];
        const wEnd =
          typeof w.endTimeSec === "number" && Number.isFinite(w.endTimeSec) && w.endTimeSec > w.timeSec
            ? w.endTimeSec
            : nextW && Number.isFinite(nextW.timeSec) && nextW.timeSec > w.timeSec
            ? nextW.timeSec
            : endTimeSec && endTimeSec > w.timeSec
            ? endTimeSec
            : undefined;
        cleanedWords.push(
          wEnd !== undefined
            ? { timeSec: Number(w.timeSec.toFixed(3)), endTimeSec: Number(wEnd.toFixed(3)), text: w.text.trim() }
            : { timeSec: Number(w.timeSec.toFixed(3)), text: w.text.trim() }
        );
        lastWordStart = w.timeSec;
      }
      if (cleanedWords.length >= 2) {
        validWords = cleanedWords;
      }
    }

    return {
      lyricEventId: `ev_${seqIdx}_${Math.round(l.timeSec * 1000)}`,
      occurrenceIndex,
      timeSec: Number(l.timeSec.toFixed(3)),
      ...(endTimeSec !== undefined && endTimeSec > l.timeSec
        ? { endTimeSec: Number(endTimeSec.toFixed(3)) }
        : {}),
      text: cleanText,
      ...(validWords ? { words: validWords } : {}),
    };
  });

  const uniqueLineCount = occurrenceCounts.size;
  const repeatedLineOccurrences = Math.max(0, enriched.length - uniqueLineCount);
  const wordTaggedLines = enriched.filter((l) => Array.isArray(l.words) && l.words.length >= 2).length;
  const hasWordTimestamps =
    enriched.length > 0 &&
    wordTaggedLines >= Math.min(2, enriched.length) &&
    wordTaggedLines / enriched.length >= 0.15;

  return {
    lines: enriched,
    totalOccurrences: enriched.length,
    uniqueLineCount,
    repeatedLineOccurrences,
    timestampsMonotonic,
    hasWordTimestamps,
  };
}

/**
 * Parses standard LRC (`[mm:ss.xx]`), multi-tag repeated chorus lines
 * (`[00:15.00][01:12.00]Dil mera`), blank instrumental gap markers (`[00:42.00]`),
 * AND Enhanced LRC word-level tags (`<mm:ss.xx>`).
 *
 * CRITICAL FIXES:
 * - Captures leading text before the first `<mm:ss.xx>` tag using line start time.
 * - Uses trailing empty `<mm:ss.xx>` tag as the last word's exact `endTimeSec`.
 * - Preserves blank `[mm:ss.xx]` timestamps as explicit phrase endings (fixes solo hang!).
 * - NEVER deduplicates repeated lines — every occurrence becomes its own event!
 */
export function parseLrcContent(rawLrc: string, trackDurationSec?: number): SyncedLyricLine[] {
  if (!rawLrc || typeof rawLrc !== "string") return [];

  let offsetSec = 0;
  interface RawEvent {
    timeSec: number;
    text: string;
    isGapMarker: boolean;
    words?: SyncedLyricWord[];
  }
  const events: RawEvent[] = [];
  const rawLines = rawLrc.split(/\r?\n/);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const offsetMatch = trimmed.match(/^\[offset:([+-]?\d+)\]$/i);
    if (offsetMatch) {
      offsetSec = Number(offsetMatch[1]) / 1000;
      continue;
    }

    // Skip LRC metadata headers
    if (/^\[(ar|ti|al|au|by|re|ve|length|tool|id):[^\]]*\]$/i.test(trimmed)) {
      continue;
    }

    const lineTagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = lineTagRegex.exec(trimmed)) !== null) {
      const ts = parseTimestampToken(match[1], match[2], match[3], offsetSec);
      if (ts !== null) timestamps.push(ts);
    }

    if (timestamps.length === 0) continue;

    const rawContent = trimmed.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, "").trim();

    // Blank timestamp marker signals end of previous vocal line / start of instrumental break
    if (!rawContent) {
      for (const ts of timestamps) {
        events.push({ timeSec: ts, text: "", isGapMarker: true });
      }
      continue;
    }

    const lyricText = rawContent
      .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!lyricText) continue;

    const hasInlineWordTags = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(rawContent);

    for (const timeSec of timestamps) {
      let words: SyncedLyricWord[] | undefined;

      if (hasInlineWordTags) {
        const parsedWords: SyncedLyricWord[] = [];
        // Capture any leading text BEFORE the first <mm:ss.xx> tag!
        const firstTagIdx = rawContent.search(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/);
        if (firstTagIdx > 0) {
          const leadingText = rawContent.slice(0, firstTagIdx).replace(/\s+/g, " ").trim();
          if (leadingText) {
            parsedWords.push({ timeSec, text: leadingText });
          }
        }

        const tagRegex = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;
        let wm: RegExpExecArray | null;
        while ((wm = tagRegex.exec(rawContent)) !== null) {
          const wTime = parseTimestampToken(wm[1], wm[2], wm[3], offsetSec);
          if (wTime === null) continue;
          const wText = wm[4].replace(/\s+/g, " ").trim();
          if (wText) {
            // Link previous word's endTimeSec if missing
            if (parsedWords.length > 0 && parsedWords[parsedWords.length - 1].endTimeSec === undefined) {
              if (wTime > parsedWords[parsedWords.length - 1].timeSec) {
                parsedWords[parsedWords.length - 1].endTimeSec = wTime;
              }
            }
            parsedWords.push({ timeSec: wTime, text: wText });
          } else if (parsedWords.length > 0 && wTime > parsedWords[parsedWords.length - 1].timeSec) {
            // Trailing empty <mm:ss.xx> acts as exact closing timestamp for the preceding word!
            parsedWords[parsedWords.length - 1].endTimeSec = wTime;
          }
        }

        // Handle multi-tag line shift: preserve relative offsets if same line repeated at multiple [mm:ss.xx]
        if (parsedWords.length >= 2) {
          const baseDelta = timeSec - timestamps[0];
          words =
            Math.abs(baseDelta) > 0.001
              ? parsedWords.map((w) => ({
                  timeSec: Math.max(0, Number((w.timeSec + baseDelta).toFixed(3))),
                  ...(w.endTimeSec !== undefined
                    ? { endTimeSec: Math.max(0, Number((w.endTimeSec + baseDelta).toFixed(3))) }
                    : {}),
                  text: w.text,
                }))
              : parsedWords;
        }
      }

      events.push({ timeSec, text: lyricText, isGapMarker: false, words });
    }
  }

  // Stable sort including blank gap markers so we close vocal lines cleanly at instrumental breaks
  const ordered = events
    .map((ev, idx) => ({ ev, idx }))
    .sort((a, b) => (a.ev.timeSec !== b.ev.timeSec ? a.ev.timeSec - b.ev.timeSec : a.idx - b.idx))
    .map((x) => x.ev);

  const vocalLines: Array<{
    timeSec: number;
    endTimeSec?: number;
    text: string;
    words?: SyncedLyricWord[];
  }> = [];

  for (const ev of ordered) {
    if (ev.isGapMarker) {
      const prev = vocalLines[vocalLines.length - 1];
      if (prev && prev.endTimeSec === undefined && ev.timeSec > prev.timeSec) {
        prev.endTimeSec = ev.timeSec;
      }
      continue;
    }
    vocalLines.push({
      timeSec: ev.timeSec,
      text: ev.text,
      ...(ev.words ? { words: ev.words } : {}),
    });
  }

  return enrichLyricTimeline(vocalLines, trackDurationSec).lines;
}

function validateTimelineAgainstDuration(
  lines: SyncedLyricLine[],
  durationSec?: number
): { valid: boolean; issues: string[]; mismatch: boolean } {
  const issues: string[] = [];
  let mismatch = false;
  if (lines.length === 0) {
    return { valid: false, issues: ["No timestamped lyric lines"], mismatch: false };
  }

  let prev = -1;
  for (const l of lines) {
    if (!Number.isFinite(l.timeSec) || l.timeSec < 0) {
      issues.push("Negative or non-finite timestamp found");
      return { valid: false, issues, mismatch: false };
    }
    if (l.timeSec < prev) {
      issues.push("Non-monotonic line timestamp ordering detected");
    }
    prev = l.timeSec;
  }

  if (durationSec && durationSec > 35) {
    const lastTs = lines[lines.length - 1].timeSec;
    if (lastTs > durationSec + 4) {
      issues.push(`Last lyric (${lastTs.toFixed(1)}s) exceeds audio duration (${durationSec.toFixed(1)}s)`);
      mismatch = true;
    } else if (durationSec > 60 && lastTs < durationSec * 0.25) {
      issues.push(`Lyrics end unusually early (${lastTs.toFixed(1)}s / ${durationSec.toFixed(1)}s)`);
      mismatch = true;
    }
  }

  return { valid: issues.length === 0, issues, mismatch };
}

async function fetchLrcLibJson<T>(url: string, timeoutMs = 3200): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "OVARA-Music-App/2.0 (https://ovara.app)",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function areVersionModifiersCompatible(targetTitle: string, candidateTitle: string): boolean {
  const targetMods = detectVersionModifiers(targetTitle);
  const candMods = detectVersionModifiers(candidateTitle);
  if (targetMods.length === 0 && candMods.length === 0) return true;
  if (targetMods.length !== candMods.length) return false;
  return targetMods.every((m, i) => m === candMods[i]);
}

function scoreLrcLibMatch(
  candidate: LrcLibRecord,
  targetTitle: string,
  targetArtists: string[],
  durationSec?: number,
  targetAlbum?: string
): { score: number; matchedArtist: boolean; durationDiff?: number } {
  const rawCandTitle = candidate.trackName || "";
  const cTitle = normalizeToken(stripUploadNoise(rawCandTitle));
  const tTitle = normalizeToken(stripUploadNoise(targetTitle));
  const cArtist = normalizeToken(candidate.artistName || "");

  if (!cTitle || !tTitle || candidate.instrumental) {
    return { score: -1, matchedArtist: false };
  }

  // Strictly block version mismatches (e.g. Remix/Slowed/Live/Reprise vs Original!)
  if (!areVersionModifiersCompatible(targetTitle, rawCandTitle)) {
    return { score: -1, matchedArtist: false };
  }

  let score = 0;
  const cCore = normalizeToken(cleanCoreTitle(rawCandTitle));
  const tCore = normalizeToken(cleanCoreTitle(targetTitle));

  if (cTitle === tTitle || (cCore && tCore && cCore === tCore)) {
    score += 55;
  } else if (cCore.includes(tCore) || tCore.includes(cCore)) {
    const lenRatio = Math.min(cCore.length, tCore.length) / Math.max(cCore.length, tCore.length);
    if (lenRatio < 0.5) return { score: -1, matchedArtist: false };
    score += Math.round(28 + lenRatio * 18);
  } else {
    const tWords = tCore.split(" ").filter((w) => w.length > 1);
    const cWordSet = new Set(cCore.split(" "));
    const matches = tWords.filter((w) => cWordSet.has(w)).length;
    if (tWords.length === 0 || matches / tWords.length < 0.7) {
      return { score: -1, matchedArtist: false };
    }
    score += Math.round((matches / tWords.length) * 32);
  }

  let matchedArtist = false;
  if (targetArtists.length > 0 && cArtist) {
    let bestArtistPoints = 0;
    for (const rawArt of targetArtists) {
      const tArtist = normalizeToken(rawArt);
      if (!tArtist) continue;
      if (cArtist === tArtist || cArtist.includes(tArtist) || tArtist.includes(cArtist)) {
        bestArtistPoints = Math.max(bestArtistPoints, 35);
        matchedArtist = true;
      } else {
        const aWords = tArtist.split(" ").filter((w) => w.length > 2);
        const aMatches = aWords.filter((w) => cArtist.includes(w)).length;
        if (aWords.length > 0 && aMatches / aWords.length >= 0.5) {
          bestArtistPoints = Math.max(bestArtistPoints, Math.round((aMatches / aWords.length) * 24));
          matchedArtist = true;
        }
      }
    }
    score += bestArtistPoints;
  }

  // Prefer tight duration matches, while allowing up to 45s variance for official video intros/outros
  let durationDiff: number | undefined;
  if (durationSec && durationSec > 35 && candidate.duration && candidate.duration > 0) {
    durationDiff = Math.abs(candidate.duration - durationSec);
    if (durationDiff <= 2) score += 26;
    else if (durationDiff <= 5) score += 16;
    else if (durationDiff <= 10) score += 6;
    else if (durationDiff <= 20) score -= 6;
    else if (durationDiff <= 45) score -= 18;
    else return { score: -1, matchedArtist, durationDiff };
  }

  if (targetAlbum && !/^single$/i.test(targetAlbum) && candidate.albumName) {
    const tAlbum = normalizeToken(stripUploadNoise(targetAlbum));
    const cAlbum = normalizeToken(stripUploadNoise(candidate.albumName));
    if (tAlbum && cAlbum) {
      if (cAlbum === tAlbum) score += 16;
      else if (cAlbum.includes(tAlbum) || tAlbum.includes(cAlbum)) score += 9;
    }
  }

  if (candidate.syncedLyrics && candidate.syncedLyrics.trim().length > 0) {
    score += 20;
  } else if (candidate.plainLyrics && candidate.plainLyrics.trim().length > 0) {
    score += 6;
  } else {
    return { score: -1, matchedArtist, durationDiff };
  }

  return { score, matchedArtist, durationDiff };
}

function isExactCandidateAcceptable(
  candidate: LrcLibRecord,
  targetTitle: string,
  durationSec?: number
): boolean {
  if (!candidate || candidate.instrumental) return false;
  if (!candidate.syncedLyrics && !candidate.plainLyrics) return false;
  if (!areVersionModifiersCompatible(targetTitle, candidate.trackName || targetTitle)) {
    return false;
  }
  if (durationSec && durationSec > 35 && candidate.duration && candidate.duration > 0) {
    return Math.abs(candidate.duration - durationSec) <= 12;
  }
  return true;
}

async function queryLrcLib(params: {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
}): Promise<{ record: LrcLibRecord | null; versionMismatchDetected: boolean; durationDiff?: number }> {
  const titleVariants = buildTitleVariants(params.title);
  const candidateArtists = extractCandidateArtists(params.artist);
  if (titleVariants.length === 0) {
    return { record: null, versionMismatchDetected: false };
  }

  const primaryTitle = titleVariants[0];
  const primaryArtist = candidateArtists[0] || primaryArtistName(params.artist);
  let sawRejectedVersionMismatch = false;

  // Fire exact /api/get + multi-strategy /api/search requests concurrently so LRCLIB resolves fast (< 1.5s typical)
  const artistsToTry =
    candidateArtists.length > 0
      ? candidateArtists.slice(0, 2)
      : primaryArtist
      ? [primaryArtist]
      : [];

  const exactRequests = artistsToTry.map((artistCandidate, idx) => {
    const exactUrl = new URL("https://lrclib.net/api/get");
    exactUrl.searchParams.set("track_name", primaryTitle);
    exactUrl.searchParams.set("artist_name", artistCandidate);
    if (params.album && !/^single$/i.test(params.album) && idx === 0) {
      exactUrl.searchParams.set("album_name", stripUploadNoise(params.album));
    }
    if (params.durationSec && params.durationSec > 10) {
      exactUrl.searchParams.set("duration", String(Math.round(params.durationSec)));
    }
    return fetchLrcLibJson<LrcLibRecord>(exactUrl.toString(), 2800);
  });

  const searchQueries: Array<{
    track_name?: string;
    artist_name?: string;
    q?: string;
    requireHighConfidence: boolean;
  }> = [];
  if (primaryArtist) {
    searchQueries.push({ track_name: primaryTitle, artist_name: primaryArtist, requireHighConfidence: false });
    searchQueries.push({ q: `${primaryTitle} ${primaryArtist}`, requireHighConfidence: false });
  }
  for (const altTitle of titleVariants.slice(1, 3)) {
    if (primaryArtist) {
      searchQueries.push({ q: `${altTitle} ${primaryArtist}`, requireHighConfidence: false });
    }
  }
  if (primaryTitle.length >= 4) {
    searchQueries.push({
      track_name: primaryTitle,
      requireHighConfidence: candidateArtists.length > 0,
    });
  }

  const searchRequests = searchQueries.map((query) => {
    const searchUrl = new URL("https://lrclib.net/api/search");
    if (query.track_name) searchUrl.searchParams.set("track_name", query.track_name);
    if (query.artist_name) searchUrl.searchParams.set("artist_name", query.artist_name);
    if (query.q) searchUrl.searchParams.set("q", query.q);
    return fetchLrcLibJson<LrcLibRecord[]>(searchUrl.toString(), 3200).then((candidates) => ({
      query,
      candidates,
    }));
  });

  const [exactSettled, searchSettled] = await Promise.all([
    Promise.allSettled(exactRequests),
    Promise.allSettled(searchRequests),
  ]);

  for (const res of exactSettled) {
    if (res.status !== "fulfilled") continue;
    const exact = res.value;
    if (exact && !exact.instrumental && (exact.syncedLyrics || exact.plainLyrics)) {
      if (isExactCandidateAcceptable(exact, params.title, params.durationSec)) {
        const diff =
          params.durationSec && exact.duration
            ? Math.abs(exact.duration - params.durationSec)
            : undefined;
        // Prefer exact synced hit immediately; if plain-only, keep evaluating search hits for synced LRC
        if (exact.syncedLyrics) {
          return { record: exact, versionMismatchDetected: false, durationDiff: diff };
        }
      } else {
        sawRejectedVersionMismatch = true;
      }
    }
  }

  let best: LrcLibRecord | null = null;
  let bestScore = -1;
  let bestDiff: number | undefined;
  let fallbackPlainMismatch: LrcLibRecord | null = null;

  for (const res of exactSettled) {
    if (res.status !== "fulfilled" || !res.value) continue;
    const exact = res.value;
    if (!exact.instrumental && (exact.syncedLyrics || exact.plainLyrics)) {
      const { score, durationDiff } = scoreLrcLibMatch(
        exact,
        params.title,
        candidateArtists,
        params.durationSec,
        params.album
      );
      if (score >= 48 && score > bestScore) {
        bestScore = score;
        best = exact;
        bestDiff = durationDiff;
      }
    }
  }

  for (const res of searchSettled) {
    if (res.status !== "fulfilled") continue;
    const { query, candidates } = res.value;
    if (!Array.isArray(candidates) || candidates.length === 0) continue;

    for (const cand of candidates) {
      const { score, matchedArtist, durationDiff } = scoreLrcLibMatch(
        cand,
        params.title,
        candidateArtists,
        params.durationSec,
        params.album
      );
      if (score === -1 && cand.trackName && cand.plainLyrics) {
        const cCore = normalizeToken(cleanCoreTitle(cand.trackName));
        const tCore = normalizeToken(cleanCoreTitle(params.title));
        if (cCore && tCore && cCore === tCore) {
          sawRejectedVersionMismatch = true;
          if (!fallbackPlainMismatch) fallbackPlainMismatch = cand;
        }
      }
      const minThreshold = query.requireHighConfidence && !matchedArtist ? 72 : 48;
      if (score >= minThreshold && score > bestScore) {
        bestScore = score;
        best = cand;
        bestDiff = durationDiff;
      }
    }
  }

  if (!best && sawRejectedVersionMismatch && fallbackPlainMismatch) {
    return { record: fallbackPlainMismatch, versionMismatchDetected: true };
  }

  return { record: best, versionMismatchDetected: sawRejectedVersionMismatch, durationDiff: bestDiff };
}

function findMatchingBhaktiCatalogEntry(title: string, artist: string) {
  const normTitle = normalizeToken(cleanCoreTitle(title));
  const normArtist = normalizeToken(primaryArtistName(artist));
  if (!normTitle) return undefined;

  for (const entry of BHAKTI_CATALOG) {
    if (!entry.syncedLyrics?.length && !entry.lyrics?.trim()) continue;
    const eTitle = normalizeToken(cleanCoreTitle(entry.title));
    if (eTitle === normTitle) {
      if (!normArtist) return entry;
      const eArtist = normalizeToken(entry.singer);
      if (!eArtist || eArtist.includes(normArtist) || normArtist.includes(eArtist)) {
        return entry;
      }
    }
  }
  return undefined;
}

function makeDiagnostics(params: {
  synchronizationStatus: LyricsSyncStatus;
  source: string;
  audioVersionId: string;
  matchedTitle?: string;
  matchedArtist?: string;
  matchedAlbum?: string;
  matchedDurationSec?: number;
  requestedDurationSec?: number;
  durationMismatchSec?: number;
  timestampValid?: boolean;
  timestampsMonotonic?: boolean;
  totalOccurrences?: number;
  uniqueLineCount?: number;
  repeatedLineOccurrences?: number;
  hasWordTimestamps?: boolean;
  issues?: string[];
}): LyricsDiagnostics {
  return {
    synchronizationStatus: params.synchronizationStatus,
    source: params.source,
    audioVersionId: params.audioVersionId,
    matchedTitle: params.matchedTitle,
    matchedArtist: params.matchedArtist,
    matchedAlbum: params.matchedAlbum,
    matchedDurationSec: params.matchedDurationSec,
    requestedDurationSec: params.requestedDurationSec,
    durationMismatchSec: params.durationMismatchSec,
    timestampValid: params.timestampValid ?? false,
    timestampsMonotonic: params.timestampsMonotonic ?? true,
    totalOccurrences: params.totalOccurrences ?? 0,
    uniqueLineCount: params.uniqueLineCount ?? 0,
    repeatedLineOccurrences: params.repeatedLineOccurrences ?? 0,
    hasWordTimestamps: params.hasWordTimestamps ?? false,
    issues: params.issues ?? [],
  };
}

function normalizeCachedEntry(
  data: LyricsLookupResult,
  overrideTrackId: string,
  audioVersionId: string,
  requestedDurationSec?: number,
  cached = true
): LyricsLookupResult {
  const enriched = data.isSynced && data.lines.length > 0
    ? enrichLyricTimeline(data.lines, requestedDurationSec || data.matchedDurationSec)
    : null;
  const lines = enriched ? enriched.lines : [];
  const hasWords = Boolean(enriched?.hasWordTimestamps);
  const timingMode: LyricsTimingMode =
    data.isSynced && lines.length > 0
      ? hasWords
        ? "word"
        : "line"
      : data.format === "plain" && data.plainText.trim().length > 0
      ? "plain"
      : "none";

  const durationMismatchSec =
    requestedDurationSec && requestedDurationSec > 35 && data.matchedDurationSec && data.matchedDurationSec > 0
      ? Number(Math.abs(data.matchedDurationSec - requestedDurationSec).toFixed(2))
      : data.durationMismatchSec;

  const status: LyricsSyncStatus =
    data.synchronizationStatus ||
    (timingMode === "word"
      ? "VERIFIED_WORD_SYNC"
      : timingMode === "line"
      ? "VERIFIED_LINE_SYNC"
      : timingMode === "plain"
      ? "NEEDS_ALIGNMENT"
      : "UNSYNCED");

  return {
    ...data,
    trackId: overrideTrackId,
    audioVersionId,
    timingMode,
    hasWordTimestamps: hasWords,
    synchronizationStatus: status,
    durationMismatchSec,
    lines,
    diagnostics: data.diagnostics
      ? {
          ...data.diagnostics,
          audioVersionId,
          requestedDurationSec,
          durationMismatchSec,
          synchronizationStatus: status,
          totalOccurrences: enriched?.totalOccurrences ?? 0,
          uniqueLineCount: enriched?.uniqueLineCount ?? 0,
          repeatedLineOccurrences: enriched?.repeatedLineOccurrences ?? 0,
          hasWordTimestamps: hasWords,
        }
      : makeDiagnostics({
          synchronizationStatus: status,
          source: data.source,
          audioVersionId,
          matchedDurationSec: data.matchedDurationSec,
          requestedDurationSec,
          durationMismatchSec,
          timestampValid: data.isSynced,
          timestampsMonotonic: enriched?.timestampsMonotonic ?? true,
          totalOccurrences: enriched?.totalOccurrences ?? 0,
          uniqueLineCount: enriched?.uniqueLineCount ?? 0,
          repeatedLineOccurrences: enriched?.repeatedLineOccurrences ?? 0,
          hasWordTimestamps: hasWords,
        }),
    cached,
  };
}

export async function lookupTrackLyrics(input: {
  trackId?: string;
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  language?: string;
  isrc?: string;
  youtubeVideoId?: string;
  audioVersionId?: string;
  playbackSource?: string;
  audioUrl?: string;
  isPreviewOnly?: boolean;
}): Promise<LyricsLookupResult> {
  ensureDiskCacheLoaded();

  const catalogSong =
    (input.trackId ? getBhaktiSongById(input.trackId) || getCatalogSongById(input.trackId) : undefined) ||
    undefined;

  const title = (input.title || catalogSong?.title || "").trim();
  const artist = (input.artist || catalogSong?.artist || "").trim();
  const album = (input.album || catalogSong?.album || "").trim();
  const durationSec = input.durationSec || catalogSong?.duration || undefined;
  const fallbackLang = input.language || catalogSong?.language || "Unknown";
  const isPreview = Boolean(input.isPreviewOnly || (durationSec && durationSec > 0 && durationSec <= 35));
  const versionMods = detectVersionModifiers(title);
  const audioVersionId = buildAudioVersionId({
    trackId: input.trackId,
    youtubeVideoId: input.youtubeVideoId,
    audioVersionId: input.audioVersionId,
    playbackSource: input.playbackSource,
    isPreviewOnly: isPreview,
    isrc: input.isrc,
    title,
    artist,
    durationSec,
  });

  // Version- & duration-scoped cache key prevents Remix/Slowed/Preview/Original collisions!
  const durBucket = durationSec && durationSec > 0 ? Math.round(durationSec / 2) * 2 : 0;
  const canonicalKey = title
    ? `v2:${normalizeToken(stripUploadNoise(title))}::${normalizeToken(primaryArtistName(artist))}::${versionMods.join("+") || "orig"}::${durBucket}s`.slice(0, 160)
    : "";
  const cacheKey = (
    input.trackId
      ? `${input.trackId}::${versionMods.join("+") || "orig"}::${durBucket}s${isPreview ? "::prev" : ""}`
      : canonicalKey || "unknown"
  ).slice(0, 160);
  const cacheKeys = [cacheKey, canonicalKey].filter(Boolean);

  if (!title) {
    const emptyDiag = makeDiagnostics({
      synchronizationStatus: "UNSYNCED",
      source: "none",
      audioVersionId,
      issues: ["Missing track title"],
    });
    return {
      trackId: cacheKey,
      title: "",
      artist: "",
      language: fallbackLang,
      format: "none",
      isSynced: false,
      timingMode: "none",
      hasWordTimestamps: false,
      synchronizationStatus: "UNSYNCED",
      audioVersionId,
      source: "none",
      lines: [],
      plainText: "",
      diagnostics: emptyDiag,
    };
  }

  // 1. Embedded verified synced/plain lyrics from OVARA Catalog / Bhakti hymn corpus
  const matchedBhakti =
    !catalogSong?.syncedLyrics?.length && !catalogSong?.lyrics && versionMods.length === 0
      ? findMatchingBhaktiCatalogEntry(title, artist)
      : undefined;

  const syncedSource = catalogSong?.syncedLyrics?.length
    ? catalogSong.syncedLyrics
    : matchedBhakti?.syncedLyrics;
  const syncedSourceLabel =
    catalogSong?.lyricsSource || matchedBhakti?.lyricsSource || "OVARA Verified Text";

  if (syncedSource && syncedSource.length > 0 && !isPreview && versionMods.length === 0) {
    const enriched = enrichLyricTimeline(syncedSource, durationSec);
    const joined = enriched.lines.map((l) => l.text).join("\n");
    const status: LyricsSyncStatus = enriched.hasWordTimestamps
      ? "VERIFIED_WORD_SYNC"
      : "VERIFIED_LINE_SYNC";
    const diagnostics = makeDiagnostics({
      synchronizationStatus: status,
      source: syncedSourceLabel,
      audioVersionId,
      matchedTitle: catalogSong?.title || title,
      matchedArtist: catalogSong?.artist || artist,
      matchedDurationSec: catalogSong?.duration || durationSec,
      requestedDurationSec: durationSec,
      timestampValid: true,
      timestampsMonotonic: enriched.timestampsMonotonic,
      totalOccurrences: enriched.totalOccurrences,
      uniqueLineCount: enriched.uniqueLineCount,
      repeatedLineOccurrences: enriched.repeatedLineOccurrences,
      hasWordTimestamps: enriched.hasWordTimestamps,
    });
    diagnosticsLog.set(audioVersionId, diagnostics);
    return {
      trackId: cacheKey,
      title: catalogSong?.title || title,
      artist: catalogSong?.artist || artist,
      language: detectLanguage(joined, catalogSong?.language || fallbackLang),
      format: "lrc",
      isSynced: true,
      timingMode: enriched.hasWordTimestamps ? "word" : "line",
      hasWordTimestamps: enriched.hasWordTimestamps,
      synchronizationStatus: status,
      audioVersionId,
      matchedDurationSec: catalogSong?.duration || durationSec,
      source: syncedSourceLabel,
      lines: enriched.lines,
      plainText: joined,
      diagnostics,
      cached: true,
    };
  }

  // 2. Memory cache check (reuse verified synced hits; auto-upgrade unsynced entries)
  for (const k of cacheKeys) {
    const mem = memoryCache.get(k);
    if (mem && mem.expiresAt > Date.now() && mem.data.isSynced && mem.data.lines.length > 0) {
      return normalizeCachedEntry(mem.data, cacheKey, audioVersionId, durationSec, true);
    }
  }

  // 3. Disk JSON cache check (only v3 version-scoped synced entries)
  for (const k of cacheKeys) {
    const diskHit = diskCacheMap.get(k);
    if (
      diskHit &&
      diskHit.schemaVersion === CACHE_SCHEMA_VERSION &&
      diskHit.data.isSynced &&
      diskHit.data.lines.length > 0
    ) {
      const enriched = normalizeCachedEntry(diskHit.data, cacheKey, audioVersionId, durationSec, true);
      memoryCache.set(cacheKey, { expiresAt: Date.now() + POSITIVE_TTL_MS, data: enriched });
      return enriched;
    }
  }

  // 4. Deduplicate concurrent in-flight lookups for the exact same audio version
  const existingFlight =
    inFlightLookups.get(cacheKey) || (canonicalKey ? inFlightLookups.get(canonicalKey) : undefined);
  if (existingFlight) {
    const shared = await existingFlight;
    return normalizeCachedEntry(shared, cacheKey, audioVersionId, durationSec, true);
  }

  const lookupPromise = (async (): Promise<LyricsLookupResult> => {
    // 5. PostgreSQL cache check (timeout-guarded so a cold DB never stalls lyrics loading)
    const dbCached = await Promise.race([
      getStoredTrackLyrics(cacheKey).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
    ]);
    if (
      dbCached &&
      dbCached.isSynced &&
      dbCached.syncedLines.length > 0 &&
      (!dbCached.audioVersionId ||
        !durationSec ||
        !dbCached.matchedDurationSec ||
        isPreview ||
        Math.abs(dbCached.matchedDurationSec - durationSec) <= 20)
    ) {
      const enrichedLines = enrichLyricTimeline(
        dbCached.syncedLines,
        durationSec || dbCached.matchedDurationSec
      );
      const hasWords = Boolean(enrichedLines?.hasWordTimestamps);
      const storedStatus = (dbCached.synchronizationStatus ||
        (dbCached.isSynced
          ? hasWords
            ? "VERIFIED_WORD_SYNC"
            : "VERIFIED_LINE_SYNC"
          : dbCached.format === "plain"
          ? "NEEDS_ALIGNMENT"
          : "UNSYNCED")) as LyricsSyncStatus;
      const mismatchSec =
        durationSec && durationSec > 35 && dbCached.matchedDurationSec
          ? Number(Math.abs(dbCached.matchedDurationSec - durationSec).toFixed(2))
          : undefined;
      const diagnostics = makeDiagnostics({
        synchronizationStatus: storedStatus,
        source: dbCached.source,
        audioVersionId,
        matchedDurationSec: dbCached.matchedDurationSec,
        requestedDurationSec: durationSec,
        durationMismatchSec: mismatchSec,
        timestampValid: Boolean(enrichedLines?.lines.length),
        timestampsMonotonic: enrichedLines?.timestampsMonotonic ?? true,
        totalOccurrences: enrichedLines?.totalOccurrences ?? 0,
        uniqueLineCount: enrichedLines?.uniqueLineCount ?? 0,
        repeatedLineOccurrences: enrichedLines?.repeatedLineOccurrences ?? 0,
        hasWordTimestamps: hasWords,
      });
      const result: LyricsLookupResult = {
        trackId: dbCached.trackId,
        title: dbCached.title || title,
        artist: dbCached.artist || artist,
        language: dbCached.language || fallbackLang,
        format: dbCached.format,
        isSynced: Boolean(enrichedLines?.lines.length),
        timingMode:
          enrichedLines?.lines.length
            ? hasWords
              ? "word"
              : "line"
            : dbCached.format === "plain"
            ? "plain"
            : "none",
        hasWordTimestamps: hasWords,
        synchronizationStatus: storedStatus,
        audioVersionId,
        matchedDurationSec: dbCached.matchedDurationSec,
        durationMismatchSec: mismatchSec,
        isrc: dbCached.isrc,
        source: dbCached.source,
        lines: enrichedLines?.lines || [],
        plainText: dbCached.plainText,
        rawLrc: dbCached.rawLrc || undefined,
        diagnostics,
        cached: true,
      };
      saveToLayeredCaches(cacheKeys, result, POSITIVE_TTL_MS);
      return result;
    }

    // 6. Query LRCLIB (primary fast provider)
    const { record: lrcRecord, versionMismatchDetected, durationDiff } = await queryLrcLib({
      title,
      artist,
      album,
      durationSec: isPreview ? undefined : durationSec,
    });

    // Helper to build, cache, persist, and return a continuous synchronized lyrics result
    const commitSyncedResult = (
      rawLines: SyncedLyricLine[],
      plainText: string,
      sourceLabel: string,
      matchedDuration?: number,
      rawLrc?: string,
      matchedTitle?: string,
      matchedArtist?: string,
      matchedAlbum?: string
    ): LyricsLookupResult => {
      const enrichedMeta = enrichLyricTimeline(rawLines, durationSec || matchedDuration);
      const mismatchSec =
        matchedDuration && durationSec && durationSec > 35
          ? Number(Math.abs(matchedDuration - durationSec).toFixed(2))
          : undefined;
      const status: LyricsSyncStatus = enrichedMeta.hasWordTimestamps
        ? "VERIFIED_WORD_SYNC"
        : "VERIFIED_LINE_SYNC";

      const diagnostics = makeDiagnostics({
        synchronizationStatus: status,
        source: sourceLabel,
        audioVersionId,
        matchedTitle: matchedTitle || title,
        matchedArtist: matchedArtist || artist,
        matchedAlbum: matchedAlbum || album,
        matchedDurationSec: matchedDuration || durationSec,
        requestedDurationSec: durationSec,
        durationMismatchSec: mismatchSec,
        timestampValid: true,
        timestampsMonotonic: enrichedMeta.timestampsMonotonic,
        totalOccurrences: enrichedMeta.totalOccurrences,
        uniqueLineCount: enrichedMeta.uniqueLineCount,
        repeatedLineOccurrences: enrichedMeta.repeatedLineOccurrences,
        hasWordTimestamps: enrichedMeta.hasWordTimestamps,
      });

      const result: LyricsLookupResult = {
        trackId: cacheKey,
        title,
        artist,
        language: detectLanguage(plainText, fallbackLang),
        format: "lrc",
        isSynced: true,
        timingMode: enrichedMeta.hasWordTimestamps ? "word" : "line",
        hasWordTimestamps: enrichedMeta.hasWordTimestamps,
        synchronizationStatus: status,
        audioVersionId,
        matchedDurationSec: matchedDuration || durationSec,
        durationMismatchSec: mismatchSec,
        isrc: input.isrc,
        source: sourceLabel,
        lines: enrichedMeta.lines,
        plainText,
        ...(rawLrc ? { rawLrc } : {}),
        diagnostics,
        cached: false,
      };
      saveToLayeredCaches(cacheKeys, result, POSITIVE_TTL_MS);
      void upsertStoredTrackLyrics({
        trackId: cacheKey,
        title,
        artist,
        album,
        language: result.language,
        format: "lrc",
        isSynced: true,
        synchronizationStatus: status,
        audioVersionId,
        isrc: input.isrc,
        durationSec,
        matchedDurationSec: matchedDuration || durationSec,
        source: result.source,
        syncedLines: enrichedMeta.lines,
        plainText,
        rawLrc: rawLrc || "",
        diagnostics: diagnostics as unknown as Record<string, unknown>,
      });
      return result;
    };

    // 7. Verified synced LRC candidate from LRCLIB
    if (lrcRecord?.syncedLyrics && !isPreview) {
      const lines = parseLrcContent(lrcRecord.syncedLyrics, durationSec || lrcRecord.duration);
      const validation = validateTimelineAgainstDuration(lines, durationSec || lrcRecord.duration);

      if (lines.length > 0 && !validation.mismatch && !versionMismatchDetected) {
        const plainText =
          (lrcRecord.plainLyrics && lrcRecord.plainLyrics.trim()) ||
          lines.map((l) => l.text).join("\n");
        const sourceLabel = lines.some((l) => Array.isArray(l.words) && l.words.length >= 2)
          ? "LRCLIB (Word-Synced LRC)"
          : "LRCLIB (Synced LRC)";
        return commitSyncedResult(
          lines,
          plainText,
          sourceLabel,
          lrcRecord.duration,
          lrcRecord.syncedLyrics,
          lrcRecord.trackName,
          lrcRecord.artistName,
          lrcRecord.albumName
        );
      }

      // If LRCLIB had a slightly offset/relaxed synced match, only keep it when duration diff is reasonable
      if (
        lines.length >= 4 &&
        (durationDiff === undefined || durationDiff <= 45)
      ) {
        const plainText =
          (lrcRecord.plainLyrics && lrcRecord.plainLyrics.trim()) ||
          lines.map((l) => l.text).join("\n");
        const lastTs = lines[lines.length - 1].timeSec;
        if (!durationSec || lastTs <= durationSec + 6) {
          return commitSyncedResult(
            lines,
            plainText,
            "LRCLIB (Synced LRC)",
            lrcRecord.duration,
            lrcRecord.syncedLyrics,
            lrcRecord.trackName,
            lrcRecord.artistName,
            lrcRecord.albumName
          );
        }
      }
    }

    // 8. Gather fallback sources in parallel (YouTube captions + JioSaavn + lyrics.ovh) for fast multi-provider hit rate
    const initialPlain =
      catalogSong?.lyrics?.trim() ||
      matchedBhakti?.lyrics?.trim() ||
      lrcRecord?.plainLyrics?.trim() ||
      (lrcRecord?.syncedLyrics
        ? parseLrcContent(lrcRecord.syncedLyrics).map((l) => l.text).join("\n")
        : "");

    const [ytResult, jioResult, ovhResult] = await Promise.allSettled([
      input.youtubeVideoId && !isPreview
        ? fetchYouTubeTimedCaptions(input.youtubeVideoId, durationSec)
        : Promise.resolve(null),
      !initialPlain ? fetchJioSaavnLyrics(title, artist) : Promise.resolve(null),
      !initialPlain ? fetchLyricsOvhFallback(title, artist) : Promise.resolve(null),
    ]);

    const ytCaptions = ytResult.status === "fulfilled" ? ytResult.value : null;
    if (ytCaptions && ytCaptions.length >= 4) {
      const enrichedYt = enrichLyricTimeline(ytCaptions, durationSec);
      const plainText = enrichedYt.lines.map((l) => l.text).join("\n");
      return commitSyncedResult(
        enrichedYt.lines,
        plainText,
        "YouTube Captions",
        durationSec
      );
    }

    // 9. Select best retrieved plain lyrics text (Catalog / Bhakti / LRCLIB / JioSaavn / lyrics.ovh)
    const jioPlain = jioResult.status === "fulfilled" ? jioResult.value : null;
    const ovhPlain = ovhResult.status === "fulfilled" ? ovhResult.value : null;
    const plainCandidate = initialPlain || jioPlain || ovhPlain || "";
    const plainSourceLabel = initialPlain
      ? "OVARA Sync"
      : jioPlain
      ? "JioSaavn Sync"
      : "OVARA Sync";

    // 10. If direct audio stream URL is available & text still missing, listen directly to audio!
    if (!plainCandidate && input.audioUrl) {
      const transcribed = await transcribeDirectAudioLyrics(input.audioUrl, durationSec);
      if (transcribed && transcribed.length >= 2) {
        const enrichedAudio = enrichLyricTimeline(transcribed, durationSec);
        const plainText = enrichedAudio.lines.map((l) => l.text).join("\n");
        return commitSyncedResult(
          enrichedAudio.lines,
          plainText,
          "OVARA Audio Sync",
          durationSec
        );
      }
    }

    // 11. Automatically time-align ANY retrieved plain lyrics into a continuous synced timeline
    if (plainCandidate) {
      const targetDur = isPreview ? durationSec || 30 : durationSec;
      const aligned = await alignLyricsWithGemini({
        title,
        artist,
        plainText: plainCandidate,
        durationSec: targetDur,
      });
      const usableLines =
        aligned && aligned.length >= 2
          ? aligned
          : distributeLinesEvenly(
              plainCandidate
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter((l) => l.length > 0),
              targetDur
            );
      if (usableLines.length >= 2) {
        const enrichedAligned = enrichLyricTimeline(usableLines, targetDur);
        return commitSyncedResult(
          enrichedAligned.lines,
          plainCandidate,
          plainSourceLabel,
          durationSec
        );
      }
    }

    // 12. Last-mile automatic grounded discovery for missing regional/new/indie songs
    const discovered = await discoverAndSyncLyricsWithGemini({
      title,
      artist,
      album,
      language: fallbackLang,
      durationSec: isPreview ? durationSec || 30 : durationSec,
    });
    if (discovered && discovered.lines.length >= 3) {
      const enrichedDiscovered = enrichLyricTimeline(
        discovered.lines,
        isPreview ? durationSec || 30 : durationSec
      );
      return commitSyncedResult(
        enrichedDiscovered.lines,
        discovered.plainText,
        "OVARA Sync",
        durationSec
      );
    }

    // 13. Graceful plain fallback if we had text but alignment failed completely
    if (plainCandidate) {
      const diagnostics = makeDiagnostics({
        synchronizationStatus: "NEEDS_ALIGNMENT",
        source: "OVARA Text",
        audioVersionId,
        requestedDurationSec: durationSec,
        issues: ["Plain lyrics displayed"],
      });
      const result: LyricsLookupResult = {
        trackId: cacheKey,
        title,
        artist,
        language: detectLanguage(plainCandidate, fallbackLang),
        format: "plain",
        isSynced: false,
        timingMode: "plain",
        hasWordTimestamps: false,
        synchronizationStatus: "NEEDS_ALIGNMENT",
        audioVersionId,
        isrc: input.isrc,
        source: "OVARA Text",
        lines: [],
        plainText: plainCandidate,
        diagnostics,
        cached: false,
      };
      saveToLayeredCaches([cacheKey], result, NEGATIVE_TTL_MS);
      return result;
    }

    // 14. Honest unavailable state (short TTL so transient upstream issues retry cleanly)
    const diagnostics = makeDiagnostics({
      synchronizationStatus: "UNSYNCED",
      source: "none",
      audioVersionId,
      requestedDurationSec: durationSec,
      issues: ["No lyrics found for this track"],
    });
    const result: LyricsLookupResult = {
      trackId: cacheKey,
      title,
      artist,
      language: fallbackLang,
      format: "none",
      isSynced: false,
      timingMode: "none",
      hasWordTimestamps: false,
      synchronizationStatus: "UNSYNCED",
      audioVersionId,
      source: "none",
      lines: [],
      plainText: "",
      diagnostics,
      cached: false,
    };
    // Keep empty misses briefly in memory only so disk cache is never polluted with unavailable states
    memoryCache.set(cacheKey, { expiresAt: Date.now() + 1000 * 30, data: result });
    return result;
  })();

  inFlightLookups.set(cacheKey, lookupPromise);
  if (canonicalKey) inFlightLookups.set(canonicalKey, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    inFlightLookups.delete(cacheKey);
    if (canonicalKey) inFlightLookups.delete(canonicalKey);
  }
}
