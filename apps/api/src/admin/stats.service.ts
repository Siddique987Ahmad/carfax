import { type Db, schema, withSystem } from '@carfax/db';
import { ALL_CITIES, METRIC_INFO, METRICS, type Metric } from '@carfax/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, between, eq, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';

/**
 * The dashboard (admin/16): the product metrics from the nightly snapshots (`daily_metrics`), so
 * it stays fast, plus the live queue sizes. A metric with no snapshot is "not live yet".
 */
@Injectable()
export class AdminStatsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async stats(q: { from: string; to: string; city?: string }) {
    const city = q.city ?? ALL_CITIES;
    return withSystem(this.db, async (tx) => {
      const rows = await tx
        .select({
          date: schema.dailyMetrics.date,
          metric: schema.dailyMetrics.metric,
          value: schema.dailyMetrics.value,
        })
        .from(schema.dailyMetrics)
        .where(
          and(eq(schema.dailyMetrics.city, city), between(schema.dailyMetrics.date, q.from, q.to)),
        )
        .orderBy(asc(schema.dailyMetrics.date));
      const [live] = (
        await tx.execute(sql`
          select
            (select count(*)::int from jobs where status = 'flagged') as flagged,
            (select count(*)::int from garages where status = 'pending') as pending_garages,
            (select count(*)::int from job_correction_requests where status = 'open') as open_corrections,
            (select max(date)::text from daily_metrics) as last_snapshot`)
      ).rows as {
        flagged: number;
        pending_garages: number;
        open_corrections: number;
        last_snapshot: string | null;
      }[];
      // Report revenue (admin/17), live from the orders, whole country: orders have no city.
      const [revenue] = (
        await tx.execute(sql`
          select count(*)::int as orders,
                 count(*) filter (where price_pkr > 0)::int as paid_orders,
                 coalesce(sum(price_pkr) filter (where status in ('paid', 'delivered')), 0)::int as revenue,
                 count(*) filter (where status = 'refunded')::int as refunds,
                 coalesce(sum(price_pkr) filter (where status = 'refunded'), 0)::int as refunded
          from report_orders
          where created_at >= (${q.from}::date)::timestamp at time zone 'Asia/Karachi'
            and created_at < (${q.to}::date + 1)::timestamp at time zone 'Asia/Karachi'
            and status <> 'cancelled'`)
      ).rows as {
        orders: number;
        paid_orders: number;
        revenue: number;
        refunds: number;
        refunded: number;
      }[];
      // The pilot's demand test (web/09): "Would you have paid Rs X?", per price asked.
      const survey = (
        await tx.execute(sql`
          select price_pkr::int as price,
                 count(*)::int as answers,
                 count(*) filter (where answer = 'yes')::int as yes,
                 count(*) filter (where answer = 'maybe')::int as maybe
          from report_surveys
          where created_at >= (${q.from}::date)::timestamp at time zone 'Asia/Karachi'
            and created_at < (${q.to}::date + 1)::timestamp at time zone 'Asia/Karachi'
          group by price_pkr order by price_pkr`)
      ).rows as { price: number; answers: number; yes: number; maybe: number }[];

      const cities = (
        await tx.execute(sql`select distinct city from garages order by city`)
      ).rows.map((r) => String(r.city));

      const metrics = METRICS.map((metric: Metric) => {
        const info = METRIC_INFO[metric];
        const series = rows
          .filter((r) => r.metric === metric)
          .map((r) => ({ date: r.date, value: r.value === null ? null : Number(r.value) }));
        const latest = series.at(-1) ?? null;
        // 30 days before the latest snapshot, for the trend arrow.
        const before = latest
          ? (series.filter((s) => s.date <= shift(latest.date, -30)).at(-1) ?? null)
          : null;
        return {
          metric,
          label: info.label,
          unit: info.unit,
          help: info.help,
          pilotTarget: info.pilot,
          oneCityTarget: info.oneCity,
          live: !info.notLiveUntil && series.length > 0,
          notLiveReason: info.notLiveUntil
            ? `Not live yet: comes with ${info.notLiveUntil}`
            : series.length === 0
              ? 'Not live yet: no snapshot in this range'
              : null,
          value: latest?.value ?? null,
          valueDate: latest?.date ?? null,
          previous: before?.value ?? null,
          series,
        };
      });
      return {
        from: q.from,
        to: q.to,
        city,
        cities,
        lastSnapshot: live!.last_snapshot,
        queues: {
          flaggedJobs: live!.flagged,
          pendingGarages: live!.pending_garages,
          openCorrections: live!.open_corrections,
        },
        survey: survey.map((r) => ({
          pricePkr: r.price,
          answers: r.answers,
          yes: r.yes,
          maybe: r.maybe,
        })),
        revenue: {
          orders: revenue!.orders,
          paidOrders: revenue!.paid_orders,
          revenuePkr: revenue!.revenue,
          refunds: revenue!.refunds,
          refundedPkr: revenue!.refunded,
        },
        metrics,
      };
    });
  }
}

const shift = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
