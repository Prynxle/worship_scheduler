'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSessionUser } from '@/contexts/session-context';
import { getSupabaseClient } from '@/lib/supabase/client';
import { parseAnnouncementPage, type AnnouncementPage } from '@/lib/notifications/feed';
import {
  ANNOUNCEMENT_FIRST_PAGE_QUERY,
  announcementFirstPageCache,
  type AnnouncementFirstPageResult,
  type AnnouncementIdentity,
} from '@/lib/notifications/first-page-loader';

type ReloadOptions = { silent?: boolean; force?: boolean };

const EMPTY_PAGE: AnnouncementPage = { notifications: [], nextCursor: null, unreadCount: 0 };

/**
 * Shared first-page and older-page contract for the header bell and the member
 * workspace feed. Both surfaces can mount together on /member, so the tenant-
 * scoped first page is loaded through one generation-aware cache. The cache key
 * uses only authenticated church/user identity and the query, never a token.
 */
export function useAnnouncementFirstPage(errorLabel: 'notifications' | 'announcements') {
  const user = useSessionUser();
  const userId = user?.id ?? '';
  const churchId = user?.church_id ?? '';
  const identity = useMemo<AnnouncementIdentity | null>(
    () => (userId && churchId ? { userId, churchId } : null),
    [userId, churchId],
  );
  const identityRef = useRef(identity);
  useEffect(() => { identityRef.current = identity; }, [identity]);

  const [page, setPage] = useState<AnnouncementPage>(EMPTY_PAGE);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadingMoreRef = useRef(false);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const { data } = await getSupabaseClient().auth.getSession();
    if (!data.session) throw new Error('Your session has expired. Please sign in again.');
    return { Authorization: `Bearer ${data.session.access_token}` };
  }, []);

  const fetchFirstPage = useCallback(async () => {
    const headers = await authHeaders();
    const response = await fetch(`/api/announcements?${ANNOUNCEMENT_FIRST_PAGE_QUERY}`, {
      headers,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error((payload as { error?: string } | null)?.error ?? `Could not load ${errorLabel}.`);
    }
    return payload;
  }, [authHeaders, errorLabel]);

  const applyResult = useCallback((result: AnnouncementFirstPageResult) => {
    const expectedKey = identity
      ? announcementFirstPageCache.keyFor(identity, ANNOUNCEMENT_FIRST_PAGE_QUERY)
      : '';
    // Drop superseded responses and anything resolved for a different tenant
    // or account entirely, including its error state.
    if (result.stale || (expectedKey && result.key !== expectedKey)) return false;
    if (result.status === 'error') {
      setError(result.error?.message ?? `Could not load ${errorLabel}.`);
      return true;
    }
    if (!result.page) return false;
    setPage(result.page);
    setError(null);
    return true;
  }, [identity, errorLabel]);

  const reload = useCallback(async (options: ReloadOptions = {}) => {
    const { silent = false, force = false } = options;
    if (!identity) {
      setError('Could not identify your account.');
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    const result = await announcementFirstPageCache.load({
      identity,
      query: ANNOUNCEMENT_FIRST_PAGE_QUERY,
      force,
      fetcher: fetchFirstPage,
    });
    if (applyResult(result)) setLoading(false);
  }, [identity, fetchFirstPage, applyResult]);

  useEffect(() => {
    // Keep the documented mount deferral: load() writes state, and scheduling
    // it out of the effect body avoids a StrictMode double-load cascade.
    const timer = setTimeout(() => { void reload({ silent: true }); }, 0);
    return () => clearTimeout(timer);
  }, [reload]);

  const loadMore = useCallback(async () => {
    const activeIdentity = identity;
    if (!activeIdentity || !page.nextCursor || loadingMoreRef.current) return;

    const key = announcementFirstPageCache.keyFor(activeIdentity, ANNOUNCEMENT_FIRST_PAGE_QUERY);
    const generation = announcementFirstPageCache.generationOf(activeIdentity, ANNOUNCEMENT_FIRST_PAGE_QUERY);
    loadingMoreRef.current = true;
    setLoadingMore(true);

    const isCurrent = () =>
      key === announcementFirstPageCache.keyFor(identityRef.current, ANNOUNCEMENT_FIRST_PAGE_QUERY)
      && generation === announcementFirstPageCache.generationOf(activeIdentity, ANNOUNCEMENT_FIRST_PAGE_QUERY);

    try {
      const headers = await authHeaders();
      const response = await fetch(
        `/api/announcements?${ANNOUNCEMENT_FIRST_PAGE_QUERY}&before=${encodeURIComponent(page.nextCursor)}`,
        { headers },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error((payload as { error?: string } | null)?.error ?? `Could not load ${errorLabel}.`);
      }
      const olderPage = parseAnnouncementPage(payload);
      if (!isCurrent()) return;
      setPage((current) => ({
        notifications: [...current.notifications, ...olderPage.notifications],
        nextCursor: olderPage.nextCursor,
        // Older pages never replace the authoritative unread count from the
        // first page, matching the previous surface behavior.
        unreadCount: current.unreadCount,
      }));
      setError(null);
    } catch (cause) {
      if (isCurrent()) setError(cause instanceof Error ? cause.message : `Could not load ${errorLabel}.`);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [identity, page.nextCursor, authHeaders, errorLabel]);

  const invalidate = useCallback(() => {
    if (identity) announcementFirstPageCache.invalidate(identity, ANNOUNCEMENT_FIRST_PAGE_QUERY);
  }, [identity]);

  useEffect(() => {
    if (!identity) return;
    return announcementFirstPageCache.subscribe(identity, ANNOUNCEMENT_FIRST_PAGE_QUERY, () => {
      void reload({ silent: true, force: true });
    });
  }, [identity, reload]);

  return {
    notifications: page.notifications,
    nextCursor: page.nextCursor,
    unreadCount: page.unreadCount,
    loading,
    loadingMore,
    error,
    reload,
    loadMore,
    invalidate,
    authHeaders,
    setPage,
  };
}
