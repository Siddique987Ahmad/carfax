import { WORK_TYPES } from '@carfax/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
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
import { Textarea } from '@/components/ui/textarea';
import { type CarJob, editJob, type JobEdit, type JobItemEdit } from '@/lib/cars';
import { fetchJobReview, type JobReview, workTypeLabel } from '@/lib/jobs';
import { errorMessage } from '@/lib/query';

const MIN_NOTE = 5;
interface Line {
  workType: string;
  partName: string;
  partPrice: string;
  labourPrice: string;
}
const digits = (v: string) => (v.trim() === '' ? undefined : Number(v.replace(/\D/g, '')));

/**
 * Correct a job's odometer reading, service date or work lines (admin/12), with a note the garage
 * sees. Only what changed is sent; the car's flag checks run again afterwards.
 */
export function EditJobDialog({ job }: { job: CarJob }) {
  const [open, setOpen] = useState(false);
  const full = useQuery({
    queryKey: ['admin-job', job.id],
    queryFn: () => fetchJobReview(job.id),
    enabled: open,
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Edit job of ${job.serviceDate}`}>
          <Pencil aria-hidden /> Edit
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Correct this job</DialogTitle>
          <DialogDescription>
            The garage sees your note. The car&apos;s mileage checks run again after saving.
          </DialogDescription>
        </DialogHeader>
        {full.data ? (
          <JobEditForm loaded={full.data} onDone={() => setOpen(false)} />
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The form, started from the job as loaded (a fresh one each time the dialog opens). */
function JobEditForm({ loaded, onDone }: { loaded: JobReview; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [km, setKm] = useState(loaded.odometerKm === null ? '' : String(loaded.odometerKm));
  const [notWorking, setNotWorking] = useState(loaded.odometerNotWorking);
  const [date, setDate] = useState(loaded.serviceDate);
  const [lines, setLines] = useState<Line[]>(() =>
    loaded.items.map((i) => ({
      workType: i.workType,
      partName: i.partName ?? '',
      partPrice: i.partPricePkr === null ? '' : String(i.partPricePkr),
      labourPrice: i.labourPricePkr === null ? '' : String(i.labourPricePkr),
    })),
  );
  const [note, setNote] = useState('');

  const body = (): JobEdit => {
    const out: JobEdit = { note: note.trim() };
    const reading = notWorking ? null : (digits(km) ?? null);
    const was = loaded.odometerNotWorking ? null : loaded.odometerKm;
    if (reading !== was) out.odometerKm = reading;
    if (date !== loaded.serviceDate) out.serviceDate = date;
    const items: JobItemEdit[] = lines.map((l) => ({
      workType: l.workType as JobItemEdit['workType'],
      ...(l.partName.trim() ? { partName: l.partName.trim() } : {}),
      ...(digits(l.partPrice) !== undefined ? { partPricePkr: digits(l.partPrice) } : {}),
      ...(digits(l.labourPrice) !== undefined ? { labourPricePkr: digits(l.labourPrice) } : {}),
    }));
    const before = loaded.items.map((i) => ({
      workType: i.workType,
      ...(i.partName ? { partName: i.partName } : {}),
      ...(i.partPricePkr !== null ? { partPricePkr: i.partPricePkr } : {}),
      ...(i.labourPricePkr !== null ? { labourPricePkr: i.labourPricePkr } : {}),
    }));
    if (JSON.stringify(items) !== JSON.stringify(before)) out.items = items;
    return out;
  };
  const changed = Object.keys(body()).length > 1;
  const save = useMutation({
    mutationFn: () => editJob(loaded.id, body()),
    meta: { silent: true },
    onSuccess: async () => {
      toast.success('Job corrected');
      onDone();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-car'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-job', loaded.id] }),
      ]);
    },
  });
  const setLine = (i: number, patch: Partial<Line>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="job-km">Odometer reading (km)</Label>
            <Input
              id="job-km"
              inputMode="numeric"
              value={km}
              disabled={notWorking}
              onChange={(e) => setKm(e.target.value)}
            />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={notWorking}
                onChange={(e) => setNotWorking(e.target.checked)}
              />
              Odometer not working
            </label>
          </div>
          <div className="grid content-start gap-1">
            <Label htmlFor="job-date">Service date</Label>
            <Input
              id="job-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Work</legend>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[10rem_1fr_7rem_7rem_auto]">
              <select
                aria-label={`Work type ${i + 1}`}
                value={l.workType}
                onChange={(e) => setLine(i, { workType: e.target.value })}
                className="h-9 rounded-md border bg-background px-2 text-sm"
              >
                {WORK_TYPES.map((w) => (
                  <option key={w} value={w}>
                    {workTypeLabel(w)}
                  </option>
                ))}
              </select>
              <Input
                aria-label={`Part ${i + 1}`}
                placeholder="Part"
                value={l.partName}
                onChange={(e) => setLine(i, { partName: e.target.value })}
              />
              <Input
                aria-label={`Part price ${i + 1}`}
                placeholder="Part Rs"
                inputMode="numeric"
                value={l.partPrice}
                onChange={(e) => setLine(i, { partPrice: e.target.value })}
              />
              <Input
                aria-label={`Labour price ${i + 1}`}
                placeholder="Labour Rs"
                inputMode="numeric"
                value={l.labourPrice}
                onChange={(e) => setLine(i, { labourPrice: e.target.value })}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove line ${i + 1}`}
                disabled={lines.length === 1}
                onClick={() => setLines(lines.filter((_, j) => j !== i))}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            disabled={lines.length >= 20}
            onClick={() =>
              setLines([
                ...lines,
                { workType: 'other', partName: '', partPrice: '', labourPrice: '' },
              ])
            }
          >
            <Plus aria-hidden /> Add line
          </Button>
        </fieldset>
        <div className="grid gap-1">
          <Label htmlFor="job-note">Note (the garage sees it)</Label>
          <Textarea id="job-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(save.error)}
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={save.isPending}>
          Cancel
        </Button>
        <Button
          onClick={() => save.mutate()}
          disabled={!changed || note.trim().length < MIN_NOTE || save.isPending}
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </>
  );
}
