import { CITIES, METRICS } from '@carfax/shared';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission } from '../access/access.decorators';
import { AdminStatsService } from './stats.service';

const daysAgo = (n: number) =>
  new Date(Date.now() + 5 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);

class StatsQueryDto extends createZodDto(
  z
    .object({
      from: z.iso.date().default(() => daysAgo(90)),
      to: z.iso.date().default(() => daysAgo(0)),
      city: z.enum(CITIES).optional().describe('Leave out for the whole country'),
    })
    .refine((q) => q.from <= q.to, 'from must be before to')
    .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 800 * 86_400_000, 'At most 800 days'),
) {}

const Target = z.union([z.number(), z.string()]).nullable();
class StatsDto extends createZodDto(
  z.object({
    from: z.iso.date(),
    to: z.iso.date(),
    city: z.string(),
    cities: z.array(z.string()).describe('Cities with a garage, for the filter'),
    lastSnapshot: z.iso.date().nullable(),
    queues: z.object({
      flaggedJobs: z.number().int(),
      pendingGarages: z.number().int(),
      openCorrections: z.number().int(),
    }),
    revenue: z
      .object({
        orders: z.number().int(),
        paidOrders: z.number().int().describe('Orders with a price; reports are free at first'),
        revenuePkr: z.number().int().describe('Paid and delivered, refunds left out'),
        refunds: z.number().int(),
        refundedPkr: z.number().int(),
      })
      .describe('Report orders created in the range, whole country (admin/17)'),
    survey: z
      .array(
        z.object({
          pricePkr: z.number().int(),
          answers: z.number().int(),
          yes: z.number().int(),
          maybe: z.number().int(),
        }),
      )
      .describe('"Would you have paid Rs X?" after free reports, per price asked (web/09)'),
    metrics: z.array(
      z.object({
        metric: z.enum(METRICS),
        label: z.string(),
        unit: z.enum(['count', 'share', 'per_week']),
        help: z.string(),
        pilotTarget: Target.describe('Product doc, pilot month 4'),
        oneCityTarget: Target.describe('Product doc, one city month 12'),
        live: z.boolean(),
        notLiveReason: z.string().nullable(),
        value: z.number().nullable().describe('The latest snapshot in the range'),
        valueDate: z.iso.date().nullable(),
        previous: z.number().nullable().describe('30 days before, for the trend'),
        series: z.array(z.object({ date: z.iso.date(), value: z.number().nullable() })),
      }),
    ),
  }),
) {}

/** The dashboard's numbers (admin/16), from the nightly snapshots. Every team member. */
@ApiTags('admin')
@Controller('admin/stats')
export class AdminStatsController {
  constructor(private readonly stats: AdminStatsService) {}

  /** Each product metric against its targets, with a daily series, plus live queue sizes. */
  @Get()
  @AdminPermission('garages.view')
  @ApiOkResponse({ type: StatsDto })
  get(@Query() q: StatsQueryDto) {
    return this.stats.stats(q);
  }
}
