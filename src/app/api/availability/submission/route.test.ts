import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Contract tests for the monthly availability submission and review route.
 * The SQL RPC owns the lifecycle; this route owns input validation and the
 * SQLSTATE-to-response mapping, including the week-level revision conflict.
 */

const getAuthContext = vi.fn();
const requireStaff = vi.fn();
const getAdminClient = vi.fn();
const rpc = vi.fn();

vi.mock('@/lib/auth/server', () => ({
  getAuthContext: (request: Request) => getAuthContext(request),
  requireStaff: (request: Request) => requireStaff(request),
  getAdminClient: () => getAdminClient(),
  isStaff: (role: string) => role === 'admin' || role === 'coordinator',
}));

const { POST, PUT } = await import('./route');

const member = {
  authId: 'auth-2', userId: 'user-2', memberId: 'member-1', churchId: 'church-1',
  fullName: 'Ari', memberName: 'Ari', phone: null, role: 'member' as const,
};

const staff = {
  authId: 'auth-1', userId: 'user-1', memberId: null, churchId: 'church-1',
  fullName: 'Zed', memberName: null, phone: null, role: 'coordinator' as const,
};

function request(method: string, body: unknown): Request {
  return new Request('https://app.test/api/availability/submission', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  getAuthContext.mockResolvedValue(member);
  requireStaff.mockResolvedValue(staff);
  getAdminClient.mockReturnValue({ rpc: (name: string, args: unknown) => rpc(name, args) });
  rpc.mockResolvedValue({ data: 'submission-1', error: null });
});

describe('POST /api/availability/submission', () => {
  it('requires a reason for every unavailability entry', async () => {
    const response = await POST(request('POST', {
      month: 3, year: 2026, entries: [{ type: 'weekly', week_number: 2 }],
    }) as never);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'Entry 1: A reason is required for each unavailability entry.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('auto-approves a zero-unavailability submission', async () => {
    const response = await POST(request('POST', { month: 3, year: 2026, entries: [] }) as never);

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ submission_id: 'submission-1', status: 'approved' });
    expect(rpc).toHaveBeenCalledWith('submit_month_availability', {
      p_church_id: 'church-1', p_member_id: 'member-1', p_actor_id: 'user-2',
      p_month: 3, p_year: 2026, p_entries: [],
    });
  });
});

describe('PUT /api/availability/submission', () => {
  it('returns the staff rejection response untouched', async () => {
    const denied = Response.json({ error: 'Forbidden' }, { status: 403 });
    requireStaff.mockResolvedValue(denied);

    const response = await PUT(request('PUT', { id: 'submission-1', action: 'approved' }) as never);

    expect(response).toBe(denied);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('requires a note for a monthly revision request', async () => {
    const response = await PUT(request('PUT', { id: 'submission-1', action: 'revision_required', note: ' ' }) as never);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'Add a note explaining the requested revision.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('approves the month through the review RPC', async () => {
    rpc.mockResolvedValue({ data: { id: 'submission-1', status: 'approved' }, error: null });

    const response = await PUT(request('PUT', { id: 'submission-1', action: 'approved' }) as never);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ submission: { id: 'submission-1', status: 'approved' } });
    expect(rpc).toHaveBeenCalledWith('review_month_availability', {
      p_church_id: 'church-1', p_submission_id: 'submission-1', p_reviewer_id: 'user-1',
      p_action: 'approved', p_note: null,
    });
  });

  it('returns 409 when a week is still marked for revision', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '55000', message: 'one of the weeks is still for revision' } });

    const response = await PUT(request('PUT', { id: 'submission-1', action: 'approved' }) as never);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: 'one of the weeks is still for revision' });
  });
});
