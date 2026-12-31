'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getSupabaseClient } from '@/lib/supabase/client';
import { requestWithSessionRecovery } from '@/lib/auth/session-request';
import { Availability } from '@/lib/types/database';
import { getAvailableWeeks, getWeekDateRange } from '@/lib/utils/date-utils';
import { EventCalendar } from '@/components/events/event-calendar';
import { AnnouncementFeed } from '@/components/notifications/announcement-feed';
import { SongLineupPanel, type SongService } from '@/components/schedule/song-lineup-panel';
import { MemberProfileCard } from '@/components/members/member-profile-card';
import { CalendarCheck, CalendarDays, Check, Clock3, Lock, Send, X } from 'lucide-react';
import { DashboardLoadingSkeleton, Skeleton } from '@/components/ui/loading-skeleton';

type MemberInfo = { id: string; church_id: string; full_name: string; role: string; phone?: string | null };
type MemberProfileInfo = {
  fullName: string;
  accountRole: string;
  ministryRoles: string[];
  instruments: string[];
} | null;
type MonthlySubmission = { status: 'submitted' | 'approved' | 'revision_required'; revision_note?: string | null; reviewer_name?: string; reviewed_at?: string | null; version: number };
type ScheduleVersion = { service_id: string; schedule_version: number; status: string };

const monthName = (month: number) => new Date(2024, month, 1).toLocaleString('en-US', { month: 'long' });

function scheduleVersionFingerprint(versions: ScheduleVersion[]) {
  return versions
    .map((item) => `${item.service_id}:${item.schedule_version}:${item.status}`)
    .sort()
    .join('|');
}

function formatWeekRange(weekNumber: number, month: number, year: number) {
  const { start, end } = getWeekDateRange(weekNumber, month, year);
  const startLabel = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const endLabel = end.toLocaleDateString(
    'en-US',
    start.getMonth() === end.getMonth() ? { day: 'numeric' } : { month: 'short', day: 'numeric' }
  );
  return `${startLabel} – ${endLabel}`;
}

