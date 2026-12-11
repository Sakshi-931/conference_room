-- ============================================================================
-- Migration B: Remove obsolete lookup categories & RPC, apply strict
-- category allowlist, lock RLS to authenticated, and tighten table/routine ACLs.
-- ============================================================================

-- 1. Remove obsolete / unused categories
DELETE FROM public.master_lookups
WHERE category IN ('USER_ROLE', 'PAGINATION_SIZE', 'NAV_ITEM');

-- 2. Drop obsolete NAV_ITEM RPC and route check constraint
DROP FUNCTION IF EXISTS public.get_navigation_items();

ALTER TABLE public.master_lookups
  DROP CONSTRAINT IF EXISTS master_lookups_safe_nav_route_chk;

-- 3. Enforce strict category allowlist & minimum 2-char label now that PAGINATION_SIZE ('5') is deleted
ALTER TABLE public.master_lookups
  DROP CONSTRAINT IF EXISTS master_lookups_category_allowed_chk,
  ADD CONSTRAINT master_lookups_category_allowed_chk
    CHECK (category IN ('MEETING_TYPE', 'MEETING_STATUS')),
  DROP CONSTRAINT IF EXISTS master_lookups_label_check,
  ADD CONSTRAINT master_lookups_label_check
    CHECK (char_length(trim(label)) BETWEEN 2 AND 100);

-- 4. Lock SELECT on master_lookups to authenticated users only
DROP POLICY IF EXISTS master_lookups_select_public ON public.master_lookups;
DROP POLICY IF EXISTS master_lookups_select_authenticated ON public.master_lookups;
CREATE POLICY master_lookups_select_authenticated
  ON public.master_lookups
  FOR SELECT
  TO authenticated
  USING (is_active = true OR (SELECT private.is_super_admin()));

-- 5. Least-privilege table & routine grants (explicitly revoking PUBLIC and anon)
REVOKE ALL ON TABLE public.master_lookups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.master_lookups TO authenticated;

REVOKE ALL ON TABLE public.app_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.app_settings TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.app_settings TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated, service_role;
