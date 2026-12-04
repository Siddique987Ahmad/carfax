import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  type SortingState,
  useReactTable,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, LoadingSkeleton } from './states';

export interface Sort {
  id: string;
  desc: boolean;
}

export interface DataListProps<T> {
  /** Columns for the desktop table. Sorting is opt-in per column (`enableSorting: true`). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  columns: ColumnDef<T, any>[];
  /** This page's rows; undefined while the first load is running. */
  rows: T[] | undefined;
  getRowId: (row: T) => string;
  /** One row as a card, for phones. */
  renderCard: (row: T) => ReactNode;
  onRowClick?: (row: T) => void;
  /** All rows across pages, for "Page 2 of 7"; unknown hides the count. */
  total?: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  sort?: Sort | null;
  onSortChange?: (sort: Sort | null) => void;
  isLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: { title: string; description?: ReactNode };
}

/**
 * Every list in the admin panel (admin/02): a table from the `md` breakpoint (768 px) up, a card
 * per row below it. Paging and sorting are done by the caller (the API, from admin/03), so the
 * table only lays out what it's given. Loading, error and empty states are built in.
 */
export function DataList<T>(props: DataListProps<T>) {
  const sorting: SortingState = props.sort ? [props.sort] : [];
  // TanStack Table v8 returns functions the React Compiler can't memoize, so it skips this
  // component (a known limitation; it still works, just without automatic memoization).
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: props.rows ?? [],
    columns: props.columns,
    getRowId: props.getRowId,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
    defaultColumn: { enableSorting: false },
    state: { sorting },
  });

  if (props.error) return <ErrorState error={props.error} onRetry={props.onRetry} />;
  if (!props.rows) return <LoadingSkeleton />;
  if (!props.rows.length)
    return (
      <EmptyState
        title={props.empty?.title ?? 'Nothing here'}
        description={props.empty?.description}
      />
    );

  const pages =
    props.total === undefined ? undefined : Math.max(1, Math.ceil(props.total / props.pageSize));
  const toggleSort = (id: string) => {
    if (!props.onSortChange) return;
    const current = props.sort?.id === id ? props.sort : null;
    props.onSortChange(!current ? { id, desc: false } : !current.desc ? { id, desc: true } : null);
  };
  const rowProps = (row: T) =>
    props.onRowClick
      ? {
          role: 'link' as const,
          tabIndex: 0,
          className: 'cursor-pointer',
          onClick: () => props.onRowClick!(row),
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === 'Enter') props.onRowClick!(row);
          },
        }
      : {};

  return (
    <div
      className={cn('flex flex-col gap-3', props.isLoading && 'opacity-60')}
      aria-busy={props.isLoading}
    >
      <div className="hidden rounded-lg border md:block" data-testid="datalist-table">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id}>
                {group.headers.map((header) => {
                  const canSort = header.column.getCanSort() && props.onSortChange;
                  const dir =
                    props.sort?.id === header.column.id
                      ? props.sort.desc
                        ? 'descending'
                        : 'ascending'
                      : undefined;
                  const label = flexRender(header.column.columnDef.header, header.getContext());
                  return (
                    <TableHead key={header.id} aria-sort={dir ?? (canSort ? 'none' : undefined)}>
                      {canSort ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-foreground"
                          onClick={() => toggleSort(header.column.id)}
                        >
                          {label}
                          {dir === 'ascending' ? (
                            <ArrowUp className="size-3.5" aria-hidden />
                          ) : dir === 'descending' ? (
                            <ArrowDown className="size-3.5" aria-hidden />
                          ) : (
                            <ArrowUpDown className="size-3.5 opacity-50" aria-hidden />
                          )}
                        </button>
                      ) : (
                        label
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id} {...rowProps(row.original)}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col gap-2 md:hidden" data-testid="datalist-cards">
        {props.rows.map((row) => (
          <li
            key={props.getRowId(row)}
            {...rowProps(row)}
            className={cn('rounded-lg border bg-card p-3', props.onRowClick && 'cursor-pointer')}
          >
            {props.renderCard(row)}
          </li>
        ))}
      </ul>

      <nav className="flex items-center justify-between gap-2 text-sm" aria-label="Pages">
        <span className="text-muted-foreground">
          Page {props.page}
          {pages !== undefined && ` of ${pages}`}
          {props.total !== undefined && ` · ${props.total.toLocaleString('en-PK')} in all`}
        </span>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => props.onPageChange(props.page - 1)}
            disabled={props.page <= 1}
          >
            <ChevronLeft aria-hidden /> Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => props.onPageChange(props.page + 1)}
            disabled={
              pages !== undefined ? props.page >= pages : props.rows.length < props.pageSize
            }
          >
            Next <ChevronRight aria-hidden />
          </Button>
        </div>
      </nav>
    </div>
  );
}