export default function MemberPage() {
  const router = useRouter();
  const currentMonth = new Date().getMonth();
  const currentYear = new Date().getFullYear();
  const [member, setMember] = useState<MemberInfo | null>(null);
  const [profile, setProfile] = useState<MemberProfileInfo>(null);
  const [selectedMonth, setSelectedMonth] = useState(`${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`);
  const year = Number(selectedMonth.slice(0, 4));
  const month = Number(selectedMonth.slice(5, 7)) - 1;
  const monthOptions = useMemo(() => Array.from({ length: 18 }, (_, index) => {
    const value = new Date(currentYear, currentMonth + index, 1);
    return { value: `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`, label: `${monthName(value.getMonth())} ${value.getFullYear()}` };
  }), [currentYear, currentMonth]);
  const availableWeeks = getAvailableWeeks(month, year);
  const [unavailableWeeks, setUnavailableWeeks] = useState<number[]>([]);
  const [requests, setRequests] = useState<Availability[]>([]);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [weekReasons, setWeekReasons] = useState<Record<string, string>>({});
  const [weekResubmittingId, setWeekResubmittingId] = useState<string | null>(null);
  const [weekRemovingId, setWeekRemovingId] = useState<string | null>(null);
  const [songServices, setSongServices] = useState<SongService[]>([]);
  const [loadingSongs, setLoadingSongs] = useState(true);
  const [songError, setSongError] = useState('');
  const [submission, setSubmission] = useState<MonthlySubmission | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [loadingSubmission, setLoadingSubmission] = useState(true);
  const [submissionLoadedFor, setSubmissionLoadedFor] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const submissionRequest = useRef(0);
  const songServicesRequest = useRef(0);
  const songVersionRequest = useRef(0);
  const scheduleVersionSnapshot = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void getSupabaseClient().auth.getSession().then(async ({ data }) => {
      if (!data.session) { router.replace('/login'); return; }
      // Justified profile lookup: SessionGuard already resolved identity, but
      // /api/auth/me is the only tenant-scoped source of ministryRoles and
      // instruments needed by MemberProfileCard. Keep this single request.
      const response = await requestWithSessionRecovery('/api/auth/me', {}, data.session.access_token);
      if (!response.ok) { router.replace('/dashboard'); return; }
      const result = await response.json() as {
        user: { member_id: string | null; church_id: string; role: string; member_name?: string | null; phone?: string | null };
        profile?: { memberId: string; fullName: string; accountRole: string; ministryRoles: string[]; instruments: string[] } | null;
      };
      if (!active) return;
      if (result.user.role !== 'member' || !result.user.member_id || !result.user.church_id) { router.replace('/dashboard'); return; }
      setMember({ id: result.user.member_id, church_id: result.user.church_id, full_name: result.user.member_name ?? 'Your profile', role: result.user.role, phone: result.user.phone });
      setProfile(result.profile ?? null);
    }).catch(() => {
      if (active) setError('Could not load your profile. Please refresh the page.');
    }).finally(() => { if (active) setLoadingProfile(false); });
    return () => { active = false; };
  }, [router]);

  const loadSubmission = useCallback(async () => {
    if (!member) return;
    const requestId = ++submissionRequest.current;
    setLoadingSubmission(true);
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch(`/api/availability/submission?month=${month}&year=${year}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
      if (!response.ok) throw new Error('Could not load your monthly availability.');
      const result = await response.json() as { submission: MonthlySubmission | null; availabilities: Availability[] };
      if (requestId !== submissionRequest.current) return;
      setSubmission(result.submission);
      setRequests(result.availabilities);
      const weeklyRows = result.availabilities.filter((item) => item.type === 'weekly' && item.status !== 'rejected');
      setUnavailableWeeks(weeklyRows.map((item) => item.week_number ?? 0).filter(Boolean));
      // Prefer an editable week's reason; approved weeks are locked and their
      // reason must not silently become the general reason for the new month.
      const existingReason = (weeklyRows.find((row) => row.status !== 'approved' && typeof row.reason === 'string' && row.reason.trim())
        ?? weeklyRows.find((row) => typeof row.reason === 'string' && row.reason.trim()))?.reason ?? '';
      setReason(existingReason);
      setReasonError('');
      setWeekReasons(Object.fromEntries(weeklyRows.filter((row) => row.status === 'revision_required').map((row) => [row.id, row.reason ?? ''])));
      setSubmissionLoadedFor(`${year}-${month}`);
      setError('');
    } catch (loadError) {
      if (requestId === submissionRequest.current) setError(loadError instanceof Error ? loadError.message : 'Could not load your monthly availability.');
    } finally {
      if (requestId === submissionRequest.current) setLoadingSubmission(false);
    }
  }, [member, month, year, setWeekReasons]);

  const loadSongServices = useCallback(async (showLoading = true) => {
    if (!member) return;
    const requestId = ++songServicesRequest.current;
    if (showLoading) setLoadingSongs(true);
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch(`/api/song-lineups?month=${month}&year=${year}`, { cache: 'no-store', headers: { Authorization: `Bearer ${session.access_token}` } });
      const result = await response.json() as { services?: SongService[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Could not load song lineups.');
      if (requestId === songServicesRequest.current) {
        setSongServices(result.services ?? []);
        scheduleVersionSnapshot.current = scheduleVersionFingerprint((result.services ?? []).map((service) => ({
          service_id: service.service_id,
          schedule_version: service.schedule_version ?? 0,
          status: service.schedule_status ?? '',
        })));
        setSongError('');
      }
    } catch (loadError) {
      if (requestId === songServicesRequest.current && showLoading) setSongError(loadError instanceof Error ? loadError.message : 'Could not load song lineups.');
    } finally {
      if (requestId === songServicesRequest.current) setLoadingSongs(false);
    }
  }, [member, month, year]);

  const refreshSongServicesIfVersionChanged = useCallback(async () => {
    if (!member || !navigator.onLine) return;
    const requestId = ++songVersionRequest.current;
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) return;
      const response = await fetch(`/api/song-lineups?month=${month}&year=${year}&versions_only=true`, {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json() as { versions?: ScheduleVersion[]; error?: string };
      if (!response.ok || requestId !== songVersionRequest.current) return;
      const nextFingerprint = scheduleVersionFingerprint(result.versions ?? []);
      const previousFingerprint = scheduleVersionSnapshot.current;
      if (previousFingerprint === null) {
        scheduleVersionSnapshot.current = nextFingerprint;
      } else if (nextFingerprint !== previousFingerprint) {
        void loadSongServices(false);
      }
    } catch {
      // Realtime remains the primary path. A later version check or reconnect
      // retries this lightweight snapshot request without hiding current data.
    }
  }, [member, month, year, loadSongServices]);

  // Refresh server state when the member or selected month changes.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void loadSubmission(); }, [loadSubmission]);

  useEffect(() => {
    const timer = setTimeout(() => { void loadSongServices(); }, 0);
    return () => clearTimeout(timer);
  }, [loadSongServices]);

  useEffect(() => {
    if (!member) return;
    const supabase = getSupabaseClient();
    const channel = supabase.channel(`monthly-availability-${member.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'availability', filter: `member_id=eq.${member.id}` }, () => { void loadSubmission(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'availability_submissions', filter: `member_id=eq.${member.id}` }, () => { void loadSubmission(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'song_lineups' }, () => { void loadSongServices(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'song_lineup_songs' }, () => { void loadSongServices(); })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [member, loadSubmission, loadSongServices]);

  useEffect(() => {
    if (!member) return;
    const supabase = getSupabaseClient();
    const topic = `church-schedule:${member.church_id}`;
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let fallbackTimer: number | null = null;

    const stopFallback = () => {
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
      fallbackTimer = null;
    };
    const startFallback = () => {
      if (fallbackTimer !== null) return;
      fallbackTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') void refreshSongServicesIfVersionChanged();
      }, 15000);
    };
    const refreshWhenActive = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void loadSongServices(false);
    };

    startFallback();
    const safetyTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshSongServicesIfVersionChanged();
    }, 60000);
    window.addEventListener('online', refreshWhenActive);
    document.addEventListener('visibilitychange', refreshWhenActive);

    void (async () => {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session || !active) return;
      await supabase.realtime.setAuth(session.access_token);
      if (!active) return;
      channel = supabase
        .channel(topic, { config: { private: true } })
        .on('broadcast', { event: 'schedule_changed' }, () => { void loadSongServices(false); })
        .subscribe((status) => {
          if (!active) return;
          if (status === 'SUBSCRIBED') {
            stopFallback();
            // Reconcile changes that may have happened between the first GET
            // and joining the private channel, and after automatic reconnects.
            void loadSongServices(false);
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            startFallback();
          }
        });
    })().catch(() => startFallback());

    return () => {
      active = false;
      stopFallback();
      window.clearInterval(safetyTimer);
      window.removeEventListener('online', refreshWhenActive);
      document.removeEventListener('visibilitychange', refreshWhenActive);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [member, loadSongServices, refreshSongServicesIfVersionChanged]);

  async function submitMonth() {
    const editableWeeks = unavailableWeeks.filter((week) => !lockedWeeks.has(week));
    if (editableWeeks.length > 0 && !reason.trim()) {
      setReasonError('A reason is required for each unavailability entry.');
      return;
    }
    setReasonError('');
    setError(''); setMessage(''); setSubmitting(true);
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch('/api/availability/submission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ month, year, entries: editableWeeks.map((week_number) => ({ type: 'weekly', week_number, reason: reason.trim() })) }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? 'Could not submit this month.');
      setMessage(unavailableWeeks.length === 0
        ? 'You are marked available for the full month.'
        : editableWeeks.length
          ? 'Monthly availability sent for coordinator review.'
          : 'Your approved weeks are unchanged.');
      await loadSubmission();
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : 'Could not submit this month.'); }
    finally { setSubmitting(false); }
  }

  async function resubmitWeek(request: Availability) {
    if (weekResubmittingId) return;
    const reasonText = (weekReasons[request.id] ?? '').trim();
    if (!reasonText) { setError('A reason is required for this week.'); return; }
    setError(''); setMessage(''); setWeekResubmittingId(request.id);
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch('/api/availability', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ id: request.id, reason: reasonText }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? 'Could not resubmit this week.');
      setMessage('Week resubmitted for coordinator review.');
      await loadSubmission();
    } catch (resubmitError) { setError(resubmitError instanceof Error ? resubmitError.message : 'Could not resubmit this week.'); }
    finally { setWeekResubmittingId(null); }
  }

  async function removeWeek(request: Availability) {
    if (weekRemovingId || weekResubmittingId) return;
    if (!window.confirm('Remove this week from your unavailability? You will be shown as available for that week.')) return;
    setError(''); setMessage(''); setWeekRemovingId(request.id);
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch('/api/availability', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ id: request.id, action: 'remove' }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? 'Could not remove this week.');
      setMessage('Week removed. You are available for that week.');
      await loadSubmission();
    } catch (removeError) { setError(removeError instanceof Error ? removeError.message : 'Could not remove this week.'); }
    finally { setWeekRemovingId(null); }
  }

  async function cancelLegacyRequest(id: string) {
    if (cancellingId) return;
    setError('');
    setCancellingId(id);
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch(`/api/availability?id=${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${session.access_token}` } });
      if (!response.ok) throw new Error('Could not cancel that request.');
      await loadSubmission();
    } catch (cancelError) { setError(cancelError instanceof Error ? cancelError.message : 'Could not cancel that request.'); }
    finally { setCancellingId(null); }
  }

  if (!member) return loadingProfile ? <DashboardLoadingSkeleton /> : <div role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{error || 'Could not load your member profile.'}</div>;
  const canSubmit = !submission || submission.status === 'revision_required';
  const visibleRequests = requests.filter((request) => request.status !== 'rejected');
  const lockedWeeks = new Set(requests.filter((request) => request.status === 'approved' && request.week_number).map((request) => request.week_number as number));
  const editableWeeks = unavailableWeeks.filter((week) => !lockedWeeks.has(week));
  const ministryRoles = profile?.ministryRoles ?? [];
  const instruments = profile?.instruments ?? [];
  return (
    <div className="mx-auto max-w-[1440px] space-y-7 pb-6 sm:pb-8">
      {/* The former page header ("Your month at a glance" plus its instructions)
          is gone: it described a page that was mostly one task, and it pushed the
          member's own details below the fold. The profile card leads the workspace
          instead; its own layout contract lives in the component. */}
      <MemberProfileCard
        fullName={profile?.fullName ?? member.full_name}
        phone={member.phone}
        ministryRoles={ministryRoles}
        instruments={instruments}
      />

      <AnnouncementFeed />

      <section aria-labelledby="song-lineups-heading" className="space-y-4">
        <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Assigned services</p><h2 id="song-lineups-heading" className="mt-1 font-display text-2xl font-semibold">Weekly Lineup songs</h2><p className="mt-1 text-sm text-muted-foreground">Songs submitted by your service’s worship leader appear here automatically.</p></div>
        {loadingSongs ? <div role="status" aria-busy="true" className="rounded-xl border border-border p-5 text-sm text-muted-foreground">Loading your service lineups…</div> : songError ? <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{songError}</p> : songServices.length ? <div className="grid gap-4 lg:grid-cols-2">{songServices.map((service) => <SongLineupPanel key={`${service.service_id}-${service.lineup?.updated_at ?? 'empty'}-${service.is_leader}`} service={service} onRefresh={() => void loadSongServices()} />)}</div> : <p className="rounded-xl border border-border bg-muted/20 p-4 text-sm text-muted-foreground">No service assignments for {monthName(month)} {year}.</p>}
      </section>

      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-12 lg:gap-6">
        {/* `lg:row-span-2` makes this card stretch across both rows the right column
            occupies (calendar + details) instead of stopping at the calendar's
            baseline and leaving a column of dead space. The inner flex column
            lets the submit block settle to the bottom via `mt-auto`, so the
            button does not float mid-card when the right column is taller. */}
        <Card className="flex flex-col overflow-visible lg:overflow-hidden lg:col-span-5 lg:row-span-2">
          <div className="border-b border-border bg-primary/[0.035] px-5 py-5 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Unavailability Submission Tab</p>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-2xl font-semibold">{monthName(month)} {year}</h2>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${!submission ? 'bg-muted text-muted-foreground' : submission.status === 'approved' ? 'bg-primary/15 text-primary' : submission.status === 'revision_required' ? 'bg-destructive/15 text-destructive' : 'bg-muted text-muted-foreground'}`}>
                {!submission ? <Clock3 className="size-3" /> : submission.status === 'approved' ? <CalendarCheck className="size-3" /> : submission.status === 'revision_required' ? <X className="size-3" /> : <Clock3 className="size-3" />}
                {!submission ? 'Not submitted' : submission.status === 'revision_required' ? 'Revision needed' : submission.status === 'approved' ? 'Approved' : 'Awaiting review'}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">Choose unavailable weeks, then send one complete monthly response.</p>
          </div>
          <CardContent className="flex flex-1 flex-col gap-5 p-5 sm:p-6">
            <div className="max-w-xs space-y-2"><Label htmlFor="member-month">Month</Label><Select value={selectedMonth} onValueChange={(value) => { if (value) { setSelectedMonth(value); setUnavailableWeeks([]); setReason(''); setReasonError(''); setWeekReasons({}); setMessage(''); setError(''); } }}><SelectTrigger id="member-month" className="h-10 w-full"><SelectValue placeholder="Choose month">{monthName(month)} {year}</SelectValue></SelectTrigger><SelectContent>{monthOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select></div>
            <fieldset disabled={!canSubmit || submitting} className="@container space-y-3 disabled:opacity-70">
              <legend className="text-sm font-medium">Which service weeks are you unavailable?</legend>
              {availableWeeks.length ? <div className="grid grid-cols-1 gap-2.5 @min-[26rem]:grid-cols-2">
                {availableWeeks.map((weekNumber) => {
                  const locked = lockedWeeks.has(weekNumber);
                  const checked = unavailableWeeks.includes(weekNumber) || locked;
                  return (
                    <label key={weekNumber} className={`group relative flex min-h-[4.5rem] min-w-0 items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors focus-within:ring-3 focus-within:ring-ring/40 ${locked ? 'cursor-not-allowed border-primary/25 bg-primary/[0.06]' : checked ? 'cursor-pointer border-primary/50 bg-primary/[0.07]' : 'cursor-pointer border-border bg-background/40 hover:border-primary/30 hover:bg-muted/40'}`}>
                      <input type="checkbox" className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" checked={checked} disabled={locked} onChange={(event) => setUnavailableWeeks((current) => event.target.checked ? [...current, weekNumber].sort((a, b) => a - b) : current.filter((week) => week !== weekNumber))} />
                      <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-md border-2 transition-colors peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 ${checked ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40 bg-transparent text-transparent group-hover:border-primary/50'}`}>
                        <Check className="size-4" strokeWidth={3} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="whitespace-nowrap text-sm font-semibold">Week {weekNumber}</span>
                          {locked ? <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-primary"><Lock className="size-2.5" />Locked</span> : null}
                        </span>
                        <span className={`mt-0.5 block truncate text-xs ${checked ? 'text-foreground/70' : 'text-muted-foreground'}`}>{formatWeekRange(weekNumber, month, year)}</span>
                      </span>
                    </label>
                  );
                })}
              </div> : <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">All service weeks in this month have passed.</p>}
              <div className="flex items-start gap-2 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-2.5 text-xs text-muted-foreground">
                <CalendarDays className="mt-0.5 size-4 shrink-0 text-primary" />
                <p className="min-w-0 flex-1 leading-relaxed">{unavailableWeeks.length
                  ? <>Unavailable for <span className="font-semibold text-foreground">{unavailableWeeks.length} week{unavailableWeeks.length === 1 ? '' : 's'}</span>{lockedWeeks.size ? ` · ${lockedWeeks.size} approved and locked` : ''}.</>
                  : <>You are available every service week this month.</>}</p>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="member-reason">Reason for unavailability</Label>
                  {editableWeeks.length > 0 ? <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Required</span> : null}
                </div>
                <Textarea id="member-reason" className="min-h-24" value={reason} onChange={(event) => { setReason(event.target.value); if (reasonError) setReasonError(''); }} placeholder={unavailableWeeks.some((week) => !lockedWeeks.has(week)) ? 'Explain why you are unavailable during the selected weeks.' : 'No reason needed for approved weeks.'} disabled={unavailableWeeks.every((week) => lockedWeeks.has(week))} aria-invalid={Boolean(reasonError)} aria-describedby={reasonError ? 'member-reason-error' : undefined} />
                {reasonError ? <p id="member-reason-error" role="alert" className="text-sm text-destructive">{reasonError}</p> : null}
                <p className="text-xs text-muted-foreground">Shared with your coordinator for each week you select.</p>
              </div>
            </fieldset>

            {loadingSubmission && submissionLoadedFor !== `${year}-${month}` ? <Skeleton className="h-24 w-full rounded-xl" /> : submission ? <div className={`rounded-xl border p-4 ${submission.status === 'approved' ? 'border-primary/20 bg-primary/5' : submission.status === 'revision_required' ? 'border-destructive/20 bg-destructive/5' : 'border-border bg-muted/35'}`}>
              <div className="flex items-start gap-3">
                <span className={`flex size-9 shrink-0 items-center justify-center rounded-full ${submission.status === 'approved' ? 'bg-primary/15 text-primary' : submission.status === 'revision_required' ? 'bg-destructive/15 text-destructive' : 'bg-muted text-muted-foreground'}`}>
                  {submission.status === 'approved' ? <CalendarCheck className="size-4" /> : submission.status === 'submitted' ? <Clock3 className="size-4" /> : <X className="size-4" />}
                </span>
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold">{submission.status === 'approved' ? 'Unavailability approved' : submission.status === 'revision_required' ? 'Revision requested' : 'Awaiting coordinator review'}</p>
                  <p className="text-xs text-muted-foreground">{submission.status === 'approved' ? 'Your coordinator approved this month’s response.' : submission.status === 'revision_required' ? 'Update the requested weeks below, then resubmit the month.' : 'You will be notified if a week needs revision.'}</p>
                  {submission.revision_note ? <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">Coordinator request: {submission.revision_note}</p> : null}
                  {submission.reviewed_at && submission.reviewer_name ? <p className="text-xs text-muted-foreground">Reviewed by {submission.reviewer_name} on {new Date(submission.reviewed_at).toLocaleDateString()}.</p> : null}
                  {submission.status === 'approved' || submission.status === 'submitted' ? <p className="text-xs text-muted-foreground">Locked while {submission.status === 'approved' ? 'approved' : 'under review'}. Contact the coordinator if it needs to change.</p> : null}
                </div>
              </div>
            </div> : null}
            {/* `mt-auto` pins the submit block to the bottom of the stretched card rather
                than leaving it directly under the week list. */}
            <div className="mt-auto space-y-3 border-t border-border/70 pt-4">
              <Button className="w-full sm:w-auto" onClick={() => void submitMonth()} disabled={!canSubmit || submitting || availableWeeks.length === 0}>
                <Send className="mr-2 size-4" />
                {submitting ? 'Submitting…' : submission?.status === 'revision_required' ? 'Resubmit month' : 'Submit month'}
              </Button>
              <p className="text-xs text-muted-foreground">{canSubmit ? 'Send this once for the whole month. You can still adjust it if the coordinator requests a revision.' : 'Your response is locked until the coordinator reviews it.'}</p>
              {message ? <p role="status" className="text-sm text-primary">{message}</p> : null}
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            </div>
          </CardContent>
        </Card>

        {/* The right column stacks the calendar above the details card. Both sit in
            the same `lg:col-span-7` column, so the details card reads as a
            continuation of the calendar rather than as an unrelated third panel
            wedged underneath the response card. `EventCalendar` renders its own
            Cards and its own internal two-column layout (month grid beside the
            selected-day panel), so it is placed in a plain grid cell rather than
            wrapped in another Card, which would double the chrome. It self-fetches
            /api/events and self-subscribes, and `canManage={false}` hides
            Add/Delete: a member reads the calendar here rather than navigating to a
            separate Events tab, which has been removed.

            The left card spans 2 rows (`lg:row-span-2`), so the right column must
            also span 2 rows to avoid an empty second row. We use a grid with
            `auto 1fr` rows at `lg+`: the calendar keeps its natural height, and the
            details card fills the remaining space to match the left card's height.

            On mobile, the calendar is constrained to a reasonable height to prevent
            it from pushing the details card off-screen and causing layout shifts
            when the form state changes. */}
      <div className="grid gap-6 grid-rows-[auto_1fr] lg:col-span-7 lg:row-span-2 lg:grid-rows-[auto_1fr] min-h-0 max-h-[calc(100dvh-var(--header-height,4rem)-var(--spacing-4))] lg:max-h-none overflow-hidden">
          <div className="member-calendar-wrapper h-[60vh] overflow-hidden lg:h-auto lg:max-h-none shrink-0">
            <EventCalendar canManage={false} className="h-full overflow-hidden lg:h-auto lg:overflow-visible" />
          </div>
          <Card className="min-h-0 flex flex-col lg:flex-1">
            <CardHeader><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-heading text-base leading-snug font-medium">Unavailability details</h2>{visibleRequests.length ? <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{visibleRequests.length} week{visibleRequests.length === 1 ? '' : 's'}</span> : null}</div></CardHeader>
            <CardContent>
              {loadingSubmission && submissionLoadedFor !== `${year}-${month}` ? <div aria-busy="true" aria-label="Loading availability details" role="status" className="space-y-3"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div> : !visibleRequests.length ? <p className="text-sm text-muted-foreground">{submission ? 'No unavailability details were submitted for this month.' : 'Submit the month above, even if you are available every week.'}</p> : <div className="space-y-2">
                {visibleRequests.map((request) => {
                  const locked = request.status === 'approved';
                  const needsRevision = request.status === 'revision_required';
                  const canResubmitWeek = needsRevision && submission?.status === 'submitted';
                  return <div key={request.id} className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-start sm:justify-between ${locked ? 'border-primary/20 bg-primary/5' : needsRevision ? 'border-destructive/30 bg-destructive/5' : 'border-border'}`}>
                    <div className="min-w-0">
                      <p className="font-medium">{request.type === 'weekly' ? `Week ${request.week_number} · ${monthName(request.month ?? month)} ${request.year ?? year}` : request.type}</p>
                      <p className="text-xs text-muted-foreground">{request.reason || 'No reason provided'} · {new Date(request.created_at).toLocaleDateString()}</p>
                      {needsRevision ? <div className="mt-2 space-y-1 text-sm text-destructive">
                        <p>Coordinator requested a revision for this week.</p>
                        {request.revision_note ? <p className="rounded-lg bg-destructive/5 p-2">{request.revision_note}</p> : null}
                        {canResubmitWeek ? <p className="text-muted-foreground">Update the reason, or remove the week if you are available after all.</p> : null}
                      </div> : null}
                      {canResubmitWeek ? <div className="mt-3 max-w-md space-y-2">
                        <Label htmlFor={`week-reason-${request.id}`}>Reason for week {request.week_number}</Label>
                        <Textarea id={`week-reason-${request.id}`} value={weekReasons[request.id] ?? ''} onChange={(event) => setWeekReasons((current) => ({ ...current, [request.id]: event.target.value }))} disabled={weekResubmittingId !== null || weekRemovingId !== null} />
                      </div> : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${locked ? 'bg-primary/15 text-primary' : needsRevision ? 'bg-destructive/15 text-destructive' : 'bg-muted text-muted-foreground'}`}>{String(request.status).replace('_', ' ')}</span>
                      {canResubmitWeek ? <Button size="sm" disabled={weekResubmittingId !== null || weekRemovingId !== null || !(weekReasons[request.id] ?? '').trim()} aria-busy={weekResubmittingId === request.id} onClick={() => void resubmitWeek(request)}>{weekResubmittingId === request.id ? 'Resubmitting…' : 'Resubmit week'}</Button> : null}
                      {canResubmitWeek ? <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" disabled={weekResubmittingId !== null || weekRemovingId !== null} aria-busy={weekRemovingId === request.id} onClick={() => void removeWeek(request)}>{weekRemovingId === request.id ? 'Removing…' : 'Remove week'}</Button> : null}
                      {request.status === 'pending' && !request.submission_id ? <Button variant="ghost" size="sm" disabled={cancellingId !== null} onClick={() => void cancelLegacyRequest(request.id)} aria-busy={cancellingId === request.id}>{cancellingId === request.id ? 'Cancelling…' : <><X className="mr-1 h-4 w-4" />Cancel</>}</Button> : null}
                    </div>
                  </div>;
                })}
              </div>}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
