import { describe, expect, it } from 'vitest';
import {
  checkJob,
  distanceKm,
  type HistoryJob,
  type JobUnderCheck,
  type OdometerPhoto,
} from '../src/flags/checks';

const now = new Date('2026-11-28T12:00:00Z');
let n = 0;
const past = (date: string, km: number | null, extra: Partial<HistoryJob> = {}): HistoryJob => ({
  id: `job-${n++}`,
  serviceDate: date,
  deviceCreatedAt: new Date(`${date}T10:00:00Z`),
  odometerKm: km,
  odometerNotWorking: km === null,
  ...extra,
});
const job = (
  date: string,
  km: number | null,
  extra: Partial<JobUnderCheck> = {},
): JobUnderCheck => ({
  ...past(date, km),
  syncedAt: new Date('2026-11-28T11:00:00Z'),
  ...extra,
});
const photo = (extra: Partial<OdometerPhoto> = {}): OdometerPhoto => ({
  uploaded: true,
  processed: true,
  invalid: false,
  ocrReading: null,
  lat: null,
  lng: null,
  gpsAccuracyM: null,
  ...extra,
});
const lahore = { lat: 31.5609, lng: 74.3378 };
const codes = (input: Parameters<typeof checkJob>[0]) => checkJob(input).flags.map((f) => f.code);

describe('MILEAGE_DROP', () => {
  it('flags a reading lower than an earlier job', () => {
    const history = [past('2026-05-01', 92_400)];
    const result = checkJob({
      job: job('2026-11-20', 61_300),
      history,
      photo: photo(),
      garage: lahore,
      now,
    });
    expect(result.flags).toEqual([
      {
        code: 'MILEAGE_DROP',
        details: {
          thisKm: 61_300,
          comparedJobId: history[0]!.id,
          comparedKm: 92_400,
          comparedIs: 'earlier',
        },
      },
    ]);
  });

  it('flags a job synced out of date order that reads higher than a later job', () => {
    const history = [past('2026-09-01', 50_000)];
    const late = job('2026-06-01', 70_000); // dated before, synced after
    expect(
      checkJob({ job: late, history, photo: photo(), garage: lahore, now }).flags[0],
    ).toMatchObject({
      code: 'MILEAGE_DROP',
      details: { comparedIs: 'later' },
    });
  });

  it('accepts a steady rise, equal readings, and same-day order by logging time', () => {
    const history = [
      past('2026-03-01', 40_000),
      past('2026-07-01', 48_000),
      past('2026-11-20', 52_000, { deviceCreatedAt: new Date('2026-11-20T09:00:00Z') }),
    ];
    expect(
      codes({ job: job('2026-11-20', 52_000), history, photo: photo(), garage: lahore, now }),
    ).toEqual([]);
    expect(
      codes({ job: job('2026-12-01', 52_000), history, photo: photo(), garage: lahore, now }),
    ).toEqual([]);
  });

  it('ignores broken odometers, on either side', () => {
    expect(
      codes({
        job: job('2026-11-20', null),
        history: [past('2026-05-01', 92_400)],
        photo: null,
        garage: lahore,
        now,
      }),
    ).toEqual([]);
    expect(
      codes({
        job: job('2026-11-20', 10),
        history: [past('2026-05-01', null)],
        photo: photo(),
        garage: lahore,
        now,
      }),
    ).toEqual([]);
  });
});

describe('NO_PHOTO', () => {
  it('waits during the 24-hour grace period, then flags', () => {
    const fresh = job('2026-11-28', 1000, { syncedAt: new Date('2026-11-28T00:00:00Z') });
    expect(checkJob({ job: fresh, history: [], photo: null, garage: lahore, now })).toEqual({
      flags: [],
      waitingForPhoto: true,
    });
    const old = job('2026-11-26', 1000, { syncedAt: new Date('2026-11-27T11:00:00Z') });
    expect(
      checkJob({ job: old, history: [], photo: null, garage: lahore, now }).flags.map(
        (f) => f.code,
      ),
    ).toEqual(['NO_PHOTO']);
  });

  it('a photo row that has not finished uploading still counts as missing', () => {
    const old = job('2026-11-26', 1000, { syncedAt: new Date('2026-11-26T11:00:00Z') });
    expect(
      codes({ job: old, history: [], photo: photo({ uploaded: false }), garage: lahore, now }),
    ).toEqual(['NO_PHOTO']);
  });

  it('no photo is expected when the odometer is marked not working', () => {
    const old = job('2026-11-26', null, { syncedAt: new Date('2026-11-20T00:00:00Z') });
    expect(checkJob({ job: old, history: [], photo: null, garage: lahore, now })).toEqual({
      flags: [],
      waitingForPhoto: false,
    });
  });
});

