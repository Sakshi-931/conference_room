# Conference Room Scheduler

Angular 21 + Supabase conference room reservation application with role-based approvals (`EMPLOYEE` and `SUPER_ADMIN`), same-calendar-day booking validation in the configured timezone, real-time notifications, and filtered `.xlsx` schedule exports. Bookings are not restricted to office hours.

## Scripts

- `npm start` — Run the local development server at `http://localhost:4200/`
- `npm run build` — Build production output to `dist/conference-room`
- `npm test` — Execute unit tests with Vitest (`npx ng test --watch=false` for single-run CI mode)

## Backend & Database Setup

See [SUPABASE_SETUP.md](./SUPABASE_SETUP.md) and the SQL migrations under [`supabase/migrations/`](./supabase/migrations/) for the PostgreSQL schema, Row-Level Security (RLS) policies, exclusion constraints, and triggers.
