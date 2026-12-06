import { CITIES } from '@carfax/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { X } from 'lucide-react';
import { useNavigate } from 'react-router';
import { DataList } from '@/components/DataList';
import { FilterBar } from '@/components/FilterBar';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useUrlState } from '@/hooks/useUrlState';
import {
  fetchFlagged,
  fetchFlaggedCounts,
  FLAG_CODES,
  FLAGGED_PAGE_SIZE,
  type FlaggedJob,
  flagDescription,
  flagLabel,
  isOverdue,
  waitingLabel,
} from '@/lib/jobs';
import { cn } from '@/lib/utils';

function Flags({ codes }: { codes: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {codes.map((c) => (
        <Badge key={c} variant="outline" title={flagDescription(c)}>
          {flagLabel(c)}
        </Badge>
      ))}
    </span>
  );
}

function Waiting({ job }: { job: FlaggedJob }) {
  const overdue = isOverdue(job.flaggedAt);
  return (
    <span className={cn('whitespace-nowrap', overdue && 'font-medium text-warning-700')}>
      {waitingLabel(job.flaggedAt)}
    </span>
  );
}

/**
 * Every job the automatic checks flagged (admin/09), oldest first: a flagged job stays out of
 * reports until reviewed. Tabs per flag code, with counts; past a day, the wait turns amber.
 */
export function FlaggedJobsPage() {
  const navigate = useNavigate();
  const [q, setQ] = useUrlState({ code: '', city: '', garage: '', page: 1 });
  const filters = { code: q.code, city: q.city, garageId: q.garage };
  const list = useQuery({
    queryKey: ['flagged-jobs', filters, q.page],
    queryFn: () => fetchFlagged(filters, q.page),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    meta: { silent: true },
  });
  const counts = useQuery({
    queryKey: ['flagged-counts', { city: q.city, garageId: q.garage }],
    queryFn: () => fetchFlaggedCounts({ city: q.city, garageId: q.garage }),
    refetchInterval: 60_000,
    meta: { silent: true },
  });
  const garageName = list.data?.items.find((j) => j.garage.id === q.garage)?.garage.name;

  const col = createColumnHelper<FlaggedJob>();
  const columns = [
    col.accessor('flaggedAt', { header: 'Waiting', cell: (c) => <Waiting job={c.row.original} /> }),
    col.accessor('codes', { header: 'Flags', cell: (c) => <Flags codes={c.getValue()} /> }),
    col.accessor('regNo', {
      header: 'Car',
      cell: (c) => (
        <div>
          <p className="font-medium">{c.getValue() ?? '—'}</p>
          <p className="text-xs text-muted-foreground">
            {[c.row.original.car.name, c.row.original.car.year].filter(Boolean).join(' ')}
          </p>
        </div>
      ),
    }),
    col.accessor('garage', {
      header: 'Garage',
      cell: (c) => (
        <button
          type="button"
          className="text-start hover:underline"
          title="Only this garage"
          onClick={(e) => {
            e.stopPropagation();
            setQ({ garage: c.getValue().id });
          }}
        >
          {c.getValue().name}
          <span className="block text-xs text-muted-foreground">{c.getValue().city}</span>
        </button>
      ),
    }),
    col.accessor('serviceDate', { header: 'Service date' }),
  ];

  const tabs = [
    { value: '', label: 'All', count: counts.data?.total },
    ...FLAG_CODES.map((code) => ({
      value: code,
      label: flagLabel(code),
      count: counts.data?.byCode[code],
    })),
  ].filter((tab) => tab.value === '' || tab.value === q.code || (tab.count ?? 0) > 0);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Flagged jobs"
        description="Jobs the automatic checks stopped. They stay out of reports until reviewed."
      />
      <nav aria-label="Flag" className="flex gap-1 overflow-x-auto border-b">
        {tabs.map((tab) => (
          <button
            key={tab.value || 'all'}
            type="button"
            aria-current={q.code === tab.value ? 'page' : undefined}
            title={tab.value ? flagDescription(tab.value) : undefined}
            onClick={() => setQ({ code: tab.value })}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap',
              q.code === tab.value
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{tab.count}</span>
            )}
          </button>
        ))}
      </nav>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="flex-1">
          <FilterBar
            filters={[
              {
                key: 'city',
                label: 'City',
                value: q.city,
                onChange: (city) => setQ({ city }),
                options: CITIES.map((c) => ({ value: c, label: c })),
              },
            ]}
            onClear={() => setQ({ city: '', garage: '' })}
          />
        </div>
        {q.garage && (
          <Button variant="outline" size="sm" onClick={() => setQ({ garage: '' })}>
            Garage: {garageName ?? 'one garage'} <X aria-label="Show every garage" />
          </Button>
        )}
      </div>
      <DataList
        columns={columns}
        rows={list.data?.items}
        getRowId={(j) => j.id}
        onRowClick={(j) => void navigate(`/jobs/${j.id}`)}
        total={list.data?.total}
        page={q.page}
        pageSize={FLAGGED_PAGE_SIZE}
        onPageChange={(page) => setQ({ page })}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        empty={
          q.code || q.city || q.garage
            ? { title: 'Nothing flagged here', description: 'Try another tab or filter.' }
            : { title: 'All clear', description: 'No flagged jobs are waiting for review.' }
        }
        renderCard={(j) => (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">{j.regNo ?? '—'}</p>
              <Waiting job={j} />
            </div>
            <p className="text-sm text-muted-foreground">
              {j.garage.name}, {j.garage.city} · {j.serviceDate}
            </p>
            <Flags codes={j.codes} />
          </div>
        )}
      />
    </div>
  );
}
