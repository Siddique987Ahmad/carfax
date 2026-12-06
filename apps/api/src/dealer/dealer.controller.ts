import { CREDIT_REASONS, DEALER_STATUSES } from '@carfax/shared';
import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, SignedIn } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { DealerService } from './dealer.service';

class CreditsDto extends createZodDto(
  z.object({
    businessName: z.string(),
    planName: z.string(),
    monthlyCredits: z.number().int(),
    status: z.enum(DEALER_STATUSES),
    balance: z.number().int().describe('Credits left; unused ones expire at the end of the month'),
    ledger: z
      .array(
        z.object({
          change: z.number().int(),
          reason: z.enum(CREDIT_REASONS),
          period: z.string().nullable(),
          orderId: z.string().uuid().nullable(),
          note: z.string().nullable().describe('Why a credit was given back'),
          createdAt: z.string(),
        }),
      )
      .describe('The last 50 changes, newest first'),
  }),
) {}

/** For dealers on a monthly plan (api/19). Order with `payWith: 'credits'` on POST /reports/orders. */
@ApiTags('dealer')
@Controller('dealer')
export class DealerController {
  constructor(private readonly dealer: DealerService) {}

  /** Your plan, credits left and recent changes. 404 if you're not on a dealer plan. */
  @Get('credits')
  @SignedIn()
  @ApiOkResponse({ type: CreditsDto })
  credits(@CurrentUser() user: SessionUser) {
    return this.dealer.credits(user.id);
  }
}
