import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { getPool, initDatabase, isDatabaseConfigured } from "../db/index.ts";
import { extractBearerToken, verifyFirebaseIdToken } from "./firebaseAuthMiddleware.ts";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const IS_PROD = process.env.NODE_ENV === "production";

// Ephemeral fallback ONLY for local non-production development
const DEV_EPHEMERAL_SECRET = crypto.randomBytes(32);

function getSigningSecret(): Buffer | null {
  const configured = (process.env.SESSION_SECRET || process.env.JWT_SECRET || "").trim();
  if (configured.length >= 32) {
    return Buffer.from(configured, "utf8");
  }
  if (!IS_PROD && configured.length >= 16) {
    return Buffer.from(configured, "utf8");
  }
  if (IS_PROD) {
    return null;
  }
  return DEV_EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(originalHex, "hex");
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

interface TokenPayload {
  sub: string;
  email: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(input: string): string {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(padLen), "base64").toString("utf8");
}

export function signAuthToken(userId: string, email: string): string {
  const secret = getSigningSecret();
  if (!secret) {
    throw new Error("SESSION_SECRET (32+ chars) is required in production.");
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: userId,
      email,
      iat: now,
      exp: now + SESSION_TTL_SECONDS,
    } satisfies TokenPayload)
  );
  const data = `${header}.${payload}`;
  const sig = crypto.createHmac("sha256", secret).update(data).digest();
  return `${data}.${base64UrlEncode(sig)}`;
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const secret = getSigningSecret();
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) return null;

  try {
    const data = `${header}.${payload}`;
    const expectedSig = crypto.createHmac("sha256", secret).update(data).digest();
    const expectedB64 = Buffer.from(base64UrlEncode(expectedSig), "utf8");
    const actualB64 = Buffer.from(signature, "utf8");
    if (expectedB64.length !== actualB64.length) return null;
    if (!crypto.timingSafeEqual(expectedB64, actualB64)) return null;

    const decoded = JSON.parse(base64UrlDecode(payload)) as Partial<TokenPayload>;
    if (!decoded.sub || !decoded.email || typeof decoded.exp !== "number") return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded as TokenPayload;
  } catch {
    return null;
  }
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 255;
}

export function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export interface AuthenticatedRequest extends Request {
  authUserId?: string;
  authEmail?: string;
  firebaseUid?: string;
}

async function resolvePostgresUserIdForFirebase(email: string, displayName?: string): Promise<string | null> {
  if (!isDatabaseConfigured() || !email) return null;
  await initDatabase();
  const pool = getPool();
  if (!pool) return null;

  const cleanEmail = email.trim().toLowerCase();
  const found = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE email = $1 LIMIT 1`,
    [cleanEmail]
  );
  if (found.rows[0]?.id) {
    return String(found.rows[0].id);
  }

  const safeName = (displayName || cleanEmail.split("@")[0] || "Listener").trim().slice(0, 120);
  const placeholderHash = hashPassword(crypto.randomBytes(24).toString("hex"));
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO users (name, email, password_hash, plan)
     VALUES ($1, $2, $3, 'free')
     ON CONFLICT (email) DO UPDATE SET updated_at = NOW()
     RETURNING id`,
    [safeName, cleanEmail, placeholderHash]
  );
  return inserted.rows[0]?.id ? String(inserted.rows[0].id) : null;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);

  if (!token) {
    res.status(401).json({ error: "Authentication required. Please sign in." });
    return;
  }

  // Primary: independently verify Firebase Authentication ID token
  const firebaseVerified = await verifyFirebaseIdToken(token);
  if (firebaseVerified) {
    if (!firebaseVerified.emailVerified) {
      res.status(403).json({ error: "Please verify your email address before continuing." });
      return;
    }
    req.firebaseUid = firebaseVerified.uid;
    req.authEmail = firebaseVerified.email;
    try {
      const pgUserId = await resolvePostgresUserIdForFirebase(
        firebaseVerified.email,
        firebaseVerified.name
      );
      req.authUserId = pgUserId || firebaseVerified.uid;
    } catch {
      res.status(503).json({ error: "Unable to resolve user account right now." });
      return;
    }
    next();
    return;
  }

  // Legacy HS256 JWT fallback (only when SESSION_SECRET/JWT_SECRET is properly configured or in dev)
  const verified = verifyAuthToken(token);
  if (!verified) {
    res.status(401).json({ error: "Session expired or invalid. Please sign in again." });
    return;
  }

  req.authUserId = verified.sub;
  req.authEmail = verified.email;
  next();
}
