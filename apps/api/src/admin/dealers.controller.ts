import { CREDIT_REASONS, DEALER_STATUSES } from '@carfax/shared';
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { AdminDealersService } from './dealers.service';

const Plan = {
  businessName: z.string().trim().min(2).max(120),
  planName: z.string().trim().min(2).max(60),
  monthlyCredits: z.number().int().min(0).max(10_000),
  pricePkr: z.number().int().min(0).max(10_000_000),
  verifiedBadge: z.boolean(),
};
const Account = z.object({
  id: z.uuid(),
  businessName: z.string(),
  contactName: z.string().nullable(),
  phone: z.string(),
  planName: z.string(),
  monthlyCredits: z.number().int(),
  pricePkr: z.number().int(),
  verifiedBadge: z.boolean().describe('"Verified history" badge on their listings'),
  status: z.enum(DEALER_STATUSES),
  balance: z.number().int().describe('Sum of the ledger'),
  usedThisMonth: z.number().int(),
  createdAt: z.iso.datetime(),
});

class DealersQueryDto extends createZodDto(
  z.object({
    q: z.string().trim().max(120).optional().describe('Business name or phone'),
    status: z.enum(DEALER_STATUSES).optional(),
  }),
) {}
class DealersDto extends createZodDto(
  z.object({ period: z.string().describe("This month, 'YYYY-MM'"), items: z.array(Account) }),
) {}
class DealerDto extends createZodDto(
  Account.extend({
    ledger: z.array(
      z.object({
        id: z.uuid(),
        change: z.number().int(),
        reason: z.enum(CREDIT_REASONS),
        period: z.string().nullable(),
        orderId: z.uuid().nullable(),
        regNo: z.string().nullable(),
        note: z.string().nullable(),
        by: z.string().nullable(),
        at: z.iso.datetime(),
      }),
    ),
    months: z.array(
      z.object({
        month: z.string(),
        added: z.number().int(),
        used: z.number().int(),
        expired: z.number().int(),
      }),
    ),
  }),
) {}
class CreateDealerDto extends createZodDto(
  z.object({
    phone: z.string().trim().max(20).describe('Pakistani mobile, any spelling'),
    name: z.string().trim().min(2).max(80).describe('Contact person, for a new user'),
    ...Plan,
    verifiedBadge: Plan.verifiedBadge.default(false),
  }),
) {}
class UpdateDealerDto extends createZodDto(
  z
    .object({
      businessName: Plan.businessName.optional(),
      planName: Plan.planName.optional(),
      monthlyCredits: Plan.monthlyCredits.optional(),
      pricePkr: Plan.pricePkr.optional(),
      verifiedBadge: Plan.verifiedBadge.optional(),
      status: z.enum(DEALER_STATUSES).optional(),
      reason: z.string().trim().min(5).max(500).describe('Why, for the audit log'),
    })
    .refine((b) => Object.keys(b).length > 1, 'Change something'),
) {}
class GrantDto extends createZodDto(
  z.object({
    credits: z.number().int().min(1).max(1000),
    reason: z.string().trim().min(5).max(500),
  }),
) {}
class DealerParamDto extends createZodDto(z.object({ id: z.uuid() })) {}
class BalanceDto extends createZodDto(z.object({ id: z.uuid(), balance: z.number().int() })) {}

/** Dealer accounts and credits (admin/18). Super admins only; every change is audited. */
@ApiTags('admin')
@Controller('admin/dealers')
export class AdminDealersController {
  constructor(private readonly dealers: AdminDealersService) {}

  /** Every dealer with their balance and this month's use. */
  @Get()
  @AdminPermission('dealers.manage')
  @ApiOkResponse({ type: DealersDto })
  list(@Query() q: DealersQueryDto) {
    return this.dealers.list(q);
  }

  /** One dealer with the credit ledger and a summary per month. */
  @Get(':id')
  @AdminPermission('dealers.manage')
  @ApiOkResponse({ type: DealerDto })
  get(@Param() p: DealerParamDto) {
    return this.dealers.detail(p.id);
  }

  /** Sets up a dealer by phone; this month's credits are added at once. 409 if they have one. */
  @Post()
  @AdminPermission('dealers.manage')
  @ApiCreatedResponse({ type: BalanceDto })
  create(@Body() body: CreateDealerDto, @CurrentUser() actor: SessionUser) {
    return this.dealers.create(actor.id, body);
  }

  /** Changes the plan, badge or status, with a reason. New credit amounts apply from next month. */
  @Patch(':id')
  @AdminPermission('dealers.manage')
  @ApiOkResponse({ type: BalanceDto })
  update(
    @Param() p: DealerParamDto,
    @Body() body: UpdateDealerDto,
    @CurrentUser() actor: SessionUser,
  ) {
    return this.dealers.update(actor.id, p.id, body);
  }

  /** Grants extra credits, with a reason. 409 for a closed account. */
  @Post(':id/credits')
  @HttpCode(200)
  @AdminPermission('dealers.manage')
  @ApiOkResponse({ type: BalanceDto })
  grant(@Param() p: DealerParamDto, @Body() body: GrantDto, @CurrentUser() actor: SessionUser) {
    return this.dealers.grant(actor.id, p.id, body);
  }
}
