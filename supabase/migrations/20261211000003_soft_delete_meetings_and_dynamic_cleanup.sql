-- ============================================================================
-- Migration: 20261211000003_soft_delete_meetings_and_dynamic_cleanup
-- 1. Implements true soft-delete for public.meetings (deleted_at, deleted_by),
--    revokes hard DELETE via RLS/grants, and exposes soft_delete_meeting RPC.
-- 2. Excludes soft-deleted rows from availability, summary, RLS, and exclusion
--    overlap constraints so deleted confirmed meetings immediately free slots.
-- 3. Seeds dynamic configuration keys (page_size_options, max_profile_photo_mb)
--    without overwriting existing values.
-- ============================================================================

ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deleted_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Recreate overlap exclusion constraint so soft-deleted confirmed rows release room slots
ALTER TABLE public.meetings
  DROP CONSTRAINT IF EXISTS meetings_no_confirmed_overlap;
ALTER TABLE public.meetings
  ADD CONSTRAINT meetings_no_confirmed_overlap
  EXCLUDE USING gist (
    room_id WITH =,
    tstzrange(from_time, to_time, '[)') WITH &&
  )
  WHERE (status = 'CONFIRMED' AND deleted_at IS NULL);

-- Recreate performance indexes scoped to active (non-deleted) meetings
DROP INDEX IF EXISTS public.meetings_from_time_desc_idx;
CREATE INDEX IF NOT EXISTS meetings_from_time_desc_idx
  ON public.meetings (from_time DESC, created_at DESC)
  WHERE deleted_at IS NULL;

DROP INDEX IF EXISTS public.meetings_active_window_idx;
CREATE INDEX IF NOT EXISTS meetings_active_window_idx
  ON public.meetings (room_id, from_time, to_time)
  WHERE deleted_at IS NULL AND status IN ('PENDING', 'CONFIRMED');

-- Hide soft-deleted meetings from standard SELECT queries
DROP POLICY IF EXISTS "meetings_select_authenticated" ON public.meetings;
CREATE POLICY "meetings_select_authenticated"
  ON public.meetings FOR SELECT
  TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      user_id = (SELECT auth.uid())
      OR status IN ('PENDING', 'CONFIRMED')
      OR (SELECT private.is_super_admin())
    )
  );

-- Prevent permanent DELETE on public.meetings from authenticated API clients
DROP POLICY IF EXISTS "meetings_delete_own_or_admin" ON public.meetings;
REVOKE DELETE ON TABLE public.meetings FROM authenticated;

CREATE OR REPLACE FUNCTION private.enforce_meeting_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tz text;
  v_from_local timestamp;
  v_to_local timestamp;
  v_uid uuid;
  v_is_admin boolean;
  v_requester_name text;
