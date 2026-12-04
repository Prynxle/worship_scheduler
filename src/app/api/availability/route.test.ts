import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Contract tests for the per-week availability review endpoints.
 *
 * PUT is coordinator-only and delegates approval/revision to the SQL RPCs.
 * PATCH is member-only and resubmits a single revision-required week in place.
 * The route validates input and maps SQLSTATEs; the database owns the workflow
 * guards. Collaborators are mocked and only observable behaviour is asserted.
 */

const getAuthContext = vi.fn();
const getAdminClient = vi.fn();
const rpc = vi.fn();

vi.mock('@/lib/auth/server', () => ({
  getAuthContext: (request: Request) => getAuthContext(request),
  getAdminClient: () => getAdminClient(),
  // Mirrors the real helper: admin and coordinator are staff.
  isStaff: (role: string) => role === 'admin' || role === 'coordinator',
}));

const { POST, PUT, PATCH } = await import('./route');

const staff = {
  authId: 'auth-1', userId: 'user-1', memberId: null, churchId: 'church-1',
  fullName: 'Zed', memberName: null, phone: null, role: 'coordinator' as const,
};

const member = {
  authId: 'auth-2', userId: 'user-2', memberId: 'member-1', churchId: 'church-1',
  fullName: 'Ari', memberName: 'Ari', phone: null, role: 'member' as const,
};

const availability = { id: 'a-1', status: 'approved', week_number: 3, revision_note: null };

