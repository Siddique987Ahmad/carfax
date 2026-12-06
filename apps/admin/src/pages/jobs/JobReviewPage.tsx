import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { useCan } from '@/auth/session';
import { HistoryLink } from '@/components/HistoryLink';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { canDecide, fetchJobReview, type JobReview, workTypeLabel } from '@/lib/jobs';
import { cn } from '@/lib/utils';
import { DecisionBar } from './DecisionBar';
import { MileageChart } from './MileageChart';
import { PhotoViewer } from './PhotoViewer';

const km = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('en-PK')} km`);
const rs = (n: number | null) => (n === null ? '—' : `Rs ${n.toLocaleString('en-PK')}`);
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });

function Readings({ job }: { job: JobReview }) {
  const photo = job.photos.find((p) => p.kind === 'odometer');
  const read = photo?.ocrReading ?? null;
  const differ = read !== null && job.odometerKm !== null && read !== job.odometerKm;
  return (
    <dl className="grid grid-cols-2 gap-2 text-center">
      <div className="rounded-md border p-3">
        <dt className="text-xs text-muted-foreground">Typed by the garage</dt>
        <dd className={cn('text-xl font-bold tabular-nums', differ && 'text-danger-700')}>
          {job.odometerNotWorking ? 'Not working' : km(job.odometerKm)}
        </dd>
      </div>
      <div className="rounded-md border p-3">
        <dt className="text-xs text-muted-foreground">Read from the photo</dt>
        <dd className={cn('text-xl font-bold tabular-nums', differ && 'text-danger-700')}>
          {km(read)}
        </dd>
      </div>
    </dl>
  );
}

/**
 * Review one job (admin/10): the flags, the evidence side by side (odometer photo, typed and
 * photo readings, the car's mileage timeline), the work, and the decision bar.
 */
export function JobReviewPage() {
  const { id = '' } = useParams();
  const can = useCan();
  const query = useQuery({
    queryKey: ['admin-job', id],
    queryFn: () => fetchJobReview(id),
    // Photo links expire after 5 minutes.
    refetchInterval: 4 * 60_000,
    meta: { silent: true },
  });
  const back = (
    <Link
      to="/jobs/flagged"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden /> Flagged jobs
    </Link>
  );
  if (query.isPending)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <LoadingSkeleton rows={6} />
      </div>
    );
  if (query.error)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  const job = query.data;
  const odometer = job.photos.filter((p) => p.kind === 'odometer');
  const others = job.photos.filter((p) => p.kind !== 'odometer');
  const openFlags = job.flags.filter((f) => !f.resolvedAt);
  const deciding = can('jobs.review') && canDecide(job.status);

  return (
    <div className={cn('flex flex-col gap-4', deciding && 'pb-64 md:pb-0')}>
      <div className="flex items-center justify-between gap-2">
        {back}
        <HistoryLink entity="job" id={id} />
      </div>
      <PageHeader
        title={`${job.regNo ?? 'No plate'} · ${[job.car.name, job.car.year].filter(Boolean).join(' ') || 'Car'}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge status={job.status} />
            <Link to={`/garages/${job.garage.id}`} className="underline">
              {job.garage.name}
            </Link>
            , {job.garage.city} · service {job.serviceDate} · logged {when(job.loggedAt)}
            {job.createdBy && <> by {job.createdBy}</>}
          </span>
        }
      />

      {openFlags.length > 0 && (
        <Card className="border-warning-700/40">
          <CardHeader>
            <CardTitle>Why it was flagged</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2 text-sm">
              {openFlags.map((f) => (
                <li key={f.id}>
                  <p className="font-medium">{f.description}</p>
                  {f.details && (
                    <p className="text-xs text-muted-foreground">
                      {Object.entries(f.details)
                        .map(
                          ([k, v]) =>
                            `${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${typeof v === 'number' ? v.toLocaleString('en-PK') : String(v)}`,
                        )
                        .join(' · ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Odometer</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Readings job={job} />
            {odometer.length === 0 ? (
              <p className="text-sm text-muted-foreground">No odometer photo.</p>
            ) : (
              odometer.map((p) => (
                <div key={p.id} className="flex flex-col gap-1">
                  <PhotoViewer jobId={job.id} photo={p} />
                  <p className="text-xs text-muted-foreground">
                    Taken {when(p.takenAt)}
                    {p.distanceFromGarageKm !== null && (
                      <> · {p.distanceFromGarageKm} km from the garage</>
                    )}
                    {p.exifTakenAt && <> · the file says {when(p.exifTakenAt)}</>}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>The car’s mileage</CardTitle>
          </CardHeader>
          <CardContent>
            <MileageChart timeline={job.carTimeline} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Work</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <ul className="flex flex-col divide-y">
              {job.items.map((i) => (
                <li key={i.id} className="flex justify-between gap-2 py-1.5">
                  <span>
                    {workTypeLabel(i.workType)}
                    {i.partName && <span className="text-muted-foreground"> · {i.partName}</span>}
                  </span>
                  <span className="tabular-nums">
                    {rs((i.partPricePkr ?? 0) + (i.labourPricePkr ?? 0) || null)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="flex justify-between font-semibold">
              <span>Bill</span> <span>{rs(job.totalPkr)}</span>
            </p>
            {job.notes && <p className="text-muted-foreground">“{job.notes}”</p>}
            {others.length > 0 && (
              <div className="grid grid-cols-2 gap-2 pt-2">
                {others.map((p) => (
                  <PhotoViewer key={p.id} jobId={job.id} photo={p} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Decisions</CardTitle>
          </CardHeader>
          <CardContent>
            {job.decisions.length === 0 ? (
              <p className="text-sm text-muted-foreground">Not reviewed yet.</p>
            ) : (
              <ol className="flex flex-col gap-2 text-sm">
                {job.decisions.map((d) => (
                  <li key={`${d.action}-${d.at}`}>
                    <p>
                      <span className="font-medium">
                        {d.action.replace(/^\w+\./, '').replace(/_/g, ' ')}
                      </span>
                      <span className="text-muted-foreground">
                        {' '}
                        · {when(d.at)}
                        {d.by && <> · {d.by}</>}
                      </span>
                    </p>
                    {d.note && <p className="text-muted-foreground">{d.note}</p>}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      {deciding && <DecisionBar key={job.id} job={job} />}
    </div>
  );
}
