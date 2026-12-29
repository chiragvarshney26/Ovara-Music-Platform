import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Disc3 } from "lucide-react";
import {
  getOptimizedArtworkSources,
  isImageKnownLoaded,
  markImageLoaded,
} from "../../utils/imageOptimizer";

interface ArtworkProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackVariant?: "default" | "punjabi" | "hollywood" | "party";
  label?: string;
  priority?: boolean;
  aspectMode?: "cover" | "preserve";
  accentGlow?: string;
  displayWidth?: number;
}

function inferInitialRatio(src?: string): number {
  if (!src) return 1;
  if (/i\.ytimg\.com|img\.youtube\.com/i.test(src)) {
    if (/\/(sddefault|hqdefault|default)\./i.test(src)) {
      return 4 / 3;
    }
    return 16 / 9;
  }
  return 1;
}

function snapRatio(naturalWidth: number, naturalHeight: number): number {
  if (!naturalWidth || !naturalHeight) return 1;
  const raw = naturalWidth / naturalHeight;
  if (Math.abs(raw - 16 / 9) <= 0.14) return 16 / 9;
  if (Math.abs(raw - 4 / 3) <= 0.09) return 4 / 3;
  if (Math.abs(raw - 1) <= 0.09) return 1;
  return raw;
}

