# admin/03 — Typed API client and data layer

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: admin/01, api/01

## Goal
The admin app calls the API through a typed client, so a wrong field name or type fails at build time instead of in front of the ops team.

## Decisions
- **Client generated from the API's OpenAPI spec** into `packages/api-client`, as the tech doc specifies, and shared with the web app later.
- **TanStack Query** for every request: caching, retries and refetching.
- **One error format.** Every API error shows as a toast with the message. A 401 sends the user to login (wired up in admin/06).
- **Forms use React Hook Form + the shared Zod schemas** from `packages/shared`, so admin forms and the API validate the same way.

### Decided while building (Dec 5, 2026)
- **openapi-typescript 7.13 + openapi-fetch 0.17** in `packages/api-client`. Its `build` turns `apps/api/openapi.json` into `src/schema.ts` (generated, git-ignored, Prettier-ignored). Turbo: `@carfax/api-client#build` depends on the API's build, and the api-client's type-check and tests depend on its own build; every app's type-check depends on `^build`, so a changed API response reaches the admin type-check.
- **`createApiClient({ baseUrl, getToken, fetch? })`** adds `Authorization: Bearer …` through middleware. **`unwrap(call)`** returns the data or throws an **`ApiRequestError(status, code, message, requestId, details)`** built from the API's error body; a network failure is status 0, code `NETWORK`. `Schema<'HealthDto'>` names a body type.
- **No separate `apiFetch` wrapper:** the client is the wrapper (`src/lib/api.ts`). The token sits in memory (`tokenStore`), a placeholder for admin/04 and admin/06; never in localStorage.
- **Query client (`src/lib/query.ts`):** every failed query or mutation shows a toast (`errorMessage`: the API's message plus "(ref <request id>)"; a network failure says it can't reach the server), unless `meta: { silent: true }` because the page shows the error itself. A 4xx is never retried, other errors up to twice. A 401 calls the `onUnauthorized` hook, which admin/06 fills in. 30 s stale time, no refetch on window focus.
- **`useZodForm(schema)`** (React Hook Form 7.92, `@hookform/resolvers` 7 with zod 4) validates on touch, and the submit handler gets the schema's *output*. The login phone field uses `PakistanMobileSchema` from `@carfax/shared`, so "0300 1234567" arrives as `+923001234567`. `@carfax/shared` bundles fine in the Vite build (it has no Node imports).
- **Health on the home page:** `GET /v1/health` every minute. A 503 still carries the checks, so it shows as "Degraded", not as an error.
- **CORS in the API (needed for the browser app):** `CORS_ORIGINS` (comma-separated). Outside production, if it's empty, the Vite dev and preview servers (`localhost:5173`, `localhost:4173`) are allowed; no cookies (`credentials` off; turned on in admin/06 for the admin refresh cookie), preflight cached 10 minutes.

## Scope
**In:**
- Generation script for `packages/api-client`, run in the build pipeline
- Query client setup, a fetch wrapper that adds the access token, and error mapping
- Form helper with a Zod resolver
- A health-check call shown on the placeholder home page

**Out (later items):**
- Tokens and refresh (admin/04, admin/06)

## Steps
1. Add a generator (e.g. openapi-typescript + openapi-fetch) to `packages/api-client`.
2. Add a `generate` task to Turborepo that depends on the API's spec output.
3. Create `queryClient` and an `apiFetch` wrapper in admin.
4. Add the toast-based error handler.
5. Call `GET /v1/health` on the home page to prove the connection.

## Files and folders touched
- `packages/api-client/*`, `apps/admin/src/lib/{api,query,health}.ts`, `apps/admin/src/hooks/useZodForm.ts`, `apps/admin/src/components/HealthCard.tsx`, `apps/admin/src/pages/LoginPage.tsx`, `apps/api/src/{app,config}.ts` (CORS), `turbo.json`

## Done when
- [x] Changing an API response type breaks the admin type-check until the admin code is fixed
- [x] The home page shows the API health status
- [x] A failing API call shows a readable toast

## Open questions
- None
