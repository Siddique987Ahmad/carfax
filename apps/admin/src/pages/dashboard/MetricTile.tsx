import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMetric, formatTarget, type MetricStat, targetMet, trend } from '@/lib/stats';
import { cn } from '@/lib/utils';

function Sparkline({ series }: { series: MetricStat['series'] }) {
  const points = series.filter((s) => s.value !== null) as { date: string; value: number }[];
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p.value));
  const min = Math.min(0, ...points.map((p) => p.value));
  const y = (v: number) => (max === min ? 15 : 28 - ((v - min) / (max - min)) * 26);
  const path = points.map((p, i) => `${(i / (points.length - 1)) * 100},${y(p.value)}`).join(' ');
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full" aria-hidden>
      <polyline
        points={path}
        className="fill-none stroke-brand-600"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function Target(props: { label: string; target: MetricStat['pilotTarget']; m: MetricStat }) {
  const met = targetMet(props.m.value, props.target);
  return (
    <span className="flex justify-between gap-2">
      <span className="text-muted-foreground">{props.label}</span>
      <span
        className={cn(
          'font-medium',
          met === true && 'text-success-700',
          met === false && 'text-danger-700',
        )}
      >
        {formatTarget(props.target, props.m.unit)}
        {met !== null && <span className="sr-only">{met ? ' (met)' : ' (not met)'}</span>}
        {met === true && ' ✓'}
      </span>
    </span>
  );
}

const ARROWS = { up: ArrowUpRight, down: ArrowDownRight, flat: ArrowRight };

/** One product metric (admin/16): latest value, trend over 30 days, and both product-doc targets. */
export function MetricTile({ m }: { m: MetricStat }) {
  const dir = trend(m);
  const Arrow = dir ? ARROWS[dir] : null;
  return (
    <Card aria-label={m.label} className="gap-2">
      <CardHeader>
        <CardTitle className="text-sm font-medium" title={m.help}>
          {m.label}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        {m.live ? (
          <>
            <p className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums">
                {formatMetric(m.value, m.unit)}
              </span>
              {Arrow && (
                <span className="flex items-center text-xs text-muted-foreground">
                  <Arrow className="size-3" aria-hidden />
                  {formatMetric(m.previous, m.unit)} 30 days before
                </span>
              )}
            </p>
            <Sparkline series={m.series} />
          </>
        ) : (
          <p className="text-muted-foreground">{m.notLiveReason ?? 'Not live yet'}</p>
        )}
        <div className="flex flex-col gap-0.5 border-t pt-2 text-xs">
          <Target label="Pilot target (month 4)" target={m.pilotTarget} m={m} />
          <Target label="One city (month 12)" target={m.oneCityTarget} m={m} />
        </div>
      </CardContent>
    </Card>
  );
}
