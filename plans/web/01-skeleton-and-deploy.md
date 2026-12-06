# web/01 — Next.js skeleton and deploy

Status: done in code (Dec 6, 2026); Vercel connection waits for the accounts · Phase: pilot · Depends on: setup/01, setup (CI and deployment plans)

## Goal
An empty public site that runs locally and deploys to staging and production on every merge, so later web items only add pages.

## Decisions
- **Next.js App Router + Tailwind CSS**, as in the tech doc. Pages are server components by default, so phones download as little JavaScript as possible.
- **Hosted on Vercel**, as in the tech doc, with server functions in the region nearest Pakistan (e.g. Mumbai).
- **Domains:** the site at `<domain>.pk`, the API at `api.<domain>.pk`. Same parent domain, so login cookies work without cross-site settings (same plan as admin/06).
- **Built after the pilot starts,** as the product doc and tech doc say: reports are worthless until garages log jobs.

## Scope
**In:**
- `apps/web` scaffolded with Next.js (App Router, TypeScript), extending `tsconfig.base.json`
- Tailwind set up, with a base layout (header, footer, content width)
- Typed config for `NEXT_PUBLIC_API_URL` and server-only secrets, with `.env.example`
- Uses the typed client from `packages/api-client` (admin/03, done: `createApiClient`, `unwrap`, `ApiRequestError`). Add the web app's origin to the API's `CORS_ORIGINS`.
- Vercel project: preview deploys for pull requests, staging from `main`, production from a tag
- Placeholder home page

**Out (later items):**
- Languages (web/02), real pages (web/03 onwards)

## Steps
1. Scaffold `apps/web` and hook `dev`, `build`, `lint` and `typecheck` into Turborepo.
2. Add Tailwind and the base layout.
3. Add config loading that fails the build if a required variable is missing.
4. Connect the Vercel project; set environments and the region.
5. Point the staging domain at the staging deploy.

## Files and folders touched
- `apps/web/*` (Next.js 16 app, `vercel.json`, `.env.example`, tests), `infra/web-deploy.md`, `turbo.json`, `.github/workflows/ci.yml`, `apps/api/src/app.ts` + `config.ts` (local CORS for port 3001), `.env.example`, `apps/api/test/health.test.ts`

## Done when
- [x] `pnpm --filter web dev` runs, and `pnpm build` succeeds from the repo root
- [ ] A pull request gets its own preview URL
- [ ] Merging to `main` updates staging; a tag updates production

### Decided while building (Dec 6, 2026)
- **Not done, needs your accounts:** connecting the Vercel project, its environments and the staging/production domains (steps 4 and 5, and the last two "Done when" boxes). Everything is written down in `infra/web-deploy.md`; `apps/web/vercel.json` already sets the install and build commands and the Mumbai region (`bom1`).
- **Next.js 16.5 (App Router), React 19.3, Tailwind 4** with the shared theme (`@carfax/tailwind-config/theme.css`), like the admin app. `@carfax/api-client` and `@carfax/shared` are compiled by Next (`transpilePackages`). `src/lib/api.ts` makes the typed client with `credentials: 'include'`.
- **Config:** `src/lib/config.ts` (zod). `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SITE_URL` are required; `SITE_ENV` (development, preview, staging, production) decides indexing: only production is indexed. Production must be https. `next.config.ts` loads it, so a bad value fails `next build`. Local values live in `apps/web/.env` (copied from `.env.example` by `pnpm env:init`, the repo's convention).
- **Port 3001** locally (the API's `PUBLIC_WEB_URL` default). The API allows `http://localhost:3001` by CORS outside production when `CORS_ORIGINS` is empty.
- **Production from a tag:** Vercel deploys a branch, not a tag, so a release is a tag on `main` pushed to a `production` branch (`infra/web-deploy.md`); automating that belongs to setup/09.
- Turborepo: `@carfax/web#build` lists `NEXT_PUBLIC_*` and `SITE_ENV` as inputs; CI sets the two URLs.

## Open questions
- Final brand and domain name (the product doc says the brand isn't decided).

## From web/08 (Dec 6, 2026)
- `turbo.json` now has `@carfax/web#typecheck` depending on the web build. The type-check reads `.next/types`, which `next build` rewrites, so running them side by side failed now and then with "Cannot find module ./routes.js".
