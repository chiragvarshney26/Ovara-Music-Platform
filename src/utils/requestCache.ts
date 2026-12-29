interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 120;
const valueCache = new Map<string, CacheEntry<unknown>>();
const inFlightCache = new Map<string, Promise<unknown>>();

function evictOldestIfNeeded() {
  if (valueCache.size <= MAX_CACHE_ENTRIES) return;
  const oldestKey = valueCache.keys().next().value;
  if (oldestKey !== undefined) {
    valueCache.delete(oldestKey);
  }
}

/**
 * Lightweight in-memory TTL cache + in-flight request deduplication.
 * Warm TTL hits always return immediately unless forceRefresh/skipCache is set.
 * Pass skipInFlightDedupe when an AbortSignal is attached so unmount aborts
 * don't cancel another caller's request.
 */
export async function cachedFetch<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  options?: { forceRefresh?: boolean; skipCache?: boolean; skipInFlightDedupe?: boolean }
): Promise<T> {
  if (options?.skipCache) {
    return fetcher();
  }

  const now = Date.now();
  if (!options?.forceRefresh) {
    const existing = valueCache.get(key) as CacheEntry<T> | undefined;
    if (existing && existing.expiresAt > now) {
      return existing.value;
    }

    if (!options?.skipInFlightDedupe) {
      const pending = inFlightCache.get(key) as Promise<T> | undefined;
      if (pending) {
        return pending;
      }
    }
  }

  const promise = fetcher()
    .then((result) => {
      valueCache.set(key, { value: result, expiresAt: Date.now() + ttlMs });
      evictOldestIfNeeded();
      return result;
    })
    .finally(() => {
      if (!options?.skipInFlightDedupe) {
        inFlightCache.delete(key);
      }
    });

  if (!options?.skipInFlightDedupe) {
    inFlightCache.set(key, promise);
  }
  return promise;
}
