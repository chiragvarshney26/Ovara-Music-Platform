import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ArtistCropPosition, ArtistImageVerificationStatus } from "../../types/music";
import {
  getOptimizedPortraitSources,
  isImageKnownLoaded,
  markImageLoaded,
} from "../../utils/imageOptimizer";

interface ArtistAvatarProps {
  src?: string;
  alt: string;
  className?: string;
  cropPosition?: ArtistCropPosition;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  variant?: "default" | "bhakti";
  priority?: boolean;
  displayWidth?: number;
}

function getArtistInitials(name: string): string {
  const words = String(name || "")
    .replace(/[^a-zA-Z0-9\u0900-\u097F\u0A00-\u0A7F\s]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "AR";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] || ""}${words[1][0] || ""}`.toUpperCase();
}

function isDisallowedClientPortraitUrl(src?: string): boolean {
  if (!src) return true;
  const lower = src.toLowerCase().trim();
  if (lower.startsWith("/assets/artists/")) {
    return false;
  }
  if (!/^https?:\/\//.test(lower)) return true;
  if (
    lower.includes("i.ytimg.com") ||
    lower.includes("img.youtube.com") ||
    (lower.includes("mzstatic.com") && /\/image\/thumb\/music\d*\//i.test(src)) ||
    lower.includes("coverartarchive.org")
  ) {
    return true;
  }
  return false;
}

export const ArtistAvatar = memo(function ArtistAvatar({
  src,
  alt,
  className = "w-24 h-24 rounded-full",
  cropPosition,
  imageVerificationStatus,
  variant = "default",
  priority = false,
  displayWidth = 180,
}: ArtistAvatarProps) {
  const optimized = useMemo(
    () => getOptimizedPortraitSources(src, displayWidth),
    [src, displayWidth]
  );

  const [useRawFallback, setUseRawFallback] = useState(false);
  const activeSrc = useRawFallback && src ? src : optimized.src;
  const activeSrcSet = useRawFallback ? undefined : optimized.srcSet;

  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(() => isImageKnownLoaded(activeSrc));
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setUseRawFallback(false);
    setFailed(false);
    setLoaded(isImageKnownLoaded(optimized.src));
  }, [src, optimized.src]);

  useLayoutEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      markImageLoaded(activeSrc);
      setLoaded(true);
    }
  }, [activeSrc]);

  const canDisplayPortrait =
    Boolean(src) &&
    Boolean(activeSrc) &&
    imageVerificationStatus !== "image_pending" &&
    imageVerificationStatus !== "rejected" &&
    !isDisallowedClientPortraitUrl(src) &&
    !failed;

  const initials = getArtistInitials(alt);
  const objectPosition = cropPosition?.objectPosition || "50% 20%";

  if (!canDisplayPortrait) {
    const bgClass =
      variant === "bhakti"
        ? "bg-gradient-to-br from-[#F7E8D0] via-[#EFE0C4] to-[#E5CFA9] text-[#8F5A00] dark:from-[#2B1B10] dark:via-[#19110B] dark:to-[#0D0906] dark:text-[#F5B942]"
        : "bg-gradient-to-br from-[#F2E5E7] via-[#ECECEC] to-[#E2E2E2] text-[#111111]/85 dark:from-[#231015] dark:via-[#151515] dark:to-[#0C0C0C] dark:text-white/90";
    return (
      <div
        className={`${className} ${bgClass} flex items-center justify-center overflow-hidden select-none shrink-0`}
        aria-label={alt}
      >
        <span className="font-display font-bold tracking-tight text-[clamp(0.75rem,30%,1.5rem)] leading-none">
          {initials}
        </span>
      </div>
    );
  }

  return (
    <div className={`${className} relative overflow-hidden bg-[#E9E9E9] dark:bg-[#141414] shrink-0`}>
      <img
        ref={imgRef}
        src={activeSrc}
        srcSet={activeSrcSet}
        sizes={`${displayWidth}px`}
        width={displayWidth}
        height={displayWidth}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={priority ? "high" : "auto"}
        referrerPolicy="no-referrer"
        onLoad={() => {
          markImageLoaded(activeSrc);
          setLoaded(true);
        }}
        onError={() => {
          if (!useRawFallback && src && optimized.src !== src) {
            setUseRawFallback(true);
            setLoaded(isImageKnownLoaded(src));
          } else {
            setFailed(true);
          }
        }}
        style={{ objectPosition }}
        className={`w-full h-full object-cover transition-opacity duration-200 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />
    </div>
  );
});
