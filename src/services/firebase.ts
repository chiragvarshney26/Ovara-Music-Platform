import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from "firebase/firestore";
import defaultFirebaseConfig from "../../firebase-applet-config.json";

function readPublicEnv(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^["']|["']$/g, "").trim();
}

function resolveFirebaseConfig() {
  const envProjectId = readPublicEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID);
  const envAppId = readPublicEnv(import.meta.env.VITE_FIREBASE_APP_ID);
  const envApiKey = readPublicEnv(import.meta.env.VITE_FIREBASE_API_KEY);
  const envAuthDomain = readPublicEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN);
  const envDatabaseId = readPublicEnv(import.meta.env.VITE_FIREBASE_DATABASE_ID);
  const envStorageBucket = readPublicEnv(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET);
  const envMessagingSenderId = readPublicEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID);

  const hasProvisionedConfig = Boolean(
    defaultFirebaseConfig.projectId &&
      defaultFirebaseConfig.apiKey &&
      defaultFirebaseConfig.appId &&
      defaultFirebaseConfig.firestoreDatabaseId
  );

  // Only allow env vars to override the provisioned firebase-applet-config.json when a
  // complete, matching-database configuration is explicitly supplied. This prevents stale
  // or partial VITE_FIREBASE_* variables from another project from causing 404/offline errors.
  const hasCompleteEnvConfig = Boolean(
    envProjectId && envApiKey && envAppId && envDatabaseId
  );

  if (hasCompleteEnvConfig) {
    return {
      projectId: envProjectId,
      appId: envAppId,
      apiKey: envApiKey,
      authDomain: envAuthDomain || `${envProjectId}.firebaseapp.com`,
      firestoreDatabaseId: envDatabaseId,
      storageBucket: envStorageBucket || `${envProjectId}.firebasestorage.app`,
      messagingSenderId: envMessagingSenderId || defaultFirebaseConfig.messagingSenderId,
    };
  }

  if (hasProvisionedConfig) {
    return {
      projectId: defaultFirebaseConfig.projectId,
      appId: defaultFirebaseConfig.appId,
      apiKey: defaultFirebaseConfig.apiKey,
      authDomain: defaultFirebaseConfig.authDomain,
      firestoreDatabaseId: defaultFirebaseConfig.firestoreDatabaseId,
      storageBucket: defaultFirebaseConfig.storageBucket,
      messagingSenderId: defaultFirebaseConfig.messagingSenderId,
    };
  }

  return {
    projectId: envProjectId || defaultFirebaseConfig.projectId,
    appId: envAppId || defaultFirebaseConfig.appId,
    apiKey: envApiKey || defaultFirebaseConfig.apiKey,
    authDomain: envAuthDomain || defaultFirebaseConfig.authDomain,
    firestoreDatabaseId: envDatabaseId || defaultFirebaseConfig.firestoreDatabaseId,
    storageBucket: envStorageBucket || defaultFirebaseConfig.storageBucket,
    messagingSenderId: envMessagingSenderId || defaultFirebaseConfig.messagingSenderId,
  };
}

const firebaseConfig = resolveFirebaseConfig();

export const ADMIN_EMAIL = "chirag.varshney_cs24@gla.ac.in";
export const firebaseProjectId = firebaseConfig.projectId;
export const firestoreDatabaseId = firebaseConfig.firestoreDatabaseId;

const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

function createFirestoreInstance(firebaseApp: FirebaseApp, databaseId: string): Firestore {
  try {
    // Use auto-detect long polling (the SDK default) instead of hard-forcing legacy long polling
    // so WebChannel streaming works normally while still falling back on restrictive proxies.
    return initializeFirestore(
      firebaseApp,
      {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
      },
      databaseId
    );
  } catch {
    return getFirestore(firebaseApp, databaseId);
  }
}

export const db: Firestore = createFirestoreInstance(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isOfflineFirestoreError(error: unknown): boolean {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code || "")
      : "";
  const msg = error instanceof Error ? error.message : String(error || "");
  return (
    code === "unavailable" ||
    /client is offline|unavailable|network-request-failed|failed to get document because the client is offline/i.test(
      msg
    )
  );
}

let pendingEnableNetwork: Promise<void> | null = null;
let lastEnableNetworkAttemptMs = 0;

export async function ensureFirestoreOnline(force = false): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return;
  }
  const now = Date.now();
  if (!force && now - lastEnableNetworkAttemptMs < 3000) {
    return;
  }
  if (pendingEnableNetwork) {
    return pendingEnableNetwork;
  }
  lastEnableNetworkAttemptMs = now;
  pendingEnableNetwork = enableNetwork(db)
    .catch(() => {
      // Non-fatal if network state is already active or transitioning
    })
    .finally(() => {
      pendingEnableNetwork = null;
    });
  return pendingEnableNetwork;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function toFirestoreDocId(rawId: string): string {
  const cleaned = String(rawId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_\-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const limited = cleaned.slice(0, 128);
  return limited || `doc_${Date.now()}`;
}

export function isQuotaExceededError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /quota exceeded/i.test(msg);
}

async function checkFirestoreConfigViaRest(): Promise<"valid" | "invalid" | "unreachable"> {
  if (typeof fetch === "undefined") return "unreachable";
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 4500) : null;
  try {
    const restUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(
      firebaseConfig.firestoreDatabaseId
    )}/documents/test/connection?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
    const res = await fetch(restUrl, {
      method: "GET",
      signal: controller?.signal,
    });
    // 200 or 403 proves the project, API key, and named Firestore database exist and respond.
    if (res.status === 200 || res.status === 403) return "valid";
    if (res.status === 400 || res.status === 404) return "invalid";
    return "unreachable";
  } catch {
    return "unreachable";
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
}

async function testConnection() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      await new Promise((resolve) => setTimeout(resolve, 1800));
      try {
        await ensureFirestoreOnline(true);
        await getDocFromServer(doc(db, "test", "connection"));
      } catch (retryError) {
        if (
          isOfflineFirestoreError(retryError) &&
          (typeof navigator === "undefined" || navigator.onLine !== false)
        ) {
          const restState = await checkFirestoreConfigViaRest();
          if (restState === "invalid") {
            console.error("Please check your Firebase configuration.");
          }
        }
      }
    }
  }
}

void testConnection();
