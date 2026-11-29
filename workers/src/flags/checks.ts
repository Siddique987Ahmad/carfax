import type { FlagCode } from '@carfax/shared';
import { THRESHOLDS } from './thresholds';

/** A job of the car, as the mileage and frequency checks see it. */
export interface HistoryJob {
  id: string;
  serviceDate: string; // YYYY-MM-DD
  /** Breaks ties between jobs on the same day. */
  deviceCreatedAt: Date;
  odometerKm: number | null;
  odometerNotWorking: boolean;
}

export interface JobUnderCheck extends HistoryJob {
  syncedAt: Date;
}

export interface OdometerPhoto {
  uploaded: boolean;
  /** The photo worker has read the file (workers/03). Until then the photo counts as still arriving. */
  processed: boolean;
  /** The file isn't a readable JPEG (workers/03): it counts as no photo, straight away. */
  invalid: boolean;
  ocrReading: number | null;
  lat: number | null;
  lng: number | null;
  gpsAccuracyM: number | null;
}

/** Any photo of the job, as the photo worker left it (workers/03). */
export interface PhotoCapture {
  id: string;
  takenAt: Date;
  lat: number | null;
  lng: number | null;
  exifTakenAt: Date | null;
  exifLat: number | null;
  exifLng: number | null;
}

export interface CheckInput {
  job: JobUnderCheck;
  /** The car's other reliable jobs, every garage (not rejected, not excluded from reports). */
  history: HistoryJob[];
  photo: OdometerPhoto | null;
  /** All the job's photos, for the EXIF comparison. */
  photos?: PhotoCapture[];
  garage: { lat: number | null; lng: number | null };
  now: Date;
}

export interface CheckResult {
  flags: { code: FlagCode; details: Record<string, unknown> }[];
  /** No odometer photo yet, but still inside the grace period: decide later. */
  waitingForPhoto: boolean;
}

const before = (a: HistoryJob, b: HistoryJob) =>
  a.serviceDate < b.serviceDate ||
  (a.serviceDate === b.serviceDate && a.deviceCreatedAt < b.deviceCreatedAt);
const reading = (j: HistoryJob) => (j.odometerNotWorking ? null : j.odometerKm);

/**
 * MILEAGE_DROP: lower than an earlier job, or higher than a later one. A job can sync days late,
 * dated before jobs already on the server, so both sides are checked.
 */
export function mileageDrop(
  job: JobUnderCheck,
  history: HistoryJob[],
): CheckResult['flags'][number] | null {
  const km = reading(job);
  if (km === null) return null;
  for (const other of history) {
    const otherKm = reading(other);
    if (otherKm === null || other.id === job.id) continue;
    if (before(other, job) && otherKm > km) {
      return {
        code: 'MILEAGE_DROP',
        details: {
          thisKm: km,
          comparedJobId: other.id,
          comparedKm: otherKm,
          comparedIs: 'earlier',
        },
      };
    }
    if (before(job, other) && otherKm < km) {
      return {
        code: 'MILEAGE_DROP',
        details: { thisKm: km, comparedJobId: other.id, comparedKm: otherKm, comparedIs: 'later' },
      };
    }
  }
  return null;
}

/** OCR_MISMATCH: the photo's reading differs from the typed one by more than 1% and 100 km. */
export function ocrMismatch(
  job: JobUnderCheck,
  photo: OdometerPhoto | null,
): CheckResult['flags'][number] | null {
  const km = reading(job);
  if (km === null || photo?.ocrReading == null) return null; // no flag if the photo couldn't be read
  const diff = Math.abs(photo.ocrReading - km);
  if (diff > Math.max(km * THRESHOLDS.ocrMismatchFraction, THRESHOLDS.ocrMismatchMinKm)) {
    return { code: 'OCR_MISMATCH', details: { typedKm: km, photoKm: photo.ocrReading } };
  }
  return null;
}

const dayNumber = (isoDay: string) => Math.floor(Date.parse(`${isoDay}T00:00:00Z`) / 86_400_000);

