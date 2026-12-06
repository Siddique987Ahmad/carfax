import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useUrlState } from '@/hooks/useUrlState';
import { DISPUTE_TABS, fetchDisputes } from '@/lib/disputes';
import { waitingLabel } from '@/lib/jobs';
import { cn } from '@/lib/utils';
import type { DisputeStatus } from '@carfax/shared';

/** Car owners' disputes (admin/19): open ones oldest first, like flagged jobs. */
export function DisputesPage() {
  const [q, setQ] = useUrlState({ status: 'open', page: 1 });
  const status = q.status as DisputeStatus;
  const disputes = useQuery({
    queryKey: ['admin-disputes', status, q.page],
    queryFn: () => fetchDisputes(status, q.page),
  });
  const pages = disputes.data ? Math.max(1, Math.ceil(disputes.data.total / 25)) : 1;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Owner disputes"
        description="Car owners reporting a wrong entry. While open, the job shows as “under review” in reports."
      />
      <div role="tablist" aria-label="Status" className="flex gap-1">
        {DISPUTE_TABS.map((tab) => (
          <button
            key={tab.value}
            role="tab"
            type="button"
            aria-selected={status === tab.value}
            onClick={() => setQ({ status: tab.value, page: 1 })}
            className={cn(
              'rounded-md px-3 py-1 text-sm',
              status === tab.value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {disputes.isPending ? (
        <LoadingSkeleton rows={4} label="Loading disputes" />
      ) : disputes.isError ? (
        <ErrorState error={disputes.error} onRetry={() => disputes.refetch()} />
      ) : disputes.data.items.length === 0 ? (
        <EmptyState
          title={status === 'open' ? 'No open disputes' : 'None yet'}
          description={status === 'open' ? 'Disputes from car owners show up here.' : undefined}
        />
      ) : (
        <>
          <ul className="flex flex-col divide-y rounded-md border" aria-label="Disputes">
            {disputes.data.items.map((d) => (
              <li key={d.id}>
                <Link
                  to={`/disputes/${d.id}`}
                  className="flex flex-col gap-1 p-3 hover:bg-muted/50"
                >
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">
                      <bdi className="font-mono">{d.car.regNo ?? 'No plate'}</bdi> ·{' '}
                      {d.car.name ?? 'Unknown car'}
                      {d.job && (
                        <span className="font-normal text-muted-foreground">
                          {' '}
                          · visit of {d.job.serviceDate} at {d.job.garage}
                        </span>
                      )}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {status === 'open'
                        ? waitingLabel(d.createdAt)
                        : `resolved ${d.resolvedAt?.slice(0, 10)}`}
                    </span>
                  </span>
                  <span className="line-clamp-2 text-sm">“{d.message}”</span>
                </Link>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex items-center gap-2 text-sm">
              <Button
                variant="outline"
                size="sm"
                disabled={q.page <= 1}
                onClick={() => setQ({ page: q.page - 1 })}
              >
                Previous
              </Button>
              Page {q.page} of {pages}
              <Button
                variant="outline"
                size="sm"
                disabled={q.page >= pages}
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
