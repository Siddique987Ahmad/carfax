import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, GitMerge as Merge } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { useCan } from '@/auth/session';
import { HistoryLink } from '@/components/HistoryLink';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useUrlState } from '@/hooks/useUrlState';
import {
  type CarDetail,
  carTimeline,
  fetchCar,
  fieldLabel,
  reportNote,
  visibleJobs,
} from '@/lib/cars';
import { flagLabel, workTypeLabel } from '@/lib/jobs';
import { cn } from '@/lib/utils';
import { MileageChart } from '../jobs/MileageChart';
import { CarHistory } from './CarHistory';
import { EditCarDialog } from './EditCarDialog';
import { EditJobDialog } from './EditJobDialog';

/** "Changed by ops" next to corrected values (admin/12). */
function Edited({ fields }: { fields: string[] }) {
  if (fields.length === 0) return null;
  return (
    <span className="rounded bg-warning-50 px-1.5 py-0.5 text-xs font-medium text-warning-700">
      Changed by ops: {fields.map(fieldLabel).join(', ')}
    </span>
  );
}

/** Owner disputes on the car (admin/19): the open ones link to the dispute. */
function OwnerDisputes({ car }: { car: CarDetail }) {
  if (car.disputes.length === 0) return null;
  const open = car.disputes.filter((d) => d.status === 'open');
  return (
    <>
      {' · '}
      {open.length > 0 ? (
        <Link to={`/disputes/${open[0]!.id}`} className="font-medium text-warning-700 underline">
          {open.length} open owner dispute{open.length === 1 ? '' : 's'}
        </Link>
      ) : (
        `${car.disputes.length} owner dispute${car.disputes.length === 1 ? '' : 's'}, resolved`
      )}
    </>
  );
}

const date = (iso: string) => new Date(iso).toLocaleDateString('en-PK', { dateStyle: 'medium' });
const km = (n: number) => `${n.toLocaleString('en-PK')} km`;
const REASONS: Record<string, string> = {
  plate_moved: 'plate moved to another car',
  re_registered: 're-registered',
  correction: 'corrected',
};

