import axios from "axios";
import { auth } from "./firebase";
import {
  getApiBaseUrl,
  isLocalhostUrl,
  isRemoteFrontendOrigin,
} from "../utils/format";
import { isHtmlPayload, normalizeErrorMessage } from "../utils/errorUtils";

/**
 * Centralized Axios API client for OVARA.
 *
 * Precedence:
 *  1. Runtime override set in Settings (stored in localStorage `ovara_api_base_url`)
 *  2. Environment variable `VITE_API_BASE_URL`
 *     - Local dev: `VITE_API_BASE_URL=http://localhost:4000/api/v1`
 *     - Production / AI Studio preview: `https://<your-backend-host>/api/v1`
 *  3. Same-origin `/api` served by the built-in Express backend.
 */
export const API_BASE_URL = getApiBaseUrl();

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 20000,
  headers: {
    "Content-Type": "application/json",
  },
});

function isPublicReadOnlyRequest(method?: string, url?: string): boolean {
  if ((method || "get").toLowerCase() !== "get" || !url) return false;
  const path = url.split("?")[0].toLowerCase();
  if (path.includes("/playback")) return false;
  return (
    path.startsWith("/music/") ||
    path.startsWith("/bhakti/") ||
    path.startsWith("/catalog/") ||
    path === "/lyrics" ||
    path === "/health" ||
    path === "/ai-dj/artists"
  );
}

api.interceptors.request.use(async (config) => {
  config.baseURL = getApiBaseUrl();
  let bearer = inMemoryAuthToken;
  if (!bearer && auth.currentUser && !isPublicReadOnlyRequest(config.method, config.url)) {
    try {
      bearer = await auth.currentUser.getIdToken();
    } catch {
      bearer = null;
    }
  }
  if (bearer) {
    config.headers.Authorization = `Bearer ${bearer}`;
  }
  return config;
});

api.interceptors.response.use((response) => {
  const responseType = response.config?.responseType;
  if (
    responseType !== "blob" &&
    responseType !== "arraybuffer" &&
    isHtmlPayload(response.data)
  ) {
    throw new Error(
      `API endpoint returned HTML instead of JSON (${getApiBaseUrl()}). Verify backend routing or VITE_API_BASE_URL.`
    );
  }
  return response;
});

export function extractApiError(
  error: unknown,
  fallback = "Something went wrong. Please try again."
): string {
  const safeFallback = normalizeErrorMessage(fallback, "Something went wrong. Please try again.");

  if (axios.isAxiosError(error)) {
    const rawData = error.response?.data;
    if (isHtmlPayload(rawData)) {
      return `The OVARA backend endpoint (${getApiBaseUrl()}) returned an HTML page instead of JSON. Verify your backend deployment or VITE_API_BASE_URL.`;
    }

    const bodyMessage = normalizeErrorMessage(rawData, "");
    if (bodyMessage) {
      return bodyMessage;
    }

    if (error.code === "ECONNABORTED") {
      return "Request timed out while contacting the OVARA backend server.";
    }

    if (!error.response) {
      const target = getApiBaseUrl();
      if (isRemoteFrontendOrigin() && isLocalhostUrl(target)) {
        return `Cannot reach ${target} from this remote HTTPS preview. Expose your local server with a secure HTTPS tunnel (e.g., ngrok or Cloudflare Tunnel), deploy it to a public HTTPS URL, or reset the API URL in Settings to /api.`;
      }
      if (error.message === "Network Error") {
        return `Cannot reach the OVARA backend server at ${target}. Check that the server is running and allows CORS from ${typeof window !== "undefined" ? window.location.origin : "this origin"}.`;
      }
      return `Cannot reach the OVARA backend server (${target}). Verify the API URL in Settings.`;
    }

    if (error.response.status === 404) {
      return `Endpoint not found on ${getApiBaseUrl()} (HTTP 404). Verify whether your backend uses /api or /api/v1.`;
    }
    if (error.response.status === 401 || error.response.status === 403) {
      return `Backend rejected this request (HTTP ${error.response.status}). Check your authentication or API credentials.`;
    }
    if (error.response.status === 429) {
      return "Too many requests right now. Please wait a moment and try again.";
    }
    if (error.response.status >= 500) {
      return `OVARA backend server encountered an error (HTTP ${error.response.status}). Please try again shortly.`;
    }
  }

  return normalizeErrorMessage(error, safeFallback);
}

export interface ConnectionTestResult {
  ok: boolean;
  url: string;
  latencyMs: number;
  statusCode?: number;
  aiConfigured?: boolean;
  providers?: string[];
  postgresConfigured?: boolean;
  message: string;
}

/**
 * Tests connectivity against `<targetUrl>/health` without mutating stored settings
 * unless the caller saves explicitly.
 */
export async function testBackendConnection(targetUrl: string): Promise<ConnectionTestResult> {
  const base = targetUrl.trim().replace(/\/+$/, "") || "/api";
  const started = performance.now();

  if (isRemoteFrontendOrigin() && isLocalhostUrl(base)) {
    return {
      ok: false,
      url: base,
      latencyMs: 0,
      message: `Remote preview (${window.location.origin}) cannot access ${base}. Use an HTTPS tunnel, a deployed backend URL, or reset to /api.`,
    };
  }

  try {
    const res = await axios.get(`${base}/health`, {
      timeout: 8000,
      headers: { "Content-Type": "application/json" },
    });
    const latencyMs = Math.round(performance.now() - started);
    const data = (res.data || {}) as {
      ok?: boolean;
      aiConfigured?: boolean;
      providers?: string[];
      postgresConfigured?: boolean;
    };
    return {
      ok: true,
      url: base,
      latencyMs,
      statusCode: res.status,
      aiConfigured: data.aiConfigured,
      providers: data.providers,
      postgresConfigured: data.postgresConfigured,
      message: `Connected to ${base}/health (${res.status} · ${latencyMs}ms)${
        data.aiConfigured ? " · AI DJ ready" : ""
      }.`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const statusCode = axios.isAxiosError(err) ? err.response?.status : undefined;
    return {
      ok: false,
      url: base,
      latencyMs,
      statusCode,
      message: extractApiError(err, `Could not reach ${base}/health.`),
    };
  }
}
