import { creditPeriod, dealerBalance, previousPeriod, schema, withSystem } from '@carfax/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMonthlyDealerCredits } from '../src/dealer-credits';
import { dealerCreditsHandler } from '../src/jobs/dealer-credits';
import { SCHEDULES } from '../src/schedules';
import { startWorkerTest, type WorkerTest } from './harness';

let w: WorkerTest;
beforeAll(async () => {
  w = await startWorkerTest();
});
afterAll(async () => {
  await w?.close();
});

async function dealer(values: Partial<typeof schema.dealerAccounts.$inferInsert> = {}) {
  const [u] = await w.owner
    .insert(schema.users)
    .values({ phone: `+92300${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}` })
    .returning();
  const [a] = await w.owner
    .insert(schema.dealerAccounts)
    .values({
      userId: u!.id,
      businessName: 'Auto Deals',
      planName: 'Basic',
      monthlyCredits: 20,
      pricePkr: 5000,
      ...values,
    })
    .returning();
  return a!.id;
}
const ledger = (id: string) =>
  w.owner
    .select()
    .from(schema.dealerCreditLedger)
    .where(eq(schema.dealerCreditLedger.dealerAccountId, id));
const balance = (id: string) => withSystem(w.deps.db, (tx) => dealerBalance(tx, id));

describe('monthly dealer credits (admin/18)', () => {
  it('pakistan months', () => {
    expect(creditPeriod(new Date('2026-11-30T19:30:00Z'))).toBe('2026-12');
    expect(previousPeriod('2026-01')).toBe('2025-12');
  });

  it('adds the plan once a month even when run twice, and expires last month’s leftovers', async () => {
    const id = await dealer();
    const paused = await dealer({ status: 'paused' });
    const nov = new Date('2026-11-15T10:00:00Z');
    await addMonthlyDealerCredits(w.deps.db, nov);
    await addMonthlyDealerCredits(w.deps.db, nov);
    expect(await balance(id)).toBe(20);
    expect(await balance(paused)).toBe(0);

    await w.owner
      .insert(schema.dealerCreditLedger)
      .values({ dealerAccountId: id, change: -5, reason: 'use' });
    const dec = new Date('2026-12-01T10:00:00Z');
    await Promise.all([
      addMonthlyDealerCredits(w.deps.db, dec),
      addMonthlyDealerCredits(w.deps.db, dec),
    ]);
    const rows = await ledger(id);
    expect(rows.map((r) => [r.reason, r.change, r.period]).sort()).toEqual(
      [
        ['expire', -15, '2026-11'],
        ['monthly', 20, '2026-11'],
        ['monthly', 20, '2026-12'],
        ['use', -5, null],
      ].sort(),
    );
    expect(await balance(id)).toBe(20);
    // The view agrees with the sum.
    const view = await w.owner.execute(
      `select balance from dealer_balances where dealer_account_id = '${id}'`,
    );
    expect(Number((view.rows[0] as { balance: number }).balance)).toBe(20);
  });

  it('the database refuses a second monthly row and a grant without a note', async () => {
    const id = await dealer();
    await addMonthlyDealerCredits(w.deps.db, new Date('2026-10-10T00:00:00Z'));
    await expect(
      w.owner
        .insert(schema.dealerCreditLedger)
        .values({ dealerAccountId: id, change: 20, reason: 'monthly', period: '2026-10' }),
    ).rejects.toThrow();
    await expect(
      w.owner
        .insert(schema.dealerCreditLedger)
        .values({ dealerAccountId: id, change: 5, reason: 'grant' }),
    ).rejects.toThrow(); // a grant needs a note
  });

  it('runs daily from the scheduled queue', () => {
    expect(SCHEDULES.find((s) => s.id === 'dealer-credits')).toMatchObject({
      pattern: '10 0 * * *',
    });
    expect(typeof dealerCreditsHandler).toBe('function');
  });
});
