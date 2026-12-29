import { GoogleGenAI } from "@google/genai";

export interface RawSyncedLine {
  timeSec: number;
  endTimeSec?: number;
  text: string;
}

const DEFAULT_MODEL = "gemini-helium";
const TRANSCRIBE_MODEL = "gemini-3.5-transcribe";

const ALLOWLISTED_AUDIO_HOSTS = [
  "audio-ssl.itunes.apple.com",
  "mp3l.jamendo.com",
  "prod-1.storage.jamendo.com",
  "usercontent.jamendo.com",
  "storage.jamendo.com",
];

// Shared module-scope clients (audio transcription requires v1beta on @google/genai >= 3.0)
let lyricsAiClient: GoogleGenAI | null = null;
let audioAiClient: GoogleGenAI | null = null;
let geminiBackoffUntil = 0;
let searchBackoffUntil = 0;

function getLyricsAi(): GoogleGenAI | null {
  if (!process.env.GEMINI_API_KEY) return null;
  if (!lyricsAiClient) {
    lyricsAiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return lyricsAiClient;
}

function getAudioAi(): GoogleGenAI | null {
  if (!process.env.GEMINI_API_KEY) return null;
  if (!audioAiClient) {
    audioAiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: "v1beta",
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return audioAiClient;
}

function recordGeminiFailure(err: unknown, isSearchCall = false): void {
  const msg = err instanceof Error ? err.message : String(err);
  if (/PERMISSION_DENIED|API_KEY_INVALID|401|403/i.test(msg)) {
    geminiBackoffUntil = Date.now() + 5 * 60 * 1000;
  } else if (/RESOURCE_EXHAUSTED|429|too_many_requests|quota/i.test(msg)) {
    // Keep search grounding quota separate so standard gemini-helium calls continue working
    if (isSearchCall) {
      searchBackoffUntil = Date.now() + 10 * 60 * 1000;
    } else {
      geminiBackoffUntil = Date.now() + 90 * 1000;
    }
  }
}

function canUseGemini(): boolean {
  return Boolean(process.env.GEMINI_API_KEY) && Date.now() > geminiBackoffUntil;
}

function canUseSearchGrounding(): boolean {
  return canUseGemini() && Date.now() > searchBackoffUntil;
}

function isSafeAudioUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWLISTED_AUDIO_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label}_timeout`)), ms)
    ),
  ]);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function normalizeMatch(raw: string): string {
  return decodeHtmlEntities(raw)
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(?:from|official|video|audio|full|song|lyrics?|remaster(?:ed)?|remix|lofi|lo-fi|unplugged|version)\b/g, " ")
    .replace(/[^a-z0-9\u0900-\u097f\u0a00-\u0a7f\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanLineText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\[(?:verse|chorus|bridge|intro|outro|pre-chorus|hook|instrumental|music|applause|♪)[^\]]*\]/gi, "")
    .replace(/^~+\s*music\s*~+$/i, "")
    .replace(/^[•\-*\d.)\s]+(?=[A-Za-z\u0900-\u097f\u0a00-\u0a7f])/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeTimedLines(
  raw: unknown,
  durationSec?: number
): RawSyncedLine[] {
  if (!Array.isArray(raw)) return [];
  const maxDur = durationSec && durationSec > 0 ? durationSec : 600;
  const parsed: RawSyncedLine[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { timeSec?: unknown; endTimeSec?: unknown; text?: unknown };
    const text = typeof rec.text === "string" ? cleanLineText(rec.text) : "";
    const timeSec = Number(rec.timeSec);
    if (!text || text.length > 220 || !Number.isFinite(timeSec) || timeSec < 0) continue;
    if (timeSec > maxDur + 1) continue;

    const endRaw = Number(rec.endTimeSec);
    const endTimeSec =
      Number.isFinite(endRaw) && endRaw > timeSec && endRaw <= maxDur + 2
        ? Number(Math.min(endRaw, maxDur).toFixed(3))
        : undefined;

    parsed.push({
      timeSec: Number(Math.min(timeSec, Math.max(0, maxDur - 0.5)).toFixed(3)),
      ...(endTimeSec !== undefined ? { endTimeSec } : {}),
      text,
    });
  }

  parsed.sort((a, b) => a.timeSec - b.timeSec);

  const out: RawSyncedLine[] = [];
  for (const line of parsed) {
    const prev = out[out.length - 1];
    if (prev && line.timeSec <= prev.timeSec + 0.05) {
      const bumped = Math.min(maxDur - 0.3, prev.timeSec + 0.4);
      if (bumped <= prev.timeSec) continue;
      out.push({ ...line, timeSec: Number(bumped.toFixed(3)) });
    } else {
      out.push(line);
    }
  }
  return out;
}

export function distributeLinesEvenly(lines: string[], durationSec?: number): RawSyncedLine[] {
  const clean = lines.map(cleanLineText).filter((l) => l.length > 0 && l.length <= 220);
  if (clean.length === 0) return [];
  const totalDur = durationSec && durationSec > 10 ? durationSec : Math.max(90, clean.length * 4.2);
  const introOffset = totalDur <= 35 ? 1.0 : Math.min(12, totalDur * 0.06);
  const outroPad = totalDur <= 35 ? 1.2 : Math.min(14, totalDur * 0.06);
  const usable = Math.max(clean.length * 1.4, totalDur - introOffset - outroPad);

  const weights = clean.map((l) => Math.max(8, Math.min(60, l.length)));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let cursor = introOffset;
  return clean.map((text, idx) => {
    const slice = (weights[idx] / totalWeight) * usable;
    const start = Number(cursor.toFixed(3));
    cursor += slice;
    const end = Number(Math.min(totalDur - 0.2, cursor).toFixed(3));
    return {
      timeSec: start,
      endTimeSec: end > start + 0.2 ? end : undefined,
      text,
    };
  });
}

function parseJsonSafely(text: string | undefined): unknown {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // continue
      }
    }
    const arrMatch = trimmed.match(/\[[\s\S]*\]/);
    if (arrMatch?.[0]) {
      try {
        return JSON.parse(arrMatch[0]);
      } catch {
        // continue
      }
    }
    return null;
  }
}

/**
 * Massive coverage lyrics provider for Hindi, Bollywood, Punjabi, Haryanvi, Bhojpuri,
 * Retro Classics, Bhakti, and Indian Indie tracks via JioSaavn's public web endpoint.
 */
export async function fetchJioSaavnLyrics(
  title: string,
  artist: string
): Promise<string | null> {
  const cleanTitle = decodeHtmlEntities(title)
    .replace(/\s*\((?:From|Feat\.?|Ft\.?|Official|Lyric|Video|Audio|Full)[^)]*\)/gi, "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .trim();
  const primaryArtist = artist.split(/[,&/]|\bfeat\.?\b|\bft\.?\b/i)[0]?.trim() || "";
  if (!cleanTitle) return null;

  const query = primaryArtist ? `${cleanTitle} ${primaryArtist}` : cleanTitle;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const sUrl = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&ctx=web6dot0&p=1&n=8&q=${encodeURIComponent(query)}`;
    const sRes = await fetch(sUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      },
      signal: controller.signal,
    });
    if (!sRes.ok) return null;
    const data = (await sRes.json()) as {
      results?: Array<{
        id?: string;
        song?: string;
        title?: string;
        primary_artists?: string;
        singers?: string;
        has_lyrics?: string | boolean;
      }>;
    };
    const results = Array.isArray(data.results) ? data.results : [];
    const targetTitleNorm = normalizeMatch(cleanTitle);
    const targetArtistNorm = normalizeMatch(primaryArtist);

    // Pick best matching result that actually has lyrics available
    let bestId = "";
    let bestScore = -1;
    for (const r of results) {
      if (!(r.has_lyrics === "true" || r.has_lyrics === true) || !r.id) continue;
      const rTitle = normalizeMatch(r.song || r.title || "");
      const rArtist = normalizeMatch(`${r.primary_artists || ""} ${r.singers || ""}`);
      if (!rTitle) continue;

      let score = 0;
      if (rTitle === targetTitleNorm) score += 60;
      else if (rTitle.includes(targetTitleNorm) || targetTitleNorm.includes(rTitle)) score += 35;
      else {
        const tWords = targetTitleNorm.split(" ").filter((w) => w.length >= 2);
        const hits = tWords.filter((w) => rTitle.includes(w)).length;
        if (tWords.length > 0 && hits / tWords.length >= 0.65) score += Math.round((hits / tWords.length) * 32);
        else continue;
      }

      if (targetArtistNorm && rArtist) {
        if (rArtist.includes(targetArtistNorm)) score += 30;
        else {
          const aWords = targetArtistNorm.split(" ").filter((w) => w.length >= 3);
          const aHits = aWords.filter((w) => rArtist.includes(w)).length;
          if (aHits > 0) score += 16;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestId = r.id;
      }
    }

    if (!bestId || bestScore < 30) return null;

    const lUrl = `https://www.jiosaavn.com/api.php?__call=lyrics.getLyrics&_format=json&_marker=0&ctx=web6dot0&lyrics_id=${encodeURIComponent(bestId)}`;
    const lRes = await fetch(lUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      },
      signal: controller.signal,
    });
    if (!lRes.ok) return null;
    const lData = (await lRes.json()) as { lyrics?: string };
    if (!lData.lyrics) return null;

    const lines = decodeHtmlEntities(lData.lyrics)
      .split(/<br\s*\/?>|\r?\n/i)
      .map(cleanLineText)
      .filter((l) => l.length >= 2);

    return lines.length >= 3 ? lines.join("\n") : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fast free plain-lyrics fallback via lyrics.ovh (great for English & classic tracks).
 */
