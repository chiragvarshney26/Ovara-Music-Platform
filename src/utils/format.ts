export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function isLocalhostUrl(url: string): boolean {
  try {
    if (!/^https?:\/\//i.test(url)) return false;
    const parsed = new URL(url);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function isRemoteFrontendOrigin(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
}

export function normalizeApiBaseUrl(raw?: string | null): string {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "/api";
  if (trimmed.startsWith("/")) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * Resolves the active API base URL with clear precedence:
 * 1. Explicit runtime override saved via Settings (`localStorage.ovara_api_base_url`)
 * 2. Build-time environment variable (`VITE_API_BASE_URL`, e.g. http://localhost:4000/api/v1 or https://api.example.com/api/v1)
 * 3. Same-origin `/api` fallback (served by OVARA's Express server)
 *
 * When the frontend is running on a remote HTTPS origin (e.g. AI Studio preview),
 * a `http://localhost:*` URL cannot be reached directly by the cloud preview.
 */
export const DEFAULT_API_BASE_URL = normalizeApiBaseUrl(
  (import.meta.env.VITE_API_BASE_URL as string | undefined) || "/api"
);

export function getApiBaseUrl(): string {
  try {
    const custom = localStorage.getItem("ovara_api_base_url");
    if (custom && custom.trim()) {
      return normalizeApiBaseUrl(custom);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_API_BASE_URL;
}

export function getApiUrlSource(): "override" | "env" | "default" {
  try {
    const custom = localStorage.getItem("ovara_api_base_url");
    if (custom && custom.trim()) return "override";
  } catch {
    // ignore storage errors
  }
  if (import.meta.env.VITE_API_BASE_URL) return "env";
  return "default";
}

export function isUnreachableLocalTargetFromRemote(targetUrl: string): boolean {
  return isRemoteFrontendOrigin() && isLocalhostUrl(targetUrl);
}
