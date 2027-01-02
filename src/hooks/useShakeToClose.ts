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
  /** User setting toggle: Settings -> Playback -> Shake to Quit Playback */
  enabled: boolean;
  /** Motion detection runs strictly while playback is active (or caller condition is true) */
  isPlayerOpen: boolean;
  /** Optional sensitivity preset ("gentle" | "balanced" | "firm") */
  sensitivity?: ShakeSensitivity;
  /** Optional explicit overrides for threshold / debounce / cooldown */
  configOverrides?: Partial<ShakeDetectorConfig>;
  /** Callback fired when a deliberate shake gesture is confirmed */
  onShakeClose: () => void;
}

/**
 * Attaches a leak-free passive `devicemotion` listener strictly while playback
 * is active (full-screen player, mini-player, or live DJ console) and the
 * setting is enabled. Never prompts for permissions outside a user gesture.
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

    // On iOS Safari, wait until permission has been explicitly granted via user gesture.
    if (requiresDeviceMotionPermission() && getSavedMotionPermission() !== "granted") {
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
