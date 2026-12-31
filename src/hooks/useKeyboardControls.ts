import { useEffect } from "react";
import { useAudioPlayer } from "../context/AudioPlayerContext";

export function useKeyboardControls() {
  const {
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    getPlaybackTime,
    volume,
    setVolume,
    toggleMute,
    isFullScreenOpen,
    setFullScreenOpen,
    isQueueOpen,
    setQueueOpen,
  } = useAudioPlayer();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === "Escape") {
        if (isQueueOpen) {
          setQueueOpen(false);
          return;
        }
        if (isFullScreenOpen) {
          setFullScreenOpen(false);
          return;
        }
      } else if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowRight" && (e.metaKey || e.ctrlKey || e.shiftKey)) {
        e.preventDefault();
        nextTrack(true);
      } else if (e.code === "ArrowLeft" && (e.metaKey || e.ctrlKey || e.shiftKey)) {
        e.preventDefault();
        prevTrack(true);
      } else if (e.code === "ArrowRight") {
        const { currentTime, duration } = getPlaybackTime();
        if (duration > 0) {
          e.preventDefault();
          seek(Math.min(duration, currentTime + 5));
        }
      } else if (e.code === "ArrowLeft") {
        const { currentTime, duration } = getPlaybackTime();
        if (duration > 0) {
          e.preventDefault();
          seek(Math.max(0, currentTime - 5));
        }
      } else if (e.key.toLowerCase() === "m") {
        toggleMute();
      } else if (e.code === "ArrowUp" && (e.shiftKey || isFullScreenOpen)) {
        e.preventDefault();
        setVolume(Math.min(1, Number((volume + 0.05).toFixed(2))));
      } else if (e.code === "ArrowDown" && (e.shiftKey || isFullScreenOpen)) {
        e.preventDefault();
        setVolume(Math.max(0, Number((volume - 0.05).toFixed(2))));
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    getPlaybackTime,
    volume,
    setVolume,
    toggleMute,
    isFullScreenOpen,
    setFullScreenOpen,
    isQueueOpen,
    setQueueOpen,
  ]);
}
