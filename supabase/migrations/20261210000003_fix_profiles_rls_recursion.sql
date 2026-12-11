-- Remove the policy's self-query, which causes recursive RLS evaluation.
DROP POLICY IF EXISTS "profiles_update_own_name" ON public.profiles;
CREATE POLICY "profiles_update_own_name"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

-- Limit application updates to editable profile fields.
REVOKE UPDATE ON public.profiles FROM authenticated;
REVOKE UPDATE (id, full_name, email, role, created_at, avatar_url)
  ON public.profiles FROM authenticated;
GRANT UPDATE (full_name, avatar_url)
  ON public.profiles TO authenticated;

-- Roles can only be changed by trusted database operations, never by a user
-- updating their own profile through the application.
CREATE OR REPLACE FUNCTION private.prevent_profile_role_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND (SELECT auth.uid()) IS NOT NULL THEN
    RAISE EXCEPTION 'Profile roles cannot be changed through the application.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_profile_role_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_prevent_role_change ON public.profiles;
CREATE TRIGGER profiles_prevent_role_change
  BEFORE UPDATE OF role ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.prevent_profile_role_change();
