import type { SongSectionRecord, StoredSongAnalysisRecord } from "../db/index.ts";
import type { SongDTO } from "../providers/types.ts";
import { ANALYSIS_VERSION } from "./dj/AudioAnalysisEngine.ts";
import {
  buildFastMetadataDjAnalysis,
  dehydrateDjAnalysisToStoredRecord,
  getCachedDjAnalysisSync,
  getOrAnalyzeDjTrack,
  hydrateStoredRecordToDjAnalysis,
  resolveDjQueueAnalysesBatch,
  setCachedDjAnalysis,
} from "./dj/DJAnalysisCache.ts";
import { deriveBestEntryExitFromSections } from "./dj/SongStructureDetector.ts";
import type { DJTrackAnalysis, DjSongSection, StyleClusterId } from "./dj/types.ts";
import { inferProfile, normalizeArtistName } from "./recommendationEngine.ts";

export type { SongSectionRecord, StoredSongAnalysisRecord, StyleClusterId, DJTrackAnalysis };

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

  if (
    isRapArtist ||
    genreLower.includes("hip-hop") ||
    genreLower.includes("rap") ||
    RAP_KEYWORDS.test(combined)
  ) {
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

export function getCachedTrackAnalysisSync(trackId: string): DJTrackAnalysis | null {
  return getCachedDjAnalysisSync(trackId);
}

export function buildFastMetadataAnalysis(song: Partial<SongDTO>): DJTrackAnalysis {
  return buildFastMetadataDjAnalysis(song);
}

export async function analyzeTrackStructure(
  song: Partial<SongDTO> & { id: string; title: string; artist: string },
  options: { fetchLyrics?: boolean; forceRefresh?: boolean; allowAudioDecode?: boolean } = {}
): Promise<DJTrackAnalysis> {
  return getOrAnalyzeDjTrack(song, options);
}

/**
 * Persist genuine client-side Web Audio API measurements (e.g. Jamendo CORS streams),
 * enriching existing cached/DB structure with real waveform, beats, and verified_audio status.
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
  waveformPeaks?: number[];
  vocalActivityCurve?: number[];
  beatGridSec?: number[];
}): Promise<DJTrackAnalysis> {
  const existing =
    getCachedDjAnalysisSync(input.trackId) ||
    buildFastMetadataDjAnalysis({
      id: input.trackId,
      title: input.title,
      artist: input.artist,
      duration: input.durationSec,
    });

  const base = hydrateStoredRecordToDjAnalysis(dehydrateDjAnalysisToStoredRecord(existing));
  const dur = Math.max(base.durationSec, Math.round(input.durationSec || 0));

  const mergedSections: DjSongSection[] =
    Array.isArray(input.sections) && input.sections.length > 0
      ? input.sections.map((s) => ({
          ...s,
          type: s.type as DjSongSection["type"],
          confidenceScore: s.verified ? 88 : 35,
          vocalPresence: s.vocalDensity,
        }))
      : base.sections;

  const { bestEntryPointSec, bestExitPointSec } = deriveBestEntryExitFromSections(
    mergedSections,
    dur,
    base.styleCluster
  );

  const bpm =
    typeof input.bpm === "number" && input.bpm >= 45 && input.bpm <= 220
      ? Math.round(input.bpm)
      : base.bpm;

  const updated: DJTrackAnalysis = {
    ...existing,
    durationSec: dur,
    analysisVersion: ANALYSIS_VERSION,
    analysisStatus: "ready",
    analysisProvenance:
      bpm || mergedSections.some((s) => s.verified) ? "verified_audio" : existing.analysisProvenance,
    bpm,
    bpmSource:
      typeof input.bpm === "number" && input.bpm >= 45 && input.bpm <= 220
        ? "verified_audio"
        : base.bpmSource,
    bpmConfidence:
      typeof input.bpm === "number" && input.bpm >= 45 && input.bpm <= 220 ? 88 : base.bpmConfidence,
    estimatedTempoBpm: bpm ?? base.estimatedTempoBpm,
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
    bestEntryPointSec,
    bestExitPointSec,
    waveformPeaks:
      Array.isArray(input.waveformPeaks) && input.waveformPeaks.length >= 24
        ? input.waveformPeaks
        : existing.waveformPeaks,
    vocalActivityCurve:
      Array.isArray(input.vocalActivityCurve) && input.vocalActivityCurve.length >= 24
        ? input.vocalActivityCurve
        : existing.vocalActivityCurve,
    beatGridSec:
      Array.isArray(input.beatGridSec) && input.beatGridSec.length > 0
        ? input.beatGridSec
        : existing.beatGridSec,
    confidence:
      mergedSections.some((s) => s.verified) && bpm ? "verified_audio" : base.confidence,
    overallConfidenceScore: bpm ? 86 : existing.overallConfidenceScore,
    analysisSource: "web_audio_mir",
    updatedAt: new Date().toISOString(),
  };

  setCachedDjAnalysis(updated);
  return updated;
}

export interface BatchAnalysisOptions {
  concurrency?: number;
  timeBudgetMs?: number;
  maxLiveLookups?: number;
  backgroundWarmRemaining?: boolean;
  allowAudioDecode?: boolean;
}

export async function analyzeBatchForDjQueue(
  songs: Array<Partial<SongDTO> & { id: string; title: string; artist: string }>,
  optionsOrConcurrency: number | BatchAnalysisOptions = {}
): Promise<Map<string, DJTrackAnalysis>> {
  const opts: BatchAnalysisOptions =
    typeof optionsOrConcurrency === "number"
      ? { concurrency: optionsOrConcurrency }
      : optionsOrConcurrency;
  return resolveDjQueueAnalysesBatch(songs, opts);
}

