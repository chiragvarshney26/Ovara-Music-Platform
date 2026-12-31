import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { logDiscoverySyncRun } from "../db/index.ts";
import { repairCatalogArtworkBatch } from "./artworkResolver.ts";
import { processRetryQueue, runArtistDiscoveryBatch } from "./artistExpansionEngine.ts";
import {
  getVerifiedArtistPortrait,
  resolveArtistPortraitsBatch,
} from "./artistPortraitService.ts";
import { computeMemoryStats, getCatalogArtists, resolveCatalogDuplicates } from "./catalogImporter.ts";
import {
  cleanupIneligibleNewReleases,
  evaluateScheduledReleases,
  getLastNewReleaseSyncReport,
  syncUpcomingAndNewReleases,
} from "./newReleaseEngine.ts";
import {
  runBhajanCollectionExpansionBatch,
  runPlaylistGapExpansionBatch,
} from "./catalogExpansionEngine.ts";
import {
  rebuildMovieSoundtrackCollections,
  syncMovieSoundtracksFromProviders,
} from "./movieSoundtrackService.ts";
import { invalidateRecommendationCaches } from "./recommendationEngine.ts";
import { ensureSearchIndex } from "./searchEngine.ts";
import { refreshTrendingNow } from "./trendingService.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../data");
const DISCOVERY_STATE_FILE = path.join(DATA_DIR, "discoveryState.json");

export type DiscoveryJobName =
  | "trending"
  | "new_releases"
  | "catalog_expansion"
  | "artwork_repair";

export type CronTaskParam =
  | "all"
  | "trending"
  | "new-releases"
  | "catalog"
  | "artwork";

export const DISCOVERY_CADENCE_MS: Record<DiscoveryJobName, number> = {
  trending: 3 * 60 * 60 * 1000, // 3 hours
  new_releases: 24 * 60 * 60 * 1000, // Daily (24 hours)
  catalog_expansion: 24 * 60 * 60 * 1000, // Daily (24 hours)
  artwork_repair: 12 * 60 * 60 * 1000, // 12 hours
};

export interface DiscoveryJobStatus {
  name: DiscoveryJobName;
  intervalHours: number;
  running: boolean;
  lastRunAt: string | null;
  lastSuccessfulSyncAt: string | null;
  nextScheduledAt: string | null;
  lastStatus: "idle" | "running" | "success" | "partial" | "failed";
  itemsDiscovered: number;
  itemsUpdated: number;
  errorCount: number;
  lastError: string | null;
}

export interface DiscoverySyncLogEntry {
  id: string;
  jobName: DiscoveryJobName;
  triggerSource: "scheduler" | "cron" | "warmup";
  status: "success" | "partial" | "failed";
  startedAt: string;
  completedAt: string;
  durationMs: number;
  itemsDiscovered: number;
  itemsUpdated: number;
  errorMessage?: string;
}

interface PersistedDiscoveryState {
  jobs: Record<DiscoveryJobName, DiscoveryJobStatus>;
  lastSuccessfulSyncAt: string | null;
  recentLogs: DiscoverySyncLogEntry[];
}

function createInitialJobStatus(name: DiscoveryJobName): DiscoveryJobStatus {
  return {
    name,
    intervalHours: Math.round(DISCOVERY_CADENCE_MS[name] / (60 * 60 * 1000)),
    running: false,
    lastRunAt: null,
    lastSuccessfulSyncAt: null,
    nextScheduledAt: null,
    lastStatus: "idle",
    itemsDiscovered: 0,
    itemsUpdated: 0,
    errorCount: 0,
    lastError: null,
  };
}

let stateInitialized = false;
let schedulerStarted = false;
const timers: Array<ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>> = [];
const inFlightJobs = new Map<DiscoveryJobName, Promise<DiscoverySyncLogEntry>>();

