import assert from "node:assert/strict";
import {
  getITunesProvider,
  getJamendoProvider,
  getYouTubeProvider,
} from "../providers/providerRegistry.ts";
import type { SongDTO } from "../providers/types.ts";
import {
  clearDeadYoutubeVideoId,
  getCatalogSongById,
  ingestSongsIntoCatalog,
} from "../services/catalogImporter.ts";
import {
  clearPlaybackCache,
  resolveFullLengthPlayback,
} from "../services/playbackResolver.ts";
import { ensureSearchIndex, smartSearch } from "../services/searchEngine.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function buildSong(overrides: Partial<SongDTO> & Pick<SongDTO, "id" | "title" | "artist">): SongDTO {
  const { id, title, artist, ...rest } = overrides;
  return {
    id,
    providerTrackId: rest.providerTrackId || id,
    title,
    artist,
    artistId: rest.artistId || "artist:mock",
    album: rest.album || "Mock Bollywood OST",
    albumId: rest.albumId || "alb:mock",
    coverUrl:
      rest.coverUrl ||
      "https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/11/22/33/cover/600x600bb.jpg",
    durationMs: rest.durationMs ?? 240000,
    duration: rest.duration ?? 240,
    genre: rest.genre || "Bollywood",
    language: rest.language || "Hindi",
    releaseDate: rest.releaseDate || "1996-05-10",
    releaseYear: rest.releaseYear || "1996",
    audioUrl: rest.audioUrl ?? "",
    provider: rest.provider || "itunes",
    providerLabel: rest.providerLabel || "iTunes",
    playbackType: rest.playbackType || "unavailable",
    playbackAvailability: rest.playbackAvailability || "unavailable",
    verificationStatus: rest.verificationStatus || "unverified",
    playbackSource: rest.playbackSource || "none",
    fullTrackStatus: rest.fullTrackStatus || "metadata_only",
    fullPlaybackAvailable: rest.fullPlaybackAvailable ?? false,
    license: rest.license || {
      name: "iTunes Metadata",
      terms: "30s preview or metadata only.",
    },
    externalUrl: rest.externalUrl || "https://music.apple.com/in/album/mock",
    ...rest,
  };
}

