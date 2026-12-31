-- Keep member schedule views current when a coordinator generates or edits
-- the assigned team. The existing authenticated SELECT policy controls which
-- assignment changes subscribers can receive.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'schedule_assignments'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.schedule_assignments;
  END IF;
END;
$$;
