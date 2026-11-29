import sharp from 'sharp';

/** EXIF wall-clock time as a phone in Pakistan writes it ("YYYY:MM:DD HH:MM:SS", UTC+5). */
export function pakistanExifTime(date: Date): string {
  const local = new Date(date.getTime() + 5 * 3_600_000).toISOString(); // 2026-11-20T15:04:05.000Z
  return `${local.slice(0, 10).replaceAll('-', ':')} ${local.slice(11, 19)}`;
}

const dms = (value: number) => {
  const abs = Math.abs(value);
  const d = Math.floor(abs);
  const m = Math.floor((abs - d) * 60);
  const s = Math.round(((abs - d) * 60 - m) * 60 * 100);
  return `${d}/1 ${m}/1 ${s}/100`;
};

/**
 * A JPEG like a phone camera's: landscape pixels with an "rotate 90°" orientation tag, and EXIF
 * time and GPS (omitted when not given).
 */
export async function phoneJpeg(
  opts: {
    width?: number;
    height?: number;
    takenAt?: Date;
    offset?: string | null;
    lat?: number;
    lng?: number;
  } = {},
) {
  const exif: Record<string, Record<string, string>> = {
    IFD0: { Make: 'samsung', Model: 'SM-A155F' },
  };
  if (opts.takenAt) {
    exif.IFD2 = { DateTimeOriginal: pakistanExifTime(opts.takenAt) };
    if (opts.offset !== null) exif.IFD2.OffsetTimeOriginal = opts.offset ?? '+05:00';
  }
  if (opts.lat !== undefined && opts.lng !== undefined) {
    exif.IFD3 = {
      GPSLatitudeRef: opts.lat < 0 ? 'S' : 'N',
      GPSLatitude: dms(opts.lat),
      GPSLongitudeRef: opts.lng < 0 ? 'W' : 'E',
      GPSLongitude: dms(opts.lng),
    };
  }
  return sharp({
    create: {
      width: opts.width ?? 2000,
      height: opts.height ?? 1500,
      channels: 3,
      background: '#6a7b8c',
    },
  })
    .jpeg({ quality: 85 })
    .withExif(exif)
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

export const pngBytes = () =>
  sharp({ create: { width: 50, height: 50, channels: 3, background: '#000' } })
    .png()
    .toBuffer();
