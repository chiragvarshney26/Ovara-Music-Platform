import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  getStoredSongAnalysesBatch,
  getStoredSongAnalysis,
  upsertStoredSongAnalysis,
  type SongSectionRecord,
  type StoredSongAnalysisRecord,
} from "../db/index.ts";
import type { SongDTO } from "../providers/types.ts";
import { lookupTrackLyrics, type SyncedLyricLine } from "./lyricsService.ts";
import { inferProfile, normalizeArtistName } from "./recommendationEngine.ts";

export type { SongSectionRecord, StoredSongAnalysisRecord };

export type StyleClusterId =
  | "rap_hiphop"
  | "punjabi_party"
  | "bollywood_dance"
  | "nineties_dance"
  | "nineties_romantic"
  | "retro_classic"
  | "romantic_melody"
  | "emotional_sad"
  | "sufi_indie_chill"
  | "devotional_bhakti"
  | "bollywood_mid";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DISK_CACHE_PATH = path.resolve(__dirname, "../data/songAnalysisCache.json");

const analysisMemoryCache = new Map<string, StoredSongAnalysisRecord>();
let diskCacheLoaded = false;
let diskFlushTimer: NodeJS.Timeout | null = null;

function ensureDiskCacheLoaded(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    if (!fs.existsSync(DISK_CACHE_PATH)) return;
    const raw = fs.readFileSync(DISK_CACHE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Record<string, StoredSongAnalysisRecord>;
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (v && v.trackId && Array.isArray(v.sections)) {
          analysisMemoryCache.set(k, v);
        }
      }
    }
  } catch {
    // Non-fatal if cache file absent or unreadable
  }
}

function scheduleDiskFlush(): void {
  if (diskFlushTimer) return;
  diskFlushTimer = setTimeout(() => {
    diskFlushTimer = null;
    try {
      const serializable: Record<string, StoredSongAnalysisRecord> = {};
      let count = 0;
      for (const [k, v] of analysisMemoryCache.entries()) {
        serializable[k] = v;
        count += 1;
        if (count >= 2500) break;
      }
      fs.writeFileSync(DISK_CACHE_PATH, JSON.stringify(serializable), "utf8");
    } catch {
      // Non-fatal disk cache write
    }
  }, 1200);
}

const RAP_ARTISTS = new Set([
  "badshah",
  "yo yo honey singh",
  "honey singh",
  "raftaar",
  "divine",
  "emiway",
  "emiway bantai",
  "ikka",
  "king",
  "krsna",
  "kr$na",
  "mc stan",
  "dino james",
  "bohemia",
  "fazilpuria",
  "paradox",
]);

const PUNJABI_PARTY_ARTISTS = new Set([
  "diljit dosanjh",
  "guru randhawa",
  "ap dhillon",
  "karan aujla",
  "hardy sandhu",
  "mika singh",
  "daler mehndi",
  "sukhbir",
  "jazzy b",
  "sidhu moose wala",
  "shubh",
  "jass manak",
  "gippy grewal",
  "ammy virk",
  "harrdy sandhu",
  "sukhe",
  "jasmine sandlas",
]);

const EMOTIONAL_KEYWORDS =
  /\b(sad|judai|dard|tanhai|bewafa|aansu|alvida|breakup|heartbreak|tadap|bekhayali|agar tum saath|channa mereya|hamari adhuri|khairiyat|humnava|bhula dena|aashiqui|tu jaane na|phir bhi tumko|kabira|zaroorat|muskurane|sun raha|galliyan|thukra ke|juda|yaad|rona|tanha)\b/i;

const DANCE_PARTY_KEYWORDS =
  /\b(party|dj|dance|club|nach|bhangra|disco|hookah|wedding|sangeet|item|badtameez|patola|karaoke|garmi|kar gayi chull|dj waley|abhi toh party|kala chashma|nashe|bom diggy|saaki|o saki|sheila|munni|fevicol|chaiyya|subah hone|saturday|illegal weapon|laila|dhol|mehndi|balle|tareefan|proper patola|jugnu|paagal|paani paani|merc|mercy|wakhra|swag|high heels|nainowale|ghungroo|jai jai shivshankar|banjo|dard e disco|dard-e-disco)\b/i;