let state: PersistedDiscoveryState = {
  jobs: {
    trending: createInitialJobStatus("trending"),
    new_releases: createInitialJobStatus("new_releases"),
    catalog_expansion: createInitialJobStatus("catalog_expansion"),
    artwork_repair: createInitialJobStatus("artwork_repair"),
  },
  lastSuccessfulSyncAt: null,
  recentLogs: [],
};

function ensureStateLoaded(): void {
  if (stateInitialized) return;
  stateInitialized = true;
  try {
    if (!fs.existsSync(DISCOVERY_STATE_FILE)) return;
    const raw = fs.readFileSync(DISCOVERY_STATE_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedDiscoveryState>;
    if (parsed.lastSuccessfulSyncAt) {
      state.lastSuccessfulSyncAt = parsed.lastSuccessfulSyncAt;
    }
    if (Array.isArray(parsed.recentLogs)) {
      state.recentLogs = parsed.recentLogs.slice(0, 50);
    }
    if (parsed.jobs) {
      for (const name of Object.keys(state.jobs) as DiscoveryJobName[]) {
        const saved = parsed.jobs[name];
        if (saved) {
          state.jobs[name] = {
            ...createInitialJobStatus(name),
            ...saved,
            running: false, // Reset runtime lock on boot
            intervalHours: Math.round(DISCOVERY_CADENCE_MS[name] / (60 * 60 * 1000)),
          };
        }
      }
    }
  } catch {
    // Clean default state
  }
}

function persistStateSoon(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      DISCOVERY_STATE_FILE,
      JSON.stringify(
        {
          ...state,
          recentLogs: state.recentLogs.slice(0, 50),
        },
        null,
        2
      ),
      "utf8"
    );
  } catch {
    // Safe fallback on read-only serverless filesystems
  }
}

function isTransientError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || "")).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("rate") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("network")
  );
}

async function runWithBackoff<T>(
  fn: () => Promise<T>,
  options?: { maxAttempts?: number; baseDelayMs?: number }
): Promise<T> {
  const maxAttempts = Math.min(Math.max(1, options?.maxAttempts ?? 3), 4);
  const baseDelayMs = options?.baseDelayMs ?? 1200;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransientError(err)) {
        throw err;
      }
      const jitter = Math.round(Math.random() * 250);
      const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastErr;
}

async function executeTrackedJob(
  name: DiscoveryJobName,
  triggerSource: "scheduler" | "cron" | "warmup",
  work: () => Promise<{ itemsDiscovered: number; itemsUpdated: number; partialError?: string }>
): Promise<DiscoverySyncLogEntry> {
  ensureStateLoaded();

  const existing = inFlightJobs.get(name);
  if (existing) {
    return existing;
  }

  const job = state.jobs[name];
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  job.running = true;
  job.lastRunAt = startedAt;
  job.lastStatus = "running";

  const promise = (async (): Promise<DiscoverySyncLogEntry> => {
    try {
      const outcome = await runWithBackoff(work, { maxAttempts: 3, baseDelayMs: 1200 });
      const completedMs = Date.now();
      const completedAt = new Date(completedMs).toISOString();
      const status: "success" | "partial" = outcome.partialError ? "partial" : "success";

      job.running = false;
      job.lastStatus = status;
      job.lastSuccessfulSyncAt = completedAt;
      job.nextScheduledAt = new Date(completedMs + DISCOVERY_CADENCE_MS[name]).toISOString();
      job.itemsDiscovered = outcome.itemsDiscovered;
      job.itemsUpdated = outcome.itemsUpdated;
      job.lastError = outcome.partialError || null;
      state.lastSuccessfulSyncAt = completedAt;

      const entry: DiscoverySyncLogEntry = {
        id: `${name}:${completedMs}`,
        jobName: name,
        triggerSource,
        status,
        startedAt,
        completedAt,
        durationMs: completedMs - startedMs,
        itemsDiscovered: outcome.itemsDiscovered,
        itemsUpdated: outcome.itemsUpdated,
        errorMessage: outcome.partialError,
      };
      state.recentLogs = [entry, ...state.recentLogs].slice(0, 50);
      persistStateSoon();

      void logDiscoverySyncRun({
        id: entry.id,
        jobType: name,
        status: "completed",
        itemsDiscovered: outcome.itemsDiscovered,
        itemsUpdated: outcome.itemsUpdated,
        errorsCount: outcome.partialError ? 1 : 0,
        errorSummary: outcome.partialError || null,
        durationMs: entry.durationMs,
        startedAt,
        completedAt,
      });

      return entry;
    } catch (err) {
      const completedMs = Date.now();
      const completedAt = new Date(completedMs).toISOString();
      const errMsg = err instanceof Error ? err.message : "Automated discovery task failed";

      job.running = false;
      job.lastStatus = "failed";
      job.nextScheduledAt = new Date(completedMs + DISCOVERY_CADENCE_MS[name]).toISOString();
      job.errorCount += 1;
      job.lastError = errMsg.slice(0, 300);

      const entry: DiscoverySyncLogEntry = {
        id: `${name}:${completedMs}`,
        jobName: name,
        triggerSource,
        status: "failed",
        startedAt,
        completedAt,
        durationMs: completedMs - startedMs,
        itemsDiscovered: 0,
        itemsUpdated: 0,
        errorMessage: job.lastError,
      };
      state.recentLogs = [entry, ...state.recentLogs].slice(0, 50);
      persistStateSoon();

      void logDiscoverySyncRun({
        id: entry.id,
        jobType: name,
        status: "failed",
        itemsDiscovered: 0,
        itemsUpdated: 0,
        errorsCount: 1,
        errorSummary: job.lastError,
        durationMs: entry.durationMs,
        startedAt,
        completedAt,
      });

      return entry;
    } finally {
      inFlightJobs.delete(name);
    }
  })();

  inFlightJobs.set(name, promise);
  return promise;
}

