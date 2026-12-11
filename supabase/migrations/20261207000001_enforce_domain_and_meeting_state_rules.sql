-- Migration: 20261207000001_enforce_domain_and_meeting_state_rules
-- Enforces @techvgi.com registration domain and syncs meeting state/cancellation rules with UI

CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name text;
  v_domain text;
BEGIN
  v_domain := lower(split_part(COALESCE(NEW.email, ''), '@', 2));
  IF v_domain <> 'techvgi.com' THEN
    RAISE EXCEPTION 'Only @techvgi.com email addresses are allowed to register.';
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
