import { CITIES } from '@carfax/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { createColumnHelper } from '@tanstack/react-table';
import { DataList } from '@/components/DataList';
import { FilterBar } from '@/components/FilterBar';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useUrlState } from '@/hooks/useUrlState';
import {
  fetchGarages,
  type GarageListParams,
  type GarageRow,
  type GarageSort,
  GARAGES_PAGE_SIZE,
  isStale,
  lastJobLabel,
} from '@/lib/garages';
import { cn } from '@/lib/utils';

const TABS = [
  { value: 'pending', label: 'Pending' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'all', label: 'All' },
] as const;
const SORTS: { value: GarageSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'most_jobs', label: 'Most jobs (7 days)' },
  { value: 'least_active', label: 'Least recent activity' },
];

function LastJob({ garage }: { garage: GarageRow }) {
  const stale = isStale(garage);
  return (
    <span className={cn(stale && 'font-medium text-warning-700')}>
      {lastJobLabel(garage.lastJobDate)}
      {stale && <span className="sr-only"> (may have stopped logging)</span>}
    </span>
  );
}

const col = createColumnHelper<GarageRow>();
const columns = [
  col.accessor('name', {
    header: 'Garage',
    cell: (c) => (
      <div className="min-w-0">
        <p className="truncate font-medium">{c.getValue()}</p>
        <p className="text-xs text-muted-foreground">
          {c.row.original.ownerName ?? 'Owner'} · <bdi>{c.row.original.ownerPhone}</bdi>
        </p>
      </div>
    ),
  }),
  col.accessor('city', { header: 'City' }),
  col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
  col.accessor('jobsLast7Days', { header: 'Jobs (7 days)' }),
  col.accessor('lastJobDate', {
    header: 'Last job',
    cell: (c) => <LastJob garage={c.row.original} />,
  }),
  col.accessor('trustScore', { header: 'Trust' }),
  col.accessor('createdAt', {
    header: 'Signed up',
    cell: (c) => new Date(c.getValue()).toLocaleDateString('en-PK', { dateStyle: 'medium' }),
  }),
];

/**
 * Every garage (admin/07). Opens on Pending, newest first, so new sign-ups are seen; the last-job
 * column turns amber for an active garage that hasn't logged in 14 days. A row opens the garage.
 */
export function GaragesPage() {
  const navigate = useNavigate();
  const [q, setQ] = useUrlState({
    status: 'pending',
    city: '',
    search: '',
    sort: 'newest',
    page: 1,
  });
  const params: GarageListParams = {
    status: q.status as GarageListParams['status'],
    city: q.city,
    q: q.search,
    sort: q.sort as GarageSort,
    page: q.page,
  };
  const garages = useQuery({
    queryKey: ['admin-garages', params],
    queryFn: () => fetchGarages(params),
    placeholderData: keepPreviousData,
    meta: { silent: true },
  });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Garages"
        description="New sign-ups to approve, and how active each garage is."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/garages/risk">Garages to check</Link>
          </Button>
        }
      />
      <nav aria-label="Status" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            aria-current={q.status === tab.value ? 'page' : undefined}
            onClick={() => setQ({ status: tab.value })}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap',
              q.status === tab.value
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      <div className="flex flex-col gap-2 md:flex-row md:items-start">
        <div className="flex-1">
          <FilterBar
            search={{
              value: q.search,
              onChange: (search) => setQ({ search }, { replace: true }),
              placeholder: 'Name or owner’s phone',
            }}
            filters={[
              {
                key: 'city',
                label: 'City',
                value: q.city,
                onChange: (city) => setQ({ city }),
                options: CITIES.map((c) => ({ value: c, label: c })),
              },
            ]}
            onClear={() => setQ({ search: '', city: '' })}
          />
        </div>
        <Select value={q.sort} onValueChange={(sort) => setQ({ sort })}>
          <SelectTrigger className="w-full md:w-56" aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <DataList
        columns={columns}
        rows={garages.data?.items}
        getRowId={(g) => g.id}
        onRowClick={(g) => void navigate(`/garages/${g.id}`)}
        total={garages.data?.total}
        page={q.page}
        pageSize={GARAGES_PAGE_SIZE}
        onPageChange={(page) => setQ({ page })}
        isLoading={garages.isPending}
        error={garages.error}
        onRetry={() => void garages.refetch()}
        empty={
          q.status === 'pending' && !q.search && !q.city
            ? { title: 'No garages waiting', description: 'New sign-ups show up here.' }
            : { title: 'No garages match', description: 'Try another tab or filter.' }
        }
        renderCard={(g) => (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-semibold">{g.name}</p>
              <p className="text-sm text-muted-foreground">
                {g.city} · <bdi>{g.ownerPhone}</bdi>
              </p>
              <p className="text-sm">
                {g.jobsLast7Days} jobs this week · last <LastJob garage={g} />
              </p>
            </div>
            <StatusBadge status={g.status} />
          </div>
        )}
      />
    </div>
  );
}
