import assert from "node:assert/strict";
import { musicBrainzClient } from "../providers/musicBrainzProvider.ts";
import { getITunesProvider } from "../providers/providerRegistry.ts";
import type { SongDTO } from "../providers/types.ts";
import {
  computePublishAtUtc,
  getAllCatalogSongsSnapshot,
  getCatalogSongById,
  ingestSongsIntoCatalog,
  isSongPubliclyReleased,
  queryCatalogSongs,
} from "../services/catalogImporter.ts";
import {
  getArtistDiscography,
  getJobsAndFailedQueue,
  importArtistDiscography,
  processRetryQueue,
} from "../services/artistExpansionEngine.ts";
import {
  evaluateScheduledReleases,
  getNewReleasesFeed,
  getUpcomingAndScheduledReleasesAdmin,
  registerOrUpdateRelease,
  updateScheduledReleaseSchedule,
} from "../services/newReleaseEngine.ts";
import { ensureSearchIndex, smartSearch } from "../services/searchEngine.ts";

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function buildMockTrack(params: {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumId: string;
  releaseDate: string;
  genre?: string;
  language?: string;
  isrc?: string;
  recordingMbid?: string;
  releaseCountry?: string;
  releaseTimezone?: string;
  collaboratingArtists?: string[];
  hasPreview?: boolean;
}): SongDTO {
  const hasPreview = params.hasPreview !== false;
  return {
    id: params.id,
    providerTrackId: params.id,
    isrc: params.isrc,
    recordingMbid: params.recordingMbid,
    title: params.title,
    artist: params.artist,
    artistId: `artist:${params.artist.split(",")[0].trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    album: params.album,
    albumId: params.albumId,
    coverUrl: "https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/11/22/33/cover/600x600bb.jpg",
    durationMs: 215000,
    duration: 215,
    genre: params.genre || "Bollywood",
    language: params.language || "Hindi",
    collaboratingArtists: params.collaboratingArtists || [params.artist],
    releaseDate: params.releaseDate,
    releaseYear: params.releaseDate.slice(0, 4),
    releaseType: params.album === "Single" ? "single" : "album",
    releaseCountry: params.releaseCountry || "IN",
    releaseTimezone: params.releaseTimezone || "Asia/Kolkata",
    audioUrl: hasPreview ? "https://audio-ssl.itunes.apple.com/itunes-assets/preview.m4a" : "",
    provider: "itunes",
    providerLabel: "iTunes",
    playbackType: hasPreview ? "preview" : "unavailable",
    playbackAvailability: hasPreview ? "preview_only" : "unavailable",
    verificationStatus: "unverified",
    playbackSource: hasPreview ? "itunes_preview" : "none",
    fullTrackStatus: hasPreview ? "preview_only" : "metadata_only",
    fullPlaybackAvailable: false,
    license: { name: "iTunes Metadata", terms: "30s preview or metadata only." },
    externalUrl: "https://music.apple.com/in/album/mock",
  };
}

async function runTests() {
  const itunes = getITunesProvider();

  try {
    // =========================================================================
    // TEST A: Large artist discography import (>50 tracks paginated across albums/singles)
    // =========================================================================
    const mockArtistId = 99001;
    const mockAlbums = [
      { id: 8801, title: "Grand Anthology Vol 1", type: "album", count: 24, date: "2024-02-14" },
      { id: 8802, title: "Grand Anthology Vol 2", type: "album", count: 22, date: "2025-05-01" },
      { id: 8803, title: "Midnight Echoes - Single", type: "single", count: 2, date: "2026-01-10" },
      { id: 8804, title: "Golden Sessions EP", type: "album", count: 14, date: "2023-11-20" },
    ];

    itunes.setFetchImpl(async (input) => {
      const urlStr = String(input);
      if (urlStr.includes("entity=musicArtist")) {
        return makeJsonResponse({
          results: [{ artistId: mockArtistId, artistName: "Test Maestro Pagination", primaryGenreName: "Bollywood" }],
        });
      }
      if (urlStr.includes("lookup?") && urlStr.includes(`id=${mockArtistId}`) && urlStr.includes("entity=album")) {
        return makeJsonResponse({
          results: [
            { wrapperType: "artist", artistId: mockArtistId, artistName: "Test Maestro Pagination" },
            ...mockAlbums.map((a) => ({
              wrapperType: "collection",
              collectionId: a.id,
              collectionName: a.title,
              artistId: mockArtistId,
              artistName: "Test Maestro Pagination",
              primaryGenreName: "Bollywood",
              releaseDate: `${a.date}T00:00:00Z`,
              trackCount: a.count,
              artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/mock/100x100bb.jpg",
            })),
          ],
        });
      }
      if (urlStr.includes("lookup?") && urlStr.includes("entity=song")) {
        const idMatch = urlStr.match(/[?&]id=(\d+)/);
        const colId = Number(idMatch?.[1] || 0);
        const alb = mockAlbums.find((a) => a.id === colId);
        if (!alb) return makeJsonResponse({ results: [] });
        const tracks = Array.from({ length: alb.count }, (_, idx) => ({
          wrapperType: "track",
          trackId: colId * 100 + idx + 1,
          trackName: `${alb.title} Track ${idx + 1}`,
          artistId: mockArtistId,
          artistName: idx % 5 === 0 ? "Test Maestro Pagination, Guest Vocalist X" : "Test Maestro Pagination",
          collectionId: alb.id,
          collectionName: alb.title,
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/mock/100x100bb.jpg",
          trackTimeMillis: 210000,
          primaryGenreName: "Bollywood",
          releaseDate: `${alb.date}T00:00:00Z`,
          previewUrl: "https://audio-ssl.itunes.apple.com/preview.m4a",
          trackViewUrl: "https://music.apple.com/in/track/mock",
        }));
        return makeJsonResponse({ results: tracks });
      }
      if (urlStr.includes("entity=song")) {
        return makeJsonResponse({ results: [] });
      }
      return makeJsonResponse({ results: [] });
    });

    musicBrainzClient.setFetchImpl(async () => makeJsonResponse({ artists: [], releases: [] }), 5);

    const testARes = await importArtistDiscography("Test Maestro Pagination", {
      includeMusicBrainz: true,
      includeSpotify: false,
      maxAlbums: 10,
    });
    const artistDiscog = getArtistDiscography("Test Maestro Pagination");
    assert.ok(
      artistDiscog.tracks.length >= 62,
      `Test A failed: expected >50 imported tracks (62), got ${artistDiscog.tracks.length}`
    );
    assert.ok(testARes.albumsDiscovered >= 4, "Test A failed: expected all 4 albums/singles discovered");
    console.log(`PASS Test A: Imported ${artistDiscog.tracks.length} tracks across ${artistDiscog.stats.albumCount} albums & ${artistDiscog.stats.singleCount} singles (>50 without truncation).`);

    // =========================================================================
    // TEST B: Artist appearing across multiple collaborations without duplicate recordings
    // =========================================================================
    const sharedIsrc = "IN-TEST-2026-0001";
    const collab1 = buildMockTrack({
      id: "itunes:collab-src-1",
      title: "Dil Ki Roshni",
      artist: "Arijit Singh, Shreya Ghoshal",
      album: "Roshni OST",
      albumId: "alb:roshni",
      releaseDate: "2026-03-01",
      isrc: sharedIsrc,
      collaboratingArtists: ["Arijit Singh", "Shreya Ghoshal"],
    });
    const collabDuplicate = buildMockTrack({
      id: "spotify:collab-dup-2",
      title: "Dil Ki Roshni",
      artist: "Shreya Ghoshal",
      album: "Roshni OST",
      albumId: "alb:roshni",
      releaseDate: "2026-03-01",
      isrc: sharedIsrc,
      collaboratingArtists: ["Shreya Ghoshal", "Pritam"],
    });
    const distinctCollab = buildMockTrack({
      id: "itunes:collab-distinct-3",
      title: "Shaam Tanha",
      artist: "Arijit Singh, Pritam",
      album: "Roshni OST",
      albumId: "alb:roshni",
      releaseDate: "2026-03-01",
      isrc: "IN-TEST-2026-0002",
      collaboratingArtists: ["Arijit Singh", "Pritam"],
    });

    const ingestCollab = ingestSongsIntoCatalog([collab1, collabDuplicate, distinctCollab], {
      persistToDb: false,
    });
    assert.equal(ingestCollab.duplicates, 1, "Test B failed: same-ISRC collaboration should deduplicate cleanly");
    const mergedTrack = getCatalogSongById("itunes:collab-src-1");
    assert.ok(mergedTrack, "Test B failed: primary collaborative track missing");
    assert.ok(
      (mergedTrack.collaboratingArtists || []).includes("Arijit Singh") &&
        (mergedTrack.collaboratingArtists || []).includes("Shreya Ghoshal") &&
        (mergedTrack.collaboratingArtists || []).includes("Pritam"),
      "Test B failed: merged collaboratingArtists should retain all contributors"
    );
    const shreyaDiscog = getArtistDiscography("Shreya Ghoshal");
    const matchingRoshni = shreyaDiscog.tracks.filter((t) => t.title === "Dil Ki Roshni");
    assert.equal(matchingRoshni.length, 1, "Test B failed: collaborator recording appeared duplicated in artist discography");
    console.log("PASS Test B: Multi-artist collaborations merged without duplicate recordings.");

    // =========================================================================
    // TEST C & D: Pre-release 2026-12-30 stored privately & hidden before release date
    // =========================================================================
    const preReleaseNow = Date.parse("2026-12-24T12:00:00Z"); // 6 days BEFORE 2026-12-30
    const upcomingIstSong = buildMockTrack({
      id: "itunes:upcoming-2026-12-30-in",
      title: "Naya Savera Upcoming Anthem",
      artist: "Arijit Singh",
      album: "Winter Drop 2026",
      albumId: "alb:winter-2026",
      releaseDate: "2026-12-30",
      genre: "Bollywood",
      language: "Hindi",
      releaseCountry: "IN",
      releaseTimezone: "Asia/Kolkata",
    });

    const regRes = registerOrUpdateRelease({
      song: upcomingIstSong,
      releaseDate: "2026-12-30",
      releaseCountry: "IN",
      releaseTimezone: "Asia/Kolkata",
      nowMs: preReleaseNow,
    });
    assert.equal(regRes.published, false, "Test C failed: 2026-12-30 release must not publish on 2026-12-24");
    assert.ok(regRes.record, "Test C failed: expected scheduled pre-release record");
    assert.equal(regRes.record.releaseStatus, "scheduled", "Test C failed: expected scheduled pre-release status");

    const upcomingAdmin = getUpcomingAndScheduledReleasesAdmin(preReleaseNow);
    assert.ok(
      upcomingAdmin.upcoming.some((r) => r.id === upcomingIstSong.id),
      "Test C failed: upcoming release missing from admin pre-release registry"
    );

    // Test D: Verify strict invisibility across ALL public snapshots, queries, search & feeds
    const snapshotBefore = getAllCatalogSongsSnapshot(preReleaseNow);
    assert.ok(
      !snapshotBefore.some((s) => s.id === upcomingIstSong.id),
      "Test D failed: unreleased track leaked into getAllCatalogSongsSnapshot"
    );

    const queryBefore = await queryCatalogSongs({ q: "Naya Savera Upcoming", nowMs: preReleaseNow });
    assert.equal(queryBefore.songs.length, 0, "Test D failed: unreleased track leaked into queryCatalogSongs");

    const newRelBefore = getNewReleasesFeed({ category: "all", nowMs: preReleaseNow });
    assert.ok(
      !newRelBefore.allNewReleases.some((s) => s.id === upcomingIstSong.id),
      "Test D failed: unreleased track leaked into New Releases feed"
    );

    const arijitBefore = getArtistDiscography("Arijit Singh", preReleaseNow);
    assert.ok(
      !arijitBefore.tracks.some((s) => s.id === upcomingIstSong.id),
      "Test D failed: unreleased track leaked into artist discography"
    );

    ensureSearchIndex(true);
    const searchBefore = await smartSearch({ q: "Naya Savera Upcoming Anthem" });
    assert.ok(
      !searchBefore.songs.some((s) => s.id === upcomingIstSong.id),
      "Test D failed: unreleased track leaked into Smart Search"
    );
    console.log("PASS Tests C & D: Pre-release 2026-12-30 stored securely and completely hidden from all public APIs prior to release date.");

    // =========================================================================
    // TEST E & G: Region/timezone midnight release transition & New Releases feed update
    // =========================================================================
    // Also register a US PST 2026-12-30 release to prove timezone separation!
    const upcomingUsPstSong = buildMockTrack({
      id: "itunes:upcoming-2026-12-30-us",
      title: "Pacific Midnight Single",
      artist: "The Weeknd",
      album: "After Hours Deluxe Future",
      albumId: "alb:pacific-future",
      releaseDate: "2026-12-30",
      genre: "Pop",
      language: "English",
      releaseCountry: "US",
      releaseTimezone: "America/Los_Angeles",
    });
    registerOrUpdateRelease({
      song: upcomingUsPstSong,
      releaseDate: "2026-12-30",
      releaseCountry: "US",
      releaseTimezone: "America/Los_Angeles",
      nowMs: preReleaseNow,
    });

    // At 2026-12-29T18:35:00Z -> it is 2026-12-30 00:05 IST (released in India!),
    // while in Los Angeles it is still 2026-12-29 10:35 PST (NOT yet released in US!).
    const istMidnightPlus5m = Date.parse("2026-12-29T18:35:00Z");
    assert.equal(
      computePublishAtUtc("2026-12-30", "Asia/Kolkata", "IN"),
      "2026-12-29T18:30:00.000Z",
      "Test E failed: IST midnight UTC calculation mismatch"
    );
    const evalIst = evaluateScheduledReleases(istMidnightPlus5m);
    assert.ok(
      evalIst.publishedIds.includes(upcomingIstSong.id),
      "Test E failed: IN Asia/Kolkata release did not transition to published at IST midnight"
    );
    assert.ok(
      !evalIst.publishedIds.includes(upcomingUsPstSong.id),
      "Test E failed: US Pacific release published too early during IST midnight"
    );

    // Verify Test G: New Releases feed immediately includes newly published track sorted newest-first
    const feedAtIstMidnight = getNewReleasesFeed({ category: "bollywood", nowMs: istMidnightPlus5m });
    assert.ok(
      feedAtIstMidnight.songs.some((s) => s.id === upcomingIstSong.id),
      "Test G failed: New Releases Bollywood feed did not auto-update when release published"
    );
    assert.ok(
      !getNewReleasesFeed({ category: "international", nowMs: istMidnightPlus5m }).songs.some(
        (s) => s.id === upcomingUsPstSong.id
      ),
      "Test E failed: US track leaked before PST midnight"
    );

    // Advance to 2026-12-30T08:05:00Z (00:05 PST) -> US release now publishes!
    const pstMidnightPlus5m = Date.parse("2026-12-30T08:05:00Z");
    const evalPst = evaluateScheduledReleases(pstMidnightPlus5m);
    assert.ok(
      evalPst.publishedIds.includes(upcomingUsPstSong.id),
      "Test E failed: US Pacific release did not publish at PST midnight"
    );
    assert.ok(
      getNewReleasesFeed({ category: "international", nowMs: pstMidnightPlus5m }).songs.some(
        (s) => s.id === upcomingUsPstSong.id
      ),
      "Test G failed: International New Releases feed missing newly published PST release"
    );

    // Also verify postponed/delayed release date shift hides track again cleanly
    updateScheduledReleaseSchedule(upcomingUsPstSong.id, {
      newReleaseDate: "2027-01-15",
      status: "delayed",
      nowMs: pstMidnightPlus5m,
    });
    assert.ok(
      !getAllCatalogSongsSnapshot(pstMidnightPlus5m).some((s) => s.id === upcomingUsPstSong.id),
      "Test E failed: delayed release remained visible publicly after postponement"
    );
    console.log("PASS Tests E & G: Timezone-aware midnight transitions (IST vs PST), New Releases feed auto-updates, and delayed date re-hiding verified.");

    // =========================================================================
    // TEST F: Provider API failure triggers exponential backoff & retry recovery
    // =========================================================================
    let failureCount = 0;
    itunes.setFetchImpl(async () => {
      failureCount += 1;
      return makeJsonResponse({ error: "Service Unavailable" }, 503);
    });
    musicBrainzClient.setFetchImpl(async () => makeJsonResponse({ error: "Rate limited" }, 429), 5);

    const failureNow = Date.parse("2026-12-24T12:00:00Z");
    const failedImport = await importArtistDiscography("Retry Recovery Artist", {
      includeMusicBrainz: true,
      includeSpotify: false,
      nowMs: failureNow,
    });
    assert.equal(failedImport.job.status, "scheduled_retry", "Test F failed: expected scheduled_retry job status");
    assert.ok(failureCount >= 1, "Test F failed: provider fetch was not attempted");
    assert.ok(failedImport.job.nextRetryAt, "Test F failed: nextRetryAt missing");

    const retryAtMs1 = Date.parse(failedImport.job.nextRetryAt!);
    assert.ok(retryAtMs1 > failureNow, "Test F failed: retry timestamp must be in future");

    // First retry fails -> verify attemptCount increments and exponential backoff doubles
    const retryResFail = await processRetryQueue(retryAtMs1 + 10, async () => {
      throw new Error("Simulated 429 transient failure");
    });
    assert.equal(retryResFail.rescheduled, 1, "Test F failed: failed retry was not rescheduled");
    const afterFailQueue = getJobsAndFailedQueue().failedQueue;
    const targetJob = afterFailQueue.find((j) => j.target === "Retry Recovery Artist");
    assert.ok(targetJob && targetJob.attemptCount === 2, "Test F failed: attemptCount should increment to 2");
    const retryAtMs2 = Date.parse(targetJob.nextRetryAt!);
    assert.ok(
      retryAtMs2 - retryAtMs1 > (retryAtMs1 - failureNow) * 1.5,
      "Test F failed: retry delay did not grow exponentially"
    );

    // Next retry succeeds -> verify recovery without losing scheduled job
    itunes.setFetchImpl(async (input) => {
      const u = String(input);
      if (u.includes("entity=musicArtist")) {
        return makeJsonResponse({
          results: [{ artistId: 77711, artistName: "Retry Recovery Artist", primaryGenreName: "Punjabi" }],
        });
      }
      if (u.includes("lookup?") && u.includes("entity=album")) {
        return makeJsonResponse({
          results: [
            {
              wrapperType: "collection",
              collectionId: 77722,
              collectionName: "Recovery Single",
              artistId: 77711,
              artistName: "Retry Recovery Artist",
              primaryGenreName: "Punjabi",
              releaseDate: "2026-12-20T00:00:00Z",
              artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/mock/100x100bb.jpg",
              trackCount: 1,
            },
          ],
        });
      }
      if (u.includes("lookup?") && u.includes("entity=song")) {
        return makeJsonResponse({
          results: [
            {
              wrapperType: "track",
              trackId: 77733,
              trackName: "Back Online Anthem",
              artistId: 77711,
              artistName: "Retry Recovery Artist",
              collectionId: 77722,
              collectionName: "Recovery Single",
              artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/mock/100x100bb.jpg",
              trackTimeMillis: 210000,
              primaryGenreName: "Punjabi",
              releaseDate: "2026-12-20T00:00:00Z",
              previewUrl: "https://audio-ssl.itunes.apple.com/recovery.m4a",
              trackViewUrl: "https://music.apple.com/in/track/recovery",
            },
          ],
        });
      }
      return makeJsonResponse({ results: [] });
    });

    const retryResSuccess = await processRetryQueue(retryAtMs2 + 10);
    assert.equal(retryResSuccess.succeeded, 1, "Test F failed: scheduled retry job did not recover on success");
    assert.ok(
      getArtistDiscography("Retry Recovery Artist").tracks.some((t) => t.title === "Back Online Anthem"),
      "Test F failed: recovered track not found in catalog after retry"
    );
    console.log("PASS Test F: Provider API failure triggered exponential backoff & recovered cleanly without job loss.");

    // =========================================================================
    // TEST H: Unavailable & preview-only tracks never falsely marked fullPlaybackAvailable: true
    // =========================================================================
    const metadataOnlyTrack = buildMockTrack({
      id: "mb:metadata-only-check",
      title: "Metadata Only Composition",
      artist: "Classical Virtuoso",
      album: "Raga Archive",
      albumId: "alb:raga-arch",
      releaseDate: "2026-02-01",
      hasPreview: false,
    });
    const previewOnlyTrack = buildMockTrack({
      id: "itunes:preview-only-check",
      title: "Preview Only Track",
      artist: "Indie Singer",
      album: "Preview EP",
      albumId: "alb:preview-ep",
      releaseDate: "2026-02-02",
      hasPreview: true,
    });
    ingestSongsIntoCatalog([metadataOnlyTrack, previewOnlyTrack], { persistToDb: false });

    const storedMeta = getCatalogSongById("mb:metadata-only-check");
    const storedPreview = getCatalogSongById("itunes:preview-only-check");
    assert.ok(storedMeta && storedPreview, "Test H failed: test tracks not ingested");
    assert.equal(storedMeta.fullPlaybackAvailable, false, "Test H failed: unavailable track marked fullPlaybackAvailable=true");
    assert.equal(storedMeta.playbackType, "unavailable", "Test H failed: metadata track should be unavailable");
    assert.equal(storedPreview.fullPlaybackAvailable, false, "Test H failed: iTunes preview falsely marked fullPlaybackAvailable=true");
    assert.equal(storedPreview.playbackType, "preview", "Test H failed: iTunes track should remain preview");
    assert.equal(isSongPubliclyReleased(storedMeta), true);
    console.log("PASS Test H: Preview-only and metadata-only tracks strictly preserve fullPlaybackAvailable=false.");

    console.log("\nALL TESTS (A - H) PASSED SUCCESSFULLY!");
  } finally {
    itunes.resetFetchImpl();
    musicBrainzClient.resetFetchImpl();
  }
}

runTests().catch((err) => {
  console.error("CATALOG & RELEASE SUITE FAILED:", err);
  process.exit(1);
});
