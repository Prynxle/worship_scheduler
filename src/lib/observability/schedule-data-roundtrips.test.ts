import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

// Vitest does not transform 'use cache', so Next cache calls are inert here.
// These counts are the cold/no-memoization path through the real loaders.
vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
}));
import {
  createCountingFetch,
  createRoundTripStore,
  runWithRoundTripStore,
  summarizeRoundTrips,
} from './roundtrip-counter';

type Row = Record<string, unknown>;

// The live and repository `schedule_assignments` schema. `notes` is deliberately
// absent: a stale projection for it is what produced the 42703 -> generic 500.
const SCHEDULE_ASSIGNMENT_COLUMNS = new Set([
  'id', 'service_id', 'member_id', 'role_id', 'instrument_id',
  'is_leader', 'is_devotion', 'status', 'assigned_by', 'created_at', 'updated_at',
]);

const OBSERVED_SELECTS: Array<{ table: string; select: string }> = [];

/** Split a PostgREST select on top-level commas only; embedded relations keep their commas. */
function topLevelSelectTokens(select: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let depth = 0;
  for (const char of select) {
    if (char === '(') depth += 1;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      if (current.trim()) tokens.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function invalidScheduleAssignmentColumn(select: string): string | undefined {
  return topLevelSelectTokens(select).find((token) => {
    // `member:members(...)`, `role:roles(...)`, `instrument:instruments(...)`
    // are embedded relation tokens, not top-level columns.
    if (token.includes('(')) return false;
    return !SCHEDULE_ASSIGNMENT_COLUMNS.has(token);
  });
}

function schemaColumnError(column: string) {
  return json(
    { code: '42703', message: `column schedule_assignments.${column} does not exist`, details: null, hint: null },
    400,
  );
}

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
      const select = url.searchParams.get('select');
      if (table === 'schedule_assignments' && select) {
        OBSERVED_SELECTS.push({ table, select });
        const invalidColumn = invalidScheduleAssignmentColumn(select);
        if (invalidColumn) return schemaColumnError(invalidColumn);
      }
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
    OBSERVED_SELECTS.length = 0;
    STATE.tables = {
      ministries: [{ id: 'min-1', name: 'Worship', is_active: true, priority: 1 }],
      roles: [
        { id: 'role-1', name: 'Singer', ministry_id: 'min-1', is_active: true },
        { id: 'role-2', name: 'Leader', ministry_id: 'min-1', is_active: true },
      ],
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

  it('loadAvailabilityReadiness makes 7 unmemoized round trips in the full participant+submission path', async () => {
    const store = createRoundTripStore();
    const countingFetch = createCountingFetch(makeMockFetch());
    testClient = createClient('https://placeholder.supabase.co', 'placeholder-anon-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: countingFetch },
    });

    const result = await runWithRoundTripStore(store, () => loadAvailabilityReadiness('church-1', 0, 2026));

    // Vitest does not memoize 'use cache', so the church-owned ministry
    // verification repeats: 1 active ministries, 2 verification ministries,
    // 3 roles, 4 member_roles, 5 members, 6 availability_submissions,
    // 7 availability. In Next the verification reuses the same cached entry.
    expect(store.records).toHaveLength(7);
    expect(store.records.map((r) => r.path)).toEqual([
      '/rest/v1/ministries',
      '/rest/v1/ministries',
      '/rest/v1/roles',
      '/rest/v1/member_roles',
      '/rest/v1/members',
      '/rest/v1/availability_submissions',
      '/rest/v1/availability',
    ]);
    expect(summarizeRoundTrips(store.records).total).toBe(7);
    expect(result.required_members).toBe(2);
  });

  it('loadScheduleData makes 12 unmemoized round trips in the representative path', async () => {
    const store = createRoundTripStore();
    const countingFetch = createCountingFetch(makeMockFetch());
    testClient = createClient('https://placeholder.supabase.co', 'placeholder-anon-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: countingFetch },
    });

    const result = await runWithRoundTripStore(store, () => loadScheduleData('church-1', 0, 2026));

    // Unmemoized Vitest path: config helpers run and each ministry-scoped
    // helper repeats the active-ministry verification. Next reuses that cache
    // entry, so the source-audited cold path remains 10 round trips.
    expect(store.records).toHaveLength(12);
    expect(store.records.map((r) => r.path)).toEqual([
      '/rest/v1/ministries',
      '/rest/v1/churches',
      '/rest/v1/members',
      '/rest/v1/services',
      '/rest/v1/ministries',
      '/rest/v1/ministries',
      '/rest/v1/member_roles',
      '/rest/v1/member_skills',
      '/rest/v1/availability',
      '/rest/v1/ministry_rules',
      '/rest/v1/instruments',
      '/rest/v1/schedule_assignments',
    ]);

    // The guard inspects the real PostgREST select, not a source-code string:
    // embedded relations keep their commas and must not be read as columns.
    const assignmentSelects = OBSERVED_SELECTS.filter((observed) => observed.table === 'schedule_assignments');
    expect(assignmentSelects).toHaveLength(1);
    expect(topLevelSelectTokens(assignmentSelects[0].select).filter((token) => !token.includes('('))).toEqual([
      'id', 'service_id', 'member_id', 'role_id', 'instrument_id',
      'is_leader', 'is_devotion', 'status', 'created_at', 'updated_at',
    ]);
    expect(assignmentSelects[0].select).not.toContain('notes');
    expect(assignmentSelects[0].select).toContain('member:members(');
    expect(assignmentSelects[0].select).toContain('role:roles(');
    expect(assignmentSelects[0].select).toContain('instrument:instruments(');
    expect(result.services).toHaveLength(1);
    expect(result.assignments).toEqual([]);
  });

  it('rejects the pre-fix schedule_assignments.notes projection with a 42703-style 400', async () => {
    // The exact top-level projection that shipped before the fix. If the
    // loader regresses to it, this guard reproduces the live PostgREST failure
    // that surfaced as the schedule tab's generic 500.
    const oldSelect = [
      'id', 'service_id', 'member_id', 'role_id', 'instrument_id', 'is_leader', 'is_devotion', 'status', 'notes',
      'created_at', 'updated_at',
      'member:members(id, full_name, status, avatar_url)',
      'role:roles(id, name)',
      'instrument:instruments(id, name)',
    ].join(', ');
    const url = new URL('https://placeholder.supabase.co/rest/v1/schedule_assignments');
    url.searchParams.set('select', oldSelect);

    expect(invalidScheduleAssignmentColumn(oldSelect)).toBe('notes');
    const response = await makeMockFetch()(url);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: '42703',
      message: 'column schedule_assignments.notes does not exist',
    });
  });

  it('accepts embedded relation tokens while validating only top-level schedule_assignments columns', async () => {
    const select = [
      'id', 'service_id', 'member_id', 'role_id', 'instrument_id',
      'is_leader', 'is_devotion', 'status', 'created_at', 'updated_at',
      'member:members(id, full_name, status, avatar_url)',
      'role:roles(id, name)',
      'instrument:instruments(id, name)',
    ].join(', ');
    const url = new URL('https://placeholder.supabase.co/rest/v1/schedule_assignments');
    url.searchParams.set('select', select);

    expect(invalidScheduleAssignmentColumn(select)).toBeUndefined();
    const response = await makeMockFetch()(url);

    expect(response.status).toBe(200);
  });

  it('schedule + readiness totals 19 unmemoized round trips (12 + 7)', async () => {
    const scheduleStore = createRoundTripStore();
    const readinessStore = createRoundTripStore();
    const countingFetch = createCountingFetch(makeMockFetch());
    testClient = createClient('https://placeholder.supabase.co', 'placeholder-anon-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: countingFetch },
    });

    await runWithRoundTripStore(scheduleStore, () => loadScheduleData('church-1', 0, 2026));
    await runWithRoundTripStore(readinessStore, () => loadAvailabilityReadiness('church-1', 0, 2026));

    expect(scheduleStore.records).toHaveLength(12);
    expect(readinessStore.records).toHaveLength(7);
    expect(scheduleStore.records.length + readinessStore.records.length).toBe(19);
  });
});
