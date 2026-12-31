import { describe, expect, it, vi } from 'vitest';
import { requestWithSessionRecovery } from '@/lib/auth/session-request';

describe('requestWithSessionRecovery', () => {
  it('refreshes and retries once when the access token is rejected', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const refresh = vi.fn().mockResolvedValue('fresh-token');

    const response = await requestWithSessionRecovery('/api/auth/me', {}, 'expired-token', refresh, fetcher);

    expect(response.status).toBe(200);
    expect(refresh).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer expired-token');
    expect(new Headers(fetcher.mock.calls[1][1]?.headers).get('Authorization')).toBe('Bearer fresh-token');
  });

  it('does not refresh for non-auth failures', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    const refresh = vi.fn();

    const response = await requestWithSessionRecovery('/api/auth/me', {}, 'token', refresh, fetcher);

    expect(response.status).toBe(503);
    expect(refresh).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('returns the original 401 when the refresh token cannot recover the session', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    const refresh = vi.fn().mockResolvedValue(null);

    const response = await requestWithSessionRecovery('/api/auth/me', {}, 'expired-token', refresh, fetcher);

    expect(response.status).toBe(401);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
