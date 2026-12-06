import type { ReportSnapshot } from './report-snapshot';

/** A sample report (api/17) for tests and the web report page while it's built. */
export const SAMPLE_REPORT_SNAPSHOT: ReportSnapshot = {
  version: 1,
  builtAt: '2026-12-05T07:00:00.000Z',
  car: { make: 'Toyota', model: 'Corolla', year: 2018, regNo: 'LEA1234', chassisLast4: '4567' },
  summary: {
    records: 2,
    firstDate: '2024-01-01',
    lastDate: '2024-06-01',
    lastOdometerKm: 80_000,
    rollbacks: 0,
    bodyWork: 1,
    underReview: 0,
  },
  mileage: [
    { date: '2024-01-01', km: 50_000 },
    { date: '2024-06-01', km: 80_000 },
  ],
  rollbacks: [],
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
  ],
};
