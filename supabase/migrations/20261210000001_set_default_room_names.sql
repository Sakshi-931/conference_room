-- Replace the default room display names while preserving meeting room IDs.
-- This migration also creates the rooms if a new database has no seed rows.
INSERT INTO public.rooms (id, name, is_active, capacity)
VALUES
  ('room-a', 'Conference Room', true, NULL),
  ('room-b', 'Board Room', true, NULL)
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  is_active = EXCLUDED.is_active;
