'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { getSupabaseClient } from '@/lib/supabase/client';
import { Availability } from '@/lib/types/database';
import { getAvailableWeeks, getWeekDateRange } from '@/lib/utils/date-utils';
import { EventCalendar } from '@/components/events/event-calendar';
import { AnnouncementFeed } from '@/components/notifications/announcement-feed';
import { SongLineupPanel, type SongService } from '@/components/schedule/song-lineup-panel';
import { MemberProfileCard } from '@/components/members/member-profile-card';
import { CalendarCheck, Check, Clock3, X } from 'lucide-react';
import { DashboardLoadingSkeleton, Skeleton } from '@/components/ui/loading-skeleton';

type MemberInfo = { id: string; full_name: string; role: string; phone?: string | null };
type MemberProfileInfo = {
  fullName: string;
  accountRole: string;
  ministryRoles: string[];
  instruments: string[];
} | null;
type MonthlySubmission = { status: 'submitted' | 'approved' | 'revision_required'; revision_note?: string | null; reviewer_name?: string; reviewed_at?: string | null; version: number };

const monthName = (month: number) => new Date(2024, month, 1).toLocaleString('en-US', { month: 'long' });

function formatWeek(weekNumber: number, month: number, year: number) {
  return getWeekDateRange(weekNumber, month, year).start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [requests, setRequests] = useState<Availability[]>([]);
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

  useEffect(() => {
    let active = true;
    void getSupabaseClient().auth.getSession().then(async ({ data }) => {
      if (!data.session) { router.replace('/login'); return; }
      // Justified profile lookup: SessionGuard already resolved identity, but
      // /api/auth/me is the only tenant-scoped source of ministryRoles and
      // instruments needed by MemberProfileCard. Keep this single request.
      const response = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${data.session.access_token}` } });
      if (!response.ok) { router.replace('/dashboard'); return; }
      const result = await response.json() as {
        user: { member_id: string | null; role: string; member_name?: string | null; phone?: string | null };
        profile?: { memberId: string; fullName: string; accountRole: string; ministryRoles: string[]; instruments: string[] } | null;
      };
      if (!active) return;
      if (result.user.role !== 'member' || !result.user.member_id) { router.replace('/dashboard'); return; }
      setMember({ id: result.user.member_id, full_name: result.user.member_name ?? 'Your profile', role: result.user.role, phone: result.user.phone });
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
      const nextWeeks = weeklyRows.map((item) => item.week_number ?? 0).filter(Boolean);
      const existingReason = weeklyRows.find((row) => typeof row.reason === 'string' && row.reason.trim())?.reason ?? '';
      setUnavailableWeeks(nextWeeks);
      setReason(existingReason);
      setReasonError('');
      setSubmissionLoadedFor(`${year}-${month}`);
      setError('');
    } catch (loadError) {
      if (requestId === submissionRequest.current) setError(loadError instanceof Error ? loadError.message : 'Could not load your monthly availability.');
    } finally {
      if (requestId === submissionRequest.current) setLoadingSubmission(false);
    }
  }, [member, month, year, setReason, setReasonError]);

  const loadSongServices = useCallback(async () => {
    if (!member) return;
    setLoadingSongs(true);
    setSongError('');
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch(`/api/song-lineups?month=${month}&year=${year}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
      const result = await response.json() as { services?: SongService[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Could not load song lineups.');
      setSongServices(result.services ?? []);
    } catch (loadError) { setSongError(loadError instanceof Error ? loadError.message : 'Could not load song lineups.'); }
    finally { setLoadingSongs(false); }
  }, [member, month, year]);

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
    return () => { void supabase.removeChannel(channel); };
  }, [member, loadSubmission, loadSongServices]);

  async function submitMonth() {
    setError(''); setMessage('');
    const trimmedReason = reason.trim();
    if (unavailableWeeks.length > 0 && !trimmedReason) {
      setReasonError('A reason is required for your unavailability.');
      setError('Add a reason before submitting your unavailability.');
      return;
    }
    setReasonError('');
    setSubmitting(true);
    try {
      const session = (await getSupabaseClient().auth.getSession()).data.session;
      if (!session) throw new Error('Your session has expired. Please sign in again.');
      const response = await fetch('/api/availability/submission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          month,
          year,
          entries: unavailableWeeks.map((week_number) => ({ type: 'weekly', week_number, reason: trimmedReason })),
        }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? 'Could not submit this month.');
      setMessage(unavailableWeeks.length ? 'Monthly availability sent for coordinator review.' : 'You are marked available for the full month. Your response is waiting for coordinator review.');
      await loadSubmission();
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : 'Could not submit this month.'); }
    finally { setSubmitting(false); }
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
        <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Assigned services</p><h2 id="song-lineups-heading" className="mt-1 font-display text-2xl font-semibold">Weekly worship songs</h2><p className="mt-1 text-sm text-muted-foreground">Songs submitted by your service’s worship leader appear here automatically.</p></div>
        {loadingSongs ? <div role="status" aria-busy="true" className="rounded-xl border border-border p-5 text-sm text-muted-foreground">Loading your service lineups…</div> : songError ? <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{songError}</p> : songServices.length ? <div className="grid gap-4 lg:grid-cols-2">{songServices.map((service) => <SongLineupPanel key={`${service.service_id}-${service.lineup?.updated_at ?? 'empty'}-${service.is_leader}`} service={service} onRefresh={() => void loadSongServices()} />)}</div> : <p className="rounded-xl border border-border bg-muted/20 p-4 text-sm text-muted-foreground">No service assignments for {monthName(month)} {year}.</p>}
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* `lg:row-span-2` makes this card stretch across both rows the right column
            occupies (calendar + details) instead of stopping at the calendar's
            baseline and leaving a column of dead space. The inner flex column
            lets the submit block settle to the bottom via `mt-auto`, so the
            button does not float mid-card when the right column is taller. */}
        <Card className="flex flex-col overflow-hidden lg:col-span-5 lg:row-span-2">
          <div className="border-b border-border bg-primary/[0.035] px-5 py-5 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Availability response</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">{monthName(month)} {year}</h2>
            <p className="mt-1 text-sm text-muted-foreground">Choose unavailable weeks, then send one complete monthly response.</p>
          </div>
          <CardContent className="flex flex-1 flex-col gap-5 p-5 sm:p-6">
            <div className="max-w-xs space-y-2"><Label htmlFor="member-month">Month</Label><Select value={selectedMonth} onValueChange={(value) => { if (value) { setSelectedMonth(value); setUnavailableWeeks([]); setReason(''); setReasonError(''); setMessage(''); setError(''); } }}><SelectTrigger id="member-month" className="h-10 w-full"><SelectValue placeholder="Choose month">{monthName(month)} {year}</SelectValue></SelectTrigger><SelectContent>{monthOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select></div>
            <fieldset disabled={!canSubmit || submitting} className="space-y-3 disabled:opacity-70">
              <legend className="text-sm font-medium">Which service weeks are you unavailable?</legend>
              {availableWeeks.length ? <div className="grid gap-2 sm:grid-cols-2">
                {availableWeeks.map((weekNumber) => {
                  const checked = unavailableWeeks.includes(weekNumber);
                  return (
                    <label
                      key={weekNumber}
                      className={[
                        'group flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm transition-all duration-150',
                        'focus-within:ring-[3px] focus-within:ring-ring/40',
                        checked
                          ? 'border-primary/45 bg-primary/8 shadow-sm ring-1 ring-primary/20'
                          : 'border-border/80 bg-card hover:border-primary/25 hover:bg-muted/40',
                      ].join(' ')}
                    >
                      <input
                        type="checkbox"
                        className="peer sr-only"
                        checked={checked}
                        onChange={(event) => {
                          const isChecked = event.target.checked;
                          setUnavailableWeeks((current) => isChecked ? [...current, weekNumber].sort((a, b) => a - b) : current.filter((week) => week !== weekNumber));
                        }}
                      />
                      <span
                        aria-hidden="true"
                        className="flex size-5 shrink-0 items-center justify-center rounded-md border-2 border-muted-foreground/30 bg-background text-transparent shadow-xs transition-all peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/40 peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground group-hover:border-primary/45"
                      >
                        <Check className="size-3.5 stroke-[3]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-foreground">Week {weekNumber}</span>
                        <span className="block text-xs text-muted-foreground">{formatWeek(weekNumber, month, year)}</span>
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${checked ? 'bg-primary/12 text-primary' : 'bg-muted text-muted-foreground'}`}>
                        {checked ? 'Unavailable' : 'Available'}
                      </span>
                    </label>
                  );
                })}
              </div> : <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">All service weeks in this month have passed.</p>}
              <p className="text-xs text-muted-foreground">{unavailableWeeks.length ? `Unavailable: week${unavailableWeeks.length === 1 ? '' : 's'} ${unavailableWeeks.join(', ')}.` : 'No weeks selected · available all month.'}</p>
              <div className={`space-y-2 rounded-xl border p-4 transition-colors ${unavailableWeeks.length > 0 ? 'border-border bg-background' : 'border-border/70 bg-muted/20'}`}>
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="unavailability-reason" className={unavailableWeeks.length > 0 ? '' : 'text-muted-foreground'}>Reason for unavailability</Label>
                  <span className="text-[11px] text-muted-foreground">{unavailableWeeks.length > 0 ? 'Required' : 'Select a week first'}</span>
                </div>
                <Textarea
                  id="unavailability-reason"
                  required={unavailableWeeks.length > 0}
                  rows={3}
                  value={reason}
                  disabled={unavailableWeeks.length === 0}
                  onChange={(event) => {
                    const value = event.target.value;
                    setReason(value);
                    if (value.trim()) setReasonError('');
                  }}
                  className={[
                    'min-h-24 resize-y bg-background',
                    unavailableWeeks.length === 0 ? 'cursor-not-allowed border-dashed bg-muted/30 text-muted-foreground opacity-70 placeholder:text-muted-foreground/70' : '',
                  ].join(' ')}
                  placeholder={unavailableWeeks.length > 0 ? 'Why are you unavailable for the selected week(s)?' : 'Select at least one unavailable week to add a reason.'}
                />
                {reasonError ? <p className="text-xs text-destructive">{reasonError}</p> : <p className="text-xs text-muted-foreground">{unavailableWeeks.length > 0 ? 'This reason will be used for all selected unavailable weeks.' : ''}</p>}
              </div>
            </fieldset>

            {loadingSubmission && submissionLoadedFor !== `${year}-${month}` ? <Skeleton className="h-24 w-full rounded-xl" /> : submission ? <div className={`rounded-xl border p-4 ${submission.status === 'approved' ? 'border-primary/20 bg-primary/5' : submission.status === 'revision_required' ? 'border-destructive/20 bg-destructive/5' : 'border-border bg-muted/35'}`}>
              <div className="flex items-center gap-2 text-sm font-semibold capitalize">{submission.status === 'approved' ? <CalendarCheck className="h-4 w-4 text-primary" /> : submission.status === 'submitted' ? <Clock3 className="h-4 w-4 text-muted-foreground" /> : <X className="h-4 w-4 text-destructive" />}{submission.status.replace('_', ' ')}</div>
              {submission.revision_note ? <p className="mt-2 text-sm">Coordinator request: {submission.revision_note}</p> : null}
              {submission.reviewed_at && submission.reviewer_name ? <p className="mt-2 text-xs text-muted-foreground">Reviewed by {submission.reviewer_name} on {new Date(submission.reviewed_at).toLocaleDateString()}.</p> : null}
              {submission.status === 'approved' || submission.status === 'submitted' ? <p className="mt-2 text-xs text-muted-foreground">This response is locked while it is submitted or approved. Contact the coordinator if it needs to change.</p> : null}
            </div> : null}
            {/* `mt-auto` pins the submit block to the bottom of the stretched card rather
                than leaving it directly under the week list. */}
            <div className="mt-auto space-y-3">
            <Button onClick={() => void submitMonth()} disabled={!canSubmit || submitting || availableWeeks.length === 0}>{submitting ? 'Submitting…' : submission?.status === 'revision_required' ? 'Resubmit month' : 'Submit month'}</Button>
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
            separate Events tab, which has been removed. */}
        <div className="space-y-6 lg:col-span-7">
          <EventCalendar canManage={false} />
          <Card>
            <CardHeader><h2 className="font-heading text-base leading-snug font-medium">Availability details</h2></CardHeader>
            <CardContent>
              {loadingSubmission && submissionLoadedFor !== `${year}-${month}` ? <div aria-busy="true" aria-label="Loading availability details" role="status" className="space-y-3"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div> : !requests.length ? <p className="text-sm text-muted-foreground">{submission ? 'No unavailability details were submitted for this month.' : 'Submit the month above, even if you are available every week.'}</p> : <div className="space-y-2">
                {requests.map((request) => <div key={request.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-4">
                  <div className="min-w-0"><p className="font-medium">{request.type === 'weekly' ? `Week ${request.week_number} · ${monthName(request.month ?? month)} ${request.year ?? year}` : request.type}</p><p className="text-xs text-muted-foreground break-words whitespace-pre-wrap">{request.reason?.trim() || 'No reason provided'} · {new Date(request.created_at).toLocaleDateString()}</p></div>
                  <div className="flex shrink-0 items-center gap-2"><span className="rounded-full bg-muted px-2.5 py-1 text-xs capitalize text-muted-foreground">{request.status}</span>{request.status === 'pending' && !request.submission_id ? <Button variant="ghost" size="sm" disabled={cancellingId !== null} onClick={() => void cancelLegacyRequest(request.id)} aria-busy={cancellingId === request.id}>{cancellingId === request.id ? 'Cancelling…' : <><X className="mr-1 h-4 w-4" />Cancel</>}</Button> : null}</div>
                </div>)}
              </div>}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
