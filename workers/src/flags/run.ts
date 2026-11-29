import { type Db, schema, withSystem } from '@carfax/db';
import { FLAG_CODES, type FlagCode } from '@carfax/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { checkJob } from './checks';
import { THRESHOLDS } from './thresholds';

const { jobs, jobPhotos, jobFlags, garages } = schema;

export type CheckOutcome =
  | { status: 'approved' | 'flagged'; flags: FlagCode[] }
  /** Still inside the photo grace period with nothing wrong yet: re-check when it ends. */
  | { status: 'waiting'; recheckAt: Date }
  /** Rejected, or reviewed by a person: their decision stands. */
  | { status: 'skipped'; reason: 'not_found' | 'rejected' | 'reviewed' };

/**
 * Runs the checks on one job and records the result, in one transaction (workers/02):
 * - adds an open flag for each failed check (one per code), and closes, as the system, open
 *   automatic flags whose check now passes (e.g. the photo arrived, or ops corrected a reading);
 * - sets the job `flagged` if any flag is open, `approved` if none and nothing is pending.
 * Safe to run any number of times. Jobs that are rejected, or whose flags a person resolved
 * (admin/10), are left alone so the checks never override ops.
 */
export async function checkAndRecord(
  db: Db,
  jobId: string,
  now = new Date(),
): Promise<CheckOutcome> {
  return withSystem(db, async (tx) => {
    // Lock the job, so a check-car and a check-job on the same job can't interleave.
    const [job] = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for('update');
    if (!job) return { status: 'skipped', reason: 'not_found' };
    if (job.status === 'rejected') return { status: 'skipped', reason: 'rejected' };
    const [reviewed] = await tx
      .select({ id: jobFlags.id })
      .from(jobFlags)
      .where(and(eq(jobFlags.jobId, jobId), isNotNull(jobFlags.resolvedBy)))
      .limit(1);
    if (reviewed) return { status: 'skipped', reason: 'reviewed' };

    // The car's other jobs, from every garage, that a report could show.
    const history = await tx
      .select({
        id: jobs.id,
        serviceDate: jobs.serviceDate,
        deviceCreatedAt: jobs.deviceCreatedAt,
        odometerKm: jobs.odometerKm,
        odometerNotWorking: jobs.odometerNotWorking,
      })
      .from(jobs)
      .where(
        and(
          eq(jobs.carId, job.carId),
          ne(jobs.id, job.id),
          ne(jobs.status, 'rejected'),
          eq(jobs.excludedFromReports, false),
        ),
      )
      .orderBy(asc(jobs.serviceDate), asc(jobs.deviceCreatedAt));

    const photos = await tx
      .select()
      .from(jobPhotos)
      .where(and(eq(jobPhotos.jobId, job.id), isNull(jobPhotos.deletedAt)))
      .orderBy(desc(jobPhotos.takenAt));
    // The odometer photo: a checked, usable one if there is one, else one still being checked, else
    // one still uploading, else an invalid one (newest first within each).
    const rank = (p: (typeof photos)[number]) =>
      p.invalidReason ? 3 : p.processedAt ? 0 : p.uploadedAt ? 1 : 2;
    const photo = photos.filter((p) => p.kind === 'odometer').sort((a, b) => rank(a) - rank(b))[0];
    const [garage] = await tx
      .select({ lat: garages.lat, lng: garages.lng })
      .from(garages)
      .where(eq(garages.id, job.garageId));

    const result = checkJob({
      job,
      history,
      photo: photo
        ? {
            uploaded: photo.uploadedAt !== null,
            processed: photo.processedAt !== null,
            invalid: photo.invalidReason !== null,
            ocrReading: photo.ocrReading,
            lat: photo.lat,
            lng: photo.lng,
            gpsAccuracyM: photo.gpsAccuracyM,
          }
        : null,
      photos: photos
        .filter((p) => p.processedAt && !p.invalidReason)
        .map((p) => ({
          id: p.id,
          takenAt: p.takenAt,
          lat: p.lat,
          lng: p.lng,
          exifTakenAt: p.exifTakenAt,
          exifLat: p.exifLat,
          exifLng: p.exifLng,
        })),
      garage: garage ?? { lat: null, lng: null },
      now,
    });

    // Flags: add the new ones, close the automatic ones that no longer apply.
    const open = await tx
      .select({ id: jobFlags.id, code: jobFlags.code })
      .from(jobFlags)
      .where(and(eq(jobFlags.jobId, job.id), isNull(jobFlags.resolvedAt)));
    const found = new Set(result.flags.map((f) => f.code));
    const cleared = open.filter(
      (f) => (FLAG_CODES as readonly string[]).includes(f.code) && !found.has(f.code as FlagCode),
    );
    if (cleared.length) {
      await tx
        .update(jobFlags)
        .set({ resolvedAt: now })
        .where(
          inArray(
            jobFlags.id,
            cleared.map((f) => f.id),
          ),
        );
    }
    const added = result.flags.filter((f) => !open.some((o) => o.code === f.code));
    if (added.length) {
      await tx
        .insert(jobFlags)
        .values(added.map((f) => ({ jobId: job.id, code: f.code, details: f.details })))
        .onConflictDoNothing();
    }
    const stillOpen = open.length - cleared.length + added.length;

    let status: 'approved' | 'flagged' | 'waiting';
    if (stillOpen > 0) status = 'flagged';
    else if (result.waitingForPhoto && job.status === 'submitted') status = 'waiting';
    else status = 'approved';
    const newStatus = status === 'waiting' ? 'submitted' : status;
    if (newStatus !== job.status)
      await tx.update(jobs).set({ status: newStatus }).where(eq(jobs.id, job.id));

    if (status === 'waiting') {
      return {
        status,
        recheckAt: new Date(job.syncedAt.getTime() + THRESHOLDS.photoGraceHours * 3_600_000),
      };
    }
    return { status, flags: [...found] };
  });
}

/**
 * Jobs the sweeper should check: still `submitted` 5 minutes after syncing (their queue entry was
 * lost, e.g. Redis was down during the sync), except those rightly waiting for their photo.
 */
export async function jobsToSweep(db: Db, limit = 500): Promise<string[]> {
  return withSystem(db, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      select j.id from jobs j
      where j.status = 'submitted'
        and j.synced_at < now() - interval '5 minutes'
        and (
          j.odometer_not_working
          or j.synced_at < now() - make_interval(hours => ${THRESHOLDS.photoGraceHours}::int)
          or exists (select 1 from job_photos p where p.job_id = j.id and p.kind = 'odometer'
                     and p.processed_at is not null and p.deleted_at is null)
        )
      order by j.synced_at
      limit ${limit}::int`);
    return rows.rows.map((r) => r.id);
  });
}

/** The car's jobs, oldest first, for re-checking a whole car after an edit or merge. */
export async function carJobIds(db: Db, carId: string): Promise<string[]> {
  return withSystem(db, async (tx) =>
    (
      await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(eq(jobs.carId, carId))
        .orderBy(asc(jobs.serviceDate), asc(jobs.deviceCreatedAt))
    ).map((r) => r.id),
  );
}
