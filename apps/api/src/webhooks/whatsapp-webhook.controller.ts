import { timingSafeEqual } from 'node:crypto';
import {
  parseIncomingReplies,
  parseStatusUpdates,
  verifyWebhookSignature,
} from '@carfax/messaging';
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Query,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../access/access.decorators';
import { getConfig } from '../config';
import { AppError } from '../errors/app-error';
import { WhatsAppWebhookService } from './whatsapp-webhook.service';

const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Meta's WhatsApp webhook (workers/04). Configure https://<api>/v1/webhooks/whatsapp in the Meta
 * app, with WHATSAPP_VERIFY_TOKEN, and subscribe to `messages`. Not part of the public API docs.
 */
@ApiExcludeController()
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  constructor(private readonly webhook: WhatsAppWebhookService) {}

  /** Meta's one-time check when the webhook is set up: echo the challenge if the token matches. */
  @Get()
  @Public()
  @Header('content-type', 'text/plain')
  verify(@Query() query: Record<string, string | undefined>) {
    const token = getConfig().WHATSAPP_VERIFY_TOKEN;
    if (
      query['hub.mode'] !== 'subscribe' ||
      !token ||
      !same(query['hub.verify_token'] ?? '', token) ||
      !query['hub.challenge']
    ) {
      throw new AppError('FORBIDDEN', 403, 'Webhook verification failed');
    }
    return query['hub.challenge'];
  }

  /** Delivery updates, and customers' STOP / START replies. Signed by Meta with the app secret over the raw body; anything else is refused. */
  @Post()
  @Public()
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() body: unknown,
  ) {
    const secret = getConfig().WHATSAPP_APP_SECRET;
    if (!secret || !req.rawBody || !verifyWebhookSignature(req.rawBody, signature, secret)) {
      throw new AppError('UNAUTHORIZED', 401, 'Bad webhook signature');
    }
    const { updated } = await this.webhook.apply(parseStatusUpdates(body));
    const { optedOut, optedIn } = await this.webhook.applyReplies(parseIncomingReplies(body));
    return { updated, optedOut, optedIn };
  }
}