/** MANY_JOBS_SHORT_TIME: more than 3 jobs for the car within any 7 days that include this job. */
export function manyJobs(
  job: JobUnderCheck,
  history: HistoryJob[],
): CheckResult['flags'][number] | null {
  const day = dayNumber(job.serviceDate);
  const days = [job, ...history.filter((h) => h.id !== job.id)].map((j) =>
    dayNumber(j.serviceDate),
  );
  const window = THRESHOLDS.manyJobsWindowDays;
  for (let start = day - (window - 1); start <= day; start++) {
    const count = days.filter((d) => d >= start && d < start + window).length;
    if (count > THRESHOLDS.manyJobsMax) {
      return { code: 'MANY_JOBS_SHORT_TIME', details: { jobsInWindow: count, windowDays: window } };
    }
  }
  return null;
}

/** Great-circle distance in km. */
export function distanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** FAR_FROM_GARAGE: the odometer photo was taken more than 2 km from the garage (accurate GPS only). */
export function farFromGarage(
  photo: OdometerPhoto | null,
  garage: CheckInput['garage'],
): CheckResult['flags'][number] | null {
  if (photo?.lat == null || photo.lng == null || garage.lat == null || garage.lng == null)
    return null;
  if (photo.gpsAccuracyM != null && photo.gpsAccuracyM > THRESHOLDS.gpsMaxAccuracyM) return null;
  const km = distanceKm({ lat: photo.lat, lng: photo.lng }, { lat: garage.lat, lng: garage.lng });
  if (km > THRESHOLDS.farFromGarageKm) {
    return { code: 'FAR_FROM_GARAGE', details: { distanceKm: Math.round(km * 10) / 10 } };
  }
  return null;
}

/**
 * PHOTO_METADATA_MISMATCH (workers/03): a photo's own EXIF time or GPS disagrees with what the app
 * recorded when it took it, which may mean an old or edited photo. Only compared when both sides
 * have the value; a photo without EXIF is not suspicious by itself.
 */
export function photoMetadataMismatch(photos: PhotoCapture[]): CheckResult['flags'][number] | null {
  const mismatches: Record<string, unknown>[] = [];
  for (const p of photos) {
    const problems: Record<string, unknown> = {};
    if (p.exifTakenAt) {
      const minutes = Math.abs(p.exifTakenAt.getTime() - p.takenAt.getTime()) / 60_000;
      if (minutes > THRESHOLDS.exifMaxTimeDiffMinutes)
        problems.timeDiffMinutes = Math.round(minutes);
    }
    if (p.exifLat != null && p.exifLng != null && p.lat != null && p.lng != null) {
      const km = distanceKm({ lat: p.exifLat, lng: p.exifLng }, { lat: p.lat, lng: p.lng });
      if (km > THRESHOLDS.exifMaxDistanceKm) problems.distanceKm = Math.round(km * 10) / 10;
    }
    if (Object.keys(problems).length) mismatches.push({ photoId: p.id, ...problems });
  }
  return mismatches.length
    ? { code: 'PHOTO_METADATA_MISMATCH', details: { photos: mismatches } }
    : null;
}

/** All checks for one job (workers/02, workers/03). Pure: everything it needs is passed in. */
export function checkJob(input: CheckInput): CheckResult {
  const { job, history, photo, garage, now } = input;
  const flags = [
    mileageDrop(job, history),
    ocrMismatch(job, photo),
    manyJobs(job, history),
    farFromGarage(photo, garage),
    photoMetadataMismatch(input.photos ?? []),
  ].filter((f): f is NonNullable<typeof f> => f !== null);

  // NO_PHOTO: an odometer photo is expected unless the odometer is marked not working.
  let waitingForPhoto = false;
  if (!job.odometerNotWorking && photo?.invalid) {
    flags.push({ code: 'NO_PHOTO', details: { reason: 'invalid_file' } });
  } else if (!job.odometerNotWorking && !(photo?.uploaded && photo.processed)) {
    // Not uploaded yet, or uploaded but not yet checked by the photo worker.
    const graceEnds = job.syncedAt.getTime() + THRESHOLDS.photoGraceHours * 3_600_000;
    if (now.getTime() < graceEnds) waitingForPhoto = true;
    else if (!photo?.uploaded)
      flags.push({ code: 'NO_PHOTO', details: { graceHours: THRESHOLDS.photoGraceHours } });
    // Uploaded but still unprocessed after 24 hours (photo worker down): judged on what is known.
  }
  return { flags, waitingForPhoto };
}
