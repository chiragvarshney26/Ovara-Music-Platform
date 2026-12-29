import type { ShakeSensitivity } from "../types/music";

export type MotionPermissionState = "granted" | "denied" | "prompt" | "unsupported";

export interface MotionAxisSample {
  x: number | null;
  y: number | null;
  z: number | null;
}

export interface MotionEventLike {
  acceleration?: MotionAxisSample | null;
  accelerationIncludingGravity?: MotionAxisSample | null;
  timeStamp?: number;
}

export interface ShakeDetectorConfig {
  /** Minimum acceleration magnitude (m/s^2) to count as a shake peak */
  threshold: number;
  /** Minimum ms between consecutive peaks so one jolt isn't counted twice */
  debounceMs: number;
  /** Sliding time window (ms) within which hitCountRequired peaks must occur */
  windowMs: number;
  /** Number of distinct peaks required to confirm a deliberate shake */
  hitCountRequired: number;
  /** Cooldown (ms) after a successful shake trigger before another can fire */
  cooldownMs: number;
  /** Initial stabilization ignore window (ms) after enabling/opening player */
  warmupMs: number;
}

export const SHAKE_SENSITIVITY_PRESETS: Record<
  ShakeSensitivity,
  { label: string; description: string; config: ShakeDetectorConfig }
> = {
  gentle: {
    label: "Gentle",
    description: "Lighter wrist shake",
    config: {
      threshold: 13,
      debounceMs: 85,
      windowMs: 750,
      hitCountRequired: 2,
      cooldownMs: 1800,
      warmupMs: 220,
    },
  },
  balanced: {
    label: "Balanced",
    description: "Deliberate shake (Recommended)",
    config: {
      threshold: 16.5,
      debounceMs: 90,
      windowMs: 750,
      hitCountRequired: 2,
      cooldownMs: 1800,
      warmupMs: 240,
    },
  },
  firm: {
    label: "Firm",
    description: "Strong intentional shake",
    config: {
      threshold: 22,
      debounceMs: 95,
      windowMs: 700,
      hitCountRequired: 2,
      cooldownMs: 2000,
      warmupMs: 240,
    },
  },
};

const MOTION_PERMISSION_STORAGE_KEY = "ovara_shake_motion_permission";

interface DeviceMotionConstructorWithPermission {
  requestPermission?: () => Promise<"granted" | "denied">;
}

function getDeviceMotionCtor(): DeviceMotionConstructorWithPermission | null {
  if (typeof window === "undefined") return null;
  const ctor = (window as unknown as { DeviceMotionEvent?: DeviceMotionConstructorWithPermission })
    .DeviceMotionEvent;
  return ctor || null;
}

export function isSecureMotionContext(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.isSecureContext === "boolean") {
    return window.isSecureContext;
  }
  return (
    window.location.protocol === "https:" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1"
  );
}

export function isDeviceMotionSupported(): boolean {
  if (typeof window === "undefined") return false;
  return "DeviceMotionEvent" in window && getDeviceMotionCtor() !== null;
}

export function requiresDeviceMotionPermission(): boolean {
  const ctor = getDeviceMotionCtor();
  return Boolean(ctor && typeof ctor.requestPermission === "function");
}

