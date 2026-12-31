import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const IMG_CACHE_DIR = path.resolve(__dirname, "../.cache/img");

const ALLOWED_WIDTHS = [96, 180, 320, 512, 720] as const;
const MAX_UPSTREAM_BYTES = 8 * 1024 * 1024;
const MAX_DISK_CACHE_FILES = 1500;
const MEMORY_CACHE_LIMIT = 150;

const ALLOWED_IMAGE_HOSTS = new Set([
  "upload.wikimedia.org",
  "commons.wikimedia.org",
  "thumb.wikimedia.org",
  "is1-ssl.mzstatic.com",
  "is2-ssl.mzstatic.com",
  "is3-ssl.mzstatic.com",
  "is4-ssl.mzstatic.com",
  "is5-ssl.mzstatic.com",
  "i.ytimg.com",
  "img.youtube.com",
  "yt3.ggpht.com",
  "lh3.googleusercontent.com",
  "i.scdn.co",
  "usercontent.jamendo.com",
  "imgjam.com",
  "ik.imagekit.io",
]);

export type TargetImageFormat = "avif" | "webp" | "jpeg";
export type ImageFitMode = "inside" | "portrait";

export interface OptimizedImageResult {
  buffer: Buffer;
  contentType: string;
  etag: string;
  cacheHit: "memory" | "disk" | "network";
}

interface MemoryCacheEntry {
  buffer: Buffer;
  contentType: string;
  etag: string;
}

const memoryCache = new Map<string, MemoryCacheEntry>();
const inFlightRequests = new Map<string, Promise<OptimizedImageResult | null>>();
let wikiCooldownUntilMs = 0;

function ensureCacheDir(): void {
  try {
    if (!fs.existsSync(IMG_CACHE_DIR)) {
      fs.mkdirSync(IMG_CACHE_DIR, { recursive: true });
    }
  } catch {
    // Non-fatal if cache directory cannot be created
  }
}

export function snapWidth(rawWidth: unknown): number {
  const n = Number(rawWidth);
  if (!Number.isFinite(n) || n <= 0) return 320;
  for (const w of ALLOWED_WIDTHS) {
    if (n <= w) return w;
  }
  return 720;
}

export function negotiateFormat(
  requestedFmt?: string,
  acceptHeader?: string
): TargetImageFormat {
  const fmt = (requestedFmt || "").toLowerCase().trim();
  if (fmt === "avif") return "avif";
  if (fmt === "webp") return "webp";
  if (fmt === "jpg" || fmt === "jpeg") return "jpeg";

  const accept = (acceptHeader || "").toLowerCase();
  if (accept.includes("image/webp")) return "webp";
  return "jpeg";
}

export function isAllowedMediaImageUrl(rawUrl: string): URL | null {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed || trimmed.length > 1200) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    !ALLOWED_IMAGE_HOSTS.has(host)
  ) {
    return null;
  }
  return parsed;
}

function getCacheKey(
  sourceUrl: string,
  width: number,
  fmt: TargetImageFormat,
  fitMode: ImageFitMode
): string {
  return crypto
    .createHash("sha256")
    .update(`${sourceUrl}|w=${width}|fmt=${fmt}|fit=${fitMode}`)
    .digest("hex")
    .slice(0, 32);
}

function setMemoryCache(key: string, entry: MemoryCacheEntry): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  } else if (memoryCache.size >= MEMORY_CACHE_LIMIT) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, entry);
}

function getMimeType(fmt: TargetImageFormat): string {
  if (fmt === "avif") return "image/avif";
  if (fmt === "webp") return "image/webp";
  return "image/jpeg";
}

function maybePruneDiskCache(): void {
  try {
    ensureCacheDir();
    const files = fs.readdirSync(IMG_CACHE_DIR);
    if (files.length <= MAX_DISK_CACHE_FILES) return;
    const stats = files
      .map((name) => {
        const full = path.join(IMG_CACHE_DIR, name);
        try {
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { full: string; mtimeMs: number } => Boolean(x))
      .sort((a, b) => a.mtimeMs - b.mtimeMs);

    const removeCount = stats.length - Math.floor(MAX_DISK_CACHE_FILES * 0.8);
    for (let i = 0; i < removeCount; i++) {
      try {
        fs.unlinkSync(stats[i].full);
      } catch {}
    }
  } catch {}
}

async function fetchUpstreamImage(url: string): Promise<Buffer | null> {
  const isWiki = url.includes("wikimedia.org");
  if (isWiki && Date.now() < wikiCooldownUntilMs) {
    await new Promise((r) => setTimeout(r, Math.min(1200, wikiCooldownUntilMs - Date.now())));
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 11_000);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        redirect: "follow",
        headers: {
          "User-Agent": "OVARA-Music-Platform/1.0 (https://ovara.music; media-optimizer)",
          Accept: "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8",
        },
      });
      clearTimeout(timer);

      if (res.status === 429 || res.status === 503) {
        if (isWiki) {
          wikiCooldownUntilMs = Date.now() + 1800;
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 950));
          continue;
        }
        return null;
      }

      if (!res.ok) return null;

      // Ensure final redirected URL is still on allowlist
      if (res.url && !isAllowedMediaImageUrl(res.url)) {
        return null;
      }

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (!contentType.startsWith("image/")) {
        return null;
      }

      const declaredLen = Number(res.headers.get("content-length") || 0);
      if (declaredLen > MAX_UPSTREAM_BYTES) {
        return null;
      }

      const arrBuf = await res.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (buf.length < 256 || buf.length > MAX_UPSTREAM_BYTES) {
        return null;
      }
      return buf;
    } catch {
      clearTimeout(timer);
      if (attempt === 0) continue;
      return null;
    }
  }
  return null;
}

