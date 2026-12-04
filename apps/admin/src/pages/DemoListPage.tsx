import { createColumnHelper } from '@tanstack/react-table';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataList } from '@/components/DataList';
import { FilterBar } from '@/components/FilterBar';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { useUrlState } from '@/hooks/useUrlState';
import { DEMO_GARAGES, type DemoGarage } from './demo-data';

export const DEMO_PAGE_SIZE = 10;
const col = createColumnHelper<DemoGarage>();
const columns = [
  col.accessor('name', { header: 'Garage', enableSorting: true }),
  col.accessor('city', { header: 'City', enableSorting: true }),
  col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
  col.accessor('jobs', { header: 'Jobs', enableSorting: true }),
  col.accessor('trustScore', { header: 'Trust', enableSorting: true }),
];

/**
 * Every shared piece working together on made-up data (admin/02): filters, sorting and the page in
 * the URL, table or cards by width, and a confirm dialog that needs a reason. Real screens copy this.
 */
export function DemoListPage() {
  const [q, setQ] = useUrlState({
    page: 1,
    search: '',
    status: '',
    city: '',
    sort: '',
    dir: 'asc',
  });

  // What the API will do from admin/03: filter, sort, page.
  const filtered = DEMO_GARAGES.filter(
    (g) =>
      (!q.search || g.name.toLowerCase().includes(q.search.toLowerCase())) &&
      (!q.status || g.status === q.status) &&
      (!q.city || g.city === q.city),
  );
  const sortKey = q.sort as keyof DemoGarage | '';
  const sorted = sortKey
    ? [...filtered].sort((a, b) => {
        const order = a[sortKey] < b[sortKey] ? -1 : a[sortKey] > b[sortKey] ? 1 : 0;
        return q.dir === 'desc' ? -order : order;
      })
    : filtered;
  const rows = sorted.slice((q.page - 1) * DEMO_PAGE_SIZE, q.page * DEMO_PAGE_SIZE);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="UI demo"
        description="Made-up garages, to try the shared list, filters and dialogs."
        actions={
          <ConfirmDialog
            trigger={<Button variant="destructive">Suspend a garage…</Button>}
            title="Suspend Ali Motors?"
            description="Its jobs stop being accepted until it's reactivated. The garage sees the reason."
            confirmLabel="Suspend"
            destructive
            requireReason={{ label: 'Why are you suspending it?', minLength: 10 }}
            onConfirm={(reason) => {
              toast.success(`Suspended (demo). Reason: ${reason}`);
            }}
          />
        }
      />
      <FilterBar
        search={{
          value: q.search,
          onChange: (search) => setQ({ search }, { replace: true }),
          placeholder: 'Search garages',
        }}
        filters={[
          {
            key: 'status',
            label: 'Status',
            value: q.status,
            onChange: (status) => setQ({ status }),
            options: [
              { value: 'pending', label: 'Pending' },
              { value: 'active', label: 'Active' },
              { value: 'suspended', label: 'Suspended' },
            ],
          },
          {
            key: 'city',
            label: 'City',
            value: q.city,
            onChange: (city) => setQ({ city }),
            options: [...new Set(DEMO_GARAGES.map((g) => g.city))]
              .sort()
              .map((c) => ({ value: c, label: c })),
          },
        ]}
        onClear={() => setQ({ search: '', status: '', city: '' })}
      />
      <DataList
        columns={columns}
        rows={rows}
        getRowId={(g) => g.id}
        total={filtered.length}
        page={q.page}
        pageSize={DEMO_PAGE_SIZE}
        onPageChange={(page) => setQ({ page })}
        sort={q.sort ? { id: q.sort, desc: q.dir === 'desc' } : null}
        onSortChange={(s) => setQ({ sort: s?.id ?? '', dir: s?.desc ? 'desc' : 'asc' })}
        empty={{ title: 'No garages match', description: 'Try other filters.' }}
        renderCard={(g) => (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-semibold">{g.name}</p>
              <p className="text-sm text-muted-foreground">
                {g.city} · {g.jobs} jobs · trust {g.trustScore}
              </p>
            </div>
            <StatusBadge status={g.status} />
          </div>
        )}
      />
    </div>
  );
}
