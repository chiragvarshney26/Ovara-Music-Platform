import axios from "axios";
import type {
  LicenseInfo,
  MusicProvider,
  PlaybackAvailability,
  ProviderSearchParams,
  ProviderSearchResult,
  ProviderStatus,
  SongDTO,
} from "./types.ts";

interface SpotifyImage {
  url: string;
  height?: number;
  width?: number;
}

interface SpotifyTrack {
  id: string;
  name: string;
  duration_ms: number;
  explicit?: boolean;
  artists: Array<{ id: string; name: string }>;
  album: {
    id: string;
    name: string;
    release_date?: string;
    images?: SpotifyImage[];
  };
  external_urls?: {
    spotify?: string;
  };
}

export type SpotifyErrorType =
  | "missing_env"
  | "invalid_request"
  | "invalid_client"
  | "invalid_credentials"
  | "forbidden_restriction"
  | "rate_limit"
  | "network_error"
  | "upstream_error";

export class SpotifyApiError extends Error {
  readonly statusCode: number;
  readonly upstreamStatus?: number;
  readonly errorType: SpotifyErrorType;
  readonly endpoint: string;
  readonly authStatus?: number;
  readonly retryAfterSeconds?: number;

  constructor(opts: {
    message: string;
    statusCode: number;
    upstreamStatus?: number;
    errorType: SpotifyErrorType;
    endpoint: string;
    authStatus?: number;
    retryAfterSeconds?: number;
  }) {
    super(opts.message);
    this.name = "SpotifyApiError";
    this.statusCode = opts.statusCode;
    this.upstreamStatus = opts.upstreamStatus;
    this.errorType = opts.errorType;
    this.endpoint = opts.endpoint;
    this.authStatus = opts.authStatus;
    this.retryAfterSeconds = opts.retryAfterSeconds;
  }
}

export interface SpotifyEndpointCheck {
  endpoint: string;
  ok: boolean;
  statusCode?: number;
  errorType?: SpotifyErrorType;
  message: string;
  resultCount?: number;
  sampleName?: string;
  retryAfterSeconds?: number;
}

export interface SpotifyDiagnosticReport {
  timestamp: string;
  envConfigured: {
    clientIdPresent: boolean;
    clientSecretPresent: boolean;
    configured: boolean;
  };
  auth: {
    endpoint: string;
    ok: boolean;
    statusCode?: number;
    errorType?: SpotifyErrorType;
    message: string;
    expiresInSeconds?: number;
    tokenReusedFromCache?: boolean;
  };
  searchCheck: SpotifyEndpointCheck;
  artistCheck: SpotifyEndpointCheck;
  accessRestrictionNote?: string;
}

const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
const SPOTIFY_API_BASE = "https://api.spotify.com/v1";
// Spotify Web API Feb 2026 Development Mode caps GET /v1/search limit at 10.
const SPOTIFY_SEARCH_MAX_LIMIT = 10;
const SPOTIFY_HTTP_TIMEOUT_MS = 10_000;
const SPOTIFY_NETWORK_COOLDOWN_MS = 60_000;

interface RawSpotifyHttpResponse {
  ok: boolean;
  status: number;
  statusText: string;
  retryAfter?: number;
  text: string;
}

function hasProxyEnvConfigured(): boolean {
  return Boolean(
    process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy
  );
}

function extractRetryAfterHeader(val: unknown): number | undefined {
  if (typeof val === "string") {
    const parsed = Number(val);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  if (Array.isArray(val) && val.length > 0) {
    const parsed = Number(val[0]);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

function formatTransportError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const code = err.code ? `${err.code}: ` : "";
    return `${code}${err.message}`.slice(0, 220);
  }
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
    const causeDetail = cause?.code ? ` (${cause.code})` : cause?.message ? ` (${cause.message})` : "";
    return `${err.message}${causeDetail}`.slice(0, 220);
  }
  return "Network request to Spotify failed";
}

async function runFetchRequest(
  url: string,
  opts: { method: "GET" | "POST"; headers: Record<string, string>; body?: string },
  timeoutMs: number
): Promise<RawSpotifyHttpResponse> {
  const res = await fetch(url, {
    method: opts.method,
    headers: opts.headers,
    body: opts.body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text().catch(() => "");
  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText || "",
    retryAfter: extractRetryAfterHeader(res.headers.get("retry-after")),
    text,
  };
}

async function runAxiosRequest(
  url: string,
  opts: { method: "GET" | "POST"; headers: Record<string, string>; body?: string },
  timeoutMs: number
): Promise<RawSpotifyHttpResponse> {
  const res = await axios.request<string>({
    url,
    method: opts.method,
    headers: opts.headers,
    data: opts.body,
    timeout: timeoutMs,
    responseType: "text",
    transformResponse: [(data) => (typeof data === "string" ? data : data == null ? "" : JSON.stringify(data))],
    validateStatus: () => true,
  });
  const text = typeof res.data === "string" ? res.data : JSON.stringify(res.data ?? "");
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    statusText: res.statusText || "",
    retryAfter: extractRetryAfterHeader(res.headers?.["retry-after"]),
    text,
  };
}

