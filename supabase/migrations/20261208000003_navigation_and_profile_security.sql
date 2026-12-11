-- ============================================================================
-- Migration: Navigation master data RPC, profile initials helper, and
--            navigation security hardening (no hardcoded seeds)
-- ============================================================================

-- 1. Pure SQL helper to safely compute user initials (First + Last, e.g. SK)
CREATE OR REPLACE FUNCTION private.compute_initials(p_full_name TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_tokens TEXT[];
  v_clean_tokens TEXT[] := ARRAY[]::TEXT[];
  v_tok TEXT;
  v_cleaned TEXT;
BEGIN
  IF p_full_name IS NULL OR btrim(p_full_name) = '' THEN
    RETURN 'U';
  END IF;

  v_tokens := regexp_split_to_array(btrim(p_full_name), '\s+');
  FOREACH v_tok IN ARRAY v_tokens LOOP
    v_cleaned := regexp_replace(v_tok, '[^[:alnum:]]', '', 'g');
    IF length(v_cleaned) > 0 THEN
      v_clean_tokens := array_append(v_clean_tokens, v_cleaned);
    END IF;
  END LOOP;

  IF coalesce(array_length(v_clean_tokens, 1), 0) = 0 THEN
    RETURN 'U';
  ELSIF array_length(v_clean_tokens, 1) = 1 THEN
    RETURN upper(left(v_clean_tokens[1], 1));
  ELSE
    RETURN upper(
      left(v_clean_tokens[1], 1) ||
      left(v_clean_tokens[array_length(v_clean_tokens, 1)], 1)
    );
  END IF;
END;
$$;

-- 2. Defense-in-depth check: NAV_ITEM routes must start with '/' (no javascript: / external redirect)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'master_lookups_safe_nav_route_chk'
  ) THEN
    ALTER TABLE public.master_lookups
      ADD CONSTRAINT master_lookups_safe_nav_route_chk
      CHECK (
        category <> 'NAV_ITEM'
        OR (
          (metadata ? 'route')
          AND jsonb_typeof(metadata -> 'route') = 'string'
          AND (metadata ->> 'route') ~ '^/[A-Za-z0-9/_-]*$'
        )
      );
  END IF;
END
$$;

-- 3. Tighten master_lookups SELECT RLS so unauthenticated users cannot enumerate NAV_ITEM routes
DROP POLICY IF EXISTS master_lookups_select_public ON public.master_lookups;
CREATE POLICY master_lookups_select_public
  ON public.master_lookups
  FOR SELECT
  TO anon, authenticated
  USING (
    (category <> 'NAV_ITEM' AND is_active = true)
    OR (
      category = 'NAV_ITEM'
      AND is_active = true
      AND (SELECT auth.uid()) IS NOT NULL
    )
    OR (SELECT private.is_super_admin())
  );

-- 4. Role-filtered navigation RPC (reads role strictly from profiles via auth.uid())
CREATE OR REPLACE FUNCTION public.get_navigation_items()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID;
  v_role TEXT;
  v_items JSONB;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT p.role
    INTO v_role
    FROM public.profiles p
   WHERE p.id = v_uid;

  IF v_role IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ml.id,
        'code', ml.code,
        'label', ml.label,
        'route', ml.metadata ->> 'route',
        'icon', coalesce(ml.metadata ->> 'icon', 'link'),
        'exact', coalesce((ml.metadata ->> 'exact')::boolean, false),
        'section', coalesce(ml.metadata ->> 'section', 'primary'),
        'sortOrder', ml.sort_order
      )
      ORDER BY ml.sort_order ASC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.master_lookups ml
  WHERE ml.category = 'NAV_ITEM'
    AND ml.is_active = true
    AND (
      NOT (ml.metadata ? 'roles')
      OR (ml.metadata -> 'roles') ? v_role
    );

  RETURN v_items;
END;
$$;

REVOKE ALL ON FUNCTION public.get_navigation_items() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_navigation_items() TO authenticated;

-- 5. Current user shell profile RPC including server-computed initials
CREATE OR REPLACE FUNCTION public.get_my_profile()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID;
  v_result JSONB;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'id', p.id,
    'fullName', p.full_name,
    'email', p.email,
    'role', p.role,
    'initials', private.compute_initials(p.full_name),
    'createdAt', p.created_at
  )
  INTO v_result
  FROM public.profiles p
  WHERE p.id = v_uid;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated;
