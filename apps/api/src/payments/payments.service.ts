import { type Db, schema, withSystem } from '@carfax/db';
import {
  applyPaymentResult,
  type ApplyOutcome,
  type Checkout,
  createPaymentProviders,
  FakeProvider,
  newMerchantRef,
  type PaymentProvider,
} from '@carfax/payments';
import type { PaymentProviderName } from '@carfax/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type { SessionUser } from '../auth/token.service';
import { getConfig } from '../config';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';

/** How long the buyer has to pay on one attempt; the status check gives up after this. */
export const PAYMENT_WINDOW_MINUTES = 30;

export const PAYMENT_PROVIDERS_TOKEN = Symbol('PAYMENT_PROVIDERS');
export type ProviderRegistry = Partial<Record<PaymentProviderName, PaymentProvider>>;

export const providersFactory = {
  provide: PAYMENT_PROVIDERS_TOKEN,
  useFactory: (): ProviderRegistry =>
    createPaymentProviders(getConfig(), { webUrl: getConfig().PUBLIC_WEB_URL }),
};

export interface CallbackAnswer {
  outcome: ApplyOutcome['status'];
  orderId: string | null;
  /** Where to send the buyer's browser, for providers that return the buyer to the callback. */
  redirectTo: string | null;
}

/**
 * Report payments (api/18). The buyer starts a payment for their order and is sent to the
 * provider's hosted page; the provider's callback (checked by its signature, or for Easypaisa by
 * asking Easypaisa) marks it paid, and the report build is queued. Anything that doesn't check
 * out changes nothing and is logged. A dropped callback is caught by the workers' status check.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('Payments');
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(PAYMENT_PROVIDERS_TOKEN) private readonly providers: ProviderRegistry,
    private readonly queue: QueueService,
  ) {}

  private provider(name: PaymentProviderName): PaymentProvider {
    const provider = this.providers[name];
    if (!provider)
      throw new AppError('SERVICE_UNAVAILABLE', 503, `${name} payments are not set up`);
    return provider;
  }

  async init(user: SessionUser, name: PaymentProviderName, orderId: string) {
    const provider = this.provider(name);
    const o = schema.reportOrders;
    const { order, payment } = await withSystem(this.db, async (tx) => {
      const [order] = await tx
        .select()
        .from(o)
        .where(and(eq(o.id, orderId), eq(o.buyerId, user.id)))
        .for('update');
      if (!order) throw new AppError('NOT_FOUND', 404, 'No such order');
      if (order.status !== 'pending' || order.pricePkr === 0)
        throw new AppError('CONFLICT', 409, 'This order needs no payment');
      const [payment] = await tx
        .insert(schema.payments)
        .values({
          orderId,
          provider: name,
          merchantRef: newMerchantRef(),
          amountPkr: order.pricePkr,
        })
        .returning();
      return { order, payment: payment! };
    });
    const checkout: Checkout = provider.checkout({
      merchantRef: payment.merchantRef,
      amountPkr: payment.amountPkr,
      orderId,
      callbackUrl: `${getConfig().API_PUBLIC_URL}/v1/payments/${name}/callback`,
      phone: order.buyerPhone,
      expiresAt: new Date(payment.createdAt.getTime() + PAYMENT_WINDOW_MINUTES * 60_000),
    });
    return { paymentId: payment.id, merchantRef: payment.merchantRef, checkout };
  }

  /** A provider's callback. Never throws for a bad callback: it is logged and refused (400). */
  async callback(
    name: PaymentProviderName,
    body: Record<string, unknown>,
  ): Promise<CallbackAnswer> {
    const provider = this.provider(name);
    const result = await provider.verifyCallback(body);
    if (!result) {
      this.logger.warn(`payment callback refused: provider=${name} reason=bad_signature`);
      throw new AppError('BAD_REQUEST', 400, 'Callback refused');
    }
    const applied = await this.apply(name, result.merchantRef, () =>
      applyPaymentResult(this.db, result),
    );
    const orderId = applied.orderId ?? null;
    const web = getConfig().PUBLIC_WEB_URL;
    return {
      outcome: applied.status,
      orderId,
      redirectTo:
        provider.callbackKind === 'browser' && orderId
          ? `${web}/reports/${orderId}?payment=${applied.status === 'paid' || applied.status === 'ignored' ? 'done' : applied.status}`
          : null,
    };
  }

  /** Runs the shared apply step, queues the build when paid, logs refusals. */
  private async apply(name: string, merchantRef: string, run: () => Promise<ApplyOutcome>) {
    const applied = await run();
    if (
      applied.status === 'refused' ||
      (applied.status === 'ignored' && applied.reason !== 'already_final')
    )
      this.logger.warn(
        `payment callback refused: provider=${name} ref=${merchantRef} reason=${applied.reason}`,
      );
    if (applied.status === 'refused') throw new AppError('BAD_REQUEST', 400, 'Callback refused');
    if (applied.status === 'paid') {
      if (applied.orderWasOpen)
        await this.queue.enqueueReport('build', applied.orderId, { jobId: applied.orderId });
      else
        this.logger.error(
          `payment arrived for a closed order ${applied.orderId} (provider=${name} ref=${merchantRef}): refund or deliver it`,
        );
    }
    return applied;
  }

  /**
   * Development only (PAYMENTS_PROVIDER=fake): what the fake checkout page calls to "pay". It
   * builds a correctly signed callback and handles it like a real one.
   */
  async simulate(name: PaymentProviderName, merchantRef: string, outcome: 'paid' | 'failed') {
    const provider = this.provider(name);
    if (!(provider instanceof FakeProvider))
      throw new AppError('NOT_FOUND', 404, 'Only with PAYMENTS_PROVIDER=fake');
    const [payment] = await withSystem(this.db, (tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.merchantRef, merchantRef)),
    );
    if (!payment) throw new AppError('NOT_FOUND', 404, 'No such payment');
    return this.callback(name, provider.callback(merchantRef, payment.amountPkr, outcome));
  }

  /** For the website to poll after the buyer comes back from checkout. */
  async status(user: SessionUser, orderId: string) {
    const o = schema.reportOrders;
    const p = schema.payments;
    return withSystem(this.db, async (tx) => {
      const [order] = await tx
        .select({ status: o.status, pricePkr: o.pricePkr })
        .from(o)
        .where(and(eq(o.id, orderId), eq(o.buyerId, user.id)));
      if (!order) throw new AppError('NOT_FOUND', 404, 'No such order');
      const attempts = await tx
        .select({
          provider: p.provider,
          status: p.status,
          amountPkr: p.amountPkr,
          failureReason: p.failureReason,
          createdAt: p.createdAt,
        })
        .from(p)
        .where(eq(p.orderId, orderId))
        .orderBy(desc(p.createdAt));
      return {
        orderStatus: order.status,
        paid: attempts.some((a) => a.status === 'paid'),
        payments: attempts.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      };
    });
  }
}
