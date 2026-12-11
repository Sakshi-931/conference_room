-- Migration: 20261207000003_create_running_projects_table
-- Stores currently running projects managed by SUPER_ADMIN and selectable in the booking form

CREATE TABLE IF NOT EXISTS public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 3 AND 100),
  created_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS projects_name_lower_idx
  ON public.projects (lower(trim(name)));

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

CREATE POLICY "projects_select_authenticated"
  ON public.projects FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "projects_insert_super_admin"
  ON public.projects FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT private.is_super_admin()));

CREATE POLICY "projects_delete_super_admin"
  ON public.projects FOR DELETE
  TO authenticated
  USING ((SELECT private.is_super_admin()));

-- Running project records are managed dynamically in Supabase / Super Admin UI (no hardcoded seed rows).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'projects'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.projects;
  END IF;
END $$;
