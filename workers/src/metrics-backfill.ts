// `pnpm metrics:backfill [--days=365]` (admin/16): writes the dashboard's daily metrics for past
// days, e.g. after seeding or when a metric's definition changes. Safe to rerun.
import { createDb } from '@carfax/db';
import { loadConfig } from './config';
import { writeMetricsForDays } from './daily-metrics';

async function main() {
  const arg = process.argv.find((a) => a.startsWith('--days='));
  const days = arg ? Number(arg.slice('--days='.length)) : 365;
  if (!Number.isInteger(days) || days < 1 || days > 1000) throw new Error('--days must be 1–1000');
  const { db, pool } = createDb(loadConfig().DATABASE_URL);
  try {
    const started = Date.now();
    const result = await writeMetricsForDays(db, days);
    console.log(
      `daily metrics: ${result.days} days through ${result.through}, ${result.rows} rows in ${((Date.now() - started) / 1000).toFixed(1)}s`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
