import exifReader from 'exif-reader';

export interface ExifCapture {
  takenAt: Date | null;
  lat: number | null;
  lng: number | null;
}

/** Phones in Pakistan that write no time zone into the photo are on Pakistan time (UTC+5, no DST). */
const DEFAULT_OFFSET_MINUTES = 5 * 60;

function offsetMinutes(offset: unknown): number {
  const m = typeof offset === 'string' ? /^([+-])(\d{2}):(\d{2})$/.exec(offset.trim()) : null;
  if (!m) return DEFAULT_OFFSET_MINUTES;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

function degrees(dms: unknown, ref: unknown, max: number): number | null {
  if (
    !Array.isArray(dms) ||
    dms.length !== 3 ||
    !dms.every((n) => typeof n === 'number' && Number.isFinite(n))
  )
    return null;
  const [d, m, s] = dms as [number, number, number];
  const value = (d + m / 60 + s / 3600) * (ref === 'S' || ref === 'W' ? -1 : 1);
  if (Math.abs(value) > max || (d === 0 && m === 0 && s === 0)) return null; // 0,0 means "no fix"
  return Math.round(value * 1e6) / 1e6;
}

/**
 * When and where the photo says it was taken, from its EXIF (workers/03). Only used to compare
 * with the app's own capture data: the database columns from the app stay the record. Anything
 * missing or unreadable is null, never an error.
 */
export function readExifCapture(exif: Buffer | undefined): ExifCapture {
  const none: ExifCapture = { takenAt: null, lat: null, lng: null };
  if (!exif?.length) return none;
  let tags: ReturnType<typeof exifReader>;
  try {
    tags = exifReader(exif);
  } catch {
    return none;
  }
  // exif-reader reads the photo's local wall-clock time as if it were UTC.
  const wallClock = tags.Photo?.DateTimeOriginal ?? tags.Image?.DateTime;
  const takenAt =
    wallClock instanceof Date && !Number.isNaN(wallClock.getTime())
      ? new Date(wallClock.getTime() - offsetMinutes(tags.Photo?.OffsetTimeOriginal) * 60_000)
      : null;
  const gps = tags.GPSInfo;
  const lat = degrees(gps?.GPSLatitude, gps?.GPSLatitudeRef, 90);
  const lng = degrees(gps?.GPSLongitude, gps?.GPSLongitudeRef, 180);
  return {
    takenAt,
    lat: lat !== null && lng !== null ? lat : null,
    lng: lat !== null && lng !== null ? lng : null,
  };
}
