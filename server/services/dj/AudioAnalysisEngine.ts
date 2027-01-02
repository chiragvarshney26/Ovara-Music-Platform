import { execFile } from "child_process";
import dns from "dns/promises";
import net from "net";
import { promisify } from "util";
import { analyzeBpmFromAudio } from "./BPMAnalyzer.ts";
import { trackBeatsAndPhrases } from "./BeatTrackingEngine.ts";
import { classifyBollywoodSections } from "./BollywoodSectionDetector.ts";
import { analyzeEnergyFromFrames, extractSpectralFrames } from "./EnergyAnalyzer.ts";
import {
  buildUnverifiedFallbackSections,
  deriveBestEntryExitFromSections,
  detectRawSegmentsFromAudio,
  detectRawSegmentsFromLyrics,
} from "./SongStructureDetector.ts";
import { classifyTrackStyle } from "../songStructureAnalyzer.ts";
import { lookupTrackLyrics } from "../lyricsService.ts";
import type {
  DJTrackAnalysis,
  DJWorkerAnalysisPayload,
  DJWorkerAnalysisResponse,
  DjCandidateSong,
  DjSongSection,
  KeyDetectionResult,
  StyleClusterId,
} from "./types.ts";

const execFileAsync = promisify(execFile);

export const ANALYSIS_VERSION = 2;

const BLOCKED_AUDIO_HOSTS = [
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "googlevideo.com",
  "music.youtube.com",
];

function isPrivateOrLoopbackIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, "");
  if (net.isIPv4(clean)) {
    const parts = clean.split(".").map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    return (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fe80:") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd")
    );
  }
  return true;
}

/**
 * Validate outbound audio URLs to strictly block SSRF (private/loopback IPs, embedded credentials)
 * and prevent any unauthorized YouTube media stream extraction.
 */
export async function validatePermittedAudioStreamUrl(rawUrl?: string | null): Promise<string | null> {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return null;
  }
  if (BLOCKED_AUDIO_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
    return null;
  }
  if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
    return null;
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    if (resolved.length === 0 || resolved.some((entry) => isPrivateOrLoopbackIp(entry.address))) {
      return null;
    }
  } catch {
    return null;
  }

  return parsed.toString();
}

// Krumhansl-Schmuckler major & minor pitch profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MAJOR_CAMELOT = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"];
const MINOR_CAMELOT = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"];

function pearsonCorrelation(a: number[], b: number[]): number {
  const n = a.length;
  const meanA = a.reduce((s, v) => s + v, 0) / n;
  const meanB = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 1e-8 ? num / den : 0;
}

export function detectMusicalKeyFromChroma(chromaFrames: number[][]): KeyDetectionResult {
  if (chromaFrames.length === 0) {
    return { musicalKey: null, camelotKey: null, keyConfidence: 0, chromaProfile: new Array(12).fill(0) };
  }
  const avg = new Array(12).fill(0);
  for (const frame of chromaFrames) {
    for (let i = 0; i < 12; i += 1) avg[i] += frame[i] || 0;
  }
  const sum = avg.reduce((a, b) => a + b, 0);
  if (sum <= 1e-6) {
    return { musicalKey: null, camelotKey: null, keyConfidence: 0, chromaProfile: avg };
  }
  for (let i = 0; i < 12; i += 1) avg[i] /= sum;

  let bestScore = -1;
  let secondScore = -1;
  let bestTonic = 0;
  let bestMode: "major" | "minor" = "major";

  for (let tonic = 0; tonic < 12; tonic += 1) {
    const rotated = avg.map((_, idx) => avg[(idx + tonic) % 12]);
    const majCorr = pearsonCorrelation(rotated, MAJOR_PROFILE);
    const minCorr = pearsonCorrelation(rotated, MINOR_PROFILE);

    for (const [mode, corr] of [
      ["major", majCorr],
      ["minor", minCorr],
    ] as const) {
      if (corr > bestScore) {
        secondScore = bestScore;
        bestScore = corr;
        bestTonic = tonic;
        bestMode = mode;
      } else if (corr > secondScore) {
        secondScore = corr;
      }
    }
  }

  if (bestScore < 0.25) {
    return { musicalKey: null, camelotKey: null, keyConfidence: 20, chromaProfile: avg };
  }

  const musicalKey = `${NOTE_NAMES[bestTonic]} ${bestMode === "major" ? "Major" : "Minor"}`;
  const camelotKey = bestMode === "major" ? MAJOR_CAMELOT[bestTonic] : MINOR_CAMELOT[bestTonic];
  const margin = Math.max(0, bestScore - secondScore);
  const keyConfidence = Math.min(94, Math.max(45, Math.round(52 + bestScore * 30 + margin * 60)));

  return {
    musicalKey,
    camelotKey,
    keyConfidence,
    chromaProfile: avg.map((v) => Number(v.toFixed(3))),
  };
}