/**
 * Resilient HTTP transport for Spotify OAuth & Web API:
 * - Honors HTTPS_PROXY/HTTP_PROXY via axios when present (Node fetch ignores proxy env by default).
 * - Falls back between fetch and axios and retries once on transient network/timeout errors.
 */
async function executeSpotifyHttp(
  url: string,
  opts: { method: "GET" | "POST"; headers: Record<string, string>; body?: string }
): Promise<RawSpotifyHttpResponse> {
  const preferAxios = hasProxyEnvConfigured();
  const transports = preferAxios ? [runAxiosRequest, runFetchRequest] : [runFetchRequest, runAxiosRequest];
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    const transport = transports[Math.min(attempt, transports.length - 1)];
    try {
      return await transport(url, opts, SPOTIFY_HTTP_TIMEOUT_MS);
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
  }
  throw lastError;
}

function readSafeSpotifyError(status: number, statusText: string, rawText: string): string {
  if (!rawText) return statusText || `HTTP ${status}`;
  try {
    const parsed = JSON.parse(rawText) as {
      error?: string | { status?: number; message?: string };
      error_description?: string;
    };
    if (typeof parsed.error === "object" && parsed.error?.message) {
      return String(parsed.error.message).slice(0, 260);
    }
    if (parsed.error_description) {
      return `${parsed.error ? `${parsed.error}: ` : ""}${parsed.error_description}`.slice(0, 260);
    }
    if (typeof parsed.error === "string") {
      return parsed.error.slice(0, 260);
    }
  } catch {
    // Plain text error response from Spotify edge/gateway
  }
  return rawText.replace(/\s+/g, " ").trim().slice(0, 260) || statusText || `HTTP ${status}`;
}

function classifyOAuthError(status: number, rawMessage: string, retryAfter?: number): {
  errorType: SpotifyErrorType;
  message: string;
} {
  const cleanMsg = rawMessage.trim().replace(/\.+$/, "");
  const lower = cleanMsg.toLowerCase();
  if (lower.includes("invalid_client")) {
    return {
      errorType: "invalid_client",
      message: `Spotify rejected client credentials (invalid_client, HTTP ${status}): ${cleanMsg}. Check SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET.`,
    };
  }
  if (lower.includes("invalid_request") || status === 400) {
    return {
      errorType: "invalid_request",
      message: `Spotify OAuth rejected the token request (invalid_request, HTTP ${status}): ${cleanMsg}.`,
    };
  }
  return classifyHttpError(status, rawMessage, retryAfter);
}

function classifyHttpError(status: number, rawMessage: string, retryAfter?: number): {
  errorType: SpotifyErrorType;
  message: string;
} {
  const cleanMsg = rawMessage.trim().replace(/\.+$/, "");
  if (status === 400) {
    return {
      errorType: "invalid_request",
      message: `Spotify rejected the request (400 Invalid Request): ${cleanMsg}.`,
    };
  }
  if (status === 401) {
    return {
      errorType: "invalid_credentials",
      message: `Spotify authentication failed (401): ${cleanMsg}. Verify SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET.`,
    };
  }
  if (status === 403) {
    return {
      errorType: "forbidden_restriction",
      message: `Spotify Web API returned 403 Forbidden: ${cleanMsg}. Verify the app owner has an active Spotify Premium subscription, Web API access is enabled, and the app is not restricted in the Spotify Developer Dashboard.`,
    };
  }
  if (status === 429) {
    const waitNote = retryAfter ? ` Retry after ${retryAfter}s.` : "";
    return {
      errorType: "rate_limit",
      message: `Spotify rate limit reached (429): ${cleanMsg}.${waitNote}`,
    };
  }
  return {
    errorType: "upstream_error",
    message: `Spotify API error (${status}): ${cleanMsg}.`,
  };
}

function logSafeSpotifyEvent(event: {
  stage: "auth" | "api";
  endpoint: string;
  authStatus?: number;
  apiStatus?: number;
  errorType: SpotifyErrorType | "ok";
  message: string;
}): void {
  // Never log clientId, clientSecret, Authorization header, or access token.
  // Skip routine success logs and expected external Spotify plan restrictions (surfaced via /status and API JSON).
  if (event.errorType === "ok" || event.errorType === "forbidden_restriction") return;
  const payload = {
    provider: "spotify",
    stage: event.stage,
    endpoint: event.endpoint,
    ...(event.authStatus !== undefined ? { authStatus: event.authStatus } : {}),
    ...(event.apiStatus !== undefined ? { apiStatus: event.apiStatus } : {}),
    errorType: event.errorType,
    message: event.message,
  };
  console.warn("[SpotifyProvider]", JSON.stringify(payload));
}

/**
 * Spotify Web API Provider (Metadata, Artwork, Artist Discovery & External Links ONLY).
 * Does NOT assume unrestricted full-song audio playback.
 */
export class SpotifyProvider implements MusicProvider {
  readonly id = "spotify" as const;
  readonly name = "Spotify Catalog";