export function getSavedMotionPermission(): MotionPermissionState {
  if (!isDeviceMotionSupported() || !isSecureMotionContext()) {
    return "unsupported";
  }
  if (!requiresDeviceMotionPermission()) {
    return "granted";
  }
  if (typeof window === "undefined") return "prompt";
  try {
    const saved = window.localStorage.getItem(MOTION_PERMISSION_STORAGE_KEY);
    if (saved === "granted" || saved === "denied" || saved === "prompt") {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return "prompt";
}

export function saveMotionPermission(state: MotionPermissionState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MOTION_PERMISSION_STORAGE_KEY, state);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Must be invoked synchronously inside a direct user gesture (click/tap)
 * so iOS Safari preserves the user activation token for requestPermission().
 */
export async function requestDeviceMotionPermission(): Promise<MotionPermissionState> {
  if (!isDeviceMotionSupported() || !isSecureMotionContext()) {
    return "unsupported";
  }

  const ctor = getDeviceMotionCtor();
  if (!ctor || typeof ctor.requestPermission !== "function") {
    saveMotionPermission("granted");
    return "granted";
  }

  try {
    // Call requestPermission synchronously before any await
    const result = await ctor.requestPermission();
    const mapped: MotionPermissionState = result === "granted" ? "granted" : "denied";
    saveMotionPermission(mapped);
    return mapped;
  } catch {
    saveMotionPermission("denied");
    return "denied";
  }
}

function hasValidAxes(
  sample?: MotionAxisSample | null
): sample is { x: number; y: number; z: number } {
  return Boolean(
    sample &&
      typeof sample.x === "number" &&
      Number.isFinite(sample.x) &&
      typeof sample.y === "number" &&
      Number.isFinite(sample.y) &&
      typeof sample.z === "number" &&
      Number.isFinite(sample.z)
  );
}

/**
 * Stateful pure shake detector analyzing X, Y, Z acceleration changes.
 * Separates deliberate wrist shakes from gravity, gentle tilt, walking, and single bumps.
 */
export function createShakeAnalyzer(
  customConfig?: Partial<ShakeDetectorConfig> & { sensitivity?: ShakeSensitivity }
) {
  const preset =
    SHAKE_SENSITIVITY_PRESETS[customConfig?.sensitivity || "balanced"]?.config ||
    SHAKE_SENSITIVITY_PRESETS.balanced.config;

  const config: ShakeDetectorConfig = {
    threshold: customConfig?.threshold ?? preset.threshold,
    debounceMs: customConfig?.debounceMs ?? preset.debounceMs,
    windowMs: customConfig?.windowMs ?? preset.windowMs,
    hitCountRequired: customConfig?.hitCountRequired ?? preset.hitCountRequired,
    cooldownMs: customConfig?.cooldownMs ?? preset.cooldownMs,
    warmupMs: customConfig?.warmupMs ?? preset.warmupMs,
  };

  let startTimestamp: number | null = null;
  let hasGravityBaseline = false;
  let gravityX = 0;
  let gravityY = 0;
  let gravityZ = 0;

  let hasPrevLinear = false;
  let prevLx = 0;
  let prevLy = 0;
  let prevLz = 0;

  let lastPeakAt = -Infinity;
  let cooldownUntil = -Infinity;
  let peakTimestamps: number[] = [];

  const reset = (nowMs?: number) => {
    startTimestamp = typeof nowMs === "number" ? nowMs : null;
    hasGravityBaseline = false;
    gravityX = 0;
    gravityY = 0;
    gravityZ = 0;
    hasPrevLinear = false;
    prevLx = 0;
    prevLy = 0;
    prevLz = 0;
    lastPeakAt = -Infinity;
    peakTimestamps = [];
  };

  const processEvent = (
    event: MotionEventLike,
    nowMs: number = typeof performance !== "undefined" ? performance.now() : Date.now()
  ): { triggered: boolean; magnitude: number; hitCount: number } => {
    if (startTimestamp === null) {
      startTimestamp = nowMs;
    }

    const lin = hasValidAxes(event.acceleration) ? event.acceleration : null;
    const raw = hasValidAxes(event.accelerationIncludingGravity)
      ? event.accelerationIncludingGravity
      : null;

    if (!lin && !raw) {
      return { triggered: false, magnitude: 0, hitCount: peakTimestamps.length };
    }

    // Prefer linear acceleration when it actually reports non-zero movement; otherwise derive via high-pass filter on gravity-inclusive axes.
    let lx = 0;
    let ly = 0;
    let lz = 0;

    if (lin && (Math.abs(lin.x) + Math.abs(lin.y) + Math.abs(lin.z) > 0.05 || !raw)) {
      lx = lin.x;
      ly = lin.y;
      lz = lin.z;
    } else if (raw) {
      const alpha = 0.8;
      if (!hasGravityBaseline) {
        hasGravityBaseline = true;
        gravityX = raw.x;
        gravityY = raw.y;
        gravityZ = raw.z;
        return { triggered: false, magnitude: 0, hitCount: 0 };
      }
      gravityX = alpha * gravityX + (1 - alpha) * raw.x;
      gravityY = alpha * gravityY + (1 - alpha) * raw.y;
      gravityZ = alpha * gravityZ + (1 - alpha) * raw.z;
      lx = raw.x - gravityX;
      ly = raw.y - gravityY;
      lz = raw.z - gravityZ;
    }

    if (!hasPrevLinear) {
      hasPrevLinear = true;
      prevLx = lx;
      prevLy = ly;
      prevLz = lz;
      return { triggered: false, magnitude: 0, hitCount: 0 };
    }

    const dx = lx - prevLx;
    const dy = ly - prevLy;
    const dz = lz - prevLz;
    prevLx = lx;
    prevLy = ly;
    prevLz = lz;

    const linearMag = Math.hypot(lx, ly, lz);
    const deltaMag = Math.hypot(dx, dy, dz);
    const effectiveMagnitude = Math.max(linearMag, deltaMag * 0.72);

    // Ignore stabilization samples right after listener attaches or inside cooldown
    if (nowMs - startTimestamp < config.warmupMs || nowMs < cooldownUntil) {
      return { triggered: false, magnitude: effectiveMagnitude, hitCount: 0 };
    }

    // Expire old peaks outside the sliding shake window
    peakTimestamps = peakTimestamps.filter((ts) => nowMs - ts <= config.windowMs);

    if (
      effectiveMagnitude >= config.threshold &&
      nowMs - lastPeakAt >= config.debounceMs
    ) {
      lastPeakAt = nowMs;
      peakTimestamps.push(nowMs);

      if (peakTimestamps.length >= config.hitCountRequired) {
        cooldownUntil = nowMs + config.cooldownMs;
        peakTimestamps = [];
        return {
          triggered: true,
          magnitude: effectiveMagnitude,
          hitCount: config.hitCountRequired,
        };
      }
    }

    return {
      triggered: false,
      magnitude: effectiveMagnitude,
      hitCount: peakTimestamps.length,
    };
  };

  return {
    config,
    reset,
    processEvent,
  };
}
