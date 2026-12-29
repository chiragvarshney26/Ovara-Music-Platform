import "dotenv/config";
import assert from "node:assert/strict";
import {
  getCatalogArtists,
  getAllCatalogSongsSnapshot,
} from "../services/catalogImporter.ts";
import { getBhaktiArtistsDirectory } from "../services/bhaktiService.ts";
import { getDjArtistsDirectory } from "../services/djSessionEngine.ts";
import {
  discoverAndQueueArtist,
  getArtistDiscography,
} from "../services/artistExpansionEngine.ts";
import { ensureSearchIndex, smartSearch } from "../services/searchEngine.ts";
import { deriveArtists } from "../providers/providerRegistry.ts";
import {
  canonicalizeArtistName,
  getArtistPortraitStoreSummary,
  getVerifiedArtistPortrait,
  isAllowedArtistPortraitUrl,
  isDisallowedArtistPortraitUrl,
  isNonArtistCreditName,
  resolveAndVerifyArtistPortrait,
  slugifyArtistName,
} from "../services/artistPortraitService.ts";

function isYoutubeThumbnail(url?: string): boolean {
  if (!url) return false;
  return /i\.ytimg\.com|img\.youtube\.com|ytimg\.com\/vi/i.test(url);
}

function isAlbumCoverUrl(url?: string): boolean {
  if (!url) return false;
  return (
    (/mzstatic\.com/i.test(url) && /\/image\/thumb\/music\d*\//i.test(url)) ||
    /coverartarchive\.org/i.test(url)
  );
}

async function runAudit() {
  console.log("=== OVARA Artist Portrait Verification & Complete Catalog Audit ===\n");

  // 1. Strict URL & label policy unit assertions
  console.log("1. Testing portrait URL policy & identity guards...");
  assert.equal(
    isDisallowedArtistPortraitUrl("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"),
    true,
    "YouTube video thumbnails must be rejected"
  );
  assert.equal(
    isDisallowedArtistPortraitUrl(
      "https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/2d/11/b9/cover/600x600bb.jpg"
    ),
    true,
    "Apple /Music\\d+/ album artwork must be rejected"
  );
  assert.equal(
    isDisallowedArtistPortraitUrl("https://coverartarchive.org/release/abc/front.jpg"),
    true,
    "Cover Art Archive album artwork must be rejected"
  );
  assert.equal(
    isAllowedArtistPortraitUrl(
      "https://is1-ssl.mzstatic.com/image/thumb/AMCArtistImages221/v4/11/22/33/600x600bb.jpg"
    ),
    true,
    "Apple AMCArtistImages genuine artist portrait must be allowed"
  );
  assert.equal(
    isAllowedArtistPortraitUrl(
      "https://upload.wikimedia.org/wikipedia/commons/thumb/a/b/Arijit_Singh.jpg/330px-Arijit_Singh.jpg"
    ),
    true,
    "Wikimedia Commons artist portrait must be allowed"
  );
  assert.equal(isNonArtistCreditName("T-Series"), true, "Label 'T-Series' must be rejected");
  assert.equal(isNonArtistCreditName("Bhajan Marg"), true, "Label 'Bhajan Marg' must be rejected");
  assert.equal(
    isNonArtistCreditName("Zee Music Company"),
    true,
    "Label 'Zee Music Company' must be rejected"
  );
  assert.equal(isNonArtistCreditName("Arijit Singh"), false, "Real singer must not be rejected");

  const labelCheck = await resolveAndVerifyArtistPortrait("T-Series", { syncDb: false });
  assert.equal(labelCheck.profileImage, "", "Non-artist label must never receive a portrait");
  assert.equal(labelCheck.imageVerificationStatus, "image_pending");
  assert.equal(canonicalizeArtistName("sukhbir"), "Sukhbir", "Sukhbir canonical name must be clean");
  assert.equal(
    canonicalizeArtistName("Smt Hema Malini"),
    "Hema Malini",
    "Honorific prefix must canonicalize cleanly"
  );
  console.log("   PASS: Policy guards and identity rules enforced.\n");

  // 2. Gather song cover URLs to detect any accidental artist==song thumbnail leakage
  const allSongs = getAllCatalogSongsSnapshot();
  const songCoverSet = new Set<string>();
  for (const s of allSongs) {
    if (s.coverUrl) songCoverSet.add(s.coverUrl.trim());
  }

  // 3. Collect all displayed artists across every surface
  console.log("2. Auditing all API surfaces for zero contamination...");
  const catalogArtists = getCatalogArtists(undefined, 200);
  const bhaktiArtists = getBhaktiArtistsDirectory(undefined, 600);
  const djArtists = getDjArtistsDirectory({ limit: 400 });
  const derivedArtists = deriveArtists(allSongs.slice(0, 200));
  ensureSearchIndex();
  const searchRes = await smartSearch({ q: "arijit", limit: 15 });
  const discog = getArtistDiscography("Arijit Singh");

  assert.ok(catalogArtists.length > 0, "Catalog artists must not be empty");
  assert.ok(bhaktiArtists.length > 0, "Bhakti artists must not be empty");
  assert.ok(djArtists.length > 0, "DJ artists must not be empty");

  const surfaceChecks: Array<{ label: string; items: Array<{ name: string; img?: string; crop?: string }> }> = [
    {
      label: "catalogArtists",
      items: catalogArtists.map((a) => ({
        name: a.name,
        img: a.profileImage || a.coverUrl,
        crop: a.cropPosition?.objectPosition,
      })),
    },
    {
      label: "bhaktiArtists",
      items: bhaktiArtists.map((a) => ({
        name: a.name,
        img: a.profileImage || a.imageUrl,
        crop: a.cropPosition?.objectPosition,
      })),
    },
    {
      label: "djArtists",
      items: djArtists.map((a) => ({
        name: a.name,
        img: a.profileImage || a.coverUrl,
        crop: a.cropPosition?.objectPosition,
      })),
    },
    {
      label: "derivedArtists",
      items: derivedArtists.map((a) => ({
        name: a.name,
        img: a.profileImage || a.coverUrl,
        crop: a.cropPosition?.objectPosition,
      })),
    },
    {
      label: "smartSearch(arijit)",
      items: searchRes.artists.map((a) => ({
        name: a.name,
        img: a.profileImage || a.coverUrl,
        crop: a.cropPosition?.objectPosition,
      })),
    },
  ];

  let ytContamination = 0;
  let albumContamination = 0;
  let songCoverOverlap = 0;
  let croppingIssues = 0;

  for (const sc of surfaceChecks) {
    for (const item of sc.items) {
      const img = (item.img || "").trim();
      if (!img) continue;
      if (isYoutubeThumbnail(img)) {
        ytContamination++;
        console.error(`   [CONTAMINATION:YT] ${sc.label} -> ${item.name}: ${img}`);
      }
      if (isAlbumCoverUrl(img)) {
        albumContamination++;
        console.error(`   [CONTAMINATION:ALBUM] ${sc.label} -> ${item.name}: ${img}`);
      }
      if (songCoverSet.has(img)) {
        songCoverOverlap++;
        console.error(`   [CONTAMINATION:SONG_COVER_MATCH] ${sc.label} -> ${item.name}: ${img}`);
      }
      if (!item.crop || !/^\d+% \d+%$/.test(item.crop)) {
        croppingIssues++;
      }
    }
  }

  if (discog?.artist) {
    const dImg = discog.artist.profileImage || discog.artist.coverUrl || "";
    if (dImg) {
      assert.equal(isYoutubeThumbnail(dImg), false, "Discography artist image must not be YT thumbnail");
      assert.equal(isAlbumCoverUrl(dImg), false, "Discography artist image must not be album cover");
      assert.equal(songCoverSet.has(dImg), false, "Discography artist image must not match song cover");
    }
  }

  assert.equal(ytContamination, 0, "Zero YouTube thumbnails allowed on artists");
  assert.equal(albumContamination, 0, "Zero album covers allowed on artists");
  assert.equal(songCoverOverlap, 0, "Zero song cover URLs allowed on artists");
  assert.equal(croppingIssues, 0, "All artist portraits must include valid cropPosition objectPosition");
  console.log("   PASS: Zero YT thumbnails, zero album covers, zero song cover leaks, valid crop positions.\n");

  // 4. Verify auto-discovery populates verified portrait automatically for new artist
  console.log("3. Testing auto-discovery pipeline portrait resolution...");
  const discovered = await discoverAndQueueArtist("Sonu Nigam", "Bollywood");
  assert.ok(discovered, "discoverAndQueueArtist must return an artist record");
  const sonuPortrait = getVerifiedArtistPortrait("Sonu Nigam");
  assert.equal(sonuPortrait.imageVerificationStatus, "verified", "Sonu Nigam must have a verified portrait");
  assert.ok(isAllowedArtistPortraitUrl(sonuPortrait.profileImage), "Sonu Nigam portrait URL must be allowed");
  console.log(
    `   PASS: Sonu Nigam -> ${sonuPortrait.imageVerificationStatus} (${sonuPortrait.imageSource}, crop=${sonuPortrait.cropPosition.objectPosition})\n`
  );

  // 5. Complete unique artist catalog audit across all displayed surfaces
  console.log("4. Computing exact catalog-wide audit metrics...");
  const uniqueMap = new Map<
    string,
    {
      name: string;
      surfaces: Set<string>;
      status: string;
      source: string;
      url: string;
      crop: string;
    }
  >();

  const register = (name: string, surface: string) => {
    const canon = canonicalizeArtistName(name.split(";")[0].trim());
    if (!canon || isNonArtistCreditName(canon)) return;
    const slug = slugifyArtistName(canon);
    const meta = getVerifiedArtistPortrait(canon);
    const ex = uniqueMap.get(slug);
    if (ex) {
      ex.surfaces.add(surface);
    } else {
      uniqueMap.set(slug, {
        name: canon,
        surfaces: new Set([surface]),
        status: meta.imageVerificationStatus || "image_pending",
        source: meta.imageSource || "",
        url: meta.profileImage || "",
        crop: meta.cropPosition?.objectPosition || "",
      });
    }
  };

  for (const a of catalogArtists) register(a.name, "catalog");
  for (const a of bhaktiArtists) register(a.name, "bhakti");
  for (const a of djArtists) register(a.name, "ai_dj");

  const allUnique = Array.from(uniqueMap.values());
  const verifiedList = allUnique.filter((a) => a.status === "verified" && a.url);
  const pendingList = allUnique.filter((a) => a.status !== "verified" || !a.url);

  // Live spot-check URL reachability on sample of verified portraits (up to 40)
  const checkLive = process.argv.includes("--check-urls");
  let brokenUrls = 0;
  if (checkLive) {
    console.log(`   Checking live HTTP status of ${verifiedList.length} verified portraits (concurrency 8)...`);
    let idx = 0;
    const worker = async () => {
      while (true) {
        const cur = idx++;
        if (cur >= verifiedList.length) return;
        const item = verifiedList[cur];
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const res = await fetch(item.url, {
            method: "GET",
            headers: {
              "User-Agent": "OVARA-Music-Platform/1.0",
              Range: "bytes=0-1024",
            },
            signal: controller.signal,
          });
          if (!res.ok && res.status !== 206 && res.status !== 429) {
            brokenUrls++;
            console.error(`   [BROKEN URL ${res.status}] ${item.name}: ${item.url}`);
          }
        } catch {
          brokenUrls++;
          console.error(`   [BROKEN URL ERR] ${item.name}: ${item.url}`);
        } finally {
          clearTimeout(timer);
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, () => worker()));
  }

  const bySurface: Record<string, { total: number; verified: number; pending: number }> = {
    catalog: { total: 0, verified: 0, pending: 0 },
    bhakti: { total: 0, verified: 0, pending: 0 },
    ai_dj: { total: 0, verified: 0, pending: 0 },
  };
  for (const a of allUnique) {
    for (const sf of a.surfaces) {
      bySurface[sf].total++;
      if (a.status === "verified" && a.url) bySurface[sf].verified++;
      else bySurface[sf].pending++;
    }
  }

  const storeSummary = getArtistPortraitStoreSummary();
  console.log("\n=== FINAL CATALOG AUDIT REPORT ===");
  console.log(
    JSON.stringify(
      {
        totalArtists: allUnique.length,
        verifiedPortraits: verifiedList.length,
        imagePendingCount: pendingList.length,
        songThumbnailsRemaining: ytContamination + songCoverOverlap,
        albumCoversRemaining: albumContamination,
        brokenUrls: checkLive ? brokenUrls : "skipped_use_--check-urls",
        croppingIssues,
        bySurface,
        storeSummary,
      },
      null,
      2
    )
  );

  // Print exact list of pending artists (grouped cleanly)
  console.log(`\n=== EXACT IMAGE_PENDING ARTISTS (${pendingList.length}) ===`);
  console.log(pendingList.map((p) => p.name).join(", "));

  console.log("\n=== VERIFIED SAMPLE CHECK ===");
  for (const sample of [
    "Arijit Singh",
    "Shreya Ghoshal",
    "A. R. Rahman",
    "Anuradha Paudwal",
    "Jaya Kishori",
    "Lakhbir Singh Lakkha",
    "Masoom Sharma",
    "Karan Aujla",
    "Devi Chitralekha",
    "Krishnakumar Kunnath",
    "Jagjit Singh",
    "Sukhbir",
    "Hema Malini",
    "Hansraj Raghuwanshi",
    "Diljit Dosanjh",
  ]) {
    const p = getVerifiedArtistPortrait(sample);
    console.log(
      `  ${sample}: ${p.imageVerificationStatus} | source=${p.imageSource || "-"} | crop=${p.cropPosition.objectPosition}`
    );
  }
}

runAudit().catch((err) => {
  console.error("Audit failed:", err);
  process.exit(1);
});
