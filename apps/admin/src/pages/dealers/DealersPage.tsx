import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUrlState } from '@/hooks/useUrlState';
import { createDealer, type DealerPlan, fetchDealers } from '@/lib/dealers';
import { rupees } from '@/lib/orders';
import { errorMessage } from '@/lib/query';
import { cn } from '@/lib/utils';
import { PlanFields } from './PlanFields';

const BLANK: DealerPlan = {
  businessName: '',
  planName: '',
  monthlyCredits: 20,
  pricePkr: 0,
  verifiedBadge: false,
};
const FILTERS = [
  { value: '', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'closed', label: 'Closed' },
];

function AddDealerDialog({ onDone }: { onDone: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [contact, setContact] = useState({ phone: '', name: '' });
  const [plan, setPlan] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok =
    contact.phone.trim().length >= 10 &&
    contact.name.trim().length >= 2 &&
    plan.businessName.trim().length >= 2 &&
    plan.planName.trim().length >= 2;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await createDealer({
        ...plan,
        businessName: plan.businessName.trim(),
        planName: plan.planName.trim(),
        phone: contact.phone.trim(),
        name: contact.name.trim(),
      });
      toast.success(`Dealer added with ${r.balance} credits for this month`);
      setOpen(false);
      setContact({ phone: '', name: '' });
      setPlan(BLANK);
      await onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden /> Add dealer
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a dealer</DialogTitle>
          <DialogDescription>
            They sign in on the website with this number. This month’s credits are added now.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="dealer-phone">Mobile number</Label>
            <Input
              id="dealer-phone"
              inputMode="tel"
              placeholder="0300 1234567"
              value={contact.phone}
              onChange={(e) => setContact({ ...contact, phone: e.target.value })}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dealer-name">Contact name</Label>
            <Input
              id="dealer-name"
              value={contact.name}
              onChange={(e) => setContact({ ...contact, name: e.target.value })}
            />
          </div>
        </div>
        <PlanFields value={plan} onChange={setPlan} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!ok || busy}>
            {busy ? 'Adding…' : 'Add dealer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Dealers on the monthly plan (admin/18): balance and this month's use at a glance. */
export function DealersPage() {
  const [q, setQ] = useUrlState({ q: '', status: '' });
  const queryClient = useQueryClient();
  const dealers = useQuery({
    queryKey: ['admin-dealers', q.q, q.status],
    queryFn: () => fetchDealers(q),
  });
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Dealers"
        description="Monthly plans, report credits and the verified-history badge."
        actions={
          <AddDealerDialog
            onDone={() => queryClient.invalidateQueries({ queryKey: ['admin-dealers'] })}
          />
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Business name or phone"
          placeholder="Business name or phone"
          defaultValue={q.q}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setQ({ q: e.currentTarget.value.trim() });
          }}
          className="max-w-xs"
        />
        <div role="tablist" aria-label="Status" className="flex gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              role="tab"
              type="button"
              aria-selected={q.status === f.value}
              onClick={() => setQ({ status: f.value })}
              className={cn(
                'rounded-md px-3 py-1 text-sm',
                q.status === f.value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {dealers.isPending ? (
        <LoadingSkeleton rows={4} label="Loading dealers" />
      ) : dealers.isError ? (
        <ErrorState error={dealers.error} onRetry={() => dealers.refetch()} />
      ) : dealers.data.items.length === 0 ? (
        <EmptyState title="No dealers yet" description="Add one when a plan is agreed." />
      ) : (
        <ul className="flex flex-col divide-y rounded-md border" aria-label="Dealers">
          {dealers.data.items.map((d) => (
            <li key={d.id}>
              <Link
                to={`/dealers/${d.id}`}
                className="flex flex-col gap-1 p-3 hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between"
              >
                <span>
                  <span className="flex items-center gap-1.5 font-medium">
                    {d.businessName}
                    {d.verifiedBadge && (
                      <BadgeCheck className="size-4 text-success-700" aria-label="Verified badge" />
                    )}
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    {d.planName} · {d.monthlyCredits} a month · {rupees(d.pricePkr)} ·{' '}
                    <bdi>{d.phone}</bdi>
                  </span>
                </span>
                <span className="flex items-center gap-3 text-sm">
                  <span className="tabular-nums">
                    {d.balance} left · {d.usedThisMonth} used this month
                  </span>
                  <StatusBadge status={d.status} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
