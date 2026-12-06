import type { NextConfig } from 'next';
import { loadServerConfig } from './src/lib/config';

// Fails `next build` (and `next dev`) when a required variable is missing or wrong (web/01).
// Next has already read apps/web/.env (from .env.example via `pnpm env:init`) by now.
loadServerConfig();

const config: NextConfig = {
  // Workspace packages ship TypeScript source; Next compiles them like the app's own code.
  transpilePackages: [
    '@carfax/api-client',
    '@carfax/i18n',
    '@carfax/report-template',
    '@carfax/shared',
  ],
  poweredByHeader: false,
  reactStrictMode: true,
  // The root layout is under [locale], so unknown addresses use app/global-not-found.tsx (web/02).
  experimental: { globalNotFound: true, agentUpgrade: false },
  // Don't write AGENTS.md into the app on `next dev`.
  agentRules: false,
};

export default config;