export async function runTrendingSyncJob(
  triggerSource: "scheduler" | "cron" | "warmup" = "scheduler"
): Promise<DiscoverySyncLogEntry> {
  return executeTrackedJob("trending", triggerSource, async () => {
    const records = await refreshTrendingNow();
    ensureSearchIndex(true);
    invalidateRecommendationCaches();
    return {
      itemsDiscovered: records.length,
      itemsUpdated: records.length,
    };
  });
}

export async function runNewReleasesJob(
  triggerSource: "scheduler" | "cron" | "warmup" = "scheduler"
): Promise<DiscoverySyncLogEntry> {
  return executeTrackedJob("new_releases", triggerSource, async () => {
    await cleanupIneligibleNewReleases();
    const res = await syncUpcomingAndNewReleases({ includeMusicBrainz: false });
    evaluateScheduledReleases(Date.now());
    ensureSearchIndex(true);
    invalidateRecommendationCaches();
    return {
      itemsDiscovered: res.discoveredCount,
      itemsUpdated: res.publishedImmediateCount + res.scheduledCount,
      partialError: res.errors.length > 0 ? res.errors[0] : undefined,
    };
  });
}

export async function runDailyCatalogExpansionJob(
  triggerSource: "scheduler" | "cron" | "warmup" = "scheduler",
  batchSize = 8
): Promise<DiscoverySyncLogEntry> {
  return executeTrackedJob("catalog_expansion", triggerSource, async () => {
    const retryRes = await processRetryQueue(Date.now()).catch(() => ({
      processed: 0,
      succeeded: 0,
    }));
    const batchRes = await runArtistDiscoveryBatch({
      batchSize,
      includeMusicBrainz: false,
    });
    const playlistRes = await runPlaylistGapExpansionBatch({
      targetPerPlaylist: 115,
      maxSearchCalls: 4,
    }).catch(() => ({ totalInserted: 0, totalUpgraded: 0 }));
    const bhajanRes = await runBhajanCollectionExpansionBatch({
      minPerSinger: 16,
      minPerCategory: 108,
      maxSearchCalls: 4,
    }).catch(() => ({ bhajansAdded: 0, portraitsResolved: 0 }));

    resolveCatalogDuplicates();
    const soundtrackRes = await syncMovieSoundtracksFromProviders({
      includeBroadDiscovery: true,
      maxSeeds: 16,
    }).catch(() => ({
      syncedMovies: 0,
      albumsInspected: 0,
      songsAdded: 0,
      songsUpgraded: 0,
      duplicatesPrevented: 0,
      collectionsBuilt: rebuildMovieSoundtrackCollections().length,
    }));

    ensureSearchIndex(true);
    invalidateRecommendationCaches();
    return {
      itemsDiscovered:
        batchRes.totalTracksImported +
        playlistRes.totalInserted +
        bhajanRes.bhajansAdded +
        soundtrackRes.songsAdded,
      itemsUpdated:
        batchRes.processedArtists.length +
        retryRes.succeeded +
        playlistRes.totalUpgraded +
        bhajanRes.portraitsResolved +
        soundtrackRes.collectionsBuilt,
    };
  });
}

