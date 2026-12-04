-- Week-level revision flow for monthly availability submissions.
ALTER TABLE public.availability
  DROP CONSTRAINT IF EXISTS availability_status_check;
ALTER TABLE public.availability
  ADD CONSTRAINT availability_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'revision_required'));
ALTER TABLE public.availability
  ADD COLUMN IF NOT EXISTS revision_note TEXT;

-- Week uniqueness must cover revision-required rows too, otherwise a revised
-- week can be duplicated by the whole-month resubmission path.
DROP INDEX IF EXISTS public.availability_active_weekly_member_month_week_idx;
CREATE UNIQUE INDEX availability_active_weekly_member_month_week_idx
  ON public.availability(member_id, year, month, week_number)
  WHERE type = 'weekly'
    AND status IN ('pending', 'approved', 'revision_required')
    AND month IS NOT NULL
    AND year IS NOT NULL;

-- Revise a single submitted availability row.
CREATE OR REPLACE FUNCTION public.revise_submission_week(
  p_church_id UUID, p_availability_id UUID, p_reviewer_id UUID, p_note TEXT
)
RETURNS public.availability
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_row public.availability%ROWTYPE;
  v_submission public.availability_submissions%ROWTYPE;
  v_note TEXT := pg_catalog.btrim(COALESCE(p_note, ''));
BEGIN
  IF v_note = '' THEN RAISE EXCEPTION 'A revision note is required.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_row FROM public.availability a WHERE a.id = p_availability_id AND a.church_id = p_church_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Availability not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_row.submission_id IS NULL THEN RAISE EXCEPTION 'Only submitted availability rows can be revised.' USING ERRCODE = '55000'; END IF;
  SELECT * INTO v_submission FROM public.availability_submissions s WHERE s.id = v_row.submission_id AND s.church_id = p_church_id AND s.is_current FOR UPDATE;
  IF NOT FOUND OR v_submission.status <> 'submitted' THEN RAISE EXCEPTION 'This month is not currently awaiting review.' USING ERRCODE = '55000'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_reviewer_id AND u.church_id = p_church_id AND u.is_active AND u.role IN ('admin','coordinator')) THEN
    RAISE EXCEPTION 'Coordinator authorization could not be verified.' USING ERRCODE = '42501';
  END IF;
  IF v_row.status = 'approved' THEN
    RAISE EXCEPTION 'Approved weeks cannot be revised without a new member submission.' USING ERRCODE = '55000';
  END IF;
  UPDATE public.availability SET status = 'revision_required', revision_note = v_note WHERE id = p_availability_id RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- Approve a single submitted availability row; auto-approve submission when all resolved.
CREATE OR REPLACE FUNCTION public.approve_submission_week(
  p_church_id UUID, p_availability_id UUID, p_reviewer_id UUID
)
RETURNS public.availability
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_row public.availability%ROWTYPE;
  v_submission public.availability_submissions%ROWTYPE;
  v_pending_or_revision INTEGER;
BEGIN
  SELECT * INTO v_row FROM public.availability a WHERE a.id = p_availability_id AND a.church_id = p_church_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Availability not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_row.submission_id IS NULL THEN RAISE EXCEPTION 'Only submitted availability rows can be approved here.' USING ERRCODE = '55000'; END IF;
  SELECT * INTO v_submission FROM public.availability_submissions s WHERE s.id = v_row.submission_id AND s.church_id = p_church_id AND s.is_current FOR UPDATE;
  IF NOT FOUND OR v_submission.status <> 'submitted' THEN RAISE EXCEPTION 'This month is not currently awaiting review.' USING ERRCODE = '55000'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_reviewer_id AND u.church_id = p_church_id AND u.is_active AND u.role IN ('admin','coordinator')) THEN
    RAISE EXCEPTION 'Coordinator authorization could not be verified.' USING ERRCODE = '42501';
  END IF;
  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending weeks can be approved.' USING ERRCODE = '55000';
  END IF;
  UPDATE public.availability SET status = 'approved', revision_note = NULL WHERE id = p_availability_id RETURNING * INTO v_row;
  SELECT COUNT(*) INTO v_pending_or_revision FROM public.availability a WHERE a.submission_id = v_submission.id AND a.church_id = p_church_id AND a.status IN ('pending','revision_required');
  IF v_pending_or_revision = 0 THEN
    UPDATE public.availability_submissions SET status = 'approved', reviewed_by = p_reviewer_id, reviewed_at = NOW(), revision_note = NULL WHERE id = v_submission.id;
    INSERT INTO public.availability_submission_review_log(church_id, submission_id, reviewer_id, action, note)
    VALUES (p_church_id, v_submission.id, p_reviewer_id, 'approved', 'Auto-approved: all unavailable weeks resolved.');
  END IF;
  RETURN v_row;
