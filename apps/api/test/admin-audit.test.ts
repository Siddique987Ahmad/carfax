import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCar, createGarage, createUser, nextPhone } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let admin: Http;
let ops: Http;
let adminId: string;
let opsId: string;
beforeAll(async () => {
  t = await startTestApp();
  const a = await createUser(t.db, { roles: ['admin'], name: 'Auditor' });
  const o = await createUser(t.db, { roles: ['ops'], name: 'Opsy' });
  adminId = a.id;
  opsId = o.id;
  admin = (await t.asUser(a.phone, 'admin')).http;
  ops = (await t.asUser(o.phone, 'admin')).http;
});
afterAll(async () => {
  await t?.close();
});

type Entry = {
  action: string;
  entity: string;
  entityId: string | null;
  note: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actor: { id: string; name: string | null } | null;
};
const log = async (query: Record<string, string>) =>
  (await admin.get('/v1/admin/audit').query(query).expect(200)).body as {
    items: Entry[];
    total: number;
  };

describe('audit log viewer (admin/20)', () => {
  it('actions from the admin screens show up with the person and before/after values', async () => {
    const { garage } = await createGarage(t.db, { status: 'pending' });
    await ops
      .post(`/v1/admin/garages/${garage.id}/approve`)
      .send({ reason: 'Visited, all papers fine' })
      .expect(200);
    const { car } = await createCar(t.db, { make: 'Toyota' });
    await ops
      .patch(`/v1/admin/cars/${car.id}`)
      .send({ make: 'Honda', note: 'Owner showed the registration book' })
      .expect(200);
    const dealer = (
      await admin
        .post('/v1/admin/dealers')
        .send({
          phone: nextPhone(),
          name: 'Dee',
          businessName: 'Audit Autos',
          planName: 'Basic',
          monthlyCredits: 10,
          pricePkr: 5000,
        })
        .expect(201)
    ).body;
    await admin
      .post(`/v1/admin/dealers/${dealer.id}/credits`)
      .send({ credits: 3, reason: 'Goodwill after an outage' })
      .expect(200);

    const [approve] = (await log({ entity: 'garage', entity_id: garage.id })).items;
    expect(approve).toMatchObject({
      action: 'garage.approve',
      actor: { id: opsId, name: 'Opsy' },
      after: expect.objectContaining({ status: 'active' }),
    });
    const [edit] = (await log({ entity: 'car', entity_id: car.id, action: 'car.edit' })).items;
    expect(edit).toMatchObject({
      actor: { id: opsId },
      note: 'Owner showed the registration book',
      before: { make: 'Toyota' },
      after: { make: 'Honda' },
    });
    const dealerLog = await log({ entity_id: dealer.id, action: 'dealer.' });
    expect(dealerLog.items.map((e) => e.action)).toEqual(['dealer.grant', 'dealer.create']);
    expect(dealerLog.items.every((e) => e.actor?.id === adminId)).toBe(true);

    const byOps = await log({ actor: opsId });
    expect(byOps.items.every((e) => e.actor?.id === opsId)).toBe(true);
    expect(byOps.items.map((e) => e.action)).toEqual(
      expect.arrayContaining(['garage.approve', 'car.edit']),
    );
    const filters = (await admin.get('/v1/admin/audit/filters').expect(200)).body;
    expect(filters.actions).toEqual(expect.arrayContaining(['garage.approve', 'dealer.grant']));
    expect(filters.actors.map((a: { id: string }) => a.id)).toEqual(
      expect.arrayContaining([adminId, opsId]),
    );
  });

  it('is for super admins only, and read-only', async () => {
    await ops.get('/v1/admin/audit').expect(403);
    await ops.get('/v1/admin/audit/filters').expect(403);
    await admin.delete('/v1/admin/audit').expect(404);
    await admin.get('/v1/admin/audit').query({ action: 'DROP TABLE' }).expect(400);
    await admin.get('/v1/admin/audit').query({ from: '2026-12-02', to: '2026-12-01' }).expect(400);
  });
});
