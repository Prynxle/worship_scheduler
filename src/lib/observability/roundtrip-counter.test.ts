import { describe, expect, it } from 'vitest';
import {
  createCountingFetch,
  createRoundTripStore,
  getRoundTripStore,
  normalizeRequestTarget,
  runWithRoundTripStore,
  summarizeRoundTrips,
} from './roundtrip-counter';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('roundtrip counter', () => {
  it('counts exact round trips for a wrapped fetch sequence', async () => {
    const store = createRoundTripStore();
    const baseFetch: typeof fetch = async () => jsonResponse({ ok: true });
    const counting = createCountingFetch(baseFetch);

    await runWithRoundTripStore(store, async () => {
      await counting('https://example.supabase.co/auth/v1/user');
      await counting('https://example.supabase.co/rest/v1/users?select=id');
      await counting('https://example.supabase.co/rest/v1/members?select=id');
    });

    expect(store.records).toHaveLength(3);
    expect(store.records.map((r) => r.path)).toEqual(['/auth/v1/user', '/rest/v1/users', '/rest/v1/members']);
    expect(store.records.map((r) => r.hostClass)).toEqual(['auth', 'rest', 'rest']);
    expect(summarizeRoundTrips(store.records).total).toBe(3);
  });

  it('attributes interleaved async calls to the correct store', async () => {
    const storeA = createRoundTripStore();
    const storeB = createRoundTripStore();
    const baseFetch: typeof fetch = async (input) => {
      const url = String(input);
      const delay = url.includes('slow') ? 20 : 1;
      await new Promise((resolve) => setTimeout(resolve, delay));
      return jsonResponse({ url });
    };
    const counting = createCountingFetch(baseFetch);

    await Promise.all([
      runWithRoundTripStore(storeA, async () => {
        await counting('https://example.supabase.co/rest/v1/slow-a');
        await counting('https://example.supabase.co/rest/v1/a2');
      }),
      runWithRoundTripStore(storeB, async () => {
        await counting('https://example.supabase.co/rest/v1/b1');
        await counting('https://example.supabase.co/rest/v1/slow-b');
      }),
    ]);

    expect(storeA.records.map((r) => r.path)).toEqual(['/rest/v1/slow-a', '/rest/v1/a2']);
    expect(storeB.records.map((r) => r.path)).toEqual(['/rest/v1/b1', '/rest/v1/slow-b']);
    expect(getRoundTripStore()).toBeUndefined();
  });

  it('records status 0 and rethrows on fetch failure', async () => {
    const store = createRoundTripStore();
    const boom = new Error('network down');
    const counting = createCountingFetch(async () => {
      throw boom;
    });

    await expect(runWithRoundTripStore(store, () => counting('https://example.supabase.co/rest/v1/users'))).rejects.toThrow('network down');
    expect(store.records).toHaveLength(1);
    expect(store.records[0].status).toBe(0);
    expect(store.records[0].path).toBe('/rest/v1/users');
  });

  it('captures response bytes and preserves response body for caller', async () => {
    const store = createRoundTripStore();
    const payload = { items: [1, 2, 3], ok: true };
    const counting = createCountingFetch(async () => jsonResponse(payload));

    const response = await runWithRoundTripStore(store, () => counting('https://example.supabase.co/rest/v1/items?select=*'));
    const body = await response.json();

    expect(body).toEqual(payload);
    expect(store.records[0].responseBytes).toBeGreaterThan(0);
  });

  it('normalizes UUID and numeric segments and drops query', () => {
    expect(normalizeRequestTarget('https://x.test/rest/v1/members/123e4567-e89b-12d3-a456-426614174000?select=*')).toBe('/rest/v1/members/:id');
    expect(normalizeRequestTarget('https://x.test/rest/v1/services/42')).toBe('/rest/v1/services/:id');
    expect(normalizeRequestTarget('https://x.test/auth/v1/user')).toBe('/auth/v1/user');
  });

  it('never stores Authorization/api key/cookie header values in records', async () => {
    const store = createRoundTripStore();
    const secretToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.SECRET.PAYLOAD';
    const counting = createCountingFetch(async (input, init) => {
      // ensure the request carried the header (realistic)
      const req = input instanceof Request ? input : new Request(input, init);
      expect(req.headers.get('authorization')).toBe(`Bearer ${secretToken}`);
      return jsonResponse({ ok: true });
    });

    await runWithRoundTripStore(store, () =>
      counting('https://example.supabase.co/rest/v1/users?select=id', {
        headers: {
          Authorization: `Bearer ${secretToken}`,
          apikey: 'anon-secret-key',
          cookie: 'sb-access-token=secret-cookie',
        },
      }),
    );

    const serialized = JSON.stringify(store.records);
    expect(serialized).not.toContain(secretToken);
    expect(serialized).not.toContain('anon-secret-key');
    expect(serialized).not.toContain('secret-cookie');
    expect(serialized).not.toContain('Authorization');
    expect(serialized).not.toContain('apikey');
    expect(serialized).not.toContain('cookie');
  });
});
