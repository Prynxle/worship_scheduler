-- Reopen one member's approved monthly availability while preserving its audit history.
CREATE OR REPLACE FUNCTION public.reopen_member_month_availability(
  p_church_id UUID, p_member_id UUID, p_month INTEGER, p_year INTEGER,
  p_actor_id UUID, p_note TEXT
)
RETURNS TABLE (submission_id UUID, availability_reset INTEGER, draft_services_invalidated INTEGER)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_submission public.availability_submissions%ROWTYPE;
  v_affected JSONB;
  v_drafts INTEGER := 0;
BEGIN
  IF p_month < 0 OR p_month > 11 OR p_year < 2000 OR p_year > 2100 OR pg_catalog.btrim(COALESCE(p_note, '')) = '' THEN
    RAISE EXCEPTION 'A valid month, year and reset note are required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_actor_id AND u.church_id = p_church_id AND u.is_active AND u.role IN ('admin','coordinator')) THEN
    RAISE EXCEPTION 'Coordinator authorization could not be verified' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.members m WHERE m.id = p_member_id AND m.church_id = p_church_id AND m.status = 'active') THEN
    RAISE EXCEPTION 'Active member was not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.services s WHERE s.church_id = p_church_id AND s.month = p_month AND s.year = p_year AND s.status IN ('validated','published')) THEN
    RAISE EXCEPTION 'This month has a validated or published schedule; archive it before reopening availability' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.services s JOIN public.song_lineups sl ON sl.service_id = s.id AND sl.church_id = s.church_id WHERE s.church_id = p_church_id AND s.month = p_month AND s.year = p_year AND s.status = 'draft' AND s.date >= CURRENT_DATE) THEN
    RAISE EXCEPTION 'A future draft has submitted songs and cannot be invalidated safely' USING ERRCODE = 'W0005';
  END IF;

  SELECT * INTO v_submission FROM public.availability_submissions s
  WHERE s.church_id = p_church_id AND s.member_id = p_member_id AND s.month = p_month AND s.year = p_year AND s.is_current
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Current monthly submission was not found' USING ERRCODE = 'P0002'; END IF;
  IF v_submission.status NOT IN ('approved','submitted') THEN
    RAISE EXCEPTION 'Only an approved or submitted month can be reopened' USING ERRCODE = '55000';
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', a.id, 'status', a.status) ORDER BY a.id), '[]'::jsonb)
  INTO v_affected FROM public.availability a WHERE a.submission_id = v_submission.id AND a.status IN ('pending','approved');
  UPDATE public.availability SET status = 'rejected' WHERE submission_id = v_submission.id AND status IN ('pending','approved');
  UPDATE public.availability_submissions SET status = 'revision_required', reviewed_by = p_actor_id, reviewed_at = pg_catalog.now(), revision_note = pg_catalog.btrim(p_note) WHERE id = v_submission.id;
  INSERT INTO public.availability_submission_review_log(church_id, submission_id, reviewer_id, action, note)
  VALUES (p_church_id, v_submission.id, p_actor_id, 'reset', pg_catalog.jsonb_build_object('note', pg_catalog.btrim(p_note), 'prior_submission_status', v_submission.status, 'month', p_month, 'year', p_year, 'availability', v_affected)::text);

  WITH stamped AS (
    UPDATE public.services s SET availability_reset_at = pg_catalog.now()
    WHERE s.church_id = p_church_id AND s.month = p_month AND s.year = p_year AND s.status = 'draft' AND s.date >= CURRENT_DATE AND s.availability_reset_at IS NULL
    RETURNING s.id, s.church_id, s.week_number, s.date, s.schedule_version, s.availability_reset_at
  )
  INSERT INTO public.schedule_change_log(church_id, service_id, actor_id, action, reason, before_state, after_state)
  SELECT stamped.church_id, stamped.id, p_actor_id, 'availability_reset',
    'Member availability was reopened; this draft must be regenerated',
    pg_catalog.jsonb_build_object('status', 'draft', 'schedule_version', stamped.schedule_version, 'week_number', stamped.week_number, 'date', stamped.date),
    pg_catalog.jsonb_build_object('availability_reset_at', stamped.availability_reset_at)
  FROM stamped;
  GET DIAGNOSTICS v_drafts = ROW_COUNT;
  RETURN QUERY SELECT v_submission.id, pg_catalog.jsonb_array_length(v_affected)::INTEGER, v_drafts;
END;
$$;

REVOKE ALL ON FUNCTION public.reopen_member_month_availability(UUID, UUID, INTEGER, INTEGER, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_member_month_availability(UUID, UUID, INTEGER, INTEGER, UUID, TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
