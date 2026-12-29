import "dotenv/config";
import { getCatalogArtists, getAllCatalogSongsSnapshot } from "../services/catalogImporter.ts";
import { getBhaktiArtistsDirectory } from "../services/bhaktiService.ts";
import { getDjArtistsDirectory } from "../services/djSessionEngine.ts";
import { getArtistsDirectoryAdmin } from "../services/artistExpansionEngine.ts";
import {
  canonicalizeArtistName,
  flushPortraitStoreNow,
  getArtistPortraitStoreSummary,
  getVerifiedArtistPortrait,
  isNonArtistCreditName,
  resolveArtistPortraitsBatch,
  slugifyArtistName,
} from "../services/artistPortraitService.ts";

async function collectAllPrioritizedUniqueArtists(): Promise<{
  priorityList: string[];
  secondaryList: string[];
  rawTotal: number;
}> {
  const counts = new Map<string, { name: string; weight: number; curated: boolean }>();

  const bump = (rawName: string, weight: number, curated = false) => {
    const trimmed = String(rawName || "").trim();
    if (!trimmed) return;
    const canon = canonicalizeArtistName(trimmed);
    if (!canon || isNonArtistCreditName(canon)) return;
    const slug = slugifyArtistName(canon);
    const existing = counts.get(slug);
    if (existing) {
      existing.weight += weight;
      if (curated) existing.curated = true;
    } else {
      counts.set(slug, { name: canon, weight, curated });
    }
  };

  const splitArtists = (s: string) => s.split(/[,;&]|feat\.?|ft\.?/i);
  for (const s of getAllCatalogSongsSnapshot()) {
    const singers = s.singers && s.singers.length > 0 ? s.singers : splitArtists(s.artist);
    for (const singer of singers) {
      for (const part of singer.split(";")) {
        bump(part, 3);
      }
    }
  }

  for (const a of getCatalogArtists(undefined, 200)) {
    bump(a.name, (a.trackCount || 1) * 5, true);
  }

  for (const ba of getBhaktiArtistsDirectory(undefined, 600)) {
    bump(ba.name, (ba.trackCount || 1) * 4 + (ba.isFeaturedMaster ? 50 : 0), ba.isFeaturedMaster);
  }

  for (const dj of getDjArtistsDirectory({ limit: 400 })) {
    bump(dj.name, (dj.trackCount || 1) * 3 + (dj.isCurated ? 40 : 0), dj.isCurated);
  }

  const tracked = getArtistsDirectoryAdmin({ limit: 200 });
  for (const ta of tracked.artists || []) {
    bump(ta.name, (ta.trackCount || 1) * 2 + 10, true);
  }

  const sorted = Array.from(counts.values()).sort((a, b) => {
    if (a.curated !== b.curated) return a.curated ? -1 : 1;
    return b.weight - a.weight;
  });

  const priorityList = sorted.filter((x) => x.curated || x.weight >= 12).map((x) => x.name);
  const prioritySet = new Set(priorityList.map((n) => slugifyArtistName(n)));
  const secondaryList = sorted
    .filter((x) => !prioritySet.has(slugifyArtistName(x.name)))
    .map((x) => x.name);

  return {
    priorityList,
    secondaryList,
    rawTotal: sorted.length,
  };
}

function getArgNum(flag: string, fallback: number): number {
  const match = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (!match) return fallback;
  const n = Number(match.split("=")[1]);
  return Number.isFinite(n) ? n : fallback;
}