  private tokenCache: { token: string; expiresAt: number } | null = null;
  private tokenInFlight: Promise<{
    token: string;
    statusCode: number;
    reusedFromCache: boolean;
    expiresInSeconds?: number;
  }> | null = null;
  private rateLimitedUntil = 0;
  private forbiddenUntil = 0;
  private networkErrorUntil = 0;
  private loggedForbiddenInWindow = false;
  private lastAuthStatus: number | undefined = undefined;
  private lastSearchState: {
    status: "ok" | "failed" | "untested";
    statusCode?: number;
    tracksReturned?: number;
  } = { status: "untested" };
  private lastError: {
    statusCode?: number;
    errorType?: SpotifyErrorType;
    message?: string;
    endpoint?: string;
    at?: string;
  } | null = null;

  private getCredentials() {
    return {
      clientId: (process.env.SPOTIFY_CLIENT_ID || "").trim(),
      clientSecret: (process.env.SPOTIFY_CLIENT_SECRET || "").trim(),
    };
  }

  isConfigured(): boolean {
    const { clientId, clientSecret } = this.getCredentials();
    return Boolean(clientId && clientSecret);
  }

  /**
   * Returns false temporarily after Spotify returns an app-level 403 restriction,
   * rate limit, or transient network failure so background multi-provider searches
   * stop spamming blocked or unreachable requests.
   * Explicit provider="spotify" queries and /status diagnostics bypass this check.
   */
  isAvailableForAutoSearch(): boolean {
    if (!this.isConfigured()) return false;
    const now = Date.now();
    if (this.rateLimitedUntil > now) return false;
    if (this.forbiddenUntil > now) return false;
    if (this.networkErrorUntil > now) return false;
    return true;
  }

  getAutoSearchSkipReason(): { errorType: SpotifyErrorType; message: string } | null {
    const now = Date.now();
    if (this.forbiddenUntil > now && this.lastError?.message) {
      return {
        errorType: this.lastError.errorType || "forbidden_restriction",
        message: this.lastError.message,
      };
    }
    if (this.rateLimitedUntil > now) {
      const waitSeconds = Math.ceil((this.rateLimitedUntil - now) / 1000);
      return {
        errorType: "rate_limit",
        message: `Spotify rate limit active. Retry after ${waitSeconds}s.`,
      };
    }
    if (this.networkErrorUntil > now) {
      const waitSeconds = Math.ceil((this.networkErrorUntil - now) / 1000);
      return {
        errorType: "network_error",
        message: this.lastError?.message || `Spotify temporarily unreachable. Retry after ${waitSeconds}s.`,
      };
    }
    return null;
  }

  getStatus(): ProviderStatus {
    return {
      id: this.id,
      name: this.name,
      configured: this.isConfigured(),
      supportsFullPlayback: false,
      playbackType: "unavailable",
      capabilities: ["Accurate metadata", "High-res album artwork", "Artist discovery", "Spotify deep links"],
      setupNote: this.isConfigured()
        ? this.lastError?.message
        : "Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in backend env to enable Spotify metadata & artwork lookup.",
    };
  }

