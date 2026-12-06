import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, Public, SignedIn } from '../access/access.decorators';
import { RateLimit } from '../common/throttle/rate-limit.guard';
import { ReportService } from './report.service';
import { ReportSnapshotSchema } from '@carfax/shared';
import type { SessionUser } from '../auth/token.service';
import { ReportOrdersService } from './orders.service';

class CreateOrderDto extends createZodDto(
  z.object({
    carId: z.string().uuid().describe('From the search result'),
    locale: z
      .enum(['en', 'ur'])
      .default('en')
      .describe("The site's language: the PDF and message use it"),
    payWith: z
      .enum(['price', 'credits'])
      .default('price')
      .describe('`credits`: a dealer spends one plan credit (api/19), in any city'),
  }),
) {}
const order = z.object({
  id: z.string().uuid(),
  carId: z.string().uuid(),
  car: z
    .object({
      make: z.string().nullable(),
      model: z.string().nullable(),
      year: z.number().int().nullable(),
    })
    .nullable(),
  pricePkr: z.number().int(),
  status: z.enum(['pending', 'paid', 'delivered', 'refunded', 'cancelled']),
  needsPayment: z.boolean().describe('A paid order waiting for payment (api/18)'),
  locale: z.enum(['en', 'ur']),
  built: z.boolean(),
  pdfReady: z.boolean(),
  createdAt: z.string(),
});
class OrderDto extends createZodDto(order) {}
class OrdersDto extends createZodDto(z.object({ orders: z.array(order) })) {}

/** Report orders for buyers on the website (api/16). Sign in with a phone code first. */
@ApiTags('reports')
@Controller('reports/orders')
export class ReportOrdersController {
  constructor(private readonly orders: ReportOrdersService) {}

  /**
   * Order a report for a car. Free in cities below the coverage gate: the report is built at once
   * and the link sent to your phone. Elsewhere the order waits for payment (`needsPayment`).
   * 5 free reports per account per day (429 RATE_LIMITED after that).
   */
  @Post()
  @SignedIn()
  @ApiCreatedResponse({ type: OrderDto })
  create(@CurrentUser() user: SessionUser, @Body() body: CreateOrderDto) {
    return this.orders.create(user, body.carId, body.locale, body.payWith);
  }

  /** Your orders, newest first. */
  @Get()
  @SignedIn()
  @ApiOkResponse({ type: OrdersDto })
  async list(@CurrentUser() user: SessionUser) {
    return { orders: await this.orders.list(user.id) };
  }
}

const reportView = z.object({
  orderId: z.string().uuid(),
  status: z
    .enum(['awaiting_payment', 'building', 'ready', 'cancelled'])
    .describe('Poll while `building`; `report` is set when `ready`'),
  pdf: z.object({
    status: z.enum(['making', 'ready', 'failed']),
    url: z.string().nullable().describe('A signed link, valid 5 minutes'),
  }),
  report: ReportSnapshotSchema.nullable(),
  verifyCode: z.string().nullable(),
  limits: z.string().describe('Shown on every report'),
});
class ReportViewDto extends createZodDto(reportView) {}
class ShareDto extends createZodDto(
  z.object({ token: z.string(), url: z.string(), expiresAt: z.string() }),
) {}
class SentDto extends createZodDto(z.object({ queued: z.boolean() })) {}

/** A buyer's report (api/17). Someone else's order is 404. */
@ApiTags('reports')
@Controller('reports')
export class ReportController {
  constructor(private readonly reports: ReportService) {}

  /** The report and a short-lived PDF link once ready; poll while `building`. */
  @Get(':orderId')
  @SignedIn()
  @ApiOkResponse({ type: ReportViewDto })
  get(@CurrentUser() user: SessionUser, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.reports.forBuyer(user.id, orderId);
  }

  /** A link anyone can open for 30 days without signing in; a new one replaces the old. */
  @Post(':orderId/share')
  @SignedIn()
  @ApiCreatedResponse({ type: ShareDto })
  share(@CurrentUser() user: SessionUser, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.reports.share(user.id, orderId);
  }

  /** Sends the report link to the order's phone again (WhatsApp, or SMS). 5 an hour. */
  @Post(':orderId/send')
  @HttpCode(202)
  @SignedIn()
  @RateLimit('reportSend')
  @ApiCreatedResponse({ type: SentDto })
  send(@CurrentUser() user: SessionUser, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.reports.send(user.id, orderId);
  }
}

/** A shared report, without sign-in (api/17). Expired or unknown links are 404. */
@ApiTags('public')
@Controller('public/reports')
export class SharedReportController {
  constructor(private readonly reports: ReportService) {}

  @Get(':shareToken')
  @Public()
  @RateLimit('sharedReport')
  @ApiOkResponse({ type: ReportViewDto })
  get(@Param('shareToken') token: string) {
    return this.reports.forShareToken(token);
  }
}
