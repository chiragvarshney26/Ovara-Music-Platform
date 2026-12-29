import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { BHAKTI_CATALOG_BATCH_1 } from "../data/bhaktiCatalogBatch1.ts";
import { BHAKTI_CATALOG_BATCH_2 } from "../data/bhaktiCatalogBatch2.ts";
import { BHAKTI_CATALOG_BATCH_3 } from "../data/bhaktiCatalogBatch3.ts";
import { BHAKTI_CATALOG_BATCH_4 } from "../data/bhaktiCatalogBatch4.ts";
import { BHAKTI_CATALOG_BATCH_5 } from "../data/bhaktiCatalogBatch5.ts";
import type { BhaktiSongEntry } from "../data/bhaktiCatalogTypes.ts";
import { HINDI_BOLLYWOOD_CATALOG } from "../data/hindiBollywoodCatalog.ts";
import type { SongDTO } from "../providers/types.ts";
import {
  classifyMusicContent,
  type ContentClassification,
} from "../services/musicContentVerifier.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../data");

interface AuditRecord {
  id: string;
  source: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  classification: ContentClassification;
  reason?: string;
  action: "retained" | "removed" | "quarantined_pending_review";
}

function bump(map: Record<string, number>, key: string): void {
  map[key] = (map[key] || 0) + 1;
}

