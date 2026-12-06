import { type Db, dealerBalance, schema, withSystem } from '@carfax/db';
import { Inject, Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';

/** A dealer's own plan, balance and credit history (api/19). Plans are set up by ops (admin/18). */
@Injectable()
export class DealerService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async credits(userId: string) {
    return withSystem(this.db, async (tx) => {
      const [account] = await tx
        .select()
        .from(schema.dealerAccounts)
        .where(eq(schema.dealerAccounts.userId, userId));
      if (!account) throw new AppError('NOT_FOUND', 404, 'You are not on a dealer plan');
      const l = schema.dealerCreditLedger;
      const ledger = await tx
        .select({
          change: l.change,
          reason: l.reason,
          period: l.period,
          orderId: l.orderId,
          note: l.note,
          createdAt: l.createdAt,
        })
        .from(l)
        .where(eq(l.dealerAccountId, account.id))
        .orderBy(desc(l.createdAt), desc(l.id))
        .limit(50);
      return {
        businessName: account.businessName,
        planName: account.planName,
        monthlyCredits: account.monthlyCredits,
        status: account.status,
        balance: await dealerBalance(tx, account.id),
        ledger: ledger.map((r) => ({
          ...r,
          // A grant's note is the team's internal reason: the dealer sees only that it was a grant.
          note: r.reason === 'refund' ? r.note : null,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  }
}
