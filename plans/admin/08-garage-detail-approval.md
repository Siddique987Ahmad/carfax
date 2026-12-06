# admin/08 — Garage detail and approval

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/07

## Goal
Ops can open a workshop, check that it's real, and approve or suspend it with a reason.

## Decisions
- **From api/05:** pending garages can't log jobs (`GARAGE_PENDING`), so approval is what lets a garage start. In the pilot, approve on site during onboarding (garage-app/17). Garage creation and staff changes are already in the audit log (`garage.create`, `garage.member.add`, `garage.member.remove`).
- **Approve and suspend need a reason,** stored in the audit log. Suspend also needs a reason the garage will see.
- **Suspending stops new jobs from syncing** but keeps old jobs. Whether old jobs stay in reports is a separate call per case (see admin/15).
- **Location check:** show the garage's map pin next to the GPS points of its recent odometer photos. If they're far apart, that's a warning sign.

- **From admin/07:** make the list's rows open the detail page (`onRowClick` on `DataList` in `GaragesPage.tsx`), and refresh the `['admin-garages']` queries after an approve or suspend.

### Decided while building (Dec 5, 2026)
- **No migration:** `status_reason` and `status_changed_at` already came from db/03.
- **`GET /v1/admin/garages/:id`** (`garages.view`). It returns:
  - The profile, owner, and staff (owner first, with last sign-in).
  - Stats: jobs in the last 7 and 30 days, all jobs, flagged jobs, last job date.
  - `jobsPerDay`: 30 days by service date, Pakistan time, gaps filled with 0.
  - The last 20 jobs, with plate, car, odometer and bill.
  - `photoPoints`: the last 50 odometer photos that have a position (phone GPS, else EXIF), each with its distance from the pin. **More than 2 km away = `far`.** Also `farPhotos`, the count of far ones.
  - The status `history` from the audit log.
- **`POST /v1/admin/garages/:id/{approve|suspend|reactivate}` `{reason}`** (`garages.manage`; support can only look).
  - The reason must be 10–500 characters and is stored as `status_reason`, which the garage sees.
  - Allowed moves: pending → active (approve), pending or active → suspended (suspend), suspended → active (reactivate). Anything else returns 409 with the current status, and nothing is written.
  - The row is locked, and the status update and the `garage.approve|suspend|reactivate` audit entry (with the reason, `before` and `after`) are written in one transaction.
  - The access guard reads the garage's status on every request, so **approval lets staff sync at once and suspension blocks new pushes at once** (`GARAGE_SUSPENDED`). Old jobs stay.
- **No Google Maps embed for now:** it needs an API key and billing, and the check doesn't need map tiles. The "Location check" card draws the pin and the photo points around it (to scale, in km) as a small SVG, with far points in red, and links each point and the pin to Google Maps (links need no key). An embedded map can be added once a Maps key exists.
- **The 30-day chart** is plain CSS bars, with no chart library.
- **UI (`pages/garages/GarageDetailPage.tsx`, route `/garages/:id`):**
  - Rows in the list now open it.
  - The approve, suspend and reactivate buttons only show for `garages.manage`, and only the moves the status allows. They use `ConfirmDialog` with a required reason; suspend is red and warns that the garage sees the reason.
  - After a change, the garage and the list are refreshed.

## Scope
**In:**
- API: `GET /admin/garages/:id` (profile, owner, staff, stats, recent jobs) and `POST /admin/garages/:id/approve|suspend|reactivate` with a reason
- DB: `garages.status_reason`, `garages.status_changed_at`
- UI: profile card, map (Google Maps, as in the tech doc), staff list, a 30-day jobs-per-day chart, recent jobs, and action buttons
- Audit log entry for every status change

**Out (later items):**
- WhatsApp message to the owner about approval (workers/04). Until then the owner sees their status in the app.

## Steps
1. The status reason columns come from db/03.
2. Detail endpoint and status-change endpoints, run in a transaction together with the audit write.
3. Detail page sections, then action buttons using `ConfirmDialog` with a required reason.
4. Map with the garage pin and photo GPS points (needs the GPS columns from db/05).

## Files and folders touched
- `apps/api/src/admin/garages.{controller,service}.ts`, `apps/admin/src/pages/garages/{GarageDetailPage,LocationCheck,JobsChart}.tsx`, `apps/admin/src/lib/garages.ts`

## Done when
- [x] Approving a pending garage lets its staff sync jobs; suspending blocks new syncs
- [x] Every status change has an audit entry with the reason
- [x] Support users see the page but no action buttons

## Open questions
- Should a suspended garage's existing jobs be hidden from reports automatically? Proposed: no, decide per case in admin/15.

## From web/05 (Dec 6, 2026)
- Website applications (`POST /v1/garage/applications`) are `pending` with the owner's name, phone, city, area (`address`) and `specialties`. The thank-you screen promises a call within 2 working days, so the approval queue should be worked at least that often.
