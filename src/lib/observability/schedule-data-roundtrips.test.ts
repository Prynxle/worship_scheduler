import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import {
  createCountingFetch,
  createRoundTripStore,
  runWithRoundTripStore,
  summarizeRoundTrips,
} from './roundtrip-counter';

type Row = Record<string, unknown>;

// In-memory table data used by the mock PostgREST/Auth fetch.
const STATE: { tables: Record<string, Row[]> } = { tables: {} };

function tableRows(table: string): Row[] {
  return STATE.tables[table] ?? [];
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Minimal supabase-js-shaped fetch mock.
 * Observed supabase-js response shape (from @supabase/supabase-js v2 types and runtime):
 * - PostgREST select: JSON array (or single object for maybeSingle with Accept: object)
 * - maybeSingle(): returns { data: object|null, error } at the client layer; the HTTP response
 *   is either 200 with JSON object/array or 406 in some cases, but supabase-js v2 uses
 *   Accept: application/vnd.pgrst.object+json and returns 200+object or 406 when not found.
 *   Our mock returns an object for single-object requests and [] for list requests.
 * - Auth getUser: { id, ... } user object.
 */
function makeMockFetch(): typeof fetch {
  return async (input: RequestInfo | URL) => {
    const request = input instanceof Request ? input : new Request(input);
    const url = new URL(request.url);
    const path = url.pathname;

    // Auth: getUser
    if (path.endsWith('/auth/v1/user')) {
      return json({ id: 'auth-user-1', email: 'staff@example.test' });
    }

    // PostgREST: /rest/v1/<table>
    const tableMatch = path.match(/\/rest\/v1\/([^/]+)/);
    if (tableMatch) {
      const table = tableMatch[1];
      const rows = [...tableRows(table)];
      const accept = request.headers.get('accept') ?? '';
      // maybeSingle uses Accept: application/vnd.pgrst.object+json
      const wantsObject = accept.includes('application/vnd.pgrst.object+json');
      if (wantsObject) {
        // Return first row as object, or null-shaped 406? supabase-js treats 406 as null data.
        // Safer to return 200 with object when present; 200 with null is not valid JSON object for pgrst.
        if (rows.length === 0) {
          return new Response(JSON.stringify({ message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116', details: null, hint: null }), {
            status: 406,
            headers: { 'content-type': 'application/json' },
          });
        }
        return json(rows[0]);
      }
      return json(rows);
    }

    return json({ error: 'not mocked' }, 404);
  };
}

// The client is created per test with the counting fetch injected.
let testClient: ReturnType<typeof createClient>;

vi.mock('@/lib/auth/server', () => ({
  getAdminClient: () => testClient,
}));

// Import after mock
import { loadAvailabilityReadiness } from '@/lib/scheduling/availability-readiness';
import { loadScheduleData } from '@/lib/scheduling/schedule-data';

describe('schedule data round-trip counts (real loaders + counting fetch)', () => {
  beforeEach(() => {
    STATE.tables = {
      ministries: [{ id: 'min-1', name: 'Worship', is_active: true, priority: 1 }],
      roles: [{ id: 'role-1' }, { id: 'role-2' }],
      member_roles: [
        { member_id: 'm-1', role_id: 'role-1', role: { id: 'role-1', name: 'Singer', ministry_id: 'min-1', is_active: true } },
        { member_id: 'm-2', role_id: 'role-2', role: { id: 'role-2', name: 'Leader', ministry_id: 'min-1', is_active: true } },
      ],
      members: [
        { id: 'm-1', full_name: 'Member A', status: 'active', church_id: 'church-1' },
        { id: 'm-2', full_name: 'Member B', status: 'active', church_id: 'church-1' },
      ],
      availability_submissions: [
        { id: 'sub-1', member_id: 'm-1', status: 'submitted', revision_note: null },
      ],
      availability: [{ submission_id: 'sub-1', status: 'pending', member_id: 'm-1', church_id: 'church-1' }],
      churches: [{ id: 'church-1', settings: {} }],
      services: [
        { id: 'svc-1', church_id: 'church-1', month: 0, year: 2026, status: 'draft', date: '2026-01-04', week_number: 1, created_at: '2026-01-01' },
      ],
      ministry_rules: [],
      instruments: [],
      schedule_assignments: [],
      member_skills: [],
    };

    // Placeholder values only - no real secrets. The mock fetch intercepts all requests.
    testClient = createClient('https://placeholder.supabase.co', 'placeholder-anon-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: makeMockFetch() },
    });
  });

  it('loadAvailabilityReadiness makes 6 round trips in the full participant+submission path', async () => {
    const store = createRoundTripStore();
    const countingFetch = createCountingFetch(makeMockFetch());
    testClient = createClient('https://placeholder.supabase.co', 'placeholder-anon-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: countingFetch },
    });

    const result = await runWithRoundTripStore(store, () => loadAvailabilityReadiness('church-1', 0, 2026));

    // 1 ministries, 2 roles, 3 member_roles, 4 members, 5 availability_submissions, 6 availability (pending rows for submitted)
    expect(store.records).toHaveLength(6);
    expect(store.records.map((r) => r.path)).toEqual([
      '/rest/v1/ministries',
      '/rest/v1/roles',
      '/rest/v1/member_roles',
      '/rest/v1/members',
      '/rest/v1/availability_submissions',
      '/rest/v1/availability',
    ]);
    expect(summarizeRoundTrips(store.records).total).toBe(6);
    expect(result.required_members).toBe(2);
  });

  it('loadScheduleData makes 11 round trips in the representative path', async () => {
    const store = createRoundTripStore();
    const countingFetch = createCountingFetch(makeMockFetch());
    testClient = createClient('https://placeholder.supabase.co', 'placeholder-anon-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: countingFetch },
    });

    const result = await runWithRoundTripStore(store, () => loadScheduleData('church-1', 0, 2026));

    // Promise.all #1: ministries, churches, members (3)
    // Promise.all #2: services(month/selected), services(month rows) (2)
    // Promise.all #3: member_roles, member_skills, availability, ministry_rules, instruments (5)
    // assignments query (1) = 11
    expect(store.records).toHaveLength(11);
    expect(store.records.map((r) => r.path)).toEqual([
      '/rest/v1/ministries',
      '/rest/v1/churches',
      '/rest/v1/members',
      '/rest/v1/services',
      '/rest/v1/services',
      '/rest/v1/member_roles',
      '/rest/v1/member_skills',
      '/rest/v1/availability',
      '/rest/v1/ministry_rules',
      '/rest/v1/instruments',
      '/rest/v1/schedule_assignments',
    ]);
    expect(result.services).toHaveLength(1);
  });

  it('schedule + readiness totals 17 round trips (source-audited composition)', async () => {
    const scheduleStore = createRoundTripStore();
    const readinessStore = createRoundTripStore();
    const countingFetch = createCountingFetch(makeMockFetch());
    testClient = createClient('https://placeholder.supabase.co', 'placeholder-anon-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: countingFetch },
    });

    await runWithRoundTripStore(scheduleStore, () => loadScheduleData('church-1', 0, 2026));
    await runWithRoundTripStore(readinessStore, () => loadAvailabilityReadiness('church-1', 0, 2026));

    expect(scheduleStore.records).toHaveLength(11);
    expect(readinessStore.records).toHaveLength(6);
    expect(scheduleStore.records.length + readinessStore.records.length).toBe(17);
  });
});