  private async getAccessToken(forceRefresh = false): Promise<{
    token: string;
    statusCode: number;
    reusedFromCache: boolean;
    expiresInSeconds?: number;
  }> {
    const { clientId, clientSecret } = this.getCredentials();
    if (!clientId || !clientSecret) {
      const missingMsg = !clientId && !clientSecret
        ? "Missing SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET environment variables."
        : !clientId
        ? "Missing SPOTIFY_CLIENT_ID environment variable."
        : "Missing SPOTIFY_CLIENT_SECRET environment variable.";
      logSafeSpotifyEvent({
        stage: "auth",
        endpoint: SPOTIFY_TOKEN_URL,
        errorType: "missing_env",
        message: missingMsg,
      });
      throw new SpotifyApiError({
        message: missingMsg,
        statusCode: 503,
        errorType: "missing_env",
        endpoint: SPOTIFY_TOKEN_URL,
      });
    }

    if (!forceRefresh && this.tokenCache && this.tokenCache.expiresAt > Date.now() + 30_000) {
      return {
        token: this.tokenCache.token,
        statusCode: this.lastAuthStatus ?? 200,
        reusedFromCache: true,
        expiresInSeconds: Math.max(0, Math.round((this.tokenCache.expiresAt - Date.now()) / 1000)),
      };
    }

    // Deduplicate concurrent token requests so multiple searches share one OAuth exchange.
    if (!forceRefresh && this.tokenInFlight) {
      return this.tokenInFlight;
    }

    const requestPromise = (async () => {
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
      let res: RawSpotifyHttpResponse;
      try {
        res = await executeSpotifyHttp(SPOTIFY_TOKEN_URL, {
          method: "POST",
          headers: {
            Authorization: `Basic ${basic}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ grant_type: "client_credentials" }).toString(),
        });
      } catch (err) {
        const msg = formatTransportError(err);
        this.lastAuthStatus = undefined;
        this.networkErrorUntil = Date.now() + SPOTIFY_NETWORK_COOLDOWN_MS;
        this.lastError = {
          errorType: "network_error",
          message: msg,
          endpoint: SPOTIFY_TOKEN_URL,
          at: new Date().toISOString(),
        };
        logSafeSpotifyEvent({
          stage: "auth",
          endpoint: SPOTIFY_TOKEN_URL,
          errorType: "network_error",
          message: msg,
        });
        throw new SpotifyApiError({
          message: `Network error contacting Spotify authentication server: ${msg}`,
          statusCode: 502,
          errorType: "network_error",
          endpoint: SPOTIFY_TOKEN_URL,
        });
      }

      this.lastAuthStatus = res.status;
      this.networkErrorUntil = 0;

      if (!res.ok) {
        this.tokenCache = null;
        const rawMessage = readSafeSpotifyError(res.status, res.statusText, res.text);
        const retryHeader = res.retryAfter;
        if (res.status === 429 && retryHeader) {
          this.rateLimitedUntil = Date.now() + retryHeader * 1000;
        }
        const classified = classifyOAuthError(res.status, rawMessage, retryHeader);
        this.lastError = {
          statusCode: res.status,
          errorType: classified.errorType,
          message: classified.message,
          endpoint: SPOTIFY_TOKEN_URL,
          at: new Date().toISOString(),
        };
        logSafeSpotifyEvent({
          stage: "auth",
          endpoint: SPOTIFY_TOKEN_URL,
          authStatus: res.status,
          errorType: classified.errorType,
          message: classified.message,
        });
        throw new SpotifyApiError({
          message: classified.message,
          statusCode: res.status === 429 ? 429 : res.status === 400 ? 400 : res.status === 401 ? 401 : 502,
          upstreamStatus: res.status,
          errorType: classified.errorType,
          endpoint: SPOTIFY_TOKEN_URL,
          authStatus: res.status,
          retryAfterSeconds: retryHeader,
        });
      }

      let data: { access_token?: unknown; expires_in?: unknown };
      try {
        data = JSON.parse(res.text) as { access_token?: unknown; expires_in?: unknown };
      } catch {
        data = {};
      }
      if (typeof data.access_token !== "string" || !data.access_token.trim()) {
        const msg = "Spotify token endpoint succeeded but did not return a valid access_token.";
        logSafeSpotifyEvent({
          stage: "auth",
          endpoint: SPOTIFY_TOKEN_URL,
          authStatus: res.status,
          errorType: "upstream_error",
          message: msg,
        });
        throw new SpotifyApiError({
          message: msg,
          statusCode: 502,
          errorType: "upstream_error",
          endpoint: SPOTIFY_TOKEN_URL,
          authStatus: res.status,
        });
      }

      const rawExpiresIn = Number(data.expires_in);
      if (!Number.isFinite(rawExpiresIn) || rawExpiresIn <= 0) {
        const msg = "Spotify token endpoint returned an invalid expires_in value.";
        logSafeSpotifyEvent({
          stage: "auth",
          endpoint: SPOTIFY_TOKEN_URL,
          authStatus: res.status,
          errorType: "upstream_error",
          message: msg,
        });
        throw new SpotifyApiError({
          message: msg,
          statusCode: 502,
          errorType: "upstream_error",
          endpoint: SPOTIFY_TOKEN_URL,
          authStatus: res.status,
        });
      }

      const expiresIn = Math.max(60, Math.round(rawExpiresIn));
      this.tokenCache = {
        token: data.access_token,
        expiresAt: Date.now() + expiresIn * 1000,
      };
      this.lastError = null;
      logSafeSpotifyEvent({
        stage: "auth",
        endpoint: SPOTIFY_TOKEN_URL,
        authStatus: res.status,
        errorType: "ok",
        message: `Client credentials token acquired (expires_in=${expiresIn}s).`,
      });

      return {
        token: data.access_token,
        statusCode: res.status,
        reusedFromCache: false,
        expiresInSeconds: expiresIn,
      };
    })();

    this.tokenInFlight = requestPromise;
    try {
      return await requestPromise;
    } finally {
      if (this.tokenInFlight === requestPromise) {
        this.tokenInFlight = null;
      }
    }
  }

  private async spotifyGet<T>(pathAndQuery: string, allowTokenRetry = true): Promise<{
    data: T;
    statusCode: number;
    authStatus: number;
    endpoint: string;
  }> {
    const endpoint = `${SPOTIFY_API_BASE}${pathAndQuery}`;

    if (this.rateLimitedUntil > Date.now()) {
      const waitSeconds = Math.ceil((this.rateLimitedUntil - Date.now()) / 1000);
      throw new SpotifyApiError({
        message: `Spotify rate limit active. Retry after ${waitSeconds}s.`,
        statusCode: 429,
        upstreamStatus: 429,
        errorType: "rate_limit",
        endpoint,
        authStatus: this.lastAuthStatus,
        retryAfterSeconds: waitSeconds,
      });
    }

    const auth = await this.getAccessToken(false);

    let res: RawSpotifyHttpResponse;
    try {
      res = await executeSpotifyHttp(endpoint, {
        method: "GET",
        headers: { Authorization: `Bearer ${auth.token}` },
      });
    } catch (err) {
      const msg = formatTransportError(err);
      this.networkErrorUntil = Date.now() + 45_000;
      this.lastError = {
        errorType: "network_error",
        message: msg,
        endpoint,
        at: new Date().toISOString(),
      };
      logSafeSpotifyEvent({
        stage: "api",
        endpoint,
        authStatus: auth.statusCode,
        errorType: "network_error",
        message: msg,
      });
      throw new SpotifyApiError({
        message: `Network error contacting Spotify Web API: ${msg}`,
        statusCode: 502,
        errorType: "network_error",
        endpoint,
        authStatus: auth.statusCode,
      });
    }

    if (res.status === 401 && allowTokenRetry) {
      // Cached token may have been invalidated early; refresh once cleanly.
      this.tokenCache = null;
      await this.getAccessToken(true);
      return this.spotifyGet<T>(pathAndQuery, false);
    }

    if (!res.ok) {
      const rawMessage = readSafeSpotifyError(res.status, res.statusText, res.text);
      const retryHeader = res.retryAfter;
      if (res.status === 429 && retryHeader) {
        this.rateLimitedUntil = Date.now() + retryHeader * 1000;
      }
      const classified = classifyHttpError(res.status, rawMessage, retryHeader);
      const isForbiddenCooldown = res.status === 403;
      const shouldLog = !isForbiddenCooldown || !this.loggedForbiddenInWindow;
      if (isForbiddenCooldown) {
        // Pause background auto-search fan-out for 10 minutes after an app-level 403
        this.forbiddenUntil = Date.now() + 10 * 60 * 1000;
        this.loggedForbiddenInWindow = true;
      }
      this.lastError = {
        statusCode: res.status,
        errorType: classified.errorType,
        message: classified.message,
        endpoint,
        at: new Date().toISOString(),
      };
      if (shouldLog) {
        logSafeSpotifyEvent({
          stage: "api",
          endpoint,
          authStatus: auth.statusCode,
          apiStatus: res.status,
          errorType: classified.errorType,
          message: classified.message,
        });
      }
      throw new SpotifyApiError({
        message: classified.message,
        statusCode: res.status === 429 ? 429 : res.status === 400 ? 400 : 502,
        upstreamStatus: res.status,
        errorType: classified.errorType,
        endpoint,
        authStatus: auth.statusCode,
        retryAfterSeconds: retryHeader,
      });
    }

    let data: T;
    try {
      data = JSON.parse(res.text) as T;
    } catch {
      throw new SpotifyApiError({
        message: "Spotify Web API returned invalid JSON payload.",
        statusCode: 502,
        errorType: "upstream_error",
        endpoint,
        authStatus: auth.statusCode,
      });
    }
    this.forbiddenUntil = 0;
    this.networkErrorUntil = 0;
    this.loggedForbiddenInWindow = false;
    this.lastError = null;
    return { data, statusCode: res.status, authStatus: auth.statusCode, endpoint };
  }

  private normalize(track: SpotifyTrack, fallbackGenre?: string): SongDTO {
    const releaseDate = track.album?.release_date || "";
    const bestImage = track.album?.images?.[0]?.url || "";
    const durationMs = track.duration_ms || 0;
    const primaryArtist = track.artists?.[0];

    const license: LicenseInfo = {
      name: "Spotify Metadata Only",
      url: track.external_urls?.spotify,
      attribution: `${track.artists.map((a) => a.name).join(", ")} — Spotify Web API`,
      terms:
        "Metadata, artwork, and external link provided by Spotify. Full-length streaming is unavailable without an authorized Spotify Premium Web Playback SDK session.",
    };

    return {
      id: `spotify:${track.id}`,
      providerTrackId: track.id,
      title: track.name,
      artist: track.artists.map((a) => a.name).join(", ") || "Unknown Artist",
      artistId: `spotify:${primaryArtist?.id || ""}`,
      album: track.album?.name || "Single",
      albumId: `spotify:${track.album?.id || ""}`,
      coverUrl: bestImage,
      durationMs,
      duration: Math.round(durationMs / 1000),
      genre: fallbackGenre || "Catalog",
      explicit: Boolean(track.explicit),
      releaseDate,
      releaseYear: releaseDate ? releaseDate.slice(0, 4) : "",
      audioUrl: "",
      provider: "spotify",
      providerLabel: "Spotify",
      playbackType: "unavailable",
      playbackAvailability: "unavailable",
      verificationStatus: "unverified",
      playbackSource: "none",
      fullTrackStatus: "metadata_only",
      fullPlaybackAvailable: false,
      license,
      externalUrl: track.external_urls?.spotify || `https://open.spotify.com/track/${track.id}`,
    };
  }

  async search(params: ProviderSearchParams): Promise<ProviderSearchResult> {
    if (!this.isConfigured()) {
      throw new SpotifyApiError({
        message: "Missing SPOTIFY_CLIENT_ID and/or SPOTIFY_CLIENT_SECRET environment variables.",
        statusCode: 503,
        errorType: "missing_env",
        endpoint: SPOTIFY_TOKEN_URL,
      });
    }

    const page = Math.max(1, Math.floor(Number(params.page) || 1));
    const limit = Math.min(Math.max(1, Math.floor(Number(params.limit) || SPOTIFY_SEARCH_MAX_LIMIT)), SPOTIFY_SEARCH_MAX_LIMIT);
    const offset = Math.min((page - 1) * limit, 1000);

    const parts: string[] = [];
    if (params.query?.trim()) parts.push(params.query.trim());
    if (params.artist?.trim()) parts.push(`artist:${params.artist.trim()}`);
    if (params.genre && params.genre.toLowerCase() !== "trending") {
      parts.push(`genre:${params.genre.toLowerCase()}`);
    }
    const q = parts.join(" ").trim() || "top hits";

    const qs = new URLSearchParams({
      q,
      type: "track",
      limit: String(limit),
      offset: String(offset),
    });

    try {
      const { data, statusCode } = await this.spotifyGet<{
        tracks?: { items?: SpotifyTrack[]; total?: number; next?: string | null };
      }>(`/search?${qs.toString()}`);

      const items = Array.isArray(data.tracks?.items) ? data.tracks!.items! : [];
      const total = Number(data.tracks?.total ?? offset + items.length);
      this.lastSearchState = { status: "ok", statusCode, tracksReturned: items.length };
      return {
        songs: items.map((t) => this.normalize(t, params.genre)),
        total,
        hasMore: Boolean(data.tracks?.next) && offset + items.length < 1000,
      };
    } catch (err) {
      const spErr = err instanceof SpotifyApiError ? err : null;
      this.lastSearchState = {
        status: "failed",
        statusCode: spErr?.upstreamStatus ?? spErr?.statusCode,
        tracksReturned: 0,
      };
      throw err;
    }
  }

  async getSafeStatus() {
    const report = await this.diagnose();
    const authStatus = !report.envConfigured.configured
      ? "missing_env"
      : report.auth.ok
      ? "ok"
      : "failed";
    const searchStatus = !report.envConfigured.configured || !report.auth.ok
      ? "skipped"
      : report.searchCheck.ok
      ? "ok"
      : "failed";
    const lastErrorCategory = !report.envConfigured.configured
      ? "missing_env"
      : !report.auth.ok
      ? report.auth.errorType ?? "upstream_error"
      : !report.searchCheck.ok
      ? report.searchCheck.errorType ?? "upstream_error"
      : this.lastError?.errorType ?? null;

    return {
      configured: report.envConfigured.configured,
      authenticationStatus: authStatus,
      authStatusCode: report.auth.statusCode ?? null,
      searchStatus,
      searchStatusCode: report.searchCheck.statusCode ?? null,
      tracksReturned: report.searchCheck.resultCount ?? 0,
      lastErrorCategory,
      lastErrorMessage: !report.auth.ok
        ? report.auth.message
        : !report.searchCheck.ok
        ? report.searchCheck.message
        : this.lastError?.message ?? null,
      accessRestrictionNote: report.accessRestrictionNote ?? null,
      providerCapabilities: this.getStatus().capabilities,
      checkedAt: report.timestamp,
      lastObservedSearch: this.lastSearchState,
    };
  }

  async getTrackMetadata(providerTrackId: string): Promise<SongDTO | null> {
    if (!this.isConfigured()) return null;
    const cleanId = providerTrackId.replace(/^spotify:/, "");
    try {
      const { data } = await this.spotifyGet<SpotifyTrack>(`/tracks/${encodeURIComponent(cleanId)}`);
      return this.normalize(data);
    } catch {
      return null;
    }
  }

  async diagnose(): Promise<SpotifyDiagnosticReport> {
    const { clientId, clientSecret } = this.getCredentials();
    const envConfigured = {
      clientIdPresent: Boolean(clientId),
      clientSecretPresent: Boolean(clientSecret),
      configured: Boolean(clientId && clientSecret),
    };

    const emptyCheck = (endpoint: string, message: string): SpotifyEndpointCheck => ({
      endpoint,
      ok: false,
      errorType: envConfigured.configured ? undefined : "missing_env",
      message,
    });

    if (!envConfigured.configured) {
      return {
        timestamp: new Date().toISOString(),
        envConfigured,
        auth: {
          endpoint: SPOTIFY_TOKEN_URL,
          ok: false,
          errorType: "missing_env",
          message: "SPOTIFY_CLIENT_ID and/or SPOTIFY_CLIENT_SECRET are not set in backend runtime env.",
        },
        searchCheck: emptyCheck(`${SPOTIFY_API_BASE}/search?q=Radiohead&type=track&limit=1`, "Skipped — missing credentials."),
        artistCheck: emptyCheck(`${SPOTIFY_API_BASE}/artists/4Z8W4fKeB5YxbusRsdQVPb`, "Skipped — missing credentials."),
      };
    }

    let authResult: SpotifyDiagnosticReport["auth"];
    try {
      const auth = await this.getAccessToken(true);
      authResult = {
        endpoint: SPOTIFY_TOKEN_URL,
        ok: true,
        statusCode: auth.statusCode,
        message: "Spotify Client Credentials token request succeeded.",
        expiresInSeconds: auth.expiresInSeconds,
        tokenReusedFromCache: auth.reusedFromCache,
      };
    } catch (err) {
      const spErr = err instanceof SpotifyApiError ? err : null;
      authResult = {
        endpoint: SPOTIFY_TOKEN_URL,
        ok: false,
        statusCode: spErr?.authStatus ?? spErr?.statusCode,
        errorType: spErr?.errorType ?? "upstream_error",
        message: err instanceof Error ? err.message : "Spotify authentication failed.",
      };
      return {
        timestamp: new Date().toISOString(),
        envConfigured,
        auth: authResult,
        searchCheck: emptyCheck(`${SPOTIFY_API_BASE}/search?q=Radiohead&type=track&limit=1`, "Skipped — auth failed."),
        artistCheck: emptyCheck(`${SPOTIFY_API_BASE}/artists/4Z8W4fKeB5YxbusRsdQVPb`, "Skipped — auth failed."),
      };
    }

    const searchPath = `/search?q=Radiohead&type=track&limit=1`;
    let searchCheck: SpotifyEndpointCheck;
    try {
      const { data, statusCode, endpoint } = await this.spotifyGet<{
        tracks?: { items?: SpotifyTrack[] };
      }>(searchPath, false);
      const first = data.tracks?.items?.[0];
      searchCheck = {
        endpoint,
        ok: true,
        statusCode,
        message: "Spotify track search succeeded.",
        resultCount: data.tracks?.items?.length ?? 0,
        sampleName: first ? `${first.name} — ${first.artists.map((a) => a.name).join(", ")}` : undefined,
      };
    } catch (err) {
      const spErr = err instanceof SpotifyApiError ? err : null;
      searchCheck = {
        endpoint: `${SPOTIFY_API_BASE}${searchPath}`,
        ok: false,
        statusCode: spErr?.upstreamStatus ?? spErr?.statusCode,
        errorType: spErr?.errorType ?? "upstream_error",
        message: err instanceof Error ? err.message : "Spotify search check failed.",
        retryAfterSeconds: spErr?.retryAfterSeconds,
      };
    }

    const artistPath = `/artists/4Z8W4fKeB5YxbusRsdQVPb`;
    let artistCheck: SpotifyEndpointCheck;
    try {
      const { data, statusCode, endpoint } = await this.spotifyGet<{ name?: string }>(artistPath, false);
      artistCheck = {
        endpoint,
        ok: true,
        statusCode,
        message: "Spotify artist lookup succeeded.",
        sampleName: data.name,
      };
    } catch (err) {
      const spErr = err instanceof SpotifyApiError ? err : null;
      artistCheck = {
        endpoint: `${SPOTIFY_API_BASE}${artistPath}`,
        ok: false,
        statusCode: spErr?.upstreamStatus ?? spErr?.statusCode,
        errorType: spErr?.errorType ?? "upstream_error",
        message: err instanceof Error ? err.message : "Spotify artist check failed.",
        retryAfterSeconds: spErr?.retryAfterSeconds,
      };
    }

    const accessRestrictionNote =
      searchCheck.errorType === "forbidden_restriction" || artistCheck.errorType === "forbidden_restriction"
        ? "Token authentication works, but Spotify rejected catalog API access with 403 Forbidden. Under Spotify's current Development Mode rules, verify that (1) the app owner account has an active Spotify Premium subscription, (2) Web API is enabled in the Spotify Developer Dashboard app settings, and (3) no app-level restriction or block applies."
        : undefined;

    return {
      timestamp: new Date().toISOString(),
      envConfigured,
      auth: authResult,
      searchCheck,
      artistCheck,
      accessRestrictionNote,
    };
  }

  async searchArtists(query: string, limit = 10): Promise<Array<{
    id: string;
    name: string;
    genres: string[];
    coverUrl: string;
    externalUrl?: string;
  }>> {
    if (!this.isConfigured() || !this.isAvailableForAutoSearch()) return [];
    const qs = new URLSearchParams({
      q: query.trim(),
      type: "artist",
      limit: String(Math.min(Math.max(1, limit), SPOTIFY_SEARCH_MAX_LIMIT)),
    });
    const { data } = await this.spotifyGet<{
      artists?: {
        items?: Array<{
          id: string;
          name: string;
          genres?: string[];
          images?: SpotifyImage[];
          external_urls?: { spotify?: string };
        }>;
      };
    }>(`/search?${qs.toString()}`);

    return (data.artists?.items || []).map((a) => ({
      id: a.id,
      name: a.name,
      genres: a.genres || [],
      coverUrl: a.images?.[0]?.url || "",
      externalUrl: a.external_urls?.spotify,
    }));
  }

  async getArtistAlbums(artistId: string, maxPages = 4): Promise<Array<{
    id: string;
    title: string;
    artist: string;
    releaseDate: string;
    releaseType: "album" | "single" | "ep" | "compilation";
    coverUrl: string;
    totalTracks: number;
    externalUrl?: string;
  }>> {
    if (!this.isConfigured() || !this.isAvailableForAutoSearch()) return [];
    const cleanId = artistId.replace(/^spotify:/, "");
    const results: Array<{
      id: string;
      title: string;
      artist: string;
      releaseDate: string;
      releaseType: "album" | "single" | "ep" | "compilation";
      coverUrl: string;
      totalTracks: number;
      externalUrl?: string;
    }> = [];

    let offset = 0;
    const pageSize = 20;
    for (let page = 0; page < maxPages; page++) {
      const qs = new URLSearchParams({
        include_groups: "album,single,appears_on,compilation",
        limit: String(pageSize),
        offset: String(offset),
        market: "IN",
      });
      const { data } = await this.spotifyGet<{
        items?: Array<{
          id: string;
          name: string;
          album_type?: string;
          release_date?: string;
          total_tracks?: number;
          images?: SpotifyImage[];
          artists?: Array<{ id: string; name: string }>;
          external_urls?: { spotify?: string };
        }>;
        next?: string | null;
      }>(`/artists/${encodeURIComponent(cleanId)}/albums?${qs.toString()}`);

      const items = data.items || [];
      for (const alb of items) {
        const typeRaw = (alb.album_type || "album").toLowerCase();
        const releaseType =
          typeRaw === "single"
            ? "single"
            : typeRaw === "compilation"
            ? "compilation"
            : "album";
        results.push({
          id: alb.id,
          title: alb.name,
          artist: (alb.artists || []).map((a) => a.name).join(", ") || "Artist",
          releaseDate: alb.release_date || "",
          releaseType,
          coverUrl: alb.images?.[0]?.url || "",
          totalTracks: alb.total_tracks || 0,
          externalUrl: alb.external_urls?.spotify,
        });
      }
      if (!data.next || items.length < pageSize) break;
      offset += pageSize;
    }
    return results;
  }

  async getAlbumTracks(
    albumMeta: {
      id: string;
      title: string;
      releaseDate?: string;
      coverUrl?: string;
      genre?: string;
    },
    maxPages = 5
  ): Promise<SongDTO[]> {
    if (!this.isConfigured() || !this.isAvailableForAutoSearch()) return [];
    const cleanId = albumMeta.id.replace(/^spotify:/, "");
    const songs: SongDTO[] = [];
    let offset = 0;
    const pageSize = 50;

    for (let page = 0; page < maxPages; page++) {
      const qs = new URLSearchParams({ limit: String(pageSize), offset: String(offset), market: "IN" });
      const { data } = await this.spotifyGet<{
        items?: Array<{
          id: string;
          name: string;
          duration_ms: number;
          artists: Array<{ id: string; name: string }>;
          external_urls?: { spotify?: string };
        }>;
        next?: string | null;
      }>(`/albums/${encodeURIComponent(cleanId)}/tracks?${qs.toString()}`);

      const items = data.items || [];
      for (const item of items) {
        songs.push(
          this.normalize(
            {
              id: item.id,
              name: item.name,
              duration_ms: item.duration_ms || 0,
              artists: item.artists || [],
              album: {
                id: cleanId,
                name: albumMeta.title,
                release_date: albumMeta.releaseDate,
                images: albumMeta.coverUrl ? [{ url: albumMeta.coverUrl }] : [],
              },
              external_urls: item.external_urls,
            },
            albumMeta.genre
          )
        );
      }
      if (!data.next || items.length < pageSize) break;
      offset += pageSize;
    }
    return songs;
  }

  async getNewReleases(country = "IN", limit = 20): Promise<Array<{
    id: string;
    title: string;
    artist: string;
    releaseDate: string;
    releaseType: "album" | "single" | "ep" | "compilation";
    coverUrl: string;
    totalTracks: number;
    externalUrl?: string;
  }>> {
    if (!this.isConfigured() || !this.isAvailableForAutoSearch()) return [];
    const qs = new URLSearchParams({
      country,
      limit: String(Math.min(Math.max(1, limit), 20)),
    });
    const { data } = await this.spotifyGet<{
      albums?: {
        items?: Array<{
          id: string;
          name: string;
          album_type?: string;
          release_date?: string;
          total_tracks?: number;
          images?: SpotifyImage[];
          artists?: Array<{ id: string; name: string }>;
          external_urls?: { spotify?: string };
        }>;
      };
    }>(`/browse/new-releases?${qs.toString()}`);

    return (data.albums?.items || []).map((alb) => ({
      id: alb.id,
      title: alb.name,
      artist: (alb.artists || []).map((a) => a.name).join(", ") || "Artist",
      releaseDate: alb.release_date || "",
      releaseType: alb.album_type === "single" ? "single" : alb.album_type === "compilation" ? "compilation" : "album",
      coverUrl: alb.images?.[0]?.url || "",
      totalTracks: alb.total_tracks || 0,
      externalUrl: alb.external_urls?.spotify,
    }));
  }

  getPlaybackAvailability(_track: SongDTO): PlaybackAvailability {
    return {
      playable: false,
      playbackType: "unavailable",
      fullPlaybackAvailable: false,
      audioUrl: "",
      reason: "Spotify API provides metadata and external links only; full playback is unavailable directly in OVARA.",
    };
  }

  getArtwork(track: SongDTO): string {
    return track.coverUrl;
  }

  getLicenseInfo(track: SongDTO): LicenseInfo {
    return track.license;
  }
}

export const sharedSpotifyProvider = new SpotifyProvider();
