import { ORDER_STATUSES } from '@carfax/shared';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { AdminOrdersService } from './orders.service';

const STAGES = [
  'building',
  'making_pdf',
  'pdf_failed',
  'delivered',
  'refunded',
  'cancelled',
] as const;
const Car = z.object({
  id: z.uuid(),
  name: z.string().nullable(),
  year: z.number().int().nullable(),
  regNo: z.string().nullable(),
});

class OrdersQueryDto extends createZodDto(
  z.object({
    q: z
      .string()
      .trim()
      .max(60)
      .optional()
      .describe('Order ID (or its first 8), buyer phone or plate'),
    status: z.enum(ORDER_STATUSES).optional(),
    from: z.iso.date().optional().describe('Pakistan day, inclusive'),
    to: z.iso.date().optional(),
    page: z.coerce.number().int().min(1).default(1),
  }),
) {}
class OrdersDto extends createZodDto(
  z.object({
    items: z.array(
      z.object({
        id: z.uuid(),
        status: z.enum(ORDER_STATUSES),
        stage: z.enum(STAGES),
        pricePkr: z.number().int(),
        buyerPhone: z.string().nullable(),
        createdAt: z.iso.datetime(),
        car: Car,
      }),
    ),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  }),
) {}
const Refund = z.object({
  at: z.iso.datetime(),
  ref: z.string().nullable(),
  reason: z.string().nullable(),
});
class OrderDto extends createZodDto(
  z.object({
    id: z.uuid(),
    status: z.enum(ORDER_STATUSES),
    stage: z.enum(STAGES),
    pricePkr: z.number().int(),
    buyerPhone: z.string().nullable(),
    locale: z.string(),
    verifyCode: z.string().nullable(),
    pdfError: z.string().nullable(),
    createdAt: z.iso.datetime(),
    builtAt: z.iso.datetime().nullable(),
    refund: Refund.nullable(),
    car: Car,
    messages: z.array(
      z.object({
        id: z.uuid(),
        status: z.string(),
        channel: z.string().nullable(),
        createdAt: z.iso.datetime(),
        statusAt: z.iso.datetime().nullable(),
        errorCode: z.string().nullable(),
      }),
    ),
    audit: z.array(
      z.object({
        id: z.number().int(),
        action: z.string(),
        note: z.string().nullable(),
        at: z.iso.datetime(),
        by: z.string().nullable(),
      }),
    ),
    paymentsLive: z.boolean().describe('False until payments are built (api/18)'),
    payments: z.array(z.never()),
    callbacks: z.array(z.never()),
  }),
) {}
class OrderParamDto extends createZodDto(z.object({ id: z.uuid() })) {}
class ResentDto extends createZodDto(
  z.object({ step: z.enum(['build', 'pdf', 'message']).describe('What was queued') }),
) {}
class RefundBodyDto extends createZodDto(
  z.object({
    reason: z.string().trim().min(5).max(500),
    reference: z
      .string()
      .trim()
      .min(3)
      .max(100)
      .describe("The provider's or bank's refund reference (refunded manually)"),
  }),
) {}
class RefundedDto extends createZodDto(
  z.object({ id: z.uuid(), status: z.literal('refunded'), refund: Refund }),
) {}

/** Report orders (admin/17): find, inspect, resend, refund. */
@ApiTags('admin')
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly orders: AdminOrdersService) {}

  /** Orders newest first, searched by order ID, buyer phone or plate. */
  @Get()
  @AdminPermission('orders.view')
  @ApiOkResponse({ type: OrdersDto })
  list(@Query() q: OrdersQueryDto) {
    return this.orders.list(q);
  }

  /** One order with its messages and audit trail. */
  @Get(':id')
  @AdminPermission('orders.view')
  @ApiOkResponse({ type: OrderDto })
  get(@Param() p: OrderParamDto) {
    return this.orders.detail(p.id);
  }

  /** Builds, makes the PDF or re-sends the link, whichever the order needs. 409 if refunded or cancelled. */
  @Post(':id/resend')
  @HttpCode(200)
  @AdminPermission('orders.view')
  @ApiOkResponse({ type: ResentDto })
  resend(@Param() p: OrderParamDto, @CurrentUser() actor: SessionUser) {
    return this.orders.resend(actor.id, p.id);
  }

  /** Records a manual refund with its reference. Super admins only. 409 unless paid. */
  @Post(':id/refund')
  @HttpCode(200)
  @AdminPermission('orders.refund')
  @ApiOkResponse({ type: RefundedDto })
  refund(
    @Param() p: OrderParamDto,
    @Body() body: RefundBodyDto,
    @CurrentUser() actor: SessionUser,
  ) {
    return this.orders.refund(actor.id, p.id, body);
  }
}
