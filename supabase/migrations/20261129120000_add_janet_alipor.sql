-- Add Janet Alipor to the JOHIA Bankers worship roster (issue #149).
--
-- This is a one-off data migration. It writes only one members row and one
-- member_roles qualification; it does not create a users row, auth identity,
-- instrument skill, devotion rotation entry, or assignment history. The first
-- name login will lazily provision identity through the existing flow.
--
-- All resolved ids come from the JOHIA Bankers tenant. A transaction-scoped
-- advisory lock and strict pre/postconditions make the insert abort rather
-- than guess if the roster changed between preflight and application.

BEGIN;

DO $issue_149$
DECLARE
  c_church_name CONSTANT TEXT := 'JOHIA Bankers';
  c_church_id CONSTANT UUID := 'd0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
  c_system_actor CONSTANT UUID := '00000000-0000-0000-0000-000000000000';
  c_login CONSTANT TEXT := 'janet';
  c_full_name CONSTANT TEXT := 'Janet Alipor';

  v_church_id UUID;
  v_department_id UUID;
  v_ministry_id UUID;
  v_role_id UUID;
  v_member_id UUID;
  v_count INTEGER;
  v_rows INTEGER;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('johia:issue-149:janet-alipor:20261129120000', 0));

  -- Resolve the tenant and the exact configuration rows from preflight.
  -- Postgres here lacks a UUID-min aggregate; count plus INTO STRICT preserves exactly one.
  SELECT count(*) INTO v_count
  FROM public.churches
  WHERE name = c_church_name;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 aborted: expected exactly one % church, found %', c_church_name, v_count;
  END IF;
  SELECT id INTO STRICT v_church_id
  FROM public.churches
  WHERE name = c_church_name;
  IF v_church_id <> c_church_id THEN
    RAISE EXCEPTION 'Issue 149 aborted: % church id % does not match the reviewed tenant %', c_church_name, v_church_id, c_church_id;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.departments
  WHERE church_id = v_church_id AND name = 'Worship';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 aborted: expected exactly one Worship department, found %', v_count;
  END IF;
  SELECT id INTO STRICT v_department_id
  FROM public.departments
  WHERE church_id = v_church_id AND name = 'Worship';

  SELECT count(*) INTO v_count
  FROM public.ministries
  WHERE church_id = v_church_id AND name = 'Worship Team' AND is_active = true;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 aborted: expected exactly one active Worship Team ministry, found %', v_count;
  END IF;
  SELECT id INTO STRICT v_ministry_id
  FROM public.ministries
  WHERE church_id = v_church_id AND name = 'Worship Team' AND is_active = true;

  SELECT count(*) INTO v_count
  FROM public.roles r
  WHERE r.ministry_id = v_ministry_id
    AND r.is_active = true
    AND lower(trim(r.name)) = 'back up';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 aborted: expected exactly one active Back Up role in Worship Team, found %', v_count;
  END IF;
  SELECT r.id INTO STRICT v_role_id
  FROM public.roles r
  WHERE r.ministry_id = v_ministry_id
    AND r.is_active = true
    AND lower(trim(r.name)) = 'back up';

  -- The members audit trigger attributes migration writes to this valid actor.
  SELECT count(*) INTO v_count
  FROM public.users
  WHERE id = c_system_actor;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 aborted: System Migration User is missing; the member audit cannot be attributed';
  END IF;

  -- Name login is not church-scoped, so reject any existing janet login or
  -- Janet Alipor member anywhere before inserting.
  SELECT count(*) INTO v_count
  FROM public.members
  WHERE lower(coalesce(login_name, '')) = c_login
     OR lower(trim(full_name)) = lower(c_full_name);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Issue 149 aborted: % conflicting member rows found for %/%', v_count, c_full_name, c_login;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.users
  WHERE lower(trim(full_name)) = lower(c_full_name)
     OR lower(split_part(email, '@', 1)) = c_login;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Issue 149 aborted: % conflicting user rows found for %/%', v_count, c_full_name, c_login;
  END IF;

  INSERT INTO public.members (
    church_id, department_id, full_name, login_name, gender, status,
    max_monthly_assignments, priority_score, total_assignments
  ) VALUES (
    v_church_id, v_department_id, c_full_name, c_login, 'female', 'active', 3, 50, 0
  )
  RETURNING id INTO v_member_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 OR v_member_id IS NULL THEN
    RAISE EXCEPTION 'Issue 149 failed: expected one member insert, got %', v_rows;
  END IF;

  INSERT INTO public.member_roles (member_id, role_id, skill_level, is_preferred)
  VALUES (v_member_id, v_role_id, 'intermediate', false)
  ON CONFLICT (member_id, role_id) DO NOTHING;

  -- Postconditions: exactly the reviewed member, exactly one Back Up
  -- qualification, no child history, and the trigger-written creation audit.
  SELECT count(*) INTO v_count
  FROM public.members
  WHERE id = v_member_id
    AND church_id = v_church_id
    AND department_id = v_department_id
    AND full_name = c_full_name
    AND login_name = c_login
    AND gender = 'female'
    AND status = 'active'
    AND max_monthly_assignments = 3
    AND priority_score = 50
    AND total_assignments = 0
    AND last_scheduled_date IS NULL
    AND user_id IS NULL;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 postcondition failed: reviewed member row is not exactly one';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.members
  WHERE lower(coalesce(login_name, '')) = c_login
     OR lower(trim(full_name)) = lower(c_full_name);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 postcondition failed: expected exactly one %/% member globally, found %', c_full_name, c_login, v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.member_roles mr
  JOIN public.roles r ON r.id = mr.role_id
  WHERE mr.member_id = v_member_id
    AND mr.role_id = v_role_id
    AND r.name = 'Back Up'
    AND mr.skill_level = 'intermediate'
    AND mr.is_preferred = false;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 postcondition failed: expected one Back Up qualification, found %', v_count;
  END IF;

  IF (SELECT count(*) FROM public.member_roles WHERE member_id = v_member_id) <> 1 THEN
    RAISE EXCEPTION 'Issue 149 postcondition failed: member has more than one role qualification';
  END IF;

  IF EXISTS (SELECT 1 FROM public.member_skills WHERE member_id = v_member_id)
     OR EXISTS (SELECT 1 FROM public.availability WHERE member_id = v_member_id)
     OR EXISTS (SELECT 1 FROM public.schedule_assignments WHERE member_id = v_member_id)
     OR EXISTS (SELECT 1 FROM public.devotion_rotation WHERE member_id = v_member_id) THEN
    RAISE EXCEPTION 'Issue 149 postcondition failed: unexpected child or history rows for the new member';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.users
  WHERE lower(trim(full_name)) = lower(c_full_name)
     OR lower(split_part(email, '@', 1)) = c_login;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Issue 149 postcondition failed: migration must not create a staff user';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.audit_logs
  WHERE church_id = v_church_id
    AND entity_type = 'members'
    AND entity_id = v_member_id
    AND action = 'members_created'
    AND user_id = c_system_actor
    AND new_value->>'login_name' = c_login
    AND new_value->>'full_name' = c_full_name;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Issue 149 postcondition failed: members_created audit row is missing';
  END IF;
END;
$issue_149$;

COMMIT;
