import type { GarageDetail } from '@/lib/garages';

/** Jobs per day for the last 30 days (admin/08), as plain bars: no chart library needed. */
export function JobsChart({ days }: { days: GarageDetail['jobsPerDay'] }) {
  const max = Math.max(1, ...days.map((d) => d.jobs));
  const total = days.reduce((sum, d) => sum + d.jobs, 0);
  return (
    <figure className="flex flex-col gap-1">
      <div
        className="flex h-24 items-end gap-0.5"
        role="img"
        aria-label={`${total} jobs in the last 30 days`}
      >
        {days.map((d) => (
          <div
            key={d.date}
            title={`${d.date}: ${d.jobs} job${d.jobs === 1 ? '' : 's'}`}
            className="flex-1 rounded-t-sm bg-brand-600/70"
            style={{ height: `${(d.jobs / max) * 100}%`, minHeight: d.jobs ? 2 : 0 }}
          />
        ))}
      </div>
      <figcaption className="flex justify-between text-xs text-muted-foreground">
        <span>{days[0]?.date}</span>
        <span>Today</span>
      </figcaption>
    </figure>
  );
}
