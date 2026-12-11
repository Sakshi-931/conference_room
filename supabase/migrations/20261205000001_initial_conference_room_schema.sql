-- Migration: 20261205000001_initial_conference_room_schema
-- Target Project: conference-room-scheduler (avokbljpldcvsxjelqmn, ap-south-1)

-- Enable btree_gist in extensions schema for atomic slot overlap prevention
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- Private schema for internal authorization & trigger functions (not exposed via Data API)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

-- 1. Profiles Table
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) >= 2 AND char_length(full_name) <= 100),
  email text NOT NULL UNIQUE,
  role text NOT NULL DEFAULT 'EMPLOYEE' CHECK (role IN ('EMPLOYEE', 'SUPER_ADMIN')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX profiles_role_idx ON public.profiles (role);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Security helper checking whether the current authenticated user is a SUPER_ADMIN
CREATE OR REPLACE FUNCTION private.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT p.role = 'SUPER_ADMIN'
    FROM public.profiles p
    WHERE p.id = (SELECT auth.uid())
  ), false);
$$;

REVOKE ALL ON FUNCTION private.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_super_admin() TO authenticated;

-- Auto-create profile on auth.users signup (strictly defaults to EMPLOYEE)
CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name text;
BEGIN
  v_full_name := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), '');
  IF v_full_name IS NULL OR char_length(v_full_name) < 2 THEN
    v_full_name := split_part(COALESCE(NEW.email, 'Employee'), '@', 1);
  END IF;

  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES (
    NEW.id,
    left(v_full_name, 100),
    COALESCE(NEW.email, ''),
    'EMPLOYEE'
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.handle_new_user();

-- Profiles RLS Policies
CREATE POLICY "profiles_select_own_or_admin"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = id
    OR (SELECT private.is_super_admin())
  );

CREATE POLICY "profiles_update_own_name"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK (
    (SELECT auth.uid()) = id
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
  );

-- 2. Conference Rooms Table
CREATE TABLE public.rooms (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;

CREATE POLICY "rooms_select_authenticated"
  ON public.rooms FOR SELECT
  TO authenticated
  USING (true);

-- Room records are stored and managed directly in Supabase (public.rooms).

-- 3. Meetings Table
CREATE TABLE public.meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id text NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  project_name text NOT NULL CHECK (char_length(trim(project_name)) BETWEEN 3 AND 100),
  lead_name text NOT NULL CHECK (char_length(trim(lead_name)) BETWEEN 2 AND 100),
  description text NOT NULL CHECK (char_length(trim(description)) BETWEEN 5 AND 500),
  from_time timestamptz NOT NULL,
  to_time timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED')),
  rejection_reason text NULL CHECK (rejection_reason IS NULL OR char_length(trim(rejection_reason)) <= 500),
  reviewed_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meetings_time_order_check CHECK (to_time > from_time)
);

-- Atomic overlap prevention for CONFIRMED reservations on the same room
ALTER TABLE public.meetings
  ADD CONSTRAINT meetings_no_confirmed_overlap
  EXCLUDE USING gist (
    room_id WITH =,
    tstzrange(from_time, to_time, '[)') WITH &&
  )
  WHERE (status = 'CONFIRMED');

CREATE INDEX meetings_user_id_idx ON public.meetings (user_id);
CREATE INDEX meetings_room_from_idx ON public.meetings (room_id, from_time);
CREATE INDEX meetings_status_idx ON public.meetings (status);
CREATE INDEX meetings_reviewed_by_idx ON public.meetings (reviewed_by);

ALTER TABLE public.meetings ENABLE ROW LEVEL SECURITY;

-- Enforce IST office hours (08:00 AM - 05:00 PM IST) and safe state transitions
CREATE OR REPLACE FUNCTION private.enforce_meeting_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_from_ist timestamp;
  v_to_ist timestamp;
  v_uid uuid;
  v_is_admin boolean;