END;
$$;

-- Member resubmits a specific revision_required week in place.
CREATE OR REPLACE FUNCTION public.resubmit_revision_week(
  p_church_id UUID, p_availability_id UUID, p_member_id UUID, p_reason TEXT
)
RETURNS public.availability
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_row public.availability%ROWTYPE;
  v_submission public.availability_submissions%ROWTYPE;
  v_reason TEXT := pg_catalog.btrim(COALESCE(p_reason, ''));
BEGIN
  IF v_reason = '' THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_row FROM public.availability a WHERE a.id = p_availability_id AND a.church_id = p_church_id AND a.member_id = p_member_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Availability not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_row.status <> 'revision_required' THEN RAISE EXCEPTION 'Only revision-required weeks can be resubmitted here.' USING ERRCODE = '55000'; END IF;
  IF v_row.submission_id IS NULL THEN RAISE EXCEPTION 'This availability row is not part of a submission.' USING ERRCODE = '55000'; END IF;
  SELECT * INTO v_submission FROM public.availability_submissions s WHERE s.id = v_row.submission_id AND s.church_id = p_church_id AND s.is_current FOR UPDATE;
  IF NOT FOUND OR v_submission.status <> 'submitted' THEN RAISE EXCEPTION 'This month is not currently awaiting review.' USING ERRCODE = '55000'; END IF;
  UPDATE public.availability SET status = 'pending', reason = v_reason, revision_note = NULL WHERE id = p_availability_id RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- Monthly review: approve approves pending weeks if no revision_required; monthly revise marks submission revision_required.
CREATE OR REPLACE FUNCTION public.review_month_availability(
  p_church_id UUID, p_submission_id UUID, p_reviewer_id UUID, p_action TEXT, p_note TEXT DEFAULT NULL
)
RETURNS public.availability_submissions
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_submission public.availability_submissions%ROWTYPE;
  v_has_revision INTEGER;
BEGIN
  IF p_action NOT IN ('approved','revision_required')
     OR (p_action = 'revision_required' AND pg_catalog.btrim(COALESCE(p_note,'')) = '') THEN
    RAISE EXCEPTION 'A valid review action and revision note are required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_submission FROM public.availability_submissions s WHERE s.id = p_submission_id AND s.church_id = p_church_id AND s.is_current FOR UPDATE;
  IF NOT FOUND OR v_submission.status <> 'submitted' THEN
    RAISE EXCEPTION 'Submitted availability was not found' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_reviewer_id AND u.church_id = p_church_id AND u.is_active AND u.role IN ('admin','coordinator')) THEN
    RAISE EXCEPTION 'Coordinator authorization could not be verified' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'approved' THEN
    SELECT COUNT(*) INTO v_has_revision FROM public.availability a WHERE a.submission_id = p_submission_id AND a.church_id = p_church_id AND a.status = 'revision_required';
    IF v_has_revision > 0 THEN
      RAISE EXCEPTION 'one of the weeks is still for revision' USING ERRCODE = '55000';
    END IF;
    UPDATE public.availability SET status = 'approved', revision_note = NULL
      WHERE submission_id = p_submission_id AND church_id = p_church_id AND status = 'pending';
    UPDATE public.availability_submissions
      SET status = 'approved', reviewed_by = p_reviewer_id, reviewed_at = NOW(), revision_note = NULL
      WHERE id = p_submission_id RETURNING * INTO v_submission;
  ELSE
    -- Monthly revise: every week goes back to the member for editing, including
    -- weeks that were already approved. The submission carries the general note.
    UPDATE public.availability
      SET status = 'revision_required'
      WHERE submission_id = p_submission_id AND church_id = p_church_id
        AND status IN ('pending', 'approved');
    UPDATE public.availability_submissions
      SET status = 'revision_required', reviewed_by = p_reviewer_id, reviewed_at = NOW(), revision_note = NULLIF(p_note,'')
      WHERE id = p_submission_id RETURNING * INTO v_submission;
  END IF;

  INSERT INTO public.availability_submission_review_log(church_id, submission_id, reviewer_id, action, note)
  VALUES (p_church_id, p_submission_id, p_reviewer_id, p_action, NULLIF(p_note,''));
  RETURN v_submission;
END;
$$;

