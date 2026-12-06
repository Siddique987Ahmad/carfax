import { schema } from '@carfax/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCar, createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

let t: TestApp;
let ops: Awaited<ReturnType<TestApp['asUser']>>['http'];
beforeAll(async () => {
  t = await startTestApp();
  ops = (await t.asUser((await createUser(t.db, { roles: ['ops'] })).phone, 'admin')).http;
});
afterAll(async () => {
  await t?.close();
});

const DAY = 86_400_000;
/** A date `n` days ago in Pakistan time, as YYYY-MM-DD. */
const daysAgo = (n: number) =>
  new Date(Date.now() + 5 * 3_600_000 - n * DAY).toISOString().slice(0, 10);

async function garage(
  city: 'Quetta' | 'Sialkot' | 'Gujrat',
  name: string,
  status: 'pending' | 'active' | 'suspended',
  opts: { createdDaysAgo?: number; jobDaysAgo?: number[] } = {},
) {
  const { garage: g, owner } = await createGarage(t.db, { status, name });
  await t.db
    .update(schema.garages)
    .set({ city, createdAt: new Date(Date.now() - (opts.createdDaysAgo ?? 0) * DAY) })
    .where(eq(schema.garages.id, g.id));
  if (opts.jobDaysAgo?.length) {
    const car = await createCar(t.db);
    await t.db.insert(schema.jobs).values(
      opts.jobDaysAgo.map((n) => ({
        garageId: g.id,
        carId: car.car.id,
        createdBy: owner.id,
        serviceDate: daysAgo(n),
        odometerKm: 10_000,
        deviceCreatedAt: new Date(),
      })),
    );
  }
  return { ...g, owner };
}
const list = (query: Record<string, string | number>) =>
  ops.get('/v1/admin/garages').query(query).expect(200);

describe('GET /v1/admin/garages (admin/07)', () => {
  it('filters by status and city, newest first, with activity and the owner', async () => {
    const old = await garage('Quetta', 'Old Pending', 'pending', { createdDaysAgo: 10 });
    const fresh = await garage('Quetta', 'New Pending', 'pending', {
      createdDaysAgo: 1,
      jobDaysAgo: [0, 3, 6, 7, 30],
    });
    await garage('Quetta', 'Active One', 'active');
    await garage('Sialkot', 'Elsewhere Pending', 'pending');

    const res = await list({ status: 'pending', city: 'Quetta' });
    expect(res.body).toMatchObject({ total: 2, page: 1, pageSize: 25 });
    expect(res.body.items.map((g: { id: string }) => g.id)).toEqual([fresh.id, old.id]);
    expect(res.body.items[0]).toEqual({
      id: fresh.id,
      name: 'New Pending',
      city: 'Quetta',
      status: 'pending',
      trustScore: 100,
      createdAt: expect.any(String),
      ownerName: 'Garage Owner',
      ownerPhone: fresh.owner.phone,
      // Today and the 6 days before: 0, 3 and 6 days ago, not 7 or 30.
      jobsLast7Days: 3,
      lastJobDate: daysAgo(0),
    });
    expect(res.body.items[1]).toMatchObject({ jobsLast7Days: 0, lastJobDate: null });
    expect((await list({ city: 'Quetta' })).body.total).toBe(3);
  });

  it('sorts by most jobs, or the longest silent (never logged first)', async () => {
    const busy = await garage('Sialkot', 'Busy', 'active', { jobDaysAgo: [0, 1, 2] });
    const quiet = await garage('Sialkot', 'Quiet', 'active', { jobDaysAgo: [40] });
    const silent = await garage('Sialkot', 'Never', 'active');
    const recent = await garage('Sialkot', 'Recent', 'active', { jobDaysAgo: [2] });
    const ids = async (sort: string) =>
      (await list({ city: 'Sialkot', status: 'active', sort })).body.items.map(
        (g: { id: string }) => g.id,
      );
    expect((await ids('most_jobs')).slice(0, 2)).toEqual([busy.id, recent.id]);
    expect(await ids('least_active')).toEqual([silent.id, quiet.id, recent.id, busy.id]);
  });

  it('searches by name or owner phone, in any form', async () => {
    const g = await garage('Gujrat', 'Chaudhry Autos', 'active');
    const local = `0${g.owner.phone.slice(3)}`;
    for (const q of ['chaudhry', 'AUTOS', local, g.owner.phone, local.slice(-7)]) {
      const res = await list({ city: 'Gujrat', q });
      expect(
        res.body.items.map((x: { id: string }) => x.id),
        q,
      ).toEqual([g.id]);
    }
    expect((await list({ city: 'Gujrat', q: 'nothing like it' })).body.total).toBe(0);
    // LIKE wildcards are plain text.
    expect((await list({ city: 'Gujrat', q: '%' })).body.total).toBe(0);
  });

  it('pages, and knows the total past the last page', async () => {
    const res = await list({ city: 'Quetta', pageSize: 2, page: 2 });
    expect(res.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(res.body.items).toHaveLength(1);
    const beyond = await list({ city: 'Quetta', pageSize: 2, page: 9 });
    expect(beyond.body).toMatchObject({ total: 3, items: [] });
  });

  it('refuses bad filters, and anyone without garages.view', async () => {
    await ops.get('/v1/admin/garages').query({ status: 'closed' }).expect(400);
    await ops.get('/v1/admin/garages').query({ city: 'Atlantis' }).expect(400);
    await ops.get('/v1/admin/garages').query({ pageSize: 500 }).expect(400);
    const owner = await t.asUser((await createGarage(t.db)).owner.phone);
    await owner.http.get('/v1/admin/garages').expect(403);
    await t.http.get('/v1/admin/garages').expect(401);
  });

  it('500 garages with 25,000 jobs: a page loads in well under a second', async () => {
    const car = await createCar(t.db);
    await t.db.execute(sql`
      with owners as (
        insert into users (phone, name)
        select '+9234' || lpad(n::text, 8, '0'), 'Owner ' || n from generate_series(1, 500) n
        returning id
      ), made as (
        insert into garages (owner_id, name, city, status)
        select id, 'Load ' || row_number() over (), 'Bahawalpur',
               (array['pending','active','suspended'])[1 + (row_number() over ()) % 3]::garage_status
        from owners returning id, owner_id
      )
      insert into jobs (garage_id, car_id, created_by, service_date, odometer_km, device_created_at)
      select made.id, ${car.car.id}, made.owner_id, current_date - (n % 60), 10000, now()
      from made, generate_series(1, 50) n`);
    await t.db.execute(sql`analyze garages; analyze jobs`);
    for (const sort of ['newest', 'most_jobs', 'least_active']) {
      const started = performance.now();
      const res = await list({ sort, q: 'load' });
      const ms = performance.now() - started;
      expect(res.body.total).toBe(500);
      expect(ms, sort).toBeLessThan(1000);
    }
  });
});