export async function runArtworkRepairJob(
  triggerSource: "scheduler" | "cron" | "warmup" = "scheduler",
  limit = 25
): Promise<DiscoverySyncLogEntry> {
  return executeTrackedJob("artwork_repair", triggerSource, async () => {
    const summary = await repairCatalogArtworkBatch({ limit });

    // Also resolve portraits for any newly discovered/pending catalog artists automatically
    const pendingArtistNames = getCatalogArtists(undefined, 150)
      .filter((a) => getVerifiedArtistPortrait(a.name).imageVerificationStatus !== "verified")
      .slice(0, Math.min(limit, 12))
      .map((a) => a.name);

    let portraitsVerified = 0;
    if (pendingArtistNames.length > 0) {
      const portraitRes = await resolveArtistPortraitsBatch(pendingArtistNames, {
        concurrency: 3,
        delayMs: 60,
        allowYouTubeSearch: false,
      });
      portraitsVerified = portraitRes.verified;
    }

    if (summary.repairedCount > 0 || portraitsVerified > 0) {
      ensureSearchIndex(true);
      invalidateRecommendationCaches();
    }
    return {
      itemsDiscovered: summary.checkedCount + pendingArtistNames.length,
      itemsUpdated: summary.repairedCount + summary.verifiedCount + portraitsVerified,
      partialError:
        summary.failedCount > 0 && summary.checkedCount === summary.failedCount
          ? "Artwork verification checks failed for batch"
          : undefined,
    };
  });
}

export async function runAutomatedCronTask(
  task: CronTaskParam = "all"
): Promise<{
  ok: boolean;
  task: CronTaskParam;
  executedAt: string;
  results: DiscoverySyncLogEntry[];
}> {
  ensureStateLoaded();
  const results: DiscoverySyncLogEntry[] = [];

  if (task === "trending" || task === "all") {
    results.push(await runTrendingSyncJob("cron"));
  }
  if (task === "new-releases" || task === "all") {
    results.push(await runNewReleasesJob("cron"));
  }
  if (task === "artwork" || task === "all") {
    results.push(await runArtworkRepairJob("cron", 20));
  }
  if (task === "catalog" || task === "all") {
    results.push(await runDailyCatalogExpansionJob("cron", 6));
  }

  const anySuccess = results.some((r) => r.status !== "failed");
  return {
    ok: anySuccess,
    task,
    executedAt: new Date().toISOString(),
    results,
  };
}

function isJobStale(name: DiscoveryJobName, nowMs = Date.now()): boolean {
  const job = state.jobs[name];
  if (!job.lastSuccessfulSyncAt) return true;
  const lastTs = Date.parse(job.lastSuccessfulSyncAt);
  if (!Number.isFinite(lastTs)) return true;
  return nowMs - lastTs >= DISCOVERY_CADENCE_MS[name];
}

