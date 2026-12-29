/**
 * MusicBrainz API v2 Metadata Client
 * Provides authoritative artist discovery, complete release-group discographies
 * (albums, singles, EPs), ISRCs, recording MBIDs, featured/collaborating artist credits,
 * and release dates across countries/editions.
 *
 * Enforces MusicBrainz API etiquette (>= 1.1s spacing per request + User-Agent)
 * and exponential backoff retries for 429 / 503 / transient network errors.
 */

export interface MusicBrainzArtist {
  mbid: string;
  name: string;
  country?: string;
  disambiguation?: string;
  tags: string[];
}

export interface MusicBrainzReleaseGroup {
  mbid: string;
  title: string;
  primaryType: "Album" | "Single" | "EP" | "Other";
  secondaryTypes: string[];
  firstReleaseDate: string;
  artistCreditName: string;
  collaboratingArtists: string[];
  coverArtUrl: string;
}

export interface MusicBrainzRecordingTrack {
  recordingMbid: string;
  isrc?: string;
  title: string;
  durationMs: number;
  artistCreditName: string;
  collaboratingArtists: string[];
  releaseMbid: string;
  releaseTitle: string;
  releaseDate: string;
  releaseCountry: string;
  releaseType: "album" | "single" | "ep" | "compilation";
  edition: string;
  coverArtUrl: string;
}

export class MusicBrainzProviderError extends Error {
  readonly statusCode: number;
  readonly retryable: boolean;

  constructor(message: string, statusCode: number, retryable = false) {
    super(message);
    this.name = "MusicBrainzProviderError";
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

const MB_API_BASE = "https://musicbrainz.org/ws/2";
const USER_AGENT = "OVARA-Music-Discovery/1.0 (https://ovara.app)";

function mapReleaseType(primary?: string, secondary?: string[]): "album" | "single" | "ep" | "compilation" {
  const sec = (secondary || []).map((s) => s.toLowerCase());
  if (sec.includes("compilation")) return "compilation";
  const p = (primary || "").toLowerCase();
  if (p === "single") return "single";
  if (p === "ep") return "ep";
  return "album";
}

function normalizeArtistCredits(
  credits?: Array<{ name?: string; artist?: { name?: string }; joinphrase?: string }>
): { display: string; list: string[] } {
  if (!Array.isArray(credits) || credits.length === 0) {
    return { display: "Unknown Artist", list: [] };
  }
  let display = "";
  const list: string[] = [];
  const seen = new Set<string>();

  for (const c of credits) {
    const nm = (c.name || c.artist?.name || "").trim();
    if (nm) {
      display += nm;
      const lower = nm.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        list.push(nm);
      }
    }
    if (c.joinphrase) display += c.joinphrase;
  }
  return {
    display: display.trim() || list[0] || "Unknown Artist",
    list,
  };
}

export class MusicBrainzClient {
  private fetchImpl: typeof fetch = fetch;
  private lastRequestAt = 0;
  private minSpacingMs = 1100;
  private queue: Promise<void> = Promise.resolve();

  setFetchImpl(fn: typeof fetch, minSpacingMs = 10): void {
    this.fetchImpl = fn;
    this.minSpacingMs = minSpacingMs;
  }

  resetFetchImpl(): void {
    this.fetchImpl = fetch;
    this.minSpacingMs = 1100;
  }

  private async scheduleRequest<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.queue;
    this.queue = new Promise<void>((res) => {
      release = res;
    });
    await prev;

    try {
      const waitMs = Math.max(0, this.lastRequestAt + this.minSpacingMs - Date.now());
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      this.lastRequestAt = Date.now();
      return await fn();
    } finally {
      release();
    }
  }