function request(method: string, body: unknown): Request {
  return new Request('https://app.test/api/availability', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function resolveRpc(result: { data?: unknown; error?: unknown }) {
  rpc.mockResolvedValue(result);
}

beforeEach(() => {
  vi.clearAllMocks();
  getAuthContext.mockResolvedValue(staff);
  getAdminClient.mockReturnValue({ rpc: (name: string, args: unknown) => rpc(name, args) });
  resolveRpc({ data: availability, error: null });
});

describe('PUT /api/availability — access and input', () => {
  it('refuses a member before any database access', async () => {
    getAuthContext.mockResolvedValue(member);

    const response = await PUT(request('PUT', { id: 'a-1', action: 'approve' }) as never);

    expect(response.status).toBe(403);
    expect(getAdminClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated caller before any database access', async () => {
    getAuthContext.mockResolvedValue(null);

    const response = await PUT(request('PUT', { id: 'a-1', action: 'approve' }) as never);

    expect(response.status).toBe(403);
    expect(getAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing id', { action: 'approve' }],
    ['an unsupported action', { id: 'a-1', action: 'rejected' }],
  ])('returns 400 for %s without touching the database', async (_label, body) => {
    const response = await PUT(request('PUT', body) as never);

    expect(response.status).toBe(400);
    expect(getAdminClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('requires a note when requesting a week revision', async () => {
    const response = await PUT(request('PUT', { id: 'a-1', action: 'revise', note: '  ' }) as never);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'Add a note explaining the requested revision.' });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('PUT /api/availability — per-week review RPCs', () => {
  it('approves a specific week through the scoped RPC', async () => {
    const response = await PUT(request('PUT', { id: 'a-1', action: 'approve' }) as never);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ availability });
    expect(rpc).toHaveBeenCalledWith('approve_submission_week', {
      p_church_id: 'church-1', p_availability_id: 'a-1', p_reviewer_id: 'user-1',
    });
  });

  it('revises a specific week with the trimmed note through the scoped RPC', async () => {
    const response = await PUT(request('PUT', { id: 'a-1', action: 'revise', note: '  Week 3 changed.  ' }) as never);

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('revise_submission_week', {
      p_church_id: 'church-1', p_availability_id: 'a-1', p_reviewer_id: 'user-1', p_note: 'Week 3 changed.',
    });
  });

  it.each([
    ['42501', 403, 'Coordinator authorization could not be verified.'],
    ['22023', 400, 'A revision note is required.'],
    ['55000', 409, 'Only pending weeks can be approved.'],
    ['P0002', 404, 'Availability not found'],
  ])('maps SQLSTATE %s to %i', async (code, status, message) => {
    resolveRpc({ data: null, error: { code, message } });

    const response = await PUT(request('PUT', { id: 'a-1', action: 'approve' }) as never);

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error: message });
  });

  it('returns a generic 500 for an unmapped database failure', async () => {
    resolveRpc({ data: null, error: { code: 'XX000', message: 'boom' } });

    const response = await PUT(request('PUT', { id: 'a-1', action: 'approve' }) as never);

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'Could not update availability.' });
  });
});

describe('PATCH /api/availability — member week resubmission', () => {
  it('refuses staff and unauthenticated callers without a member identity', async () => {
    getAuthContext.mockResolvedValue(staff);

    const response = await PATCH(request('PATCH', { id: 'a-1', reason: 'Changed.' }) as never);

    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('requires a trimmed reason', async () => {
    getAuthContext.mockResolvedValue(member);

    const response = await PATCH(request('PATCH', { id: 'a-1', reason: '   ' }) as never);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'A reason is required for each unavailability entry.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('resubmits the week for the authenticated member through the RPC', async () => {
    getAuthContext.mockResolvedValue(member);

    const response = await PATCH(request('PATCH', { id: 'a-1', reason: '  Replaced reason.  ' }) as never);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ availability });
    expect(rpc).toHaveBeenCalledWith('resubmit_revision_week', {
      p_church_id: 'church-1', p_availability_id: 'a-1', p_member_id: 'member-1', p_reason: 'Replaced reason.',
    });
  });

  it('removes a revision-required week for the authenticated member through the RPC', async () => {
    getAuthContext.mockResolvedValue(member);

    const response = await PATCH(request('PATCH', { id: 'a-1', action: 'remove' }) as never);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ availability });
    expect(rpc).toHaveBeenCalledWith('remove_revision_week', {
      p_church_id: 'church-1', p_availability_id: 'a-1', p_member_id: 'member-1',
    });
  });

  it('rejects an unknown week action without touching the database', async () => {
    getAuthContext.mockResolvedValue(member);

    const response = await PATCH(request('PATCH', { id: 'a-1', action: 'delete' }) as never);

    expect(response.status).toBe(400);
    expect(getAdminClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['22023', 400, 'A reason is required for each unavailability entry.'],
    ['55000', 409, 'This month is not currently awaiting review.'],
    ['P0002', 404, 'Availability not found'],
  ])('maps resubmit SQLSTATE %s to %i', async (code, status, message) => {
    getAuthContext.mockResolvedValue(member);
    resolveRpc({ data: null, error: { code, message } });

    const response = await PATCH(request('PATCH', { id: 'a-1', reason: 'Changed.' }) as never);

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error: message });
  });

  it.each([
    ['55000', 409, 'Only revision-required weeks can be removed here.'],
    ['P0002', 404, 'Availability not found'],
  ])('maps remove SQLSTATE %s to %i', async (code, status, message) => {
    getAuthContext.mockResolvedValue(member);
    resolveRpc({ data: null, error: { code, message } });

    const response = await PATCH(request('PATCH', { id: 'a-1', action: 'remove' }) as never);

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error: message });
  });

  it('returns a generic 500 for an unmapped remove failure', async () => {
    getAuthContext.mockResolvedValue(member);
    resolveRpc({ data: null, error: { code: 'XX000', message: 'boom' } });

    const response = await PATCH(request('PATCH', { id: 'a-1', action: 'remove' }) as never);

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'Could not remove this week.' });
  });
});

describe('POST /api/availability — reason-required legacy path', () => {
  it('rejects an unavailability entry without a reason before writing', async () => {
    getAuthContext.mockResolvedValue(member);

    const response = await POST(request('POST', {
      type: 'weekly', week_number: 2, month: 3, year: 2026,
    }) as never);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'A reason is required for each unavailability entry.' });
    expect(getAdminClient).not.toHaveBeenCalled();
  });
});
