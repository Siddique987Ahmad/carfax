# workers/03 — Photo processing

Status: done (Nov 28, 2026) · Phase: pre-pilot · Depends on: workers/01, api/07

## Goal
Uploaded photos get small versions for fast review screens, and copies shown to people don't carry hidden personal data, while the original stays as evidence.

## Decisions
- **Check the bytes are really a JPEG** (from api/07): the signed upload fixes the declared size and type, but can't inspect the content. If sharp can't read it as a JPEG, mark the photo invalid and raise `NO_PHOTO` for its job.
- **Keep the original untouched** in the private bucket, as evidence for disputes.
- **Make two versions with sharp:** a thumbnail (~300px) and a display version (~1280px), both with EXIF data removed.
- **GPS and time are stored in database columns** from the app's own capture data, not read back from EXIF. If the original has EXIF GPS/time that disagrees with what the app sent, flag it for review, since that may mean a tampered photo.
- **Admin screens load the display version;** the original is opened only on request.

### Decided while building (Nov 28, 2026)
- **Trigger:** the API's sync push queues `photos` / `process-photo { photoId }` (queue id: the photo id) when it first confirms a photo's file is in storage, for new and old jobs alike (`QueueService.enqueuePhotoProcessing`, best effort). A sweeper (`photo-sweep`, every minute) queues uploaded photos still unprocessed after 5 minutes.
- **The worker** (`workers/src/photos/process.ts`) reads the original, checks it with sharp, and writes `<photoId>.thumb.jpg` (long side 300 px) and `<photoId>.display.jpg` (1280 px) next to it in the photos bucket: turned upright from the EXIF orientation, never enlarged, mozjpeg quality 80, no metadata. The original is never rewritten. Then it queues the job's flag check (`<jobId>-processed-<photoId>`). Storage errors are thrown so the queue retries; an unreadable file is a result, not an error.
- **Columns on `job_photos`** (migration 0014): `processed_at`, `thumb_key`, `display_key`, `invalid_reason` (`not_jpeg` or `unreadable`), and `exif_taken_at`, `exif_lat`, `exif_lng`. Constraints: processed only after upload, and processed means either both versions or an invalid reason.
- **Invalid file:** for an odometer photo, `NO_PHOTO` is raised at once (details `{ reason: 'invalid_file' }`), without waiting for the 24-hour grace period. For before/after photos the row is only marked invalid. Links to an invalid photo are null.
- **The EXIF comparison is a flag rule** (`photoMetadataMismatch` in `workers/src/flags/checks.ts`, code `PHOTO_METADATA_MISMATCH` in `FLAG_CODES`), not a flag the photo worker writes itself, so the flag checks stay the only writer of automatic flags and can close it again. It flags a photo whose EXIF time is more than 30 minutes, or whose EXIF GPS is more than 1 km, from the app's own capture data (thresholds in `thresholds.ts`). A photo without EXIF is not suspicious by itself. An EXIF time without an offset is read as Pakistan time (UTC+5).
- **Changes to workers/02:** an uploaded photo the worker hasn't processed yet counts as still arriving during the grace period, so a job is approved only after its photo has been checked (no "approved, then flagged" a few seconds later). After 24 hours an unprocessed photo is judged as present, so a stalled photo worker can't flag every job. The API therefore no longer queues an immediate flag check on photo upload; processing queues it.
- **The garage's job detail** (`GET /v1/jobs/:id`, api/10) now links to the display version once it exists, and to the original until then.
- **sharp 0.35.5** (prebuilt binaries, no install script) works in the workers' Alpine image (checked in the built image). Added with `exif-reader` 2.0.3 and `@aws-sdk/client-s3` (same version as the API). The workers now need the API's `S3_*` photo settings.

## Scope
**In:**
- Job triggered when a photo row is created (api/07)
- Thumbnail and display versions saved next to the original
- EXIF comparison and a `PHOTO_METADATA_MISMATCH` flag
- Storage keys for the versions on `job_photos`

**Out (later items):**
- Reading the odometer from the photo. That happens on the phone (garage-app/11).

## Steps
1. Add sharp to workers.
2. Write the job: download, make versions, upload, save keys.
3. Compare EXIF data with the stored GPS and time.
4. Test with real phone photos from a few Android models.

## Files and folders touched
- `workers/src/photos/*`, `packages/db` (columns for version keys)

## Done when
- [x] Every new photo gets both versions within a minute (seconds through the queue in the tests; the sweeper catches lost entries)
- [x] The versions have no EXIF data
- [x] A photo with mismatched metadata is flagged

## Open questions
- **Real phone photos (step 4) are not tested yet:** the tests use generated JPEGs shaped like a phone's (EXIF time, offset, GPS, a 90° orientation tag). Check with real photos from a few Android models when the garage app's camera exists (garage-app/11), especially what EXIF the in-app camera writes. If it writes none, the EXIF check simply never fires.
