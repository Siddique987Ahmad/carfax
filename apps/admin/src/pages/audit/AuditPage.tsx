import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUrlState } from '@/hooks/useUrlState';
import {
  AUDIT_PAGE_SIZE,
  type AuditEntry,
  auditDiff,
  entityLink,
  fetchAudit,
  fetchAuditFilters,
} from '@/lib/audit';
import { cn } from '@/lib/utils';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'medium' });
const selectClass = 'h-9 rounded-md border bg-background px-2 text-sm';

function Diff({ entry }: { entry: AuditEntry }) {
  const rows = auditDiff(entry.before, entry.after);
  if (rows.length === 0)
    return <p className="text-sm text-muted-foreground">No values recorded.</p>;
  return (
    <table className="w-full text-sm" aria-label="Changes">
      <thead className="text-left text-xs text-muted-foreground">
        <tr>
          <th className="py-1 font-normal">Field</th>
          <th className="py-1 font-normal">Before</th>
          <th className="py-1 font-normal">After</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.field}
            className={cn('align-top', r.changed && 'bg-warning-50')}
            data-changed={r.changed}
          >
            <td className="py-1 pe-2 font-mono text-xs">{r.field}</td>
            <td className={cn('py-1 pe-2 break-all', r.changed && 'text-danger-700 line-through')}>
              {r.before}
            </td>
            <td className={cn('py-1 break-all', r.changed && 'font-medium text-success-700')}>
              {r.after}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Entry({ entry }: { entry: AuditEntry }) {
  const [open, setOpen] = useState(false);
  const link = entityLink(entry.entity, entry.entityId);
  return (
    <li className="flex flex-col gap-2 py-2">
      <button
        type="button"
        className="flex items-start gap-2 text-left"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? (
          <ChevronDown className="mt-0.5 size-4 shrink-0" aria-hidden />
        ) : (
          <ChevronRight className="mt-0.5 size-4 shrink-0" aria-hidden />
        )}
        <span className="flex flex-col">
          <span>
            <span className="font-mono text-sm font-medium">{entry.action}</span>
            <span className="text-sm text-muted-foreground">
              {' '}
              by {entry.actor ? (entry.actor.name ?? entry.actor.phone) : 'the system'}
            </span>
          </span>
          <span className="text-xs text-muted-foreground">
            {when(entry.at)}
            {entry.note && ` · ${entry.note}`}
          </span>
        </span>
      </button>
      {open && (
        <div className="ms-6 flex flex-col gap-2">
          <p className="text-sm">
            {entry.entity}
            {entry.entityId && (
              <>
                {' '}
                {link ? (
                  <Link to={link} className="font-mono underline">
                    {entry.entityId}
                  </Link>
                ) : (
                  <span className="font-mono">{entry.entityId}</span>
                )}
              </>
            )}
          </p>
          <Diff entry={entry} />
        </div>
      )}
    </li>
  );
}

/**
 * The audit log (admin/20), super admins only and read-only: who changed what, when, and the
 * values before and after. Filters live in the URL, so the garage, car and job pages link here.
 */
export function AuditPage() {
  const [q, setQ] = useUrlState({
    actor: '',
    entity: '',
    entityId: '',
    action: '',
    from: '',
    to: '',
    page: 1,
  });
  const filters = useQuery({ queryKey: ['audit-filters'], queryFn: fetchAuditFilters });
  const log = useQuery({
    queryKey: ['audit', q],
    queryFn: () => fetchAudit(q, q.page),
  });
  const set = (patch: Partial<typeof q>) => setQ({ ...patch, page: 1 });
  const pages = log.data ? Math.max(1, Math.ceil(log.data.total / AUDIT_PAGE_SIZE)) : 1;
  const areas = [...new Set((filters.data?.actions ?? []).map((a) => a.split('.')[0] + '.'))];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Audit log"
        description="Who changed what and when. Nothing here can be edited or deleted."
      />
      <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Filters">
        <select
          aria-label="Who"
          className={selectClass}
          value={q.actor}
          onChange={(e) => set({ actor: e.target.value })}
        >
          <option value="">Anyone</option>
          <option value="system">The system</option>
          {filters.data?.actors.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name ?? a.phone}
            </option>
          ))}
        </select>
        <select
          aria-label="Record"
          className={selectClass}
          value={q.entity}
          onChange={(e) => set({ entity: e.target.value, entityId: '' })}
        >
          <option value="">Any record</option>
          {filters.data?.entities.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
        <select
          aria-label="Action"
          className={selectClass}
          value={q.action}
          onChange={(e) => set({ action: e.target.value })}
        >
          <option value="">Any action</option>
          {areas.map((a) => (
            <option key={a} value={a}>
              {a}* (all)
            </option>
          ))}
          {filters.data?.actions.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <Input
          aria-label="From"
          type="date"
          className="w-auto"
          value={q.from}
          onChange={(e) => set({ from: e.target.value })}
        />
        <Input
          aria-label="To"
          type="date"
          className="w-auto"
          value={q.to}
          onChange={(e) => set({ to: e.target.value })}
        />
        {Object.entries(q).some(([k, v]) => k !== 'page' && v) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setQ({ actor: '', entity: '', entityId: '', action: '', from: '', to: '', page: 1 })
            }
          >
            Clear
          </Button>
        )}
      </div>
      {q.entityId && (
        <p className="text-sm">
          History of one {q.entity || 'record'}: <span className="font-mono">{q.entityId}</span>
        </p>
      )}
      {log.isPending ? (
        <LoadingSkeleton rows={6} label="Loading the log" />
      ) : log.isError ? (
        <ErrorState error={log.error} onRetry={() => log.refetch()} />
      ) : log.data.items.length === 0 ? (
        <EmptyState title="Nothing logged" description="No entries match these filters." />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {log.data.total.toLocaleString('en-PK')} entries
          </p>
          <ol className="flex flex-col divide-y rounded-md border px-3" aria-label="Audit entries">
            {log.data.items.map((e) => (
              <Entry key={e.id} entry={e} />
            ))}
          </ol>
          {pages > 1 && (
            <div className="flex items-center gap-2 text-sm">
              <Button
                variant="outline"
                size="sm"
                disabled={q.page <= 1}
                onClick={() => setQ({ page: q.page - 1 })}
              >
                Previous
              </Button>
              Page {q.page} of {pages}
              <Button
                variant="outline"
                size="sm"
                disabled={q.page >= pages}
                onClick={() => setQ({ page: q.page + 1 })}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
