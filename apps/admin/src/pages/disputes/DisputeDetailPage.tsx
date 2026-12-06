import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { useCan } from '@/auth/session';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchCar } from '@/lib/cars';
import { CORRECTION_LABEL, type Dispute, fetchDispute, resolveDispute } from '@/lib/disputes';
import { workTypeLabel } from '@/lib/jobs';
import { EditCarDialog } from '../cars/EditCarDialog';
import { EditJobDialog } from '../cars/EditJobDialog';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });
const km = (n: number | null) =>
  n === null ? 'odometer not working' : `${n.toLocaleString('en-PK')} km`;

function Resolve({ dispute, onDone }: { dispute: Dispute; onDone: () => Promise<unknown> }) {
  const fixed = dispute.corrections.length > 0;
  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmDialog
        trigger={
          <Button size="sm" disabled={!fixed}>
            Mark fixed
          </Button>
        }
        title="Mark the dispute fixed?"
        description={`Links ${dispute.corrections.length} correction${dispute.corrections.length === 1 ? '' : 's'} to the dispute. The owner is sent your note by WhatsApp or SMS.`}
        confirmLabel="Mark fixed"
        requireReason={{ label: 'Note to the owner' }}
        onConfirm={async (note) => {
          await resolveDispute(dispute.id, 'fixed', note!);
          toast.success('Fixed; the owner is being told');
          await onDone();
        }}
      />
      <ConfirmDialog
        trigger={
          <Button size="sm" variant="outline">
            Reject
          </Button>
        }
        title="Reject the dispute?"
        description="The record stays as it is. The owner is sent your reason by WhatsApp or SMS."
        confirmLabel="Reject"
        destructive
        requireReason={{ label: 'Reason, sent to the owner' }}
        onConfirm={async (note) => {
          await resolveDispute(dispute.id, 'rejected', note!);
          toast.success('Rejected; the owner is being told');
          await onDone();
        }}
      />
    </div>
  );
}

/**
 * One owner dispute (admin/19) beside the job and car it's about. To fix: edit the job or car
 * here (the admin/12 dialogs), then "Mark fixed", which links the edits. Or reject with a reason.
 */
export function DisputeDetailPage() {
  const { id = '' } = useParams();
  const can = useCan();
  const queryClient = useQueryClient();
  // Under 'admin-car', so the edit dialogs' refresh also reloads the corrections listed here.
  const dispute = useQuery({
    queryKey: ['admin-car', 'dispute', id],
    queryFn: () => fetchDispute(id),
  });
  const carId = dispute.data?.carId;
  const car = useQuery({
    queryKey: ['admin-car', carId],
    queryFn: () => fetchCar(carId!),
    enabled: !!carId,
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-car'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-disputes'] }),
    ]);

  const back = (
    <Link to="/disputes" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <ArrowLeft className="size-4" aria-hidden /> Disputes
    </Link>
  );
  if (dispute.isPending) return <LoadingSkeleton rows={5} label="Loading dispute" />;
  if (dispute.isError)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorState error={dispute.error} onRetry={() => dispute.refetch()} />
      </div>
    );
  const d = dispute.data;
  const c = car.data;
  const job = c?.jobs.find((j) => j.id === d.jobId);
  const regNo = c?.registrations.find((r) => !r.to && !r.fromMergedCar)?.regNo ?? null;
  const open = d.status === 'open';

  return (
    <div className="flex flex-col gap-4">
      {back}
      <PageHeader
        title={`Dispute on ${regNo ?? 'a car'}`}
        description={
          <>
            <StatusBadge status={d.status} /> Filed {when(d.createdAt)} by{' '}
            {d.owner.name ?? 'the owner'} (<bdi>{d.owner.phone}</bdi>)
          </>
        }
        actions={open ? <Resolve dispute={d} onDone={refresh} /> : undefined}
      />
      <blockquote className="rounded-md border-s-4 bg-muted/40 p-3 text-sm">
        “{d.message}”
      </blockquote>
      {d.resolution && (
        <p role="status" className="rounded-md border p-3 text-sm">
          {d.status === 'fixed' ? 'Fixed' : 'Rejected'} {when(d.resolution.at)}
          {d.resolution.by && ` by ${d.resolution.by}`}: {d.resolution.note}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle>{d.jobId ? 'The disputed visit' : 'The car'}</CardTitle>
            {open && c && (
              <span className="flex gap-2">
                {job && can('jobs.review') && <EditJobDialog job={job} />}
                {can('cars.edit') && <EditCarDialog car={c} regNo={regNo} />}
              </span>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-sm">
            {!c ? (
              <LoadingSkeleton rows={2} label="Loading car" />
            ) : (
              <>
                <Link to={`/cars/${c.id}`} className="font-medium underline">
                  {regNo ?? 'No plate'} · {c.name ?? 'Unknown car'}
                  {c.year && ` ${c.year}`}
                </Link>
                {job && (
                  <>
                    <p>
                      <Link to={`/jobs/${job.id}`} className="underline">
                        {job.serviceDate} · {job.garage.name}, {job.garage.city}
                      </Link>{' '}
                      <StatusBadge status={job.status} />
                    </p>
                    <p>
                      {km(job.odometerKm)} ·{' '}
                      {job.workTypes.map(workTypeLabel).join(', ') || 'no work listed'}
                    </p>
                    <p className="text-muted-foreground">
                      {open ? 'Shown as “under review” in reports while open.' : null}
                    </p>
                  </>
                )}
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Corrections since it was filed</CardTitle>
          </CardHeader>
          <CardContent>
            {d.corrections.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                None yet. To fix it, edit the job or the car, then mark the dispute fixed.
              </p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm" aria-label="Corrections">
                {d.corrections.map((x) => (
                  <li key={x.auditId}>
                    <span className="font-medium">{CORRECTION_LABEL[x.action]}</span>
                    <span className="block text-xs text-muted-foreground">
                      {when(x.at)}
                      {x.by && ` · ${x.by}`}
                      {x.note && ` · ${x.note}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {d.messages.length > 0 && (
              <p className="mt-3 text-xs text-muted-foreground">
                Owner told:{' '}
                {d.messages
                  .map((m) => `${m.status}${m.channel ? ` (${m.channel})` : ''}`)
                  .join(', ')}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
