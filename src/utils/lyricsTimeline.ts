import type { SyncedLyricLine, SyncedLyricWord } from "../types/music";

export interface TimelinePosition {
  /** Currently active lyric event index, or -1 during intro / explicit instrumental break */
  activeIndex: number;
  /** Index of the most recent lyric event whose start time <= currentTime (-1 before first line) */
  lastPassedIndex: number;
}

export interface LineRevealState {
  mode: "word" | "line";
  isBefore: boolean;
  isComplete: boolean;
  /** Linear 0..1 progress across the full line (only used in line-sync mode) */
  lineProgress: number;
  /** Per-word 0..1 progress array aligned with line.words (only used in word-sync mode) */
  wordProgress: number[];
  activeWordIndex: number;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/**
 * Pure O(log n) lookup over an ordered, non-deduplicated lyric timeline.
 * Zero artificial offset: strictly driven by authoritative audio currentTime.
 *
 * Repeated chorus/hook occurrences are distinct events at their own timestamps,
 * so seeking to a later occurrence ALWAYS resolves to that exact later index.
 */
export function findTimelinePosition(
  lines: ReadonlyArray<SyncedLyricLine>,
  currentTime: number
): TimelinePosition {
  const n = lines.length;
  if (n === 0 || !Number.isFinite(currentTime)) {
    return { activeIndex: -1, lastPassedIndex: -1 };
  }

  // Before the very first lyric line (instrumental intro)
  if (currentTime < lines[0].timeSec) {
    return { activeIndex: -1, lastPassedIndex: -1 };
  }

  // Binary search for rightmost index where lines[idx].timeSec <= currentTime
  let lo = 0;
  let hi = n - 1;
  let candidate = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeSec <= currentTime) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const line = lines[candidate];
  // Respect explicit endTimeSec (e.g., blank LRC timestamp marking an instrumental break)
  if (
    typeof line.endTimeSec === "number" &&
    Number.isFinite(line.endTimeSec) &&
    line.endTimeSec > line.timeSec &&
    currentTime > line.endTimeSec
  ) {
    return { activeIndex: -1, lastPassedIndex: candidate };
  }

  return { activeIndex: candidate, lastPassedIndex: candidate };
}

/**
 * Returns the effective end time for a lyric event without inventing arbitrary caps.
 */
export function getLineEndTimeSec(
  lines: ReadonlyArray<SyncedLyricLine>,
  index: number,
  trackDurationSec = 0
): number {
  const line = lines[index];
  if (!line) return 0;

  if (
    typeof line.endTimeSec === "number" &&
    Number.isFinite(line.endTimeSec) &&
    line.endTimeSec > line.timeSec
  ) {
    return line.endTimeSec;
  }

  const next = lines[index + 1];
  if (next && Number.isFinite(next.timeSec) && next.timeSec > line.timeSec) {
    return next.timeSec;
  }

  const words = line.words;
  if (Array.isArray(words) && words.length > 0) {
    const last = words[words.length - 1];
    if (typeof last.endTimeSec === "number" && last.endTimeSec > line.timeSec) {
      return last.endTimeSec;
    }
  }

  if (Number.isFinite(trackDurationSec) && trackDurationSec > line.timeSec) {
    return trackDurationSec;
  }

  return line.timeSec + 4;
}

/**
 * Computes exact highlight/character-reveal progress strictly from playback timestamps.
 * Never advances on an independent timer, never applies artificial speed multipliers.
 */
export function computeLineRevealState(
  line: SyncedLyricLine,
  lineEndSec: number,
  currentTime: number
): LineRevealState {
  const words: SyncedLyricWord[] | undefined =
    Array.isArray(line.words) && line.words.length >= 2 ? line.words : undefined;

  if (words) {
    const wordProgress = new Array<number>(words.length);
    let activeWordIndex = -1;
    let allDone = true;
    let allBefore = true;

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const wStart = w.timeSec;
      const nextWordStart =
        i + 1 < words.length && words[i + 1].timeSec > wStart
          ? words[i + 1].timeSec
          : undefined;
      const wEnd =
        typeof w.endTimeSec === "number" && w.endTimeSec > wStart
          ? w.endTimeSec
          : nextWordStart !== undefined
          ? nextWordStart
          : Math.max(wStart + 0.25, lineEndSec);

      const span = Math.max(0.05, wEnd - wStart);
      const p = clamp01((currentTime - wStart) / span);
      wordProgress[i] = p;
      if (p < 1) allDone = false;
      if (p > 0) allBefore = false;
      if (currentTime >= wStart && (activeWordIndex === -1 || i > activeWordIndex)) {
        activeWordIndex = i;
      }
    }

    return {
      mode: "word",
      isBefore: allBefore,
      isComplete: allDone,
      lineProgress: allDone ? 1 : allBefore ? 0 : (activeWordIndex + 1) / words.length,
      wordProgress,
      activeWordIndex,
    };
  }

  const effectiveEnd = lineEndSec > line.timeSec ? lineEndSec : line.timeSec + 0.5;
  const span = Math.max(0.1, effectiveEnd - line.timeSec);
  const lineProgress = clamp01((currentTime - line.timeSec) / span);

  return {
    mode: "line",
    isBefore: currentTime < line.timeSec,
    isComplete: lineProgress >= 1,
    lineProgress,
    wordProgress: [],
    activeWordIndex: -1,
  };
}
