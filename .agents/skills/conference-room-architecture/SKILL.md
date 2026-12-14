---
name: conference-room-architecture
description: >-
  Use this skill when designing, modifying, auditing, or debugging Angular features,
  Supabase migrations, RLS policies, master data, booking workflows, or tests in the
  Conference Room Scheduler repository.
---

# Conference Room Scheduler Engineering Skill

## Overview

Use this runbook to make safe, industry-grade changes across the Angular 21 frontend (`src/`) and Supabase PostgreSQL backend (`supabase/migrations/`) without introducing security regressions, lookup drift, RLS overhead, or client request waterfalls.

## Core Architecture Map

| Domain | Frontend Owner | Supabase Table / Routine |
|---|---|---|
| Auth & Profiles | `src/app/core/services/auth.service.ts` | `public.profiles`, `get_my_profile()`, `profile-photos` bucket |
| Master Lookups & Settings | `src/app/core/services/master-data.service.ts` | `public.master_lookups`, `public.app_settings` |
| Rooms, Bookings & Summary | `src/app/core/services/meeting.service.ts` | `public.rooms`, `public.meetings`, `check_room_availability()`, `get_dashboard_summary()`, `soft_delete_meeting()` |
| Running Projects | `src/app/core/services/project.service.ts` | `public.projects` |
| Notifications | `src/app/core/services/notification.service.ts` | `public.notifications`, `private.notify_on_meeting_change()` |
| Route Protection & SEO | `src/app/core/guards/auth.guard.ts`, `src/app/app.config.ts` | N/A (`authGuard`, `guestGuard`, `superAdminGuard`, `AppTitleStrategy`) |

## Workflow 1: Modifying Bookings, Approvals, or Permissions

1. Inspect `src/app/core/utils/meeting-permissions.util.ts` and `private.enforce_meeting_rules()` in the latest meeting-rule migration before altering status transitions or edit/cancel/delete rules.
2. Remember key business invariants enforced in PostgreSQL:
   - `meetings_no_confirmed_overlap` prevents overlapping `CONFIRMED` meetings where `deleted_at IS NULL`.
   - `enforce_meeting_rules()` forces same-calendar-day slots in `app_settings.timezone` (with no office-hours restriction), sets `EMPLOYEE` inserts to `PENDING`, auto-confirms `SUPER_ADMIN` inserts to `CONFIRMED`, and forbids editing non-`PENDING` records except `CONFIRMED -> CANCELLED` (unless past end time).
   - `soft_delete_meeting(p_meeting_id uuid)` sets `deleted_at` and `deleted_by` via a transaction-local `app.internal_meeting_mutation` flag; never re-enable direct table `DELETE` for `authenticated`.
3. Keep pending approvals independent of historical lookback truncation whenever changing `MeetingService.getMeetings()` or `AdminApprovalsComponent` so older `PENDING` requests are never hidden from Super Admins.

## Workflow 2: Editing Master Data (`master_lookups`, `app_settings`, `projects`, `rooms`)

1. Do **not** hardcode domain lists, page sizes, timezone labels, email domains, or status display labels in UI components—read them dynamically from `MasterDataService` / `ProjectService` / `MeetingService`.
2. Respect `master_lookups` constraints:
   - Only `MEETING_TYPE` and `MEETING_STATUS` categories are allowed (`master_lookups_category_allowed_chk`).
   - Normalized uniqueness is enforced on `(upper(trim(category)), upper(trim(code)))` and `(upper(trim(category)), lower(trim(label)))`.
   - `MEETING_STATUS` rows cannot be inserted, deleted, deactivated, or code-mutated during normal app execution (`private.protect_core_lookup_rows()`).
3. Wrap validation rules consistently in both UI forms (`src/app/core/utils/form-validators.util.ts`) and Postgres `CHECK` constraints / triggers.

## Workflow 3: Writing Supabase Migrations Safely

1. Verify the target project ID matches `supabase/.temp/linked-project.json` (`avokbljpldcvsxjelqmn`) before applying any SQL.
2. Follow PostgreSQL & Supabase best practices:
   - Always use `SET search_path = ''` and schema-qualified references (`public.`, `private.`) inside functions and triggers.
   - Wrap auth lookups in subplans: `(SELECT auth.uid())` and `(SELECT private.is_super_admin())`.
   - Keep `SELECT` policies separate from `INSERT` / `UPDATE` / `DELETE` admin policies to prevent `multiple_permissive_policies` advisor warnings.
   - Add covering indexes on foreign keys and partial indexes on active (`deleted_at IS NULL`) meeting windows.
   - Revoke `PUBLIC` and `anon` grants whenever restricting a routine or table to `authenticated`.
3. After applying a migration via `supabase_mcp`, run `get_advisors` (`security` and `performance`), save the SQL file in `supabase/migrations/` with the exact deployed timestamp version, and verify live behavior without modifying existing seed UUIDs.

## Workflow 4: Frontend Performance, Accessibility & SEO

1. Avoid request waterfalls at boot and on tab navigation:
   - Reuse loaded auth profiles (`AuthService`), active `master_lookups` (`MasterDataService`), cached rooms (`MeetingService.loadRooms()`), and the `15s` meetings cache TTL (`MEETINGS_CACHE_TTL_MS`).
   - Pre-index or memoize timestamp parsing (`Date.parse`) and formatted IST date keys inside `computed()` signals rather than inside interval-triggered callbacks or template expressions.
2. Keep `public/robots.txt`, `src/index.html` metadata (`title`, `description`, `preconnect`, Open Graph), and route `title` properties (`AppTitleStrategy`) synchronized with new public or private routes.
3. Preserve strict WCAG accessibility across login and authenticated views: non-interactive decorative images (`alt=""`, `aria-hidden="true"`), keyboard arrow navigation on `[role="tab"]`, `aria-describedby` validation links, `>= 44px` touch targets, and contrast-safe overlays.

## Verification Checklist

Execute after edits and report exact observed counts:

```powershell
npx tsc -p tsconfig.app.json --noEmit --noUnusedLocals --noUnusedParameters
npx tsc -p tsconfig.spec.json --noEmit --noUnusedLocals --noUnusedParameters
npm run build
npx ng test --watch=false
```
