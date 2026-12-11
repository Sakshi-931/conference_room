-- Migration: 20261208000001_create_master_lookups_and_backend_config
-- Moves lookup options, business settings, domain/hours checks, and full-table availability checks into Supabase

CREATE TABLE IF NOT EXISTS public.master_lookups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL CHECK (char_length(trim(category)) BETWEEN 2 AND 50),
  code text NOT NULL CHECK (char_length(trim(code)) BETWEEN 1 AND 100),
  label text NOT NULL CHECK (char_length(trim(label)) BETWEEN 1 AND 100),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT master_lookups_category_code_unique UNIQUE (category, code)
);

CREATE INDEX IF NOT EXISTS master_lookups_category_active_idx
  ON public.master_lookups (category, is_active, sort_order);

ALTER TABLE public.master_lookups ENABLE ROW LEVEL SECURITY;

CREATE POLICY "master_lookups_select_public"
  ON public.master_lookups FOR SELECT
  TO anon, authenticated
  USING (is_active = true OR (SELECT private.is_super_admin()));

CREATE POLICY "master_lookups_manage_super_admin"
  ON public.master_lookups FOR ALL
  TO authenticated
  USING ((SELECT private.is_super_admin()))
  WITH CHECK ((SELECT private.is_super_admin()));

-- Lookup entries are stored and managed directly in Supabase (public.master_lookups).

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  description text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "app_settings_select_public"
  ON public.app_settings FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "app_settings_manage_super_admin"
  ON public.app_settings FOR ALL
  TO authenticated
  USING ((SELECT private.is_super_admin()))
  WITH CHECK ((SELECT private.is_super_admin()));

-- App settings rows are stored and managed directly in Supabase (public.app_settings).

CREATE OR REPLACE FUNCTION private.get_setting(p_key text, p_default text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT s.value FROM public.app_settings s WHERE s.key = p_key),
    p_default
  );
$$;

REVOKE ALL ON FUNCTION private.get_setting(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_setting(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name text;
  v_domain text;
  v_allowed_domain text;
BEGIN
  v_allowed_domain := lower(private.get_setting('allowed_email_domain', 'techvgi.com'));
  v_domain := lower(split_part(COALESCE(NEW.email, ''), '@', 2));
  IF v_domain <> v_allowed_domain THEN
    RAISE EXCEPTION 'Only @% email addresses are allowed to register.', v_allowed_domain;
  END IF;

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

CREATE OR REPLACE FUNCTION public.check_registered_email(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_email IS NULL
      OR lower(split_part(trim(p_email), '@', 2)) <> lower(private.get_setting('allowed_email_domain', 'techvgi.com'))
      THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE lower(p.email) = lower(trim(p_email))
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.check_registered_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_registered_email(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION private.enforce_meeting_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tz text;
  v_start_time time;
  v_end_time time;
  v_from_ist timestamp;
  v_to_ist timestamp;
  v_uid uuid;
  v_is_admin boolean;
BEGIN
  v_tz := private.get_setting('timezone', 'Asia/Kolkata');
  v_start_time := private.get_setting('office_start_time', '08:00')::time;
  v_end_time := private.get_setting('office_end_time', '17:00')::time;

  v_from_ist := NEW.from_time AT TIME ZONE v_tz;
  v_to_ist := NEW.to_time AT TIME ZONE v_tz;

  IF v_from_ist::date <> v_to_ist::date THEN
    RAISE EXCEPTION 'Meetings must start and end on the same calendar day in %.', v_tz;
  END IF;

  IF v_from_ist::time < v_start_time OR v_to_ist::time > v_end_time THEN
    RAISE EXCEPTION 'Meetings must be within office hours (% to % %).', v_start_time, v_end_time, v_tz;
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

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['master_lookups', 'app_settings', 'rooms'] LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END $$;
