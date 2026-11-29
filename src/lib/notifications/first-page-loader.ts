import { ANNOUNCEMENT_PAGE_SIZE, parseAnnouncementPage, type AnnouncementPage } from '@/lib/notifications/feed';

/** Query shared by the header bell and the member workspace feed. */
export const ANNOUNCEMENT_FIRST_PAGE_QUERY = `limit=${ANNOUNCEMENT_PAGE_SIZE}`;
export const ANNOUNCEMENT_CACHE_TTL_MS = 30_000;

/** Identity only. Bearer tokens are never accepted into the cache key. */
export interface AnnouncementIdentity {
  churchId: string;
  userId: string;
}

export interface AnnouncementFirstPageRequest {
  identity: AnnouncementIdentity | null;
  fetcher: () => Promise<unknown>;
  query?: string;
  force?: boolean;
}

export interface AnnouncementFirstPageResult {
  key: string;
  generation: number;
  status: 'success' | 'error';
  page: AnnouncementPage | null;
  error: Error | null;
  fromCache: boolean;
  stale: boolean;
}

interface CacheEntry {
  generation: number;
  loadedAt: number | null;
  page: AnnouncementPage | null;
  inFlight: Promise<AnnouncementFirstPageResult> | null;
}

interface CacheOptions {
  ttlMs?: number;
  now?: () => number;
}

const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error('The notification request failed.');

/**
 * Pure first-page contract used by both announcement surfaces. Requests are
 * keyed by tenant + user + query, coalesced while in flight, and tagged with a
 * generation so a slower response cannot overwrite a newer one. `invalidate`
 * supersedes both cached data and an in-flight request; `force` always starts
 * a new request even when fresh data or an in-flight request exists.
 */
export function createAnnouncementFirstPageCache(options: CacheOptions = {}) {
  const ttlMs = options.ttlMs ?? ANNOUNCEMENT_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, CacheEntry>();

  const keyFor = (identity: AnnouncementIdentity | null, query = ANNOUNCEMENT_FIRST_PAGE_QUERY) => {
    if (!identity?.churchId || !identity.userId) return '';
    return `${identity.churchId}\u0000${identity.userId}\u0000${query}`;
  };

  const getEntry = (key: string) => {
    let entry = entries.get(key);
    if (!entry) {
      entry = { generation: 0, loadedAt: null, page: null, inFlight: null };
      entries.set(key, entry);
    }
    return entry;
  };

  const snapshot = (identity: AnnouncementIdentity | null, query = ANNOUNCEMENT_FIRST_PAGE_QUERY) => {
    const key = keyFor(identity, query);
    if (!key) return null;
    const entry = entries.get(key);
    if (!entry?.page || entry.loadedAt === null) return null;
    return {
      key,
      page: entry.page,
      generation: entry.generation,
      loadedAt: entry.loadedAt,
      fresh: now() - entry.loadedAt < ttlMs,
    };
  };

  const generationOf = (identity: AnnouncementIdentity | null, query = ANNOUNCEMENT_FIRST_PAGE_QUERY) => {
    const key = keyFor(identity, query);
    return key ? entries.get(key)?.generation ?? 0 : 0;
  };

  const listeners = new Map<string, Set<() => void>>();

  const subscribe = (identity: AnnouncementIdentity | null, query = ANNOUNCEMENT_FIRST_PAGE_QUERY, listener: () => void) => {
    const key = keyFor(identity, query);
    if (!key) return () => {};
    let keyListeners = listeners.get(key);
    if (!keyListeners) {
      keyListeners = new Set();
      listeners.set(key, keyListeners);
    }
    keyListeners.add(listener);
    return () => {
      const current = listeners.get(key);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) listeners.delete(key);
    };
  };

  const notify = (key: string) => {
    const keyListeners = listeners.get(key);
    if (!keyListeners) return;
    [...keyListeners].forEach((listener) => listener());
  };

  const invalidate = (identity: AnnouncementIdentity | null, query = ANNOUNCEMENT_FIRST_PAGE_QUERY) => {
    const key = keyFor(identity, query);
    if (!key) return 0;
    const entry = getEntry(key);
    entry.generation += 1;
    entry.page = null;
    entry.loadedAt = null;
    // An invalidated request must not satisfy the next caller by being
    // "in flight"; it is explicitly no longer trustworthy.
    entry.inFlight = null;
    notify(key);
    return entry.generation;
  };

  const load = (request: AnnouncementFirstPageRequest): Promise<AnnouncementFirstPageResult> => {
    const query = request.query ?? ANNOUNCEMENT_FIRST_PAGE_QUERY;
    const key = keyFor(request.identity, query);
    if (!key) {
      return Promise.resolve({
        key: '',
        generation: 0,
        status: 'error',
        page: null,
        error: new Error('Authentication required.'),
        fromCache: false,
        stale: false,
      });
    }

    const entry = getEntry(key);
    if (!request.force && entry.inFlight) return entry.inFlight;

    if (!request.force) {
      const cached = snapshot(request.identity, query);
      if (cached?.fresh && cached.page) {
        return Promise.resolve({
          key,
          generation: cached.generation,
          status: 'success',
          page: cached.page,
          error: null,
          fromCache: true,
          stale: false,
        });
      }
    }

    const generation = ++entry.generation;
    const promise: Promise<AnnouncementFirstPageResult> = Promise.resolve()
      .then(() => request.fetcher())
      .then((payload) => {
        const page = parseAnnouncementPage(payload);
        const stale = entry.generation !== generation;
        if (!stale) {
          entry.page = page;
          entry.loadedAt = now();
        }
        return {
          key,
          generation,
          status: 'success' as const,
          page,
          error: null,
          fromCache: false,
          stale,
        };
      })
      .catch((cause: unknown) => {
        const stale = entry.generation !== generation;
        if (!stale) {
          // Never let a failed refresh keep its previous payload "fresh".
          entry.page = null;
          entry.loadedAt = null;
        }
        return {
          key,
          generation,
          status: 'error' as const,
          page: null,
          error: asError(cause),
          fromCache: false,
          stale,
        };
      })
      .finally(() => {
        if (entry.inFlight === promise) entry.inFlight = null;
      });

    entry.inFlight = promise;
    return promise;
  };

  return { load, snapshot, invalidate, generationOf, keyFor, subscribe };
}

/** One cache instance for every authenticated client surface in this session. */
export const announcementFirstPageCache = createAnnouncementFirstPageCache();
