import { readFileSync } from 'node:fs';
import type { ReportSnapshot } from '@carfax/shared';
import { describe, expect, it } from 'vitest';
import { reportCssModule } from '../scripts/build-css';
import { renderReportHtml, reportPdfFooter } from '../src/index';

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

  it('warnings first: rollback, then body work, then the mileage chart with the drop in red (web/09)', async () => {
    const html = await renderReportHtml(snapshot, { locale: 'en', ...verify });
    const at = (text: string) => html.indexOf(text);
    expect(at('Mileage warnings</h2>')).toBeGreaterThan(0);
    expect(at('Body work</h2>')).toBeGreaterThan(at('Mileage warnings</h2>'));
    expect(at('data-testid="mileage-chart"')).toBeGreaterThan(at('Body work</h2>'));
    expect(at('Service and repair records')).toBeGreaterThan(at('data-testid="mileage-chart"'));
    expect(html.match(/data-drop="true"/g)).toHaveLength(1);
    expect(html).toContain('Odometer readings over time, 3 readings');
  });

  it('no chart for fewer than two readings, and no body-work box without body work', async () => {
    const one = {
      ...snapshot,
      summary: { ...snapshot.summary, bodyWork: 0, rollbacks: 0 },
      mileage: snapshot.mileage.slice(0, 1),
      rollbacks: [],
      services: snapshot.services.slice(0, 1),
    };
    const html = await renderReportHtml(one, { locale: 'en', ...verify });
    expect(html).not.toContain('mileage-chart');
    expect(html).not.toContain('Body work</h2>');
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

  it('the PDF footer carries the verification code and page numbers, in the right direction (web/10)', () => {
    const en = reportPdfFooter('en', 'K7Q2M9XD');
    expect(en).toContain('Verification code: K7Q2M9XD');
    expect(en).toContain('<span class="pageNumber"></span> / <span class="totalPages"></span>');
    expect(en).toContain('font-size:8px');
    expect(reportPdfFooter('ur', 'K7Q2M9XD')).toContain('dir="rtl"');
    expect(reportPdfFooter('en', '<b>')).not.toContain('<b>');
  });
});
