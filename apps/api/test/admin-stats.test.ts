import { schema } from '@carfax/db';
import { METRICS } from '@carfax/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGarage, createUser } from './factories';
import { startTestApp, type TestApp } from './harness';

type Http = Awaited<ReturnType<TestApp['asUser']>>['http'];
let t: TestApp;
let support: Http;
beforeAll(async () => {
  t = await startTestApp();
  support = (await t.asUser((await createUser(t.db, { roles: ['support'] })).phone, 'admin')).http;
  await createGarage(t.db, { name: 'Stats Motors' });
});
afterAll(async () => {
  await t?.close();
});

const date = (n: number) =>
  new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);

describe('dashboard stats (admin/16)', () => {
  it('a year of snapshots loads in under a second, with targets, trend and not-live metrics', async () => {
    const rows: (typeof schema.dailyMetrics.$inferInsert)[] = [];
    for (let day = 0; day < 400; day++)
      for (const city of ['all', 'Lahore', 'Karachi'])
        for (const metric of METRICS.filter((m) => m !== 'report_search_hit_rate'))
          rows.push({
            date: date(day),
            city,
            metric,
            value:
              metric === 'reminder_return_rate' && day < 300
                ? null
                : day + (city === 'all' ? 0 : 1000),
          });
    for (let i = 0; i < rows.length; i += 2000)
      await t.db.insert(schema.dailyMetrics).values(rows.slice(i, i + 2000));

    const started = performance.now();
    const { body } = await support
      .get('/v1/admin/stats')
      .query({ from: date(35), to: date(399) })
      .expect(200);
    expect(performance.now() - started).toBeLessThan(1000);

    const m = (name: string) => body.metrics.find((x: { metric: string }) => x.metric === name);
    expect(m('active_garages')).toMatchObject({
      live: true,
      value: 399,
      valueDate: date(399),
      previous: 369,
      pilotTarget: 5,
      oneCityTarget: 100,
    });
    expect(m('active_garages').series).toHaveLength(365);
    expect(m('odometer_photo_share')).toMatchObject({ pilotTarget: 0.9, oneCityTarget: 0.95 });
    expect(m('report_search_hit_rate')).toMatchObject({
      live: false,
      value: null,
      notLiveReason: expect.stringMatching(/Not live yet/),
    });
    expect(body.queues).toEqual(
      expect.objectContaining({
        flaggedJobs: expect.any(Number),
        pendingGarages: expect.any(Number),
      }),
    );

    const lahore = (
      await support
        .get('/v1/admin/stats')
        .query({ city: 'Lahore', from: date(390), to: date(399) })
        .expect(200)
    ).body;
    expect(lahore.city).toBe('Lahore');
    expect(lahore.metrics.find((x: { metric: string }) => x.metric === 'jobs').value).toBe(1399);
  });

  it('a range with no snapshots says "not live yet" instead of zero; bad ranges are refused', async () => {
    const { body } = await support
      .get('/v1/admin/stats')
      .query({ from: '2020-01-01', to: '2020-02-01' })
      .expect(200);
    expect(
      body.metrics.every((x: { live: boolean; value: unknown }) => !x.live && x.value === null),
    ).toBe(true);
    await support
      .get('/v1/admin/stats')
      .query({ from: '2026-02-01', to: '2026-01-01' })
      .expect(400);
    await support.get('/v1/admin/stats').query({ city: 'Atlantis' }).expect(400);
  });
});
