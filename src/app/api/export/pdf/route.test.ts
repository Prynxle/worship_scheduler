import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Service } from '@/lib/types/database';

/**
 * Route-level contract tests for `POST /api/export/pdf`.
 *
 * Beyond generating the PDF bytes, the route persists every successful export
 * to `church_exports` so the Exports page can list and re-download it. The
 * stored bytes are base64 TEXT (the route encodes them explicitly; PostgREST
 * does not decode JSON base64 into bytea). Recording is non-fatal: if the
 * insert fails the direct download must still succeed.
 *
 * Export bookkeeping (dedup delete + insert) is deferred with next/server
 * `after()`. Tests mock `after` to capture callbacks and run them explicitly so
 * bookkeeping assertions remain deterministic without a real Next request scope.
 */

const scheduledAfter: Array<() => void | Promise<void>> = [];
const afterMock = vi.fn((callback: () => void | Promise<void>) => {
  scheduledAfter.push(callback);
});

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return {
    ...actual,
    after: (callback: () => void | Promise<void>) => afterMock(callback),
  };
});

import { POST } from './route';

const requireStaff = vi.fn();
const getAdminClient = vi.fn();
const loadScheduleData = vi.fn();
const transformServiceAssignments = vi.fn();
const generateSchedulePDF = vi.fn();

vi.mock('@/lib/auth/server', () => ({
  requireStaff: (request: Request) => requireStaff(request),
  getAdminClient: () => getAdminClient(),
}));

vi.mock('@/lib/scheduling/schedule-data', () => ({
  loadScheduleData: (churchId: string, month: number, year: number) =>
    loadScheduleData(churchId, month, year),
}));

vi.mock('@/lib/scheduling/service-transform', () => ({
  transformServiceAssignments: (service: Service, assignments: unknown[]) =>
    transformServiceAssignments(service, assignments),
}));

vi.mock('@/lib/export/pdf', () => ({
  generateSchedulePDF: (data: unknown) => generateSchedulePDF(data),
}));

const auth = { userId: 'user-1', churchId: 'church-1' } as never;

async function flushAfterCallbacks() {
  const callbacks = scheduledAfter.splice(0, scheduledAfter.length);
  for (const callback of callbacks) {
    await callback();
  }
}

const insert = vi.fn();
const maybeSingle = vi.fn();
function makeDeleteChain() {
  const chain: Record<string, unknown> = {};
  chain.eq = vi.fn(() => chain);
  chain.is = vi.fn(() => chain);
  chain.in = vi.fn(() => chain);
  chain.then = (resolve: (value: unknown) => void) => resolve({ error: null });
  return chain;
}
let lastDeleteChain: Record<string, ReturnType<typeof vi.fn>>;
function makeTrackedDeleteChain() {
  const chain = makeDeleteChain();
  lastDeleteChain = chain as unknown as Record<string, ReturnType<typeof vi.fn>>;
  return chain;
}
const deleteFn = vi.fn(() => makeTrackedDeleteChain());
function mockAdmin() {
  getAdminClient.mockReturnValue({
    from: vi.fn((table: string) =>
      table === 'church_exports'
        ? { insert, delete: deleteFn }
        : { select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })) }
    ),
  });
}

function storedService(overrides: Partial<Service> = {}): Service {
  return {
    id: 'service-w1', church_id: 'church-1', ministry_id: 'ministry-1',
    date: '2026-10-04', week_number: 3, month: 9, year: 2026,
    service_type: 'sunday', status: 'published', schedule_version: 2,
    unfilled_positions: [], active_overrides: {}, created_at: '', updated_at: '',
    ...overrides,
  } as Service;
}

function postRequest(body: unknown) {
  return new Request('https://app.test/api/export/pdf', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }) as never;
}

function callPost(body: unknown = { month: 9, year: 2026 }) {
  return POST(postRequest(body));
}

async function callPostAndFlush(body: unknown = { month: 9, year: 2026 }) {
  const response = await POST(postRequest(body));
  await flushAfterCallbacks();
  return response;
}

function lastInsertCall() {
  return insert.mock.calls[0][0] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  scheduledAfter.length = 0;
  requireStaff.mockResolvedValue(auth);
  loadScheduleData.mockResolvedValue({
    services: [storedService()],
    assignments: [],
    members: [], roles: [], instruments: [], rules: [], config: {}, monthlyAssignments: [],
  });
  transformServiceAssignments.mockImplementation((service: Service) => service);
  generateSchedulePDF.mockReturnValue({ output: vi.fn().mockReturnValue(new ArrayBuffer(6)) });
  insert.mockResolvedValue({ error: null });
  maybeSingle.mockResolvedValue({ data: { name: 'Test Church', logo_url: null }, error: null });
  mockAdmin();
});

