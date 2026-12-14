-- ============================================================================
-- Migration: 20261211000002_auto_confirm_super_admin_and_fix_blockers
-- 1. Auto-confirms bookings created by SUPER_ADMIN with audit fields populated.
-- 2. Stores & syncs meetings.requester_name so employees see accurate
--    requester names without widening PII access on public.profiles.
-- 3. Scopes get_dashboard_summary() to the caller's RLS-visible rows.
-- 4. Adds partial active-window index for fast conflict/availability queries.
-- ============================================================================

ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS requester_name text NULL;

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

  -- Allow internal migrations/backfills and profile-name sync triggers to update
  -- requester_name across historical meetings without relaxing booking immutability.
  IF TG_OP = 'UPDATE'
    AND (v_uid IS NULL OR pg_trigger_depth() > 1)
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
    NEW.updated_at := OLD.updated_at;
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
    NEW.updated_at := now();
    NEW.created_at := OLD.created_at;
    NEW.user_id := OLD.user_id;
    NEW.requester_name := OLD.requester_name;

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

UPDATE public.meetings m
SET requester_name = p.full_name
FROM public.profiles p
WHERE p.id = m.user_id
  AND m.requester_name IS DISTINCT FROM p.full_name;

CREATE OR REPLACE FUNCTION private.sync_meeting_requester_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.full_name IS DISTINCT FROM OLD.full_name THEN
    UPDATE public.meetings
    SET requester_name = NEW.full_name
    WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_meeting_requester_name() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_sync_meeting_requester_name ON public.profiles;
CREATE TRIGGER profiles_sync_meeting_requester_name
  AFTER UPDATE OF full_name ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.sync_meeting_requester_name();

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
    AND (
      m.user_id = (SELECT auth.uid())
      OR m.status IN ('PENDING', 'CONFIRMED')
      OR (SELECT private.is_super_admin())
    );
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_summary() TO authenticated;

CREATE INDEX IF NOT EXISTS meetings_active_window_idx
  ON public.meetings (room_id, from_time, to_time)
  WHERE status IN ('PENDING', 'CONFIRMED');
