-- At most one worship leader assignment per member in a Sunday-to-Saturday week.
-- Keep this as a publication-gate rule so drafts remain editable, but a repeated
-- weekly leader can never be validated or published.

CREATE OR REPLACE FUNCTION public.assert_member_weekly_leader_limit(
  p_church_id uuid,
  p_service_id uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.schedule_assignments current_assignment
    JOIN public.services current_service ON current_service.id = current_assignment.service_id
    JOIN public.schedule_assignments other_assignment
      ON other_assignment.member_id = current_assignment.member_id
      AND other_assignment.is_leader
      AND other_assignment.service_id <> current_assignment.service_id
    JOIN public.services other_service
      ON other_service.id = other_assignment.service_id
      AND other_service.church_id = p_church_id
      AND other_service.status <> 'archived'
      AND (current_service.revision_of IS NULL OR other_service.id <> current_service.revision_of)
    WHERE current_assignment.service_id = p_service_id
      AND current_assignment.is_leader
      AND current_service.church_id = p_church_id
      AND (other_service.date - EXTRACT(DOW FROM other_service.date)::integer)
        = (current_service.date - EXTRACT(DOW FROM current_service.date)::integer)
  ) THEN
    RAISE EXCEPTION 'A member may only lead worship once per week' USING ERRCODE = '23514';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.assert_member_weekly_leader_limit(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_member_weekly_leader_limit(uuid, uuid) TO service_role;

-- Add the new assertion to the existing publication gate without replacing its
-- unrelated availability, monthly-limit, instrument, or role checks. Fail closed
-- if the installed function no longer has the expected insertion point.
DO $migration$
DECLARE
  v_definition text;
  v_anchor text := '  -- Rule 3. One role per member per service.';
  v_insertion text := E'  PERFORM public.assert_member_weekly_leader_limit(p_church_id, p_service_id);\n\n';
BEGIN
  v_definition := pg_catalog.pg_get_functiondef(
    'public.assert_service_meets_publication_rules(uuid,uuid)'::regprocedure
  );
  IF pg_catalog.strpos(v_definition, v_anchor) = 0 THEN
    RAISE EXCEPTION 'Could not locate publication-gate insertion point for weekly leader rule';
  END IF;
  v_definition := pg_catalog.replace(v_definition, v_anchor, v_insertion || v_anchor);
  EXECUTE v_definition;
END;
$migration$;
