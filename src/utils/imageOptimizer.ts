// Client-side responsive image optimizer, format adapter, and loaded-URL memory cache.
import { buildApiAssetUrl } from "./format";

const IMAGEKIT_ENDPOINT = String(import.meta.env.VITE_IMAGEKIT_URL_ENDPOINT || "")
  .trim()
  .replace(/\/+$/, "");

function isImageKitAssetUrl(url: string): boolean {
  if (IMAGEKIT_ENDPOINT && url.startsWith(IMAGEKIT_ENDPOINT)) return true;
  return /^https:\/\/ik\.imagekit\.io\//i.test(url);
}

function buildImageKitTransformUrl(url: string, width: number, portrait = false): string {
  try {
    const parsed = new URL(url);
    const tr = portrait
      ? `w-${width},h-${width},c-at_max,fo-face,f-auto,q-82`
      : `w-${width},c-at_max,f-auto,q-82`;
    parsed.searchParams.set("tr", tr);
    return parsed.toString();
  } catch {
    return url;
  }
}

const loadedImageUrlCache = new Set<string>();
const MAX_LOADED_CACHE_SIZE = 800;

export function isImageKnownLoaded(url?: string): boolean {
  if (!url) return false;
  return loadedImageUrlCache.has(url);
}

export function markImageLoaded(url?: string): void {
  if (!url) return;
  if (loadedImageUrlCache.size >= MAX_LOADED_CACHE_SIZE) {
    const first = loadedImageUrlCache.values().next().value;
    if (first) loadedImageUrlCache.delete(first);
  }
  loadedImageUrlCache.add(url);
}

function snapPortraitWidth(px: number): 96 | 180 | 384 {
  if (px <= 96) return 96;
  if (px <= 200) return 180;
  return 384;
}

function snapArtworkWidth(px: number): 180 | 320 | 512 {
  if (px <= 180) return 180;
  if (px <= 360) return 320;
  return 512;
}

function rewriteMzstaticSize(url: string, targetPx: number): string {
  // Apple Music / iTunes CDN natively serves resized JPEGs via /{w}x{h}bb.jpg
  if (/\/image\/thumb\/.+\/\d+x\d+(?:bb|cc|sr|wp)?\.(?:jpg|jpeg|png|webp)$/i.test(url)) {
    return url.replace(
      /\/\d+x\d+(?:bb|cc|sr|wp)?\.(?:jpg|jpeg|png|webp)$/i,
      `/${targetPx}x${targetPx}bb.jpg`
    );
  }
  return url;
}

function rewriteYouTubeThumb(url: string, targetPx: number): string {
  if (!/https?:\/\/(?:i\.ytimg\.com|img\.youtube\.com)\/vi\//i.test(url)) {
    return url;
  }
  if (targetPx <= 240) {
    return url.replace(/\/(maxresdefault|sddefault|hqdefault)\.jpg(\?.*)?$/i, "/mqdefault.jpg$2");
  }
  return url.replace(/\/maxresdefault\.jpg(\?.*)?$/i, "/hqdefault.jpg$1");
}

function shouldProxyForOptimization(url: string): boolean {
  const lower = url.toLowerCase();
  // Route Wikimedia through our cached WebP proxy to eliminate browser 429 rate limits and multi-MB JPG/PNG downloads
  if (
    lower.includes("upload.wikimedia.org") ||
    lower.includes("commons.wikimedia.org") ||
    lower.includes("thumb.wikimedia.org")
  ) {
    return true;
  }
  // Route Jamendo oversized artwork through optimizer proxy
  if (lower.includes("usercontent.jamendo.com") || lower.includes("imgjam.com")) {
    return true;
  }
  return false;
}

