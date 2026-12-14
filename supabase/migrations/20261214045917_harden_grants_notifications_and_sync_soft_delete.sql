-- ============================================================================
-- Migration: 20261214045917_harden_grants_notifications_and_sync_soft_delete
-- 1. Applies 20261211000004 protections live: syncs profile-photos bucket limit
--    with app_settings.max_profile_photo_mb, scopes meetings UPDATE RLS to active
--    rows (deleted_at IS NULL), and cleans up notifications on soft delete.
-- 2. Cleans trailing whitespace on public.rooms.name (e.g. "Conference Room ").
-- 3. Restricts public.notifications updates from authenticated to is_read only
--    via column-level GRANT UPDATE (is_read) + immutable-column trigger guard.
-- 4. Revokes over-broad PUBLIC/anon/authenticated table privileges (TRUNCATE,
--    TRIGGER, REFERENCES, anon DML/SELECT, etc.) while keeping existing app flows intact.
-- ============================================================================

CREATE OR REPLACE FUNCTION private.sync_profile_photo_bucket_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_mb integer;
BEGIN
  IF NEW.key <> 'max_profile_photo_mb' THEN
    RETURN NEW;
  END IF;

  IF NEW.value !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'max_profile_photo_mb must be a whole number between 1 and 50.';
  END IF;

  v_mb := NEW.value::integer;
  IF v_mb < 1 OR v_mb > 50 THEN
    RAISE EXCEPTION 'max_profile_photo_mb must be between 1 and 50 MB.';
  END IF;

  UPDATE storage.buckets
  SET file_size_limit = v_mb::bigint * 1048576
  WHERE id = 'profile-photos';

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_profile_photo_bucket_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_profile_photo_bucket_limit ON public.app_settings;
CREATE TRIGGER trg_sync_profile_photo_bucket_limit
  AFTER INSERT OR UPDATE ON public.app_settings
  FOR EACH ROW
  WHEN (NEW.key = 'max_profile_photo_mb')
  EXECUTE FUNCTION private.sync_profile_photo_bucket_limit();

DO $$
DECLARE
  v_raw text;
  v_mb integer := 5;
BEGIN
  SELECT value INTO v_raw
  FROM public.app_settings
  WHERE key = 'max_profile_photo_mb';

  IF v_raw ~ '^[0-9]+$' AND v_raw::integer BETWEEN 1 AND 50 THEN
    v_mb := v_raw::integer;
  END IF;

  UPDATE storage.buckets
  SET file_size_limit = v_mb::bigint * 1048576
  WHERE id = 'profile-photos';
END $$;

DROP POLICY IF EXISTS "meetings_update_own_or_admin" ON public.meetings;
CREATE POLICY "meetings_update_own_or_admin"
  ON public.meetings FOR UPDATE
  TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      user_id = (SELECT auth.uid())
      OR (SELECT private.is_super_admin())
    )
  )
  WITH CHECK (
    deleted_at IS NULL
    AND (
      user_id = (SELECT auth.uid())
      OR (SELECT private.is_super_admin())
    )
  );

CREATE OR REPLACE FUNCTION public.soft_delete_meeting(p_meeting_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_is_admin boolean;
  v_owner_id uuid;
  v_status text;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to delete a meeting.';
  END IF;

  v_is_admin := (SELECT private.is_super_admin());

  SELECT m.user_id, m.status
  INTO v_owner_id, v_status
  FROM public.meetings m
  WHERE m.id = p_meeting_id
    AND m.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting not found or already deleted.';
  END IF;

  IF NOT (
    v_is_admin
    OR (v_owner_id = v_uid AND v_status IN ('PENDING', 'CANCELLED', 'REJECTED'))
  ) THEN
    RAISE EXCEPTION 'You do not have permission to delete this meeting.';
  END IF;

  PERFORM set_config('app.internal_meeting_mutation', 'soft_delete', true);
  UPDATE public.meetings
  SET deleted_at = now(),
      deleted_by = v_uid
  WHERE id = p_meeting_id
    AND deleted_at IS NULL;
  PERFORM set_config('app.internal_meeting_mutation', '', true);

  DELETE FROM public.notifications
  WHERE meeting_id = p_meeting_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.soft_delete_meeting(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_meeting(uuid) TO authenticated;

INSERT INTO public.app_settings (key, value, description)
VALUES
  ('meetings_lookback_days', '90', 'Rolling lookback days fetched for meetings list (0 = all history)')
ON CONFLICT (key) DO UPDATE
SET value = CASE
  WHEN public.app_settings.value = '0' THEN EXCLUDED.value
  ELSE public.app_settings.value
END;

UPDATE public.rooms
SET name = trim(name)
WHERE name <> trim(name);

CREATE OR REPLACE FUNCTION private.protect_notification_immutable_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
      OR NEW.meeting_id IS DISTINCT FROM OLD.meeting_id
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.message IS DISTINCT FROM OLD.message
      OR NEW.type IS DISTINCT FROM OLD.type
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Only notification read state (is_read) can be modified.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.protect_notification_immutable_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_notification_immutable_columns ON public.notifications;
CREATE TRIGGER trg_protect_notification_immutable_columns
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION private.protect_notification_immutable_columns();

REVOKE ALL ON TABLE public.meetings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.meetings TO authenticated;

REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.notifications TO authenticated;
GRANT UPDATE (is_read) ON TABLE public.notifications TO authenticated;

REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (full_name, avatar_url) ON TABLE public.profiles TO authenticated;

REVOKE ALL ON TABLE public.projects FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.projects TO authenticated;

REVOKE ALL ON TABLE public.rooms FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rooms TO authenticated;
