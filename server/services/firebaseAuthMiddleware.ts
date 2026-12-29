import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import type { NextFunction, Request, Response } from "express";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_ADMIN_EMAIL = "chirag.varshney_cs24@gla.ac.in";

function resolveFirebaseProjectId(): string {
  const explicitServerOverride = (process.env.FIREBASE_PROJECT_ID || "").trim();
  if (explicitServerOverride) return explicitServerOverride;

  try {
    const configPath = path.resolve(__dirname, "../../firebase-applet-config.json");
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as { projectId?: string };
      if (parsed.projectId?.trim()) return parsed.projectId.trim();
    }
  } catch {
    // Non-fatal fallback
  }

  return (
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    ""
  ).trim();
}

function getAdminEmailAllowlist(): Set<string> {
  const extra = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set([DEFAULT_ADMIN_EMAIL, ...extra]);
}

let cachedAdminApp: App | null = null;

function getFirebaseAdminApp(): App | null {
  if (cachedAdminApp) return cachedAdminApp;
  const projectId = resolveFirebaseProjectId();
  if (!projectId) return null;

  cachedAdminApp = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return cachedAdminApp;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  isAdmin: boolean;
  decoded: DecodedIdToken;
}

export interface FirebaseAuthRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token && token.length >= 20 && token.length <= 8192 ? token : null;
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser | null> {
  if (!token) return null;
  const app = getFirebaseAdminApp();
  if (!app) return null;

  try {
    // Never pass checkRevoked = true here so verification works across Spark/Starter projects without IAM dependencies.
    const decoded = await getAuth(app).verifyIdToken(token);
    if (!decoded?.uid) return null;
    const email = typeof decoded.email === "string" ? decoded.email.trim().toLowerCase() : "";
    const emailVerified = decoded.email_verified === true;
    const admins = getAdminEmailAllowlist();
    const isAdmin = emailVerified && Boolean(email && admins.has(email));

    return {
      uid: decoded.uid,
      email,
      emailVerified,
      name: typeof decoded.name === "string" ? decoded.name : undefined,
      isAdmin,
      decoded,
    };
  } catch {
    return null;
  }
}

export async function tryAuthenticateFirebase(req: FirebaseAuthRequest): Promise<VerifiedFirebaseUser | null> {
  if (req.firebaseUser) return req.firebaseUser;
  const token = extractBearerToken(req);
  if (!token) return null;
  const verified = await verifyFirebaseIdToken(token);
  if (verified) {
    req.firebaseUser = verified;
  }
  return verified;
}

export async function requireFirebaseAuth(
  req: FirebaseAuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: "Authentication required. Please sign in." });
    return;
  }

  const verified = await verifyFirebaseIdToken(token);
  if (!verified) {
    res.status(401).json({ error: "Invalid or expired authentication token." });
    return;
  }

  req.firebaseUser = verified;
  next();
}

export async function requireVerifiedFirebaseAuth(
  req: FirebaseAuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: "Authentication required. Please sign in." });
    return;
  }

  const verified = await verifyFirebaseIdToken(token);
  if (!verified) {
    res.status(401).json({ error: "Invalid or expired authentication token." });
    return;
  }
  if (!verified.emailVerified) {
    res.status(403).json({ error: "Email verification required." });
    return;
  }

  req.firebaseUser = verified;
  next();
}

export async function requireFirebaseAdmin(
  req: FirebaseAuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  const verified = await verifyFirebaseIdToken(token);
  if (!verified) {
    res.status(401).json({ error: "Invalid or expired authentication token." });
    return;
  }
  if (!verified.isAdmin) {
    res.status(403).json({ error: "Administrator access required." });
    return;
  }

  req.firebaseUser = verified;
  next();
}
