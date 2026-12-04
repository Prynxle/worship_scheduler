-- Follow-up to 20261204120000_week_level_availability_revision.sql.
--
-- A member sent a per-week revision may withdraw that week instead of editing
-- its reason (for example, after re-checking their plans they are available).
-- The row is retired as 'rejected' so it stops blocking scheduling, keeps the
-- reason for the record, and frees the week in the partial unique index. Once
-- no pending or revision-required weeks remain the submission auto-approves,
-- matching the rule applied when the last pending week is approved.

CREATE OR REPLACE FUNCTION public.remove_revision_week(
  p_church_id UUID, p_availability_id UUID, p_member_id UUID
)
RETURNS public.availability
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_row public.availability%ROWTYPE;
  v_submission public.availability_submissions%ROWTYPE;
  v_unresolved INTEGER;
BEGIN
  SELECT * INTO v_row FROM public.availability a
    WHERE a.id = p_availability_id AND a.church_id = p_church_id AND a.member_id = p_member_id
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Availability not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_row.status <> 'revision_required' THEN
    RAISE EXCEPTION 'Only revision-required weeks can be removed here.' USING ERRCODE = '55000';
  END IF;
  IF v_row.submission_id IS NULL THEN
    RAISE EXCEPTION 'This availability row is not part of a submission.' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_submission FROM public.availability_submissions s
    WHERE s.id = v_row.submission_id AND s.church_id = p_church_id AND s.is_current
    FOR UPDATE;
  IF NOT FOUND OR v_submission.status <> 'submitted' THEN
    RAISE EXCEPTION 'This month is not currently awaiting review.' USING ERRCODE = '55000';
  END IF;
  UPDATE public.availability SET status = 'rejected', revision_note = NULL
    WHERE id = p_availability_id RETURNING * INTO v_row;
  SELECT COUNT(*) INTO v_unresolved FROM public.availability a
    WHERE a.submission_id = v_submission.id AND a.church_id = p_church_id
      AND a.status IN ('pending', 'revision_required');
  IF v_unresolved = 0 THEN
    UPDATE public.availability_submissions
      SET status = 'approved', reviewed_at = NOW(), revision_note = NULL
      WHERE id = v_submission.id;
  END IF;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_revision_week(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_revision_week(UUID, UUID, UUID) TO service_role;

-- Surface the new function to PostgREST immediately instead of waiting for its
-- schema cache to refresh on its own.
NOTIFY pgrst, 'reload schema';
