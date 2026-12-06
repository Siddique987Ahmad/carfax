import type { DealerStatus } from '@carfax/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  type Dealer,
  DEALER_STATUS_LABEL,
  fetchDealer,
  grantCredits,
  monthLabel,
  REASON_LABEL,
  updateDealer,
} from '@/lib/dealers';
import { rupees } from '@/lib/orders';
import { cn } from '@/lib/utils';
import { PlanFields } from './PlanFields';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });

function GrantDialog({ dealer, onDone }: { dealer: Dealer; onDone: () => Promise<unknown> }) {
  const [credits, setCredits] = useState('5');
  const id = useId();
  return (
    <ConfirmDialog
      trigger={<Button size="sm">Grant credits</Button>}
      title={`Grant credits to ${dealer.businessName}`}
      description="Extra report credits, on top of the plan. Like the plan’s, they expire at month end."
      body={
        <div className="grid gap-1">
          <Label htmlFor={id}>Credits</Label>
          <Input
            id={id}
            inputMode="numeric"
            value={credits}
            onChange={(e) => setCredits(e.target.value)}
          />
        </div>
      }
      confirmLabel="Grant"
      requireReason={{ label: 'Why' }}
      onConfirm={async (reason) => {
        const n = Number(credits);
        if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('Grant 1 to 1000 credits');
        const r = await grantCredits(dealer.id, n, reason!);
        toast.success(`Granted. Balance: ${r.balance}`);
        await onDone();
      }}
    />
  );
}

function EditPlanDialog({ dealer, onDone }: { dealer: Dealer; onDone: () => Promise<unknown> }) {
  const [plan, setPlan] = useState({
    businessName: dealer.businessName,
    planName: dealer.planName,
    monthlyCredits: dealer.monthlyCredits,
    pricePkr: dealer.pricePkr,
    verifiedBadge: dealer.verifiedBadge,
  });
  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="outline">
          Edit plan
        </Button>
      }
      title="Edit the plan"
      description="A new number of reports a month applies from next month."
      body={<PlanFields value={plan} onChange={setPlan} />}
      confirmLabel="Save"
      requireReason={{ label: 'Why' }}
      onConfirm={async (reason) => {
        await updateDealer(dealer.id, { ...plan, reason: reason! });
        toast.success('Plan saved');
        await onDone();
      }}
    />
  );
}

function StatusDialog(props: {
  dealer: Dealer;
  to: DealerStatus;
  label: string;
  onDone: () => Promise<unknown>;
}) {
  const NOTE: Record<DealerStatus, string> = {
    active: 'This month’s credits are added if they haven’t had them.',
    paused: 'No monthly credits while paused; the balance stays until month end.',
    closed: 'No more credits or grants. Their past reports stay.',
  };
  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="outline">
          {props.label}
        </Button>
      }
      title={`${props.label} ${props.dealer.businessName}?`}
      description={NOTE[props.to]}
      confirmLabel={props.label}
      destructive={props.to === 'closed'}
      requireReason={{ label: 'Why' }}
      onConfirm={async (reason) => {
        await updateDealer(props.dealer.id, { status: props.to, reason: reason! });
        toast.success(`Now ${DEALER_STATUS_LABEL[props.to].toLowerCase()}`);
        await props.onDone();
      }}
    />
  );
}

/** One dealer (admin/18): balance, use per month and the full credit ledger. */
export function DealerDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const dealer = useQuery({ queryKey: ['admin-dealer', id], queryFn: () => fetchDealer(id) });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-dealer', id] }),
      queryClient.invalidateQueries({ queryKey: ['admin-dealers'] }),
    ]);
  const back = (
    <Link to="/dealers" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <ArrowLeft className="size-4" aria-hidden /> Dealers
    </Link>
  );
  if (dealer.isPending) return <LoadingSkeleton rows={5} label="Loading dealer" />;
  if (dealer.isError)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorState error={dealer.error} onRetry={() => dealer.refetch()} />
      </div>
    );
  const d = dealer.data;

  return (
    <div className="flex flex-col gap-4">
      {back}
      <PageHeader
        title={d.businessName}
        description={
          <>
            <StatusBadge status={d.status} /> {d.planName} · {d.monthlyCredits} reports a month ·{' '}
            {rupees(d.pricePkr)} a month · <bdi>{d.phone}</bdi>
            {d.contactName && ` (${d.contactName})`}
            {d.verifiedBadge && ' · verified-history badge on'}
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {d.status !== 'closed' && <GrantDialog dealer={d} onDone={refresh} />}
            <EditPlanDialog
              key={[d.businessName, d.planName, d.monthlyCredits, d.pricePkr, d.verifiedBadge].join(
                '|',
              )}
              dealer={d}
              onDone={refresh}
            />
            {d.status === 'active' && (
              <StatusDialog dealer={d} to="paused" label="Pause" onDone={refresh} />
            )}
            {d.status !== 'active' && (
              <StatusDialog dealer={d} to="active" label="Reactivate" onDone={refresh} />
            )}
            {d.status !== 'closed' && (
              <StatusDialog dealer={d} to="closed" label="Close" onDone={refresh} />
            )}
          </div>
        }
      />
      <section aria-label="Credits" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-md border p-3">
          <p className="text-2xl font-semibold tabular-nums">{d.balance}</p>
          <p className="text-sm text-muted-foreground">Credits left</p>
        </div>
        <div className="rounded-md border p-3">
          <p className="text-2xl font-semibold tabular-nums">{d.usedThisMonth}</p>
          <p className="text-sm text-muted-foreground">Reports this month</p>
        </div>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>By month</CardTitle>
          </CardHeader>
          <CardContent>
            {d.months.length === 0 ? (
              <p className="text-sm text-muted-foreground">No credits yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="font-normal">Month</th>
                    <th className="font-normal">Added</th>
                    <th className="font-normal">Used</th>
                    <th className="font-normal">Expired</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {d.months.map((m) => (
                    <tr key={m.month}>
                      <td>{monthLabel(m.month)}</td>
                      <td>{m.added}</td>
                      <td>{m.used}</td>
                      <td>{m.expired}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Invoices</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Invoices come with payments (api/18). Until then the plan is billed outside the app.
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Credit history</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="flex flex-col divide-y" aria-label="Credit history">
            {d.ledger.map((l) => (
              <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{REASON_LABEL[l.reason]}</span>
                  {l.period && ` · ${monthLabel(l.period)}`}
                  {l.orderId && (
                    <>
                      {' · '}
                      <Link to={`/orders/${l.orderId}`} className="underline">
                        {l.regNo ?? 'order'}
                      </Link>
                    </>
                  )}
                  <span className="block text-xs text-muted-foreground">
                    {when(l.at)}
                    {l.by && ` · ${l.by}`}
                    {l.note && ` · ${l.note}`}
                  </span>
                </span>
                <span
                  className={cn(
                    'font-semibold tabular-nums',
                    l.change > 0 ? 'text-success-700' : 'text-muted-foreground',
                  )}
                >
                  {l.change > 0 ? `+${l.change}` : l.change}
                </span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
