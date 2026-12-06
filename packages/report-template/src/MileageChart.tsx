import type { ReportSnapshot } from '@carfax/shared';

const W = 600;
const H = 180;
const PAD = { top: 12, right: 12, bottom: 34, left: 12 };

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/**
 * The odometer readings as a plain SVG line (web/09): no chart library, so the page stays light
 * and the PDF needs nothing extra. Readings that are lower than an earlier one (possible rollback)
 * are red dots. The first and last dates sit under the line; the numbers are in the table below.
 */
export function MileageChart(props: {
  mileage: ReportSnapshot['mileage'];
  rollbacks: ReportSnapshot['rollbacks'];
  label: string;
}) {
  const { mileage, rollbacks } = props;
  if (mileage.length < 2) return null;
  const days = mileage.map((m) => day(m.date));
  const minDay = Math.min(...days);
  const spanDay = Math.max(Math.max(...days) - minDay, 1);
  // From just under the lowest reading to the highest, so a drop is visible, not flattened by 0 km.
  const kms = mileage.map((m) => m.km);
  const span = Math.max(Math.max(...kms) - Math.min(...kms), 1000);
  const lowKm = Math.max(Math.min(...kms) - span * 0.1, 0);
  const highKm = Math.max(...kms) + span * 0.1;
  const x = (d: number) => PAD.left + ((d - minDay) / spanDay) * (W - PAD.left - PAD.right);
  const y = (km: number) =>
    PAD.top + (1 - (km - lowKm) / (highKm - lowKm)) * (H - PAD.top - PAD.bottom);
  const dropped = new Set(rollbacks.map((r) => `${r.date}:${r.km}`));
  const points = mileage.map((m) => ({
    x: x(day(m.date)),
    y: y(m.km),
    drop: dropped.has(`${m.date}:${m.km}`),
    key: `${m.date}:${m.km}`,
  }));

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={props.label}
      className="mt-2 h-auto w-full"
      data-testid="mileage-chart"
      // Time runs left to right in both languages.
      direction="ltr"
    >
      <line
        x1={PAD.left}
        x2={W - PAD.right}
        y1={H - PAD.bottom}
        y2={H - PAD.bottom}
        className="stroke-gray-300"
        strokeWidth={1}
      />
      <polyline
        points={points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        fill="none"
        className="stroke-brand-600"
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {points.map((p) => (
        <circle
          key={p.key}
          cx={p.x}
          cy={p.y}
          r={p.drop ? 7 : 4}
          className={p.drop ? 'fill-danger-600' : 'fill-brand-600'}
          data-drop={p.drop || undefined}
        />
      ))}
      <text x={PAD.left} y={H - 6} fontSize={16} className="fill-gray-600">
        {mileage[0]!.date}
      </text>
      <text x={W - PAD.right} y={H - 6} fontSize={16} textAnchor="end" className="fill-gray-600">
        {mileage.at(-1)!.date}
      </text>
    </svg>
  );
}
