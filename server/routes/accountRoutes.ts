import { Router, type Request, type Response } from "express";
import { getPool, initDatabase, isDatabaseConfigured, mapDbRowToSong, upsertSongs } from "../db/index.ts";
import { createRateLimiter } from "../middleware/rateLimit.ts";
import { getTrackById } from "../providers/providerRegistry.ts";
import type { SongDTO } from "../providers/types.ts";
import {
  hashPassword,
  isSafeHttpUrl,
  isValidEmail,
  requireAuth,
  signAuthToken,
  verifyPassword,
  type AuthenticatedRequest,
} from "../services/auth.ts";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SONG_ID_REGEX = /^[a-zA-Z0-9:._\-]{1,128}$/;

function formatUserRow(row: Record<string, unknown>) {
  const createdAt = row.created_at ? new Date(String(row.created_at)) : new Date();
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : undefined,
    plan: String(row.plan || "free"),
    joinedYear: String(createdAt.getFullYear()),
    source: "backend" as const,
  };
}

async function ensureDbAvailable(res: Response) {
  if (!isDatabaseConfigured()) {
    res.status(503).json({
      error: "PostgreSQL database is not configured. Set DATABASE_URL in server environment variables.",
    });
    return null;
  }
  await initDatabase();
  const pool = getPool();
  if (!pool) {
    res.status(503).json({ error: "PostgreSQL connection pool unavailable." });
    return null;
  }
  return pool;
}

async function resolveSongObjects(songIds: string[], providedSongs?: SongDTO[]): Promise<SongDTO[]> {
  const byId = new Map<string, SongDTO>();
  if (Array.isArray(providedSongs)) {
    for (const s of providedSongs) {
      if (s && typeof s.id === "string" && s.title && s.artist) {
        byId.set(s.id, s);
      }
    }
  }
  const missing = songIds.filter((id) => !byId.has(id)).slice(0, 20);
  if (missing.length > 0) {
    const resolved = await Promise.allSettled(missing.map((id) => getTrackById(id)));
    for (const r of resolved) {
      if (r.status === "fulfilled" && r.value) {
        byId.set(r.value.id, r.value);
      }
    }
  }
  return songIds.map((id) => byId.get(id)).filter((s): s is SongDTO => Boolean(s));
}

