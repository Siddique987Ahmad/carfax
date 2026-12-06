import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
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
import { type CarDetail, carChanges, editCar, mergeInsteadCarId } from '@/lib/cars';
import { errorMessage } from '@/lib/query';

const MIN_NOTE = 5;

/**
 * Correct a car's plate, chassis, make, model or year (admin/12), always with a note. A plate or
 * chassis another car already has is refused with a link to that car, to merge them (admin/13).
 */
export function EditCarDialog({ car, regNo }: { car: CarDetail; regNo: string | null }) {
  const queryClient = useQueryClient();
  const initial = {
    regNo: regNo ?? '',
    chassisNo: car.chassisNo ?? '',
    make: car.make ?? '',
    model: car.model ?? '',
    year: car.year ? String(car.year) : '',
  };
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(initial);
  const [note, setNote] = useState('');
  const changes = carChanges({ ...car, regNo }, form);
  const changed = Object.keys(changes).length > 0;
  const save = useMutation({
    mutationFn: () => editCar(car.id, { note: note.trim(), ...changes }),
    meta: { silent: true },
    onSuccess: async () => {
      toast.success('Car corrected');
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['admin-car'] });
    },
  });
  const otherCar = mergeInsteadCarId(save.error);
  const field = (key: keyof typeof initial, label: string, extra = {}) => (
    <div className="grid gap-1">
      <Label htmlFor={`car-${key}`}>{label}</Label>
      <Input
        id={`car-${key}`}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        {...extra}
      />
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (save.isPending) return;
        setOpen(next);
        if (next) {
          setForm(initial);
          setNote('');
          save.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Pencil aria-hidden /> Edit car
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Correct this car</DialogTitle>
          <DialogDescription>
            The old values stay in the history. A changed plate keeps the old one as a past plate.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {field('regNo', 'Plate')}
          {field('chassisNo', 'Chassis number')}
          {field('make', 'Make')}
          {field('model', 'Model')}
          {field('year', 'Year', { inputMode: 'numeric' })}
        </div>
        <div className="grid gap-1">
          <Label htmlFor="car-note">Why (kept in the audit log)</Label>
          <Textarea id="car-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {save.isError && (
          <p role="alert" className="text-sm text-destructive">
            {otherCar ? (
              <>
                Another car already has this {'regNo' in changes ? 'plate' : 'chassis number'}.{' '}
                <Link
                  to={`/cars/merge?keep=${otherCar}&merge=${car.id}`}
                  className="font-medium underline"
                >
                  Compare and merge the two
                </Link>
                .
              </>
            ) : (
              errorMessage(save.error)
            )}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            onClick={() => save.mutate()}
            disabled={!changed || note.trim().length < MIN_NOTE || save.isPending}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
