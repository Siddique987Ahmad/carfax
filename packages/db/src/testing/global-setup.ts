import { existsSync } from 'node:fs';
import pg from 'pg';

/**
 * Runs once before all tests of a package that uses the database (db, api, workers). Makes sure the
 * app's database user exists and can log in, so tests can connect as carfax_app. Done once here
 * because test files run in parallel, and changing the same user from several connections at once
 * fails ("tuple concurrently updated"). Packages also run in parallel (turbo), so it skips the
 * change when the user can already log in, and retries when another package is changing it too.
 */
export default async function setup() {
  const envFile = new URL('../../../../.env', import.meta.url);
  if (!process.env.MIGRATION_DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env.MIGRATION_DATABASE_URL;
  const password = process.env.APP_DB_PASSWORD;
  if (!url || !password) {
    throw new Error('MIGRATION_DATABASE_URL and APP_DB_PASSWORD must be set (pnpm env:init)');
  }
  if (await canLogIn(url, password)) return;

  for (let attempt = 1; ; attempt++) {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carfax_app') THEN
          CREATE ROLE carfax_app NOLOGIN;
        END IF; END $$;`);
      await client.query(
        `ALTER ROLE carfax_app WITH LOGIN PASSWORD ${client.escapeLiteral(password)}`,
      );
      return;
    } catch (error) {
      // Another package's setup is creating or changing the same user at this moment.
      const code = (error as { code?: string }).code;
      const racing = code === 'XX000' || code === '23505' || code === '42710';
      if (!racing || attempt >= 5) throw error;
      await new Promise((r) => setTimeout(r, 100 * attempt));
    } finally {
      await client.end();
    }
  }
}

/** True when carfax_app can already log in with this password. */
async function canLogIn(ownerUrl: string, password: string): Promise<boolean> {
  const appUrl = new URL(ownerUrl);
  appUrl.username = 'carfax_app';
  appUrl.password = password;
  const client = new pg.Client({ connectionString: appUrl.toString() });
  try {
    await client.connect();
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}
