import "dotenv/config";
import { checkDbHealth, getPool, initDatabase, isDatabaseConfigured, upsertSongs } from "../db/index.ts";
import { getAllCatalogSongsSnapshot, runHindiBollywoodImport } from "../services/catalogImporter.ts";

/**
 * Standalone executable Hindi & Bollywood catalog migration & importer script.
 * Usage: npm run catalog:import
 *
 * - Runs schema migrations against PostgreSQL when DATABASE_URL is reachable
 * - Fetches genuine Hindi/Bollywood songs from Jamendo, official YouTube Data API v3, and iTunes India
 * - Deduplicates records, validates artwork, and strictly separates full-length vs preview-only tracks
 * - Executes SELECT COUNT(*) FROM songs to verify exact PostgreSQL persistence
 */
async function main() {
  console.log("=== OVARA Hindi & Bollywood Catalog Importer ===");

  const dbBefore = await checkDbHealth();
  console.log(
    JSON.stringify({
      stage: "db_check",
      configured: dbBefore.configured,
      connected: dbBefore.connected,
      schemaReady: dbBefore.schemaReady,
      error: dbBefore.error || null,
    })
  );

  if (dbBefore.connected) {
    await initDatabase();
  }

  const targetCount = Number(process.env.IMPORT_TARGET_COUNT) || 1400;
  const result = await runHindiBollywoodImport({ targetCount, includeYouTube: true });

  let pgVerified: {
    totalSongs: number;
    uniqueArtists: number;
    uniqueAlbums: number;
    fullLength: number;
    unavailableOrPreview: number;
  } | null = null;

  if (isDatabaseConfigured() && dbBefore.connected) {
    const allSongs = getAllCatalogSongsSnapshot();
    await upsertSongs(allSongs);
    const pool = getPool();
    if (pool) {
      const q = await pool.query<{
        total: string;
        artists: string;
        albums: string;
        full_len: string;
        not_full: string;
      }>(`
        SELECT
          COUNT(*)::text AS total,
          COUNT(DISTINCT LOWER(artist))::text AS artists,
          COUNT(DISTINCT NULLIF(LOWER(album), 'single'))::text AS albums,
          COUNT(*) FILTER (WHERE full_playback_available = TRUE)::text AS full_len,
          COUNT(*) FILTER (WHERE full_playback_available = FALSE)::text AS not_full
        FROM songs
      `);
      const r = q.rows[0];
      pgVerified = {
        totalSongs: Number(r?.total || 0),
        uniqueArtists: Number(r?.artists || 0),
        uniqueAlbums: Number(r?.albums || 0),
        fullLength: Number(r?.full_len || 0),
        unavailableOrPreview: Number(r?.not_full || 0),
      };
    }
  }

  console.log(
    JSON.stringify(
      {
        stage: "summary",
        postgresConnected: dbBefore.connected,
        postgresVerifiedCounts: pgVerified,
        fetchedUniqueInMemory: result.stats.totalSongs,
        uniqueArtistsInMemory: result.stats.uniqueArtists,
        uniqueAlbumsInMemory: result.stats.uniqueAlbums,
        fullLengthJamendoStreams: result.stats.fullLengthStreamCount,
        fullLengthYouTubeIFrame: result.stats.fullLengthYouTubeCount,
        previewOnlyMetadata: result.stats.previewOnlyCount,
        unavailableMetadata: result.stats.unavailableCount,
        duplicatesSkipped: result.duplicatesSkipped,
        rejectedInvalid: result.rejectedInvalid,
        byGenre: result.stats.byGenre,
        byProvider: result.stats.byProvider,
        errors: result.errors,
      },
      null,
      2
    )
  );

  const pool = getPool();
  if (pool) await pool.end().catch(() => {});

  if (!dbBefore.connected) {
    process.exitCode = 2; // Honest exit: APIs succeeded, PostgreSQL DB unreachable
  }
}

main().catch((err) => {
  console.error("Importer failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
