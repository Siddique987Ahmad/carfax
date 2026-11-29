/**
 * Flag thresholds (workers/02), in one place so they can be tuned after the pilot without touching
 * the rules.
 */
export const THRESHOLDS = {
  /** NO_PHOTO only after this long, since the photo upload may still be retrying. */
  photoGraceHours: 24,
  /** OCR_MISMATCH when the photo's reading differs from the typed one by more than both of these. */
  ocrMismatchFraction: 0.01,
  ocrMismatchMinKm: 100,
  /** MANY_JOBS_SHORT_TIME when more than this many jobs fall within the window. */
  manyJobsMax: 3,
  manyJobsWindowDays: 7,
  /** FAR_FROM_GARAGE beyond this distance; GPS less accurate than the second value is ignored. */
  farFromGarageKm: 2,
  gpsMaxAccuracyM: 500,
  /** PHOTO_METADATA_MISMATCH (workers/03) when the photo's own EXIF time or place differs this much from the app's. */
  exifMaxTimeDiffMinutes: 30,
  exifMaxDistanceKm: 1,
} as const;
