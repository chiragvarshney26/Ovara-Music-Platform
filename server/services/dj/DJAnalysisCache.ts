import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  getStoredSongAnalysesBatch,
  getStoredSongAnalysis,
  upsertStoredSongAnalysis,
  type SongSectionRecord,
  type StoredSongAnalysisRecord,
} from "../../db/index.ts";
import {
  ANALYSIS_VERSION,
  runHybridAudioAnalysis,
} from "./AudioAnalysisEngine.ts";
import {
  buildUnverifiedFallbackSections,
  deriveBestEntryExitFromSections,
} from "./SongStructureDetector.ts";
import type {
  AnalysisProvenance,
  AnalysisStatus,
  DJTrackAnalysis,
  DjCandidateSong,
  DjSongSection,
  StyleClusterId,
} from "./types.ts";
import { classifyTrackStyle } from "../songStructureAnalyzer.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DISK_CACHE_PATH = path.resolve(__dirname, "../../data/songAnalysisCache.json");

interface RetryState {
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
}

const memoryCache = new Map<string, DJTrackAnalysis>();
const statusMap = new Map<string, AnalysisStatus>();
const inFlightMap = new Map<string, Promise<DJTrackAnalysis>>();
const retryMap = new Map<string, RetryState>();
const backgroundQueue = new Set<string>();

let diskLoaded = false;
let flushTimer: NodeJS.Timeout | null = null;

function mapSectionRecordToDjSection(
  sec: SongSectionRecord & Partial<DjSongSection>,
  fallbackConf: number
): DjSongSection {
  return {
    id: sec.id,
    type: sec.type as DjSongSection["type"],
    label: sec.label,
    startSec: sec.startSec,
    endSec: sec.endSec,
    energyScore: sec.energyScore,
    vocalDensity: sec.vocalDensity,
    vocalPresence: sec.vocalPresence ?? sec.vocalDensity,
    percussionScore: sec.percussionScore ?? 0.45,
    verified: sec.verified,
    confidence: sec.confidence,
    confidenceScore:
      typeof sec.confidenceScore === "number"
        ? sec.confidenceScore
        : sec.verified
          ? fallbackConf
          : 34,
    lyricPreview: sec.lyricPreview,
  };
}

