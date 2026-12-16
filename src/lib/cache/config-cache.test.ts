import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cache = vi.hoisted(() => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
}));
const auth = vi.hoisted(() => ({ getAdminClient: vi.fn() }));

vi.mock('next/cache', () => cache);
vi.mock('@/lib/auth/server', () => ({ getAdminClient: () => auth.getAdminClient() }));

const {
  churchConfigMinistryTag,
  churchConfigScopeTag,
  churchConfigTag,
  configCacheKey,
  getCachedActiveRoleIds,
  getCachedMinistryRules,
  getConfigCacheDiagnostics,
  invalidateChurchConfigCache,
  recordConfigCacheAttempt,
  recordConfigCacheLoad,
  resetConfigCacheDiagnostics,
} = await import('./config-cache');

type Call = { table: string; op: string; args: unknown[] };
type Result = { data: unknown; error: unknown };

let calls: Call[] = [];
let results: Record<string, Result> = {};

function makeBuilder(table: string) {
  const self: Record<string, unknown> = {
    select: (...args: unknown[]) => { calls.push({ table, op: 'select', args }); return self; },
    eq: (...args: unknown[]) => { calls.push({ table, op: 'eq', args }); return self; },
    in: (...args: unknown[]) => { calls.push({ table, op: 'in', args }); return self; },
    order: (...args: unknown[]) => { calls.push({ table, op: 'order', args }); return self; },
    maybeSingle: () => Promise.resolve(results[table] ?? { data: null, error: null }),
    then: (resolve: (result: Result) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(results[table] ?? { data: [], error: null }).then(resolve, reject),
  };
  return self;
}

beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  results = {
    ministries: { data: [{ id: 'min-1', name: 'Worship', is_active: true, priority: 1, config: {} }], error: null },
    roles: { data: [{ id: 'role-1', ministry_id: 'min-1', name: 'Leader', is_active: true }], error: null },
    ministry_rules: { data: [{ id: 'rule-1', ministry_id: 'min-1', rule_type: 'backup_count' }], error: null },
  };
  auth.getAdminClient.mockReturnValue({ from: makeBuilder });
  resetConfigCacheDiagnostics();
});

describe('tenant-scoped config cache', () => {
  it('builds distinct keys and tags per church and ministry', () => {
    const first = configCacheKey('ministry-rules', 'church-a', 'min-1');
    expect(first).toBe(churchConfigScopeTag('church-a', 'ministry-rules') + ':ministry:min-1');
    expect(first).toContain(churchConfigTag('church-a'));
    expect(first).toContain('min-1');
    expect(first).not.toContain('church-b');
    expect(configCacheKey('ministry-rules', 'church-b', 'min-1')).not.toBe(first);
    expect(churchConfigMinistryTag('church-a', 'min-2')).not.toBe(churchConfigMinistryTag('church-a', 'min-1'));
  });

  it('tags cached reads with the authenticated church and ministry only', async () => {
    const rules = await getCachedMinistryRules('church-a', 'min-1');

    expect(rules).toHaveLength(1);
    expect(cache.cacheLife).toHaveBeenCalledWith('minutes');
    const tags = cache.cacheTag.mock.calls.flat().filter((tag): tag is string => typeof tag === 'string');
    expect(tags).toContain(churchConfigTag('church-a'));
    expect(tags).toContain(churchConfigScopeTag('church-a', 'ministry-rules'));
    expect(tags).toContain(churchConfigMinistryTag('church-a', 'min-1'));
    expect(tags.some((tag) => tag.includes('church-b'))).toBe(false);
    expect(calls.filter((call) => call.table === 'ministries' && call.op === 'eq')).toEqual([
      { table: 'ministries', op: 'eq', args: ['church_id', 'church-a'] },
      { table: 'ministries', op: 'eq', args: ['is_active', true] },
    ]);
  });

  it('rejects a ministry id that is not owned by the authenticated church', async () => {
    results.ministries = { data: [{ id: 'min-other', name: 'Other', is_active: true, priority: 2, config: {} }], error: null };

    await expect(getCachedMinistryRules('church-a', 'min-1')).rejects.toThrow('No active ministry is configured for this church.');
    expect(calls.some((call) => call.table === 'ministry_rules')).toBe(false);
  });

  it('derives active role ids from the church-owned ministry only', async () => {
    const roleIds = await getCachedActiveRoleIds('church-a', 'min-1');

    expect(roleIds).toEqual(['role-1']);
    expect(calls.filter((call) => call.table === 'roles' && call.op === 'eq')).toEqual([
      { table: 'roles', op: 'eq', args: ['ministry_id', 'min-1'] },
    ]);
  });

  it('invalidates only the requested tenant config tags with the max profile', () => {
    invalidateChurchConfigCache('church-a', 'min-1');

    expect(cache.revalidateTag).toHaveBeenCalledWith(churchConfigTag('church-a'), 'max');
    expect(cache.revalidateTag).toHaveBeenCalledWith(churchConfigMinistryTag('church-a', 'min-1'), 'max');
    expect(cache.revalidateTag.mock.calls.flat().some((arg) => typeof arg === 'string' && arg.includes('church-b'))).toBe(false);
    expect(cache.revalidateTag.mock.calls.every((call) => call[1] === 'max')).toBe(true);
    expect(getConfigCacheDiagnostics().invalidations).toBe(1);
  });

  it('exposes attempt/load counters that quantify hits without tenant data', () => {
    recordConfigCacheAttempt();
    recordConfigCacheAttempt();
    recordConfigCacheLoad();

    expect(getConfigCacheDiagnostics()).toEqual({ attempts: 2, loads: 1, hits: 1, invalidations: 0 });
  });

  it('reads only configuration tables, never mutable schedule data', () => {
    const source = readFileSync(new URL('./config-cache.ts', import.meta.url), 'utf8');
    const tables = [...source.matchAll(/\.from\(['"]([a-z_]+)['"]\)/g)].map((match) => match[1]);

    expect([...new Set(tables)].sort()).toEqual(['churches', 'instruments', 'ministries', 'ministry_rules', 'roles']);
  });
});
