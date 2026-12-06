import type { Db } from '@carfax/db';
import type { BucketStorage } from '../storage';
import { deadRefreshTokens, orphanPhotos, searchIpHashes, unpaidOrders } from './rules';

export interface CleanupReport {
  dryRun: boolean;
  /** How many each rule removed (or would remove, in a dry run). Counts only, never contents. */
  counts: {
    orphanPhotos: number;
    deadRefreshTokens: number;
    unpaidOrders: number;
    searchIpHashes: number;
  };
  /** Rules that threw (their count is -1), with the error. */
  failed: string[];
}

/**
 * The nightly clean-up (workers/08): every retention rule, each on its own, so one failing (say,
 * storage is down) doesn't stop the others; a failed rule is reported and the run throws at the
 * end of the job, so the queue retries it.
 */
export async function runCleanup(
  deps: { db: Db; storage: BucketStorage },
  opts: { now?: Date; dryRun: boolean; photoPrefix?: string },
): Promise<CleanupReport> {
  const o = { now: opts.now ?? new Date(), dryRun: opts.dryRun, photoPrefix: opts.photoPrefix };
  const rules = {
    orphanPhotos: () => orphanPhotos(deps.db, deps.storage, o),
    deadRefreshTokens: () => deadRefreshTokens(deps.db, o),
    unpaidOrders: () => unpaidOrders(deps.db, o),
    searchIpHashes: () => searchIpHashes(deps.db, o),
  };
  const counts = {} as CleanupReport['counts'];
  const failed: string[] = [];
  for (const [name, rule] of Object.entries(rules) as [
    keyof typeof rules,
    () => Promise<number>,
  ][]) {
    try {
      counts[name] = await rule();
    } catch (error) {
      counts[name] = -1;
      failed.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { dryRun: o.dryRun, counts, failed };
}
