import { ApiRequestError, type paths, type Schema, unwrap } from '@carfax/api-client';
import { identifierSearchKey } from '@carfax/shared';
import { api } from '@/lib/api';
import type { JobReview } from '@/lib/jobs';

export type CarSearchResult = Schema<'CarSearchDto'>['items'][number];
export type CarDetail = Schema<'CarDetailDto'>;
export type CarJob = CarDetail['jobs'][number];

/** Same as the API's minimum: shorter searches match too much. */
export const MIN_SEARCH = 3;
export const canSearch = (q: string) => identifierSearchKey(q).length >= MIN_SEARCH;

/** GET /v1/admin/cars?q= (admin/11). */
export const searchCars = (q: string) =>
  unwrap(api.GET('/v1/admin/cars', { params: { query: { q } } }));

/** GET /v1/admin/cars/:id (admin/11). */
export const fetchCar = (id: string) =>
  unwrap(api.GET('/v1/admin/cars/{id}', { params: { path: { id } } }));

/** "What the report would show": only the jobs the report builder includes. */
export const visibleJobs = (jobs: CarJob[], reportOnly: boolean) =>
  reportOnly ? jobs.filter((j) => j.inReport) : jobs;

/** The jobs as the mileage chart's timeline (admin/10's chart, no job highlighted). */
export const carTimeline = (jobs: CarJob[]): JobReview['carTimeline'] =>
  jobs.map((j) => ({
    jobId: j.id,
    serviceDate: j.serviceDate,
    odometerKm: j.odometerKm,
    status: j.status,
    garage: j.garage.name,
    isThisJob: false,
  }));

/** Why a job is or isn't in the report, in plain words. */
export function reportNote(j: CarJob): string {
  if (j.inReport) return 'In the report';
  if (j.excludedFromReports) return 'Excluded from reports';
  if (j.status === 'flagged') return 'Not in the report: waiting for review';
  if (j.status === 'rejected') return 'Not in the report: rejected';
  return 'Not in the report: not approved yet';
}

export type CarEdit = NonNullable<
  paths['/v1/admin/cars/{id}']['patch']['requestBody']
>['content']['application/json'];
export type JobEdit = NonNullable<
  paths['/v1/admin/jobs/{id}/fields']['patch']['requestBody']
>['content']['application/json'];
export type JobItemEdit = NonNullable<JobEdit['items']>[number];

/** PATCH /v1/admin/cars/:id (admin/12): a refused plate or chassis throws MERGE_INSTEAD. */
export const editCar = (id: string, body: CarEdit) =>
  unwrap(api.PATCH('/v1/admin/cars/{id}', { params: { path: { id } }, body }));

/** PATCH /v1/admin/jobs/:id/fields (admin/12). */
export const editJob = (id: string, body: JobEdit) =>
  unwrap(api.PATCH('/v1/admin/jobs/{id}/fields', { params: { path: { id } }, body }));

/** The other car's id when an edit was refused because that car has the plate or chassis. */
export function mergeInsteadCarId(error: unknown): string | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'MERGE_INSTEAD') return null;
  const id = (error.details as { carId?: unknown } | undefined)?.carId;
  return typeof id === 'string' ? id : null;
}

/** The car fields that differ from the car's current values, for the edit body. */
export function carChanges(
  car: Pick<CarDetail, 'make' | 'model' | 'year' | 'chassisNo'> & { regNo: string | null },
  form: { make: string; model: string; year: string; chassisNo: string; regNo: string },
): Omit<CarEdit, 'note'> {
  const text = (v: string) => (v.trim() === '' ? null : v.trim());
  const out: Omit<CarEdit, 'note'> = {};
  if (text(form.make) !== car.make) out.make = text(form.make);
  if (text(form.model) !== car.model) out.model = text(form.model);
  const year = form.year.trim() === '' ? null : Number(form.year);
  if (year !== car.year) out.year = year;
  const chassis = text(form.chassisNo);
  if ((chassis && identifierSearchKey(chassis)) !== car.chassisNo) out.chassisNo = chassis;
  if (form.regNo.trim() && identifierSearchKey(form.regNo) !== car.regNo)
    out.regNo = form.regNo.trim();
  return out;
}

const FIELD_LABELS: Record<string, string> = {
  make: 'Make',
  model: 'Model',
  year: 'Year',
  chassisNo: 'Chassis',
  regNo: 'Plate',
  odometerKm: 'Reading',
  serviceDate: 'Service date',
  items: 'Work',
  totalPkr: 'Total',
  status: 'Status',
};
export const fieldLabel = (key: string) => FIELD_LABELS[key] ?? key;

/** A before/after value in words: readings in km, work lines by type. */
export function describeValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return key === 'odometerKm' ? 'not working' : '—';
  if (key === 'odometerKm' && typeof value === 'number')
    return `${value.toLocaleString('en-PK')} km`;
  if (key === 'totalPkr' && typeof value === 'number') return `Rs ${value.toLocaleString('en-PK')}`;
  if (key === 'items' && Array.isArray(value))
    return value
      .map((i: { workType?: string }) => i.workType?.replace(/_/g, ' ') ?? '?')
      .join(', ');
  return String(value);
}

const ACTION_LABELS: Record<string, string> = {
  'car.edit': 'Car corrected',
  'job.correct': 'Job corrected',
  'job.approve': 'Job approved',
  'job.reject': 'Job rejected',
  'correction.approve': 'Garage request approved',
  'correction.reject': 'Garage request declined',
  'car.merge': 'Cars merged',
  'car.merge_undo': 'Merge undone',
  'car.not_duplicate': 'Marked not a duplicate',
};
export const actionLabel = (action: string) => ACTION_LABELS[action] ?? action;
