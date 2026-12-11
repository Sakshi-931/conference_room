-- Migration: 20261208000002_industry_grade_master_data_and_rpcs
-- Adds soft-archive, Super Admin master table RLS, active room/project checks, dynamic notification TZ, and dashboard summary RPC

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE POLICY "projects_update_super_admin"
  ON public.projects FOR UPDATE
  TO authenticated
  USING ((SELECT private.is_super_admin()))
  WITH CHECK ((SELECT private.is_super_admin()));

ALTER TABLE public.rooms
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS capacity integer NULL CHECK (capacity IS NULL OR capacity > 0);

DROP POLICY IF EXISTS "rooms_select_authenticated" ON public.rooms;
CREATE POLICY "rooms_select_authenticated"
  ON public.rooms FOR SELECT
  TO authenticated
  USING (is_active = true OR (SELECT private.is_super_admin()));

CREATE POLICY "rooms_manage_super_admin"
  ON public.rooms FOR ALL
  TO authenticated
  USING ((SELECT private.is_super_admin()))
  WITH CHECK ((SELECT private.is_super_admin()));

ALTER TABLE public.master_lookups
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION private.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_master_lookups_updated_at ON public.master_lookups;
CREATE TRIGGER trg_master_lookups_updated_at
  BEFORE UPDATE ON public.master_lookups
  FOR EACH ROW
  EXECUTE FUNCTION private.touch_updated_at();

DROP TRIGGER IF EXISTS trg_app_settings_updated_at ON public.app_settings;
CREATE TRIGGER trg_app_settings_updated_at
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW
  EXECUTE FUNCTION private.touch_updated_at();

CREATE OR REPLACE FUNCTION private.enforce_meeting_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tz text;
  v_start_time time;
  v_end_time time;
  v_from_local timestamp;
  v_to_local timestamp;
  v_uid uuid;
  v_is_admin boolean;
BEGIN
  v_tz := private.get_setting('timezone', 'Asia/Kolkata');
  v_start_time := private.get_setting('office_start_time', '08:00')::time;
  v_end_time := private.get_setting('office_end_time', '17:00')::time;

  v_from_local := NEW.from_time AT TIME ZONE v_tz;
  v_to_local := NEW.to_time AT TIME ZONE v_tz;

  IF v_from_local::date <> v_to_local::date THEN
    RAISE EXCEPTION 'Meetings must start and end on the same calendar day in %.', v_tz;
  END IF;

  IF v_from_local::time < v_start_time OR v_to_local::time > v_end_time THEN
    RAISE EXCEPTION 'Meetings must be within office hours (% to % %).', v_start_time, v_end_time, v_tz;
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

CREATE OR REPLACE FUNCTION private.notify_on_meeting_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tz text;
  v_tz_label text;
  v_room_name text;
  v_date_local text;
  v_from_local text;
  v_to_local text;
  v_requester_name text;
  v_admin record;
BEGIN
  v_tz := private.get_setting('timezone', 'Asia/Kolkata');
  v_tz_label := private.get_setting('timezone_label', 'IST');

  SELECT name INTO v_room_name FROM public.rooms WHERE id = NEW.room_id;
  v_room_name := COALESCE(v_room_name, NEW.room_id);

  v_date_local := to_char(NEW.from_time AT TIME ZONE v_tz, 'DD-MM-YYYY');
  v_from_local := to_char(NEW.from_time AT TIME ZONE v_tz, 'HH12:MI AM');
  v_to_local   := to_char(NEW.to_time   AT TIME ZONE v_tz, 'HH12:MI AM');

  IF TG_OP = 'INSERT' AND NEW.status = 'PENDING' THEN
    SELECT full_name INTO v_requester_name FROM public.profiles WHERE id = NEW.user_id;
    v_requester_name := COALESCE(v_requester_name, NEW.lead_name);

    FOR v_admin IN
      SELECT id FROM public.profiles WHERE role = 'SUPER_ADMIN' AND id <> NEW.user_id
    LOOP
      INSERT INTO public.notifications (recipient_id, meeting_id, title, message, type)
      VALUES (
        v_admin.id,
        NEW.id,
        'New Room Request Pending Approval',
        format(
          '%s requested %s for "%s" on %s (%s – %s %s).',
          v_requester_name, v_room_name, NEW.project_name, v_date_local, v_from_local, v_to_local, v_tz_label
        ),
        'REQUEST_SUBMITTED'
      );
    END LOOP;
  ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NEW.status = 'CONFIRMED' THEN
      INSERT INTO public.notifications (recipient_id, meeting_id, title, message, type)
      VALUES (
        NEW.user_id,
        NEW.id,
        'Booking Request Approved',
        format(
          'Your booking for "%s" in %s on %s (%s – %s %s) has been accepted.',
          NEW.project_name, v_room_name, v_date_local, v_from_local, v_to_local, v_tz_label
        ),
        'REQUEST_APPROVED'
      );
    ELSIF NEW.status = 'REJECTED' THEN
      INSERT INTO public.notifications (recipient_id, meeting_id, title, message, type)
      VALUES (
        NEW.user_id,
        NEW.id,
        'Booking Request Rejected',
        format(
          'Your booking for "%s" in %s on %s (%s – %s %s) was rejected.%s',
          NEW.project_name,
          v_room_name,
          v_date_local,
          v_from_local,
          v_to_local,
          v_tz_label,
          CASE
            WHEN NEW.rejection_reason IS NOT NULL AND trim(NEW.rejection_reason) <> ''
            THEN ' Reason: ' || trim(NEW.rejection_reason)
            ELSE ''
          END
        ),
        'REQUEST_REJECTED'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_dashboard_summary()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'totalCount', count(*)::int,
    'pendingCount', count(*) FILTER (WHERE status = 'PENDING')::int,
    'confirmedCount', count(*) FILTER (WHERE status = 'CONFIRMED')::int,
    'upcomingConfirmedCount', count(*) FILTER (WHERE status = 'CONFIRMED' AND to_time > now())::int,
    'cancelledOrRejectedCount', count(*) FILTER (WHERE status IN ('CANCELLED', 'REJECTED'))::int
  )
  FROM public.meetings;
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_summary() TO authenticated;
