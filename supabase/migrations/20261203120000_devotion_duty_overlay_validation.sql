-- A devotion marker is an additional duty on the member's existing role row.
-- Keep the publication gate aligned with ScheduleValidator: the marker satisfies
-- devotion regardless of the member's lineup role, and does not remove a backup
-- assignment from the configured backup count.
DO $migration$
DECLARE
  v_oid REGPROCEDURE := 'public.assert_service_meets_publication_rules(uuid,uuid)'::regprocedure;
  v_definition TEXT := pg_catalog.pg_get_functiondef(v_oid::oid);
  v_backup_start INTEGER;
  v_backup_end INTEGER;
  v_devotion_start INTEGER;
  v_devotion_end INTEGER;
  v_raise_start INTEGER;
BEGIN
  -- Replace the complete backup-count query so this works whether the deployed
  -- function predates devotion markers or has the qualified-marker predicate.
  v_backup_start := pg_catalog.strpos(v_definition, 'SELECT COUNT(*) INTO v_backups');
  v_backup_end := pg_catalog.strpos(v_definition, 'IF v_backups NOT BETWEEN');
  IF v_backup_start = 0 OR v_backup_end <= v_backup_start THEN
    RAISE EXCEPTION 'Devotion overlay migration aborted: backup count block not found';
  END IF;
  v_definition := pg_catalog.substr(v_definition, 1, v_backup_start - 1)
    || $replacement$SELECT COUNT(*) INTO v_backups
  FROM public.schedule_assignments a
  JOIN public.roles r ON r.id = a.role_id
  WHERE a.service_id = p_service_id AND NOT a.is_leader AND a.instrument_id IS NULL
    AND pg_catalog.lower(r.name) ~ '(vocal|singer|backup|back up)';
$replacement$
    || pg_catalog.substr(v_definition, v_backup_end);

  -- Keep the ministry's existing "Devotion" configuration requirement, but
  -- satisfy it from the marker on any assigned role instead of the role name.
  v_devotion_start := pg_catalog.strpos(v_definition,
    'IF EXISTS (SELECT 1 FROM public.roles r WHERE r.ministry_id = v_ministry_id AND r.is_active AND pg_catalog.lower(r.name) LIKE ''%devotion%'')');
  IF v_devotion_start = 0 THEN
    IF pg_catalog.strpos(v_definition, 'WHERE a.service_id = p_service_id AND a.is_devotion') = 0 THEN
      RAISE EXCEPTION 'Devotion overlay migration aborted: required devotion block not found';
    END IF;
  ELSE
    v_raise_start := pg_catalog.strpos(v_definition, 'RAISE EXCEPTION ''Required Devotion role is not assigned''');
    v_devotion_end := CASE WHEN v_raise_start > 0
      THEN pg_catalog.strpos(pg_catalog.substr(v_definition, v_devotion_start, v_raise_start - v_devotion_start), ') THEN')
      ELSE 0 END;
    IF v_raise_start = 0 OR v_devotion_end = 0 THEN
      RAISE EXCEPTION 'Devotion overlay migration aborted: required devotion block is incomplete';
    END IF;
    v_devotion_end := v_devotion_start + v_devotion_end + pg_catalog.length(') THEN') - 1;
    v_definition := pg_catalog.substr(v_definition, 1, v_devotion_start - 1)
      || $replacement$IF EXISTS (SELECT 1 FROM public.roles r WHERE r.ministry_id = v_ministry_id AND r.is_active AND pg_catalog.lower(r.name) LIKE '%devotion%')
     AND NOT EXISTS (
       SELECT 1 FROM public.schedule_assignments a
       WHERE a.service_id = p_service_id AND a.is_devotion
     ) THEN$replacement$
      || pg_catalog.substr(v_definition, v_devotion_end + 1);
  END IF;

  EXECUTE v_definition;
END;
$migration$;
