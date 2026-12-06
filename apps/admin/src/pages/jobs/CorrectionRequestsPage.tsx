import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useCan } from '@/auth/session';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useUrlState } from '@/hooks/useUrlState';
import {
  type CorrectionRequest,
  type CorrectionStatus,
  decideCorrection,
  describeProposal,
  fetchCorrectionRequests,
} from '@/lib/corrections';
import { waitingLabel, workTypeLabel } from '@/lib/jobs';
import { cn } from '@/lib/utils';

const TABS: { value: CorrectionStatus; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Declined' },
];
const km = (n: number | null) => (n === null ? 'not working' : `${n.toLocaleString('en-PK')} km`);

function RequestCard({ r }: { r: CorrectionRequest }) {
  const can = useCan();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['correction-requests'] });
  const decide = useMutation({
    mutationFn: (v: { decision: 'approve' | 'reject'; note?: string }) =>
      decideCorrection(r.id, v.decision, v.note),
    meta: { silent: true },
    onSuccess: async (result) => {
      toast.success(result.status === 'approved' ? 'Approved and applied' : 'Declined');
      await Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: ['admin-car'] })]);
    },
  });

  return (
    <li className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          {r.garage.name}, {r.garage.city}
          <span className="font-normal text-muted-foreground">
            {' '}
            · {r.requestedBy ?? 'Staff'} · {waitingLabel(r.createdAt)}
          </span>
        </p>
        <Link to={`/cars/${r.job.carId}`} className="text-sm underline">
          {r.job.regNo ?? 'Car'} · job of {r.job.serviceDate}
        </Link>
      </div>
      <blockquote className="border-s-2 ps-3 text-sm">“{r.message}”</blockquote>
      <dl className="grid gap-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">Now</dt>
          <dd>
            {km(r.job.odometerKm)} · {r.job.workTypes.map(workTypeLabel).join(', ') || 'no work'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Asked for</dt>
          <dd className="font-medium">{describeProposal(r.proposed)}</dd>
        </div>
      </dl>
      {r.status === 'open' ? (
        can('jobs.review') && (
          <div className="flex flex-wrap gap-2">
            <ConfirmDialog
              trigger={<Button size="sm">Approve</Button>}
              title="Apply the garage’s correction?"
              description="The proposed values replace the job’s, with the garage’s message as the note. The car’s checks run again."
              confirmLabel="Approve"
              onConfirm={() => decide.mutateAsync({ decision: 'approve' })}
            />
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="outline">
                  Decline
                </Button>
              }
              title="Decline this request?"
              description="The job stays as it is. The garage sees your reason."
              confirmLabel="Decline"
              destructive
              requireReason={{ label: 'Why? The garage will see this.' }}
              onConfirm={(note) => decide.mutateAsync({ decision: 'reject', note })}
            />
          </div>
        )
      ) : (
        <p className="text-sm text-muted-foreground">
          {r.status === 'approved' ? 'Approved' : 'Declined'} by {r.decidedBy ?? 'the team'}
          {r.decisionNote && `: “${r.decisionNote}”`}
        </p>
      )}
    </li>
  );
}

/**
 * Corrections garages asked for (api/08b), next to the flagged-jobs queue (admin/12). Approving
 * applies the proposed values through the audited job edit; declining needs a reason.
 */
export function CorrectionRequestsPage() {
  const [q, setQ] = useUrlState({ status: 'open', page: 1 });
  const status = q.status as CorrectionStatus;
  const list = useQuery({
    queryKey: ['correction-requests', status, q.page],
    queryFn: () => fetchCorrectionRequests(status, q.page),
    meta: { silent: true },
  });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Correction requests"
        description="Garages asking to fix a mistake in a submitted job. Oldest first."
      />
      <nav aria-label="Status" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            aria-current={status === tab.value ? 'page' : undefined}
            onClick={() => setQ({ status: tab.value, page: 1 })}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap',
              status === tab.value
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground',
            )}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      {list.isPending ? (
        <LoadingSkeleton rows={3} label="Loading requests" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title={status === 'open' ? 'Nothing waiting' : 'None yet'} />
      ) : (
        <>
          <ul className="flex flex-col gap-3" aria-label="Correction requests">
            {list.data.items.map((r) => (
              <RequestCard key={r.id} r={r} />
            ))}
          </ul>
          {list.data.total > 25 && (
            <div className="flex items-center gap-2 text-sm">
              <Button
                variant="outline"
                size="sm"
                disabled={q.page <= 1}
                onClick={() => setQ({ page: q.page - 1 })}
              >
                Previous
              </Button>
              Page {q.page} of {Math.ceil(list.data.total / 25)}
              <Button
                variant="outline"
                size="sm"
                disabled={q.page * 25 >= list.data.total}
                onClick={() => setQ({ page: q.page + 1 })}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
