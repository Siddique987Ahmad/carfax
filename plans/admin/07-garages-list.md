# admin/07 — Garages list

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/02, admin/06, api/05

## Goal
The ops team can see every workshop, find new sign-ups waiting for approval, and spot garages that stopped logging.

## Decisions
- **New sign-ups come first:** the list opens filtered to `pending`.
- **Show activity next to each garage** (jobs in the last 7 days, last job date), because "stopped logging" is the biggest risk in the product doc.

### Decided while building (Dec 5, 2026)
- **`GET /v1/admin/garages`** (`garages.view`: all three team roles).
  - Query: `status`, `city` (one of `CITIES`), `q`, `sort` (`newest` | `most_jobs` | `least_active`), `page`, `pageSize` (default 25, at most 100).
  - Response: `{ items, total, page, pageSize }`. Each item has the name, city, status, trust score, sign-up time, owner's name and phone, `jobsLast7Days` and `lastJobDate`.
  - Leaving out `status` gives every status; the "Pending first" default is the UI's.
- **One SQL query:** garages join owners, left-joined to one grouped pass over `jobs`, with `count(*) over ()` for the total, so there's no second count query (except for a page past the end).
  - **"Last 7 days" = today and the 6 days before, by service date, in Pakistan time.** It counts every job, whatever its status.
  - New index **`jobs_garage_date (garage_id, service_date)`** (migration 0020).
  - Test: **500 garages with 25,000 jobs return a page in well under a second** for each sort.
- **Sorts:**
  - newest: sign-up time.
  - most jobs: in the last 7 days.
  - least recent activity: garages that never logged a job first, then the longest silent.
  - Ties fall back to the newest.
- **Search** matches the garage name (case-insensitive; `%` and `_` are taken literally) or the owner's phone in any form (`0300…`, `+92300…`, or at least 4 digits from it).
- **UI (`pages/garages/GaragesPage.tsx`):**
  - Status tabs (Pending is the default, so it's left out of the URL; then Active, Suspended, All), the city filter and search (`FilterBar`), and a sort menu.
  - Everything is kept in the URL, so a link opens the same list.
  - **An active garage with no job for 14 days (or never) shows its last-job date in amber**, the "stopped logging" signal.
  - Rows don't open anything yet: the detail page comes with admin/08.

## Scope
**In:**
- API: `GET /admin/garages?status=&city=&q=&page=` returning name, owner phone, city, status, jobs in the last 7 days, last job date and trust score
- UI: list with status tabs (Pending, Active, Suspended, All), city filter, and search by name or phone
- Sort by newest, most jobs or least recent activity

**Out (later items):**
- Garage detail and actions (admin/08)

## Steps
1. Write the list query with activity counts (one SQL query with a grouped subquery on `jobs`, not one query per garage).
2. Add the endpoint with pagination and filters, and its Zod schema.
3. Build the page with `DataList`, `FilterBar` and URL state.

## Files and folders touched
- `apps/api/src/admin/garages.{controller,service}.ts`, `packages/db` (migration 0020, `jobs_garage_date`), `apps/admin/src/pages/garages/*`, `apps/admin/src/lib/garages.ts`

## Done when
- [x] Pending garages appear by default, newest first
- [x] Filters and search work and stay in the URL
- [x] With 500 seeded garages the list loads in under a second

## Open questions
- None

## From web/05 (Dec 6, 2026)
- Garages that apply on the website's `/garages` page arrive as normal `pending` garages. They now also have `specialties` (`GARAGE_SPECIALTIES` codes, migration 0035) and the area in `address`. Showing specialties in the list or detail is not done yet.