export const Artwork = memo(function Artwork({
  src,
  alt,
  className = "w-full h-full",
  fallbackVariant = "default",
  label,
  priority = false,
  aspectMode = "cover",
  accentGlow,
  displayWidth = 320,
}: ArtworkProps) {
  const optimized = useMemo(
    () => getOptimizedArtworkSources(src, displayWidth),
    [src, displayWidth]
  );

  const [useRawFallback, setUseRawFallback] = useState(false);
  const activeSrc = useRawFallback && src ? src : optimized.src;
  const activeSrcSet = useRawFallback ? undefined : optimized.srcSet;

  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(() => isImageKnownLoaded(activeSrc));
  const [ratio, setRatio] = useState<number>(() => inferInitialRatio(src));
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setUseRawFallback(false);
    setFailed(false);
    setLoaded(isImageKnownLoaded(optimized.src));
    setRatio(inferInitialRatio(src));
  }, [src, optimized.src]);

  useLayoutEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      markImageLoaded(activeSrc);
      setLoaded(true);
      if (aspectMode === "preserve") {
        setRatio(snapRatio(el.naturalWidth, el.naturalHeight));
      }
    }
  }, [activeSrc, aspectMode]);

  if (!src || !activeSrc || failed) {
    if (fallbackVariant === "punjabi") {
      return (
        <div
          className={`${className} relative overflow-hidden bg-[#141111] flex flex-col justify-between p-4 select-none`}
        >
          <svg
            viewBox="0 0 120 120"
            className="absolute -right-6 -bottom-6 w-36 h-36 opacity-35"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="60" cy="60" r="46" stroke="#FF253A" strokeWidth="1.5" />
            <circle cx="60" cy="60" r="32" stroke="#D91028" strokeWidth="1.2" />
            <circle cx="60" cy="60" r="18" stroke="#FFFFFF" strokeOpacity="0.4" strokeWidth="1" />
          </svg>
          <span className="text-[11px] font-medium text-[#FF253A] relative z-10">Punjabi</span>
          <span className="font-display text-lg font-bold text-white leading-tight relative z-10">
            {label || alt}
          </span>
        </div>
      );
    }

    if (fallbackVariant === "hollywood") {
      return (
        <div
          className={`${className} relative overflow-hidden bg-[#111216] flex flex-col justify-between p-4 select-none`}
        >
          <svg
            viewBox="0 0 120 120"
            className="absolute inset-0 w-full h-full opacity-25"
            fill="none"
            aria-hidden="true"
          >
            <path d="M10 90 L40 45 L62 72 L86 30 L114 85" stroke="#FF253A" strokeWidth="1.8" />
            <line x1="10" y1="90" x2="114" y2="90" stroke="#FFFFFF" strokeOpacity="0.2" />
          </svg>
          <span className="text-[11px] font-medium text-neutral-400 relative z-10">Global</span>
          <span className="font-display text-lg font-bold text-white leading-tight relative z-10">
            {label || alt}
          </span>
        </div>
      );
    }

    if (fallbackVariant === "party") {
      return (
        <div
          className={`${className} relative overflow-hidden bg-[#170C0E] flex flex-col justify-between p-4 select-none`}
        >
          <svg
            viewBox="0 0 120 120"
            className="absolute inset-0 w-full h-full opacity-35"
            fill="none"
            aria-hidden="true"
          >
            {[16, 30, 44, 58, 72, 86, 100].map((x, idx) => (
              <rect
                key={x}
                x={x}
                y={28 + ((idx * 17) % 44)}
                width="6"
                height={70 - ((idx * 17) % 44)}
                rx="3"
                fill={idx % 2 === 0 ? "#FF253A" : "#FFFFFF"}
                fillOpacity={idx % 2 === 0 ? 0.65 : 0.25}
              />
            ))}
          </svg>
          <span className="text-[11px] font-medium text-[#FF253A] relative z-10">Mix</span>
          <span className="font-display text-lg font-bold text-white leading-tight relative z-10">
            {label || alt}
          </span>
        </div>
      );
    }

    if (aspectMode === "preserve") {
      return (
        <div
          className="relative mx-auto rounded-2xl bg-[#EFEFEF] dark:bg-[#141414] border border-black/[0.08] dark:border-white/[0.08] flex flex-col items-center justify-center overflow-hidden shadow-[0_18px_48px_rgba(0,0,0,0.12)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.72)] select-none"
          style={{
            width: "min(100%, min(34dvh, 320px))",
            aspectRatio: "1 / 1",
          }}
          aria-label={alt}
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-60"
            style={{
              background:
                "radial-gradient(circle at center, rgba(255,23,56,0.14) 0%, transparent 72%)",
            }}
          />
          <Disc3 className="w-12 h-12 text-[#FF1738]/75 relative z-10" />
          <span className="mt-2.5 px-5 text-xs font-medium text-[#555555] dark:text-white/55 text-center truncate max-w-full relative z-10">
            {label || alt}
          </span>
        </div>
      );
    }

    return (
      <div
        className={`${className} bg-[#EAEAEA] dark:bg-[#191919] flex items-center justify-center text-[#888888] dark:text-neutral-600`}
        aria-label={alt}
      >
        <Disc3 className="w-7 h-7 opacity-60" />
      </div>
    );
  }

  const handleImageError = () => {
    if (!useRawFallback && src && optimized.src !== src) {
      setUseRawFallback(true);
      setLoaded(isImageKnownLoaded(src));
    } else {
      setFailed(true);
    }
  };

  if (aspectMode === "preserve") {
    const aspectCss =
      Math.abs(ratio - 16 / 9) < 0.05
        ? "16 / 9"
        : Math.abs(ratio - 1) < 0.05
        ? "1 / 1"
        : `${Number(ratio.toFixed(4))}`;

    return (
      <div
        className="relative mx-auto overflow-hidden rounded-2xl bg-[#EAEAEA] dark:bg-[#141414] select-none transition-[width] duration-200 shadow-[0_16px_40px_rgba(0,0,0,0.18)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.78)]"
        style={{
          width: `min(100%, calc(min(38dvh, 340px) * ${ratio.toFixed(4)}))`,
          aspectRatio: aspectCss,
          ...(accentGlow ? { boxShadow: `0 18px 48px rgba(0, 0, 0, 0.28), 0 0 42px ${accentGlow}` } : {}),
        }}
      >
        <img
          ref={imgRef}
          src={activeSrc}
          srcSet={activeSrcSet}
          sizes={`${displayWidth}px`}
          alt={alt}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={priority ? "high" : "auto"}
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            markImageLoaded(activeSrc);
            setLoaded(true);
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0) {
              setRatio(snapRatio(naturalWidth, naturalHeight));
            }
          }}
          onError={handleImageError}
          className={`w-full h-full object-contain block transition-opacity duration-200 ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      </div>
    );
  }

  return (
    <img
      ref={imgRef}
      src={activeSrc}
      srcSet={activeSrcSet}
      sizes={`${displayWidth}px`}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={priority ? "high" : "auto"}
      referrerPolicy="no-referrer"
      onLoad={() => {
        markImageLoaded(activeSrc);
        setLoaded(true);
      }}
      onError={handleImageError}
      className={`${className} object-cover bg-[#EAEAEA] dark:bg-[#191919] transition-opacity duration-200 ${
        loaded ? "opacity-100" : "opacity-0"
      }`}
    />
  );
});