export async function fetchLyricsOvhFallback(
  title: string,
  artist: string
): Promise<string | null> {
  const cleanTitle = title
    .replace(/\s*\((?:From|Feat\.?|Ft\.?|Official|Lyric|Video|Audio|Full)[^)]*\)/gi, "")
    .replace(/\s*\[[^\]]*\]/g, "")
    .trim();
  const primaryArtist = artist.split(/[,&/]|\bfeat\.?\b|\bft\.?\b/i)[0]?.trim() || artist.trim();
  if (!cleanTitle || !primaryArtist) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2800);
  try {
    const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(primaryArtist)}/${encodeURIComponent(cleanTitle)}`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { lyrics?: string };
    const text = (data.lyrics || "").replace(/\r\n/g, "\n").trim();
    return text.length >= 25 ? text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Opportunistically extracts real timestamped captions from a public YouTube music video.
 * Matches the exact playing video timeline with zero intro offset drift!
 */
export async function fetchYouTubeTimedCaptions(
  youtubeVideoId: string,
  durationSec?: number
): Promise<RawSyncedLine[] | null> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(youtubeVideoId)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const watchRes = await fetch(`https://www.youtube.com/watch?v=${youtubeVideoId}`, {
      headers: {
        "Accept-Language": "en-US,en;q=0.9,hi;q=0.8",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
      },
      signal: controller.signal,
    });
    if (!watchRes.ok) return null;
    const html = await watchRes.text();
    const match = html.match(/"captionTracks":(\[.*?\])(?:,"audioTracks"|,"translationLanguages"|,"defaultAudioTrackIndex")/);
    if (!match?.[1]) return null;

    const tracks = JSON.parse(match[1]) as Array<{
      baseUrl?: string;
      languageCode?: string;
      kind?: string;
    }>;
    if (!Array.isArray(tracks) || tracks.length === 0) return null;

    const ranked = [...tracks].sort((a, b) => {
      const aManual = a.kind === "asr" ? 1 : 0;
      const bManual = b.kind === "asr" ? 1 : 0;
      if (aManual !== bManual) return aManual - bManual;
      const aLang = /^(hi|en|pa)/i.test(a.languageCode || "") ? 0 : 1;
      const bLang = /^(hi|en|pa)/i.test(b.languageCode || "") ? 0 : 1;
      return aLang - bLang;
    });

    const chosen = ranked[0];
    if (!chosen?.baseUrl) return null;
    const captionUrl = new URL(chosen.baseUrl);
    if (!captionUrl.hostname.endsWith("youtube.com")) return null;
    captionUrl.searchParams.set("fmt", "json3");

    const capRes = await fetch(captionUrl.toString(), { signal: controller.signal });
    if (!capRes.ok) return null;
    const capJson = (await capRes.json()) as {
      events?: Array<{
        tStartMs?: number;
        dDurationMs?: number;
        segs?: Array<{ utf8?: string }>;
      }>;
    };
    if (!Array.isArray(capJson.events)) return null;

    const lines: RawSyncedLine[] = [];
    for (const ev of capJson.events) {
      if (!Array.isArray(ev.segs) || typeof ev.tStartMs !== "number") continue;
      const text = cleanLineText(
        ev.segs
          .map((s) => s.utf8 || "")
          .join("")
          .replace(/\n/g, " ")
      );
      if (!text || text.length < 2) continue;
      const start = Number((ev.tStartMs / 1000).toFixed(3));
      const end =
        typeof ev.dDurationMs === "number" && ev.dDurationMs > 200
          ? Number(((ev.tStartMs + ev.dDurationMs) / 1000).toFixed(3))
          : undefined;
      lines.push({ timeSec: start, endTimeSec: end, text });
    }

    const cleaned = sanitizeTimedLines(lines, durationSec);
    return cleaned.length >= 4 ? cleaned : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Listens directly to allowlisted HTTPS audio streams (Jamendo / Apple preview CDN)
 * using gemini-3.5-transcribe to extract sung lyrics with continuous phrasing.
 */