export function hydrateStoredRecordToDjAnalysis(
  rec: StoredSongAnalysisRecord & Partial<Omit<DJTrackAnalysis, "styleCluster" | "sections">>
): DJTrackAnalysis {
  const dur = Math.max(30, rec.durationSec || 210);
  const provenance: AnalysisProvenance =
    rec.analysisProvenance ||
    (rec.confidence === "verified_audio"
      ? "verified_audio"
      : rec.confidence === "verified_lyrics"
        ? "verified_lyrics"
        : "metadata_estimated");

  const defaultSectionConf =
    rec.confidence === "verified_audio" ? 86 : rec.confidence === "verified_lyrics" ? 84 : 34;

  const sections = (rec.sections || []).map((s) =>
    mapSectionRecordToDjSection(s as SongSectionRecord & Partial<DjSongSection>, defaultSectionConf)
  );
  const overallConf =
    typeof rec.overallConfidenceScore === "number"
      ? rec.overallConfidenceScore
      : sections.length > 0
        ? Math.round(sections.reduce((sum, s) => sum + s.confidenceScore, 0) / sections.length)
        : defaultSectionConf;

  const { bestEntryPointSec, bestExitPointSec } = deriveBestEntryExitFromSections(
    sections,
    dur,
    (rec.styleCluster as StyleClusterId) || "bollywood_mid"
  );

  const waveformPeaks =
    Array.isArray(rec.waveformPeaks) && rec.waveformPeaks.length >= 24
      ? rec.waveformPeaks
      : Array.from({ length: 72 }, (_, b) => {
          const secTime = (b / 72) * dur;
          const sec = sections.find((s) => secTime >= s.startSec && secTime <= s.endSec);
          const base = sec ? sec.energyScore / 100 : (rec.energyScore || 55) / 100;
          return Number(
            Math.max(0.14, Math.min(0.95, base * 0.85 + Math.sin(b * 0.72) * 0.08)).toFixed(3)
          );
        });

  const vocalActivityCurve =
    Array.isArray(rec.vocalActivityCurve) && rec.vocalActivityCurve.length >= 24
      ? rec.vocalActivityCurve
      : Array.from({ length: 72 }, (_, b) => {
          const secTime = (b / 72) * dur;
          const sec = sections.find((s) => secTime >= s.startSec && secTime <= s.endSec);
          return Number((sec?.vocalPresence ?? sec?.vocalDensity ?? 0.5).toFixed(3));
        });

  return {
    trackId: rec.trackId,
    title: rec.title,
    artist: rec.artist,
    durationSec: dur,
    analysisVersion: rec.analysisVersion || 1,
    analysisStatus:
      rec.analysisStatus || (rec.confidence === "estimated_unverified" ? "fallback" : "ready"),
    analysisProvenance: provenance,
    bpm: rec.bpm ?? null,
    bpmSource: rec.bpmSource || "unknown",
    bpmConfidence:
      typeof rec.bpmConfidence === "number"
        ? rec.bpmConfidence
        : rec.bpmSource === "verified_audio"
          ? 85
          : rec.bpm
            ? 68
            : 40,
    estimatedTempoBpm: rec.estimatedTempoBpm || 105,
    tempoStability: rec.tempoStability || "steady",
    musicalKey: rec.musicalKey ?? null,
    camelotKey: rec.camelotKey ?? null,
    energyScore: rec.energyScore || 55,
    danceabilityScore: rec.danceabilityScore || 55,
    dynamicRangeScore: rec.dynamicRangeScore ?? 0.42,
    percussionProfile: rec.percussionProfile || "mixed",
    isLiveRecording: Boolean(rec.isLiveRecording),
    styleCluster: (rec.styleCluster as StyleClusterId) || "bollywood_mid",
    sections,
    bestHookStartSec: rec.bestHookStartSec ?? null,
    bestHookEndSec: rec.bestHookEndSec ?? null,
    bestEntryPointSec:
      typeof rec.bestEntryPointSec === "number" ? rec.bestEntryPointSec : bestEntryPointSec,
    bestExitPointSec:
      typeof rec.bestExitPointSec === "number" ? rec.bestExitPointSec : bestExitPointSec,
    waveformPeaks,
    vocalActivityCurve,
    beatGridSec: Array.isArray(rec.beatGridSec) ? rec.beatGridSec : [],
    phraseBoundariesSec: Array.isArray(rec.phraseBoundariesSec) ? rec.phraseBoundariesSec : [],
    confidence: rec.confidence,
    overallConfidenceScore: overallConf,
    analysisSource: rec.analysisSource,
    lyricLineCount: rec.lyricLineCount || 0,
    errorReason: rec.errorReason,
    updatedAt: rec.updatedAt || new Date().toISOString(),
  };
}

export function dehydrateDjAnalysisToStoredRecord(
  analysis: DJTrackAnalysis
): StoredSongAnalysisRecord {
  return {
    trackId: analysis.trackId,
    title: analysis.title,
    artist: analysis.artist,
    durationSec: analysis.durationSec,
    bpm: analysis.bpm,
    bpmSource: analysis.bpmSource,
    estimatedTempoBpm: analysis.estimatedTempoBpm,
    musicalKey: analysis.musicalKey,
    camelotKey: analysis.camelotKey,
    energyScore: analysis.energyScore,
    danceabilityScore: analysis.danceabilityScore,
    styleCluster: analysis.styleCluster,
    sections: analysis.sections.map((s) => ({
      id: s.id,
      type: s.type === "hook" ? "chorus" : s.type,
      label: s.label,
      startSec: s.startSec,
      endSec: s.endSec,
      energyScore: s.energyScore,
      vocalDensity: s.vocalDensity,
      verified: s.verified,
      confidence: s.confidence,
      lyricPreview: s.lyricPreview,
    })),
    bestHookStartSec: analysis.bestHookStartSec,
    bestHookEndSec: analysis.bestHookEndSec,
    confidence: analysis.confidence,
    analysisSource: analysis.analysisSource,
    lyricLineCount: analysis.lyricLineCount,
    updatedAt: analysis.updatedAt,
  };
}

export function ensureAnalysisCacheLoaded(): void {
  if (diskLoaded) return;
  diskLoaded = true;
  try {
    if (!fs.existsSync(DISK_CACHE_PATH)) return;
    const raw = fs.readFileSync(DISK_CACHE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Record<string, StoredSongAnalysisRecord & Partial<DJTrackAnalysis>>;
    if (parsed && typeof parsed === "object") {
      for (const [key, val] of Object.entries(parsed)) {
        if (val && val.trackId && Array.isArray(val.sections)) {
          const hydrated = hydrateStoredRecordToDjAnalysis(val);
          memoryCache.set(key, hydrated);
          statusMap.set(key, hydrated.analysisStatus);
        }
      }
    }
  } catch {
    // Non-fatal if cache absent or unreadable
  }
}

function scheduleDiskFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    try {
      const serializable: Record<string, DJTrackAnalysis> = {};
      let count = 0;
      for (const [k, v] of memoryCache.entries()) {
        serializable[k] = v;
        count += 1;
        if (count >= 2500) break;
      }
      fs.writeFileSync(DISK_CACHE_PATH, JSON.stringify(serializable), "utf8");
    } catch {
      // Non-fatal disk cache flush
    }
  }, 1200);
}