function Plates({ car }: { car: CarDetail }) {
  return (
    <ul className="flex flex-col text-sm" aria-label="Plate history">
      {car.registrations.map((r) => (
        <li
          key={`${r.regNo}-${r.from}`}
          className="flex justify-between gap-2 border-b py-1 last:border-0"
        >
          <span>
            <bdi className="font-mono font-medium">{r.regNo}</bdi>
            {r.regYear && <span className="text-muted-foreground"> ({r.regYear})</span>}
            {r.fromMergedCar && <span className="text-muted-foreground"> · merged car</span>}
          </span>
          <span className="text-muted-foreground">
            {r.to
              ? `${date(r.from)} – ${date(r.to)}${r.endedReason ? `, ${REASONS[r.endedReason] ?? r.endedReason}` : ''}`
              : `Current, since ${date(r.from)}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A car's full record (admin/11): plates, every job including flagged and rejected ones, and a
 * "what the report would show" switch that keeps only the jobs the report builder includes.
 * No customer details, by design.
 */
export function CarDetailPage() {
  const { id = '' } = useParams();
  const [q, setQ] = useUrlState({ report: 0 });
  const reportOnly = q.report === 1;
  const can = useCan();
  const car = useQuery({ queryKey: ['admin-car', id], queryFn: () => fetchCar(id) });

  const back = (
    <Link to="/cars" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <ArrowLeft className="size-4" aria-hidden /> Cars
    </Link>
  );
  if (car.isPending) return <LoadingSkeleton rows={6} label="Loading car" />;
  if (car.isError)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorState error={car.error} onRetry={() => car.refetch()} />
      </div>
    );

  const c = car.data;
  const current = c.registrations.find((r) => !r.to && !r.fromMergedCar);
  const jobs = visibleJobs(c.jobs, reportOnly);
  const inReport = c.jobs.filter((j) => j.inReport).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        {back}
        <HistoryLink entity="car" id={id} />
      </div>
      <PageHeader
        title={`${current?.regNo ?? 'No plate'} · ${c.name ?? 'Unknown car'}${c.year ? ` ${c.year}` : ''}`}
        description={
          <>
            Chassis {c.chassisNo ? <bdi className="font-mono">{c.chassisNo}</bdi> : 'not recorded'}{' '}
            · {c.jobs.length} jobs, {inReport} in the report
            <OwnerDisputes car={c} /> <Edited fields={c.editedFields} />
          </>
        }
        actions={
          can('cars.edit') && !c.mergedInto ? (
            <div className="flex gap-2">
              <EditCarDialog car={c} regNo={current?.regNo ?? null} />
              <Button asChild variant="outline" size="sm">
                <Link to={`/cars/merge?keep=${c.id}`}>
                  <Merge aria-hidden /> Merge with…
                </Link>
              </Button>
            </div>
          ) : undefined
        }
      />
      {c.mergedInto && (
        <p role="status" className="rounded-md border border-warning-600 bg-warning-50 p-3 text-sm">
          This car was merged into{' '}
          <Link to={`/cars/${c.mergedInto.id}`} className="font-medium underline">
            {c.mergedInto.regNo ?? 'another car'}
          </Link>
          ; its report is built there. Only its own jobs are listed here.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Plates</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Plates car={c} />
            {c.mergedCars.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Merged into this car:{' '}
                {c.mergedCars.map((m, i) => (
                  <span key={m.id}>
                    {i > 0 && ', '}
                    <Link to={`/cars/${m.id}`} className="underline">
                      {m.regNo ?? m.chassisNo ?? 'car'}
                    </Link>
                  </span>
                ))}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Mileage</CardTitle>
          </CardHeader>
          <CardContent>
            <MileageChart timeline={carTimeline(jobs)} />
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Jobs</CardTitle>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={reportOnly}
              onChange={(e) => setQ({ report: e.target.checked ? 1 : 0 })}
              className="size-4"
            />
            What the report would show
          </label>
        </CardHeader>
        <CardContent>
          {jobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {reportOnly ? 'The report would have no records yet.' : 'No jobs yet.'}
            </p>
          ) : (
            <ol className="flex flex-col divide-y" aria-label="Jobs">
              {jobs.map((j) => (
                <li
                  key={j.id}
                  className={cn('flex flex-col gap-1 py-2', !j.inReport && 'text-muted-foreground')}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link
                      to={`/jobs/${j.id}`}
                      className="font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      {j.serviceDate} · {j.garage.name}, {j.garage.city}
                    </Link>
                    <span className="flex items-center gap-2">
                      <span className="tabular-nums">
                        {j.odometerKm === null ? 'odometer not working' : km(j.odometerKm)}
                      </span>
                      <StatusBadge status={j.status} />
                      {can('jobs.review') && j.status !== 'draft' && <EditJobDialog job={j} />}
                    </span>
                  </div>
                  <p className="text-sm">
                    {j.workTypes.map(workTypeLabel).join(', ') || 'No work listed'}
                    {j.regNo && (
                      <>
                        {' · plate '}
                        <bdi className="font-mono">{j.regNo}</bdi>
                      </>
                    )}
                    {j.carId !== c.id && ' · from a merged car'}
                  </p>
                  {j.openFlags.length > 0 && (
                    <p className="text-sm text-danger-700">
                      {j.openFlags.map(flagLabel).join(', ')}
                    </p>
                  )}
                  <p className="flex flex-wrap items-center gap-2 text-xs">
                    {reportNote(j)} <Edited fields={j.editedFields} />
                  </p>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>History</CardTitle>
        </CardHeader>
        <CardContent>
          <CarHistory car={c} />
        </CardContent>
      </Card>
    </div>
  );
}
