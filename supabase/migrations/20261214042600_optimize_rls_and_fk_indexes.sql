-- ============================================================================
-- Migration: 20261214042600_optimize_rls_and_fk_indexes
-- 1. Replaces FOR ALL Super Admin policies on app_settings, master_lookups,
--    and rooms with write-only (INSERT, UPDATE, DELETE) policies so SELECT
--    queries evaluate only a single permissive SELECT policy for authenticated.
-- 2. Adds covering B-tree indexes for meetings(deleted_by) and
--    projects(created_by) foreign keys.
-- ============================================================================

DROP POLICY IF EXISTS "app_settings_manage_super_admin" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_insert_super_admin" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_update_super_admin" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_delete_super_admin" ON public.app_settings;

CREATE POLICY "app_settings_insert_super_admin"
  ON public.app_settings FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT private.is_super_admin()));

CREATE POLICY "app_settings_update_super_admin"
  ON public.app_settings FOR UPDATE
  TO authenticated
  USING ((SELECT private.is_super_admin()))
  WITH CHECK ((SELECT private.is_super_admin()));

CREATE POLICY "app_settings_delete_super_admin"
  ON public.app_settings FOR DELETE
  TO authenticated
  USING ((SELECT private.is_super_admin()));

DROP POLICY IF EXISTS "master_lookups_manage_super_admin" ON public.master_lookups;
DROP POLICY IF EXISTS "master_lookups_insert_super_admin" ON public.master_lookups;
DROP POLICY IF EXISTS "master_lookups_update_super_admin" ON public.master_lookups;
DROP POLICY IF EXISTS "master_lookups_delete_super_admin" ON public.master_lookups;

CREATE POLICY "master_lookups_insert_super_admin"
  ON public.master_lookups FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT private.is_super_admin()));

CREATE POLICY "master_lookups_update_super_admin"
  ON public.master_lookups FOR UPDATE
  TO authenticated
  USING ((SELECT private.is_super_admin()))
  WITH CHECK ((SELECT private.is_super_admin()));

CREATE POLICY "master_lookups_delete_super_admin"
  ON public.master_lookups FOR DELETE
  TO authenticated
  USING ((SELECT private.is_super_admin()));

DROP POLICY IF EXISTS "rooms_manage_super_admin" ON public.rooms;
DROP POLICY IF EXISTS "rooms_insert_super_admin" ON public.rooms;
DROP POLICY IF EXISTS "rooms_update_super_admin" ON public.rooms;
DROP POLICY IF EXISTS "rooms_delete_super_admin" ON public.rooms;

CREATE POLICY "rooms_insert_super_admin"
  ON public.rooms FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT private.is_super_admin()));

CREATE POLICY "rooms_update_super_admin"
  ON public.rooms FOR UPDATE
  TO authenticated
  USING ((SELECT private.is_super_admin()))
  WITH CHECK ((SELECT private.is_super_admin()));

CREATE POLICY "rooms_delete_super_admin"
  ON public.rooms FOR DELETE
  TO authenticated
  USING ((SELECT private.is_super_admin()));

CREATE INDEX IF NOT EXISTS meetings_deleted_by_idx
  ON public.meetings (deleted_by);

CREATE INDEX IF NOT EXISTS projects_created_by_idx
  ON public.projects (created_by);