export function createAccountRouter(): Router {
  const router = Router();

  const authLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxRequests: 15,
    keyPrefix: "auth",
    message: "Too many authentication attempts. Please wait a few minutes and try again.",
  });

  // ---- Authentication ----
  router.post("/auth/register", authLimiter, async (req: Request, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;

    const name = String(req.body?.name || "").trim().slice(0, 120);
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    if (name.length < 2) {
      res.status(400).json({ error: "Name must be at least 2 characters." });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: "Password must be between 8 and 128 characters." });
      return;
    }

    try {
      const passwordHash = hashPassword(password);
      const inserted = await pool.query(
        `INSERT INTO users (name, email, password_hash, plan)
         VALUES ($1, $2, $3, 'free')
         RETURNING id, name, email, avatar_url, plan, created_at`,
        [name, email, passwordHash]
      );
      const user = formatUserRow(inserted.rows[0]);
      const token = signAuthToken(user.id, user.email);
      res.status(201).json({ token, user });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "23505") {
        res.status(409).json({ error: "An account with this email already exists." });
        return;
      }
      res.status(503).json({ error: "Unable to create account right now." });
    }
  });

  router.post("/auth/login", authLimiter, async (req: Request, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;

    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    if (!isValidEmail(email) || !password) {
      res.status(400).json({ error: "Valid email and password are required." });
      return;
    }

    try {
      const found = await pool.query(
        `SELECT id, name, email, password_hash, avatar_url, plan, created_at
         FROM users WHERE email = $1 LIMIT 1`,
        [email]
      );
      const row = found.rows[0];
      if (!row || !verifyPassword(password, String(row.password_hash || ""))) {
        res.status(401).json({ error: "Invalid email or password." });
        return;
      }
      const user = formatUserRow(row);
      const token = signAuthToken(user.id, user.email);
      res.json({ token, user });
    } catch {
      res.status(503).json({ error: "Unable to sign in right now. Check PostgreSQL connectivity." });
    }
  });

  // ---- Profile ----
  router.get("/profile", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    try {
      const found = await pool.query(
        `SELECT id, name, email, avatar_url, plan, created_at FROM users WHERE id = $1 LIMIT 1`,
        [req.authUserId]
      );
      if (!found.rows[0]) {
        res.status(404).json({ error: "User profile not found." });
        return;
      }
      res.json({ user: formatUserRow(found.rows[0]) });
    } catch {
      res.status(503).json({ error: "Failed to load profile from database." });
    }
  });

  router.put("/profile", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : undefined;
    const rawAvatar = req.body?.avatarUrl;
    const avatarUrl =
      rawAvatar === null || rawAvatar === ""
        ? null
        : isSafeHttpUrl(rawAvatar)
        ? rawAvatar.trim()
        : undefined;

    if (name !== undefined && name.length < 2) {
      res.status(400).json({ error: "Name must be at least 2 characters." });
      return;
    }

    try {
      const updated = await pool.query(
        `UPDATE users
         SET name = COALESCE($1, name),
             avatar_url = CASE WHEN $2::boolean THEN $3 ELSE avatar_url END,
             updated_at = NOW()
         WHERE id = $4
         RETURNING id, name, email, avatar_url, plan, created_at`,
        [name ?? null, avatarUrl !== undefined, avatarUrl ?? null, req.authUserId]
      );
      if (!updated.rows[0]) {
        res.status(404).json({ error: "User profile not found." });
        return;
      }
      res.json({ user: formatUserRow(updated.rows[0]) });
    } catch {
      res.status(503).json({ error: "Failed to update profile." });
    }
  });

  // ---- Liked Songs ----
  router.get("/liked-songs", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    try {
      const result = await pool.query(
        `SELECT s.* FROM liked_songs ls
         INNER JOIN songs s ON s.id = ls.song_id
         WHERE ls.user_id = $1
         ORDER BY ls.liked_at DESC`,
        [req.authUserId]
      );
      res.json({ songs: result.rows.map(mapDbRowToSong) });
    } catch {
      res.status(503).json({ error: "Failed to load liked songs." });
    }
  });

  router.put("/liked-songs", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;

    const songIds = Array.isArray(req.body?.songIds)
      ? req.body.songIds.map(String).filter((id: string) => id.trim().length > 0).slice(0, 500)
      : [];
    const providedSongs = Array.isArray(req.body?.songs) ? (req.body.songs as SongDTO[]) : undefined;

    const client = await pool.connect();
    try {
      const toUpsert = await resolveSongObjects(songIds, providedSongs);
      if (toUpsert.length > 0) {
        await upsertSongs(toUpsert);
      }

      await client.query("BEGIN");
      await client.query(`DELETE FROM liked_songs WHERE user_id = $1`, [req.authUserId]);

      if (songIds.length > 0) {
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM songs WHERE id = ANY($1::varchar[])`,
          [songIds]
        );
        const validIds = existing.rows.map((r) => r.id);
        for (let i = 0; i < validIds.length; i++) {
          await client.query(
            `INSERT INTO liked_songs (user_id, song_id, liked_at)
             VALUES ($1, $2, NOW() - ($3 || ' milliseconds')::interval)
             ON CONFLICT (user_id, song_id) DO NOTHING`,
            [req.authUserId, validIds[i], i]
          );
        }
      }

      await client.query("COMMIT");
      res.json({ ok: true, count: songIds.length });
    } catch {
      await client.query("ROLLBACK");
      res.status(503).json({ error: "Failed to sync liked songs." });
    } finally {
      client.release();
    }
  });

  router.post("/liked-songs", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;

    const songObj = req.body?.song as SongDTO | undefined;
    const songId = String(songObj?.id || req.body?.songId || "").trim().slice(0, 128);
    if (!songId || !SAFE_SONG_ID_REGEX.test(songId)) {
      res.status(400).json({ error: "Valid songId or song object is required." });
      return;
    }

    try {
      const resolved = await resolveSongObjects([songId], songObj ? [songObj] : undefined);
      if (resolved.length > 0) await upsertSongs(resolved);
      await pool.query(
        `INSERT INTO liked_songs (user_id, song_id, liked_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (user_id, song_id) DO UPDATE SET liked_at = NOW()`,
        [req.authUserId, songId]
      );
      res.status(201).json({ ok: true, songId });
    } catch {
      res.status(503).json({ error: "Failed to save liked song." });
    }
  });

  router.delete("/liked-songs/:songId", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    const songId = String(req.params.songId || "").trim();
    try {
      await pool.query(`DELETE FROM liked_songs WHERE user_id = $1 AND song_id = $2`, [
        req.authUserId,
        songId,
      ]);
      res.json({ ok: true });
    } catch {
      res.status(503).json({ error: "Failed to remove liked song." });
    }
  });

  // ---- Recently Played / Listening History ----
  router.get("/recently-played", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    const limit = Math.min(Math.max(1, Number(req.query.limit) || 50), 100);
    try {
      const result = await pool.query(
        `SELECT h.id AS history_id, h.played_at, s.*
         FROM listening_history h
         INNER JOIN songs s ON s.id = h.song_id
         WHERE h.user_id = $1
         ORDER BY h.played_at DESC
         LIMIT $2`,
        [req.authUserId, limit]
      );
      const history = result.rows.map((row) => ({
        id: String(row.history_id),
        playedAt: new Date(String(row.played_at)).toISOString(),
        song: mapDbRowToSong(row),
      }));
      res.json({ history, songs: history.map((h) => h.song) });
    } catch {
      res.status(503).json({ error: "Failed to load listening history." });
    }
  });

  router.post("/recently-played", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    const songObj = req.body?.song as SongDTO | undefined;
    const songId = String(songObj?.id || req.body?.songId || "").trim();
    const contextMode = typeof req.body?.contextMode === "string" ? req.body.contextMode.slice(0, 60) : null;

    if (!songId) {
      res.status(400).json({ error: "songId or song object is required." });
      return;
    }

    try {
      const resolved = await resolveSongObjects([songId], songObj ? [songObj] : undefined);
      if (resolved.length > 0) await upsertSongs(resolved);
      await pool.query(
        `INSERT INTO listening_history (user_id, song_id, context_mode, played_at)
         VALUES ($1, $2, $3, NOW())`,
        [req.authUserId, songId, contextMode]
      );
      res.status(201).json({ ok: true });
    } catch {
      res.status(503).json({ error: "Failed to record playback history." });
    }
  });

  router.delete("/recently-played", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    try {
      await pool.query(`DELETE FROM listening_history WHERE user_id = $1`, [req.authUserId]);
      res.json({ ok: true });
    } catch {
      res.status(503).json({ error: "Failed to clear listening history." });
    }
  });

  // ---- User Playlists CRUD ----
  router.get("/playlists", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    try {
      const plRes = await pool.query(
        `SELECT id, slug, title, subtitle, cover_url, is_curated, created_at, updated_at
         FROM playlists
         WHERE user_id = $1
         ORDER BY created_at DESC`,
        [req.authUserId]
      );
      const playlistIds = plRes.rows.map((r) => String(r.id));
      const songsByPlaylist = new Map<string, SongDTO[]>();

      if (playlistIds.length > 0) {
        const songRows = await pool.query(
          `SELECT ps.playlist_id, ps.position, s.*
           FROM playlist_songs ps
           INNER JOIN songs s ON s.id = ps.song_id
           WHERE ps.playlist_id = ANY($1::uuid[])
           ORDER BY ps.position ASC, ps.added_at ASC`,
          [playlistIds]
        );
        for (const row of songRows.rows) {
          const pid = String(row.playlist_id);
          const list = songsByPlaylist.get(pid) || [];
          list.push(mapDbRowToSong(row));
          songsByPlaylist.set(pid, list);
        }
      }

      const playlists = plRes.rows.map((row) => {
        const id = String(row.id);
        const songs = songsByPlaylist.get(id) || [];
        return {
          id,
          slug: row.slug ? String(row.slug) : id,
          title: String(row.title),
          subtitle: String(row.subtitle || ""),
          coverUrl: row.cover_url ? String(row.cover_url) : songs[0]?.coverUrl,
          accentStyle: "party",
          categoryTag: "Custom",
          isUserCreated: true,
          songs,
          trackCount: songs.length,
          createdAt: new Date(String(row.created_at)).toISOString(),
        };
      });
      res.json({ playlists });
    } catch {
      res.status(503).json({ error: "Failed to load playlists." });
    }
  });

  router.post("/playlists", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    const title = String(req.body?.title || "").trim().slice(0, 160);
    const subtitle = String(req.body?.subtitle || "Personal collection").trim().slice(0, 300);
    const initialSongs = Array.isArray(req.body?.songs) ? (req.body.songs as SongDTO[]).slice(0, 100) : [];

    if (!title) {
      res.status(400).json({ error: "Playlist title is required." });
      return;
    }

    const client = await pool.connect();
    try {
      if (initialSongs.length > 0) await upsertSongs(initialSongs);
      const coverUrl = initialSongs[0]?.coverUrl && isSafeHttpUrl(initialSongs[0].coverUrl)
        ? initialSongs[0].coverUrl
        : null;

      await client.query("BEGIN");
      const inserted = await client.query(
        `INSERT INTO playlists (user_id, title, subtitle, cover_url, is_curated)
         VALUES ($1, $2, $3, $4, FALSE)
         RETURNING id, title, subtitle, cover_url, created_at`,
        [req.authUserId, title, subtitle, coverUrl]
      );
      const row = inserted.rows[0];
      const pid = String(row.id);

      for (let i = 0; i < initialSongs.length; i++) {
        const sid = initialSongs[i]?.id;
        if (!sid) continue;
        await client.query(
          `INSERT INTO playlist_songs (playlist_id, song_id, position)
           VALUES ($1, $2, $3)
           ON CONFLICT (playlist_id, song_id) DO NOTHING`,
          [pid, sid, i]
        );
      }

      await client.query("COMMIT");
      res.status(201).json({
        playlist: {
          id: pid,
          slug: pid,
          title: String(row.title),
          subtitle: String(row.subtitle || ""),
          coverUrl: row.cover_url ? String(row.cover_url) : undefined,
          accentStyle: "party",
          categoryTag: "Custom",
          isUserCreated: true,
          songs: initialSongs,
          trackCount: initialSongs.length,
          createdAt: new Date(String(row.created_at)).toISOString(),
        },
      });
    } catch {
      await client.query("ROLLBACK");
      res.status(503).json({ error: "Failed to create playlist." });
    } finally {
      client.release();
    }
  });

  router.patch("/playlists/:id", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    const id = String(req.params.id || "").trim();
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: "Invalid playlist ID." });
      return;
    }
    const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 160) : undefined;
    const subtitle = typeof req.body?.subtitle === "string" ? req.body.subtitle.trim().slice(0, 300) : undefined;

    try {
      const updated = await pool.query(
        `UPDATE playlists
         SET title = COALESCE($1, title),
             subtitle = COALESCE($2, subtitle),
             updated_at = NOW()
         WHERE id = $3 AND user_id = $4
         RETURNING id, title, subtitle, cover_url, created_at`,
        [title || null, subtitle ?? null, id, req.authUserId]
      );
      if (!updated.rows[0]) {
        res.status(404).json({ error: "Playlist not found." });
        return;
      }
      res.json({ playlist: updated.rows[0] });
    } catch {
      res.status(503).json({ error: "Failed to update playlist." });
    }
  });

  router.delete("/playlists/:id", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    const id = String(req.params.id || "").trim();
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: "Invalid playlist ID." });
      return;
    }
    try {
      const deleted = await pool.query(
        `DELETE FROM playlists WHERE id = $1 AND user_id = $2 RETURNING id`,
        [id, req.authUserId]
      );
      if (!deleted.rows[0]) {
        res.status(404).json({ error: "Playlist not found." });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(503).json({ error: "Failed to delete playlist." });
    }
  });

  router.post("/playlists/:id/songs", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const pool = await ensureDbAvailable(res);
    if (!pool) return;
    const id = String(req.params.id || "").trim();
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: "Invalid playlist ID." });
      return;
    }
    const songObj = req.body?.song as SongDTO | undefined;
    const songId = String(songObj?.id || req.body?.songId || "").trim();
    if (!songId) {
      res.status(400).json({ error: "songId or song object is required." });
      return;
    }

    try {
      const ownership = await pool.query(
        `SELECT id FROM playlists WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [id, req.authUserId]
      );
      if (!ownership.rows[0]) {
        res.status(404).json({ error: "Playlist not found." });
        return;
      }

      const resolved = await resolveSongObjects([songId], songObj ? [songObj] : undefined);
      if (resolved.length > 0) await upsertSongs(resolved);

      const posRes = await pool.query<{ next_pos: number }>(
        `SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM playlist_songs WHERE playlist_id = $1`,
        [id]
      );
      await pool.query(
        `INSERT INTO playlist_songs (playlist_id, song_id, position)
         VALUES ($1, $2, $3)
         ON CONFLICT (playlist_id, song_id) DO NOTHING`,
        [id, songId, posRes.rows[0]?.next_pos ?? 0]
      );
      res.status(201).json({ ok: true, playlistId: id, songId });
    } catch {
      res.status(503).json({ error: "Failed to add song to playlist." });
    }
  });

  router.delete(
    "/playlists/:id/songs/:songId",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const pool = await ensureDbAvailable(res);
      if (!pool) return;
      const id = String(req.params.id || "").trim();
      const songId = String(req.params.songId || "").trim();
      if (!UUID_REGEX.test(id)) {
        res.status(400).json({ error: "Invalid playlist ID." });
        return;
      }
      try {
        const ownership = await pool.query(
          `SELECT id FROM playlists WHERE id = $1 AND user_id = $2 LIMIT 1`,
          [id, req.authUserId]
        );
        if (!ownership.rows[0]) {
          res.status(404).json({ error: "Playlist not found." });
          return;
        }
        await pool.query(
          `DELETE FROM playlist_songs WHERE playlist_id = $1 AND song_id = $2`,
          [id, songId]
        );
        res.json({ ok: true });
      } catch {
        res.status(503).json({ error: "Failed to remove song from playlist." });
      }
    }
  );

  return router;
}