/**
 * Decode a validated public audio URL (or internal PCM Float32Array) to mono 22050Hz float samples using ffmpeg.
 */
async function decodeAudioStreamWithFfmpeg(audioUrl: string, maxDurationSec = 240): Promise<{
  pcm: Float32Array;
  sampleRate: number;
  decodedDurationSec: number;
} | null> {
  const safeMax = Math.min(260, Math.max(15, Math.round(maxDurationSec)));
  const args = [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-t",
    String(safeMax),
    "-i",
    audioUrl,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "22050",
    "-f",
    "f32le",
    "pipe:1",
  ];

  const { stdout } = await execFileAsync("ffmpeg", args, {
    encoding: "buffer",
    maxBuffer: 26 * 1024 * 1024, // 26 MB covers ~300s of mono f32le @ 22050Hz
    timeout: 14_000,
  });

  const buf = stdout as unknown as Buffer;
  if (!buf || buf.byteLength < 22050 * 4 * 4) return null; // Minimum ~4 seconds of audio

  const sampleCount = Math.floor(buf.byteLength / 4);
  const pcm = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    pcm[i] = buf.readFloatLE(i * 4);
  }
  return {
    pcm,
    sampleRate: 22050,
    decodedDurationSec: Number((sampleCount / 22050).toFixed(1)),
  };
}

async function tryExternalLibrosaWorker(
  payload: DJWorkerAnalysisPayload
): Promise<DJWorkerAnalysisResponse | null> {
  const workerBase = (process.env.AUDIO_ANALYSIS_WORKER_URL || "").trim();
  if (!workerBase) return null;
  try {
    const parsed = new URL(workerBase);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const endpoint = new URL("/analyze", parsed).toString();
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as DJWorkerAnalysisResponse;
  } catch {
    return null;
  }
}

function detectLiveRecording(song: Partial<DjCandidateSong>): boolean {
  const hay = `${song.title || ""} ${song.album || ""} ${song.genre || ""}`.toLowerCase();
  return Boolean(
    song.isLiveKirtan ||
      /\b(live|unplugged session|concert|mtv unplugged|satsang live|stage)\b/i.test(hay)
  );
}

/**
 * Analyze raw PCM audio buffer directly (usable both by ffmpeg pipeline and automated unit tests).
 */
