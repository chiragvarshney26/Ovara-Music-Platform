import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SongDTO } from "../providers/types.ts";
import {
  isOfficialSquareCoverUrl,
  isStrictArtworkIdentityMatch,
  resetArtworkFetchImpl,
  resolveTrackArtwork,
  setArtworkFetchImpl,
  upgradeArtworkResolutionUrl,
  verifyImageUrlLive,
} from "../services/artworkResolver.ts";
import {
  DISCOVERY_CADENCE_MS,
  getDiscoveryStatus,
  runArtworkRepairJob,
} from "../services/autoDiscoveryScheduler.ts";
import { bootstrapCentralizedCatalog } from "../services/catalogImporter.ts";
import { getTrendingSections } from "../services/trendingService.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "../..");

async function run() {
  console.log("1. Verifying Catalog Admin & standalone New Releases UI removal...");
  assert.equal(
    fs.existsSync(path.join(ROOT, "src/pages/Admin/AdminCatalogPage.tsx")),
    false,
    "AdminCatalogPage.tsx must be removed"
  );
  assert.equal(
    fs.existsSync(path.join(ROOT, "src/pages/NewReleases/NewReleasesPage.tsx")),
    false,
    "NewReleasesPage.tsx must be removed"
  );

  const sidebar = fs.readFileSync(path.join(ROOT, "src/components/navigation/DesktopSidebar.tsx"), "utf8");
  const drawer = fs.readFileSync(path.join(ROOT, "src/components/navigation/MobileDrawer.tsx"), "utf8");
  const appTsx = fs.readFileSync(path.join(ROOT, "src/App.tsx"), "utf8");
  const musicSvc = fs.readFileSync(path.join(ROOT, "src/services/musicService.ts"), "utf8");
  const exploreTsx = fs.readFileSync(path.join(ROOT, "src/pages/Explore/ExplorePage.tsx"), "utf8");

  assert.ok(!sidebar.includes("Catalog Admin") && !sidebar.includes("/admin/catalog"), "Sidebar must not link to Catalog Admin");
  assert.ok(!drawer.includes("Catalog Admin") && !drawer.includes("/admin/catalog"), "MobileDrawer must not link to Catalog Admin");
  assert.ok(!sidebar.includes("/new-releases"), "Sidebar must not link to standalone /new-releases");
  assert.ok(!drawer.includes("/new-releases"), "MobileDrawer must not link to standalone /new-releases");
  assert.ok(
    appTsx.includes('<Navigate to="/explore#new-releases" replace />') && !appTsx.includes("AdminCatalogPage"),
    "App.tsx must redirect /new-releases to /explore#new-releases and exclude AdminCatalogPage"
  );
  assert.ok(!musicSvc.includes("adminCatalog"), "musicService.ts must not expose adminCatalog methods");
  assert.ok(
    exploreTsx.includes('id="new-releases"') && !exploreTsx.includes('to="/new-releases"'),
    "ExplorePage must integrate New Releases directly without linking to /new-releases"
  );

  console.log("2. Verifying strict artwork matching, URL upgrading & verification...");
  const baseSong: SongDTO = {
    id: "test:1",
    providerTrackId: "1",
    title: "Tum Hi Ho",
    artist: "Arijit Singh",
    singers: ["Arijit Singh"],
    artistId: "artist:arijit-singh",
    album: "Aashiqui 2",
    albumId: "album:aashiqui-2",
    coverUrl: "",
    durationMs: 262000,
    duration: 262,
    genre: "Bollywood",
    language: "Hindi",
    releaseDate: "2013-04-08",
    releaseYear: "2013",
    audioUrl: "",
    provider: "itunes",
    providerLabel: "",
    playbackType: "full",
    fullPlaybackAvailable: true,
    license: { name: "Official", terms: "Official release" },
    externalUrl: "",
  };

  const titleOnlyWrongArtist = isStrictArtworkIdentityMatch(baseSong, {
    title: "Tum Hi Ho",
    artist: "Different Cover Singer",
    album: "Random Cover",
  });
  assert.equal(titleOnlyWrongArtist.matched, false, "Must NEVER match artwork by title alone when artist differs");

  const validMatch = isStrictArtworkIdentityMatch(baseSong, {
    title: "Tum Hi Ho (From Aashiqui 2)",
    artist: "Arijit Singh, Mithoon",
    album: "Aashiqui 2",
  });
  assert.equal(validMatch.matched, true, "Exact title + primary artist + album must match");

  assert.equal(
    upgradeArtworkResolutionUrl("https://is1-ssl.mzstatic.com/image/thumb/Music/v4/100x100bb.jpg"),
    "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/600x600bb.jpg",
    "Must upgrade iTunes 100x100bb artwork to 600x600bb"
  );
  assert.equal(isOfficialSquareCoverUrl("https://i.ytimg.com/vi/abc/hqdefault.jpg"), false);
  assert.equal(
    isOfficialSquareCoverUrl("https://is1-ssl.mzstatic.com/image/thumb/Music/v4/600x600bb.jpg"),
    true
  );

  setArtworkFetchImpl(async (input) => {
    const u = String(input);
    if (u.includes("dead-cover")) {
      return new Response(null, { status: 404, headers: { "content-type": "text/plain" } });
    }
    if (u.includes("scdn.co") || u.includes("mzstatic.com") || u.includes("coverartarchive.org")) {
      return new Response(null, { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    return new Response(null, { status: 404 });
  });

  try {
    assert.equal(await verifyImageUrlLive("https://is1-ssl.mzstatic.com/dead-cover/100x100bb.jpg"), false);
    assert.equal(await verifyImageUrlLive("https://is1-ssl.mzstatic.com/live/600x600bb.jpg"), true);

    const officialRes = await resolveTrackArtwork({
      ...baseSong,
      coverUrl: "https://is1-ssl.mzstatic.com/live/100x100bb.jpg",
    });
    assert.equal(officialRes.artworkVerified, true);
    assert.equal(officialRes.artworkSource, "itunes");
    assert.equal(officialRes.coverUrl, "https://is1-ssl.mzstatic.com/live/600x600bb.jpg");

    const caaRes = await resolveTrackArtwork({
      ...baseSong,
      title: "ZqxwUnindexedArchivalHymn991",
      artist: "Archive Ensemble Test",
      coverUrl: "",
      albumId: "mb-rel:12345678-1234-1234-1234-1234567890ab",
    });
    assert.equal(caaRes.artworkVerified, true);
    assert.equal(caaRes.artworkSource, "musicbrainz_caa");
    assert.ok(caaRes.coverUrl.includes("coverartarchive.org/release/12345678-1234-1234-1234-1234567890ab"));
  } finally {
    resetArtworkFetchImpl();
  }

  console.log("3. Verifying Automated Discovery Scheduler & cadences...");
  assert.equal(DISCOVERY_CADENCE_MS.trending, 3 * 60 * 60 * 1000);
  assert.equal(DISCOVERY_CADENCE_MS.new_releases, 6 * 60 * 60 * 1000);
  assert.equal(DISCOVERY_CADENCE_MS.artwork_repair, 12 * 60 * 60 * 1000);
  assert.equal(DISCOVERY_CADENCE_MS.catalog_expansion, 24 * 60 * 60 * 1000);

  bootstrapCentralizedCatalog();
  const artworkEntry = await runArtworkRepairJob("cron", 3);
  assert.ok(artworkEntry.completedAt, "Artwork repair job must record completedAt");

  const status = getDiscoveryStatus();
  assert.ok(status.catalog.totalSongs > 0, "Discovery status must reflect catalog song count");
  assert.ok(status.jobs.trending && status.jobs.new_releases && status.jobs.catalog_expansion && status.jobs.artwork_repair);
  assert.equal(JSON.stringify(status).includes("CRON_SECRET"), false);
  assert.equal(JSON.stringify(status).includes("YOUTUBE_API_KEY"), false);

  console.log("4. Verifying Trending Sections structure & clean metadata...");
  const trending = await getTrendingSections({ limit: 20 });
  assert.ok(Array.isArray(trending.trendingInIndia) && trending.trendingInIndia.length > 0);
  assert.ok(Array.isArray(trending.bollywoodTrending));
  assert.ok(Array.isArray(trending.trendingThisWeek));
  assert.ok(
    trending.proportions.hindiBollywoodPct >= trending.proportions.punjabiPct,
    "Hindi Bollywood should lead the India Trending blend"
  );
  for (const s of trending.trendingInIndia) {
    assert.equal(s.providerLabel, "", "Trending public output must never expose providerLabel");
  }

  console.log("ALL AUTOMATION, EXPLORE, TRENDING & ARTWORK CHECKS PASSED.");
}

run().catch((err) => {
  console.error("Test suite failed:", err);
  process.exit(1);
});
