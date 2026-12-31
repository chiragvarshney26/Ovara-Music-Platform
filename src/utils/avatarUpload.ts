import { api } from "../services/api";
import { auth } from "../services/firebase";

const MAX_RAW_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_AVATAR_URL_LENGTH = 500;
export const MAX_AVATAR_DATA_URI_LENGTH = 60_000;

export function isValidAvatarValue(raw: string): boolean {
  const val = raw.trim();
  if (!val) return true;
  if (/^https?:\/\/.+/i.test(val)) {
    return val.length <= MAX_AVATAR_URL_LENGTH;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
    return val.length <= MAX_AVATAR_DATA_URI_LENGTH;
  }
  return false;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read this image file. Try a PNG, JPG, or WebP image."));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Failed to read image file."));
    };
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });
}

/**
 * Center-crops and compresses an uploaded profile photo into a compact base64 WebP/JPEG data URI
 * safe for permanent storage in Firestore and local cache across reloads and devices.
 */
export async function processAvatarFile(file: File): Promise<string> {
  const looksLikeImage =
    file.type.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);

  if (!looksLikeImage) {
    throw new Error("Please select an image file (JPG, PNG, WebP, or GIF).");
  }

  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error("Image is too large (max 15 MB). Please choose a smaller photo.");
  }

  let objectUrl: string | null = null;
  let img: HTMLImageElement;
  try {
    if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      objectUrl = URL.createObjectURL(file);
      try {
        img = await loadImageElement(objectUrl);
      } catch {
        const fallbackDataUrl = await readFileAsDataUrl(file);
        img = await loadImageElement(fallbackDataUrl);
      }
    } else {
      const dataUrl = await readFileAsDataUrl(file);
      img = await loadImageElement(dataUrl);
    }
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  if (!naturalWidth || !naturalHeight) {
    throw new Error("Invalid image dimensions. Please choose a different photo.");
  }

  const cropSize = Math.min(naturalWidth, naturalHeight);
  const sx = Math.max(0, Math.floor((naturalWidth - cropSize) / 2));
  const sy = Math.max(0, Math.floor((naturalHeight - cropSize) / 2));

  const targetSizes = [256, 200, 160, 128];
  const qualitySteps = [0.84, 0.72, 0.6, 0.48];
  const mimeCandidates: Array<"image/webp" | "image/jpeg"> = ["image/webp", "image/jpeg"];

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas image processing is unavailable in this browser.");
  }

  let bestCandidate = "";

  for (const dim of targetSizes) {
    canvas.width = dim;
    canvas.height = dim;
    ctx.clearRect(0, 0, dim, dim);
    ctx.fillStyle = "#121212";
    ctx.fillRect(0, 0, dim, dim);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, dim, dim);

    for (const mime of mimeCandidates) {
      for (const quality of qualitySteps) {
        const encoded = canvas.toDataURL(mime, quality);
        // Some browsers silently fall back to PNG if WebP encoding isn't supported
        if (mime === "image/webp" && !encoded.startsWith("data:image/webp")) {
          break;
        }
        if (!bestCandidate || encoded.length < bestCandidate.length) {
          bestCandidate = encoded;
        }
        if (encoded.length <= MAX_AVATAR_DATA_URI_LENGTH) {
          return encoded;
        }
      }
    }
  }

  if (bestCandidate && bestCandidate.length <= MAX_AVATAR_DATA_URI_LENGTH) {
    return bestCandidate;
  }

  throw new Error("Could not compress this photo small enough for sync. Please try a simpler JPG/PNG photo.");
}

/**
 * Uploads a compressed avatar data URI to ImageKit via the authenticated OVARA backend
 * when ImageKit is configured, otherwise gracefully returns the compact data URI.
 */
export async function uploadAvatarToBackendIfAvailable(
  dataUri: string,
  fileName?: string
): Promise<string> {
  if (!auth.currentUser) {
    return dataUri;
  }
  try {
    const { data } = await api.post<{ url?: string; configured?: boolean }>(
      "/media/upload-avatar",
      { dataUri, fileName },
      { timeout: 12000 }
    );
    if (data?.url && /^https:\/\/.+/i.test(data.url)) {
      return data.url;
    }
  } catch {
    // Gracefully keep compact Firestore-safe WebP data URI if ImageKit is not configured
  }
  return dataUri;
}
