import { useCallback, useRef, useState } from "react";
import { formatTime } from "../../utils/format";

interface PillSeekBarProps {
  currentTime: number;
  duration: number;
  onSeek: (seconds: number) => void;
  disabled?: boolean;
  compact?: boolean;
  showTimestamps?: boolean;
}

function triggerHaptic(ms: number) {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return;
  }
  try {
    navigator.vibrate(ms);
  } catch {
    // Gracefully ignore blocked/unsupported vibration calls
  }
}

export function PillSeekBar({
  currentTime,
  duration,
  onSeek,
  disabled = false,
  compact = false,
  showTimestamps = true,
}: PillSeekBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const pointerTypeRef = useRef<string>("mouse");
  const lastHapticAtRef = useRef(0);
  const lastHapticPctRef = useRef(-10);

  const [isDragging, setIsDragging] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const isInteractive = !disabled && safeDuration > 0;

  const playbackRatio =
    safeDuration > 0 ? Math.min(1, Math.max(0, currentTime / safeDuration)) : 0;
  const activeRatio = isDragging && dragRatio !== null ? dragRatio : playbackRatio;
  const pct = activeRatio * 100;
  const displayTime = activeRatio * safeDuration;

  const getRatioFromClientX = useCallback((clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isInteractive) return;
      e.preventDefault();
      e.stopPropagation();

      const ratio = getRatioFromClientX(e.clientX);
      draggingRef.current = true;
      activePointerIdRef.current = e.pointerId;
      pointerTypeRef.current = e.pointerType;
      setIsDragging(true);
      setDragRatio(ratio);

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }

      if (e.pointerType === "touch") {
        lastHapticAtRef.current = Date.now();
        lastHapticPctRef.current = ratio * 100;
        triggerHaptic(10);
      }
    },
    [getRatioFromClientX, isInteractive]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current || activePointerIdRef.current !== e.pointerId) return;
      e.preventDefault();

      const ratio = getRatioFromClientX(e.clientX);
      setDragRatio(ratio);

      // Subtle heavily throttled haptic tick only while touch-dragging
      if (pointerTypeRef.current === "touch") {
        const now = Date.now();
        const nextPct = ratio * 100;
        if (
          now - lastHapticAtRef.current >= 110 &&
          Math.abs(nextPct - lastHapticPctRef.current) >= 2.5
        ) {
          lastHapticAtRef.current = now;
          lastHapticPctRef.current = nextPct;
          triggerHaptic(5);
        }
      }
    },
    [getRatioFromClientX]
  );

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, commitSeek: boolean) => {
      if (!draggingRef.current || activePointerIdRef.current !== e.pointerId) return;
      const finalRatio = getRatioFromClientX(e.clientX);
      draggingRef.current = false;
      activePointerIdRef.current = null;

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }

      if (commitSeek && safeDuration > 0) {
        onSeek(finalRatio * safeDuration);
        if (pointerTypeRef.current === "touch") {
          triggerHaptic(8);
        }
      }

      setIsDragging(false);
      setDragRatio(null);
    },
    [getRatioFromClientX, onSeek, safeDuration]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!isInteractive) return;
      const step = e.shiftKey ? 15 : 5;
      let target: number | null = null;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        target = Math.min(safeDuration, currentTime + step);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        target = Math.max(0, currentTime - step);
      } else if (e.key === "Home") {
        target = 0;
      } else if (e.key === "End") {
        target = safeDuration;
      }
      if (target !== null) {
        e.preventDefault();
        onSeek(target);
      }
    },
    [currentTime, isInteractive, onSeek, safeDuration]
  );

  const halfPillPx = isDragging ? 18 : compact ? 13 : 15;
  const remaining = Math.max(0, safeDuration - displayTime);

  return (
    <div className={compact ? "space-y-1" : "space-y-1.5"}>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={isInteractive ? 0 : -1}
        aria-label="Seek track"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(displayTime)}
        aria-valuetext={`${formatTime(displayTime)} of ${formatTime(safeDuration)}`}
        aria-disabled={!isInteractive}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, true)}
        onPointerCancel={(e) => finishDrag(e, false)}
        onPointerEnter={() => setIsHovered(true)}
        onPointerLeave={() => setIsHovered(false)}
        onKeyDown={handleKeyDown}
        className={`relative flex items-center w-full select-none touch-none outline-none focus-visible:ring-1 focus-visible:ring-black/30 dark:focus-visible:ring-white/40 focus-visible:ring-offset-4 focus-visible:ring-offset-[#F5F5F5] dark:focus-visible:ring-offset-[#080808] rounded-full ${
          compact ? "h-7" : "h-8"
        } ${isInteractive ? "cursor-pointer" : "cursor-default opacity-50"}`}
      >
        {/* Floating Preview Timestamp while actively dragging */}
        {isDragging && (
          <div
            aria-hidden="true"
            style={{
              left: `clamp(24px, ${pct}%, calc(100% - 24px))`,
            }}
            className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-white/95 dark:bg-[#161616]/95 border border-black/[0.1] dark:border-white/[0.1] text-[11px] font-medium text-[#111111] dark:text-white tabular-nums shadow-lg"
          >
            {formatTime(displayTime)}
          </div>
        )}

        {/* Base Track */}
        <div
          className={`w-full rounded-full bg-black/[0.12] dark:bg-white/[0.16] overflow-hidden transition-[height] duration-150 ease-out ${
            isDragging
              ? "h-[6px]"
              : isHovered
              ? compact
                ? "h-[5px]"
                : "h-[6px]"
              : compact
              ? "h-[4px]"
              : "h-[5px]"
          }`}
        >
          <div
            className="h-full rounded-full bg-[#FF1738] will-change-[width]"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Elongated Pill Seek Handle */}
        <span
          aria-hidden="true"
          style={{
            left: `clamp(${halfPillPx}px, ${pct}%, calc(100% - ${halfPillPx}px))`,
          }}
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[#111111] dark:bg-white transition-[width,height,box-shadow,filter] duration-150 ease-out ${
            isDragging
              ? "w-[36px] h-[12px] shadow-[0_3px_14px_rgba(0,0,0,0.28)] dark:shadow-[0_3px_14px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.2)] brightness-105"
              : isHovered
              ? compact
                ? "w-[28px] h-[10px] shadow-[0_2px_10px_rgba(0,0,0,0.24)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.5)]"
                : "w-[32px] h-[11px] shadow-[0_2px_10px_rgba(0,0,0,0.24)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.5)]"
              : compact
              ? "w-[26px] h-[9px] shadow-[0_1px_6px_rgba(0,0,0,0.22)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.45)]"
              : "w-[30px] h-[10px] shadow-[0_2px_8px_rgba(0,0,0,0.24)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.48)]"
          }`}
        />
      </div>

      {showTimestamps && (
        <div className="flex items-center justify-between text-[11px] text-[#666666] dark:text-white/50 tabular-nums tracking-[0.01em] px-0.5">
          <span className={isDragging ? "text-[#111111] dark:text-white font-medium transition-colors" : ""}>
            {formatTime(displayTime)}
          </span>
          <span>
            {safeDuration > 0 ? `-${formatTime(remaining)}` : formatTime(0)}
          </span>
        </div>
      )}
    </div>
  );
}
