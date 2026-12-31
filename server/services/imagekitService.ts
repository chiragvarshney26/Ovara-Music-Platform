import crypto from "crypto";

export interface ImageKitConfigStatus {
  configured: boolean;
  urlEndpoint: string;
  publicKeyPresent: boolean;
}

export interface ImageKitUploadAuthParams {
  token: string;
  expire: number;
  signature: string;
  publicKey: string;
  urlEndpoint: string;
}

export interface ImageKitAvatarUploadResult {
  fileId: string;
  url: string;
  name: string;
}

function readImageKitEnv() {
  const publicKey = (process.env.IMAGEKIT_PUBLIC_KEY || "").trim();
  const privateKey = (process.env.IMAGEKIT_PRIVATE_KEY || "").trim();
  const urlEndpoint = (process.env.IMAGEKIT_URL_ENDPOINT || "").trim().replace(/\/+$/, "");
  return { publicKey, privateKey, urlEndpoint };
}

export function isImageKitConfigured(): boolean {
  const { publicKey, privateKey, urlEndpoint } = readImageKitEnv();
  return Boolean(publicKey && privateKey && /^https:\/\/.+/.test(urlEndpoint));
}

export function getImageKitStatus(): ImageKitConfigStatus {
  const { publicKey, privateKey, urlEndpoint } = readImageKitEnv();
  return {
    configured: Boolean(publicKey && privateKey && /^https:\/\/.+/.test(urlEndpoint)),
    urlEndpoint,
    publicKeyPresent: Boolean(publicKey),
  };
}

export function getImageKitAuthParams(): ImageKitUploadAuthParams | null {
  const { publicKey, privateKey, urlEndpoint } = readImageKitEnv();
  if (!publicKey || !privateKey || !/^https:\/\/.+/.test(urlEndpoint)) {
    return null;
  }

  const token = crypto.randomUUID();
  const expire = Math.floor(Date.now() / 1000) + 60 * 10; // 10 minutes
  const signature = crypto
    .createHmac("sha1", privateKey)
    .update(`${token}${expire}`)
    .digest("hex");

  return {
    token,
    expire,
    signature,
    publicKey,
    urlEndpoint,
  };
}

export async function uploadAvatarToImageKit(params: {
  userId: string;
  dataUri: string;
  fileName?: string;
}): Promise<ImageKitAvatarUploadResult> {
  const { privateKey, urlEndpoint } = readImageKitEnv();
  if (!privateKey || !/^https:\/\/.+/.test(urlEndpoint)) {
    throw new Error("ImageKit is not configured on the server.");
  }

  const cleanDataUri = String(params.dataUri || "").trim();
  const match = cleanDataUri.match(/^data:(image\/(?:webp|png|jpeg|jpg|gif));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new Error("Invalid avatar image data URI.");
  }
  if (cleanDataUri.length > 750_000) {
    throw new Error("Avatar image exceeds maximum allowed size.");
  }

  const safeUid = String(params.userId || "user")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .slice(0, 64);
  const ext = match[1].toLowerCase().includes("png")
    ? "png"
    : match[1].toLowerCase().includes("gif")
      ? "gif"
      : match[1].toLowerCase().includes("webp")
        ? "webp"
        : "jpg";
  const fileName = params.fileName
    ? params.fileName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80)
    : `avatar_${safeUid}_${Date.now()}.${ext}`;

  const form = new FormData();
  form.append("file", cleanDataUri);
  form.append("fileName", fileName);
  form.append("folder", "/ovara/avatars");
  form.append("useUniqueFileName", "true");
  form.append("tags", `ovara,avatar,${safeUid}`);

  const basicAuth = Buffer.from(`${privateKey}:`).toString("base64");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const resp = await fetch("https://upload.imagekit.io/api/v1/files/upload", {
      method: "POST",
      headers: {
        Authorization: `Basic ${basicAuth}`,
      },
      body: form,
      signal: controller.signal,
    });

    const payload = (await resp.json().catch(() => null)) as {
      fileId?: string;
      url?: string;
      name?: string;
      message?: string;
    } | null;

    if (!resp.ok || !payload?.url) {
      throw new Error(payload?.message || `ImageKit upload failed (${resp.status})`);
    }

    return {
      fileId: String(payload.fileId || ""),
      url: String(payload.url),
      name: String(payload.name || fileName),
    };
  } finally {
    clearTimeout(timer);
  }
}
