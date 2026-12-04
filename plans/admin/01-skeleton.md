# admin/01 — Vite skeleton

Status: done (Dec 5, 2026) · Phase: pre-pilot · Depends on: setup/01

## Goal
An empty admin app that runs locally and builds for production, with the UI kit and routing ready, so every later admin item only adds screens.

## Decisions
- **React + Vite + TypeScript**, as in the tech doc.
- **React Router** for routes: the most familiar option for new hires.
- **Tailwind CSS + shadcn/ui** for components. The components are copied into the repo, so we own them and can change them.
- **English only.** The admin panel is internal, so it doesn't need the Urdu that the garage app has.
- **Mobile-first.** Every screen must work at phone width, because the tech doc drops the separate admin mobile app.

### Decided while building (Dec 5, 2026)
- **Package `@carfax/admin`** (`pnpm --filter @carfax/admin dev`, port 5173), Vite 8, React 19, React Router 8 (`createBrowserRouter`; routes in `src/router.tsx`, so tests can mount them in a memory router), Tailwind 4 through `@tailwindcss/vite` with the Carfax theme (`@carfax/tailwind-config/theme.css`).
- **shadcn/ui** (`components.json`, style new-york, `@/` alias to `src/`): button, input, label, card, dialog and sonner (shadcn's toast is now sonner) in `src/components/ui`. Its colour variables are mapped to the Carfax tokens in `src/index.css`: brand blue for primary, danger red for destructive. Light only: shadcn's sonner wants `next-themes`, removed. When adding components with `pnpm dlx shadcn@latest add …`, check the imports: the CLI didn't resolve the `@/lib/utils` alias here and installed an unrelated `cn` package from npm instead (removed).
- **One `.env` for the repo:** Vite reads the root `.env` (`envDir`), and only `VITE_*` reach the browser. `VITE_API_URL` is checked in `src/config.ts` (an http(s) URL; trailing slash dropped) and `vite build` fails without it. It's part of Turborepo's cache key for the admin build (`env: ["VITE_*"]`), and CI sets it.
- **Lint:** the root config plus browser globals, `react-hooks` and `react-refresh`.
- **Tests:** Vitest with jsdom and Testing Library (config, and each route renders). Checked by eye with headless Chrome at 360 px and 1280 px.

## Scope
**In:**
- `apps/admin` created with Vite's React + TS template, extending `tsconfig.base.json`
- Tailwind and shadcn/ui set up, with a few base components (button, input, card, dialog, toast)
- Routes: `/login` and `/` (placeholder)
- Environment config: `VITE_API_URL`, with `.env.example`
- `dev`, `build`, `lint` and `typecheck` scripts wired into Turborepo

**Out (later items):**
- Layout and navigation (admin/02), API calls (admin/03), login (admin/04)

## Steps
1. Scaffold `apps/admin` with Vite (React + TS).
2. Add Tailwind and run the shadcn/ui init. Add the base components.
3. Add React Router with the two placeholder routes.
4. Read `VITE_API_URL` through one typed `config.ts`, and fail fast if it is missing.
5. Hook the scripts into the root Turborepo pipeline.

## Files and folders touched
- `apps/admin/*`

## Done when
- [x] `pnpm --filter @carfax/admin dev` serves the app, and `pnpm build` produces `dist/`
- [x] Root `pnpm lint` and `pnpm typecheck` include the admin app and pass
- [x] The placeholder page looks right at 360px wide and at desktop width

## Open questions
- Admin domain, e.g. `admin.<domain>.pk`? This affects login cookies (see admin/06).
