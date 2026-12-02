-- A staff coordinator may explicitly waive every scheduling rule for one
-- service. The authorization is recorded on the service and in schedule history.
-- Church ownership, active ministry references, schedule lifecycle/versioning,
-- staff authorization, and the required audit reason remain enforced.

ALTER TABLE public.services
  DROP CONSTRAINT IF EXISTS services_active_overrides_allowlist;

ALTER TABLE public.services
  ADD CONSTRAINT services_active_overrides_allowlist
  CHECK (
    pg_catalog.jsonb_typeof(active_overrides) = 'object'
    AND active_overrides <@ '{"coordinator_override": true, "availability": true, "instrument_qualification": true}'::jsonb
  );

-- Duplicate member roles are normally refused by the assignment RPC. Replace
-- the unconditional table constraint with a conditional trigger so the explicit
-- coordinator override can waive Rule 3 without weakening ordinary edits.
ALTER TABLE public.schedule_assignments
  DROP CONSTRAINT IF EXISTS schedule_assignments_service_id_member_id_key;

CREATE INDEX IF NOT EXISTS idx_schedule_assignments_service_member
  ON public.schedule_assignments(service_id, member_id);

CREATE OR REPLACE FUNCTION public.enforce_service_member_uniqueness()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_override_all BOOLEAN;
BEGIN
  SELECT COALESCE((s.active_overrides->>'coordinator_override')::boolean, FALSE)
  INTO v_override_all
  FROM public.services s
  WHERE s.id = NEW.service_id;

  IF v_override_all THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.schedule_assignments a
    WHERE a.service_id = NEW.service_id
      AND a.member_id = NEW.member_id
      AND a.id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'A member may only have one role per service' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS enforce_service_member_uniqueness ON public.schedule_assignments;
CREATE TRIGGER enforce_service_member_uniqueness
  BEFORE INSERT OR UPDATE ON public.schedule_assignments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_service_member_uniqueness();
REVOKE ALL ON FUNCTION public.enforce_service_member_uniqueness() FROM PUBLIC, anon, authenticated;

-- Do not allow an authenticated client to set the bypass flag by updating the
-- service row directly. Only replace_service_assignments sets this transaction-
-- local marker, and only after verifying its staff actor and audit reason.
CREATE OR REPLACE FUNCTION public.guard_coordinator_override_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF COALESCE((NEW.active_overrides->>'coordinator_override')::boolean, FALSE)
     AND COALESCE(pg_catalog.current_setting('app.coordinator_override_authorized', TRUE), '') <> 'true' THEN
    RAISE EXCEPTION 'Coordinator override must be recorded through the authorized schedule editor' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS guard_coordinator_override_insert ON public.services;
CREATE TRIGGER guard_coordinator_override_insert
  BEFORE INSERT ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.guard_coordinator_override_write();

DROP TRIGGER IF EXISTS guard_coordinator_override_update ON public.services;
CREATE TRIGGER guard_coordinator_override_update
  BEFORE UPDATE OF active_overrides ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.guard_coordinator_override_write();
REVOKE ALL ON FUNCTION public.guard_coordinator_override_write() FROM PUBLIC, anon, authenticated;

-- Transform the installed assignment RPC in-place so lifecycle checks, row
-- locks, tenant scoping, valid ministry references, and audit logging stay the
-- existing authority. Only the scheduling-rule block becomes conditional.
DO $rewrite_assignment_rpc$
DECLARE
  v_definition TEXT;
  v_new_allowlist TEXT := $new$
  IF jsonb_typeof(p_active_overrides) <> 'object'
     OR NOT (p_active_overrides <@ '{"coordinator_override": true, "availability": true, "instrument_qualification": true}'::jsonb) THEN
    RAISE EXCEPTION 'Override payload contains an unsupported axis or value' USING ERRCODE = '22023';
  END IF;$new$;
  v_scope_check TEXT := $scope$
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_assignments) AS entries(item)
    LEFT JOIN public.members m ON m.id = (item->>'member_id')::uuid AND m.church_id = p_church_id
    LEFT JOIN public.roles r ON r.id = (item->>'role_id')::uuid AND r.ministry_id = v_service.ministry_id AND r.is_active
    LEFT JOIN public.instruments i ON i.id = NULLIF(item->>'instrument_id', '')::uuid AND i.ministry_id = v_service.ministry_id
    WHERE m.id IS NULL OR r.id IS NULL
      OR (NULLIF(item->>'instrument_id', '') IS NOT NULL AND i.id IS NULL)
  ) THEN
    RAISE EXCEPTION 'An assignment references a member, role, or instrument outside this church or ministry' USING ERRCODE = '23514';
  END IF;
