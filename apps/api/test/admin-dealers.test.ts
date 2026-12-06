import { schema } from '@carfax/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, nextPhone } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let admin: Http;
let ops: Http;
beforeAll(async () => {
  t = await startTestApp();
  admin = (
    await t.asUser((await createUser(t.db, { roles: ['admin'], name: 'Boss' })).phone, 'admin')
  ).http;
  ops = (await t.asUser((await createUser(t.db, { roles: ['ops'] })).phone, 'admin')).http;
});
afterAll(async () => {
  await t?.close();
});

const plan = (phone = nextPhone()) => ({
  phone: phone.replace('+92', '0'),
  name: 'Bilal',
  businessName: 'Bilal Auto Deals',
  planName: 'Dealer 20',
  monthlyCredits: 20,
  pricePkr: 15000,
});
const ledgerSum = async (id: string) =>
  (
    await t.db
      .select()
      .from(schema.dealerCreditLedger)
      .where(eq(schema.dealerCreditLedger.dealerAccountId, id))
  ).reduce((s, r) => s + r.change, 0);

describe('dealer accounts (admin/18)', () => {
  it('creating a dealer gives the role and this month’s credits; the balance is the ledger sum', async () => {
    const phone = nextPhone();
    await ops.post('/v1/admin/dealers').send(plan(phone)).expect(403);
    const { body } = await admin.post('/v1/admin/dealers').send(plan(phone)).expect(201);
    expect(body.balance).toBe(20);
    await admin.post('/v1/admin/dealers').send(plan(phone)).expect(409);

    const [user] = await t.db.select().from(schema.users).where(eq(schema.users.phone, phone));
    const roles = await t.db
      .select()
      .from(schema.userRoles)
      .where(and(eq(schema.userRoles.userId, user!.id), eq(schema.userRoles.role, 'dealer')));
    expect(roles).toHaveLength(1);

    await admin
      .post(`/v1/admin/dealers/${body.id}/credits`)
      .send({ credits: 5, reason: 'Make-good for a broken report' })
      .expect(200);
    await admin
      .post(`/v1/admin/dealers/${body.id}/credits`)
      .send({ credits: 5, reason: 'x' })
      .expect(400);

    const detail = (await admin.get(`/v1/admin/dealers/${body.id}`).expect(200)).body;
    expect(detail.balance).toBe(25);
    expect(detail.balance).toBe(await ledgerSum(body.id));
    expect(detail.ledger[0]).toMatchObject({ reason: 'grant', change: 5, by: 'Boss' });
    expect(detail.months[0]).toMatchObject({ added: 25, used: 0 });

    const list = (await admin.get('/v1/admin/dealers').query({ q: 'bilal auto' }).expect(200)).body;
    expect(list.items.map((i: { id: string }) => i.id)).toContain(body.id);

    const audit = await t.db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, body.id));
    expect(audit.map((a) => a.action).sort()).toEqual(['dealer.create', 'dealer.grant']);
    expect(audit.find((a) => a.action === 'dealer.grant')!.note).toBe(
      'Make-good for a broken report',
    );
  });

  it('plan changes and pausing are audited; a closed dealer gets no grants', async () => {
    const { body } = await admin.post('/v1/admin/dealers').send(plan()).expect(201);
    await admin.patch(`/v1/admin/dealers/${body.id}`).send({ verifiedBadge: true }).expect(400);
    await admin
      .patch(`/v1/admin/dealers/${body.id}`)
      .send({ verifiedBadge: true, monthlyCredits: 40, reason: 'Upgraded to the bigger plan' })
      .expect(200);
    const detail = (await admin.get(`/v1/admin/dealers/${body.id}`).expect(200)).body;
    expect(detail).toMatchObject({ verifiedBadge: true, monthlyCredits: 40, balance: 20 });

    await admin
      .patch(`/v1/admin/dealers/${body.id}`)
      .send({ status: 'closed', reason: 'Stopped paying' })
      .expect(200);
    await admin
      .post(`/v1/admin/dealers/${body.id}/credits`)
      .send({ credits: 5, reason: 'Goodwill credits' })
      .expect(409);
    const [update] = await t.db
      .select()
      .from(schema.auditLogs)
      .where(
        and(eq(schema.auditLogs.entityId, body.id), eq(schema.auditLogs.action, 'dealer.update')),
      );
    expect(update).toMatchObject({
      note: 'Upgraded to the bigger plan',
      before: { verifiedBadge: false, monthlyCredits: 20 },
    });
  });
});