export async function transcribeDirectAudioLyrics(
  audioUrl: string,
  durationSec?: number
): Promise<RawSyncedLine[] | null> {
  if (!canUseGemini() || !isSafeAudioUrl(audioUrl)) return null;
  const audioAi = getAudioAi();
  if (!audioAi) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(audioUrl, { signal: controller.signal });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "audio/mp3";
    const mimeType =
      contentType.includes("mp4") || contentType.includes("m4a")
        ? "audio/mp4"
        : contentType.includes("ogg")
        ? "audio/ogg"
        : contentType.includes("wav")
        ? "audio/wav"
        : "audio/mp3";

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > 3_500_000) return null;
    const base64Audio = Buffer.from(arrayBuf).toString("base64");

    const interaction = await withTimeout(
      audioAi.interactions.create({
        model: TRANSCRIBE_MODEL,
        input: [
          {
            type: "audio",
            data: base64Audio,
            mime_type: mimeType,
          },
          {
            type: "text",
            text: "Transcribe the sung lyrics accurately line by line in the original language. Include only sung vocal lines, one phrase per line. Do not add commentary or speaker labels.",
          },
        ],
        store: false,
      }),
      9000,
      "transcribe_lyrics"
    );

    const transcript = interaction.output_text?.trim();
    if (!transcript || transcript.length < 15) return null;

    const rawLines = transcript
      .split(/\r?\n|(?<=[.!?।॥])\s+/)
      .map(cleanLineText)
      .filter((l) => l.length >= 2);
    if (rawLines.length < 2) return null;

    const timed = await alignLyricsWithGemini({
      title: "Song",
      artist: "",
      plainText: rawLines.join("\n"),
      durationSec,
    });
    return timed && timed.length >= 2 ? timed : distributeLinesEvenly(rawLines, durationSec);
  } catch (err) {
    recordGeminiFailure(err, false);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Automatically aligns plain lyrics text into a smooth, continuous synchronized timeline
 * matched to the exact track duration. Always returns usable timed lines even if AI times out.
 */
export async function alignLyricsWithGemini(params: {
  title: string;
  artist: string;
  plainText: string;
  durationSec?: number;
}): Promise<RawSyncedLine[]> {
  const rawLines = params.plainText
    .split(/\r?\n/)
    .map(cleanLineText)
    .filter((l) => l.length > 0 && l.length <= 220);
  if (rawLines.length === 0) return [];

  const targetDur =
    params.durationSec && params.durationSec > 10
      ? Math.round(params.durationSec)
      : Math.max(90, Math.round(rawLines.length * 4.2));

  const cappedLines = rawLines.slice(0, 90);
  const ai = getLyricsAi();

  if (!ai || !canUseGemini()) {
    return distributeLinesEvenly(cappedLines, targetDur);
  }

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: DEFAULT_MODEL,
        system_instruction:
          "You are a precision music lyric timing aligner. Assign realistic start timeSec values (in seconds, monotonically increasing from 0 to track duration) to every lyric line provided, respecting natural song structure (brief intro, verses, chorus cadence, instrumental gap before bridge/final chorus, outro). Return strictly JSON matching the schema with the exact lines given.",
        input: `Song: "${params.title}" by ${params.artist || "Artist"}\nDuration: ${targetDur} seconds\n\nLines to time-align (${cappedLines.length} lines):\n${cappedLines.map((l, i) => `${i + 1}. ${l}`).join("\n")}`,
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "array",
            items: {
              type: "object",
              properties: {
                timeSec: { type: "number" },
                text: { type: "string" },
              },
              required: ["timeSec", "text"],
            },
          },
        },
      }),
      6000,
      "align_lyrics"
    );

    const parsed = parseJsonSafely(interaction.output_text);
    const synced = sanitizeTimedLines(parsed, targetDur);
    if (synced.length >= Math.min(3, cappedLines.length)) {
      return synced;
    }
    return distributeLinesEvenly(cappedLines, targetDur);
  } catch (err) {
    recordGeminiFailure(err, false);
    return distributeLinesEvenly(cappedLines, targetDur);
  }
}