function runAuditAndCleanup() {
  const countsByClassification: Record<ContentClassification, number> = {
    music: 0,
    bhajan: 0,
    instrumental: 0,
    podcast: 0,
    katha: 0,
    advertisement: 0,
    speech: 0,
    other_non_music: 0,
    pending_review: 0,
  };

  const countsBySource: Record<string, Record<string, number>> = {};
  const removedItems: AuditRecord[] = [];
  const pendingReviewItems: AuditRecord[] = [];
  let totalAudited = 0;
  let retainedCount = 0;

  const ensureSrc = (src: string) => {
    if (!countsBySource[src]) countsBySource[src] = { audited: 0, retained: 0, removed: 0, pending_review: 0 };
    return countsBySource[src];
  };

  // 1. Audit static HINDI_BOLLYWOOD_CATALOG (runtime gate blocks disallowed at load time; we record all here)
  const hindiSrc = ensureSrc("hindiBollywoodCatalog");
  for (const e of HINDI_BOLLYWOOD_CATALOG) {
    totalAudited += 1;
    hindiSrc.audited += 1;
    const verdict = classifyMusicContent({
      id: e.id,
      title: e.title,
      artist: e.singer,
      singer: e.singer,
      album: e.album,
      genre: e.genre,
      language: e.language,
      duration: e.duration,
      channelTitle: e.channelTitle,
      officialLabel: e.officialLabel,
      provider: e.id.split(":")[0],
    });
    bump(countsByClassification, verdict.classification);
    if (verdict.allowed) {
      retainedCount += 1;
      hindiSrc.retained += 1;
    } else if (verdict.classification === "pending_review") {
      hindiSrc.pending_review += 1;
      pendingReviewItems.push({
        id: e.id,
        source: "hindiBollywoodCatalog",
        title: e.title,
        artist: e.singer,
        album: e.album,
        durationSec: e.duration,
        classification: verdict.classification,
        reason: verdict.reason,
        action: "quarantined_pending_review",
      });
    } else {
      hindiSrc.removed += 1;
      removedItems.push({
        id: e.id,
        source: "hindiBollywoodCatalog",
        title: e.title,
        artist: e.singer,
        album: e.album,
        durationSec: e.duration,
        classification: verdict.classification,
        reason: verdict.reason,
        action: "removed",
      });
    }
  }

  // 2. Audit & clean discoveredCatalogSnapshot.json
  const snapPath = path.join(DATA_DIR, "discoveredCatalogSnapshot.json");
  if (fs.existsSync(snapPath)) {
    const snap = JSON.parse(fs.readFileSync(snapPath, "utf8")) as {
      version?: number;
      updatedAt?: string;
      count?: number;
      songs?: SongDTO[];
    };
    const origSongs = Array.isArray(snap.songs) ? snap.songs : [];
    const cleanedSongs: SongDTO[] = [];
    const snapSrc = ensureSrc("discoveredCatalogSnapshot.json");

    for (const s of origSongs) {
      totalAudited += 1;
      snapSrc.audited += 1;
      const verdict = classifyMusicContent({
        id: s.id,
        title: s.title,
        artist: s.artist,
        singer: s.singer,
        album: s.album,
        genre: s.genre,
        language: s.language,
        duration: s.duration,
        durationMs: s.durationMs,
        officialLabel: s.officialLabel,
        provider: s.provider,
        playbackType: s.playbackType,
      });
      bump(countsByClassification, verdict.classification);
      if (verdict.allowed) {
        retainedCount += 1;
        snapSrc.retained += 1;
        cleanedSongs.push({ ...s, contentClassification: verdict.classification });
      } else if (verdict.classification === "pending_review") {
        snapSrc.pending_review += 1;
        pendingReviewItems.push({
          id: s.id,
          source: "discoveredCatalogSnapshot.json",
          title: s.title,
          artist: s.artist,
          album: s.album,
          durationSec: s.duration || (s.durationMs ? Math.round(s.durationMs / 1000) : undefined),
          classification: verdict.classification,
          reason: verdict.reason,
          action: "quarantined_pending_review",
        });
      } else {
        snapSrc.removed += 1;
        removedItems.push({
          id: s.id,
          source: "discoveredCatalogSnapshot.json",
          title: s.title,
          artist: s.artist,
          album: s.album,
          durationSec: s.duration || (s.durationMs ? Math.round(s.durationMs / 1000) : undefined),
          classification: verdict.classification,
          reason: verdict.reason,
          action: "removed",
        });
      }
    }

    fs.writeFileSync(
      snapPath,
      JSON.stringify(
        {
          version: snap.version || 1,
          updatedAt: new Date().toISOString(),
          count: cleanedSongs.length,
          songs: cleanedSongs,
        },
        null,
        2
      ),
      "utf8"
    );
  }

  // 3. Audit & clean static bhaktiCatalogBatch1..5.ts
  const batches: Array<{ file: string; exportName: string; entries: BhaktiSongEntry[] }> = [
    { file: "bhaktiCatalogBatch1.ts", exportName: "BHAKTI_CATALOG_BATCH_1", entries: BHAKTI_CATALOG_BATCH_1 },
    { file: "bhaktiCatalogBatch2.ts", exportName: "BHAKTI_CATALOG_BATCH_2", entries: BHAKTI_CATALOG_BATCH_2 },
    { file: "bhaktiCatalogBatch3.ts", exportName: "BHAKTI_CATALOG_BATCH_3", entries: BHAKTI_CATALOG_BATCH_3 },
    { file: "bhaktiCatalogBatch4.ts", exportName: "BHAKTI_CATALOG_BATCH_4", entries: BHAKTI_CATALOG_BATCH_4 },
    { file: "bhaktiCatalogBatch5.ts", exportName: "BHAKTI_CATALOG_BATCH_5", entries: BHAKTI_CATALOG_BATCH_5 },
  ];

  for (const batch of batches) {
    const srcStats = ensureSrc(batch.file);
    const cleanedEntries: BhaktiSongEntry[] = [];

    for (const e of batch.entries) {
      totalAudited += 1;
      srcStats.audited += 1;
      const verdict = classifyMusicContent(
        {
          id: e.id,
          title: e.title,
          artist: e.singer,
          singer: e.singer,
          album: e.album,
          genre: e.genre,
          language: e.language,
          duration: e.duration,
          channelTitle: e.channelTitle,
          officialLabel: e.officialLabel,
          provider: e.provider,
        },
        { isBhaktiCollection: true }
      );
      bump(countsByClassification, verdict.classification);

      if (verdict.allowed) {
        retainedCount += 1;
        srcStats.retained += 1;
        cleanedEntries.push(e);
      } else if (verdict.classification === "pending_review") {
        srcStats.pending_review += 1;
        pendingReviewItems.push({
          id: e.id,
          source: batch.file,
          title: e.title,
          artist: e.singer,
          album: e.album,
          durationSec: e.duration,
          classification: verdict.classification,
          reason: verdict.reason,
          action: "quarantined_pending_review",
        });
      } else {
        srcStats.removed += 1;
        removedItems.push({
          id: e.id,
          source: batch.file,
          title: e.title,
          artist: e.singer,
          album: e.album,
          durationSec: e.duration,
          classification: verdict.classification,
          reason: verdict.reason,
          action: "removed",
        });
      }
    }

    if (cleanedEntries.length !== batch.entries.length) {
      const targetPath = path.join(DATA_DIR, batch.file);
      const fileContent =
        `import type { BhaktiSongEntry } from "./bhaktiCatalogTypes.ts";\n\n` +
        `export const ${batch.exportName}: BhaktiSongEntry[] = ${JSON.stringify(cleanedEntries, null, 2)};\n`;
      fs.writeFileSync(targetPath, fileContent, "utf8");
    }
  }

  // 4. Audit & clean discoveredBhaktiSnapshot.json
  const bhaktiSnapPath = path.join(DATA_DIR, "discoveredBhaktiSnapshot.json");
  if (fs.existsSync(bhaktiSnapPath)) {
    const parsed = JSON.parse(fs.readFileSync(bhaktiSnapPath, "utf8")) as {
      version?: number;
      entries?: BhaktiSongEntry[];
    };
    const origEntries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const cleanedEntries: BhaktiSongEntry[] = [];
    const bSrc = ensureSrc("discoveredBhaktiSnapshot.json");

    for (const e of origEntries) {
      totalAudited += 1;
      bSrc.audited += 1;
      const verdict = classifyMusicContent(
        {
          id: e.id,
          title: e.title,
          artist: e.singer,
          singer: e.singer,
          album: e.album,
          genre: e.genre,
          language: e.language,
          duration: e.duration,
          channelTitle: e.channelTitle,
          officialLabel: e.officialLabel,
          provider: e.provider,
        },
        { isBhaktiCollection: true }
      );
      bump(countsByClassification, verdict.classification);
      if (verdict.allowed) {
        retainedCount += 1;
        bSrc.retained += 1;
        cleanedEntries.push(e);
      } else if (verdict.classification === "pending_review") {
        bSrc.pending_review += 1;
        pendingReviewItems.push({
          id: e.id,
          source: "discoveredBhaktiSnapshot.json",
          title: e.title,
          artist: e.singer,
          album: e.album,
          durationSec: e.duration,
          classification: verdict.classification,
          reason: verdict.reason,
          action: "quarantined_pending_review",
        });
      } else {
        bSrc.removed += 1;
        removedItems.push({
          id: e.id,
          source: "discoveredBhaktiSnapshot.json",
          title: e.title,
          artist: e.singer,
          album: e.album,
          durationSec: e.duration,
          classification: verdict.classification,
          reason: verdict.reason,
          action: "removed",
        });
      }
    }

    fs.writeFileSync(
      bhaktiSnapPath,
      JSON.stringify(
        {
          version: parsed.version || 1,
          updatedAt: new Date().toISOString(),
          count: cleanedEntries.length,
          entries: cleanedEntries,
        },
        null,
        2
      ),
      "utf8"
    );
  }

  // 5. Audit & clean scheduledReleasesState.json
  const srPath = path.join(DATA_DIR, "scheduledReleasesState.json");
  if (fs.existsSync(srPath)) {
    const sr = JSON.parse(fs.readFileSync(srPath, "utf8")) as {
      records?: Array<{ id: string; title: string; artist: string; album?: string; genre?: string; language?: string }>;
      [key: string]: unknown;
    };
    const orig = Array.isArray(sr.records) ? sr.records : [];
    const srSrc = ensureSrc("scheduledReleasesState.json");
    const cleaned = orig.filter((r) => {
      totalAudited += 1;
      srSrc.audited += 1;
      const verdict = classifyMusicContent({
        id: r.id,
        title: r.title,
        artist: r.artist,
        album: r.album,
        genre: r.genre,
        language: r.language,
      });
      bump(countsByClassification, verdict.classification);
      if (verdict.allowed) {
        retainedCount += 1;
        srSrc.retained += 1;
        return true;
      }
      if (verdict.classification === "pending_review") {
        srSrc.pending_review += 1;
        pendingReviewItems.push({
          id: r.id,
          source: "scheduledReleasesState.json",
          title: r.title,
          artist: r.artist,
          album: r.album,
          classification: verdict.classification,
          reason: verdict.reason,
          action: "quarantined_pending_review",
        });
      } else {
        srSrc.removed += 1;
        removedItems.push({
          id: r.id,
          source: "scheduledReleasesState.json",
          title: r.title,
          artist: r.artist,
          album: r.album,
          classification: verdict.classification,
          reason: verdict.reason,
          action: "removed",
        });
      }
      return false;
    });
    if (cleaned.length !== orig.length) {
      fs.writeFileSync(srPath, JSON.stringify({ ...sr, records: cleaned }, null, 2), "utf8");
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    totalAudited,
    retainedCount,
    removedCount: removedItems.length,
    pendingReviewCount: pendingReviewItems.length,
    countsByClassification,
    countsBySource,
    removedItems,
    pendingReviewItems,
  };

  const reportPath = path.join(DATA_DIR, "contentAuditReport.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");

  console.log("=== OVARA CONTENT AUDIT & CLEANUP SUMMARY ===");
  console.log("Total audited:", totalAudited);
  console.log("Retained (music/bhajan/instrumental):", retainedCount);
  console.log("Removed (confirmed non-music):", removedItems.length);
  console.log("Quarantined pending_review:", pendingReviewItems.length);
  console.log("By classification:", JSON.stringify(countsByClassification, null, 2));
  console.log("By source:", JSON.stringify(countsBySource, null, 2));
  console.log("Report written to:", reportPath);
}

runAuditAndCleanup();
