# admin/02 — App shell and shared UI

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/01

## Goal
One layout and a small set of shared building blocks, so every list and detail screen in later items looks and behaves the same on phone and desktop.

## Decisions
- **Navigation:** a sidebar on desktop and a bottom bar with "More" on phones.
- **Lists:** one `DataList` component that shows a table on desktop and a card per row on phones, built on TanStack Table.
- **Every screen has loading, empty and error states.** Shared components for these mean none get forgotten.
- **Filters and page number live in the URL**, so a filtered list can be shared with a teammate as a link.

### Decided while building (Dec 5, 2026)
- **TanStack Table v8 (8.21), not v9:** v9 replaced the API with a feature-registry model and keeps the familiar one only as `useLegacyTable`. Lists page and sort on the server, so `DataList` uses the table only for column definitions and cell rendering (`manualSorting`, `manualPagination`; sorting is opt-in per column with `enableSorting: true`). The React Compiler skips the component because of the library (lint note in `DataList.tsx`).
- **Table or cards by CSS:** both are rendered, `hidden md:block` and `md:hidden`, so there's no width-measuring code and no flash on load. The phone breakpoint is Tailwind's `md` (768 px).
- **`useUrlState(defaults)`:** a default's type decides how a value is read (numbers stay numbers; a bad one falls back); defaults are left out of the URL; any change other than `page` goes back to page 1. Typing in the search box waits 300 ms and replaces the history entry, so Back doesn't step through every letter.
- **Navigation:** `NAV_ITEMS` in `src/layout/nav.ts` lists every section with the plan that builds it; until then its route shows "comes with admin/NN". Phones get the first four in a bottom bar (`shortLabel` where the name is long) and the rest under "More" (a bottom sheet). `/login` is outside the shell.
- **Shared pieces:** `PageHeader`, `EmptyState`, `ErrorState` (a plain message, never a stack trace, and "Try again"), `LoadingSkeleton` (`src/components/states.tsx`), `StatusBadge` (a tone for every status in the database: garages, jobs, orders, messages, disputes), `FilterBar` (search plus dropdowns; Radix Select can't hold an empty value, so "Any …" is a sentinel), `ConfirmDialog` (optional required reason with a minimum length, async confirm that keeps the dialog open and shows the error if it fails).
- **`/demo`** ("UI demo" in the menu) uses all of them on made-up garages; real screens copy it. Remove it from the menu once real lists exist.
- **The open question:** kept in admin (`src/components`), as proposed; extract to `packages/ui` when the web app needs the same pieces.

## Scope
**In:**
- `AppLayout`: header with the user menu, a navigation menu with placeholder items, and the content area
- `DataList` (table/cards, pagination, sorting), `FilterBar`, `StatusBadge`
- `PageHeader`, `EmptyState`, `ErrorState`, `LoadingSkeleton`, `ConfirmDialog` (with a required reason field option)
- `useUrlState` hook for filters and paging

**Out (later items):**
- Real data (admin/03), menu items hidden by role (admin/06)

## Steps
1. Build `AppLayout` with responsive navigation.
2. Build `DataList` with mock data, in both layouts.
3. Add the state components and `ConfirmDialog`.
4. Add `useUrlState` and use it in a demo list page.

## Files and folders touched
- `apps/admin/src/components/*`, `apps/admin/src/layout/*`, `apps/admin/src/hooks/useUrlState.ts`

## Done when
- [x] The demo list switches between table and cards at the phone breakpoint
- [x] Reloading the page keeps filters and the page number
- [x] `ConfirmDialog` can require a reason before confirming

## Open questions
- Should `ui` be shared with the public site now (`packages/ui`), or kept in admin until the web app exists? Proposed: keep it in admin and extract later.
