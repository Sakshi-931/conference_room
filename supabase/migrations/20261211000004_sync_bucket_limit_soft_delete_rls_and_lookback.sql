-- ============================================================================
-- Migration: 20261211000004_sync_bucket_limit_soft_delete_rls_and_lookback
-- 1. Synchronizes profile-photos Storage bucket file_size_limit with
--    app_settings.max_profile_photo_mb (1..50 MB).
-- 2. Restricts meetings UPDATE RLS to active (non-deleted) rows and cleans up
--    stale notifications when soft_delete_meeting() removes a booking.
-- 3. Ensures meetings_lookback_days uses a bounded 90-day default instead of
--    scanning all historical meetings when still at 0.
-- ============================================================================

-- 1. Keep storage.buckets.file_size_limit aligned with app_settings.max_profile_photo_mb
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

-- 2. Prevent UPDATE RLS from matching soft-deleted rows & clean up stale notifications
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

-- 3. Bound default meetings lookback window when unbounded (0) to protect query latency
INSERT INTO public.app_settings (key, value, description)
VALUES
  ('meetings_lookback_days', '90', 'Rolling lookback days fetched for meetings list (0 = all history)')
ON CONFLICT (key) DO UPDATE
SET value = CASE
  WHEN public.app_settings.value = '0' THEN EXCLUDED.value
  ELSE public.app_settings.value
END;