export async function getOptimizedRemoteImage(options: {
  url: string;
  width?: unknown;
  format?: string;
  acceptHeader?: string;
  fitMode?: ImageFitMode;
}): Promise<OptimizedImageResult | null> {
  const parsed = isAllowedMediaImageUrl(options.url);
  if (!parsed) return null;

  const normalizedUrl = parsed.toString();
  const width = snapWidth(options.width);
  const fmt = negotiateFormat(options.format, options.acceptHeader);
  const fitMode: ImageFitMode = options.fitMode === "portrait" ? "portrait" : "inside";
  const key = getCacheKey(normalizedUrl, width, fmt, fitMode);
  const contentType = getMimeType(fmt);
  const etag = `"ovimg-${key}"`;

  // 1. Memory cache check
  const mem = memoryCache.get(key);
  if (mem) {
    return {
      buffer: mem.buffer,
      contentType: mem.contentType,
      etag: mem.etag,
      cacheHit: "memory",
    };
  }

  // 2. Disk cache check
  ensureCacheDir();
  const ext = fmt === "jpeg" ? "jpg" : fmt;
  const diskPath = path.join(IMG_CACHE_DIR, `${key}.${ext}`);
  try {
    if (fs.existsSync(diskPath)) {
      const diskBuf = fs.readFileSync(diskPath);
      if (diskBuf.length > 0) {
        setMemoryCache(key, { buffer: diskBuf, contentType, etag });
        return {
          buffer: diskBuf,
          contentType,
          etag,
          cacheHit: "disk",
        };
      }
    }
  } catch {}

  // 3. Single-flight deduplication
  const existingFlight = inFlightRequests.get(key);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async (): Promise<OptimizedImageResult | null> => {
    const rawBuf = await fetchUpstreamImage(normalizedUrl);
    if (!rawBuf) return null;

    try {
      let pipeline = sharp(rawBuf, { failOn: "none" }).rotate();

      if (fitMode === "portrait") {
        pipeline = pipeline.resize(width, width, {
          fit: "cover",
          position: "attention",
          withoutEnlargement: false,
        });
      } else {
        pipeline = pipeline.resize({
          width,
          withoutEnlargement: true,
        });
      }

      let outBuf: Buffer;
      if (fmt === "avif") {
        outBuf = await pipeline.avif({ quality: 58, effort: 3 }).toBuffer();
      } else if (fmt === "webp") {
        outBuf = await pipeline.webp({ quality: width <= 180 ? 80 : 82, effort: 4 }).toBuffer();
      } else {
        outBuf = await pipeline.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
      }

      setMemoryCache(key, { buffer: outBuf, contentType, etag });
      try {
        fs.writeFileSync(diskPath, outBuf);
        if (Math.random() < 0.04) maybePruneDiskCache();
      } catch {}

      return {
        buffer: outBuf,
        contentType,
        etag,
        cacheHit: "network",
      };
    } catch {
      return null;
    }
  })();

  inFlightRequests.set(key, task);
  try {
    return await task;
  } finally {
    inFlightRequests.delete(key);
  }
}

export function getMediaProxyStats() {
  ensureCacheDir();
  let diskFiles = 0;
  let diskBytes = 0;
  try {
    const names = fs.readdirSync(IMG_CACHE_DIR);
    diskFiles = names.length;
    for (const n of names.slice(0, 500)) {
      try {
        diskBytes += fs.statSync(path.join(IMG_CACHE_DIR, n)).size;
      } catch {}
    }
  } catch {}
  return {
    memoryEntries: memoryCache.size,
    diskFiles,
    sampledDiskBytes: diskBytes,
  };
}