const RAP_KEYWORDS =
  /\b(rap|hip hop|hip-hop|cipher|freestyle|swag|merc|mercy|garmi|jugnu|paagal|badshah|honey singh|raftaar|she move it|proper patola|dj waley|kar gayi chull|brown rang|blue eyes|angreji beat|dope shope|desi kalakaar|high heels|tareefan|buzz|genda phool)\b/i;

export interface TrackStyleClassification {
  styleCluster: StyleClusterId;
  energyScore: number; // 0..100
  danceabilityScore: number; // 0..100
  estimatedTempoBpm: number;
}

export function classifyTrackStyle(song: Partial<SongDTO>): TrackStyleClassification {
  const profile = inferProfile(song);
  const titleLower = (song.title || "").toLowerCase();
  const genreLower = (song.genre || "").toLowerCase();
  const albumLower = (song.album || "").toLowerCase();
  const artistsNorm = profile.allArtists.map((a) => normalizeArtistName(a));
  const combined = `${titleLower} ${genreLower} ${albumLower} ${artistsNorm.join(" ")}`;

  const isRapArtist = artistsNorm.some((a) => RAP_ARTISTS.has(a));
  const isPunjabiArtist = artistsNorm.some((a) => PUNJABI_PARTY_ARTISTS.has(a));
  const isEmotional =
    genreLower.includes("sad") ||
    EMOTIONAL_KEYWORDS.test(`${titleLower} ${genreLower}`) ||
    (profile.moodTags.includes("sad") && !DANCE_PARTY_KEYWORDS.test(titleLower));

  if (profile.moodTags.includes("devotional") || genreLower.includes("bhajan")) {
    return {
      styleCluster: "devotional_bhakti",
      energyScore: 28,
      danceabilityScore: 20,
      estimatedTempoBpm: 76,
    };
  }

  if (isRapArtist || genreLower.includes("hip-hop") || genreLower.includes("rap") || RAP_KEYWORDS.test(combined)) {
    return {
      styleCluster: "rap_hiphop",
      energyScore: 86,
      danceabilityScore: 84,
      estimatedTempoBpm: 102,
    };
  }

  if (isPunjabiArtist || genreLower.includes("punjabi")) {
    const isPunjabiSad = isEmotional && !DANCE_PARTY_KEYWORDS.test(titleLower);
    return {
      styleCluster: isPunjabiSad ? "emotional_sad" : "punjabi_party",
      energyScore: isPunjabiSad ? 42 : 85,
      danceabilityScore: isPunjabiSad ? 38 : 88,
      estimatedTempoBpm: isPunjabiSad ? 84 : 112,
    };
  }

  if (profile.musicalEra === "1990s") {
    const is90sDance =
      DANCE_PARTY_KEYWORDS.test(combined) ||
      genreLower.includes("dance") ||
      genreLower.includes("party");
    return {
      styleCluster: is90sDance ? "nineties_dance" : isEmotional ? "emotional_sad" : "nineties_romantic",
      energyScore: is90sDance ? 76 : isEmotional ? 36 : 52,
      danceabilityScore: is90sDance ? 80 : isEmotional ? 30 : 48,
      estimatedTempoBpm: is90sDance ? 124 : isEmotional ? 80 : 94,
    };
  }

  if (profile.musicalEra === "Retro") {
    const isRetroFast = DANCE_PARTY_KEYWORDS.test(combined) || genreLower.includes("disco");
    return {
      styleCluster: "retro_classic",
      energyScore: isRetroFast ? 68 : 48,
      danceabilityScore: isRetroFast ? 70 : 42,
      estimatedTempoBpm: isRetroFast ? 116 : 92,
    };
  }

  if (
    genreLower.includes("party") ||
    genreLower.includes("dance") ||
    genreLower.includes("edm") ||
    DANCE_PARTY_KEYWORDS.test(combined)
  ) {
    return {
      styleCluster: "bollywood_dance",
      energyScore: 88,
      danceabilityScore: 90,
      estimatedTempoBpm: 126,
    };
  }

  if (isEmotional) {
    return {
      styleCluster: "emotional_sad",
      energyScore: 34,
      danceabilityScore: 28,
      estimatedTempoBpm: 78,
    };
  }

  if (
    genreLower.includes("lofi") ||
    genreLower.includes("indie") ||
    genreLower.includes("chill") ||
    /\b(unplugged|acoustic|sufi|reprise|lofi)\b/i.test(combined)
  ) {
    return {
      styleCluster: "sufi_indie_chill",
      energyScore: 40,
      danceabilityScore: 36,
      estimatedTempoBpm: 86,
    };
  }

  if (profile.moodTags.includes("romantic") || genreLower.includes("romantic")) {
    return {
      styleCluster: "romantic_melody",
      energyScore: 50,
      danceabilityScore: 44,
      estimatedTempoBpm: 92,
    };
  }

  return {
    styleCluster: "bollywood_mid",
    energyScore: 62,
    danceabilityScore: 60,
    estimatedTempoBpm: 106,
  };
}

function normalizeLyricToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\u0a00-\u0a7f\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isRapCadenceBlock(lines: SyncedLyricLine[], startSec: number, endSec: number): boolean {
  const span = Math.max(4, endSec - startSec);
  const words = lines.reduce(
    (sum, l) => sum + l.text.trim().split(/\s+/).filter(Boolean).length,
    0
  );
  const wps = words / span;
  return wps >= 2.35 && words >= 24;
}

/**
 * Derive verified song structure strictly from synchronized LRC timestamps & lyric repetition.
 * Never fabricates Antara/Chorus timestamps when synced lyrics are absent.
 */
function buildVerifiedLyricSections(
  lines: SyncedLyricLine[],
  song: Partial<SongDTO>,
  style: TrackStyleClassification
): {
  sections: SongSectionRecord[];
  bestHookStartSec: number | null;
  bestHookEndSec: number | null;
} {
  const totalDur = Math.max(
    Math.round(song.duration || 0),
    Math.ceil((lines[lines.length - 1]?.timeSec || 0) + 12)
  );
  const cleanTitleTokens = normalizeLyricToken(
    (song.title || "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
  )
    .split(" ")
    .filter((w) => w.length >= 3);

  // Count how many times normalized lyric lines repeat (true Chorus/Hook/Mukhda signature)
  const lineFreq = new Map<string, number>();
  for (const l of lines) {
    const norm = normalizeLyricToken(l.text);
    if (norm.length >= 6) {
      lineFreq.set(norm, (lineFreq.get(norm) || 0) + 1);
    }
  }

  // Group LRC lines into natural stanzas split by gaps >= 4.5s or >= 6 lines per block
  interface Stanza {
    lines: SyncedLyricLine[];
    startSec: number;
    endSec: number;
    repeatScore: number;
    titleHitCount: number;
  }

  const stanzas: Stanza[] = [];
  let current: SyncedLyricLine[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prev = current[current.length - 1];
    const gap = prev ? line.timeSec - prev.timeSec : 0;

    if (prev && (gap >= 4.5 || (current.length >= 6 && gap >= 2.4) || current.length >= 10)) {
      const startSec = Math.max(0, Math.floor(current[0].timeSec));
      const endSec = Math.max(startSec + 6, Math.floor(line.timeSec - 0.5));
      stanzas.push({
        lines: current,
        startSec,
        endSec,
        repeatScore: 0,
        titleHitCount: 0,
      });
      current = [line];
    } else {
      current.push(line);
    }
  }

  if (current.length > 0) {
    const startSec = Math.max(0, Math.floor(current[0].timeSec));
    const tailCandidate = Math.min(totalDur, Math.ceil(current[current.length - 1].timeSec + 5));
    stanzas.push({
      lines: current,
      startSec,
      endSec: Math.max(startSec + 6, tailCandidate),
      repeatScore: 0,
      titleHitCount: 0,
    });
  }

  for (const st of stanzas) {
    let reps = 0;
    let titleHits = 0;
    for (const l of st.lines) {
      const norm = normalizeLyricToken(l.text);
      if ((lineFreq.get(norm) || 0) >= 2) reps += 1;
      if (cleanTitleTokens.some((tok) => norm.includes(tok))) titleHits += 1;
    }
    st.repeatScore = st.lines.length > 0 ? reps / st.lines.length : 0;
    st.titleHitCount = titleHits;
  }

  const sections: SongSectionRecord[] = [];
  const firstVocalStart = stanzas[0]?.startSec ?? 0;

  if (firstVocalStart >= 5) {
    sections.push({
      id: "sec-intro",
      type: "intro",
      label: "Intro",
      startSec: 0,
      endSec: firstVocalStart,
      energyScore: Math.max(20, style.energyScore - 22),
      vocalDensity: 0,
      verified: true,
      confidence: "verified_lyrics",
      lyricPreview: "Instrumental opening before vocals enter",
    });
  }

  let seenPrimaryHook = false;
  let antaraCount = 0;

  for (let i = 0; i < stanzas.length; i += 1) {
    const st = stanzas[i];
    const nextSt = stanzas[i + 1];

    const isLongNarrativeStanza = st.lines.length >= 6 && st.repeatScore < 0.45;
    const isHookLike =
      st.repeatScore >= 0.36 ||
      (st.titleHitCount >= 1 && st.lines.length <= 6 && !isLongNarrativeStanza);
    const isRap =
      (style.styleCluster === "rap_hiphop" || isRapCadenceBlock(st.lines, st.startSec, st.endSec)) &&
      !isHookLike;

    let type: SongSectionRecord["type"];
    let label: string;
    let secEnergy = style.energyScore;

    if (i === 0 && !isHookLike && st.startSec <= 45) {
      type = "mukhda";
      label = "Verse / Mukhda";
      secEnergy = Math.max(30, style.energyScore - 8);
    } else if (isRap) {
      type = "rap";
      label = "Rap Section";
      secEnergy = Math.min(98, style.energyScore + 8);
    } else if (isHookLike) {
      if (!seenPrimaryHook) {
        seenPrimaryHook = true;
        if (style.styleCluster === "bollywood_dance" || style.styleCluster === "punjabi_party") {
          type = "drop";
          label = "Chorus / Hook Drop";
          secEnergy = Math.min(98, style.energyScore + 10);
        } else {
          type = "chorus";
          label = "Chorus / Hook";
          secEnergy = Math.min(95, style.energyScore + 6);
        }
      } else {
        type = "chorus";
        label = "Hook Reprise";
        secEnergy = Math.min(95, style.energyScore + 6);
      }
    } else if (!seenPrimaryHook && i > 0 && st.endSec - st.startSec <= 18) {
      type = "pre_chorus";
      label = "Pre-Chorus";
      secEnergy = Math.min(92, style.energyScore + 2);
    } else if (i === stanzas.length - 1 && totalDur > 0 && st.startSec > totalDur * 0.78 && antaraCount >= 1) {
      type = "bridge";
      label = "Bridge";
      secEnergy = Math.max(32, style.energyScore - 5);
    } else {
      antaraCount += 1;
      type = "antara";
      label = `Antara ${antaraCount}`;
      secEnergy = Math.max(30, style.energyScore - 4);
    }

    const dur = Math.max(1, st.endSec - st.startSec);
    const words = st.lines.reduce((s, l) => s + l.text.split(/\s+/).filter(Boolean).length, 0);

    sections.push({
      id: `sec-${i}-${type}`,
      type,
      label,
      startSec: st.startSec,
      endSec: st.endSec,
      energyScore: secEnergy,
      vocalDensity: Number((words / dur).toFixed(2)),
      verified: true,
      confidence: "verified_lyrics",
      lyricPreview: st.lines.slice(0, 2).map((l) => l.text).join(" / "),
    });

    // Detect verified Instrumental Break gap between stanzas
    if (nextSt && nextSt.startSec - st.endSec >= 6) {
      sections.push({
        id: `sec-inst-${i}`,
        type: "instrumental",
        label: "Instrumental Break",
        startSec: st.endSec,
        endSec: nextSt.startSec,
        energyScore: Math.max(25, style.energyScore - 10),
        vocalDensity: 0,
        verified: true,
        confidence: "verified_lyrics",
        lyricPreview: "Instrumental interlude between vocal phrases",
      });
    }
  }

  const lastEnd = sections[sections.length - 1]?.endSec ?? 0;
  if (totalDur > lastEnd + 7) {
    sections.push({
      id: "sec-outro",
      type: "outro",
      label: "Outro",
      startSec: lastEnd,
      endSec: totalDur,
      energyScore: Math.max(20, style.energyScore - 20),
      vocalDensity: 0,
      verified: true,
      confidence: "verified_lyrics",
      lyricPreview: "Closing instrumental outro",
    });
  }

  // Pick best hook/antara window avoiding blind 0:00 starts when mid-track verified section exists
  const midDrop = sections.find((s) => s.type === "drop" && s.startSec >= 10);
  const midChorus = sections.find((s) => s.type === "chorus" && s.startSec >= 10);
  const midAntara = sections.find((s) => s.type === "antara" && s.startSec >= 12);
  const midRap = sections.find((s) => s.type === "rap" && s.startSec >= 10);

  const preferredHook =
    midDrop ||
    (style.styleCluster === "romantic_melody" ||
    style.styleCluster === "nineties_romantic" ||
    style.styleCluster === "retro_classic" ||
    style.styleCluster === "emotional_sad"
      ? midAntara || midChorus
      : midChorus || midRap || midAntara) ||
    sections.find((s) => s.type === "drop") ||
    sections.find((s) => s.type === "chorus") ||
    sections.find((s) => s.type === "antara") ||
    sections.find((s) => s.type === "rap") ||
    sections.find((s) => s.type === "mukhda") ||
    sections[0];

  let bestHookStartSec = preferredHook ? preferredHook.startSec : null;
  let bestHookEndSec = preferredHook ? preferredHook.endSec : null;
  if (preferredHook && bestHookStartSec !== null && bestHookEndSec !== null) {
    // Expand short hook nicely to include following stanza if < 36s so DJ doesn't micro-cut
    const idx = sections.findIndex((s) => s.id === preferredHook.id);
    if (bestHookEndSec - bestHookStartSec < 36 && idx >= 0 && sections[idx + 1]) {
      bestHookEndSec = Math.min(totalDur, sections[idx + 1].endSec);
    }
  }

  return {
    sections,
    bestHookStartSec,
    bestHookEndSec,
  };
}

/**
 * Honest unverified structure segmentation when neither synced lyrics nor direct audio decoding exists.
 * Explicitly sets `verified: false` and `confidence: "estimated_unverified"` so uncertain cues are never misrepresented.
 */
function buildUnverifiedFallbackSections(
  song: Partial<SongDTO>,
  style: TrackStyleClassification
): SongSectionRecord[] {
  const totalDur = Math.max(90, Math.round(song.duration || 210));
  const introEnd = Math.min(20, Math.round(totalDur * 0.08));
  const midStart = Math.round(totalDur * 0.24);
  const midEnd = Math.min(totalDur - 12, Math.max(midStart + 45, Math.round(totalDur * 0.62)));
  const lateEnd = Math.max(midEnd + 15, totalDur);

  return [
    {
      id: "unv-open",
      type: "unverified_segment",
      label: "Opening Window (Unverified)",
      startSec: 0,
      endSec: introEnd,
      energyScore: Math.max(25, style.energyScore - 15),
      vocalDensity: 0,
      verified: false,
      confidence: "estimated_unverified",
      lyricPreview: "No synced lyrics verified yet — standard opening window",
    },
    {
      id: "unv-core",
      type: "unverified_segment",
      label: "Core Mix Window (Unverified)",
      startSec: midStart,
      endSec: midEnd,
      energyScore: style.energyScore,
      vocalDensity: 0,
      verified: false,
      confidence: "estimated_unverified",
      lyricPreview: "Estimated energetic body (no synced LRC timestamps available)",
    },
    {
      id: "unv-tail",
      type: "unverified_segment",
      label: "Late Mix Window (Unverified)",
      startSec: midEnd,
      endSec: lateEnd,
      energyScore: Math.max(30, style.energyScore - 10),
      vocalDensity: 0,
      verified: false,
      confidence: "estimated_unverified",
      lyricPreview: "Trailing song segment (unverified)",
    },
  ];
}

export function getCachedTrackAnalysisSync(trackId: string): StoredSongAnalysisRecord | null {
  ensureDiskCacheLoaded();
  return analysisMemoryCache.get(trackId) || null;
}

export function buildFastMetadataAnalysis(song: Partial<SongDTO>): StoredSongAnalysisRecord {
  ensureDiskCacheLoaded();
  if (song.id && analysisMemoryCache.has(song.id)) {
    return analysisMemoryCache.get(song.id)!;
  }

  const style = classifyTrackStyle(song);
  const dur = Math.max(60, Math.round(song.duration || 210));
  const bpm =
    typeof song.bpm === "number" && Number.isFinite(song.bpm) && song.bpm > 35 && song.bpm < 240
      ? Math.round(song.bpm)
      : null;

  const fallbackSections = buildUnverifiedFallbackSections(song, style);
  const coreSeg = fallbackSections[1] || fallbackSections[0];

  return {
    trackId: song.id || `tmp:${song.title || "track"}`,
    title: song.title || "Unknown Title",
    artist: song.artist || song.singer || "Unknown Artist",
    durationSec: dur,
    bpm,
    bpmSource: bpm ? "metadata" : "unknown",
    estimatedTempoBpm: style.estimatedTempoBpm,
    musicalKey: null,
    camelotKey: null,
    energyScore: style.energyScore,
    danceabilityScore: style.danceabilityScore,
    styleCluster: style.styleCluster,
    sections: fallbackSections,
    bestHookStartSec: coreSeg ? coreSeg.startSec : 0,
    bestHookEndSec: coreSeg ? coreSeg.endSec : Math.min(dur, 75),
    confidence: "estimated_unverified",
    analysisSource: "metadata_unverified",
    lyricLineCount: 0,
    updatedAt: new Date().toISOString(),
  };
}

export async function analyzeTrackStructure(
  song: Partial<SongDTO> & { id: string; title: string; artist: string },
  options: { fetchLyrics?: boolean; forceRefresh?: boolean } = {}
): Promise<StoredSongAnalysisRecord> {
  ensureDiskCacheLoaded();

  if (!options.forceRefresh) {
    const memHit = analysisMemoryCache.get(song.id);
    if (memHit && (memHit.confidence !== "estimated_unverified" || !options.fetchLyrics)) {
      return memHit;
    }

    const dbHit = await getStoredSongAnalysis(song.id);
    if (dbHit && (dbHit.confidence !== "estimated_unverified" || !options.fetchLyrics)) {
      analysisMemoryCache.set(song.id, dbHit);
      return dbHit;
    }
  }

  const style = classifyTrackStyle(song);
  const dur = Math.max(60, Math.round(song.duration || 210));
  const existing = analysisMemoryCache.get(song.id);

  // Respect verified Web Audio PCM measurements if previously analyzed on client (Jamendo stream)
  if (existing && existing.confidence === "verified_audio" && !options.forceRefresh) {
    return existing;
  }

  let sections: SongSectionRecord[] = buildUnverifiedFallbackSections(song, style);
  let bestHookStartSec = sections[1]?.startSec ?? 0;
  let bestHookEndSec = sections[1]?.endSec ?? Math.min(dur, 75);
  let confidence: StoredSongAnalysisRecord["confidence"] = "estimated_unverified";
  let analysisSource = "metadata_unverified";
  let lyricLineCount = 0;

  if (options.fetchLyrics !== false) {
    try {
      const lyrics = await Promise.race([
        lookupTrackLyrics({
          trackId: song.id,
          title: song.title,
          artist: song.singer || song.artist,
          album: song.album,
          durationSec: dur,
          language: song.language,
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2200)),
      ]);

      if (lyrics && lyrics.isSynced && lyrics.lines.length >= 6) {
        const verified = buildVerifiedLyricSections(lyrics.lines, song, style);
        if (verified.sections.length > 0) {
          sections = verified.sections;
          bestHookStartSec = verified.bestHookStartSec ?? bestHookStartSec;
          bestHookEndSec = verified.bestHookEndSec ?? bestHookEndSec;
          confidence = "verified_lyrics";
          analysisSource = lyrics.source || "lrclib_synced_lyrics";
          lyricLineCount = lyrics.lines.length;
        }
      }
    } catch {
      // Fall back cleanly to honest unverified cues
    }
  }

  const bpm =
    existing?.bpm ??
    (typeof song.bpm === "number" && Number.isFinite(song.bpm) && song.bpm > 35 && song.bpm < 240
      ? Math.round(song.bpm)
      : null);

  const record: StoredSongAnalysisRecord = {
    trackId: song.id,
    title: song.title,
    artist: song.artist,
    durationSec: dur,
    bpm,
    bpmSource: existing?.bpmSource || (bpm ? "metadata" : "unknown"),
    estimatedTempoBpm: style.estimatedTempoBpm,
    musicalKey: existing?.musicalKey || null,
    camelotKey: existing?.camelotKey || null,
    energyScore: existing?.energyScore ?? style.energyScore,
    danceabilityScore: existing?.danceabilityScore ?? style.danceabilityScore,
    styleCluster: style.styleCluster,
    sections,
    bestHookStartSec,
    bestHookEndSec,
    confidence,
    analysisSource,
    lyricLineCount,
    updatedAt: new Date().toISOString(),
  };

  analysisMemoryCache.set(song.id, record);
  scheduleDiskFlush();
  void upsertStoredSongAnalysis(record);
  return record;
}

/**
 * Persist genuine client-side Web Audio API measurements (e.g. Jamendo CORS streams).
 */
export async function saveClientAudioMeasurements(input: {
  trackId: string;
  title: string;
  artist: string;
  durationSec: number;
  bpm?: number;
  energyScore?: number;
  danceabilityScore?: number;
  sections?: SongSectionRecord[];
  bestHookStartSec?: number;
  bestHookEndSec?: number;
  musicalKey?: string;
  camelotKey?: string;
}): Promise<StoredSongAnalysisRecord> {
  ensureDiskCacheLoaded();
  const base =
    analysisMemoryCache.get(input.trackId) ||
    buildFastMetadataAnalysis({
      id: input.trackId,
      title: input.title,
      artist: input.artist,
      duration: input.durationSec,
    });

  const mergedSections =
    Array.isArray(input.sections) && input.sections.length > 0
      ? input.sections
      : base.sections;

  const updated: StoredSongAnalysisRecord = {
    ...base,
    durationSec: Math.max(base.durationSec, Math.round(input.durationSec || 0)),
    bpm:
      typeof input.bpm === "number" && input.bpm >= 45 && input.bpm <= 220
        ? Math.round(input.bpm)
        : base.bpm,
    bpmSource:
      typeof input.bpm === "number" && input.bpm >= 45 && input.bpm <= 220
        ? "verified_audio"
        : base.bpmSource,
    estimatedTempoBpm:
      typeof input.bpm === "number" && input.bpm >= 45 && input.bpm <= 220
        ? Math.round(input.bpm)
        : base.estimatedTempoBpm,
    musicalKey: input.musicalKey || base.musicalKey,
    camelotKey: input.camelotKey || base.camelotKey,
    energyScore:
      typeof input.energyScore === "number"
        ? Math.max(1, Math.min(100, Math.round(input.energyScore)))
        : base.energyScore,
    danceabilityScore:
      typeof input.danceabilityScore === "number"
        ? Math.max(1, Math.min(100, Math.round(input.danceabilityScore)))
        : base.danceabilityScore,
    sections: mergedSections,
    bestHookStartSec:
      typeof input.bestHookStartSec === "number"
        ? Math.max(0, Math.round(input.bestHookStartSec))
        : base.bestHookStartSec,
    bestHookEndSec:
      typeof input.bestHookEndSec === "number"
        ? Math.max(0, Math.round(input.bestHookEndSec))
        : base.bestHookEndSec,
    confidence:
      mergedSections.some((s) => s.verified) && input.bpm
        ? "verified_audio"
        : base.confidence,
    analysisSource: "web_audio_onset_energy",
    updatedAt: new Date().toISOString(),
  };

  analysisMemoryCache.set(input.trackId, updated);
  scheduleDiskFlush();
  await upsertStoredSongAnalysis(updated);
  return updated;
}

export interface BatchAnalysisOptions {
  concurrency?: number;
  timeBudgetMs?: number;
  maxLiveLookups?: number;
  backgroundWarmRemaining?: boolean;
}

const activeBackgroundWarms = new Set<string>();

function warmRemainingTracksInBackground(
  songs: Array<Partial<SongDTO> & { id: string; title: string; artist: string }>
): void {
  const queue = songs.filter((s) => {
    if (!s?.id || activeBackgroundWarms.has(s.id)) return false;
    const hit = analysisMemoryCache.get(s.id);
    return !hit || hit.confidence === "estimated_unverified";
  });
  if (queue.length === 0) return;

  for (const s of queue) activeBackgroundWarms.add(s.id);

  void (async () => {
    let idx = 0;
    const worker = async () => {
      while (idx < queue.length) {
        const item = queue[idx++];
        if (!item) continue;
        try {
          await analyzeTrackStructure(item, { fetchLyrics: true });
        } catch {
          // Non-fatal background enrichment
        } finally {
          activeBackgroundWarms.delete(item.id);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  })();
}

/**
 * Concurrently resolve cached & live structural analysis for DJ queue preparation
 * within a strict latency budget (< 500ms session generation target).
 */
export async function analyzeBatchForDjQueue(
  songs: Array<Partial<SongDTO> & { id: string; title: string; artist: string }>,
  optionsOrConcurrency: number | BatchAnalysisOptions = {}
): Promise<Map<string, StoredSongAnalysisRecord>> {
  ensureDiskCacheLoaded();
  const opts: BatchAnalysisOptions =
    typeof optionsOrConcurrency === "number"
      ? { concurrency: optionsOrConcurrency }
      : optionsOrConcurrency;

  const concurrency = Math.max(1, opts.concurrency ?? 6);
  const timeBudgetMs = Math.max(40, opts.timeBudgetMs ?? 200);
  const deadline = Date.now() + timeBudgetMs;
  const maxLiveLookups = Math.max(0, opts.maxLiveLookups ?? 3);
  const backgroundWarmRemaining = opts.backgroundWarmRemaining !== false;

  const results = new Map<string, StoredSongAnalysisRecord>();
  const needsDbIds: string[] = [];
  const neverAttemptedIds = new Set<string>();

  // 1. Synchronous O(1) memory/disk cache check first
  for (const song of songs) {
    if (!song?.id) continue;
    const memHit = analysisMemoryCache.get(song.id);
    if (memHit) {
      results.set(song.id, memHit);
    } else {
      needsDbIds.push(song.id);
      neverAttemptedIds.add(song.id);
    }
  }

  // 2. Single batched PostgreSQL query (strictly inside shared deadline) for any cache misses
  const dbBudgetMs = Math.min(75, Math.max(0, deadline - Date.now()));
  if (needsDbIds.length > 0 && dbBudgetMs >= 15) {
    const dbHits = await Promise.race([
      getStoredSongAnalysesBatch(needsDbIds),
      new Promise<Map<string, StoredSongAnalysisRecord>>((resolve) =>
        setTimeout(() => resolve(new Map()), dbBudgetMs)
      ),
    ]);
    for (const [id, rec] of dbHits.entries()) {
      analysisMemoryCache.set(id, rec);
      results.set(id, rec);
      neverAttemptedIds.delete(id);
    }
  }

  // 3. Budgeted live LRCLIB lookups ONLY for never-analyzed opening tracks within remaining deadline
  const unverifiedQueue = songs.filter((s) => {
    if (!s?.id) return false;
    const existing = results.get(s.id);
    return !existing || (existing.confidence === "estimated_unverified" && neverAttemptedIds.has(s.id));
  });
  const priorityLive = unverifiedQueue.slice(0, maxLiveLookups);
  const remainingForBackground = songs.filter((s) => {
    if (!s?.id) return false;
    const rec = results.get(s.id);
    return !rec || rec.confidence === "estimated_unverified";
  });

  const liveBudgetMs = Math.max(0, deadline - Date.now());
  if (priorityLive.length > 0 && liveBudgetMs >= 20) {
    let cursor = 0;
    const runLive = async () => {
      while (cursor < priorityLive.length && Date.now() < deadline) {
        const s = priorityLive[cursor++];
        if (!s) continue;
        const analysis = await analyzeTrackStructure(s, { fetchLyrics: true });
        results.set(s.id, analysis);
      }
    };
    const workers = Array.from(
      { length: Math.min(concurrency, priorityLive.length) },
      () => runLive()
    );
    await Promise.race([
      Promise.all(workers),
      new Promise<void>((resolve) => setTimeout(resolve, liveBudgetMs)),
    ]);
  }

  // 4. Fill any uncompleted slots immediately with cached/fast metadata (never fabricate sections!)
  for (const song of songs) {
    if (!song?.id) continue;
    const current = results.get(song.id);
    if (!current) {
      const mem = analysisMemoryCache.get(song.id);
      results.set(song.id, mem || buildFastMetadataAnalysis(song));
    }
  }

  // 5. Silently warm remaining unverified tracks in background so Deck B+ are ready before OUT
  if (backgroundWarmRemaining && remainingForBackground.length > 0) {
    const stillUnverified = remainingForBackground.filter((s) => {
      const rec = results.get(s.id);
      return !rec || rec.confidence === "estimated_unverified";
    });
    if (stillUnverified.length > 0) {
      warmRemainingTracksInBackground(stillUnverified);
    }
  }

  return results;
}
