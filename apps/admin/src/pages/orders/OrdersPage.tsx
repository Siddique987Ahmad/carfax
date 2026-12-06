import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Search } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { DataList } from '@/components/DataList';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUrlState } from '@/hooks/useUrlState';
import { fetchOrders, ORDER_FILTERS, type OrderRow, pkr, STAGE_LABEL } from '@/lib/orders';
import { cn } from '@/lib/utils';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });
const carLine = (o: OrderRow) =>
  `${o.car.regNo ?? 'No plate'} · ${o.car.name ?? 'Unknown car'}${o.car.year ? ` ${o.car.year}` : ''}`;

const columns: ColumnDef<OrderRow>[] = [
  {
    header: 'Order',
    cell: ({ row }) => <span className="font-mono">{row.original.id.slice(0, 8)}</span>,
  },
  { header: 'Car', cell: ({ row }) => carLine(row.original) },
  { header: 'Buyer', cell: ({ row }) => <bdi>{row.original.buyerPhone ?? '—'}</bdi> },
  { header: 'Price', cell: ({ row }) => pkr(row.original.pricePkr) },
  {
    header: 'Status',
    cell: ({ row }) => (
      <span className="flex flex-col items-start gap-0.5">
        <StatusBadge status={row.original.status} />
        <span className="text-xs text-muted-foreground">{STAGE_LABEL[row.original.stage]}</span>
      </span>
    ),
  },
  { header: 'Ordered', cell: ({ row }) => when(row.original.createdAt) },
];

/**
 * Report orders (admin/17): search by what the customer quotes (order ID, phone or plate),
 * filter by status. Search, filter and page live in the URL.
 */
export function OrdersPage() {
  const [q, setQ] = useUrlState({ q: '', status: '', page: 1 });
  const [draft, setDraft] = useState(q.q);
  const navigate = useNavigate();
  const orders = useQuery({
    queryKey: ['admin-orders', q.q, q.status, q.page],
    queryFn: () => fetchOrders(q),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQ({ q: draft.trim(), page: 1 });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Orders"
        description="Find a report order by order ID, the buyer’s phone or the car’s plate."
      />
      <form onSubmit={submit} role="search" className="flex gap-2">
        <Input
          aria-label="Order ID, phone or plate"
          placeholder="Order ID, 0300 1234567 or LEA-1234"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="max-w-md"
        />
        <Button type="submit">
          <Search aria-hidden /> Search
        </Button>
      </form>
      <div role="tablist" aria-label="Status" className="flex flex-wrap gap-1">
        {ORDER_FILTERS.map((f) => (
          <button
            key={f.value}
            role="tab"
            type="button"
            aria-selected={q.status === f.value}
            onClick={() => setQ({ status: f.value, page: 1 })}
            className={cn(
              'rounded-md px-3 py-1 text-sm',
              q.status === f.value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
            )}
          >
            {f.label}
          </button>
        ))}
      </div>
      <DataList
        columns={columns}
        rows={orders.data?.items}
        getRowId={(o) => o.id}
        onRowClick={(o) => void navigate(`/orders/${o.id}`)}
        total={orders.data?.total}
        page={q.page}
        pageSize={orders.data?.pageSize ?? 25}
        onPageChange={(page) => setQ({ page })}
        isLoading={orders.isPending}
        error={orders.error}
        onRetry={() => void orders.refetch()}
        empty={{
          title: 'No orders found',
          description: q.q ? 'Check the order ID, phone or plate.' : 'Orders show up here.',
        }}
        renderCard={(o) => (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold">{carLine(o)}</p>
              <p className="text-sm text-muted-foreground">
                <span className="font-mono">{o.id.slice(0, 8)}</span> ·{' '}
                <bdi>{o.buyerPhone ?? 'no phone'}</bdi> · {pkr(o.pricePkr)}
              </p>
              <p className="text-sm">{STAGE_LABEL[o.stage]}</p>
            </div>
            <StatusBadge status={o.status} />
          </div>
        )}
      />
    </div>
  );
}
