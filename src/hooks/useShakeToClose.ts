import { useEffect, useRef } from "react";
import type { ShakeSensitivity } from "../types/music";
import {
  createShakeAnalyzer,
  getSavedMotionPermission,
  isDeviceMotionSupported,
  isSecureMotionContext,
  requiresDeviceMotionPermission,
  type ShakeDetectorConfig,
} from "../utils/shakeDetector";

export interface UseShakeToCloseOptions {
  /** User setting toggle: Settings -> Playback -> Shake to Close Player */
  enabled: boolean;
  /** Motion detection must ONLY run while full-screen player is open */
  isPlayerOpen: boolean;
  /** Optional sensitivity preset ("gentle" | "balanced" | "firm") */
  sensitivity?: ShakeSensitivity;
  /** Optional explicit overrides for threshold / debounce / cooldown */
  configOverrides?: Partial<ShakeDetectorConfig>;
  /** Dismiss callback that closes only the player UI */
  onShakeClose: () => void;
}

/**
 * Attaches a leak-free `devicemotion` listener strictly while the full-screen
 * player is open AND Shake to Close Player is enabled. Never prompts for
 * permissions automatically and never interrupts audio playback.
 */
export function useShakeToClose({
  enabled,
  isPlayerOpen,
  sensitivity = "balanced",
  configOverrides,
  onShakeClose,
}: UseShakeToCloseOptions): void {
  const onShakeCloseRef = useRef(onShakeClose);
  onShakeCloseRef.current = onShakeClose;

  const threshold = configOverrides?.threshold;
  const debounceMs = configOverrides?.debounceMs;
  const windowMs = configOverrides?.windowMs;
  const hitCountRequired = configOverrides?.hitCountRequired;
  const cooldownMs = configOverrides?.cooldownMs;
  const warmupMs = configOverrides?.warmupMs;

  useEffect(() => {
    if (!enabled || !isPlayerOpen) return;
    if (typeof window === "undefined") return;
    if (!isDeviceMotionSupported() || !isSecureMotionContext()) return;

    // On iOS Safari, respect denied status without prompting or spinning listeners.
    if (requiresDeviceMotionPermission() && getSavedMotionPermission() === "denied") {
      return;
    }

    const analyzer = createShakeAnalyzer({
      sensitivity,
      threshold,
      debounceMs,
      windowMs,
      hitCountRequired,
      cooldownMs,
      warmupMs,
    });

    const handleDeviceMotion = (event: DeviceMotionEvent) => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      const result = analyzer.processEvent(event);
      if (result.triggered) {
        onShakeCloseRef.current();
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        analyzer.reset();
      }
    };

    window.addEventListener("devicemotion", handleDeviceMotion, { passive: true });
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      window.removeEventListener("devicemotion", handleDeviceMotion);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      analyzer.reset();
    };
  }, [
    enabled,
    isPlayerOpen,
    sensitivity,
    threshold,
    debounceMs,
    windowMs,
    hitCountRequired,
    cooldownMs,
    warmupMs,
  ]);
}