  private async mbGet<T>(pathAndQuery: string, maxRetries = 2): Promise<T> {
    return this.scheduleRequest(async () => {
      let attempt = 0;
      let lastErr: unknown;

      while (attempt <= maxRetries) {
        try {
          const url = `${MB_API_BASE}${pathAndQuery}`;
          const res = await this.fetchImpl(url, {
            headers: {
              Accept: "application/json",
              "User-Agent": USER_AGENT,
            },
            signal: AbortSignal.timeout(10_000),
          });

          if (res.status === 429 || res.status === 503 || res.status === 502) {
            const retryAfterSec = Number(res.headers.get("retry-after") || 0) || 1 + attempt;
            const err = new MusicBrainzProviderError(
              `MusicBrainz rate/availability limit (${res.status})`,
              res.status,
              true
            );
            if (attempt < maxRetries) {
              const backoffMs = Math.min(4000, retryAfterSec * (this.minSpacingMs < 100 ? 25 : 800));
              await new Promise((r) => setTimeout(r, backoffMs));
              attempt += 1;
              lastErr = err;
              continue;
            }
            throw err;
          }

          if (!res.ok) {
            throw new MusicBrainzProviderError(
              `MusicBrainz HTTP ${res.status}`,
              res.status,
              res.status >= 500
            );
          }

          return (await res.json()) as T;
        } catch (err) {
          if (err instanceof MusicBrainzProviderError && !err.retryable) {
            throw err;
          }
          lastErr = err;
          if (attempt < maxRetries) {
            const backoffMs = this.minSpacingMs < 100 ? 20 * (attempt + 1) : 600 * Math.pow(2, attempt);
            await new Promise((r) => setTimeout(r, backoffMs));
            attempt += 1;
            continue;
          }
          if (err instanceof MusicBrainzProviderError) throw err;
          throw new MusicBrainzProviderError(
            err instanceof Error ? err.message : "MusicBrainz network error",
            503,
            true
          );
        }
      }

      throw lastErr instanceof Error
        ? lastErr
        : new MusicBrainzProviderError("MusicBrainz request failed", 503, true);
    });
  }

  async searchArtists(query: string, limit = 10): Promise<MusicBrainzArtist[]> {
    const qs = new URLSearchParams({
      query: query.trim(),
      fmt: "json",
      limit: String(Math.min(limit, 25)),
    });
    const data = await this.mbGet<{
      artists?: Array<{
        id: string;
        name: string;
        country?: string;
        disambiguation?: string;
        tags?: Array<{ name: string; count?: number }>;
      }>;
    }>(`/artist/?${qs.toString()}`);

    return (data.artists || []).map((a) => ({
      mbid: a.id,
      name: a.name,
      country: a.country,
      disambiguation: a.disambiguation,
      tags: (a.tags || []).slice(0, 6).map((t) => t.name),
    }));
  }

  async getArtistReleaseGroups(
    artistMbid: string,
    maxPages = 5
  ): Promise<MusicBrainzReleaseGroup[]> {
    const groups: MusicBrainzReleaseGroup[] = [];
    let offset = 0;
    const limit = 100;

    for (let p = 0; p < maxPages; p++) {
      const qs = new URLSearchParams({
        artist: artistMbid,
        type: "album|single|ep",
        inc: "artist-credits",
        limit: String(limit),
        offset: String(offset),
        fmt: "json",
      });

      const data = await this.mbGet<{
        "release-group-count"?: number;
        "release-groups"?: Array<{
          id: string;
          title: string;
          "primary-type"?: string;
          "secondary-types"?: string[];
          "first-release-date"?: string;
          "artist-credit"?: Array<{ name?: string; artist?: { name?: string }; joinphrase?: string }>;
        }>;
      }>(`/release-group?${qs.toString()}`);

      const items = data["release-groups"] || [];
      for (const rg of items) {
        const credits = normalizeArtistCredits(rg["artist-credit"]);
        const pt = rg["primary-type"];
        const primaryType =
          pt === "Single" || pt === "EP" || pt === "Album" ? pt : "Other";
        groups.push({
          mbid: rg.id,
          title: rg.title,
          primaryType,
          secondaryTypes: rg["secondary-types"] || [],
          firstReleaseDate: (rg["first-release-date"] || "").slice(0, 10),
          artistCreditName: credits.display,
          collaboratingArtists: credits.list,
          coverArtUrl: `https://coverartarchive.org/release-group/${rg.id}/front-500`,
        });
      }

      const total = Number(data["release-group-count"] || 0);
      offset += items.length;
      if (items.length < limit || (total > 0 && offset >= total)) break;
    }

    return groups;
  }