export function getCachedDjAnalysisSync(trackId: string): DJTrackAnalysis | null {
  ensureAnalysisCacheLoaded();
  return memoryCache.get(trackId) || null;
}

export function setCachedDjAnalysis(analysis: DJTrackAnalysis): void {
  ensureAnalysisCacheLoaded();
  memoryCache.set(analysis.trackId, analysis);
  statusMap.set(analysis.trackId, analysis.analysisStatus);
  scheduleDiskFlush();
  void upsertStoredSongAnalysis(dehydrateDjAnalysisToStoredRecord(analysis));
}

export function buildFastMetadataDjAnalysis(song: Partial<DjCandidateSong>): DJTrackAnalysis {
  ensureAnalysisCacheLoaded();
  if (song.id && memoryCache.has(song.id)) {
    return memoryCache.get(song.id)!;
  }

  const style = classifyTrackStyle(song);
  const isPreview =
    song.playbackType === "preview" || song.playbackSource === "itunes_preview" || Boolean(song.isPreviewOnly);
  const dur = Math.max(isPreview ? 30 : 45, Math.round(song.duration || (isPreview ? 30 : 210)));
  const bpm =
    typeof song.bpm === "number" && Number.isFinite(song.bpm) && song.bpm > 35 && song.bpm < 240
      ? Math.round(song.bpm)
      : null;

  const fallbackSections = buildUnverifiedFallbackSections(dur, style.energyScore);
  const coreSeg = fallbackSections[1] || fallbackSections[0];

  return {
    trackId: song.id || `tmp:${song.title || "track"}`,
    title: song.title || "Unknown Title",
    artist: song.artist || song.singer || "Unknown Artist",
    durationSec: dur,
    analysisVersion: ANALYSIS_VERSION,
    analysisStatus: "fallback",
    analysisProvenance: "metadata_estimated",
    bpm,
    bpmSource: bpm ? "metadata" : "unknown",
    bpmConfidence: bpm ? 64 : 36,
    estimatedTempoBpm: bpm ?? style.estimatedTempoBpm,
    tempoStability: "steady",
    musicalKey: null,
    camelotKey: null,
    energyScore: style.energyScore,
    danceabilityScore: style.danceabilityScore,
    dynamicRangeScore: 0.4,
    percussionProfile: style.styleCluster === "devotional_bhakti" ? "acoustic_light" : "mixed",
    isLiveRecording: Boolean(song.isLiveKirtan),
    styleCluster: style.styleCluster as StyleClusterId,
    sections: fallbackSections,
    bestHookStartSec: coreSeg?.startSec ?? 0,
    bestHookEndSec: coreSeg?.endSec ?? Math.min(dur, 75),
    bestEntryPointSec: 0,
    bestExitPointSec: Math.max(20, dur - 4),
    waveformPeaks: Array.from({ length: 72 }, (_, i) =>
      Number(
        Math.max(0.16, Math.min(0.86, (style.energyScore / 100) * 0.72 + Math.sin(i * 0.65) * 0.09)).toFixed(3)
      )
    ),
    vocalActivityCurve: Array(72).fill(0.5),
    beatGridSec: [],
    phraseBoundariesSec: [],
    confidence: "estimated_unverified",
    overallConfidenceScore: 34,
    analysisSource: "metadata_fast",
    lyricLineCount: 0,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Resolve & cache track analysis with in-flight deduplication, DB lookup,
 * optional direct PCM audio decoding, and exponential retry backoff.
 */
export async function getOrAnalyzeDjTrack(
  song: DjCandidateSong,
  options: { fetchLyrics?: boolean; allowAudioDecode?: boolean; forceRefresh?: boolean } = {}
): Promise<DJTrackAnalysis> {
  ensureAnalysisCacheLoaded();

  const isDirectEligible =
    song.playbackSource === "jamendo_stream" ||
    song.playbackSource === "itunes_preview" ||
    song.provider === "jamendo";

  if (!options.forceRefresh) {
    const memHit = memoryCache.get(song.id);
    if (memHit) {
      const needsUpgrade =
        (isDirectEligible && memHit.confidence !== "verified_audio" && Boolean(options.allowAudioDecode)) ||
        (memHit.confidence === "estimated_unverified" &&
          (memHit.analysisVersion < ANALYSIS_VERSION || Boolean(options.fetchLyrics)));
      if (!needsUpgrade) {
        return memHit;
      }
    }

    const dbHit = await getStoredSongAnalysis(song.id);
    if (dbHit) {
      const hydrated = hydrateStoredRecordToDjAnalysis(dbHit);
      const needsUpgrade =
        hydrated.confidence === "estimated_unverified" && Boolean(options.fetchLyrics);
      memoryCache.set(song.id, hydrated);
      statusMap.set(song.id, hydrated.analysisStatus);
      if (!needsUpgrade && (!isDirectEligible || hydrated.confidence === "verified_audio")) {
        return hydrated;
      }
    }
  }

  const retryState = retryMap.get(song.id);
  if (
    !options.forceRefresh &&
    retryState &&
    retryState.attempts >= 2 &&
    Date.now() < retryState.nextRetryAt
  ) {
    return memoryCache.get(song.id) || buildFastMetadataDjAnalysis(song);
  }

  const existingFlight = inFlightMap.get(song.id);
  if (existingFlight) {
    return existingFlight;
  }

  statusMap.set(song.id, "analyzing");
  const promise = (async (): Promise<DJTrackAnalysis> => {
    try {
      const analyzed = await runHybridAudioAnalysis(song, {
        fetchLyrics: options.fetchLyrics,
        allowAudioDecode: options.allowAudioDecode,
      });

      // Preserve higher-provenance verified metrics if new lookup only yielded a weaker tier
      const prev = memoryCache.get(song.id);
      if (
        prev &&
        ((prev.confidence === "verified_audio" && analyzed.confidence !== "verified_audio") ||
          (prev.confidence === "verified_lyrics" && analyzed.confidence === "estimated_unverified"))
      ) {
        const preserved: DJTrackAnalysis = {
          ...prev,
          analysisVersion: ANALYSIS_VERSION,
          analysisStatus: "ready",
        };
        memoryCache.set(song.id, preserved);
        statusMap.set(song.id, preserved.analysisStatus);
        return preserved;
      }

      retryMap.delete(song.id);
      setCachedDjAnalysis(analyzed);
      return analyzed;
    } catch (err) {
      const prevAttempts = retryMap.get(song.id)?.attempts || 0;
      const nextAttempts = prevAttempts + 1;
      const backoffMs = nextAttempts === 1 ? 30_000 : 90_000;
      retryMap.set(song.id, {
        attempts: nextAttempts,
        nextRetryAt: Date.now() + backoffMs,
        lastError: err instanceof Error ? err.message : "Analysis failed",
      });
      statusMap.set(song.id, "fallback");
      const fallback = buildFastMetadataDjAnalysis(song);
      fallback.analysisStatus = "fallback";
      fallback.errorReason = err instanceof Error ? err.message : "Analysis fallback";
      memoryCache.set(song.id, fallback);
      return fallback;
    } finally {
      inFlightMap.delete(song.id);
    }
  })();

  inFlightMap.set(song.id, promise);
  return promise;
}

export function getAnalysisStatusMap(trackIds: string[]): Record<string, AnalysisStatus> {
  ensureAnalysisCacheLoaded();
  const out: Record<string, AnalysisStatus> = {};
  for (const id of trackIds) {
    if (!id) continue;
    if (inFlightMap.has(id)) {
      out[id] = "analyzing";
    } else if (memoryCache.has(id)) {
      out[id] = memoryCache.get(id)!.analysisStatus;
    } else {
      out[id] = statusMap.get(id) || "pending";
    }
  }
  return out;
}

/**
 * Enqueue upcoming DJ tracks for non-blocking background pre-analysis (LRC + permitted direct audio MIR).
 */
export function preAnalyzeQueueBackground(
  songs: DjCandidateSong[],
  options: { allowAudioDecode?: boolean } = {}
): void {
  ensureAnalysisCacheLoaded();
  const queue = songs.filter((s) => {
    if (!s?.id || backgroundQueue.has(s.id) || inFlightMap.has(s.id)) return false;
    const hit = memoryCache.get(s.id);
    if (!hit) return true;
    const isDirect = s.playbackSource === "jamendo_stream" || s.provider === "jamendo";
    return hit.confidence === "estimated_unverified" || (isDirect && hit.confidence !== "verified_audio");
  });

  if (queue.length === 0) return;
  for (const s of queue) {
    backgroundQueue.add(s.id);
    if (!memoryCache.has(s.id)) statusMap.set(s.id, "pending");
  }

  void (async () => {
    let cursor = 0;
    const worker = async () => {
      while (cursor < queue.length) {
        const song = queue[cursor++];
        if (!song) continue;
        try {
          await getOrAnalyzeDjTrack(song, {
            fetchLyrics: true,
            allowAudioDecode: options.allowAudioDecode !== false,
          });
        } catch {
          // Non-fatal background enrichment
        } finally {
          backgroundQueue.delete(song.id);
        }
      }
    };
    await Promise.all([worker(), worker()]);
  })();
}

/**
 * Fast bounded-latency batch resolver for DJ session generation.
 */
export async function resolveDjQueueAnalysesBatch(
  songs: DjCandidateSong[],
  options: {
    concurrency?: number;
    timeBudgetMs?: number;
    maxLiveLookups?: number;
    backgroundWarmRemaining?: boolean;
    allowAudioDecode?: boolean;
  } = {}
): Promise<Map<string, DJTrackAnalysis>> {
  ensureAnalysisCacheLoaded();
  const concurrency = Math.max(1, options.concurrency ?? 6);
  const timeBudgetMs = Math.max(40, options.timeBudgetMs ?? 200);
  const deadline = Date.now() + timeBudgetMs;
  const maxLiveLookups = Math.max(0, options.maxLiveLookups ?? 3);
  const backgroundWarmRemaining = options.backgroundWarmRemaining !== false;

  const results = new Map<string, DJTrackAnalysis>();
  const needsDbIds: string[] = [];
  const neverAttemptedIds = new Set<string>();

  for (const song of songs) {
    if (!song?.id) continue;
    const mem = memoryCache.get(song.id);
    if (mem) {
      results.set(song.id, mem);
    } else {
      needsDbIds.push(song.id);
      neverAttemptedIds.add(song.id);
    }
  }

  const dbBudgetMs = Math.min(75, Math.max(0, deadline - Date.now()));
  if (needsDbIds.length > 0 && dbBudgetMs >= 15) {
    const dbHits = await Promise.race([
      getStoredSongAnalysesBatch(needsDbIds),
      new Promise<Map<string, StoredSongAnalysisRecord>>((resolve) =>
        setTimeout(() => resolve(new Map()), dbBudgetMs)
      ),
    ]);
    for (const [id, rec] of dbHits.entries()) {
      const hydrated = hydrateStoredRecordToDjAnalysis(rec);
      memoryCache.set(id, hydrated);
      statusMap.set(id, hydrated.analysisStatus);
      results.set(id, hydrated);
      neverAttemptedIds.delete(id);
    }
  }

  const priorityLive = songs
    .filter((s) => {
      if (!s?.id) return false;
      const existing = results.get(s.id);
      return !existing || (existing.confidence === "estimated_unverified" && neverAttemptedIds.has(s.id));
    })
    .slice(0, maxLiveLookups);

  const liveBudgetMs = Math.max(0, deadline - Date.now());
  if (priorityLive.length > 0 && liveBudgetMs >= 20) {
    let cursor = 0;
    const runLive = async () => {
      while (cursor < priorityLive.length && Date.now() < deadline) {
        const s = priorityLive[cursor++];
        if (!s) continue;
        const analysis = await getOrAnalyzeDjTrack(s, {
          fetchLyrics: true,
          allowAudioDecode: options.allowAudioDecode ?? false,
        });
        results.set(s.id, analysis);
      }
    };
    await Promise.race([
      Promise.all(
        Array.from({ length: Math.min(concurrency, priorityLive.length) }, () => runLive())
      ),
      new Promise<void>((resolve) => setTimeout(resolve, liveBudgetMs)),
    ]);
  }

  for (const song of songs) {
    if (!song?.id) continue;
    if (!results.has(song.id)) {
      results.set(song.id, memoryCache.get(song.id) || buildFastMetadataDjAnalysis(song));
    }
  }

  if (backgroundWarmRemaining) {
    const stillNeedsWarm = songs.filter((s) => {
      if (!s?.id) return false;
      const rec = results.get(s.id);
      const isDirect = s.playbackSource === "jamendo_stream" || s.provider === "jamendo";
      return !rec || rec.confidence === "estimated_unverified" || (isDirect && rec.confidence !== "verified_audio");
    });
    if (stillNeedsWarm.length > 0) {
      preAnalyzeQueueBackground(stillNeedsWarm, {
        allowAudioDecode: options.allowAudioDecode !== false,
      });
    }
  }

  return results;
}