BEGIN
  v_uid := (SELECT auth.uid());

  -- Allow internal migrations/backfills, profile-name sync, and soft_delete_meeting
  -- to update metadata or soft-delete columns without altering booking content rules.
  IF TG_OP = 'UPDATE'
    AND (
      v_uid IS NULL
      OR pg_trigger_depth() > 1
      OR (
        current_user <> 'authenticated'
        AND current_setting('app.internal_meeting_mutation', true) = 'soft_delete'
      )
    )
    AND NEW.id IS NOT DISTINCT FROM OLD.id
    AND NEW.room_id IS NOT DISTINCT FROM OLD.room_id
    AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
    AND NEW.project_name IS NOT DISTINCT FROM OLD.project_name
    AND NEW.lead_name IS NOT DISTINCT FROM OLD.lead_name
    AND NEW.description IS NOT DISTINCT FROM OLD.description
    AND NEW.from_time IS NOT DISTINCT FROM OLD.from_time
    AND NEW.to_time IS NOT DISTINCT FROM OLD.to_time
    AND NEW.status IS NOT DISTINCT FROM OLD.status
    AND NEW.rejection_reason IS NOT DISTINCT FROM OLD.rejection_reason
    AND NEW.reviewed_by IS NOT DISTINCT FROM OLD.reviewed_by
    AND NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at
    AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at THEN
    IF NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN
      NEW.updated_at := OLD.updated_at;
    ELSE
      NEW.updated_at := now();
    END IF;
    RETURN NEW;
  END IF;

  v_tz := private.get_setting('timezone', 'Asia/Kolkata');

  v_from_local := NEW.from_time AT TIME ZONE v_tz;
  v_to_local := NEW.to_time AT TIME ZONE v_tz;

  IF v_from_local::date <> v_to_local::date THEN
    RAISE EXCEPTION 'Meetings must start and end on the same calendar day in %.', v_tz;
  END IF;

  IF TG_OP = 'INSERT' OR NEW.room_id IS DISTINCT FROM OLD.room_id THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = NEW.room_id AND r.is_active = true
    ) THEN
      RAISE EXCEPTION 'Selected conference room is inactive or does not exist.';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR NEW.project_name IS DISTINCT FROM OLD.project_name THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.projects p
      WHERE lower(trim(p.name)) = lower(trim(NEW.project_name)) AND p.is_active = true
    ) THEN
      RAISE EXCEPTION 'Selected project is inactive or does not exist in running projects.';
    END IF;
  END IF;

  v_is_admin := (SELECT private.is_super_admin());

  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.updated_at := now();
    NEW.deleted_at := NULL;
    NEW.deleted_by := NULL;

    IF v_uid IS NOT NULL THEN
      NEW.user_id := v_uid;
    END IF;

    SELECT p.full_name INTO v_requester_name
    FROM public.profiles p
    WHERE p.id = NEW.user_id;
    NEW.requester_name := COALESCE(NULLIF(trim(v_requester_name), ''), NEW.lead_name);

    IF v_uid IS NOT NULL AND v_is_admin THEN
      NEW.status := 'CONFIRMED';
      NEW.reviewed_by := v_uid;
      NEW.reviewed_at := now();
      NEW.rejection_reason := NULL;
    ELSIF v_uid IS NOT NULL THEN
      NEW.status := 'PENDING';
      NEW.reviewed_by := NULL;
      NEW.reviewed_at := NULL;
      NEW.rejection_reason := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Deleted meetings cannot be modified.';
    END IF;

    NEW.updated_at := now();
    NEW.created_at := OLD.created_at;
    NEW.user_id := OLD.user_id;
    NEW.requester_name := OLD.requester_name;
    NEW.deleted_at := OLD.deleted_at;
    NEW.deleted_by := OLD.deleted_by;

    IF OLD.status IS DISTINCT FROM NEW.status
      AND NEW.status = 'CANCELLED'
      AND OLD.to_time <= now() THEN
      RAISE EXCEPTION 'Past meetings cannot be cancelled.';
    END IF;

    IF OLD.status <> 'PENDING' THEN
      IF NOT (OLD.status = 'CONFIRMED' AND NEW.status = 'CANCELLED') THEN
        RAISE EXCEPTION 'Only pending requests can be modified.';
      END IF;
      IF NEW.room_id IS DISTINCT FROM OLD.room_id
        OR NEW.project_name IS DISTINCT FROM OLD.project_name
        OR NEW.lead_name IS DISTINCT FROM OLD.lead_name
        OR NEW.description IS DISTINCT FROM OLD.description
        OR NEW.from_time IS DISTINCT FROM OLD.from_time
        OR NEW.to_time IS DISTINCT FROM OLD.to_time THEN
        RAISE EXCEPTION 'Meeting details cannot be edited once confirmed, rejected, or cancelled.';
      END IF;
    END IF;

    IF v_uid IS NOT NULL AND NOT v_is_admin THEN
      IF NEW.status NOT IN ('PENDING', 'CANCELLED') THEN
        RAISE EXCEPTION 'Only a Super Admin can confirm or reject meeting requests.';
      END IF;
      IF OLD.status <> 'PENDING' AND NEW.status <> 'CANCELLED' THEN
        RAISE EXCEPTION 'Only pending requests can be modified by an employee.';
      END IF;
      IF OLD.status = 'REJECTED' AND NEW.status = 'CANCELLED' THEN
        RAISE EXCEPTION 'Rejected meetings cannot be cancelled.';
      END IF;
      NEW.reviewed_by := OLD.reviewed_by;
      NEW.reviewed_at := OLD.reviewed_at;
      NEW.rejection_reason := OLD.rejection_reason;
    ELSIF v_uid IS NOT NULL AND v_is_admin THEN
      IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('CONFIRMED', 'REJECTED') THEN
        NEW.reviewed_by := v_uid;
        NEW.reviewed_at := now();
        IF NEW.status = 'CONFIRMED' THEN
          NEW.rejection_reason := NULL;
        END IF;
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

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

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.soft_delete_meeting(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_meeting(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.check_room_availability(
  p_room_id text,
  p_from_time timestamptz,
  p_to_time timestamptz,
  p_exclude_meeting_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH confirmed_conflict AS (
    SELECT m.id, m.project_name, m.lead_name, m.from_time, m.to_time
    FROM public.meetings m
    WHERE m.room_id = p_room_id
      AND m.deleted_at IS NULL
      AND m.status = 'CONFIRMED'
      AND (p_exclude_meeting_id IS NULL OR m.id <> p_exclude_meeting_id)
      AND tstzrange(m.from_time, m.to_time, '[)') && tstzrange(p_from_time, p_to_time, '[)')
    ORDER BY m.from_time ASC
    LIMIT 1
  ),
  pending_count AS (
    SELECT count(*)::int AS cnt
    FROM public.meetings m
    WHERE m.room_id = p_room_id
      AND m.deleted_at IS NULL
      AND m.status = 'PENDING'
      AND (p_exclude_meeting_id IS NULL OR m.id <> p_exclude_meeting_id)
      AND tstzrange(m.from_time, m.to_time, '[)') && tstzrange(p_from_time, p_to_time, '[)')
  )
  SELECT jsonb_build_object(
    'status', CASE WHEN EXISTS (SELECT 1 FROM confirmed_conflict) THEN 'UNAVAILABLE' ELSE 'AVAILABLE' END,
    'conflictingMeeting', (
      SELECT jsonb_build_object(
        'id', c.id,
        'projectName', c.project_name,
        'leadName', c.lead_name,
        'fromTime', c.from_time,
        'toTime', c.to_time
      )
      FROM confirmed_conflict c
    ),
    'pendingOverlapCount', (SELECT cnt FROM pending_count)
  );
$$;

REVOKE ALL ON FUNCTION public.check_room_availability(text, timestamptz, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_room_availability(text, timestamptz, timestamptz, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_dashboard_summary()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'totalCount', count(*)::int,
    'pendingCount', count(*) FILTER (WHERE m.status = 'PENDING')::int,
    'confirmedCount', count(*) FILTER (WHERE m.status = 'CONFIRMED')::int,
    'upcomingConfirmedCount', count(*) FILTER (WHERE m.status = 'CONFIRMED' AND m.to_time > now())::int,
    'cancelledOrRejectedCount', count(*) FILTER (WHERE m.status IN ('CANCELLED', 'REJECTED'))::int
  )
  FROM public.meetings m
  WHERE (SELECT auth.uid()) IS NOT NULL
    AND m.deleted_at IS NULL
    AND (
      m.user_id = (SELECT auth.uid())
      OR m.status IN ('PENDING', 'CONFIRMED')
      OR (SELECT private.is_super_admin())
    );
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_summary() TO authenticated;

-- Seed dynamic frontend configuration keys in app_settings if missing
INSERT INTO public.app_settings (key, value, description)
VALUES
  ('page_size_options', '5,10,20,50', 'Comma-separated rows-per-page dropdown options'),
  ('max_profile_photo_mb', '5', 'Maximum profile photo upload size in MB')
ON CONFLICT (key) DO NOTHING;