  async getReleaseGroupReleasesWithTracks(
    releaseGroupMbid: string,
    defaultCountry = "IN"
  ): Promise<MusicBrainzRecordingTrack[]> {
    const qs = new URLSearchParams({
      "release-group": releaseGroupMbid,
      inc: "recordings+isrcs+artist-credits",
      limit: "25",
      fmt: "json",
    });

    const data = await this.mbGet<{
      releases?: Array<{
        id: string;
        title: string;
        date?: string;
        country?: string;
        disambiguation?: string;
        "release-group"?: { "primary-type"?: string; "secondary-types"?: string[] };
        media?: Array<{
          tracks?: Array<{
            id?: string;
            title: string;
            length?: number;
            recording?: {
              id: string;
              title?: string;
              length?: number;
              isrcs?: string[];
              "artist-credit"?: Array<{ name?: string; artist?: { name?: string }; joinphrase?: string }>;
            };
          }>;
        }>;
        "artist-credit"?: Array<{ name?: string; artist?: { name?: string }; joinphrase?: string }>;
      }>;
    }>(`/release?${qs.toString()}`);

    const tracks: MusicBrainzRecordingTrack[] = [];
    for (const rel of data.releases || []) {
      const releaseCountry = rel.country || defaultCountry;
      const releaseDate = (rel.date || "").slice(0, 10);
      const releaseType = mapReleaseType(
        rel["release-group"]?.["primary-type"],
        rel["release-group"]?.["secondary-types"]
      );
      const edition = rel.disambiguation?.trim() || "Standard";
      const relCredits = normalizeArtistCredits(rel["artist-credit"]);

      for (const medium of rel.media || []) {
        for (const tr of medium.tracks || []) {
          const rec = tr.recording;
          if (!rec?.id) continue;
          const trackCredits = rec["artist-credit"]
            ? normalizeArtistCredits(rec["artist-credit"])
            : relCredits;

          tracks.push({
            recordingMbid: rec.id,
            isrc: rec.isrcs?.[0],
            title: tr.title || rec.title || "Untitled",
            durationMs: tr.length || rec.length || 0,
            artistCreditName: trackCredits.display,
            collaboratingArtists: trackCredits.list,
            releaseMbid: rel.id,
            releaseTitle: rel.title || "Single",
            releaseDate,
            releaseCountry,
            releaseType,
            edition,
            coverArtUrl: `https://coverartarchive.org/release/${rel.id}/front-500`,
          });
        }
      }
    }

    return tracks;
  }

  async searchUpcomingOrRecentReleases(params: {
    query: string;
    limit?: number;
  }): Promise<MusicBrainzRecordingTrack[]> {
    const qs = new URLSearchParams({
      query: params.query,
      fmt: "json",
      limit: String(Math.min(params.limit || 25, 50)),
    });
    const data = await this.mbGet<{
      releases?: Array<{
        id: string;
        title: string;
        date?: string;
        country?: string;
        disambiguation?: string;
        "release-group"?: { id?: string; "primary-type"?: string; "secondary-types"?: string[] };
        "artist-credit"?: Array<{ name?: string; artist?: { name?: string }; joinphrase?: string }>;
      }>;
    }>(`/release?${qs.toString()}`);

    return (data.releases || [])
      .filter((r) => Boolean(r.id && r.title && r.date))
      .map((r) => {
        const credits = normalizeArtistCredits(r["artist-credit"]);
        return {
          recordingMbid: r.id,
          title: r.title,
          durationMs: 0,
          artistCreditName: credits.display,
          collaboratingArtists: credits.list,
          releaseMbid: r.id,
          releaseTitle: r.title,
          releaseDate: (r.date || "").slice(0, 10),
          releaseCountry: r.country || "IN",
          releaseType: mapReleaseType(
            r["release-group"]?.["primary-type"],
            r["release-group"]?.["secondary-types"]
          ),
          edition: r.disambiguation?.trim() || "Standard",
          coverArtUrl: `https://coverartarchive.org/release/${r.id}/front-500`,
        };
      });
  }
}

export const musicBrainzClient = new MusicBrainzClient();
