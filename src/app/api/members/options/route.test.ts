import { beforeEach, describe, expect, it, vi } from 'vitest';

const cache = vi.hoisted(() => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
}));
const auth = vi.hoisted(() => ({
  requireStaff: vi.fn(),
  getAdminClient: vi.fn(),
}));

vi.mock('next/cache', () => cache);
vi.mock('@/lib/auth/server', () => ({
  requireStaff: (request: Request) => auth.requireStaff(request),
  getAdminClient: () => auth.getAdminClient(),
}));

const { GET } = await import('./route');

const context = {
  authId: 'auth-1', userId: 'user-1', memberId: null, churchId: 'church-1',
  fullName: 'Zed', memberName: null, phone: null, role: 'coordinator' as const,
};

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
    then: (resolve: (result: Result) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(results[table] ?? { data: [], error: null }).then(resolve, reject),
  };
  return self;
}

const request = (url = 'https://app.test/api/members/options'): never => ({ url } as never);

beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  results = {
    ministries: { data: [{ id: 'min-1', name: 'Worship' }], error: null },
    roles: {
      data: [
        { id: 'role-1', ministry_id: 'min-1', name: 'Leader', is_active: true },
        { id: 'role-2', ministry_id: 'min-1', name: 'Inactive' },
      ],
      error: null,
    },
    instruments: { data: [{ id: 'instrument-1', ministry_id: 'min-1', name: 'Piano' }], error: null },
  };
  auth.requireStaff.mockResolvedValue(context);
  auth.getAdminClient.mockReturnValue({ from: makeBuilder });
});

describe('GET /api/members/options', () => {
  it('returns the staff rejection before opening the database client', async () => {
    const denied = Response.json({ error: 'Staff access required.' }, { status: 403 });
    auth.requireStaff.mockResolvedValue(denied);

    const response = await GET(request());

    expect(response).toBe(denied);
    expect(auth.getAdminClient).not.toHaveBeenCalled();
  });

  it('returns tenant-scoped active roles and instruments without a client church id', async () => {
    const response = await GET(request('https://app.test/api/members/options?church_id=church-evil'));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({
      roles: [{ id: 'role-1', ministry_id: 'min-1', name: 'Leader', ministry_name: 'Worship' }],
      instruments: [{ id: 'instrument-1', ministry_id: 'min-1', name: 'Piano', ministry_name: 'Worship' }],
    });
    expect(calls.filter((call) => call.table === 'ministries' && call.op === 'eq')).toEqual([
      { table: 'ministries', op: 'eq', args: ['church_id', 'church-1'] },
    ]);
    expect(calls.filter((call) => call.table === 'roles' && call.op === 'eq')).toEqual([
      { table: 'roles', op: 'eq', args: ['is_active', true] },
    ]);
    expect(calls.filter((call) => call.table === 'roles' && call.op === 'in')).toEqual([
      { table: 'roles', op: 'in', args: ['ministry_id', ['min-1']] },
    ]);
    expect(JSON.stringify(calls)).not.toContain('church-evil');
  });

  it('returns empty option lists without querying child config when no ministries exist', async () => {
    results.ministries = { data: [], error: null };

    const response = await GET(request());

    expect(await response.json()).toEqual({ roles: [], instruments: [] });
    expect(calls.some((call) => ['roles', 'instruments'].includes(call.table))).toBe(false);
  });

  it('preserves the differentiated 500 messages for config read failures', async () => {
    results.roles = { data: [], error: new Error('db') };
    const rolesResponse = await GET(request());
    expect(await rolesResponse.json()).toEqual({ error: 'Could not load roles.' });
    expect(rolesResponse.status).toBe(500);

    results.roles = { data: [], error: null };
    results.instruments = { data: [], error: new Error('db') };
    const instrumentsResponse = await GET(request());
    expect(await instrumentsResponse.json()).toEqual({ error: 'Could not load instruments.' });
    expect(instrumentsResponse.status).toBe(500);

    results.instruments = { data: [], error: null };
    results.ministries = { data: [], error: new Error('db') };
    const ministriesResponse = await GET(request());
    expect(await ministriesResponse.json()).toEqual({ error: 'Could not load ministries.' });
    expect(ministriesResponse.status).toBe(500);
  });
});
