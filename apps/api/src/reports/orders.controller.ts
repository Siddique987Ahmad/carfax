import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, Public, SignedIn } from '../access/access.decorators';
import { RateLimit } from '../common/throttle/rate-limit.guard';
import { ReportService } from './report.service';
import { ReportSnapshotSchema, SURVEY_ANSWERS } from '@carfax/shared';
import type { SessionUser } from '../auth/token.service';
import { AppError } from '../errors/app-error';
import { ReportOrdersService } from './orders.service';

class CreateOrderDto extends createZodDto(
  z
    .object({
      carId: z.string().uuid().optional().describe('For apps that know the car'),
      number: z
        .string()
        .trim()
        .min(3)
        .max(40)
        .optional()
        .describe('A plate or chassis number, as searched (web/09): the website has no car ids'),
      locale: z
        .enum(['en', 'ur'])
        .default('en')
        .describe("The site's language: the PDF and message use it"),
      payWith: z
        .enum(['price', 'credits'])
        .default('price')
        .describe('`credits`: a dealer spends one plan credit (api/19), in any city'),
    })
    .refine((b) => (b.carId ? 1 : 0) + (b.number ? 1 : 0) === 1, 'Give carId or number'),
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
class BuyerOrderDto extends createZodDto(order) {}
class BuyerOrdersDto extends createZodDto(z.object({ orders: z.array(order) })) {}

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
  @ApiCreatedResponse({ type: BuyerOrderDto })
  async create(@CurrentUser() user: SessionUser, @Body() body: CreateOrderDto) {
    const carId = body.carId ?? (await this.orders.carIdForNumber(body.number!));
    return this.orders.create(user, carId, body.locale, body.payWith);
  }

  /** Your orders, newest first. */
  @Get()
  @SignedIn()
  @ApiOkResponse({ type: BuyerOrdersDto })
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
const surveyView = z.object({
  ask: z.boolean().describe('False for paid and dealer-credit orders'),
  pricePkr: z.number().int().describe('"Would you have paid Rs X?"'),
  answer: z.enum(SURVEY_ANSWERS).nullable(),
});
class SurveyDto extends createZodDto(surveyView) {}
class AnswerDto extends createZodDto(z.object({ answer: z.enum(SURVEY_ANSWERS) })) {}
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

  /** The pilot survey for a free report (web/09): the price to ask about, and the answer if any. */
  @Get(':orderId/survey')
  @SignedIn()
  @ApiOkResponse({ type: SurveyDto })
  survey(@CurrentUser() user: SessionUser, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.reports.survey(user.id, orderId);
  }

  /** Answers it, once (409 after that). */
  @Post(':orderId/survey')
  @HttpCode(200)
  @SignedIn()
  @ApiOkResponse({ type: SurveyDto })
  answer(
    @CurrentUser() user: SessionUser,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: AnswerDto,
  ) {
    return this.reports.answerSurvey(user.id, orderId, body.answer);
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

class VerifyDto extends createZodDto(
  z.object({
    code: z.string(),
    withdrawn: z.boolean().describe('Refunded or cancelled: no longer a valid report'),
    builtAt: z.string(),
    car: z.object({
      make: z.string().nullable(),
      model: z.string().nullable(),
      year: z.number().int().nullable(),
    }),
    regNo: z.string().nullable(),
    chassisLast4: z.string().nullable(),
    records: z.number().int(),
    firstDate: z.string().nullable(),
    lastDate: z.string().nullable(),
    lastOdometerKm: z.number().int().nullable(),
    rollbacks: z.number().int(),
    bodyWork: z.number().int(),
    underReview: z.number().int(),
  }),
) {}

/**
 * What a PDF's QR code opens (web/10): a summary to compare with the PDF, without sign-in. Never
 * the full report. Codes are 8 characters without 0/O/1/I; anything else is 404.
 */
@ApiTags('public')
@Controller('public/verify')
export class VerifyReportController {
  constructor(private readonly reports: ReportService) {}

  @Get(':code')
  @Public()
  @RateLimit('verifyReport')
  @ApiOkResponse({ type: VerifyDto })
  get(@Param('code') code: string) {
    if (!/^[0-9A-Za-z]{8}$/.test(code))
      throw new AppError('NOT_FOUND', 404, 'No report has this code');
    return this.reports.verify(code);
  }
}
