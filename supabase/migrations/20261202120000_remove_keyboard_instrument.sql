-- Remove the optional `Keyboard` instrument from JOHIA Bankers / Worship Team.
--
-- WHAT AND WHY. The ministry catalogue carried both `Piano` (required, used by
-- the engine) and `Keyboard` (optional, min 0 / max 1, unused). The two names
-- describe the same service position for this ministry; keeping the duplicate
-- optional row adds a second instrument picker entry and a misleading catalogue
-- option without producing any assignment slot. `Piano` is the engine-required
-- survivor and is deliberately preserved with its assignment and skill history.
--
-- This file deliberately reads only core-schema columns. The live migration
-- history is partial, so it must not read `instruments.slot_counts` even though
-- later environments may have it.
--
-- SCOPE. This migration changes only the instrument catalogue row for
-- `Keyboard`. It does not touch service or validation/publication state: no
-- `services` row is read or written, no `unfilled_positions` is recomputed, no
-- validation or publication RPC is called, and no schedule version moves.
--
-- CONCURRENCY. A transaction-scoped advisory lock is taken before every read so
-- concurrent applications cannot both pass the idempotence check.
--
-- ROLLBACK. This is a one-off compensating migration, not a reversible DDL
-- change. If it must be undone after application, re-insert the original seed
-- row values:
--   id = 'd1eebc99-9c0b-4ef8-bb6d-6bb9bd380a15'::uuid,
--   ministry_id = the resolved Worship Team id,
--   name = 'Keyboard', description = 'Synthesizer',
--   is_required = false, min_count = 0, max_count = 1.
-- That rollback does not re-point later Piano skills or assignments; those were
-- never moved by this migration and remain on Piano.

BEGIN;

DO $remove_keyboard$
DECLARE
  c_church_name   CONSTANT TEXT := 'JOHIA Bankers';
  c_ministry_name CONSTANT TEXT := 'Worship Team';

  v_church_id       UUID;
  v_ministry_id     UUID;
  v_count           INTEGER;
  v_keyboard_row    RECORD;
  v_keyboard_id     UUID;
  v_piano_id        UUID;
  v_keyboard_skills INTEGER;
  v_keyboard_assignments INTEGER;
  v_piano_skills    INTEGER;
  v_piano_assignments INTEGER;
  v_piano_skills_after INTEGER;
  v_piano_assignments_after INTEGER;
  v_gap_count       INTEGER;
  v_deleted         INTEGER;
