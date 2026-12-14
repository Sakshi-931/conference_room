-- Seed default room records for fresh databases without overwriting Super Admin edits.
INSERT INTO public.rooms (id, name, is_active, capacity)
VALUES
  ('room-a', 'Conference Room', true, NULL),
  ('room-b', 'Board Room', true, NULL)
ON CONFLICT (id) DO NOTHING;
