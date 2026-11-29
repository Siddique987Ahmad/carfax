import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { checkJob, photoMetadataMismatch, type PhotoCapture } from '../src/flags/checks';
import { readExifCapture } from '../src/photos/exif';
import { phoneJpeg } from './fixtures';

const exifOf = async (jpeg: Buffer) => readExifCapture((await sharp(jpeg).metadata()).exif);
const takenAt = new Date('2026-11-20T10:04:05Z');

describe('reading EXIF', () => {
  it('reads the time with its offset, and GPS', async () => {
    const exif = await exifOf(await phoneJpeg({ takenAt, lat: 31.5611, lng: 74.3378 }));
    expect(exif.takenAt).toEqual(takenAt);
    expect(exif.lat).toBeCloseTo(31.5611, 4);
    expect(exif.lng).toBeCloseTo(74.3378, 4);
  });

  it('a time without an offset is Pakistan time; another offset is respected', async () => {
    expect((await exifOf(await phoneJpeg({ takenAt, offset: null }))).takenAt).toEqual(takenAt);
    // Written as Pakistan wall-clock time but labelled UTC: read 5 hours later.
    const utcLabelled = await exifOf(await phoneJpeg({ takenAt, offset: '+00:00' }));
    expect(utcLabelled.takenAt).toEqual(new Date(takenAt.getTime() + 5 * 3_600_000));
  });

  it('south and west are negative; missing or broken EXIF gives nulls, not errors', async () => {
    const sw = await exifOf(await phoneJpeg({ lat: -33.8688, lng: -70.6693 }));
    expect(sw.lat).toBeCloseTo(-33.8688, 4);
    expect(sw.lng).toBeCloseTo(-70.6693, 4);
    expect(await exifOf(await phoneJpeg({ lat: 0, lng: 0 }))).toMatchObject({
      lat: null,
      lng: null,
    });
    expect(readExifCapture(undefined)).toEqual({ takenAt: null, lat: null, lng: null });
    expect(readExifCapture(Buffer.from('not exif at all'))).toEqual({
      takenAt: null,
      lat: null,
      lng: null,
    });
  });
});

describe('PHOTO_METADATA_MISMATCH', () => {
  const app = { id: 'p1', takenAt, lat: 31.5609, lng: 74.3378 };
  const capture = (exif: Partial<PhotoCapture>): PhotoCapture => ({
    ...app,
    exifTakenAt: null,
    exifLat: null,
    exifLng: null,
    ...exif,
  });

  it('flags an EXIF time or place far from what the app recorded', () => {
    const old = capture({ exifTakenAt: new Date(takenAt.getTime() - 3 * 86_400_000) });
    expect(photoMetadataMismatch([old])).toEqual({
      code: 'PHOTO_METADATA_MISMATCH',
      details: { photos: [{ photoId: 'p1', timeDiffMinutes: 4320 }] },
    });
    const elsewhere = capture({ exifLat: 31.6, exifLng: 74.3378 }); // ~4 km north
    expect(photoMetadataMismatch([elsewhere])?.details).toEqual({
      photos: [{ photoId: 'p1', distanceKm: 4.3 }],
    });
  });

  it('accepts small differences and photos without EXIF', () => {
    expect(
      photoMetadataMismatch([
        capture({
          exifTakenAt: new Date(takenAt.getTime() + 10 * 60_000),
          exifLat: 31.562,
          exifLng: 74.339,
        }),
      ]),
    ).toBeNull();
    expect(photoMetadataMismatch([capture({})])).toBeNull();
    expect(
      photoMetadataMismatch([
        { ...capture({ exifLat: 33.69, exifLng: 73.03 }), lat: null, lng: null },
      ]),
    ).toBeNull();
  });
});

describe('an invalid odometer photo', () => {
  it('counts as no photo straight away, without waiting for the grace period', () => {
    const job = {
      id: 'j1',
      serviceDate: '2026-11-20',
      deviceCreatedAt: takenAt,
      odometerKm: 1000,
      odometerNotWorking: false,
      syncedAt: new Date(),
    };
    const photo = {
      uploaded: true,
      processed: true,
      invalid: true,
      ocrReading: null,
      lat: null,
      lng: null,
      gpsAccuracyM: null,
    };
    expect(
      checkJob({ job, history: [], photo, garage: { lat: null, lng: null }, now: new Date() }),
    ).toEqual({
      flags: [{ code: 'NO_PHOTO', details: { reason: 'invalid_file' } }],
      waitingForPhoto: false,
    });
  });
});
