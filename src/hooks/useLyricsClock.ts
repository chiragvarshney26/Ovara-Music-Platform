import { useEffect, useRef, useState } from "react";
import type { PlaybackClockEvent } from "../context/AudioPlayerContext";

interface UseLyricsClockOptions {
  enabled: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  trackId: string;
  getExactTime: () => number;
  subscribePlaybackClock: (listener: (ev: PlaybackClockEvent) => void) => () => void;
  fallbackTime: number;
}

/**
 * Authoritative playback clock scoped strictly to the Lyrics view.
 *
 * Audio playback (`audioElement.currentTime` / YouTube IFrame `getCurrentTime()`)
 * is the SINGLE source of truth. Lyrics NEVER advance on independent timers:
 * - Responds synchronously to timeupdate, seeking, seeked, play, pause,
 *   waiting, playing, ended, ratechange, and trackchange events.
 * - Runs rAF only while actively playing and not buffering/seeking.
 * - Freezes immediately when paused, buffering (waiting), seeking, or ended.
 */
export function useLyricsClock({
  enabled,
  isPlaying,
  isBuffering,
  trackId,
  getExactTime,
  subscribePlaybackClock,
  fallbackTime,
}: UseLyricsClockOptions): number {
  const [liveTime, setLiveTime] = useState<number>(() => {
    const t = getExactTime();
    return Number.isFinite(t) && t >= 0 ? t : fallbackTime;
  });
  const frozenRef = useRef(false);
  const fallbackTimeRef = useRef(fallbackTime);
  fallbackTimeRef.current = fallbackTime;

  // Immediately snap to authoritative playback time when track, play state, or buffering state changes
  useEffect(() => {
    frozenRef.current = !isPlaying || isBuffering;
    const t = getExactTime();
    setLiveTime(Number.isFinite(t) && t >= 0 ? t : fallbackTimeRef.current);
  }, [trackId, isPlaying, isBuffering, getExactTime]);

  // Synchronous subscription to ALL real media events (zero React re-renders on FullScreenPlayer)
  useEffect(() => {
    if (!enabled) return;

    return subscribePlaybackClock((ev) => {
      if (
        ev.type === "pause" ||
        ev.type === "waiting" ||
        ev.type === "ended" ||
        ev.type === "seeking"
      ) {
        frozenRef.current = true;
      } else if (ev.type === "playing" || ev.type === "play") {
        frozenRef.current = false;
      } else if (ev.type === "seeked") {
        frozenRef.current = !ev.isPlaying || ev.isBuffering;
      }

      if (Number.isFinite(ev.currentTime) && ev.currentTime >= 0) {
        setLiveTime(ev.currentTime);
      }
    });
  }, [enabled, subscribePlaybackClock]);

  // Smooth rAF read loop STRICTLY while enabled, playing, and not buffering/paused/seeking
  useEffect(() => {
    if (!enabled || !isPlaying || isBuffering) return;

    let rafId = 0;

    const tick = () => {
      if (!frozenRef.current) {
        const next = getExactTime();
        if (Number.isFinite(next) && next >= 0) {
          setLiveTime((prev) => (Math.abs(next - prev) >= 0.004 ? next : prev));
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [enabled, isPlaying, isBuffering, getExactTime, trackId]);

  return liveTime;
}
