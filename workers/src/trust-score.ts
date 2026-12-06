import { type Db, garageRiskStats, schema, withSystem } from '@carfax/db';
import { trustScore } from '@carfax/shared';
import { eq } from 'drizzle-orm';

/**
 * Recalculates every non-suspended garage's trust score (admin/15) from the last 30 days and
 * saves the ones that changed. Suspended garages keep their last score. Returns how many changed.
 */
export async function recalculateTrustScores(db: Db, now = new Date()) {
  return withSystem(db, async (tx) => {
    const stats = await garageRiskStats(tx, { now });
    const current = new Map(
      (
        await tx
          .select({ id: schema.garages.id, score: schema.garages.trustScore })
          .from(schema.garages)
      ).map((g) => [g.id, g.score]),
    );
    let changed = 0;
    for (const [id, s] of stats) {
      const { score } = trustScore(s);
      if (current.get(id) === score) continue;
      await tx.update(schema.garages).set({ trustScore: score }).where(eq(schema.garages.id, id));
      changed++;
    }
    return { garages: stats.size, changed };
  });
}