export function startAutomatedDiscoveryScheduler(): void {
  ensureStateLoaded();
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Immediate release-gate activation check
  try {
    evaluateScheduledReleases(Date.now());
  } catch {
    // non-fatal
  }

  // 1. Release-gate activation every 60s
  const gateTimer = setInterval(() => {
    try {
      evaluateScheduledReleases(Date.now());
    } catch {
      // keep timer alive
    }
  }, 60_000);
  gateTimer.unref?.();
  timers.push(gateTimer);

  // 2. Retry queue every 2 minutes
  const retryTimer = setInterval(() => {
    void processRetryQueue(Date.now()).catch(() => {});
  }, 2 * 60_000);
  retryTimer.unref?.();
  timers.push(retryTimer);

  // 3. Trending refresh every 3 hours
  const trendingTimer = setInterval(() => {
    void runTrendingSyncJob("scheduler").catch(() => {});
  }, DISCOVERY_CADENCE_MS.trending);
  trendingTimer.unref?.();
  timers.push(trendingTimer);

  // 4. Daily New Releases music-only sync every 24 hours
  const newReleasesTimer = setInterval(() => {
    void runNewReleasesJob("scheduler").catch(() => {});
  }, DISCOVERY_CADENCE_MS.new_releases);
  newReleasesTimer.unref?.();
  timers.push(newReleasesTimer);

  // 5. Artwork verification & repair every 12 hours
  const artworkTimer = setInterval(() => {
    void runArtworkRepairJob("scheduler", 25).catch(() => {});
  }, DISCOVERY_CADENCE_MS.artwork_repair);
  artworkTimer.unref?.();
  timers.push(artworkTimer);

  // 6. Daily artist & catalog expansion every 24 hours
  const catalogTimer = setInterval(() => {
    void runDailyCatalogExpansionJob("scheduler", 8).catch(() => {});
  }, DISCOVERY_CADENCE_MS.catalog_expansion);
  catalogTimer.unref?.();
  timers.push(catalogTimer);

  // Staggered non-blocking startup warm-up for any stale feeds
  const nowMs = Date.now();
  const warmupTrending = setTimeout(() => {
    if (isJobStale("trending", Date.now())) {
      void runTrendingSyncJob("warmup").catch(() => {});
    }
  }, 2500);
  warmupTrending.unref?.();
  timers.push(warmupTrending);

  const warmupReleases = setTimeout(() => {
    if (isJobStale("new_releases", nowMs)) {
      void runNewReleasesJob("warmup").catch(() => {});
    }
  }, 6000);
  warmupReleases.unref?.();
  timers.push(warmupReleases);

  const warmupArtwork = setTimeout(() => {
    if (isJobStale("artwork_repair", nowMs)) {
      void runArtworkRepairJob("warmup", 15).catch(() => {});
    }
  }, 11000);
  warmupArtwork.unref?.();
  timers.push(warmupArtwork);

  const warmupCatalog = setTimeout(() => {
    if (isJobStale("catalog_expansion", nowMs)) {
      void runDailyCatalogExpansionJob("warmup", 4).catch(() => {});
    }
  }, 16000);
  warmupCatalog.unref?.();
  timers.push(warmupCatalog);
}

export function stopAutomatedDiscoveryScheduler(): void {
  for (const timer of timers) {
    clearTimeout(timer);
    clearInterval(timer);
  }
  timers.length = 0;
  schedulerStarted = false;
}

/**
 * Returns safe public discovery telemetry (zero secrets, zero internal API keys).
 */
export function getDiscoveryStatus() {
  ensureStateLoaded();
  const catalogStats = computeMemoryStats();
  return {
    schedulerActive: schedulerStarted,
    lastSuccessfulSyncAt: state.lastSuccessfulSyncAt,
    catalog: {
      totalSongs: catalogStats.totalSongs,
      totalArtists: catalogStats.uniqueArtists,
      totalAlbums: catalogStats.uniqueAlbums,
      playableCount: catalogStats.fullLengthTotal,
    },
    jobs: state.jobs,
    lastNewReleaseReport: getLastNewReleaseSyncReport(),
    recentLogs: state.recentLogs.slice(0, 12),
  };
}
