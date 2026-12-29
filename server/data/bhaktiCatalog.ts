import type { BhaktiSongEntry } from "./bhaktiCatalogTypes.ts";
import { BHAKTI_CATALOG_BATCH_1 } from "./bhaktiCatalogBatch1.ts";
import { BHAKTI_CATALOG_BATCH_2 } from "./bhaktiCatalogBatch2.ts";
import { BHAKTI_CATALOG_BATCH_3 } from "./bhaktiCatalogBatch3.ts";
import { BHAKTI_CATALOG_BATCH_4 } from "./bhaktiCatalogBatch4.ts";
import { BHAKTI_CATALOG_BATCH_5 } from "./bhaktiCatalogBatch5.ts";

export const BHAKTI_CATALOG: BhaktiSongEntry[] = [
  ...BHAKTI_CATALOG_BATCH_1,
  ...BHAKTI_CATALOG_BATCH_2,
  ...BHAKTI_CATALOG_BATCH_3,
  ...BHAKTI_CATALOG_BATCH_4,
  ...BHAKTI_CATALOG_BATCH_5,
];

export function getBhaktiCatalogCounts() {
  const total = BHAKTI_CATALOG.length;
  const playable = BHAKTI_CATALOG.filter((s) => s.playable && (Boolean(s.youtubeVideoId) || Boolean(s.audioUrl))).length;
  return { total, playable, unavailable: total - playable };
}