-- Zero-unavailability submissions auto-approve.
CREATE OR REPLACE FUNCTION public.submit_month_availability(
  p_church_id UUID, p_member_id UUID, p_actor_id UUID, p_month INTEGER, p_year INTEGER, p_entries JSONB
)
RETURNS UUID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_submission public.availability_submissions%ROWTYPE;
  v_previous_submission_id UUID;
  v_version INTEGER := 1;
  v_entry JSONB;
  v_reason TEXT;
  v_unresolved INTEGER;
BEGIN
  IF p_month < 0 OR p_month > 11 OR p_year < 2000 OR p_year > 2100 OR jsonb_typeof(p_entries) <> 'array' THEN
    RAISE EXCEPTION 'Invalid availability submission input' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_church_id::text), pg_catalog.hashtext(p_member_id::text || ':' || p_year::text || ':' || p_month::text));
  IF NOT EXISTS (
    SELECT 1 FROM public.members m JOIN public.users u ON u.id = m.user_id
    WHERE m.id = p_member_id AND m.church_id = p_church_id AND m.status = 'active' AND u.id = p_actor_id AND u.church_id = p_church_id AND u.is_active
  ) THEN
    RAISE EXCEPTION 'Active member ownership could not be verified' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_submission FROM public.availability_submissions s
  WHERE s.church_id = p_church_id AND s.member_id = p_member_id AND s.year = p_year AND s.month = p_month AND s.is_current FOR UPDATE;
  IF FOUND THEN
    IF v_submission.status <> 'revision_required' THEN
      RAISE EXCEPTION 'Availability has already been submitted for this month' USING ERRCODE = '23505';
    END IF;
    v_previous_submission_id := v_submission.id;
    UPDATE public.availability_submissions SET is_current = FALSE WHERE id = v_submission.id;
    UPDATE public.availability SET status = 'rejected' WHERE submission_id = v_submission.id AND status <> 'approved';
    v_version := v_submission.version + 1;
  END IF;

  INSERT INTO public.availability_submissions(church_id, member_id, month, year, status, version, is_current)
  VALUES (p_church_id, p_member_id, p_month, p_year, 'submitted', v_version, TRUE)
  RETURNING id INTO v_submission.id;

  FOR v_entry IN SELECT value FROM pg_catalog.jsonb_array_elements(p_entries)
  LOOP
    v_reason := pg_catalog.btrim(COALESCE(v_entry->>'reason', ''));
    IF v_reason = '' THEN RAISE EXCEPTION 'A reason is required for each unavailability entry' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.availability(member_id, church_id, type, week_number, month, year, date, end_date, reason, status, submission_id)
    VALUES (p_member_id, p_church_id, v_entry->>'type', NULLIF(v_entry->>'week_number', '')::integer, p_month, p_year, NULLIF(v_entry->>'date','')::date, NULLIF(v_entry->>'end_date','')::date, v_reason, 'pending', v_submission.id)
    ON CONFLICT (member_id, year, month, week_number)
      WHERE type = 'weekly' AND status IN ('pending', 'approved', 'revision_required') AND month IS NOT NULL AND year IS NOT NULL
    DO UPDATE SET status = 'pending', submission_id = EXCLUDED.submission_id, reason = EXCLUDED.reason, revision_note = NULL
    WHERE availability.status <> 'approved';
  END LOOP;

  -- Per-week approvals survive a whole-month resubmission: carry the approved
  -- rows onto the new current version instead of leaving them on the retired one.
  IF v_previous_submission_id IS NOT NULL THEN
    UPDATE public.availability SET submission_id = v_submission.id
      WHERE submission_id = v_previous_submission_id AND church_id = p_church_id AND status = 'approved';
  END IF;

  SELECT COUNT(*) INTO v_unresolved FROM public.availability
    WHERE submission_id = v_submission.id AND church_id = p_church_id AND status IN ('pending', 'revision_required');
  IF v_unresolved = 0 THEN
    UPDATE public.availability_submissions
      SET status = 'approved', reviewed_at = NOW(), revision_note = NULL
      WHERE id = v_submission.id;
  END IF;
  RETURN v_submission.id;
END;
$$;

REVOKE ALL ON FUNCTION public.revise_submission_week(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revise_submission_week(UUID, UUID, UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.approve_submission_week(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_submission_week(UUID, UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.resubmit_revision_week(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resubmit_revision_week(UUID, UUID, UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.review_month_availability(UUID, UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_month_availability(UUID, UUID, UUID, TEXT, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.submit_month_availability(UUID, UUID, UUID, INTEGER, INTEGER, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_month_availability(UUID, UUID, UUID, INTEGER, INTEGER, JSONB) TO service_role;
