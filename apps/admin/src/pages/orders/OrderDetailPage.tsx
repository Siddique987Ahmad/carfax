import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Send } from 'lucide-react';
import { useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { useCan } from '@/auth/session';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  fetchOrder,
  type Order,
  orderTimeline,
  pkr,
  refundOrder,
  RESEND_DONE,
  resendOrder,
  STAGE_LABEL,
} from '@/lib/orders';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });

/** Refunds are made in the provider's portal (no refund API yet), then recorded with the reference. */
function RefundDialog({ order, onDone }: { order: Order; onDone: () => Promise<unknown> }) {
  const [reference, setReference] = useState('');
  const id = useId();
  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="outline">
          Refund
        </Button>
      }
      title={`Refund ${pkr(order.pricePkr)}?`}
      description="Refund the buyer in the payment provider’s portal first, then record it here with the provider’s reference. The order becomes refunded."
      body={
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={id}>Refund reference</Label>
          <Input id={id} value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
      }
      confirmLabel="Record refund"
      destructive
      requireReason={{ label: 'Why' }}
      onConfirm={async (reason) => {
        if (reference.trim().length < 3) throw new Error('Enter the provider’s refund reference');
        await refundOrder(order.id, { reason: reason!, reference: reference.trim() });
        toast.success('Refund recorded');
        await onDone();
      }}
    />
  );
}

/** One report order (admin/17): where it is, its timeline, and resend and refund. */
export function OrderDetailPage() {
  const { id = '' } = useParams();
  const can = useCan();
  const queryClient = useQueryClient();
  const order = useQuery({ queryKey: ['admin-order', id], queryFn: () => fetchOrder(id) });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-order', id] }),
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] }),
    ]);
  const resend = useMutation({
    mutationFn: () => resendOrder(id),
    onSuccess: async (r) => {
      toast.success(RESEND_DONE[r.step]);
      await refresh();
    },
  });

  const back = (
    <Link to="/orders" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <ArrowLeft className="size-4" aria-hidden /> Orders
    </Link>
  );
  if (order.isPending) return <LoadingSkeleton rows={5} label="Loading order" />;
  if (order.isError)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorState error={order.error} onRetry={() => order.refetch()} />
      </div>
    );
  const o = order.data;
  const open = o.status !== 'refunded' && o.status !== 'cancelled';
  const refundable = (o.status === 'paid' || o.status === 'delivered') && o.pricePkr > 0;

  return (
    <div className="flex flex-col gap-4">
      {back}
      <PageHeader
        title={`Order ${o.id.slice(0, 8)}`}
        description={
          <>
            <StatusBadge status={o.status} /> {STAGE_LABEL[o.stage]} · {pkr(o.pricePkr)}
          </>
        }
        actions={
          <div className="flex gap-2">
            {open && (
              <Button size="sm" onClick={() => resend.mutate()} disabled={resend.isPending}>
                <Send aria-hidden /> Resend report
              </Button>
            )}
            {refundable && can('orders.refund') && <RefundDialog order={o} onDone={refresh} />}
          </div>
        }
      />
      {o.pdfError && (
        <p role="alert" className="rounded-md border border-danger-600 bg-danger-50 p-3 text-sm">
          The PDF couldn’t be made ({o.pdfError}). “Resend report” tries again.
          {o.pricePkr > 0 && ' The buyer paid: refund them if it fails again.'}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Order</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Order ID</dt>
              <dd className="font-mono break-all">{o.id}</dd>
              <dt className="text-muted-foreground">Car</dt>
              <dd>
                <Link to={`/cars/${o.car.id}`} className="underline">
                  {o.car.regNo ?? 'No plate'} · {o.car.name ?? 'Unknown car'}
                  {o.car.year && ` ${o.car.year}`}
                </Link>
              </dd>
              <dt className="text-muted-foreground">Buyer</dt>
              <dd>
                <bdi>{o.buyerPhone ?? 'No phone given'}</bdi> ·{' '}
                {o.locale === 'ur' ? 'Urdu' : 'English'}
              </dd>
              <dt className="text-muted-foreground">Verification code</dt>
              <dd className="font-mono">{o.verifyCode ?? '—'}</dd>
              {o.refund && (
                <>
                  <dt className="text-muted-foreground">Refund</dt>
                  <dd>
                    {when(o.refund.at)} · ref <span className="font-mono">{o.refund.ref}</span> ·{' '}
                    {o.refund.reason}
                  </dd>
                </>
              )}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Payment</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            {o.paymentsLive
              ? null
              : 'Payments aren’t live yet (api/18): reports are free, so there are no payment attempts or provider callbacks to show.'}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="flex flex-col gap-2 text-sm" aria-label="Timeline">
            {orderTimeline(o).map((e, i) => (
              <li key={i} className="flex flex-col border-s-2 ps-3">
                <span className="font-medium">{e.text}</span>
                <span className="text-xs text-muted-foreground">
                  {when(e.at)}
                  {e.detail && ` · ${e.detail}`}
                </span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
