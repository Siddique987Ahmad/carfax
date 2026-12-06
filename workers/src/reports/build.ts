import { buildReportSnapshot, type Db, refundDealerCredit, schema, withSystem } from '@carfax/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

// The builder moved to @carfax/db (api/20): the API builds the owner's record with it too.
export { buildReportSnapshot } from '@carfax/db';

/** An order is ready to build once paid, or straight away when it's free (db/11). */
const READY = sql`(${schema.reportOrders.status} = 'paid' or (${schema.reportOrders.status} = 'pending' and ${schema.reportOrders.pricePkr} = 0))`;

export type BuildResult =
  | { status: 'built'; records: number }
  | { status: 'skipped'; reason: 'not_found' | 'already_built' | 'not_ready' | 'car_not_found' };

/**
 * Builds an order's report and saves it on the order, once: a built report is never rebuilt, so
 * later corrections don't change what the buyer got (a corrected report is a new order).
 */
export async function buildOrderReport(
  db: Db,
  orderId: string,
  now = new Date(),
): Promise<BuildResult> {
  return withSystem(db, async (tx) => {
    const [order] = await tx
      .select({
        carId: schema.reportOrders.carId,
        builtAt: schema.reportOrders.builtAt,
        ready: READY,
      })
      .from(schema.reportOrders)
      .where(eq(schema.reportOrders.id, orderId))
      .for('update');
    if (!order) return { status: 'skipped', reason: 'not_found' };
    if (order.builtAt) return { status: 'skipped', reason: 'already_built' };
    if (!order.ready) return { status: 'skipped', reason: 'not_ready' };
    const snapshot = await buildReportSnapshot(tx, order.carId, now);
    if (!snapshot) {
      // Nothing to report on: a dealer's credit comes back (api/19) and the order is closed.
      if (await refundDealerCredit(tx, orderId, 'The car could not be found'))
        await tx
          .update(schema.reportOrders)
          .set({ status: 'cancelled' })
          .where(eq(schema.reportOrders.id, orderId));
      return { status: 'skipped', reason: 'car_not_found' };
    }
    await tx
      .update(schema.reportOrders)
      .set({ reportSnapshot: snapshot, builtAt: now })
      .where(and(eq(schema.reportOrders.id, orderId), isNull(schema.reportOrders.builtAt)));
    // The PDF (workers/07) is made from this snapshot; its job is queued here once it exists.
    return { status: 'built', records: snapshot.summary.records };
  });
}

/** Orders ready to build for 30 seconds but not built (their queue entry was lost, or never added). */
export async function ordersToBuild(db: Db, limit = 100): Promise<string[]> {
  return withSystem(db, async (tx) =>
    (
      await tx
        .select({ id: schema.reportOrders.id })
        .from(schema.reportOrders)
        .where(
          and(
            isNull(schema.reportOrders.builtAt),
            READY,
            sql`${schema.reportOrders.createdAt} < now() - interval '30 seconds'`,
          ),
        )
        .orderBy(schema.reportOrders.createdAt)
        .limit(limit)
    ).map((r) => r.id),
  );
}
