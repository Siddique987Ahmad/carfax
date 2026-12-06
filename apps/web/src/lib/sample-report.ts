import { REPORT_SNAPSHOT_VERSION, type ReportSnapshot } from '@carfax/shared';

/**
 * A fictional car for the sample report page (web/03): one mileage warning and one body-work
 * record, so visitors see what both look like. Not a real car, plate or workshop.
 */
export const SAMPLE_REPORT: ReportSnapshot = {
  version: REPORT_SNAPSHOT_VERSION,
  builtAt: '2026-12-01T09:00:00.000Z',
  car: { make: 'Toyota', model: 'Corolla', year: 2017, regNo: 'SMP-2017', chassisLast4: '0000' },
  summary: {
    records: 5,
    firstDate: '2023-02-14',
    lastDate: '2026-10-03',
    lastOdometerKm: 98_200,
    rollbacks: 1,
    bodyWork: 1,
    underReview: 0,
  },
  mileage: [
    { date: '2023-02-14', km: 61_500 },
    { date: '2023-11-20', km: 74_800 },
    { date: '2024-09-07', km: 88_100 },
    { date: '2025-06-12', km: 79_900 },
    { date: '2026-10-03', km: 98_200 },
  ],
  rollbacks: [{ date: '2025-06-12', km: 79_900, previousDate: '2024-09-07', previousKm: 88_100 }],
  services: [
    {
      jobId: '00000000-0000-4000-8000-00000000a001',
      date: '2023-02-14',
      odometerKm: 61_500,
      workTypes: ['oil_change'],
      city: 'Lahore',
      garage: null,
      bodyWork: false,
      underReview: false,
    },
    {
      jobId: '00000000-0000-4000-8000-00000000a002',
      date: '2023-11-20',
      odometerKm: 74_800,
      workTypes: ['brakes', 'oil_change'],
      city: 'Lahore',
      garage: null,
      bodyWork: false,
      underReview: false,
    },
    {
      jobId: '00000000-0000-4000-8000-00000000a003',
      date: '2024-09-07',
      odometerKm: 88_100,
      workTypes: ['denting_painting'],
      city: 'Lahore',
      garage: null,
      bodyWork: true,
      underReview: false,
    },
    {
      jobId: '00000000-0000-4000-8000-00000000a004',
      date: '2025-06-12',
      odometerKm: 79_900,
      workTypes: ['tuning'],
      city: 'Lahore',
      garage: null,
      bodyWork: false,
      underReview: false,
    },
    {
      jobId: '00000000-0000-4000-8000-00000000a005',
      date: '2026-10-03',
      odometerKm: 98_200,
      workTypes: ['oil_change', 'suspension'],
      city: 'Lahore',
      garage: null,
      bodyWork: false,
      underReview: false,
    },
  ],
};
