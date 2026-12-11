-- The forgot-password UI now calls Supabase Auth directly. Prevent the
-- legacy lookup RPC from exposing whether an email belongs to an account.
REVOKE ALL ON FUNCTION public.check_registered_email(text)
  FROM PUBLIC, anon, authenticated;
