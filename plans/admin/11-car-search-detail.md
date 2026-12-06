# admin/11 — Car search and detail

Status: done (Dec 5, 2026) · Phase: pilot · Depends on: admin/06, db/04

## Goal
Anyone on the team can find a car by plate or chassis number and see its full record, which is the same data a paid report would use, plus what was left out and why.

## Decisions
- **Search covers current and past plates (db/04b).** A plate search shows which car has it now and which cars had it before, with dates. The car page lists its plate history.
- **Search uses the same normalisation as the API** (`LEA-1234`, `lea 1234` → `LEA1234`), from one shared function in `packages/shared`.
- **Show every job, including flagged and rejected ones,** clearly marked. A "what the report would show" toggle hides everything except approved jobs.
- **No customer names or phones on this screen.** Support doesn't need them to answer a car question, and it matches the privacy rules.

## Scope
**In:**
- API: `GET /admin/cars?q=` (plate or chassis, partial match) and `GET /admin/cars/:id` (car, all jobs with status and flags, mileage series, disputes count)
- UI: search page; car detail with a mileage chart, jobs timeline and the report-preview toggle

**Out (later items):**
- Editing (admin/12), merging (admin/13)

## Steps
1. Put `normaliseRegNo()` in shared code, with tests for common plate formats.
2. Search endpoint using `ILIKE` on the normalised plate and chassis (trigram index if it gets slow).
3. Detail endpoint and page.

## Files and folders touched
- `packages/shared/src/utils/identifiers.ts` (`identifierSearchKey`), `apps/api/src/admin/cars.{service,controller}.ts`, `apps/api/test/admin-cars.test.ts`, `apps/admin/src/lib/cars.ts`, `apps/admin/src/pages/cars/{CarsPage,CarDetailPage}.tsx`, `apps/admin/test/cars.test.tsx`

## Done when
- [x] Different spellings of the same plate find the same car
- [x] The report-preview toggle matches what the report builder would include
- [x] No customer personal data appears in the responses

### Decided while building (Dec 5, 2026)
- **`normaliseRegNo()` already existed** (`packages/shared/src/utils/identifiers.ts`, setup/04). Search adds `identifierSearchKey()`: the same clean-up without the full-plate checks, so partial searches like `lea-12` work. The registration year is still not part of the plate (open question below); the car page shows it next to each plate when known.
- **Search:** `GET /v1/admin/cars?q=` matches current and past plates and chassis numbers with `ILIKE`, using the trigram indexes from db/04. It needs at least 3 characters, and `%` and `_` are not wildcards. It returns at most 50 results: exact matches first, then cars that have the plate now, then the most recent past holders. Each result says "has plate X now" or "had plate X from … to …; now Y".
- **The report preview uses the report builder's own rule:** `REPORTABLE_JOB` across `reportCarIds`. The API test checks the count against `countReportRecords`. Each job also says in plain words why it is in or out of the report.
- **Merged cars:** the car the duplicates became lists every job and plate from them, marked "from a merged car". A merged duplicate's page links to that car and lists only its own jobs.
- **Disputes count left out:** there is no disputes table until db/12. admin/19 adds it to this page. *(Added with admin/19, Dec 6, 2026: `disputes` on the car detail, and an "open owner disputes" link.)*
- **No customer data:** the queries never read `customers`, job notes or prices. A test checks that a customer's name and phone never appear in the responses.
- **The report toggle is kept in the URL** (`?report=1`), like other filters.

## Open questions
- Is a Punjab plate unique without its registration year? This decides whether `normaliseRegNo` must include the year.