async function main() {
  const displayedOnly = process.argv.includes("--displayed-only");
  const pendingOnly = process.argv.includes("--pending-only");
  const ytOnly = process.argv.includes("--yt-only");
  const offset = getArgNum("--offset", 0);
  const limit = getArgNum("--limit", 0);
  const ytLimit = getArgNum("--yt-limit", 40);

  const { priorityList, secondaryList, rawTotal } = await collectAllPrioritizedUniqueArtists();
  console.log(
    `[PortraitBatch] Collected ${rawTotal} unique artists (priority=${priorityList.length}, secondary=${secondaryList.length}).`
  );

  if (ytOnly) {
    const pendingForYt = priorityList
      .filter((name) => getVerifiedArtistPortrait(name).imageVerificationStatus !== "verified")
      .slice(offset, offset + (limit > 0 ? limit : ytLimit));
    console.log(
      `[PortraitBatch] YT-only pass: checking ${pendingForYt.length} pending priority artists (offset=${offset})...`
    );
    const ytRes = await resolveArtistPortraitsBatch(pendingForYt, {
      forceRefresh: true,
      allowYouTubeSearch: true,
      concurrency: 2,
      delayMs: 110,
      onProgress: (done, total, rec) => {
        if (rec.imageVerificationStatus === "verified") {
          console.log(`  [YT+] ${done}/${total}: ${rec.canonicalName} (${rec.imageSource})`);
        }
      },
    });
    flushPortraitStoreNow();
    console.log(`[PortraitBatch] YT-only complete: verified=${ytRes.verified}/${ytRes.total}`);
    console.log("[PortraitBatch] Summary:", JSON.stringify(getArtistPortraitStoreSummary(), null, 2));
    return;
  }

  let targetPriority = priorityList;
  if (pendingOnly) {
    targetPriority = priorityList.filter(
      (name) => getVerifiedArtistPortrait(name).imageVerificationStatus !== "verified"
    );
  }
  if (offset > 0 || limit > 0) {
    targetPriority = targetPriority.slice(offset, limit > 0 ? offset + limit : undefined);
  }

  console.log(
    `[PortraitBatch] Pass 1: Resolving ${targetPriority.length} priority artists (pendingOnly=${pendingOnly}, offset=${offset}, limit=${limit || "all"})...`
  );
  const pass1 = await resolveArtistPortraitsBatch(targetPriority, {
    concurrency: 3,
    delayMs: 80,
    allowYouTubeSearch: false,
    onProgress: (done, total, rec) => {
      if (done % 15 === 0 || done === total) {
        console.log(
          `[PortraitBatch] Pass 1 progress: ${done}/${total} (last: ${rec.canonicalName} -> ${rec.imageVerificationStatus}${rec.imageSource ? ` via ${rec.imageSource}` : ""})`
        );
      }
    },
  });

  if (!displayedOnly && ytLimit > 0 && (process.env.YOUTUBE_API_KEY || "").trim()) {
    const pendingPriorityForYt = pass1.records
      .filter((r) => r.imageVerificationStatus !== "verified")
      .slice(0, ytLimit)
      .map((r) => r.canonicalName);
    if (pendingPriorityForYt.length > 0) {
      console.log(
        `[PortraitBatch] Pass 1b: Checking verified personal YouTube official channels for ${pendingPriorityForYt.length} priority artists...`
      );
      await resolveArtistPortraitsBatch(pendingPriorityForYt, {
        forceRefresh: true,
        allowYouTubeSearch: true,
        concurrency: 2,
        delayMs: 120,
        onProgress: (done, total, rec) => {
          if (rec.imageVerificationStatus === "verified") {
            console.log(`[PortraitBatch] YT Channel verified (${done}/${total}): ${rec.canonicalName}`);
          }
        },
      });
    }
  }

  if (!displayedOnly && secondaryList.length > 0) {
    console.log(`[PortraitBatch] Pass 2: Resolving ${secondaryList.length} secondary artists...`);
    await resolveArtistPortraitsBatch(secondaryList, {
      concurrency: 3,
      delayMs: 90,
      allowYouTubeSearch: false,
      onProgress: (done, total, rec) => {
        if (done % 100 === 0 || done === total) {
          console.log(
            `[PortraitBatch] Pass 2 progress: ${done}/${total} (last: ${rec.canonicalName} -> ${rec.imageVerificationStatus})`
          );
        }
      },
    });
  }

  flushPortraitStoreNow();
  const summary = getArtistPortraitStoreSummary();
  console.log("[PortraitBatch] Summary:", JSON.stringify(summary, null, 2));

  const samples = [
    "Arijit Singh",
    "Shreya Ghoshal",
    "Anuradha Paudwal",
    "Jaya Kishori",
    "Lakhbir Singh Lakkha",
    "Masoom Sharma",
    "Karan Aujla",
    "Devi Chitralekha",
    "KK",
    "Jagjit Singh",
    "Sukhbir",
    "Hema Malini",
  ];
  for (const name of samples) {
    const p = getVerifiedArtistPortrait(name);
    console.log(
      `  Sample [${name}]: ${p.imageVerificationStatus} | src=${p.imageSource || "-"} | crop=${p.cropPosition.objectPosition} | url=${p.profileImage || "(pending)"}`
    );
  }
}

main().catch((err) => {
  console.error("[PortraitBatch] Fatal error:", err);
  process.exit(1);
});
