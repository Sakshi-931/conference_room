# Supabase Integration & Setup Guide

This application uses **Supabase** (PostgreSQL + Auth + Row-Level Security + Realtime) instead of `json-server`.

## 1. Provisioned Supabase Project
- **Project Name:** `conference-room-scheduler`
- **Project Ref:** `avokbljpldcvsxjelqmn`
- **Region:** `ap-south-1` (Mumbai, India)
- **Project URL:** `https://avokbljpldcvsxjelqmn.supabase.co`
- **Frontend Environment Files:**
  - `src/environments/environment.ts`
  - `src/environments/environment.development.ts`
  - Configured with the public URL and **Publishable Key** (`sb_publishable_...`). Never place `service_role` or secret keys in Angular client files.

## 2. Database Schema & Migrations
All schema migrations live under [`supabase/migrations/`](./supabase/migrations/) and must be applied in chronological filename order (`20261205000001` through `20261211000004`), starting with:
`supabase/migrations/20261205000001_initial_conference_room_schema.sql`

Together, the migrations configure:
- `public.profiles` (with `auth.users` signup trigger defaulting roles to `'EMPLOYEE'`, `avatar_url`, and column-level update/role protections)
- `public.rooms`, `public.projects`, `public.master_lookups`, and `public.app_settings` (with soft-archive support and Super Admin management RLS)
- `public.meetings` (with same-calendar-day validation in the configured timezone, `btree_gist` atomic overlap exclusion for `CONFIRMED` bookings, latest-first indexing, and strict RLS policies; bookings are not restricted to office hours)
- `public.notifications` (populated automatically by Postgres triggers when employees submit requests and when a Super Admin accepts or rejects them, with Realtime enabled)
- `profile-photos` Supabase Storage bucket with authenticated own-folder policies

## 3. Promoting a User to Super Admin
New signups via `/login` always default to `'EMPLOYEE'` for security. To promote an account to **Super Admin**:
1. Sign up the user through `/login` (Employee Sign Up tab) or invite/create them in Supabase Auth Dashboard.
2. Run this SQL in the Supabase SQL Editor:
   ```sql
   UPDATE public.profiles
   SET role = 'SUPER_ADMIN'
   WHERE email = 'admin@techvgi.com';
   ```
3. Refresh or re-login to access `/admin/approvals` (Super Admin Queue).

## 4. Email Confirmation Note
In Supabase Auth Settings (`Authentication -> Providers -> Email`), **Confirm email** may be enabled by default.
- For production, keep **Confirm email** enabled.
- For quick local testing without waiting for verification emails, you can temporarily toggle **Confirm email** off in the Supabase Dashboard.
