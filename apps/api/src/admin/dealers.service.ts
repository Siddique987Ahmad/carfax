import {
  creditPeriod,
  type Db,
  dealerBalance,
  schema,
  startDealerMonth,
  withSystem,
} from '@carfax/db';
import { type DealerStatus, normalisePakistanMobile } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export interface DealerInput {
  phone: string;
  name: string;
  businessName: string;
  planName: string;
  monthlyCredits: number;
  pricePkr: number;
  verifiedBadge: boolean;
}
export interface DealerChange {
  businessName?: string;
  planName?: string;
  monthlyCredits?: number;
  pricePkr?: number;
  verifiedBadge?: boolean;
  status?: DealerStatus;
  reason: string;
}

/**
 * Dealer accounts (admin/18), set up by hand by super admins: plan, monthly credits and price,
 * the "verified history" badge, and credits as a ledger. Every change and grant is audited.
 */
@Injectable()
export class AdminDealersService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Every dealer with their balance and this month's use, active first. */
  async list(q: { q?: string; status?: DealerStatus }) {
    const period = creditPeriod();
    const text = q.q?.trim();
    const phone = text ? normalisePakistanMobile(text) : null;
    const where = [sql`true`];
    if (q.status) where.push(sql`a.status = ${q.status}`);
    if (text)
      where.push(
        phone
          ? sql`u.phone = ${phone}`
          : sql`a.business_name ilike ${`%${text.replace(/[%_\\]/g, '')}%`}`,
      );
    const { rows } = await withSystem(this.db, (tx) =>
      tx.execute(sql`
        select a.*, u.phone, u.name as contact_name, b.balance,
          (select coalesce(-sum(change), 0)::int from dealer_credit_ledger l
            where l.dealer_account_id = a.id and l.reason = 'use'
              and to_char(l.created_at at time zone 'Asia/Karachi', 'YYYY-MM') = ${period}) as used
        from dealer_accounts a join users u on u.id = a.user_id
        join dealer_balances b on b.dealer_account_id = a.id
        where ${sql.join(where, sql` and `)}
        order by (a.status = 'active') desc, a.business_name`),
    );
    return { period, items: rows.map((r) => this.account(r)) };
  }

  private account(r: Record<string, unknown>) {
    return {
      id: String(r.id),
      businessName: String(r.business_name),
      contactName: str(r.contact_name),
      phone: String(r.phone),
      planName: String(r.plan_name),
      monthlyCredits: Number(r.monthly_credits),
      pricePkr: Number(r.price_pkr),
      verifiedBadge: Boolean(r.verified_badge),
      status: r.status as DealerStatus,
      balance: Number(r.balance),
      usedThisMonth: Number(r.used ?? 0),
      createdAt: iso(r.created_at)!,
    };
  }

  /** One dealer: the account, balance, the ledger (newest first) and a summary per month. */
  async detail(id: string) {
    const period = creditPeriod();
    return withSystem(this.db, async (tx) => {
      const [row] = (
        await tx.execute(sql`
          select a.*, u.phone, u.name as contact_name, b.balance,
            (select coalesce(-sum(change), 0)::int from dealer_credit_ledger l
              where l.dealer_account_id = a.id and l.reason = 'use'
                and to_char(l.created_at at time zone 'Asia/Karachi', 'YYYY-MM') = ${period}) as used
          from dealer_accounts a join users u on u.id = a.user_id
          join dealer_balances b on b.dealer_account_id = a.id
          where a.id = ${id}`)
      ).rows as Record<string, unknown>[];
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such dealer');
      const ledger = (
        await tx.execute(sql`
          select l.id, l.change, l.reason, l.period, l.order_id, l.note, l.created_at,
                 u.name as by_name,
                 (select reg_no from car_registrations r join report_orders o on o.car_id = r.car_id
                   where o.id = l.order_id order by r.valid_to desc nulls first limit 1) as reg_no
          from dealer_credit_ledger l left join users u on u.id = l.created_by
          where l.dealer_account_id = ${id}
          order by l.created_at desc, l.id
          limit 500`)
      ).rows as Record<string, unknown>[];
      const months = (
        await tx.execute(sql`
          select coalesce(period, to_char(created_at at time zone 'Asia/Karachi', 'YYYY-MM')) as month,
            coalesce(sum(change) filter (where reason in ('monthly', 'grant', 'refund')), 0)::int as added,
            coalesce(-sum(change) filter (where reason = 'use'), 0)::int as used,
            coalesce(-sum(change) filter (where reason = 'expire'), 0)::int as expired
          from dealer_credit_ledger where dealer_account_id = ${id}
          group by 1 order by 1 desc limit 24`)
      ).rows as Record<string, unknown>[];
      return {
        ...this.account(row),
        ledger: ledger.map((l) => ({
          id: String(l.id),
          change: Number(l.change),
          reason: String(l.reason) as 'grant' | 'monthly' | 'use' | 'expire' | 'refund',
          period: str(l.period),
          orderId: str(l.order_id),
          regNo: str(l.reg_no),
          note: str(l.note),
          by: str(l.by_name),
          at: iso(l.created_at)!,
        })),
        months: months.map((m) => ({
          month: String(m.month),
          added: Number(m.added),
          used: Number(m.used),
          expired: Number(m.expired),
        })),
      };
    });
  }

  /**
   * A new dealer for a phone number: the user is created if needed and given the `dealer` role,
   * and this month's plan credits are added straight away. 409 if they already have an account.
   */
  async create(actorId: string, input: DealerInput) {
    const phone = normalisePakistanMobile(input.phone);
    if (!phone) throw new AppError('VALIDATION_FAILED', 400, 'Not a Pakistani mobile number');
    return withSystem(this.db, async (tx) => {
      const [existing] = await tx
        .select()
        .from(schema.users)
        .where(eq(schema.users.phone, phone))
        .for('update');
      let userId = existing?.id;
      if (!userId)
        userId = (
          await tx
            .insert(schema.users)
            .values({ phone, name: input.name })
            .returning({ id: schema.users.id })
        )[0]!.id;
      const [taken] = await tx
        .select({ id: schema.dealerAccounts.id })
        .from(schema.dealerAccounts)
        .where(eq(schema.dealerAccounts.userId, userId));
      if (taken)
        throw new AppError('CONFLICT', 409, 'This number already has a dealer account', {
          dealerId: taken.id,
        });
      await tx
        .insert(schema.userRoles)
        .values({ userId, role: 'dealer', grantedBy: actorId })
        .onConflictDoNothing();
      const [account] = await tx
        .insert(schema.dealerAccounts)
        .values({
          userId,
          businessName: input.businessName,
          planName: input.planName,
          monthlyCredits: input.monthlyCredits,
          pricePkr: input.pricePkr,
          verifiedBadge: input.verifiedBadge,
        })
        .returning();
      const started = await startDealerMonth(tx, account!.id, creditPeriod());
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'dealer.create',
        entity: 'dealer_account',
        entityId: account!.id,
        after: { ...input, phone, firstCredits: started.added },
      });
      return { id: account!.id, balance: started.added };
    });
  }

  /**
   * Changes the plan, badge or status, with a reason. A new credit amount applies from next month;
   * reactivating a paused dealer adds this month's credits if they haven't had them.
   */
  async update(actorId: string, id: string, change: DealerChange) {
    const { reason, ...fields } = change;
    return withSystem(this.db, async (tx) => {
      const [before] = await tx
        .select()
        .from(schema.dealerAccounts)
        .where(eq(schema.dealerAccounts.id, id))
        .for('update');
      if (!before) throw new AppError('NOT_FOUND', 404, 'No such dealer');
      const changed = Object.fromEntries(
        Object.entries(fields).filter(
          ([k, v]) => v !== undefined && before[k as keyof typeof before] !== v,
        ),
      );
      if (Object.keys(changed).length === 0)
        throw new AppError('BAD_REQUEST', 400, 'Nothing to change');
      await tx.update(schema.dealerAccounts).set(changed).where(eq(schema.dealerAccounts.id, id));
      if (changed.status === 'active') await startDealerMonth(tx, id, creditPeriod());
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'dealer.update',
        entity: 'dealer_account',
        entityId: id,
        note: reason,
        before: Object.fromEntries(
          Object.keys(changed).map((k) => [k, before[k as keyof typeof before]]),
        ),
        after: changed,
      });
      return { id, balance: await dealerBalance(tx, id) };
    });
  }

  /** Gives a dealer extra credits by hand, with a reason (they expire at month end like the rest). */
  async grant(actorId: string, id: string, input: { credits: number; reason: string }) {
    return withSystem(this.db, async (tx) => {
      const [account] = await tx
        .select()
        .from(schema.dealerAccounts)
        .where(eq(schema.dealerAccounts.id, id))
        .for('update');
      if (!account) throw new AppError('NOT_FOUND', 404, 'No such dealer');
      if (account.status === 'closed')
        throw new AppError('CONFLICT', 409, 'The dealer account is closed');
      const [row] = await tx
        .insert(schema.dealerCreditLedger)
        .values({
          dealerAccountId: id,
          change: input.credits,
          reason: 'grant',
          createdBy: actorId,
          note: input.reason,
        })
        .returning({ id: schema.dealerCreditLedger.id });
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'dealer.grant',
        entity: 'dealer_account',
        entityId: id,
        note: input.reason,
        after: { credits: input.credits, ledgerId: row!.id },
      });
      return { id, balance: await dealerBalance(tx, id) };
    });
  }
}
