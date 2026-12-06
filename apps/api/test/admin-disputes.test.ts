import { schema } from '@carfax/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueService } from '../src/queue/queue.module';
import { createCar, createGarage, createJob, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let ops: Http;
let support: Http;
let garage: Awaited<ReturnType<typeof createGarage>>;
beforeAll(async () => {
  t = await startTestApp();
  ops = (await t.asUser((await createUser(t.db, { roles: ['ops'], name: 'Ops' })).phone, 'admin'))
    .http;
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
  garage = await createGarage(t.db, { name: 'Dispute Motors' });
});
afterAll(async () => {
  await t?.close();
});

/** A dispute as the owner page (web/17) would file it. */
async function filed(createdAt?: Date) {
  const { car } = await createCar(t.db);
  const job = await createJob(t.db, {
    garageId: garage.garage.id,
    carId: car.id,
    createdBy: garage.owner.id,
    odometerKm: 90_000,
  });
  const owner = await createUser(t.db, { roles: ['car_owner'] });
  const [d] = await t.db
    .insert(schema.disputes)
    .values({
      carId: car.id,
      jobId: job.id,
      userId: owner.id,
      message: 'The reading should be 9,000 km',
      ...(createdAt ? { createdAt } : {}),
    })
    .returning();
  return { dispute: d!, car, job, owner };
}

describe('owner disputes (admin/19)', () => {
  it('a filed dispute is in the queue, oldest first, and counted on the car page', async () => {
    const older = await filed(new Date(Date.now() - 3 * 86_400_000));
    const newer = await filed();
    const { body } = await support.get('/v1/admin/disputes').query({ pageSize: 100 }).expect(200);
    const ids = body.items.map((i: { id: string }) => i.id);
    expect(ids.indexOf(older.dispute.id)).toBeLessThan(ids.indexOf(newer.dispute.id));
    expect(body.items.find((i: { id: string }) => i.id === older.dispute.id)).toMatchObject({
      job: { garage: 'Dispute Motors' },
    });
    const car = (await ops.get(`/v1/admin/cars/${older.car.id}`).expect(200)).body;
    expect(car.disputes).toEqual([
      expect.objectContaining({ status: 'open', jobId: older.job.id }),
    ]);
  });

  it('fixing needs a correction first, links it, and tells the owner', async () => {
    const message = vi.spyOn(t.app.get(QueueService), 'enqueueMessage').mockResolvedValue();
    const { dispute, job } = await filed();
    await ops
      .post(`/v1/admin/disputes/${dispute.id}/resolve`)
      .send({ outcome: 'fixed', note: 'Corrected the reading' })
      .expect(409);
    await ops
      .patch(`/v1/admin/jobs/${job.id}/fields`)
      .send({ odometerKm: 9000, note: 'Owner dispute: typo in the reading' })
      .expect(200);
    const detail = (await support.get(`/v1/admin/disputes/${dispute.id}`).expect(200)).body;
    expect(detail.corrections).toEqual([
      expect.objectContaining({ action: 'job.correct', by: 'Ops' }),
    ]);
    await ops
      .post(`/v1/admin/disputes/${dispute.id}/resolve`)
      .send({ outcome: 'fixed', note: 'Corrected the reading to 9,000 km' })
      .expect(200);
    await ops
      .post(`/v1/admin/disputes/${dispute.id}/resolve`)
      .send({ outcome: 'rejected', note: 'Changed my mind' })
      .expect(409);

    const [audit] = await t.db
      .select()
      .from(schema.auditLogs)
      .where(
        and(eq(schema.auditLogs.entityId, dispute.id), eq(schema.auditLogs.action, 'dispute.fix')),
      );
    expect(audit!.after).toEqual({
      status: 'fixed',
      correctionAuditIds: [detail.corrections[0].auditId],
    });
    const [m] = await t.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.disputeId, dispute.id));
    expect(m).toMatchObject({ kind: 'dispute_result', status: 'queued' });
    expect(message).toHaveBeenCalledWith(m!.id);
    message.mockRestore();
  });

  it('support can reject with a note; the resolved tab shows it', async () => {
    const { dispute } = await filed();
    await support
      .post(`/v1/admin/disputes/${dispute.id}/resolve`)
      .send({ outcome: 'rejected', note: 'no' })
      .expect(400);
    await support
      .post(`/v1/admin/disputes/${dispute.id}/resolve`)
      .send({ outcome: 'rejected', note: 'The garage has your signed bill for this visit' })
      .expect(200);
    const { body } = await support
      .get('/v1/admin/disputes')
      .query({ status: 'rejected', pageSize: 100 })
      .expect(200);
    expect(body.items.map((i: { id: string }) => i.id)).toContain(dispute.id);
    const detail = (await support.get(`/v1/admin/disputes/${dispute.id}`).expect(200)).body;
    expect(detail.resolution).toMatchObject({
      note: 'The garage has your signed bill for this visit',
    });
  });
});