$scope$;
  v_rule_start TEXT := '  IF (SELECT COUNT(*) FROM';
  v_rule_end TEXT := $end$  SELECT jsonb_build_object('service', to_jsonb(s)$end$;
  v_allow_start INTEGER;
  v_allow_end INTEGER;
  v_start INTEGER;
  v_end INTEGER;
  v_rules TEXT;
  v_delete_anchor TEXT := 'DELETE FROM public.schedule_assignments WHERE service_id = p_service_id;';
  v_delete_replacement TEXT := 'DELETE FROM public.schedule_assignments WHERE service_id = p_service_id;' || E'\n  UPDATE public.services SET active_overrides = COALESCE(p_active_overrides, ''{}''::jsonb) WHERE id = p_service_id;';
  v_instrument_init TEXT := '  v_override_instrument := COALESCE((p_active_overrides->>''instrument_qualification'')::boolean, FALSE);';
BEGIN
  v_definition := pg_catalog.pg_get_functiondef(
    'public.replace_service_assignments(uuid,uuid,uuid,integer,jsonb,text,jsonb,jsonb)'::regprocedure
  );
  IF pg_catalog.strpos(v_definition, 'v_override_coordinator BOOLEAN;') > 0
     AND pg_catalog.strpos(v_definition, 'IF NOT v_override_coordinator THEN') > 0 THEN
    RAISE NOTICE 'replace_service_assignments already has coordinator-wide override support';
  ELSE
  IF pg_catalog.strpos(v_definition, 'v_override_instrument BOOLEAN;') = 0 THEN
    RAISE EXCEPTION 'replace_service_assignments is missing the expected instrument override variable';
  END IF;
  IF pg_catalog.strpos(v_definition, v_instrument_init) = 0 THEN
    RAISE EXCEPTION 'replace_service_assignments is missing the instrument override initialization';
  END IF;
  v_allow_start := pg_catalog.strpos(v_definition, '  IF jsonb_typeof(p_active_overrides)');
  IF v_allow_start = 0 THEN
    RAISE EXCEPTION 'replace_service_assignments is missing the active override validation block';
  END IF;
  v_allow_end := pg_catalog.strpos(pg_catalog.substr(v_definition, v_allow_start), 'END IF;');
  IF v_allow_end = 0 THEN
    RAISE EXCEPTION 'replace_service_assignments has an incomplete active override validation block';
  END IF;
  IF pg_catalog.strpos(v_definition, v_rule_start) = 0 THEN
    RAISE EXCEPTION 'replace_service_assignments is missing the scheduling rules block';
  END IF;
  IF pg_catalog.strpos(v_definition, v_rule_end) = 0 THEN
    RAISE EXCEPTION 'replace_service_assignments is missing the post-validation audit snapshot';
  END IF;
  IF pg_catalog.strpos(v_definition, v_delete_anchor) = 0 THEN
    RAISE EXCEPTION 'replace_service_assignments is missing the assignment replacement block';
  END IF;

  v_definition := pg_catalog.replace(v_definition,
    '  v_override_instrument BOOLEAN;',
    '  v_override_instrument BOOLEAN;' || E'\n  v_override_coordinator BOOLEAN;');
  -- The declaration insertion above shifts all later character offsets, so
  -- locate the allowlist block again before replacing it.
  v_allow_start := pg_catalog.strpos(v_definition, '  IF jsonb_typeof(p_active_overrides)');
  v_allow_end := pg_catalog.strpos(pg_catalog.substr(v_definition, v_allow_start), 'END IF;');
  v_definition := pg_catalog.substr(v_definition, 1, v_allow_start - 1)
    || v_new_allowlist
    || pg_catalog.substr(v_definition, v_allow_start + v_allow_end + pg_catalog.length('END IF;') - 1);
  v_definition := pg_catalog.replace(v_definition,
    v_instrument_init,
    v_instrument_init || E'\n  v_override_coordinator := COALESCE((p_active_overrides->>''coordinator_override'')::boolean, FALSE);');

  v_start := pg_catalog.strpos(v_definition, v_rule_start);
  v_end := pg_catalog.strpos(v_definition, v_rule_end);
  IF v_start >= v_end THEN RAISE EXCEPTION 'Invalid replace_service_assignments rule block'; END IF;
  v_rules := pg_catalog.substr(v_definition, v_start, v_end - v_start);
  v_definition := pg_catalog.replace(v_definition, v_rules,
    E'  PERFORM pg_catalog.set_config(''app.coordinator_override_authorized'', v_override_coordinator::text, TRUE);\n'
    || v_scope_check || E'  IF NOT v_override_coordinator THEN\n'
    || v_rules || E'  END IF;\n\n');
  v_definition := pg_catalog.replace(v_definition, v_delete_anchor, v_delete_replacement);
  EXECUTE v_definition;
  END IF;
END;
$rewrite_assignment_rpc$;

-- The publication gate remains the final authority, but returns only after it
-- has resolved the service within the caller's church. All scheduling checks are
-- waived when the RPC-recorded coordinator flag is active.
DO $rewrite_publication_gate$
DECLARE
  v_definition TEXT;
  v_guard_start INTEGER;
  v_guard_end INTEGER;
  v_insert TEXT := E'\n\n  IF COALESCE((SELECT (s.active_overrides->>''coordinator_override'')::boolean FROM public.services s WHERE s.id = p_service_id AND s.church_id = p_church_id), FALSE) THEN\n    RETURN;\n  END IF;';
BEGIN
  v_definition := pg_catalog.pg_get_functiondef(
    'public.assert_service_meets_publication_rules(uuid,uuid)'::regprocedure
  );
  IF pg_catalog.strpos(v_definition, 'active_overrides->>''coordinator_override''') = 0 THEN
    v_guard_start := pg_catalog.strpos(v_definition, 'IF v_ministry_id IS NULL');
    IF v_guard_start = 0 THEN
      RAISE EXCEPTION 'Publication gate is missing the ministry ownership guard';
    END IF;
    v_guard_end := pg_catalog.strpos(pg_catalog.substr(v_definition, v_guard_start), 'END IF;');
    IF v_guard_end = 0 THEN
      RAISE EXCEPTION 'Publication gate has an incomplete ministry ownership guard';
    END IF;
    v_definition := pg_catalog.substr(v_definition, 1, v_guard_start + v_guard_end + pg_catalog.length('END IF;') - 2)
      || v_insert
      || pg_catalog.substr(v_definition, v_guard_start + v_guard_end + pg_catalog.length('END IF;') - 1);
    EXECUTE v_definition;
  END IF;
END;
$rewrite_publication_gate$;

-- Revisions carry their source override state, so authorize that insert only
-- inside the revision RPC after it verifies the coordinator actor.
DO $rewrite_revision$
DECLARE
  v_definition TEXT;
  v_actor_anchor TEXT := $actor$
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_actor_id AND church_id = p_church_id AND is_active AND role IN ('admin', 'coordinator')) THEN
    RAISE EXCEPTION 'Coordinator authorization could not be verified' USING ERRCODE = '42501';
  END IF;$actor$;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef(
    'public.create_service_revision(uuid,uuid,uuid,integer)'::regprocedure
  );
  IF pg_catalog.strpos(v_definition, 'app.coordinator_override_authorized') = 0 THEN
    IF pg_catalog.strpos(v_definition, v_actor_anchor) = 0 THEN
      RAISE EXCEPTION 'create_service_revision is missing the coordinator authorization check';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_actor_anchor,
      v_actor_anchor || E'\n  PERFORM pg_catalog.set_config(\n    ''app.coordinator_override_authorized'',\n    COALESCE((v_original.active_overrides->>''coordinator_override'')::boolean, FALSE)::text,\n    TRUE\n  );');
    EXECUTE v_definition;
  END IF;
END;
$rewrite_revision$;
