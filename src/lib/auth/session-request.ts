import { getSupabaseClient } from '@/lib/supabase/client';

type RefreshSession = () => Promise<string | null>;
type Fetcher = typeof fetch;

async function refreshAccessToken(): Promise<string | null> {
  const { data, error } = await getSupabaseClient().auth.refreshSession();
  return error ? null : data.session?.access_token ?? null;
}

/** Retry one authenticated request after refreshing an expired access token. */
export async function requestWithSessionRecovery(
  input: RequestInfo | URL,
  init: RequestInit,
  accessToken: string,
  refresh: RefreshSession = refreshAccessToken,
  fetcher: Fetcher = fetch,
): Promise<Response> {
  const send = (token: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetcher(input, { ...init, headers });
  };

  const response = await send(accessToken);
  if (response.status !== 401) return response;

  const refreshedToken = await refresh();
  return refreshedToken ? send(refreshedToken) : response;
}
