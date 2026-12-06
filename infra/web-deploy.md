# Deploying the website (web/01)

The public site (`apps/web`, Next.js) runs on Vercel. These steps need the team's Vercel account
and the domain (setup/06), so they're done by hand once.

## Vercel project

1. New project → import the GitHub repo → **Root Directory: `apps/web`**. Vercel reads
   `apps/web/vercel.json`: install and build run from the repo root with pnpm and Turborepo, and
   server functions run in **Mumbai (`bom1`)**, the closest region to Pakistan.
2. Node.js 24 (Project Settings → General), to match `.nvmrc`.
3. Git: production branch **`production`** (see Releases below). Every pull request gets its own
   preview URL automatically.

## Environment variables (Project Settings → Environment Variables)

| Variable                                            | Preview                           | Staging (`main`)                  | Production                    |
| --------------------------------------------------- | --------------------------------- | --------------------------------- | ----------------------------- |
| `NEXT_PUBLIC_API_URL`                               | `https://api.staging.<domain>.pk` | `https://api.staging.<domain>.pk` | `https://api.<domain>.pk`     |
| `NEXT_PUBLIC_SITE_URL`                              | `https://staging.<domain>.pk`     | `https://staging.<domain>.pk`     | `https://<domain>.pk`         |
| `SITE_ENV`                                          | `preview`                         | `staging`                         | `production`                  |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`                    | Turnstile site key                | Turnstile site key                | Turnstile site key (required) |
| `NEXT_PUBLIC_GARAGE_APP_URL`                        | empty                             | empty                             | Play Store URL, once listed   |
| `NEXT_PUBLIC_POSTHOG_KEY`                           | empty                             | staging project key               | production project key        |
| `NEXT_PUBLIC_POSTHOG_HOST`                          | `https://eu.i.posthog.com`        | `https://eu.i.posthog.com`        | `https://eu.i.posthog.com`    |
| `NEXT_PUBLIC_SENTRY_DSN`                            | empty                             | Sentry DSN                        | Sentry DSN                    |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | empty                             | set (uploads source maps)         | set (uploads source maps)     |

The build fails if one is missing or wrong (`apps/web/src/lib/config.ts`). Only `SITE_ENV=production`
lets search engines index the site.

Add each site origin to the API's `CORS_ORIGINS` in that environment
(`https://staging.<domain>.pk`, `https://<domain>.pk`). Preview URLs aren't added: previews talk to
the staging API only for pages that don't need the browser to call it.

Analytics and errors (web/11): in PostHog, turn on **Discard client IP data** in the project settings, and build the funnel search → preview_view → login_done → report_open there. Events are anonymous (no person profiles, no cookies). Sentry gets errors only (no tracing or replay); source maps upload only when `SENTRY_AUTH_TOKEN` is set.

## Staging from `main`

Vercel deploys every push to `main` as a preview. Assign the domain `staging.<domain>.pk` to the
`main` branch (Project Settings → Domains → `staging.<domain>.pk` → Git branch `main`), with the
"Preview" environment values above but `SITE_ENV=staging` scoped to the `main` branch.

## Releases (production from a tag)

Production deploys from the `production` branch. A release is a tag on `main`, then moving the
branch to it:

```sh
git tag web-v2026.12.06 && git push origin web-v2026.12.06
git push origin web-v2026.12.06:refs/heads/production --force
```

(Automating this with a GitHub Action on `web-v*` tags comes with setup/09.)

## Domains

`<domain>.pk` → production, `staging.<domain>.pk` → `main`. The API is on `api.<domain>.pk`, the
same parent domain, so login cookies work without cross-site settings.