async function runTests() {
  const itunes = getITunesProvider();
  const jamendo = getJamendoProvider();
  const youtube = getYouTubeProvider();
  const prevYtKey = process.env.YOUTUBE_API_KEY;
  process.env.YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || "mock_test_youtube_key";

  try {
    // =========================================================================
    // TEST 1: Live-verified iTunes previewUrl resolves strictly as 30s preview
    // =========================================================================
    clearPlaybackCache();
    const livePreviewUrl = "https://audio-ssl.itunes.apple.com/itunes-assets/live-preview.m4a";
    itunes.setFetchImpl(async (input) => {
      const url = String(input);
      if (url === livePreviewUrl) {
        return new Response(new Uint8Array([0, 1]), {
          status: 200,
          headers: { "Content-Type": "audio/mp4" },
        });
      }
      return jsonResponse({ results: [] });
    });

    const origYtIsConfigured = youtube.isConfigured.bind(youtube);
    const origJamIsConfigured = jamendo.isConfigured.bind(jamendo);
    youtube.isConfigured = () => false;
    jamendo.isConfigured = () => false;

    const previewSong = buildSong({
      id: "itunes:live-preview-1",
      title: "Verified Preview Melody",
      artist: "Test Vocalist",
      audioUrl: livePreviewUrl,
      playbackType: "preview",
      playbackAvailability: "preview_only",
      playbackSource: "itunes_preview",
      fullTrackStatus: "preview_only",
      fullPlaybackAvailable: false,
    });
    const previewResolved = await resolveFullLengthPlayback(previewSong, { skipCache: true });
    assert.equal(previewResolved.playbackType, "preview", "Test 1: expected playbackType=preview");
    assert.equal(previewResolved.isPreviewOnly, true, "Test 1: expected isPreviewOnly=true");
    assert.equal(previewResolved.fullPlaybackAvailable, false, "Test 1: 30s preview must never claim full playback");
    assert.equal(previewResolved.verifiedPreviewUrl, livePreviewUrl, "Test 1: verifiedPreviewUrl mismatch");
    console.log("PASS Test 1: Live-verified iTunes preview resolves strictly as 30s preview.");

    // =========================================================================
    // TEST 2: Dead/404 iTunes previewUrl is negative-cached & excluded on normalize
    // =========================================================================
    clearPlaybackCache();
    const deadPreviewUrl = "https://audio-ssl.itunes.apple.com/itunes-assets/expired-dead.m4a";
    itunes.setFetchImpl(async (input) => {
      const url = String(input);
      if (url === deadPreviewUrl) {
        return new Response("Not Found", {
          status: 404,
          headers: { "Content-Type": "text/html" },
        });
      }
      if (url.includes("itunes.apple.com/search")) {
        return jsonResponse({
          results: [
            {
              wrapperType: "track",
              trackId: 912345,
              trackName: "Expired Preview Song",
              artistName: "Test Singer",
              collectionName: "Test Album",
              artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/mock/100x100bb.jpg",
              previewUrl: deadPreviewUrl,
              trackTimeMillis: 210000,
              primaryGenreName: "Bollywood",
              releaseDate: "2020-01-01T00:00:00Z",
              trackExplicitness: "explicit",
            },
          ],
        });
      }
      return jsonResponse({ results: [] });
    });

    const deadSong = buildSong({
      id: "itunes:dead-preview-2",
      title: "Expired Preview Song",
      artist: "Test Singer",
      audioUrl: deadPreviewUrl,
      playbackType: "preview",
      playbackAvailability: "preview_only",
      playbackSource: "itunes_preview",
    });
    const deadResolved = await resolveFullLengthPlayback(deadSong, { skipCache: true });
    assert.equal(deadResolved.playbackType, "unavailable", "Test 2: dead preview without fallback must be unavailable");
    assert.equal(itunes.isPreviewUrlKnownDead(deadPreviewUrl), true, "Test 2: dead preview URL must be negative-cached");
    const searchedAfterDead = await itunes.search({ query: "Expired Preview Song", limit: 5 });
    assert.equal(searchedAfterDead.songs[0]?.audioUrl, "", "Test 2: normalizeTrack must suppress known-dead previewUrl");
    assert.equal(searchedAfterDead.songs[0]?.explicit, true, "Test 2: explicit flag must map cleanly");
    console.log("PASS Test 2: Dead iTunes preview URL is negative-cached, stripped on normalize, and marks unavailable.");

    // =========================================================================
    // TEST 3 & 4: Multi-candidate YouTube matching, region/embed filtering & recovery
    // =========================================================================
    youtube.isConfigured = () => true;
    clearPlaybackCache();
    youtube.setFetchImpl(async (input) => {
      const url = String(input);
      if (url.includes("/youtube/v3/search")) {
        return jsonResponse({
          items: [
            { id: { videoId: "ytBlockedIN" }, snippet: { title: "Kuch Kuch Hota Hai Full Song Udit Narayan", channelTitle: "SonyMusicIndiaVEVO" } },
            { id: { videoId: "ytValid1111" }, snippet: { title: "Kuch Kuch Hota Hai Full Song Udit Narayan Official", channelTitle: "SonyMusicIndiaVEVO" } },
            { id: { videoId: "ytValid2222" }, snippet: { title: "Kuch Kuch Hota Hai Full Audio Alka Yagnik Udit Narayan", channelTitle: "Bollywood Classics" } },
          ],
        });
      }
      if (url.includes("/youtube/v3/videos")) {
        return jsonResponse({
          items: [
            {
              id: "ytBlockedIN",
              snippet: { title: "Kuch Kuch Hota Hai Full Song Udit Narayan", channelTitle: "SonyMusicIndiaVEVO" },
              contentDetails: { duration: "PT4M56S", regionRestriction: { blocked: ["IN"] } },
              status: { embeddable: true, privacyStatus: "public", uploadStatus: "processed" },
            },
            {
              id: "ytValid1111",
              snippet: { title: "Kuch Kuch Hota Hai Full Song Udit Narayan Official", channelTitle: "SonyMusicIndiaVEVO" },
              contentDetails: { duration: "PT4M56S" },
              status: { embeddable: true, privacyStatus: "public", uploadStatus: "processed" },
            },
            {
              id: "ytValid2222",
              snippet: { title: "Kuch Kuch Hota Hai Full Audio Alka Yagnik Udit Narayan", channelTitle: "Bollywood Classics" },
              contentDetails: { duration: "PT4M52S" },
              status: { embeddable: true, privacyStatus: "public", uploadStatus: "processed" },
            },
          ],
        });
      }
      return jsonResponse({});
    });

    const ytTargetSong = buildSong({
      id: "itunes:kkhh-test-3",
      title: "Kuch Kuch Hota Hai",
      artist: "Udit Narayan, Alka Yagnik",
      duration: 296,
      durationMs: 296000,
    });
    ingestSongsIntoCatalog([ytTargetSong], { persistToDb: false });

    const ytResolved1 = await resolveFullLengthPlayback(ytTargetSong, { skipCache: true });
    assert.equal(ytResolved1.playbackSource, "youtube_iframe", "Test 3: expected youtube_iframe full source");
    assert.equal(ytResolved1.youtubeVideoId, "ytValid1111", "Test 3: blocked IN video must be filtered out");
    assert.ok(
      ytResolved1.fallbackYoutubeVideoIds?.includes("ytValid2222"),
      "Test 3: ranked fallbackYoutubeVideoIds must include secondary candidate"
    );

    // Simulate runtime failure of ytValid1111 (e.g. error 150) & clear/recover to ytValid2222
    youtube.markVideoDead("ytValid1111", "IFrame error 150");
    clearDeadYoutubeVideoId(ytTargetSong.id, "ytValid1111");
    clearPlaybackCache();

    const ytRecovered = await resolveFullLengthPlayback(ytTargetSong, {
      excludeVideoIds: ["ytValid1111"],
      skipCache: true,
    });
    assert.equal(ytRecovered.youtubeVideoId, "ytValid2222", "Test 4: failed primary ID must recover to ytValid2222");
    console.log("PASS Test 3 & 4: IN-blocked video rejected, multi-candidate fallbacks ranked, and runtime failure recovers cleanly.");

    // =========================================================================
    // TEST 5: Cross-provider deduplication merges playbackSources & keeps explicit/preview fallback
    // =========================================================================
    const dupPreview = buildSong({
      id: "itunes:dedup-90s-1",
      title: "Pehla Nasha",
      artist: "Udit Narayan",
      album: "Jo Jeeta Wohi Sikandar",
      releaseDate: "1992-05-22",
      releaseYear: "1992",
      isrc: "INMOCK1992001",
      explicit: false,
      audioUrl: livePreviewUrl,
      playbackType: "preview",
      playbackAvailability: "preview_only",
      playbackSource: "itunes_preview",
      fullTrackStatus: "preview_only",
      fullPlaybackAvailable: false,
    });
    const dupFullYt = buildSong({
      id: "youtube:ytPehlaNasha1",
      provider: "youtube",
      title: "Pehla Nasha",
      artist: "Udit Narayan",
      album: "Jo Jeeta Wohi Sikandar",
      releaseDate: "1992-05-22",
      releaseYear: "1992",
      isrc: "INMOCK1992001",
      youtubeVideoId: "ytPehlaNasha1",
      fallbackYoutubeVideoIds: ["ytPehlaNasha2"],
      playbackType: "full",
      playbackAvailability: "full_available",
      playbackSource: "youtube_iframe",
      fullTrackStatus: "full_youtube_iframe",
      fullPlaybackAvailable: true,
    });
    const dedupOutcome = ingestSongsIntoCatalog([dupPreview, dupFullYt], { persistToDb: false });
    assert.equal(dedupOutcome.duplicates >= 1 || dedupOutcome.upgraded >= 1, true, "Test 5: duplicate ISRC must merge");
    const mergedEntry = getCatalogSongById("youtube:ytPehlaNasha1") || getCatalogSongById("itunes:dedup-90s-1");
    assert.ok(mergedEntry, "Test 5: merged catalog entry missing");
    assert.equal(mergedEntry.fullPlaybackAvailable, true, "Test 5: merged track must upgrade to fullPlaybackAvailable");
    assert.equal(mergedEntry.audioUrl, livePreviewUrl, "Test 5: merged track must keep secondary preview audioUrl fallback");
    assert.ok(
      (mergedEntry.playbackSources?.length || 0) >= 2,
      "Test 5: merged track must preserve multi-source playbackSources"
    );
    console.log("PASS Test 5: Cross-provider deduplication merges playbackSources and retains preview fallback.");

    // =========================================================================
    // TEST 6: Search accuracy — 90s era intent, singer aliases, Devanagari & Hinglish typos
    // =========================================================================
    ingestSongsIntoCatalog(
      [
        buildSong({
          id: "youtube:sanu90sMock",
          provider: "youtube",
          title: "Nineties Sanu Rare Duet",
          artist: "Kumar Sanu, Alka Yagnik",
          album: "Golden Era 1995",
          releaseDate: "1995-10-20",
          releaseYear: "1995",
          youtubeVideoId: "ytSanu1995",
          playbackType: "full",
          playbackAvailability: "full_available",
          playbackSource: "youtube_iframe",
          fullTrackStatus: "full_youtube_iframe",
          fullPlaybackAvailable: true,
        }),
        buildSong({
          id: "youtube:sanu2022Mock",
          provider: "youtube",
          title: "Nineties Sanu Rare Duet Modern Reprise",
          artist: "Kumar Sanu",
          album: "Modern Tribute 2022",
          releaseDate: "2022-06-01",
          releaseYear: "2022",
          youtubeVideoId: "ytSanu2022",
          playbackType: "full",
          playbackAvailability: "full_available",
          playbackSource: "youtube_iframe",
          fullTrackStatus: "full_youtube_iframe",
          fullPlaybackAvailable: true,
        }),
        buildSong({
          id: "youtube:kkPalMock",
          provider: "youtube",
          title: "Pal Rare Acoustic Test",
          artist: "KK",
          album: "Pal",
          releaseDate: "1999-04-01",
          releaseYear: "1999",
          youtubeVideoId: "ytKkPal99",
          playbackType: "full",
          playbackAvailability: "full_available",
          playbackSource: "youtube_iframe",
          fullTrackStatus: "full_youtube_iframe",
          fullPlaybackAvailable: true,
        }),
        buildSong({
          id: "youtube:kishoreClassicMock",
          provider: "youtube",
          title: "Mere Sapno Ki Rani Classic Test",
          artist: "Kishore Kumar",
          album: "Aradhana",
          releaseDate: "1969-10-27",
          releaseYear: "1969",
          youtubeVideoId: "ytKishore69",
          playbackType: "full",
          playbackAvailability: "full_available",
          playbackSource: "youtube_iframe",
          fullTrackStatus: "full_youtube_iframe",
          fullPlaybackAvailable: true,
        }),
        buildSong({
          id: "youtube:arijitKesariyaMock",
          provider: "youtube",
          title: "Kesariya",
          artist: "Arijit Singh",
          album: "Brahmastra",
          releaseDate: "2022-07-17",
          releaseYear: "2022",
          youtubeVideoId: "ytKesariya22",
          playbackType: "full",
          playbackAvailability: "full_available",
          playbackSource: "youtube_iframe",
          fullTrackStatus: "full_youtube_iframe",
          fullPlaybackAvailable: true,
        }),
      ],
      { persistToDb: false }
    );
    ensureSearchIndex(true);

    // Prevent external live search network calls during local accuracy tests
    youtube.isConfigured = () => false;
    itunes.setFetchImpl(async () => jsonResponse({ results: [] }));

    const resSanu90s = await smartSearch({ q: "90s Kumar Sanu songs", limit: 20 });
    assert.ok(
      resSanu90s.songs.length > 0 &&
        resSanu90s.songs.some((s) => s.artist.toLowerCase().includes("kumar sanu")),
      "Test 6a: '90s Kumar Sanu songs' must return Kumar Sanu tracks"
    );
    const idx1995 = resSanu90s.songs.findIndex((s) => s.id === "youtube:sanu90sMock");
    const idx2022 = resSanu90s.songs.findIndex((s) => s.id === "youtube:sanu2022Mock");
    if (idx1995 >= 0 && idx2022 >= 0) {
      assert.ok(idx1995 < idx2022, "Test 6a: 1995 Kumar Sanu track must outrank 2022 track on '90s' query");
    }

    const resKK = await smartSearch({ q: "kk", limit: 15 });
    assert.ok(
      resKK.songs.some((s) => /\bkk\b|krishnakumar/i.test(s.artist)),
      "Test 6b: short alias 'kk' must match artist KK"
    );

    const resDevanagari = await smartSearch({ q: "किशोर कुमार", limit: 15 });
    assert.ok(
      resDevanagari.songs.some((s) => /kishore/i.test(`${s.artist} ${s.title}`)),
      "Test 6c: Devanagari query 'किशोर कुमार' must match Kishore Kumar"
    );

    const resHinglishTypo = await smartSearch({ q: "kesriya", limit: 10 });
    assert.ok(
      resHinglishTypo.songs.some((s) => /kesariya/i.test(s.title)),
      "Test 6d: Hinglish phonetic typo 'kesriya' must match Kesariya"
    );
    console.log("PASS Test 6: 90s era query, short alias 'kk', Devanagari script, and Hinglish typo search all match accurately.");

    // =========================================================================
    // TEST 7: Search-miss automatic catalog expansion persists & updates index
    // =========================================================================
    youtube.isConfigured = () => true;
    youtube.setFetchImpl(async (input) => {
      const url = String(input);
      if (url.includes("/youtube/v3/search")) {
        return jsonResponse({
          items: [
            {
              id: { videoId: "ytZinda1234" },
              snippet: {
                title: "Zinda Hoon Yaar Rare Discovery Test",
                channelTitle: "Amit Trivedi Official",
                thumbnails: { high: { url: "https://i.ytimg.com/vi/ytZinda1234/hqdefault.jpg" } },
              },
            },
          ],
        });
      }
      if (url.includes("/youtube/v3/videos")) {
        return jsonResponse({
          items: [
            {
              id: "ytZinda1234",
              snippet: {
                title: "Zinda Hoon Yaar Rare Discovery Test",
                channelTitle: "Amit Trivedi Official",
                publishedAt: "2013-07-05T00:00:00Z",
                thumbnails: { high: { url: "https://i.ytimg.com/vi/ytZinda1234/hqdefault.jpg" } },
              },
              contentDetails: { duration: "PT4M20S" },
              status: { embeddable: true, privacyStatus: "public", uploadStatus: "processed" },
            },
          ],
        });
      }
      return jsonResponse({});
    });

    const expandedSearch = await smartSearch({ q: "Zinda Hoon Yaar Rare Discovery Test", limit: 10 });
    assert.ok(
      expandedSearch.songs.some((s) => s.title.toLowerCase().includes("zinda hoon yaar rare discovery")),
      "Test 7: search-miss expansion must return newly discovered official track"
    );
    assert.ok(
      getCatalogSongById("youtube:ytZinda1234"),
      "Test 7: expanded search track must persist inside catalog index"
    );
    console.log("PASS Test 7: Search-miss auto catalog expansion ingests & indexes discovered tracks immediately.");

    // =========================================================================
    // TEST 8: Provider quota (429) degrades cleanly to verified 30s preview or unavailable
    // =========================================================================
    clearPlaybackCache();
    youtube.setFetchImpl(async () => jsonResponse({ error: { message: "quotaExceeded" } }, 429));
    itunes.setFetchImpl(async (input) => {
      if (String(input) === livePreviewUrl) {
        return new Response(new Uint8Array([0, 1]), {
          status: 200,
          headers: { "Content-Type": "audio/mp4" },
        });
      }
      return jsonResponse({ results: [] });
    });

    const quotaFallbackSong = buildSong({
      id: "itunes:quota-fallback-8",
      title: "Quota Resilience Track",
      artist: "Resilient Artist",
      audioUrl: livePreviewUrl,
      playbackType: "preview",
      playbackAvailability: "preview_only",
      playbackSource: "itunes_preview",
      fullPlaybackAvailable: false,
    });
    const quotaResolved = await resolveFullLengthPlayback(quotaFallbackSong, { skipCache: true });
    assert.equal(quotaResolved.playbackType, "preview", "Test 8: YouTube 429 must degrade gracefully to live preview");
    assert.equal(quotaResolved.isPreviewOnly, true, "Test 8: fallback preview must preserve isPreviewOnly=true");
    console.log("PASS Test 8: Provider 429 quota failure degrades cleanly to verified 30s preview.");

    // =========================================================================
    // TEST 9: Runtime expired stream recovery switches cleanly to alternate source
    // =========================================================================
    clearPlaybackCache();
    const expiredUrl = "https://audio-ssl.itunes.apple.com/expired-midplay.m4a";
    const backupPreviewUrl = "https://audio-ssl.itunes.apple.com/fresh-backup.m4a";
    itunes.setFetchImpl(async (input) => {
      const u = String(input);
      if (u === backupPreviewUrl) {
        return new Response(new Uint8Array([0, 1]), {
          status: 200,
          headers: { "Content-Type": "audio/mp4" },
        });
      }
      return new Response("Gone", { status: 410 });
    });
    youtube.isConfigured = () => false;

    const multiPreviewSong = buildSong({
      id: "itunes:runtime-recover-9",
      title: "Multi Source Track",
      artist: "Test Artist",
      audioUrl: expiredUrl,
      playbackSources: [
        { provider: "itunes", source: "itunes_preview", audioUrl: expiredUrl, verified: false, isPreview: true },
        { provider: "itunes", source: "itunes_preview", audioUrl: backupPreviewUrl, verified: true, isPreview: true },
      ],
      playbackType: "preview",
      playbackAvailability: "preview_only",
      playbackSource: "itunes_preview",
    });
    const recoveredAudio = await resolveFullLengthPlayback(multiPreviewSong, {
      excludeAudioUrls: [expiredUrl],
      skipCache: true,
    });
    assert.equal(recoveredAudio.audioUrl, backupPreviewUrl, "Test 9: excluded expired audio URL must fall back to fresh source");
    console.log("PASS Test 9: Expired audio stream URL recovery falls back cleanly without failing playback.");

    // =========================================================================
    // TEST 10: Unavailable metadata-only song never returns demo or fake audio URL
    // =========================================================================
    clearPlaybackCache();
    const unavailableSong = buildSong({
      id: "itunes:unavailable-10",
      provider: "itunes",
      title: "Archival Unavailable Track",
      artist: "Archive Singer",
      audioUrl: "",
      playbackType: "unavailable",
      playbackAvailability: "unavailable",
      playbackSource: "none",
      fullTrackStatus: "metadata_only",
      fullPlaybackAvailable: false,
    });
    const unavailableRes = await resolveFullLengthPlayback(unavailableSong, { skipCache: true });
    assert.equal(unavailableRes.playbackType, "unavailable", "Test 10: expected playbackType=unavailable");
    assert.equal(unavailableRes.fullPlaybackAvailable, false, "Test 10: unavailable must have fullPlaybackAvailable=false");
    assert.equal(Boolean(unavailableRes.audioUrl), false, "Test 10: unavailable track must not fabricate an audioUrl");
    assert.equal(Boolean(unavailableRes.youtubeVideoId), false, "Test 10: unavailable track must not fabricate a video ID");
    console.log("PASS Test 10: Unavailable tracks never return demo or fabricated playback sources.");

    youtube.isConfigured = origYtIsConfigured;
    jamendo.isConfigured = origJamIsConfigured;
    console.log("\nALL CATALOG & PLAYBACK RELIABILITY TESTS (1 - 10) PASSED!");
  } finally {
    if (prevYtKey === undefined) {
      delete process.env.YOUTUBE_API_KEY;
    } else {
      process.env.YOUTUBE_API_KEY = prevYtKey;
    }
    itunes.resetFetchImpl();
    jamendo.resetFetchImpl();
    youtube.resetFetchImpl();
    clearPlaybackCache();
  }
}

runTests().catch((err) => {
  console.error("CATALOG & PLAYBACK RELIABILITY SUITE FAILED:", err);
  process.exit(1);
});
