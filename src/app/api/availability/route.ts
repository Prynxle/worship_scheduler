import { NextRequest, NextResponse } from 'next/server';
import { getAdminClient, getAuthContext, isStaff } from '@/lib/auth/server';
import { validateAvailabilityInput } from '@/lib/api/availability';
import { getWeekDateRange } from '@/lib/utils/date-utils';

export async function GET(request: NextRequest) {
  const context = await getAuthContext(request);
  if (!context) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const { searchParams } = new URL(request.url);
  const memberId = isStaff(context.role) ? searchParams.get('member_id') : context.memberId;
  if (!memberId) return NextResponse.json({ availabilities: [] });
  const { data, error } = await getAdminClient().from('availability').select('*').eq('church_id', context.churchId).eq('member_id', memberId);
  if (error) return NextResponse.json({ error: 'Could not load availability.' }, { status: 500 });
  return NextResponse.json({ availabilities: data ?? [] });
}

export async function POST(request: NextRequest) {
  const context = await getAuthContext(request);
  if (!context?.memberId) return NextResponse.json({ error: 'Only active members can submit availability.' }, { status: 403 });

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const validated = validateAvailabilityInput(body ?? {}, { requireReason: true });
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
  const { type, week_number, month, year, date, end_date, reason } = validated.value;

  if (type === 'recurring' && (month === undefined || year === undefined || week_number === undefined)) {
    return NextResponse.json({ error: 'Recurring unavailability must include its month, year, and week. Use monthly availability to submit it for review.' }, { status: 400 });
  }

  const submissionDate = date ? new Date(`${date.slice(0, 10)}T00:00:00Z`) : undefined;
  const submissionMonth = month ?? submissionDate?.getUTCMonth();
  const submissionYear = year ?? submissionDate?.getUTCFullYear();
  if (submissionMonth !== undefined && submissionYear !== undefined) {
    const { data: currentSubmission, error: submissionError } = await getAdminClient().from('availability_submissions')
      .select('status')
      .eq('church_id', context.churchId)
      .eq('member_id', context.memberId)
      .eq('month', submissionMonth)
      .eq('year', submissionYear)
      .eq('is_current', true)
      .maybeSingle();
    if (submissionError) return NextResponse.json({ error: 'Could not verify the monthly submission state.' }, { status: 500 });
    if (currentSubmission) return NextResponse.json({ error: 'This month already has a complete response. Use the monthly resubmission workflow after a coordinator requests revision.' }, { status: 409 });
  }

  if (type === 'weekly') {
    const weekRange = week_number !== undefined && month !== undefined && year !== undefined ? getWeekDateRange(week_number, month, year) : null;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    if (weekRange && weekRange.start.getTime() < todayStart.getTime()) {
      return NextResponse.json({ error: 'That week has already passed.' }, { status: 400 });
    }
    const { data: existing } = await getAdminClient().from('availability').select('id')
      .eq('church_id', context.churchId).eq('member_id', context.memberId).eq('type', 'weekly')
      .eq('week_number', week_number).eq('month', month).eq('year', year)
      .in('status', ['pending', 'approved', 'revision_required']).maybeSingle();
    if (existing) return NextResponse.json({ error: 'You already have a request for that week.' }, { status: 409 });
  }

  const { data, error } = await getAdminClient().from('availability').insert({
    member_id: context.memberId, church_id: context.churchId, type, week_number, month, year, date, end_date, reason, status: 'pending',
  }).select('*').single();
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'You already have a request for that week.' }, { status: 409 });
    return NextResponse.json({ error: 'Could not save availability.' }, { status: 500 });
  }
  return NextResponse.json({ availability: data }, { status: 201 });
}

