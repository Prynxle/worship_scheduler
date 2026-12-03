import { beforeEach, describe, expect, it, vi } from 'vitest';

const getAuthContext = vi.fn();
const getAdminClient = vi.fn();
const rpc = vi.fn();
const from = vi.fn();

vi.mock('@/lib/auth/server', () => ({
  getAuthContext: (request: Request) => getAuthContext(request),
  getAdminClient: () => getAdminClient(),
  isStaff: (role: string) => role === 'admin' || role === 'coordinator',
  requireStaff: vi.fn(),
}));

const { POST } = await import('./route');

const member = {
  authId: 'auth-1', userId: 'user-1', memberId: 'member-1', churchId: 'church-1',
  fullName: 'Mina', memberName: 'Mina', phone: null, role: 'member' as const,
};

function post(body: unknown): Request {
  return new Request('https://app.test/api/availability/submission', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  getAuthContext.mockResolvedValue(member);
  getAdminClient.mockReturnValue({ rpc, from });
  rpc.mockResolvedValue({ data: 'sub-1', error: null });
});

describe('POST /api/availability/submission', () => {
  it('rejects entries missing a reason with an entry-specific error', async () => {
    const response = await POST(post({ month: 2, year: 2026, entries: [{ type: 'weekly', week_number: 1 }] }) as never);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'Entry 1: A reason is required for each unavailability entry.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects blank reasons', async () => {
    const response = await POST(post({ month: 2, year: 2026, entries: [{ type: 'weekly', week_number: 1, reason: '   ' }] }) as never);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'Entry 1: A reason is required for each unavailability entry.' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('submits trimmed reasons to the RPC', async () => {
    const response = await POST(post({
      month: 2,
      year: 2026,
      entries: [{ type: 'weekly', week_number: 2, reason: '  Travel  ' }],
    }) as never);

    expect(response.status).toBe(201);
    expect(rpc).toHaveBeenCalledWith('submit_month_availability', {
      p_church_id: 'church-1',
      p_member_id: 'member-1',
      p_actor_id: 'user-1',
      p_month: 2,
      p_year: 2026,
      p_entries: [{ type: 'weekly', week_number: 2, date: undefined, end_date: undefined, reason: 'Travel' }],
    });
  });

  it('preserves tenant/auth boundary before RPC', async () => {
    getAuthContext.mockResolvedValue(null);
    const response = await POST(post({ month: 2, year: 2026, entries: [] }) as never);
    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});
