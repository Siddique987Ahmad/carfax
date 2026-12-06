import {
  creditPeriod,
  type Db,
  dealersDueForMonth,
  startDealerMonth,
  withSystem,
} from '@carfax/db';

/**
 * Starts the month for every active dealer (admin/18): last month's unused credits expire and the
 * plan's credits are added. Runs daily, so a missed 1st catches up; each dealer gets one top-up
 * a month however often it runs. One transaction per dealer.
 */
export async function addMonthlyDealerCredits(db: Db, now = new Date()) {
  const period = creditPeriod(now);
  const due = await withSystem(db, (tx) => dealersDueForMonth(tx, period));
  let added = 0;
  let expired = 0;
  for (const id of due) {
    const r = await withSystem(db, (tx) => startDealerMonth(tx, id, period));
    added += r.added;
    expired += r.expired;
  }
  return { period, dealers: due.length, added, expired };
}
