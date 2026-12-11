-- ============================================================================
-- Migration: Remove daily 08:00-17:00 office hours restriction so meetings
-- can be scheduled at any time on a calendar day (including evening/late hours).
-- ============================================================================

DELETE FROM public.app_settings
WHERE key IN ('office_start_time', 'office_end_time');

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
BEGIN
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

  v_uid := (SELECT auth.uid());
  v_is_admin := (SELECT private.is_super_admin());

  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.updated_at := now();
    IF v_uid IS NOT NULL AND NOT v_is_admin THEN
      NEW.status := 'PENDING';
      NEW.user_id := v_uid;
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
