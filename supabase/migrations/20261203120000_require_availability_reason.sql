-- Require a reason for every unavailability entry submitted through the monthly
-- submission RPC. New writes must carry a reason; existing rows keep their
-- stored reason (including legacy NULL) because this only guards the write path.
-- Defensive: the API validates first, but the RPC is the last line of defence.
CREATE OR REPLACE FUNCTION public.submit_month_availability(
  p_church_id UUID,
  p_member_id UUID,
  p_actor_id UUID,
  p_month INTEGER,
  p_year INTEGER,
  p_entries JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_submission public.availability_submissions%ROWTYPE;
  v_version INTEGER := 1;
  v_entry JSONB;
  v_reason TEXT;
BEGIN
  IF p_month < 0 OR p_month > 11 OR p_year < 2000 OR p_year > 2100
     OR jsonb_typeof(p_entries) <> 'array' THEN
    RAISE EXCEPTION 'Invalid availability submission input' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_church_id::text),
    pg_catalog.hashtext(p_member_id::text || ':' || p_year::text || ':' || p_month::text)
  );
  IF NOT EXISTS (
    SELECT 1 FROM public.members m
    JOIN public.users u ON u.id = m.user_id
    WHERE m.id = p_member_id AND m.church_id = p_church_id AND m.status = 'active'
      AND u.id = p_actor_id AND u.church_id = p_church_id AND u.is_active
  ) THEN
    RAISE EXCEPTION 'Active member ownership could not be verified' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_submission FROM public.availability_submissions s
  WHERE s.church_id = p_church_id AND s.member_id = p_member_id
    AND s.year = p_year AND s.month = p_month AND s.is_current
  FOR UPDATE;
  IF FOUND THEN
    IF v_submission.status <> 'revision_required' THEN
      RAISE EXCEPTION 'Availability has already been submitted for this month' USING ERRCODE = '23505';
    END IF;
    UPDATE public.availability_submissions SET is_current = FALSE WHERE id = v_submission.id;
    UPDATE public.availability SET status = 'rejected' WHERE submission_id = v_submission.id;
    v_version := v_submission.version + 1;
  END IF;

  INSERT INTO public.availability_submissions(church_id, member_id, month, year, status, version, is_current)
  VALUES (p_church_id, p_member_id, p_month, p_year, 'submitted', v_version, TRUE)
  RETURNING id INTO v_submission.id;

  FOR v_entry IN SELECT value FROM pg_catalog.jsonb_array_elements(p_entries)
  LOOP
    v_reason := pg_catalog.btrim(COALESCE(v_entry->>'reason', ''));
    IF v_reason = '' THEN
      RAISE EXCEPTION 'A reason is required for each unavailability entry' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.availability(
      member_id, church_id, type, week_number, month, year, date, end_date, reason, status, submission_id
    ) VALUES (
      p_member_id, p_church_id, v_entry->>'type', NULLIF(v_entry->>'week_number', '')::integer,
      p_month, p_year, NULLIF(v_entry->>'date', '')::date, NULLIF(v_entry->>'end_date', '')::date,
      v_reason, 'pending', v_submission.id
    )
    ON CONFLICT (member_id, year, month, week_number)
      WHERE type = 'weekly' AND status IN ('pending', 'approved') AND month IS NOT NULL AND year IS NOT NULL
    DO UPDATE SET status = 'pending', submission_id = EXCLUDED.submission_id, reason = EXCLUDED.reason;
  END LOOP;
  RETURN v_submission.id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_month_availability(UUID, UUID, UUID, INTEGER, INTEGER, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_month_availability(UUID, UUID, UUID, INTEGER, INTEGER, JSONB) TO service_role;
