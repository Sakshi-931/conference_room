-- ============================================================================
-- Migration: 20261211000001_harden_profile_photo_storage_and_cleanup
-- Fixes storage.objects metadata enumeration on profile-photos and drops the
-- obsolete check_registered_email RPC that was previously disabled.
-- ============================================================================

-- Direct public avatar URLs work on a public bucket without granting anon/public
-- SELECT listing privileges on storage.objects (which exposes user UUID folders).
DROP POLICY IF EXISTS "profile_photos_public_read" ON storage.objects;
DROP POLICY IF EXISTS "profile_photos_select_own" ON storage.objects;
CREATE POLICY "profile_photos_select_own"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'profile-photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- Remove the dead legacy email-lookup RPC completely.
DROP FUNCTION IF EXISTS public.check_registered_email(text);

-- Support latest-first meeting list queries cleanly without full-table sorts.
CREATE INDEX IF NOT EXISTS meetings_from_time_desc_idx
  ON public.meetings (from_time DESC, created_at DESC);
