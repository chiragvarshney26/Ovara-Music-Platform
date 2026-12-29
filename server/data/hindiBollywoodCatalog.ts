import type { CentralizedSongEntry } from "./hindiCatalogTypes.ts";
import { HINDI_CATALOG_BATCH_1 } from "./hindiCatalogBatch1.ts";
import { HINDI_CATALOG_BATCH_2 } from "./hindiCatalogBatch2.ts";
import { HINDI_CATALOG_BATCH_3 } from "./hindiCatalogBatch3.ts";
import { HINDI_CATALOG_BATCH_4 } from "./hindiCatalogBatch4.ts";
import { HINDI_CATALOG_BATCH_5 } from "./hindiCatalogBatch5.ts";
import { HINDI_CATALOG_BATCH_6 } from "./hindiCatalogBatch6.ts";

export const HINDI_BOLLYWOOD_CATALOG: CentralizedSongEntry[] = [
  ...HINDI_CATALOG_BATCH_1,
  ...HINDI_CATALOG_BATCH_2,
  ...HINDI_CATALOG_BATCH_3,
  ...HINDI_CATALOG_BATCH_4,
  ...HINDI_CATALOG_BATCH_5,
  ...HINDI_CATALOG_BATCH_6,
];

export function getCentralizedCatalogSummary() {
  const totalSongs = HINDI_BOLLYWOOD_CATALOG.length;
  const playableSongs = HINDI_BOLLYWOOD_CATALOG.filter((s) => s.playable && Boolean(s.youtubeVideoId)).length;
  const unavailableSongs = totalSongs - playableSongs;
  return { totalSongs, playableSongs, unavailableSongs };
}
