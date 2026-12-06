import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useCan } from '@/auth/session';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { actionLabel, type CarDetail, describeValue, fieldLabel } from '@/lib/cars';
import { undoMerge } from '@/lib/merges';

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });

/** Every correction and decision on the car and its jobs (admin/12): old → new, who, and why. */
export function CarHistory({ car }: { car: CarDetail }) {
  const can = useCan();
  const queryClient = useQueryClient();
  if (car.history.length === 0)
    return <p className="text-sm text-muted-foreground">No changes by the team yet.</p>;
  const jobDate = Object.fromEntries(car.jobs.map((j) => [j.id, j.serviceDate]));
  return (
    <ol className="flex flex-col divide-y" aria-label="Change history">
      {car.history.map((h, i) => {
        const keys = Object.keys(h.after ?? {}).filter(
          (k) => h.before && k in h.before && k !== 'totalPkr',
        );
        return (
          <li key={i} className="flex flex-col gap-1 py-2 text-sm">
            <p>
              <span className="font-medium">{actionLabel(h.action)}</span>
              {h.entity === 'job' && jobDate[h.entityId] && ` · job of ${jobDate[h.entityId]}`}
              <span className="text-muted-foreground">
                {' '}
                · {h.by ?? 'System'}, {dateTime(h.at)}
              </span>
            </p>
            {keys.length > 0 && (
              <ul className="flex flex-col">
                {keys.map((k) => (
                  <li key={k}>
                    {fieldLabel(k)}:{' '}
                    <s className="text-muted-foreground">{describeValue(k, h.before![k])}</s> →{' '}
                    <span className="font-medium">{describeValue(k, h.after![k])}</span>
                  </li>
                ))}
              </ul>
            )}
            {h.note && <p className="text-muted-foreground">“{h.note}”</p>}
            {h.undoable && can('cars.edit') && (
              <ConfirmDialog
                trigger={
                  <Button variant="outline" size="sm" className="self-start">
                    Undo merge
                  </Button>
                }
                title="Undo this merge?"
                description="Everything the merge moved goes back to the other car, as it was."
                confirmLabel="Undo merge"
                destructive
                requireReason={{ label: 'Why? (kept in the audit log)' }}
                onConfirm={async (note) => {
                  await undoMerge(h.id, note!);
                  toast.success('Merge undone');
                  await queryClient.invalidateQueries({ queryKey: ['admin-car'] });
                }}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