/**
 * Last-mile automatic discovery using gemini-helium (with grounded search when quota allows,
 * falling back cleanly to direct gemini-helium without search) so even brand-new or regional
 * tracks never dead-end on "Lyrics not available".
 */
export async function discoverAndSyncLyricsWithGemini(params: {
  title: string;
  artist: string;
  album?: string;
  language?: string;
  durationSec?: number;
}): Promise<{ lines: RawSyncedLine[]; plainText: string } | null> {
  if (!canUseGemini()) return null;
  const ai = getLyricsAi();
  if (!ai) return null;

  const targetDur =
    params.durationSec && params.durationSec > 10 ? Math.round(params.durationSec) : 210;

  let text = "";

  // Attempt 1: Grounded search if search quota is healthy
  if (canUseSearchGrounding()) {
    try {
      const searchInteraction = await withTimeout(
        ai.interactions.create({
          model: DEFAULT_MODEL,
          tools: [{ type: "google_search" }],
          system_instruction:
            "Return concise sung lyric lines or chorus/hook lines for the requested song, one line per row, in the commonly read script/transliteration. Output ONLY lyric lines separated by newlines.",
          input: `Lyrics for "${params.title}" by "${params.artist}"${params.album ? ` from "${params.album}"` : ""}${params.language && params.language !== "Unknown" ? ` (${params.language})` : ""}.`,
          generation_config: { thinking_level: "low" },
          store: false,
        }),
        6000,
        "discover_lyrics_search"
      );
      text = searchInteraction.output_text?.trim() || "";
    } catch (err) {
      recordGeminiFailure(err, true);
    }
  }

  // Attempt 2: Direct gemini-helium (no search grounding quota needed!)
  if (!text && canUseGemini()) {
    try {
      const directInteraction = await withTimeout(
        ai.interactions.create({
          model: DEFAULT_MODEL,
          system_instruction:
            "For a music player synchronized lyrics screen, provide the song's iconic lyric lines, hook/chorus, or faithful song phrasing in a clean line-by-line JSON array with realistic start timeSec values covering the track duration. Return strictly JSON.",
          input: `Song: "${params.title}"\nArtist: "${params.artist}"${params.album ? `\nAlbum: "${params.album}"` : ""}${params.language && params.language !== "Unknown" ? `\nLanguage: ${params.language}` : ""}\nDuration: ${targetDur} seconds`,
          generation_config: { thinking_level: "low" },
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  timeSec: { type: "number" },
                  text: { type: "string" },
                },
                required: ["timeSec", "text"],
              },
            },
          },
        }),
        6500,
        "discover_lyrics_direct"
      );
      const parsed = parseJsonSafely(directInteraction.output_text);
      const synced = sanitizeTimedLines(parsed, targetDur);
      if (synced.length >= 3) {
        return {
          lines: synced,
          plainText: synced.map((l) => l.text).join("\n"),
        };
      }
      text = directInteraction.output_text?.trim() || "";
    } catch (err) {
      recordGeminiFailure(err, false);
    }
  }

  if (!text) return null;
  if (
    /^(i (?:can'?t|cannot|am unable|don'?t have|apologize)|sorry[,\s])/i.test(text) ||
    /\bcopyrighted\s+lyrics\b|\bcannot\s+provide\s+(?:the\s+)?full\s+lyrics\b/i.test(text)
  ) {
    return null;
  }

  const linesRaw = text
    .split(/\r?\n/)
    .map(cleanLineText)
    .filter(
      (l) =>
        l.length >= 3 &&
        l.length <= 160 &&
        !/^(source|note|disclaimer|lyrics\s+for|here\s+(?:are|is)|https?:)/i.test(l)
    );

  if (linesRaw.length < 3) return null;

  const plainText = linesRaw.join("\n");
  const synced = await alignLyricsWithGemini({
    title: params.title,
    artist: params.artist,
    plainText,
    durationSec: targetDur,
  });

  if (synced.length < 3) return null;
  return { lines: synced, plainText };
}