describe('POST /api/export/pdf', () => {
  it('requires staff auth (403 before any parsing)', async () => {
    requireStaff.mockResolvedValue(new Response(null, { status: 403 }));
    const response = await callPost();
    expect(response.status).toBe(403);
    expect(insert).not.toHaveBeenCalled();
  });

  it('rejects an out-of-range month or missing year', async () => {
    expect((await callPost({ month: 12, year: 2026 })).status).toBe(400);
    expect((await callPost({ month: 9 })).status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it('exports a draft-only month as a staff report', async () => {
    loadScheduleData.mockResolvedValue({
      services: [storedService({ id: 'draft-1', status: 'draft' })],
      assignments: [],
      members: [], roles: [], instruments: [], rules: [], config: {}, monthlyAssignments: [],
    });
    const response = await callPostAndFlush();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(generateSchedulePDF.mock.calls[0][0].services).toHaveLength(1);
    expect(generateSchedulePDF.mock.calls[0][0].services[0]).toMatchObject({ id: 'draft-1', status: 'draft' });
    expect(afterMock).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalled();
  });

  it('exports every active week regardless of draft/validated/published status', async () => {
    loadScheduleData.mockResolvedValue({
      services: [
        storedService({ id: 'draft-3', week_number: 3, date: '2027-01-03', status: 'draft' }),
        storedService({ id: 'validated-10', week_number: 10, date: '2027-01-10', status: 'validated' }),
        storedService({ id: 'published-17', week_number: 17, date: '2027-01-17', status: 'published' }),
      ],
      assignments: [],
      members: [], roles: [], instruments: [], rules: [], config: {}, monthlyAssignments: [],
    });
    const response = await callPostAndFlush({ month: 0, year: 2027 });
    expect(response.status).toBe(200);
    expect(generateSchedulePDF).toHaveBeenCalledWith(
      expect.objectContaining({
        month: 0,
        year: 2027,
        services: [
          expect.objectContaining({ id: 'draft-3' }),
          expect.objectContaining({ id: 'validated-10' }),
          expect.objectContaining({ id: 'published-17' }),
        ],
      }),
    );
    expect(lastInsertCall()).toMatchObject({
      month: 0,
      year: 2027,
      week_numbers: null,
      filename: 'schedule-1-2027.pdf',
    });
  });

  it('returns a PDF for an empty month instead of a 400', async () => {
    loadScheduleData.mockResolvedValue({
      services: [],
      assignments: [],
      members: [], roles: [], instruments: [], rules: [], config: {}, monthlyAssignments: [],
    });
    const response = await callPostAndFlush({ month: 0, year: 2027 });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect((await response.arrayBuffer()).byteLength).toBe(6);
    expect(generateSchedulePDF).toHaveBeenCalledWith(expect.objectContaining({ services: [] }));
    expect(insert).toHaveBeenCalled();
  });

  it('excludes archived rows and amendments cannot duplicate a week', async () => {
    loadScheduleData.mockResolvedValue({
      services: [
        storedService({ id: 'archived-original', week_number: 3, status: 'archived' }),
        storedService({ id: 'amendment', week_number: 3, status: 'draft', revision_of: 'archived-original' }),
        storedService({ id: 'archived-only', week_number: 4, date: '2026-10-11', status: 'archived' }),
      ],
      assignments: [],
      members: [], roles: [], instruments: [], rules: [], config: {}, monthlyAssignments: [],
    });
    const response = await callPostAndFlush();
    expect(response.status).toBe(200);
    expect(generateSchedulePDF.mock.calls[0][0].services).toEqual([
      expect.objectContaining({ id: 'amendment', status: 'draft' }),
    ]);
    expect(lastInsertCall().week_numbers).toBeNull();
  });

  it('streams the PDF and persists a tenant-scoped export record', async () => {
    const response = await callPost();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect((await response.arrayBuffer()).byteLength).toBe(6);
    expect(afterMock).toHaveBeenCalledTimes(1);

    await flushAfterCallbacks();

    const record = lastInsertCall();
    expect(record).toMatchObject({
      church_id: 'church-1',
      created_by: 'user-1',
      month: 9,
      year: 2026,
      week_numbers: null,
      format: 'pdf',
      filename: 'schedule-10-2026.pdf',
      file_size: 6,
    });
    expect(deleteFn).toHaveBeenCalled();
    expect(lastDeleteChain.eq).toHaveBeenCalledWith('church_id', 'church-1');
    expect(lastDeleteChain.eq).toHaveBeenCalledWith('month', 9);
    expect(lastDeleteChain.eq).toHaveBeenCalledWith('year', 2026);
    expect(lastDeleteChain.eq).toHaveBeenCalledWith('format', 'pdf');
    expect(lastDeleteChain.is).toHaveBeenCalledWith('week_numbers', null);
    // The stored file survives a base64 round-trip back to the original bytes.
    expect(Buffer.from(String(record.file_data_base64), 'base64').byteLength).toBe(6);
  });

  it('ignores legacy week_numbers and still exports the whole month with all-week metadata', async () => {
    loadScheduleData.mockResolvedValue({
      services: [
        storedService({ id: 'w3', week_number: 3, date: '2026-10-04' }),
        storedService({ id: 'w4', week_number: 4, date: '2026-10-11' }),
      ],
      assignments: [],
      members: [],
      roles: [],
      instruments: [],
      rules: [],
      config: {},
      monthlyAssignments: [],
    });
    const response = await callPostAndFlush({ month: 9, year: 2026, week_numbers: [3] });
    expect(response.status).toBe(200);
    expect(generateSchedulePDF).toHaveBeenCalledWith(
      expect.objectContaining({
        month: 9,
        year: 2026,
        services: expect.arrayContaining([
          expect.objectContaining({ id: 'w3' }),
          expect.objectContaining({ id: 'w4' }),
        ]),
      }),
    );
    expect(generateSchedulePDF.mock.calls[0][0].services).toHaveLength(2);
    expect(lastInsertCall().week_numbers).toBeNull();
  });

  it('ignores legacy schedule_id and still exports the whole month', async () => {
    loadScheduleData.mockResolvedValue({
      services: [
        storedService({ id: 'w3', week_number: 3, date: '2026-10-04' }),
        storedService({ id: 'w4', week_number: 4, date: '2026-10-11' }),
      ],
      assignments: [],
      members: [],
      roles: [],
      instruments: [],
      rules: [],
      config: {},
      monthlyAssignments: [],
    });
    const response = await callPostAndFlush({ month: 9, year: 2026, schedule_id: 'w3' });
    expect(response.status).toBe(200);
    expect(generateSchedulePDF.mock.calls[0][0].services).toHaveLength(2);
    expect(lastInsertCall().week_numbers).toBeNull();
  });

  it('keeps the download working even when recording the export fails', async () => {
    insert.mockRejectedValue(new Error('database unavailable'));
    const response = await callPost();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(afterMock).toHaveBeenCalledTimes(1);

    await expect(flushAfterCallbacks()).resolves.toBeUndefined();
    expect(insert).toHaveBeenCalled();
  });
});

describe('POST /api/export/pdf fetch hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scheduledAfter.length = 0;
    requireStaff.mockResolvedValue(auth);
    loadScheduleData.mockResolvedValue({
      services: [storedService()],
      assignments: [],
      members: [], roles: [], instruments: [], rules: [], config: {}, monthlyAssignments: [],
    });
    transformServiceAssignments.mockImplementation((service: Service) => service);
    generateSchedulePDF.mockReturnValue({ output: vi.fn().mockReturnValue(new ArrayBuffer(6)) });
    insert.mockResolvedValue({ error: null });
    deleteFn.mockImplementation(() => makeDeleteChain());
    mockAdmin();
  });

  it('aborts a hanging remote fetch after 5s and still returns the PDF', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation((_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    vi.resetModules();
    vi.doMock('node:fs/promises', () => ({ readFile: vi.fn().mockRejectedValue(new Error('ENOENT')) }));
    const { POST: HardenedPOST } = await import('./route');

    maybeSingle.mockResolvedValue({ data: { name: 'Test Church', logo_url: 'https://example.com/logo.png' }, error: null });
    mockAdmin();

    const promise = HardenedPOST(postRequest({ month: 9, year: 2026 }));
    await vi.advanceTimersByTimeAsync(5000);
    const response = await promise;

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalled();

    vi.doUnmock('node:fs/promises');
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('is non-fatal when the fallback file is missing', async () => {
    vi.resetModules();
    vi.doMock('node:fs/promises', () => ({ readFile: vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })) }));
    const { POST: HardenedPOST } = await import('./route');

    maybeSingle.mockResolvedValue({ data: { name: 'Test Church', logo_url: null }, error: null });
    mockAdmin();

    const response = await HardenedPOST(postRequest({ month: 9, year: 2026 }));
    expect(response.status).toBe(200);

    vi.doUnmock('node:fs/promises');
  });
});