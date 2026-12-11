-- Migration: 20261207000002_add_check_registered_email_rpc
-- Exposes a minimal boolean RPC for Forgot Password to verify email existence without exposing public.profiles via RLS

CREATE OR REPLACE FUNCTION public.check_registered_email(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_email IS NULL OR lower(split_part(trim(p_email), '@', 2)) <> 'techvgi.com'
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
