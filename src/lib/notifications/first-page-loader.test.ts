import { describe, expect, it, vi } from 'vitest';
import {
  ANNOUNCEMENT_CACHE_TTL_MS,
  createAnnouncementFirstPageCache,
} from './first-page-loader';

const identity = { churchId: 'church-1', userId: 'user-1' };

const payload = (title: string) => ({
  notifications: [{
    id: `notification-${title}`,
    title,
    message: 'A test notification',
    created_at: '2026-11-29T00:00:00.000Z',
    is_read: false,
  }],
  nextCursor: null,
  unreadCount: 1,
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

describe('announcement first-page loader', () => {
  it('coalesces concurrent loads and keeps bearer tokens out of the cache key', async () => {
    const cache = createAnnouncementFirstPageCache();
    const tokens: string[] = [];
    const fetcher = async (token: string) => {
      tokens.push(token);
      return payload('shared');
    };

    const [first, second] = await Promise.all([
      cache.load({ identity, fetcher: () => fetcher('token-a') }),
      cache.load({ identity, fetcher: () => fetcher('token-b') }),
    ]);

    expect(tokens).toEqual(['token-a']);
    expect(first.status).toBe('success');
    expect(second.status).toBe('success');
    expect(first.page?.notifications[0]?.title).toBe('shared');
    expect(first.key).toBe(cache.keyFor(identity));
    expect(first.key).not.toContain('token');
  });

  it('reuses the cache until the TTL expires', async () => {
    let now = 1_000;
    let count = 0;
    const cache = createAnnouncementFirstPageCache({ now: () => now, ttlMs: ANNOUNCEMENT_CACHE_TTL_MS });
    const fetcher = vi.fn(async () => {
      count += 1;
      return payload(`page-${count}`);
    });

    await cache.load({ identity, fetcher });
    now += ANNOUNCEMENT_CACHE_TTL_MS - 1;
    const cached = await cache.load({ identity, fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cached.fromCache).toBe(true);

    now += 1;
    const expired = await cache.load({ identity, fetcher });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(expired.fromCache).toBe(false);
    expect(expired.page?.notifications[0]?.title).toBe('page-2');
  });

  it('forces a fresh request even when fresh data is cached', async () => {
    const cache = createAnnouncementFirstPageCache();
    let count = 0;
    const fetcher = vi.fn(async () => {
      count += 1;
      return payload(`page-${count}`);
    });

    await cache.load({ identity, fetcher });
    const forced = await cache.load({ identity, fetcher, force: true });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(forced.fromCache).toBe(false);
    expect(forced.page?.notifications[0]?.title).toBe('page-2');
  });

  it('invalidates cached data and supersedes an in-flight result', async () => {
    const cache = createAnnouncementFirstPageCache();
    let count = 0;
    const fetcher = vi.fn(async () => {
      count += 1;
      return payload(`page-${count}`);
    });

    await cache.load({ identity, fetcher });
    const generation = cache.generationOf(identity);
    cache.invalidate(identity);

    expect(cache.snapshot(identity)).toBeNull();
    expect(cache.generationOf(identity)).toBe(generation + 1);

    await cache.load({ identity, fetcher });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('notifies subscribed mounted instances and allows invalidate-to-revalidation', async () => {
    const cache = createAnnouncementFirstPageCache();
    let count = 0;
    const fetcher = vi.fn(async () => {
      count += 1;
      return payload(`page-${count}`);
    });
    const reloads: Promise<unknown>[] = [];
    const otherListener = vi.fn();
    const otherIdentity = { churchId: 'church-2', userId: 'user-2' };

    await cache.load({ identity, fetcher });
    const unsubscribe = cache.subscribe(identity, undefined, () => {
      reloads.push(cache.load({ identity, fetcher, force: true }));
    });
    cache.subscribe(otherIdentity, undefined, otherListener);

    cache.invalidate(identity);
    await Promise.all(reloads);

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(cache.snapshot(identity)?.page.notifications[0]?.title).toBe('page-2');
    expect(otherListener).not.toHaveBeenCalled();

    unsubscribe();
    cache.invalidate(identity);
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('isolates tenants, users, and queries', async () => {
    const cache = createAnnouncementFirstPageCache();
    const fetcher = vi.fn(async () => payload('isolated'));

    await cache.load({ identity: { churchId: 'c1', userId: 'u1' }, fetcher });
    await cache.load({ identity: { churchId: 'c1', userId: 'u2' }, fetcher });
    await cache.load({ identity: { churchId: 'c2', userId: 'u1' }, fetcher });
    await cache.load({ identity: { churchId: 'c1', userId: 'u1' }, query: 'limit=5', fetcher });

    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(cache.keyFor({ churchId: 'c1', userId: 'u1' })).not.toBe(
      cache.keyFor({ churchId: 'c1', userId: 'u2' }),
    );
    expect(cache.keyFor({ churchId: 'c1', userId: 'u1' })).not.toBe(
      cache.keyFor({ churchId: 'c2', userId: 'u1' }),
    );
  });

  it('drops a slower response when a newer request supersedes it', async () => {
    const cache = createAnnouncementFirstPageCache();
    const slow = deferred<unknown>();

    const firstPromise = cache.load({ identity, fetcher: () => slow.promise });
    cache.invalidate(identity);
    const secondPromise = cache.load({ identity, fetcher: async () => payload('fresh') });

    const second = await secondPromise;
    slow.resolve(payload('stale'));
    const first = await firstPromise;

    expect(first.stale).toBe(true);
    expect(second.stale).toBe(false);
    expect(second.page?.notifications[0]?.title).toBe('fresh');
    expect(cache.snapshot(identity)?.page.notifications[0]?.title).toBe('fresh');
  });

  it('keeps parseAnnouncementPage validation before caching', async () => {
    const cache = createAnnouncementFirstPageCache();
    const result = await cache.load({ identity, fetcher: async () => ({ notifications: 'bad' }) });

    expect(result.status).toBe('error');
    expect(result.error?.message).toContain('invalid');
    expect(cache.snapshot(identity)).toBeNull();
  });
});