export async function PUT(request: NextRequest) {
  const context = await getAuthContext(request);
  if (!context || !isStaff(context.role)) return NextResponse.json({ error: 'Staff access required.' }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const id = typeof body?.id === 'string' ? body.id : '';
  const action = body?.action === 'approve' || body?.action === 'revise' ? body.action : null;
  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  if (!id || !action) return NextResponse.json({ error: 'A valid availability id and action are required.' }, { status: 400 });
  if (action === 'revise' && !note) return NextResponse.json({ error: 'Add a note explaining the requested revision.' }, { status: 400 });

  const admin = getAdminClient();
  const rpc = action === 'approve' ? 'approve_submission_week' : 'revise_submission_week';
  const params = action === 'approve'
    ? { p_church_id: context.churchId, p_availability_id: id, p_reviewer_id: context.userId }
    : { p_church_id: context.churchId, p_availability_id: id, p_reviewer_id: context.userId, p_note: note };
  const { data, error } = await admin.rpc(rpc, params);
  if (error) {
    if (error.code === '42501') return NextResponse.json({ error: 'Coordinator authorization could not be verified.' }, { status: 403 });
    if (error.code === '22023') return NextResponse.json({ error: error.message || 'Invalid review request.' }, { status: 400 });
    if (error.code === '55000') return NextResponse.json({ error: error.message || 'This week cannot be reviewed right now.' }, { status: 409 });
    if (error.code === 'P0002') return NextResponse.json({ error: 'Availability not found' }, { status: 404 });
    return NextResponse.json({ error: 'Could not update availability.' }, { status: 500 });
  }
  return NextResponse.json({ availability: data });
}

export async function PATCH(request: NextRequest) {
  const context = await getAuthContext(request);
  if (!context?.memberId) return NextResponse.json({ error: 'Member access required.' }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const id = typeof body?.id === 'string' ? body.id : '';
  const requestedAction = body?.action;
  if (!id || (requestedAction !== undefined && requestedAction !== 'resubmit' && requestedAction !== 'remove')) {
    return NextResponse.json({ error: 'A valid availability id and action are required.' }, { status: 400 });
  }
  const admin = getAdminClient();

  if (requestedAction === 'remove') {
    const { data, error } = await admin.rpc('remove_revision_week', {
      p_church_id: context.churchId,
      p_availability_id: id,
      p_member_id: context.memberId,
    });
    if (error) {
      if (error.code === '55000') return NextResponse.json({ error: error.message || 'This week cannot be removed right now.' }, { status: 409 });
      if (error.code === 'P0002') return NextResponse.json({ error: 'Availability not found' }, { status: 404 });
      return NextResponse.json({ error: 'Could not remove this week.' }, { status: 500 });
    }
    return NextResponse.json({ availability: data });
  }

  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!reason) return NextResponse.json({ error: 'A reason is required for each unavailability entry.' }, { status: 400 });
  const { data, error } = await admin.rpc('resubmit_revision_week', {
    p_church_id: context.churchId,
    p_availability_id: id,
    p_member_id: context.memberId,
    p_reason: reason,
  });
  if (error) {
    if (error.code === '22023') return NextResponse.json({ error: 'A reason is required for each unavailability entry.' }, { status: 400 });
    if (error.code === '55000') return NextResponse.json({ error: error.message || 'This week cannot be resubmitted right now.' }, { status: 409 });
    if (error.code === 'P0002') return NextResponse.json({ error: 'Availability not found' }, { status: 404 });
    return NextResponse.json({ error: 'Could not resubmit this week.' }, { status: 500 });
  }
  return NextResponse.json({ availability: data });
}

export async function DELETE(request: NextRequest) {
  const context = await getAuthContext(request);
  if (!context) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Availability id is required.' }, { status: 400 });
  if (!isStaff(context.role) && !context.memberId) return NextResponse.json({ error: 'Member access required.' }, { status: 403 });

  const base = getAdminClient().from('availability').delete().eq('id', id).eq('church_id', context.churchId).is('submission_id', null).select('id');
  const query = isStaff(context.role) ? base : base.eq('member_id', context.memberId).eq('status', 'pending');
  const { data, error } = await query.maybeSingle();
  if (error) return NextResponse.json({ error: 'Could not delete availability.' }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Availability not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