BEGIN
  -- 1. Serialise concurrent applications before any read.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('johia:remove-keyboard-instrument:20261202120000', 0));

  -- 2. Resolve the tenant and its ministry exactly once. Counts are asserted
  --    before INTO STRICT so the exception names the actual cardinality.
  SELECT count(*) INTO v_count
  FROM public.churches
  WHERE name = c_church_name;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Keyboard removal aborted: expected exactly one % church, found %.',
      c_church_name, v_count;
  END IF;
  SELECT id INTO STRICT v_church_id
  FROM public.churches
  WHERE name = c_church_name;

  SELECT count(*) INTO v_count
  FROM public.ministries
  WHERE church_id = v_church_id AND name = c_ministry_name;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Keyboard removal aborted: expected exactly one % ministry in %, found %.',
      c_ministry_name, c_church_name, v_count;
  END IF;
  SELECT id INTO STRICT v_ministry_id
  FROM public.ministries
  WHERE church_id = v_church_id AND name = c_ministry_name;

  -- 3. Idempotence FIRST. A second run finds no Keyboard in this ministry and
  --    returns before asserting the pre-removal shape.
  SELECT count(*) INTO v_count
  FROM public.instruments
  WHERE ministry_id = v_ministry_id AND lower(name) = 'keyboard';
  IF v_count = 0 THEN
    RAISE NOTICE 'Keyboard removal: no Keyboard instrument in % / %; no-op.',
      c_church_name, c_ministry_name;
    RETURN;
  END IF;

  -- 4. Assert the one Keyboard row and its exact seed shape.
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Keyboard removal aborted: expected exactly one Keyboard instrument in ministry %, found %.',
      v_ministry_id, v_count;
  END IF;
  SELECT * INTO STRICT v_keyboard_row
  FROM public.instruments
  WHERE ministry_id = v_ministry_id AND lower(name) = 'keyboard';
  v_keyboard_id := v_keyboard_row.id;
  IF v_keyboard_row.name <> 'Keyboard'
     OR v_keyboard_row.is_required IS NOT FALSE
     OR v_keyboard_row.min_count IS DISTINCT FROM 0
     OR v_keyboard_row.max_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION
      'Keyboard removal aborted: Keyboard % is "%"/required %/min %/max %, expected "Keyboard"/false/0/1.',
      v_keyboard_id, v_keyboard_row.name, v_keyboard_row.is_required,
      v_keyboard_row.min_count, v_keyboard_row.max_count;
  END IF;

  -- 5. Assert exactly one required Piano survivor. Assignment counts are
  --    deliberately not asserted: they legitimately grow as services are built.
  SELECT count(*) INTO v_count
  FROM public.instruments
  WHERE ministry_id = v_ministry_id AND lower(name) = 'piano';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Keyboard removal aborted: expected exactly one Piano instrument in ministry %, found %.',
      v_ministry_id, v_count;
  END IF;
  SELECT id INTO STRICT v_piano_id
  FROM public.instruments
  WHERE ministry_id = v_ministry_id AND lower(name) = 'piano';
  IF NOT (SELECT is_required FROM public.instruments WHERE id = v_piano_id) THEN
    RAISE EXCEPTION 'Keyboard removal aborted: Piano % is not required.', v_piano_id;
  END IF;

  -- 6. `schedule_assignments.instrument_id` is ON DELETE SET NULL and
  --    `member_skills.instrument_id` is ON DELETE CASCADE, so any reference to
  --    the deleted id would be silently rewritten or destroyed. Zero usage makes
  --    explicit tenant scoping for those rows unnecessary here.
  SELECT count(*) INTO v_keyboard_skills
  FROM public.member_skills
  WHERE instrument_id = v_keyboard_id;
  IF v_keyboard_skills <> 0 THEN
    RAISE EXCEPTION 'Keyboard removal aborted: % member_skills reference Keyboard %.',
      v_keyboard_skills, v_keyboard_id;
  END IF;
  SELECT count(*) INTO v_keyboard_assignments
  FROM public.schedule_assignments
  WHERE instrument_id = v_keyboard_id;
  IF v_keyboard_assignments <> 0 THEN
    RAISE EXCEPTION 'Keyboard removal aborted: % schedule_assignments reference Keyboard %.',
      v_keyboard_assignments, v_keyboard_id;
  END IF;

  -- 7. Reject a served gap that still names the retired position.
  SELECT count(*) INTO v_gap_count
  FROM public.services s
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.unfilled_positions, '[]'::jsonb)) e
  WHERE s.church_id = v_church_id
    AND s.ministry_id = v_ministry_id
    AND lower(e->>'role_name') = 'keyboard';
  IF v_gap_count <> 0 THEN
    RAISE EXCEPTION 'Keyboard removal aborted: % services.unfilled_positions entries name Keyboard.',
      v_gap_count;
  END IF;

  -- 8. Fingerprint Piano's non-schedule state before the delete.
  SELECT count(*) INTO v_piano_skills
  FROM public.member_skills
  WHERE instrument_id = v_piano_id;
  SELECT count(*) INTO v_piano_assignments
  FROM public.schedule_assignments
  WHERE instrument_id = v_piano_id;

  -- 9. Delete only this ministry's Keyboard row.
  DELETE FROM public.instruments
  WHERE id = v_keyboard_id AND ministry_id = v_ministry_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> 1 THEN
    RAISE EXCEPTION 'Keyboard removal failed: expected one deleted instrument row, got %.',
      v_deleted;
  END IF;

  -- 10. Post-conditions: Keyboard is gone, Piano is untouched and still
  --     required, and no row still points at the retired id.
  IF EXISTS (
    SELECT 1
    FROM public.instruments
    WHERE ministry_id = v_ministry_id AND lower(name) = 'keyboard'
  ) THEN
    RAISE EXCEPTION 'Keyboard removal post-condition failed: Keyboard remains in ministry %.',
      v_ministry_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.instruments
    WHERE id = v_piano_id AND ministry_id = v_ministry_id AND is_required IS TRUE
  ) THEN
    RAISE EXCEPTION 'Keyboard removal post-condition failed: Piano % is missing or no longer required.',
      v_piano_id;
  END IF;

  SELECT count(*) INTO v_piano_skills_after
  FROM public.member_skills
  WHERE instrument_id = v_piano_id;
  IF v_piano_skills_after <> v_piano_skills THEN
    RAISE EXCEPTION 'Keyboard removal post-condition failed: Piano skill count changed from % to %.',
      v_piano_skills, v_piano_skills_after;
  END IF;
  SELECT count(*) INTO v_piano_assignments_after
  FROM public.schedule_assignments
  WHERE instrument_id = v_piano_id;
  IF v_piano_assignments_after <> v_piano_assignments THEN
    RAISE EXCEPTION 'Keyboard removal post-condition failed: Piano assignment count changed from % to %.',
      v_piano_assignments, v_piano_assignments_after;
  END IF;

  IF EXISTS (SELECT 1 FROM public.member_skills WHERE instrument_id = v_keyboard_id)
     OR EXISTS (SELECT 1 FROM public.schedule_assignments WHERE instrument_id = v_keyboard_id) THEN
    RAISE EXCEPTION 'Keyboard removal post-condition failed: a row still references deleted Keyboard %.',
      v_keyboard_id;
  END IF;

  RAISE NOTICE
    'Keyboard removal: applied. Deleted instrument %; Piano % preserved with % skills and % assignments.',
    v_keyboard_id, v_piano_id, v_piano_skills_after, v_piano_assignments_after;
END;
$remove_keyboard$;

COMMIT;
