-- Assignment rows are intentionally private to members until publication.
-- Stop publishing those rows directly and broadcast only a generic, church-
-- scoped signal when a service's version or lifecycle status changes.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'schedule_assignments'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.schedule_assignments;
  END IF;
END;
$$;

DROP POLICY IF EXISTS "Active members can receive church schedule change broadcasts"
  ON realtime.messages;
CREATE POLICY "Active members can receive church schedule change broadcasts"
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    extension = 'broadcast'
    AND realtime.topic() = 'church-schedule:' || (SELECT public.get_user_church_id())::text
    AND EXISTS (
      SELECT 1
      FROM public.users u
      JOIN public.members m
        ON m.user_id = u.id
       AND m.church_id = u.church_id
      WHERE u.auth_id = (SELECT auth.uid())
        AND u.church_id = (SELECT public.get_user_church_id())
        AND u.role = 'member'
        AND u.is_active
        AND m.status = 'active'
    )
  );

CREATE OR REPLACE FUNCTION public.broadcast_member_schedule_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.schedule_version IS NOT DISTINCT FROM OLD.schedule_version
     AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  PERFORM realtime.send(
    pg_catalog.jsonb_build_object('changed', true),
    'schedule_changed',
    'church-schedule:' || NEW.church_id::text,
    true
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_member_schedule_changed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.broadcast_member_schedule_changed() TO service_role;

DROP TRIGGER IF EXISTS broadcast_member_schedule_changed ON public.services;
CREATE TRIGGER broadcast_member_schedule_changed
  AFTER INSERT OR UPDATE OF schedule_version, status
  ON public.services
  FOR EACH ROW
  EXECUTE FUNCTION public.broadcast_member_schedule_changed();
