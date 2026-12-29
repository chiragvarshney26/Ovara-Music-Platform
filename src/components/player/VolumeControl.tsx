import { useCallback, useEffect, useRef, useState } from "react";
import { Volume1, Volume2, VolumeX } from "lucide-react";

interface VolumeControlProps {
  volume: number;
  isMuted: boolean;
  onChange: (value: number) => void;
  onToggleMute: () => void;
  variant?: "bar" | "inline";
  className?: string;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

export function VolumeControl({
  volume,
  isMuted,
  onChange,
  onToggleMute,
  variant = "bar",
  className = "",
}: VolumeControlProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [dragVolume, setDragVolume] = useState<number | null>(null);

  const effectiveVol = clamp01(isMuted ? 0 : volume);
  const displayVol = isDragging && dragVolume !== null ? dragVolume : effectiveVol;
  // Use the exact unrounded float percentage for both fill width and thumb center
  // so they remain mathematically locked on the exact same pixel during rapid drags.
  const pct = displayVol * 100;
  const displayPct = Math.round(pct);
  const isActive = isDragging || isHovered;

  // Clear stale drag preview if external props change after drag ends
  useEffect(() => {
    if (!isDragging && dragVolume !== null) {
      setDragVolume(null);
    }
  }, [isDragging, dragVolume]);

  const getVolumeFromClientX = useCallback((clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return clamp01((clientX - rect.left) / rect.width);
  }, []);

  const applyVolume = useCallback(
    (next: number) => {
      const clamped = clamp01(next);
      setDragVolume(clamped);
      onChange(clamped);
    },
    [onChange]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      e.stopPropagation();

      draggingRef.current = true;
      activePointerIdRef.current = e.pointerId;
      setIsDragging(true);

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }

      applyVolume(getVolumeFromClientX(e.clientX));
    },
    [applyVolume, getVolumeFromClientX]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current || activePointerIdRef.current !== e.pointerId) return;
      e.preventDefault();
      applyVolume(getVolumeFromClientX(e.clientX));
    },
    [applyVolume, getVolumeFromClientX]
  );

  const endDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || activePointerIdRef.current !== e.pointerId) return;
    const finalVol = getVolumeFromClientX(e.clientX);
    draggingRef.current = false;
    activePointerIdRef.current = null;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    onChange(finalVol);
    setIsDragging(false);
    setDragVolume(null);
  }, [getVolumeFromClientX, onChange]);

  const containerRef = useRef<HTMLDivElement | null>(null);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 0.1 : 0.05;
      let target: number | null = null;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        target = clamp01(effectiveVol + step);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        target = clamp01(effectiveVol - step);
      } else if (e.key === "Home") {
        target = 0;
      } else if (e.key === "End") {
        target = 1;
      }
      if (target !== null) {
        e.preventDefault();
        onChange(target);
      }
    },
    [effectiveVol, onChange]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 1 && Math.abs(e.deltaX) < 1) return;
      e.preventDefault();
      const delta = e.deltaY < 0 || e.deltaX > 0 ? 0.05 : -0.05;
      onChange(clamp01(effectiveVol + delta));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [effectiveVol, onChange]);

  const VolumeIcon =
    displayPct === 0 ? VolumeX : displayPct < 50 ? Volume1 : Volume2;

  const isInline = variant === "inline";

  return (
    <div
      ref={containerRef}
      onPointerEnter={() => setIsHovered(true)}
      onPointerLeave={() => setIsHovered(false)}
      className={`flex items-center select-none ${
        isInline ? "gap-2.5 w-full" : "gap-1.5"
      } ${className}`}
    >
      <button
        type="button"
        onClick={onToggleMute}
        aria-label={displayPct === 0 ? "Unmute" : "Mute"}
        title={displayPct === 0 ? "Unmute" : "Mute"}
        className={`flex items-center justify-center rounded-xl shrink-0 transition-colors ${
          isInline
            ? "w-7 h-7 text-[#666666] hover:text-[#111111] dark:text-white/50 dark:hover:text-white"
            : "w-8 h-8 text-[#666666] hover:text-[#111111] hover:bg-black/[0.04] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.06]"
        } ${displayPct === 0 ? "text-[#FF1738] dark:text-[#FF1738]" : ""}`}
      >
        <VolumeIcon className={isInline ? "w-[15px] h-[15px]" : "w-[17px] h-[17px]"} />
      </button>

      {/* Slider Hit Target — mx-[7px] gives exact space for the thumb radius so 0% & 100% never clip or drift */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Volume"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={displayPct}
        aria-valuetext={`${displayPct}% volume`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={handleKeyDown}
        className={`relative mx-[7px] flex items-center h-7 cursor-pointer touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#FF1738]/55 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#0C0C0C] rounded-full ${
          isInline ? "flex-1 min-w-[72px]" : "w-[96px]"
        }`}
      >
        {/* Floating live % tooltip while actively dragging */}
        {isDragging && (
          <div
            aria-hidden="true"
            style={{ left: `${pct}%` }}
            className="pointer-events-none absolute -top-7 -translate-x-1/2 px-1.5 py-0.5 rounded-md bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-[10px] font-semibold tabular-nums shadow-[0_4px_12px_rgba(0,0,0,0.28)]"
          >
            {displayPct}%
          </div>
        )}

        {/* Track Rail */}
        <div
          className={`relative w-full rounded-full bg-black/[0.12] dark:bg-white/[0.16] transition-[height,background-color] duration-150 ease-out ${
            isActive ? "h-[6px]" : "h-[4px]"
          }`}
        >
          {/* Active Fill — NO positional transition so width tracks pointer 1:1 instantly */}
          <div
            className={`absolute inset-y-0 left-0 rounded-full transition-[background-color,box-shadow] duration-150 ${
              isActive
                ? "bg-gradient-to-r from-[#E01331] to-[#FF2E4C] shadow-[0_0_10px_rgba(255,23,56,0.45)]"
                : "bg-[#111111]/80 dark:bg-white/85"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Thumb — centered strictly on `pct%` with NO `left` transition to prevent lag/misalignment */}
        <span
          aria-hidden="true"
          style={{ left: `${pct}%` }}
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-white transition-[width,height,border-color,box-shadow,opacity] duration-150 ease-out ${
            isDragging
              ? "w-[14px] h-[14px] border-2 border-[#FF1738] opacity-100 shadow-[0_0_0_4px_rgba(255,23,56,0.20),0_2px_8px_rgba(0,0,0,0.32)]"
              : isHovered
              ? "w-[13px] h-[13px] border-2 border-[#FF1738] opacity-100 shadow-[0_2px_8px_rgba(0,0,0,0.28)]"
              : isInline
              ? "w-[10px] h-[10px] border-[1.5px] border-[#111111]/75 dark:border-white opacity-90 shadow-[0_1px_4px_rgba(0,0,0,0.25)]"
              : "w-[10px] h-[10px] border-[1.5px] border-[#111111]/75 dark:border-white opacity-95 shadow-[0_1px_4px_rgba(0,0,0,0.24)]"
          }`}
        />
      </div>

      <span
        className={`tabular-nums shrink-0 text-right transition-colors ${
          isActive
            ? "text-[#111111] dark:text-white font-medium"
            : "text-[#666666] dark:text-[#A1A1A1]"
        } ${isInline ? "text-[11px] w-7" : "text-[11px] w-8"}`}
      >
        {isInline ? displayPct : `${displayPct}%`}
      </span>
    </div>
  );
}
