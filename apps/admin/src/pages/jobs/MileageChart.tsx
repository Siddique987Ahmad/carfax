import { type JobReview, mileagePoints } from '@/lib/jobs';

const W = 600;
const H = 180;
const km = (n: number) => `${n.toLocaleString('en-PK')} km`;

/**
 * The car's readings over time (admin/10), this job in red: a drop shows as the line going down.
 * Rejected jobs are drawn hollow.
 */
export function MileageChart({ timeline }: { timeline: JobReview['carTimeline'] }) {
  const points = mileagePoints(timeline, W, H);
  if (points.length === 0) return <p className="text-sm text-muted-foreground">No readings yet.</p>;
  const counted = points.filter((p) => p.status !== 'rejected');
  return (
    <figure className="flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-44 w-full rounded-md border bg-muted/30"
        role="img"
        aria-label={`Mileage over ${points.length} visits`}
        preserveAspectRatio="none"
      >
        <polyline
          points={counted.map((p) => `${p.x},${p.y}`).join(' ')}
          className="fill-none stroke-brand-600/60"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
        {points.map((p) => (
          <circle
            key={p.jobId}
            cx={p.x}
            cy={p.y}
            r={p.isThisJob ? 7 : 4}
            vectorEffect="non-scaling-stroke"
            className={
              p.isThisJob
                ? 'fill-danger-600'
                : p.status === 'rejected'
                  ? 'fill-background stroke-muted-foreground'
                  : 'fill-brand-600'
            }
          >
            <title>{`${p.serviceDate}: ${km(p.odometerKm!)} (${p.garage})`}</title>
          </circle>
        ))}
      </svg>
      <ol className="flex flex-col text-sm">
        {timeline.map((t) => (
          <li
            key={t.jobId}
            className={`flex justify-between gap-2 border-b py-1 last:border-0 ${t.isThisJob ? 'font-semibold text-danger-700' : ''}`}
          >
            <span>
              {t.serviceDate} · {t.garage}
              {t.status === 'rejected' && (
                <span className="text-muted-foreground"> (rejected)</span>
              )}
            </span>
            <span className="tabular-nums">
              {t.odometerKm === null ? 'not working' : km(t.odometerKm)}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
