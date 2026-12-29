const HAPTICS_STORAGE_KEY = "ovara_haptics_enabled";

export type HapticPattern = "playPause" | "trackSwipe" | "toggle" | "light";

const VIBRATION_PATTERNS: Record<HapticPattern, number | number[]> = {
  playPause: 16,
  trackSwipe: [18, 26, 12],
  toggle: 12,
  light: 10,
};

export function isHapticsEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const saved = window.localStorage.getItem(HAPTICS_STORAGE_KEY);
    return saved === null ? true : saved === "true";
  } catch {
    return true;
  }
}

export function setHapticsEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HAPTICS_STORAGE_KEY, String(Boolean(enabled)));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Triggers a subtle mobile haptic vibration when supported by the device/browser.
 * Silently no-ops on desktop browsers or devices without Vibration API support.
 */
export function triggerHaptic(pattern: HapticPattern = "light"): void {
  if (typeof window === "undefined") return;
  if (!isHapticsEnabled()) return;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(VIBRATION_PATTERNS[pattern]);
    }
  } catch {
    // Ignore browsers blocking vibration before gesture or lacking permission
  }
}