export function getOptimizedPortraitSources(
  rawUrl?: string,
  targetDisplayPx = 180
): {
  src: string;
  srcSet?: string;
} {
  const url = String(rawUrl || "").trim();
  if (!url) return { src: "" };

  // Local pre-generated responsive WebP variants (/assets/artists/{slug}-{96,180,384}.webp)
  if (/^\/assets\/artists\/[a-z0-9._-]+\.(?:jpg|jpeg|png|webp)$/i.test(url)) {
    const stem = url.replace(/\.(?:jpg|jpeg|png|webp)$/i, "");
    const w = snapPortraitWidth(targetDisplayPx);
    return {
      src: `${stem}-${w}.webp`,
      srcSet: `${stem}-96.webp 96w, ${stem}-180.webp 180w, ${stem}-384.webp 384w`,
    };
  }

  if (url.includes("mzstatic.com")) {
    const snapped = targetDisplayPx <= 120 ? 180 : targetDisplayPx <= 240 ? 320 : 512;
    const sized = rewriteMzstaticSize(url, snapped);
    const small = rewriteMzstaticSize(url, 180);
    const med = rewriteMzstaticSize(url, 320);
    const large = rewriteMzstaticSize(url, 512);
    return {
      src: sized,
      srcSet: `${small} 180w, ${med} 320w, ${large} 512w`,
    };
  }

  if (isImageKitAssetUrl(url)) {
    const w = snapPortraitWidth(targetDisplayPx);
    return {
      src: buildImageKitTransformUrl(url, w, true),
      srcSet: `${buildImageKitTransformUrl(url, 96, true)} 96w, ${buildImageKitTransformUrl(url, 180, true)} 180w, ${buildImageKitTransformUrl(url, 384, true)} 384w`,
    };
  }

  if (shouldProxyForOptimization(url)) {
    const w = targetDisplayPx <= 96 ? 96 : targetDisplayPx <= 200 ? 180 : 320;
    const encoded = encodeURIComponent(url);
    return {
      src: buildApiAssetUrl(`/media/img?url=${encoded}&w=${w}&mode=portrait`),
      srcSet: `${buildApiAssetUrl(`/media/img?url=${encoded}&w=96&mode=portrait`)} 96w, ${buildApiAssetUrl(`/media/img?url=${encoded}&w=180&mode=portrait`)} 180w, ${buildApiAssetUrl(`/media/img?url=${encoded}&w=320&mode=portrait`)} 320w`,
    };
  }

  return { src: url };
}

export function getOptimizedArtworkSources(
  rawUrl?: string,
  targetDisplayPx = 320
): {
  src: string;
  srcSet?: string;
} {
  const url = String(rawUrl || "").trim();
  if (!url) return { src: "" };

  if (url.startsWith("/") || url.startsWith("data:") || url.startsWith("blob:")) {
    return { src: url };
  }

  if (url.includes("mzstatic.com")) {
    const snapped = snapArtworkWidth(targetDisplayPx);
    const sized = rewriteMzstaticSize(url, snapped);
    const s1 = rewriteMzstaticSize(url, 180);
    const s2 = rewriteMzstaticSize(url, 320);
    const s3 = rewriteMzstaticSize(url, 512);
    return {
      src: sized,
      srcSet: `${s1} 180w, ${s2} 320w, ${s3} 512w`,
    };
  }

  if (/i\.ytimg\.com|img\.youtube\.com/i.test(url)) {
    return { src: rewriteYouTubeThumb(url, targetDisplayPx) };
  }

  if (isImageKitAssetUrl(url)) {
    const w = snapArtworkWidth(targetDisplayPx);
    return {
      src: buildImageKitTransformUrl(url, w, false),
      srcSet: `${buildImageKitTransformUrl(url, 180, false)} 180w, ${buildImageKitTransformUrl(url, 320, false)} 320w, ${buildImageKitTransformUrl(url, 512, false)} 512w`,
    };
  }

  if (shouldProxyForOptimization(url)) {
    const w = snapArtworkWidth(targetDisplayPx);
    const encoded = encodeURIComponent(url);
    return {
      src: buildApiAssetUrl(`/media/img?url=${encoded}&w=${w}`),
      srcSet: `${buildApiAssetUrl(`/media/img?url=${encoded}&w=180`)} 180w, ${buildApiAssetUrl(`/media/img?url=${encoded}&w=320`)} 320w, ${buildApiAssetUrl(`/media/img?url=${encoded}&w=512`)} 512w`,
    };
  }

  return { src: url };
}