export function analyzePcmAudioBuffer(params: {
  song: DjCandidateSong;
  pcm: Float32Array;
  sampleRate?: number;
  analysisSource?: string;
}): DJTrackAnalysis {
  const { song, pcm, sampleRate = 22050, analysisSource = "ffmpeg_pcm_mir" } = params;
  const decodedDur = Math.max(8, Math.round(pcm.length / sampleRate));
  const dur = song.playbackSource === "itunes_preview"
    ? Math.min(35, decodedDur)
    : Math.max(decodedDur, Math.round(song.duration || 0));
  const style = classifyTrackStyle(song);
  const isLive = detectLiveRecording(song);
  const isDevotional = style.styleCluster === "devotional_bhakti" || Boolean(song.deity);

  const frames = extractSpectralFrames(pcm, sampleRate);
  const energy = analyzeEnergyFromFrames(frames, decodedDur);
  const bpmRes = analyzeBpmFromAudio({
    fluxEnvelope: frames.fluxEnvelope,
    rmsEnvelope: frames.rmsEnvelope,
    lowPercussionRatio: frames.lowPercussionRatio,
    frameRateHz: frames.frameRateHz,
    metadataBpm: song.bpm ?? null,
  });
  const effectiveBpm = bpmRes.bpm ?? style.estimatedTempoBpm;
  const beats = trackBeatsAndPhrases({
    fluxEnvelope: frames.fluxEnvelope,
    rmsEnvelope: frames.rmsEnvelope,
    lowPercussionRatio: frames.lowPercussionRatio,
    frameRateHz: frames.frameRateHz,
    bpm: effectiveBpm,
    durationSec: decodedDur,
  });
  const keyRes = detectMusicalKeyFromChroma(frames.chromaFrames);

  const rawSegments = detectRawSegmentsFromAudio({
    frames,
    energy,
    beats,
    durationSec: decodedDur,
  });

  const classified = classifyBollywoodSections({
    rawSegments,
    durationSec: dur,
    styleCluster: style.styleCluster as StyleClusterId,
    percussionProfile: energy.percussionProfile,
    isLiveRecording: isLive,
    isDevotional,
    title: song.title,
  });

  const { bestEntryPointSec, bestExitPointSec } = deriveBestEntryExitFromSections(
    classified.sections,
    dur,
    style.styleCluster as StyleClusterId
  );

  return {
    trackId: song.id,
    title: song.title,
    artist: song.artist || song.singer || "Unknown Artist",
    durationSec: dur,
    analysisVersion: ANALYSIS_VERSION,
    analysisStatus: "ready",
    analysisProvenance: "verified_audio",
    bpm: bpmRes.bpm,
    bpmSource: bpmRes.bpmSource,
    bpmConfidence: bpmRes.bpmConfidence,
    estimatedTempoBpm: effectiveBpm,
    tempoStability: bpmRes.tempoStability,
    musicalKey: keyRes.musicalKey,
    camelotKey: keyRes.camelotKey,
    energyScore: energy.energyScore,
    danceabilityScore: energy.danceabilityScore,
    dynamicRangeScore: energy.dynamicRangeScore,
    percussionProfile: energy.percussionProfile,
    isLiveRecording: isLive,
    styleCluster: style.styleCluster as StyleClusterId,
    sections: classified.sections,
    bestHookStartSec: classified.bestHookStartSec,
    bestHookEndSec: classified.bestHookEndSec,
    bestEntryPointSec,
    bestExitPointSec,
    waveformPeaks: energy.waveformPeaks,
    vocalActivityCurve: energy.vocalActivityCurve,
    beatGridSec: beats.beatGridSec.slice(0, 120),
    phraseBoundariesSec: beats.phraseBoundariesSec.slice(0, 40),
    confidence: "verified_audio",
    overallConfidenceScore: classified.overallConfidenceScore,
    analysisSource,
    lyricLineCount: 0,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Full hybrid AudioAnalysisEngine:
 *  1) Legally accessible direct audio streams (Jamendo CC, licensed iTunes preview) -> optional librosa worker OR native ffmpeg PCM MIR.
 *  2) YouTube / non-direct tracks -> synced LRCLIB lyrics structural analysis (verified_lyrics) — never scrapes YouTube audio!
 *  3) Honest fallback -> metadata-estimated structure with explicit fallback status & lower confidence.
 */
