import { type Schema, unwrap } from '@carfax/api-client';
import type { OrderStatus } from '@carfax/shared';
import { api } from '@/lib/api';

export type OrderRow = Schema<'OrdersDto'>['items'][number];
export type Order = Schema<'OrderDto'>;
export type OrderStage = Order['stage'];

export const ORDER_FILTERS: { value: '' | OrderStatus; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'paid', label: 'Paid' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'refunded', label: 'Refunded' },
  { value: 'cancelled', label: 'Cancelled' },
];

/** Where an order is, in words support can read to a customer. */
export const STAGE_LABEL: Record<OrderStage, string> = {
  building: 'Report being built',
  making_pdf: 'PDF being made',
  pdf_failed: 'PDF failed',
  delivered: 'Delivered',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
};

export const rupees = (n: number) => `Rs ${n.toLocaleString('en-PK')}`;
/** An order's price: free reports say so. */
export const pkr = (n: number) => (n === 0 ? 'Free' : rupees(n));

/** GET /v1/admin/orders (admin/17). */
export const fetchOrders = (q: { q: string; status: string; page: number }) =>
  unwrap(
    api.GET('/v1/admin/orders', {
      params: {
        query: {
          page: q.page,
          ...(q.q ? { q: q.q } : {}),
          ...(q.status ? { status: q.status as OrderStatus } : {}),
        },
      },
    }),
  );

/** GET /v1/admin/orders/:id. */
export const fetchOrder = (id: string) =>
  unwrap(api.GET('/v1/admin/orders/{id}', { params: { path: { id } } }));

/** POST /v1/admin/orders/:id/resend: builds, makes the PDF or re-sends the link. */
export const resendOrder = (id: string) =>
  unwrap(api.POST('/v1/admin/orders/{id}/resend', { params: { path: { id } } }));

/** POST /v1/admin/orders/:id/refund: records a refund made in the provider's portal. */
export const refundOrder = (id: string, body: { reason: string; reference: string }) =>
  unwrap(api.POST('/v1/admin/orders/{id}/refund', { params: { path: { id } }, body }));

export const RESEND_DONE: Record<'build' | 'pdf' | 'message', string> = {
  build: 'The report is being built; the link goes out when it’s ready',
  pdf: 'The PDF is being made again; the link goes out when it’s ready',
  message: 'The link is on its way to the buyer',
};

/** The order's story, oldest first: created, built, messages, team actions. */
export function orderTimeline(o: Order) {
  const events: { at: string; text: string; detail?: string | null }[] = [
    { at: o.createdAt, text: `Ordered (${pkr(o.pricePkr)})` },
  ];
  if (o.builtAt) events.push({ at: o.builtAt, text: 'Report built' });
  for (const m of o.messages)
    events.push({
      at: m.statusAt ?? m.createdAt,
      text: `Link message ${m.status}${m.channel ? ` on ${m.channel === 'sms' ? 'SMS' : 'WhatsApp'}` : ''}`,
      detail: m.errorCode,
    });
  const ACTIONS: Record<string, string> = {
    'report.resend': 'Sent again',
    'report.refund': 'Refunded',
    'report.pdf_failed': 'PDF failed after every retry',
  };
  for (const a of o.audit)
    events.push({
      at: a.at,
      text: `${ACTIONS[a.action] ?? a.action}${a.by ? ` by ${a.by}` : ''}`,
      detail: a.note,
    });
  return events.sort((a, b) => a.at.localeCompare(b.at));
}
