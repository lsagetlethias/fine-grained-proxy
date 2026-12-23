const CACHE_TTL_MS = 55 * 60 * 1000;

interface CacheEntry {
  value: string;
  expiresAt: number;
}

export interface TokenCache {
  get(key: string): string | null;
  set(key: string, value: string): void;
  getInflight(key: string): Promise<string> | undefined;
  setInflight(key: string, promise: Promise<string>): void;
  deleteInflight(key: string): void;
  deleteValue(value: string): void;
  clearExpired(): void;
  reset(): void;
}

export function createTokenCache(
  ttlMs: number = CACHE_TTL_MS,
  maxEntries: number = Number.POSITIVE_INFINITY,
): TokenCache {
  const store = new Map<string, CacheEntry>();
  const inflight = new Map<string, Promise<string>>();

  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt < Date.now()) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    set(key, value) {
      if (!store.has(key) && store.size >= maxEntries) {
        const oldest = store.keys().next();
        if (!oldest.done) store.delete(oldest.value);
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    getInflight(key) {
      return inflight.get(key);
    },
    setInflight(key, promise) {
      inflight.set(key, promise);
    },
    deleteInflight(key) {
      inflight.delete(key);
    },
    deleteValue(value) {
      for (const [key, entry] of store) {
        if (entry.value === value) store.delete(key);
      }
    },
    clearExpired() {
      const now = Date.now();
      for (const [key, entry] of store) {
        if (entry.expiresAt < now) {
          store.delete(key);
        }
      }
    },
    reset() {
      store.clear();
      inflight.clear();
    },
  };
}

// Separateur impossible dans un token, un nom d'app ou un identifiant d'addon : deux
// decoupages differents ne peuvent pas produire la meme cle de cache.
const KEY_PART_SEPARATOR = "\u0000";

export async function hashToken(...parts: string[]): Promise<string> {
  const data = new TextEncoder().encode(parts.join(KEY_PART_SEPARATOR));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const bearerCache = createTokenCache();
export const addonTokenCache = createTokenCache();

// L'identifiant vient de l'appelant, d'ou le plafond d'entrees. La duree borne le temps
// pendant lequel une app renommee ailleurs garde les droits de son ancien nom (ADR-0013 D6).
export const appNameCache = createTokenCache(30 * 1000, 1000);

export function cachedSingleflight(
  cache: TokenCache,
  key: string,
  produce: () => Promise<string>,
  waitForNewer: (newer: Promise<string>) => Promise<string> = (newer) => newer,
): Promise<string> {
  cache.clearExpired();

  const cached = cache.get(key);
  if (cached !== null) return Promise.resolve(cached);

  const pending = cache.getInflight(key);
  if (pending) return pending;

  // Le resultat d'une promesse que `reset` a evincee date d'avant l'invalidation : il n'est ni
  // memorise ni rendu aux requetes en attente, qui suivent une recherche plus recente.
  const promise: Promise<string> = produce().then(
    (value) => {
      if (cache.getInflight(key) !== promise) {
        return waitForNewer(cachedSingleflight(cache, key, produce, waitForNewer));
      }
      cache.set(key, value);
      cache.deleteInflight(key);
      return value;
    },
    (err) => {
      if (cache.getInflight(key) === promise) cache.deleteInflight(key);
      throw err;
    },
  );

  cache.setInflight(key, promise);
  return promise;
}

export function _resetStoreForTests(): void {
  bearerCache.reset();
  addonTokenCache.reset();
  appNameCache.reset();
}
