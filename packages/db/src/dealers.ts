import { sql } from 'drizzle-orm';
import type { Tx } from './scope';

/** The month ('YYYY-MM') a moment falls in, in Pakistan time (UTC+5, no daylight saving). */
export const creditPeriod = (at: Date = new Date()) =>
  new Date(at.getTime() + 5 * 3_600_000).toISOString().slice(0, 7);

/** The month before a 'YYYY-MM' period. */
export const previousPeriod = (period: string) => {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

/** A dealer's balance: the sum of their ledger (db/12). */
export async function dealerBalance(tx: Tx, dealerAccountId: string): Promise<number> {
  const { rows } = await tx.execute(sql`
    select coalesce(sum(change), 0)::int as balance
    from dealer_credit_ledger where dealer_account_id = ${dealerAccountId}`);
  return Number((rows[0] as { balance: number }).balance);
}

/**
 * Starts a dealer's month (admin/18): credits left from before `period` expire (no roll-over),
 * then the plan's monthly credits are added. Locks the account, and the ledger's unique indexes
 * keep one `expire` and one `monthly` row per month, so running it twice changes nothing.
 * Only for active dealers. Returns what it did.
 */
export async function startDealerMonth(tx: Tx, dealerAccountId: string, period: string) {
  const { rows } = await tx.execute(sql`
    select monthly_credits, status from dealer_accounts where id = ${dealerAccountId} for update`);
  const account = rows[0] as { monthly_credits: number; status: string } | undefined;
  if (!account || account.status !== 'active') return { expired: 0, added: 0 };
  const done = async (reason: 'monthly' | 'expire', p: string) =>
    (
      await tx.execute(sql`
        select 1 from dealer_credit_ledger
        where dealer_account_id = ${dealerAccountId} and reason = ${reason} and period = ${p}`)
    ).rows.length > 0;
  if (await done('monthly', period)) return { expired: 0, added: 0 };

  let expired = 0;
  const before = previousPeriod(period);
  if (!(await done('expire', before))) {
    const balance = await dealerBalance(tx, dealerAccountId);
    if (balance > 0) {
      await tx.execute(sql`
        insert into dealer_credit_ledger (dealer_account_id, change, reason, period, note)
        values (${dealerAccountId}, ${-balance}, 'expire', ${before}, 'Unused at month end')
        on conflict do nothing`);
      expired = balance;
    }
  }
  let added = 0;
  if (account.monthly_credits > 0) {
    await tx.execute(sql`
      insert into dealer_credit_ledger (dealer_account_id, change, reason, period, note)
      values (${dealerAccountId}, ${account.monthly_credits}, 'monthly', ${period}, 'Plan credits')
      on conflict do nothing`);
    added = account.monthly_credits;
  }
  return { expired, added };
}

/** Active dealers without this month's plan credits yet (a plan of 0 credits stays listed: harmless, the start is a no-op). */
export async function dealersDueForMonth(tx: Tx, period: string): Promise<string[]> {
  const { rows } = await tx.execute(sql`
    select a.id from dealer_accounts a
    where a.status = 'active'
      and not exists (select 1 from dealer_credit_ledger l where l.dealer_account_id = a.id
                      and l.reason = 'monthly' and l.period = ${period})
    order by a.created_at`);
  return rows.map((r) => String((r as { id: string }).id));
}

export type SpendResult =
  { ok: true; balance: number } | { ok: false; reason: 'no_dealer' | 'not_active' | 'no_credits' };

/**
 * Spends one credit on a report order (api/19). Locks the dealer's account row first, so two
 * orders at once queue up here and can't both spend the last credit. Call it in the same
 * transaction that creates the order: if anything after fails, the credit isn't spent either.
 */
export async function spendDealerCredit(
  tx: Tx,
  userId: string,
  orderId: string,
): Promise<SpendResult> {
  const { rows } = await tx.execute(sql`
    select id, status from dealer_accounts where user_id = ${userId} for update`);
  const account = rows[0] as { id: string; status: string } | undefined;
  if (!account) return { ok: false, reason: 'no_dealer' };
  if (account.status !== 'active') return { ok: false, reason: 'not_active' };
  const balance = await dealerBalance(tx, account.id);
  if (balance < 1) return { ok: false, reason: 'no_credits' };
  await tx.execute(sql`
    insert into dealer_credit_ledger (dealer_account_id, change, reason, order_id)
    values (${account.id}, -1, 'use', ${orderId})`);
  return { ok: true, balance: balance - 1 };
}

/**
 * Gives back the credit an order used, when its report can't be delivered (api/19). Does nothing
 * for an order that used no credit, or was already refunded (a unique index allows one refund
 * per order). Returns whether a credit came back.
 */
export async function refundDealerCredit(tx: Tx, orderId: string, note: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    insert into dealer_credit_ledger (dealer_account_id, change, reason, order_id, note)
    select dealer_account_id, 1, 'refund', order_id, ${note}
    from dealer_credit_ledger where order_id = ${orderId} and reason = 'use'
    on conflict do nothing
    returning id`);
  return rows.length > 0;
}
