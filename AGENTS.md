---
description: Architecture, security boundaries, coding standards, and verification workflow for the Conference Room Scheduler workspace.
---

# AGENTS.md — Conference Room Scheduler

This repository is an **Angular 21 + Supabase (PostgreSQL, Auth, RLS, Storage, Realtime)** enterprise conference room booking application (`conference-room-scheduler`, Supabase project ref `avokbljpldcvsxjelqmn`, region `ap-south-1`).

## 1. Tech Stack & Architecture

- **Frontend:** Angular 21 standalone components (`ChangeDetectionStrategy.OnPush`), Angular Signals (`signal`, `computed`, `effect`), Reactive Forms + Signals, Lazy-loaded routes (`src/app/app.routes.ts`, `src/app/features/meetings/meetings.routes.ts`), Vitest (`ng test`).
- **Backend:** Supabase PostgreSQL (`supabase/migrations/`) with Row-Level Security (RLS), `SECURITY DEFINER` RPCs (`search_path = ''`), PL/pgSQL enforcement triggers, `btree_gist` exclusion constraints, Supabase Realtime (`postgres_changes`), and Supabase Storage (`profile-photos`).
- **Per-Tab Auth Isolation:** `src/app/core/services/supabase.service.ts` scopes auth sessions in `sessionStorage` per browser tab (`sb-conference-room-tab-<id>`). Do not switch to shared `localStorage` without auditing multi-tab login expectations.

## 2. Repository Map

- `src/index.html`, `public/robots.txt`, `src/app/app.config.ts` — Boot initializers (`AuthService.initialize()`, `MasterDataService.load()`), `AppTitleStrategy`, global `DATE_PIPE_DEFAULT_OPTIONS`, Supabase preconnect, SEO meta tags.
- `src/app/core/config/navigation.config.ts` — Static role-filtered sidebar navigation (`APP_NAV_ITEMS`).
- `src/app/core/guards/auth.guard.ts` — `authGuard`, `guestGuard`, `superAdminGuard`.
- `src/app/core/services/` — `auth.service.ts`, `master-data.service.ts`, `meeting.service.ts`, `project.service.ts`, `notification.service.ts`, `confirm-dialog.service.ts`, `supabase.service.ts`.
- `src/app/core/utils/` — Pure helpers (`availability.util.ts`, `meeting-permissions.util.ts`, `form-validators.util.ts`, `pagination.util.ts`, `excel-export.util.ts`, `feedback-timer.util.ts`, `async.util.ts`).
- `src/app/features/` — `auth/login`, `dashboard`, `meetings/{meeting-list,meeting-form,meeting-details}`, `admin/admin-approvals`.
- `supabase/migrations/` — Versioned PostgreSQL migrations (`20261205000001` onward).

## 3. Non-Negotiable Security & Data Rules

1. **Never expose secrets in client code:** `src/environments/environment*.ts` may contain only the public `supabaseUrl` and `supabasePublishableKey` (`sb_publishable_...`). Never commit or reference `service_role` keys in Angular files.
2. **Backend owns invariants:** Enforce role checks (`private.is_super_admin()`), email domain allowlists (`private.handle_new_user`), same-calendar-day constraints, overlap prevention (`meetings_no_confirmed_overlap`), status transitions (`private.enforce_meeting_rules()`), and profile role locks (`profiles_prevent_role_change`) in PostgreSQL—never rely solely on frontend validation.
3. **Strict Master Data vs App Config separation:**
   - `public.master_lookups` is restricted by constraint to `MEETING_TYPE` and `MEETING_STATUS` only.
   - `MEETING_STATUS` rows (`PENDING`, `CONFIRMED`, `REJECTED`, `CANCELLED`) are protected by `private.protect_core_lookup_rows()` (codes/category/active state are immutable outside explicit migration opt-in).
   - Dynamic workspace settings live in `public.app_settings`; dynamic running projects live in `public.projects`; conference rooms live in `public.rooms`; sidebar routes live in `src/app/core/config/navigation.config.ts`.
4. **Privilege & Soft-Delete Hygiene:**
   - Direct `DELETE` on `public.meetings` is revoked from `authenticated`; deletions use `public.soft_delete_meeting(uuid)` (`deleted_at`, `deleted_by`).
   - All `SECURITY DEFINER` routines must set `SET search_path = ''`, revoke `PUBLIC`/`anon` `EXECUTE`, and verify `(SELECT auth.uid())` / `(SELECT private.is_super_admin())` internally.
   - Avoid overlapping `FOR ALL` RLS policies alongside `FOR SELECT` policies (`multiple_permissive_policies`); split admin write policies into `INSERT`, `UPDATE`, and `DELETE`.

## 4. Coding & UI Conventions

- **No Hardcoding Configuration:** Read timezone (`timezone`, `timezone_offset`, `timezone_label`), allowed email domain, page sizes, fetch limits, feedback timers, and photo size limits from `MasterDataService` rather than hardcoded constants.
- **Role Flows:** `EMPLOYEE` bookings default to `PENDING`; `SUPER_ADMIN` bookings auto-confirm via `private.enforce_meeting_rules()` (`CONFIRMED`). Bookings have no office-hours (`08:00–17:00`) restriction—only same-calendar-day validation in the configured timezone.
- **Signals & Performance:** Precompute parsed timestamps and date keys inside derived `computed()` signals when rendering room cards or meeting tables so periodic `now()` ticks (`liveClockRefreshMs`) do not trigger unnecessary allocations or redundant Supabase calls. Avoid duplicate `loadRooms(true)`, `masterData.load(true)`, or `getMeetings({ force: true })` calls when data is already hydrated or Realtime-backed.
- **Accessibility & Styling:** Preserve single `<h1>` per page, semantic landmarks, `aria-describedby` error linking, `>= 44px` interactive targets, `prefers-reduced-motion`/`forced-colors` fallbacks, and strict component CSS budgets (`anyComponentStyle` warning at `8 kB` in `angular.json`).

## 5. Verification Commands (Required After Every Change)

Run all three checks and confirm zero errors before reporting completion:

```powershell
npx tsc -p tsconfig.app.json --noEmit --noUnusedLocals --noUnusedParameters
npx tsc -p tsconfig.spec.json --noEmit --noUnusedLocals --noUnusedParameters
npm run build
npx ng test --watch=false
```

- Maintain Vitest specs (`*.spec.ts`) without `as any` casts and preserve test coverage when changing guards, services, or accessibility attributes.
- When modifying Supabase schema/policies/functions, always verify against project `avokbljpldcvsxjelqmn` with `supabase_mcp` advisors (`security` and `performance`) and keep `supabase/migrations/` filenames synchronized with applied versions.
