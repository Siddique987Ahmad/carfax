import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { HealthCard } from '@/components/HealthCard';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useUrlState } from '@/hooks/useUrlState';
import { rupees } from '@/lib/orders';
import { fetchStats, RANGES } from '@/lib/stats';
import { cn } from '@/lib/utils';
import { MetricTile } from './dashboard/MetricTile';

const TARGETED = [
  'active_garages',
  'jobs_per_garage_week',
  'odometer_photo_share',
  'reminder_return_rate',
  'report_search_hit_rate',
  'paying_buyers',
  'cars_with_history',
] as const;

function Queue(props: { to: string; label: string; count: number }) {
  return (
    <Link to={props.to} className="rounded-md border p-3 hover:bg-muted/50">
      <p className="text-2xl font-semibold tabular-nums">{props.count}</p>
      <p className="text-sm text-muted-foreground">{props.label}</p>
    </Link>
  );
}

/** Report revenue in the range (admin/17), live from the orders, whole country. */
function Revenue(props: { label: string; value: string }) {
  return (
    <Link to="/orders" className="rounded-md border p-3 hover:bg-muted/50">
      <p className="text-xl font-semibold tabular-nums">{props.value}</p>
      <p className="text-sm text-muted-foreground">{props.label}</p>
    </Link>
  );
}

/**
 * The dashboard (admin/16): the product doc's go/no-go metrics against their targets, from the
 * nightly snapshots, with the work waiting in the queues. City and range are in the URL.
 */
export function HomePage() {
  const [q, setQ] = useUrlState({ days: 90, city: '' });
  const stats = useQuery({
    queryKey: ['admin-stats', q.days, q.city],
    queryFn: () => fetchStats(q.days, q.city),
    meta: { silent: true },
  });
  const jobs = stats.data?.metrics.find((m) => m.metric === 'jobs');
  const max = Math.max(1, ...(jobs?.series.map((s) => s.value ?? 0) ?? []));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Dashboard"
        description="The product doc's metrics against the pilot and one-city targets."
      />
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="City"
          value={q.city}
          onChange={(e) => setQ({ city: e.target.value })}
          className="h-9 rounded-md border bg-background px-2 text-sm"
        >
          <option value="">All cities</option>
          {stats.data?.cities.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <nav aria-label="Range" className="flex gap-1">
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              aria-current={q.days === r.days ? 'page' : undefined}
              onClick={() => setQ({ days: r.days })}
              className={cn(
                'rounded-md border px-2 py-1 text-sm',
                q.days === r.days ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
              )}
            >
              {r.label}
            </button>
          ))}
        </nav>
        {stats.data?.lastSnapshot && (
          <span className="text-xs text-muted-foreground">
            Numbers as of {stats.data.lastSnapshot} (updated nightly)
          </span>
        )}
      </div>

      {stats.isPending ? (
        <LoadingSkeleton rows={4} label="Loading metrics" />
      ) : stats.isError ? (
        <ErrorState error={stats.error} onRetry={() => stats.refetch()} />
      ) : (
        <>
          <section aria-label="Waiting for the team" className="grid grid-cols-3 gap-3">
            <Queue to="/jobs/flagged" label="Flagged jobs" count={stats.data.queues.flaggedJobs} />
            <Queue
              to="/garages"
              label="Garages to approve"
              count={stats.data.queues.pendingGarages}
            />
            <Queue
              to="/jobs/corrections"
              label="Correction requests"
              count={stats.data.queues.openCorrections}
            />
          </section>
          <section aria-label="Report revenue" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Revenue label="Revenue" value={rupees(stats.data.revenue.revenuePkr)} />
            <Revenue label="Report orders" value={String(stats.data.revenue.orders)} />
            <Revenue label="Paid orders" value={String(stats.data.revenue.paidOrders)} />
            <Revenue
              label="Refunds"
              value={`${stats.data.revenue.refunds} · ${rupees(stats.data.revenue.refundedPkr)}`}
            />
          </section>
          <Card>
            <CardHeader>
              <CardTitle>Would buyers pay? (pilot survey)</CardTitle>
            </CardHeader>
            <CardContent>
              {stats.data.survey.length === 0 ? (
                <p className="text-sm text-muted-foreground">No answers in this range yet.</p>
              ) : (
                <table className="w-full text-sm" aria-label="Survey answers by price">
                  <thead className="text-start text-muted-foreground">
                    <tr>
                      <th className="text-start font-normal">Price asked</th>
                      <th className="text-end font-normal">Answers</th>
                      <th className="text-end font-normal">Yes</th>
                      <th className="text-end font-normal">Maybe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.data.survey.map((s) => (
                      <tr key={s.pricePkr} className="tabular-nums">
                        <td>{rupees(s.pricePkr)}</td>
                        <td className="text-end">{s.answers}</td>
                        <td className="text-end">
                          {s.yes} ({Math.round((s.yes / s.answers) * 100)}%)
                        </td>
                        <td className="text-end">{s.maybe}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
          <section aria-label="Metrics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {TARGETED.map((name) => {
              const m = stats.data.metrics.find((x) => x.metric === name);
              return m ? <MetricTile key={name} m={m} /> : null;
            })}
          </section>
          {jobs && jobs.series.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Jobs per day</CardTitle>
              </CardHeader>
              <CardContent>
                <div
                  className="flex h-28 items-end gap-px"
                  role="img"
                  aria-label={`${jobs.series.reduce((s, d) => s + (d.value ?? 0), 0)} jobs in ${jobs.series.length} days`}
                >
                  {jobs.series.map((d) => (
                    <div
                      key={d.date}
                      title={`${d.date}: ${d.value ?? 0}`}
                      className="flex-1 rounded-t-sm bg-brand-600/70"
                      style={{ height: `${((d.value ?? 0) / max) * 100}%` }}
                    />
                  ))}
                </div>
                <p className="mt-1 flex justify-between text-xs text-muted-foreground">
                  <span>{jobs.series[0]!.date}</span>
                  <span>{jobs.series.at(-1)!.date}</span>
                </p>
              </CardContent>
            </Card>
          )}
        </>
      )}
      <HealthCard />
    </div>
  );
}