BEGIN
  v_from_ist := NEW.from_time AT TIME ZONE 'Asia/Kolkata';
  v_to_ist := NEW.to_time AT TIME ZONE 'Asia/Kolkata';

  IF v_from_ist::date <> v_to_ist::date THEN
    RAISE EXCEPTION 'Meetings must start and end on the same calendar day in Indian Standard Time (IST).';
  END IF;

  IF v_from_ist::time < time '08:00:00' OR v_to_ist::time > time '17:00:00' THEN
    RAISE EXCEPTION 'Meetings must be within office hours: 08:00 AM to 05:00 PM IST.';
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

CREATE TRIGGER trg_enforce_meeting_rules
  BEFORE INSERT OR UPDATE ON public.meetings
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_meeting_rules();

-- Meetings RLS Policies
CREATE POLICY "meetings_select_authenticated"
  ON public.meetings FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR status IN ('PENDING', 'CONFIRMED')
    OR (SELECT private.is_super_admin())
  );

CREATE POLICY "meetings_insert_own_pending"
  ON public.meetings FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (status = 'PENDING' OR (SELECT private.is_super_admin()))
  );

CREATE POLICY "meetings_update_own_or_admin"
  ON public.meetings FOR UPDATE
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT private.is_super_admin())
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    OR (SELECT private.is_super_admin())
  );

CREATE POLICY "meetings_delete_own_or_admin"
  ON public.meetings FOR DELETE
  TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND status IN ('PENDING', 'CANCELLED', 'REJECTED'))
    OR (SELECT private.is_super_admin())
  );

-- 4. Notifications Table
CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  meeting_id uuid NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  title text NOT NULL,
  message text NOT NULL,
  type text NOT NULL CHECK (type IN ('REQUEST_SUBMITTED', 'REQUEST_APPROVED', 'REQUEST_REJECTED')),
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notifications_recipient_read_idx ON public.notifications (recipient_id, is_read, created_at DESC);
CREATE INDEX notifications_meeting_id_idx ON public.notifications (meeting_id);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "notifications_select_own"
  ON public.notifications FOR SELECT
  TO authenticated
  USING (recipient_id = (SELECT auth.uid()));

CREATE POLICY "notifications_update_own_read"
  ON public.notifications FOR UPDATE
  TO authenticated
  USING (recipient_id = (SELECT auth.uid()))
  WITH CHECK (recipient_id = (SELECT auth.uid()));

CREATE POLICY "notifications_delete_own"
  ON public.notifications FOR DELETE
  TO authenticated
  USING (recipient_id = (SELECT auth.uid()));

-- Notification Generator Trigger (runs server-side in private schema)
CREATE OR REPLACE FUNCTION private.notify_on_meeting_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_room_name text;
  v_date_ist text;
  v_from_ist text;
  v_to_ist text;
  v_requester_name text;
  v_admin record;
BEGIN
  SELECT name INTO v_room_name FROM public.rooms WHERE id = NEW.room_id;
  v_room_name := COALESCE(v_room_name, NEW.room_id);

  v_date_ist := to_char(NEW.from_time AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY');
  v_from_ist := to_char(NEW.from_time AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM');
  v_to_ist   := to_char(NEW.to_time   AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM');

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
          '%s requested %s for "%s" on %s (%s – %s IST).',
          v_requester_name, v_room_name, NEW.project_name, v_date_ist, v_from_ist, v_to_ist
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
          'Your booking for "%s" in %s on %s (%s – %s IST) has been accepted.',
          NEW.project_name, v_room_name, v_date_ist, v_from_ist, v_to_ist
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
          'Your booking for "%s" in %s on %s (%s – %s IST) was rejected.%s',
          NEW.project_name,
          v_room_name,
          v_date_ist,
          v_from_ist,
          v_to_ist,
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

CREATE TRIGGER trg_notify_on_meeting_change
  AFTER INSERT OR UPDATE ON public.meetings
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_on_meeting_change();

-- Enable Realtime on meetings and notifications
ALTER PUBLICATION supabase_realtime ADD TABLE public.meetings, public.notifications;
