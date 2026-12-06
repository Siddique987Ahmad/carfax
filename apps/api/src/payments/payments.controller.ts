import { PAYMENT_PROVIDERS } from '@carfax/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, Public, SignedIn } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { PaymentsService } from './payments.service';

class ProviderParam extends createZodDto(z.object({ provider: z.enum(PAYMENT_PROVIDERS) })) {}
class InitDto extends createZodDto(z.object({ orderId: z.string().uuid() })) {}
class InitResultDto extends createZodDto(
  z.object({
    paymentId: z.string().uuid(),
    merchantRef: z.string(),
    checkout: z
      .object({
        method: z.enum(['GET', 'POST']),
        url: z.string(),
        fields: z.record(z.string(), z.string()),
      })
      .describe('POST: submit `fields` as a form to `url`. GET: send the buyer to `url`.'),
  }),
) {}
class SimulateDto extends createZodDto(
  z.object({ merchantRef: z.string(), outcome: z.enum(['paid', 'failed']).default('paid') }),
) {}
class StatusDto extends createZodDto(
  z.object({
    orderStatus: z.enum(['pending', 'paid', 'delivered', 'refunded', 'cancelled']),
    paid: z.boolean(),
    payments: z.array(
      z.object({
        provider: z.enum(PAYMENT_PROVIDERS),
        status: z.enum(['initiated', 'paid', 'failed', 'expired']),
        amountPkr: z.number().int(),
        failureReason: z.string().nullable(),
        createdAt: z.string(),
      }),
    ),
  }),
) {}

/** Paying for a report (api/18): JazzCash, Easypaisa or card, always on the provider's page. */
@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** Starts a payment for your order and says where to send the buyer to pay. */
  @Post(':provider/init')
  @SignedIn()
  @ApiCreatedResponse({ type: InitResultDto })
  init(@CurrentUser() user: SessionUser, @Param() p: ProviderParam, @Body() body: InitDto) {
    return this.payments.init(user, p.provider, body.orderId);
  }

  /**
   * The provider's callback (its signature is checked; Easypaisa's is confirmed with Easypaisa).
   * JazzCash and Easypaisa return the buyer's browser here: they are redirected (303) to the
   * report page. The card gateway's webhook gets JSON. A callback that doesn't check out is 400
   * and changes nothing; a repeated one changes nothing.
   */
  @Post(':provider/callback')
  @Public()
  @HttpCode(200)
  callback(
    @Param() p: ProviderParam,
    @Query() query: Record<string, unknown>,
    @Body() body: Record<string, unknown> | undefined,
    @Res() res: Response,
  ) {
    return this.answer(p.provider, { ...query, ...(body ?? {}) }, res);
  }

  /** Some providers return the buyer with a GET; handled the same way. */
  @Get(':provider/callback')
  @Public()
  callbackGet(
    @Param() p: ProviderParam,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ) {
    return this.answer(p.provider, query, res);
  }

  private async answer(
    provider: (typeof PAYMENT_PROVIDERS)[number],
    body: Record<string, unknown>,
    res: Response,
  ) {
    const answer = await this.payments.callback(provider, body);
    if (answer.redirectTo) return res.redirect(303, answer.redirectTo);
    return res.status(200).json({ outcome: answer.outcome });
  }

  /** Development only (PAYMENTS_PROVIDER=fake): the fake checkout page "pays" or declines. */
  @Post(':provider/simulate')
  @SignedIn()
  @HttpCode(200)
  simulate(@Param() p: ProviderParam, @Body() body: SimulateDto) {
    return this.payments.simulate(p.provider, body.merchantRef, body.outcome);
  }

  /** Whether the order is paid, for the website to poll after checkout. */
  @Get(':orderId/status')
  @SignedIn()
  @ApiOkResponse({ type: StatusDto })
  status(@CurrentUser() user: SessionUser, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.payments.status(user, orderId);
  }
}
