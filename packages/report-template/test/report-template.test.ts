import { readFileSync } from 'node:fs';
import type { ReportSnapshot } from '@carfax/shared';
import { describe, expect, it } from 'vitest';
import { reportCssModule } from '../scripts/build-css';
import { renderReportHtml } from '../src/index';

const snapshot: ReportSnapshot = {
  version: 1,
  builtAt: '2026-12-05T07:00:00.000Z',
  car: { make: 'Toyota', model: 'Corolla', year: 2018, regNo: 'LEA1234', chassisLast4: '4567' },
  summary: {
    records: 3,
    firstDate: '2024-01-01',
    lastDate: '2025-01-01',
    lastOdometerKm: 60_000,
    rollbacks: 1,
    bodyWork: 1,
    underReview: 0,
  },
  mileage: [
    { date: '2024-01-01', km: 50_000 },
    { date: '2024-06-01', km: 80_000 },
    { date: '2025-01-01', km: 60_000 },
  ],
  rollbacks: [{ date: '2025-01-01', km: 60_000, previousDate: '2024-06-01', previousKm: 80_000 }],
  services: [
    {
      jobId: '00000000-0000-4000-8000-000000000001',
      date: '2024-01-01',
      odometerKm: 50_000,
      workTypes: ['oil_change'],
      city: 'Lahore',
      garage: null,
      bodyWork: false,
      underReview: false,
    },
    {
      jobId: '00000000-0000-4000-8000-000000000002',
      date: '2024-06-01',
      odometerKm: 80_000,
      workTypes: ['denting_painting'],
      city: 'Karachi',
      garage: 'Ali Motors',
      bodyWork: true,
      underReview: false,
    },
    {
      jobId: '00000000-0000-4000-8000-000000000003',
      date: '2025-01-01',
      odometerKm: 60_000,
      workTypes: ['brakes', 'oil_change'],
      city: 'Lahore',
      garage: null,
      bodyWork: false,
      underReview: false,
    },
  ],
};
const verify = { verifyUrl: 'https://carfax.test/v/K7Q2M9XD', verifyCode: 'K7Q2M9XD' };

describe('the report template', () => {
  it('shows the car, every record, the rollback warning and the disclaimer, in English', async () => {
    const html = await renderReportHtml(snapshot, { locale: 'en', ...verify });
    expect(html).toMatch(/^<!DOCTYPE html><html lang="en">/);
    for (const text of [
      'Toyota Corolla',
      'LEA1234',
      '…4567',
      '80,000 km',
      'lower than 80,000 km on 2024-06-01',
      'Oil change',
      'Ali Motors, Karachi',
      'Partner workshop, Lahore',
      'Body work',
      'only what partner workshops recorded',
      'K7Q2M9XD',
    ])
      expect(html).toContain(text);
    expect(html).toContain('<svg'); // the QR code
    expect(html).toContain('<style>'); // CSS inlined: no network when printing
  });

  it('in Urdu, right to left', async () => {
    const html = await renderReportHtml(snapshot, { locale: 'ur', ...verify });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('گاڑی کی سروس ہسٹری رپورٹ');
    expect(html).toContain('font-urdu');
  });

  it('a car with no records says so', async () => {
    const empty = {
      ...snapshot,
      summary: { ...snapshot.summary, records: 0, rollbacks: 0, bodyWork: 0 },
      mileage: [],
      rollbacks: [],
      services: [],
    };
    const html = await renderReportHtml(empty, { locale: 'en', ...verify });
    expect(html).toContain('No partner workshop has recorded a service');
    expect(html).not.toContain('Mileage warnings</h2>');
  });

  it('report-css.ts is up to date with the template (run `pnpm --filter @carfax/report-template generate`)', async () => {
    const committed = readFileSync(new URL('../src/report-css.ts', import.meta.url), 'utf8');
    expect(committed).toBe(await reportCssModule());
  });
});