export async function runHybridAudioAnalysis(
  song: DjCandidateSong,
  options: { fetchLyrics?: boolean; allowAudioDecode?: boolean } = {}
): Promise<DJTrackAnalysis> {
  const style = classifyTrackStyle(song);
  const isLive = detectLiveRecording(song);
  const isDevotional = style.styleCluster === "devotional_bhakti" || Boolean(song.deity);
  const isPreviewOnly =
    song.playbackType === "preview" || song.playbackSource === "itunes_preview" || Boolean(song.isPreviewOnly);
  const dur = Math.max(
    isPreviewOnly ? 30 : 45,
    Math.round(song.duration || (isPreviewOnly ? 30 : 210))
  );

  // Step 1: Attempt direct audio MIR ONLY for non-YouTube permitted streams
  const isDirectStreamEligible =
    options.allowAudioDecode !== false &&
    song.playbackSource !== "youtube_iframe" &&
    Boolean(song.audioUrl) &&
    (song.playbackSource === "jamendo_stream" ||
      song.playbackSource === "itunes_preview" ||
      song.provider === "jamendo" ||
      song.provider === "itunes");

  if (isDirectStreamEligible && song.audioUrl) {
    const safeUrl = await validatePermittedAudioStreamUrl(song.audioUrl);
    if (safeUrl) {
      // 1a. Optional external Python/librosa worker
      const workerRes = await tryExternalLibrosaWorker({
        trackId: song.id,
        audioUrl: safeUrl,
        title: song.title,
        artist: song.singer || song.artist,
        durationSec: dur,
      });

      if (workerRes && Array.isArray(workerRes.sections) && workerRes.sections.length > 0) {
        const mappedSections: DjSongSection[] = workerRes.sections.map((sec, idx) => ({
          id: `librosa-${idx}-${sec.type || "verse"}`,
          type: sec.type || "verse",
          label: sec.label || `Section ${idx + 1}`,
          startSec: Math.round(sec.startSec),
          endSec: Math.round(sec.endSec),
          energyScore: Math.round(sec.energyScore ?? style.energyScore),
          vocalDensity: Number((sec.vocalPresence ?? 0.5).toFixed(2)),
          vocalPresence: sec.vocalPresence ?? 0.5,
          verified: true,
          confidence: "verified_audio",
          confidenceScore: Math.round(sec.confidenceScore ?? 88),
        }));

        const { bestEntryPointSec, bestExitPointSec } = deriveBestEntryExitFromSections(
          mappedSections,
          dur,
          style.styleCluster as StyleClusterId
        );
        const hookSec =
          mappedSections.find((s) => s.type === "drop" || s.type === "chorus" || s.type === "hook") ||
          mappedSections[0];

        return {
          trackId: song.id,
          title: song.title,
          artist: song.artist || song.singer || "Unknown Artist",
          durationSec: dur,
          analysisVersion: ANALYSIS_VERSION,
          analysisStatus: "ready",
          analysisProvenance: "verified_audio",
          bpm: workerRes.bpm ?? null,
          bpmSource: workerRes.bpm ? "verified_audio" : "unknown",
          bpmConfidence: workerRes.bpmConfidence ?? (workerRes.bpm ? 88 : 0),
          estimatedTempoBpm: workerRes.bpm ?? style.estimatedTempoBpm,
          tempoStability: isLive ? "variable" : "steady",
          musicalKey: workerRes.musicalKey ?? null,
          camelotKey: workerRes.camelotKey ?? null,
          energyScore: Math.round(workerRes.energyScore ?? style.energyScore),
          danceabilityScore: Math.round(workerRes.danceabilityScore ?? style.danceabilityScore),
          dynamicRangeScore: 0.45,
          percussionProfile: isDevotional ? "acoustic_light" : "mixed",
          isLiveRecording: isLive,
          styleCluster: style.styleCluster as StyleClusterId,
          sections: mappedSections,
          bestHookStartSec: hookSec ? hookSec.startSec : bestEntryPointSec,
          bestHookEndSec: hookSec ? hookSec.endSec : bestExitPointSec,
          bestEntryPointSec,
          bestExitPointSec,
          waveformPeaks: workerRes.waveformPeaks || [],
          vocalActivityCurve: workerRes.vocalActivityCurve || [],
          beatGridSec: (workerRes.beatGridSec || []).slice(0, 120),
          phraseBoundariesSec: (workerRes.phraseBoundariesSec || []).slice(0, 40),
          confidence: "verified_audio",
          overallConfidenceScore: 89,
          analysisSource: workerRes.source || "python_librosa_worker",
          lyricLineCount: 0,
          updatedAt: new Date().toISOString(),
        };
      }

      // 1b. Native ffmpeg + TypeScript DSP pipeline
      try {
        const decoded = await decodeAudioStreamWithFfmpeg(safeUrl, isPreviewOnly ? 32 : 240);
        if (decoded) {
          return analyzePcmAudioBuffer({
            song,
            pcm: decoded.pcm,
            sampleRate: decoded.sampleRate,
            analysisSource: isPreviewOnly ? "ffmpeg_preview_mir" : "ffmpeg_full_mir",
          });
        }
      } catch {
        // Fall through cleanly to synced lyrics / metadata fallback
      }
    }
  }

  // Step 2: Synced LRCLIB lyrics structural analysis (legal, works seamlessly for YouTube IFrame full tracks)
  if (options.fetchLyrics !== false && !isPreviewOnly) {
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
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2400)),
      ]);

      if (lyrics && lyrics.isSynced && lyrics.lines.length >= 6) {
        const rawSegments = detectRawSegmentsFromLyrics({
          lines: lyrics.lines,
          title: song.title,
          durationSec: dur,
          baseEnergyScore: style.energyScore,
        });
        const classified = classifyBollywoodSections({
          rawSegments,
          durationSec: dur,
          styleCluster: style.styleCluster as StyleClusterId,
          percussionProfile:
            style.styleCluster === "punjabi_party" || style.styleCluster === "bollywood_dance"
              ? "tabla_dhol"
              : "mixed",
          isLiveRecording: isLive,
          isDevotional,
          title: song.title,
        });

        const { bestEntryPointSec, bestExitPointSec } = deriveBestEntryExitFromSections(
          classified.sections,
          dur,
          style.styleCluster as StyleClusterId
        );

        const bpmVal =
          typeof song.bpm === "number" && song.bpm > 40 && song.bpm < 230 ? Math.round(song.bpm) : null;
        const effectiveTempo = bpmVal ?? style.estimatedTempoBpm;
        const beatInterval = 60 / Math.max(50, effectiveTempo);
        const estimatedBeats: number[] = [];
        for (let t = 0; t <= Math.min(dur, 180) && estimatedBeats.length < 120; t += beatInterval * 2) {
          estimatedBeats.push(Number(t.toFixed(2)));
        }

        // Derive clean section-modulated envelope for UI visualization without claiming verified_audio
        const waveformPeaks = Array.from({ length: 72 }, (_, b) => {
          const secTime = (b / 72) * dur;
          const sec = classified.sections.find((s) => secTime >= s.startSec && secTime <= s.endSec);
          const base = sec ? sec.energyScore / 100 : style.energyScore / 100;
          const wave = Math.sin(b * 0.72) * 0.08 + Math.cos(b * 1.45) * 0.05;
          return Number(Math.max(0.14, Math.min(0.96, base * 0.85 + wave)).toFixed(3));
        });
        const vocalActivityCurve = Array.from({ length: 72 }, (_, b) => {
          const secTime = (b / 72) * dur;
          const sec = classified.sections.find((s) => secTime >= s.startSec && secTime <= s.endSec);
          return Number((sec?.vocalPresence ?? 0.5).toFixed(3));
        });

        return {
          trackId: song.id,
          title: song.title,
          artist: song.artist || song.singer || "Unknown Artist",
          durationSec: dur,
          analysisVersion: ANALYSIS_VERSION,
          analysisStatus: "ready",
          analysisProvenance: "verified_lyrics",
          bpm: bpmVal,
          bpmSource: bpmVal ? "metadata" : "estimated",
          bpmConfidence: bpmVal ? 72 : 54,
          estimatedTempoBpm: effectiveTempo,
          tempoStability: isLive ? "variable" : "steady",
          musicalKey: null,
          camelotKey: null,
          energyScore: style.energyScore,
          danceabilityScore: style.danceabilityScore,
          dynamicRangeScore: 0.44,
          percussionProfile:
            style.styleCluster === "punjabi_party" || style.styleCluster === "bollywood_dance"
              ? "tabla_dhol"
              : "mixed",
          isLiveRecording: isLive,
          styleCluster: style.styleCluster as StyleClusterId,
          sections: classified.sections,
          bestHookStartSec: classified.bestHookStartSec,
          bestHookEndSec: classified.bestHookEndSec,
          bestEntryPointSec,
          bestExitPointSec,
          waveformPeaks,
          vocalActivityCurve,
          beatGridSec: estimatedBeats,
          phraseBoundariesSec: classified.sections.map((s) => s.startSec),
          confidence: "verified_lyrics",
          overallConfidenceScore: classified.overallConfidenceScore,
          analysisSource: lyrics.source || "lrclib_synced_lyrics",
          lyricLineCount: lyrics.lines.length,
          updatedAt: new Date().toISOString(),
        };
      }
    } catch {
      // Fall through cleanly to metadata fallback
    }
  }

  // Step 3: Honest metadata-only fallback (never fabricates Antara/Mukhda timestamps!)
  const fallbackSections = buildUnverifiedFallbackSections(dur, style.energyScore);
  const bpmVal =
    typeof song.bpm === "number" && song.bpm > 40 && song.bpm < 230 ? Math.round(song.bpm) : null;
  const fallbackCore = fallbackSections[1] || fallbackSections[0];

  return {
    trackId: song.id,
    title: song.title,
    artist: song.artist || song.singer || "Unknown Artist",
    durationSec: dur,
    analysisVersion: ANALYSIS_VERSION,
    analysisStatus: "fallback",
    analysisProvenance: "metadata_estimated",
    bpm: bpmVal,
    bpmSource: bpmVal ? "metadata" : "estimated",
    bpmConfidence: bpmVal ? 65 : 38,
    estimatedTempoBpm: bpmVal ?? style.estimatedTempoBpm,
    tempoStability: isLive ? "variable" : "steady",
    musicalKey: null,
    camelotKey: null,
    energyScore: style.energyScore,
    danceabilityScore: style.danceabilityScore,
    dynamicRangeScore: 0.4,
    percussionProfile: isDevotional ? "acoustic_light" : "mixed",
    isLiveRecording: isLive,
    styleCluster: style.styleCluster as StyleClusterId,
    sections: fallbackSections,
    bestHookStartSec: fallbackCore?.startSec ?? 0,
    bestHookEndSec: fallbackCore?.endSec ?? Math.min(dur, 75),
    bestEntryPointSec: 0,
    bestExitPointSec: Math.max(20, dur - 4),
    waveformPeaks: Array.from({ length: 72 }, (_, i) =>
      Number(
        Math.max(
          0.16,
          Math.min(0.88, (style.energyScore / 100) * 0.72 + Math.sin(i * 0.65) * 0.1)
        ).toFixed(3)
      )
    ),
    vocalActivityCurve: Array(72).fill(0.5),
    beatGridSec: [],
    phraseBoundariesSec: [],
    confidence: "estimated_unverified",
    overallConfidenceScore: 34,
    analysisSource: isPreviewOnly ? "preview_metadata_fallback" : "metadata_fallback",
    lyricLineCount: 0,
    updatedAt: new Date().toISOString(),
  };
}