describe('a photo the photo worker has not checked yet (workers/03)', () => {
  it('waits like a photo still uploading; after 24 hours it is judged as present', () => {
    const fresh = job('2026-11-28', 1000, { syncedAt: new Date('2026-11-28T11:00:00Z') });
    const unchecked = photo({ processed: false });
    expect(checkJob({ job: fresh, history: [], photo: unchecked, garage: lahore, now })).toEqual({
      flags: [],
      waitingForPhoto: true,
    });
    const old = job('2026-11-26', 1000, { syncedAt: new Date('2026-11-26T11:00:00Z') });
    expect(checkJob({ job: old, history: [], photo: unchecked, garage: lahore, now })).toEqual({
      flags: [],
      waitingForPhoto: false,
    });
  });
});

describe('OCR_MISMATCH', () => {
  it('flags more than 1% and 100 km apart; not otherwise; not if unreadable', () => {
    const j = job('2026-11-20', 84_250);
    expect(
      codes({ job: j, history: [], photo: photo({ ocrReading: 48_250 }), garage: lahore, now }),
    ).toEqual(['OCR_MISMATCH']);
    expect(
      codes({ job: j, history: [], photo: photo({ ocrReading: 84_900 }), garage: lahore, now }),
    ).toEqual([]); // 650 km < 1%
    expect(
      codes({
        job: job('2026-11-20', 5_000),
        history: [],
        photo: photo({ ocrReading: 5_090 }),
        garage: lahore,
        now,
      }),
    ).toEqual([]); // < 100 km
    expect(
      codes({ job: j, history: [], photo: photo({ ocrReading: null }), garage: lahore, now }),
    ).toEqual([]);
  });
});

describe('MANY_JOBS_SHORT_TIME', () => {
  it('flags a 4th job within 7 days, not 3, and not when spread out', () => {
    const three = [past('2026-11-20', 1), past('2026-11-22', 2), past('2026-11-24', 3)];
    expect(
      codes({ job: job('2026-11-26', 4), history: three, photo: photo(), garage: lahore, now }),
    ).toEqual(['MANY_JOBS_SHORT_TIME']);
    expect(
      codes({
        job: job('2026-11-26', 4),
        history: three.slice(1),
        photo: photo(),
        garage: lahore,
        now,
      }),
    ).toEqual([]);
    const spread = [past('2026-11-01', 1), past('2026-11-08', 2), past('2026-11-15', 3)];
    expect(
      codes({ job: job('2026-11-22', 4), history: spread, photo: photo(), garage: lahore, now }),
    ).toEqual([]);
  });
});

describe('FAR_FROM_GARAGE', () => {
  it('flags a photo more than 2 km away, ignoring poor GPS and missing locations', () => {
    const j = job('2026-11-20', 1000);
    const islamabad = { lat: 33.6938, lng: 73.0281 };
    expect(distanceKm(lahore, islamabad)).toBeGreaterThan(250);
    expect(codes({ job: j, history: [], photo: photo(islamabad), garage: lahore, now })).toEqual([
      'FAR_FROM_GARAGE',
    ]);
    expect(
      codes({
        job: j,
        history: [],
        photo: photo({ lat: 31.5615, lng: 74.339, gpsAccuracyM: 10 }),
        garage: lahore,
        now,
      }),
    ).toEqual([]);
    expect(
      codes({
        job: j,
        history: [],
        photo: photo({ ...islamabad, gpsAccuracyM: 2000 }),
        garage: lahore,
        now,
      }),
    ).toEqual([]);
    expect(
      codes({
        job: j,
        history: [],
        photo: photo(islamabad),
        garage: { lat: null, lng: null },
        now,
      }),
    ).toEqual([]);
  });
});
