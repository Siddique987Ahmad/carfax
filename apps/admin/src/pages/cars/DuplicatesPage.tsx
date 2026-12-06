import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useCan } from '@/auth/session';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { type DuplicatePair, dismissPair, fetchDuplicates, REASON_LABELS } from '@/lib/merges';

const label = (c: DuplicatePair['a']) =>
  `${c.regNo ?? c.chassisNo ?? 'No plate'} · ${c.name ?? 'Unknown'}${c.year ? ` ${c.year}` : ''} · ${c.jobs} jobs`;

/** Cars that may be the same vehicle (admin/13): compare and merge, or dismiss. */
export function DuplicatesPage() {
  const can = useCan();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['admin-duplicates'], queryFn: fetchDuplicates });
  const dismiss = useMutation({
    mutationFn: (v: { pair: DuplicatePair; note: string }) =>
      dismissPair(v.pair.a.id, v.pair.b.id, v.note),
    meta: { silent: true },
    onSuccess: async () => {
      toast.success('Won’t be suggested again');
      await queryClient.invalidateQueries({ queryKey: ['admin-duplicates'] });
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <Link to="/cars" className="text-sm text-muted-foreground">
        ← Cars
      </Link>
      <PageHeader
        title="Possible duplicates"
        description="Pairs of cars that may be the same vehicle. Compare them before merging."
      />
      {list.isPending ? (
        <LoadingSkeleton rows={3} label="Loading suggestions" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No likely duplicates" />
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Possible duplicates">
          {list.data.items.map((p) => {
            // Keep the car with more history; the other merges into it.
            const [keep, merge] = p.b.jobs > p.a.jobs ? [p.b, p.a] : [p.a, p.b];
            return (
              <li key={`${p.a.id}-${p.b.id}`} className="flex flex-col gap-2 rounded-md border p-3">
                <p className="text-xs text-muted-foreground">
                  {REASON_LABELS[p.reason] ?? p.reason}
                </p>
                <p className="text-sm">
                  <Link to={`/cars/${p.a.id}`} className="underline">
                    {label(p.a)}
                  </Link>
                  <br />
                  <Link to={`/cars/${p.b.id}`} className="underline">
                    {label(p.b)}
                  </Link>
                </p>
                {can('cars.edit') && (
                  <div className="flex gap-2">
                    <Button asChild size="sm">
                      <Link to={`/cars/merge?keep=${keep.id}&merge=${merge.id}`}>
                        Compare and merge
                      </Link>
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="outline">
                          Not the same car
                        </Button>
                      }
                      title="Not the same car?"
                      description="This pair won’t be suggested again."
                      confirmLabel="Dismiss"
                      requireReason={{ label: 'How do you know?' }}
                      onConfirm={(note) => dismiss.mutateAsync({ pair: p, note: note! })}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
