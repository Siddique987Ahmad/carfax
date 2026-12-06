import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
import { fetchRisk, RESULT_LABELS, scoreTone } from '@/lib/trust';

const date = (iso: string) => new Date(iso).toLocaleDateString('en-PK', { dateStyle: 'medium' });

/**
 * Garages to spot-check first (admin/15): lowest trust score from the last 30 days, with the
 * reasons in words. A ranking for ops; it never suspends anyone by itself.
 */
export function RiskPage() {
  const risk = useQuery({ queryKey: ['garage-risk'], queryFn: fetchRisk });
  return (
    <div className="flex flex-col gap-4">
      <Link to="/garages" className="text-sm text-muted-foreground">
        ← Garages
      </Link>
      <PageHeader
        title="Garages to check"
        description="Lowest trust score first, from the last 30 days. Suspended garages aren’t listed."
      />
      {risk.isPending ? (
        <LoadingSkeleton rows={4} label="Loading scores" />
      ) : risk.isError ? (
        <ErrorState error={risk.error} onRetry={() => risk.refetch()} />
      ) : risk.data.items.length === 0 ? (
        <EmptyState title="No garages yet" />
      ) : (
        <ol className="flex flex-col divide-y rounded-md border" aria-label="Garages by risk">
          {risk.data.items.map((g) => (
            <li key={g.id}>
              <Link
                to={`/garages/${g.id}`}
                className="flex items-start gap-3 p-3 hover:bg-muted/50"
              >
                <StatusBadge
                  status={String(g.score)}
                  tone={scoreTone(g.score)}
                  className="w-12 justify-center tabular-nums"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">
                    {g.name}
                    <span className="font-normal text-muted-foreground">
                      {' '}
                      · {g.city} · {g.stats.jobs} jobs in 30 days
                    </span>
                  </span>
                  {g.reasons.length === 0 ? (
                    <span className="text-sm text-muted-foreground">No warning signs</span>
                  ) : (
                    <ul className="text-sm">
                      {g.reasons.map((r) => (
                        <li key={r.code}>{r.text}</li>
                      ))}
                    </ul>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {g.lastSpotCheck
                      ? `Last visit ${date(g.lastSpotCheck.visitedAt)}: ${RESULT_LABELS[g.lastSpotCheck.result]}`
                      : 'Never visited'}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
