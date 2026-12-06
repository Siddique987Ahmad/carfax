import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useUrlState } from '@/hooks/useUrlState';
import { type CarDetail, canSearch, fetchCar, searchCars } from '@/lib/cars';
import { combinedTimeline, dropsAfterMerge, mergeCars } from '@/lib/merges';
import { errorMessage } from '@/lib/query';
import { MileageChart } from '../jobs/MileageChart';

const MIN_NOTE = 5;

function CarSummary({ car, role }: { car: CarDetail; role: 'Keep' | 'Merge into it' }) {
  const current = car.registrations.find((r) => !r.to);
  return (
    <Card aria-label={role}>
      <CardHeader>
        <CardTitle className="flex items-baseline justify-between gap-2">
          <span>
            <bdi className="font-mono">{current?.regNo ?? 'No plate'}</bdi> ·{' '}
            {car.name ?? 'Unknown'}
            {car.year && ` ${car.year}`}
          </span>
          <span className="text-xs font-normal text-muted-foreground">{role}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-1 text-sm">
        <p>
          Chassis:{' '}
          {car.chassisNo ? <bdi className="font-mono">{car.chassisNo}</bdi> : 'not recorded'}
        </p>
        <p>Plates: {car.registrations.map((r) => r.regNo).join(', ') || 'none'}</p>
        <p>
          {car.jobs.length} jobs
          {car.jobs.length > 0 &&
            `, ${car.jobs[0]!.serviceDate} to ${car.jobs.at(-1)!.serviceDate}`}
        </p>
        <Link to={`/cars/${car.id}`} className="text-xs underline">
          Open this car
        </Link>
      </CardContent>
    </Card>
  );
}

/** Pick the second car by plate or chassis, when the merge starts from one car's page. */
function PickOther({ keepId, onPick }: { keepId: string; onPick: (id: string) => void }) {
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const found = useQuery({
    queryKey: ['admin-cars', q],
    queryFn: () => searchCars(q),
    enabled: canSearch(q),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQ(draft.trim());
  };
  const options = found.data?.items.filter((i) => i.carId !== keepId && !i.mergedIntoId) ?? [];
  return (
    <div className="flex flex-col gap-2">
      <form onSubmit={submit} role="search" className="flex gap-2">
        <Input
          aria-label="The duplicate's plate or chassis"
          placeholder="The duplicate's plate or chassis"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="max-w-md"
        />
        <Button type="submit">Find</Button>
      </form>
      {found.data && options.length === 0 && (
        <p className="text-sm text-muted-foreground">No other car matches.</p>
      )}
      <ul className="flex flex-col gap-1" aria-label="Pick the duplicate">
        {options.map((o) => (
          <li key={o.carId}>
            <Button variant="outline" size="sm" onClick={() => onPick(o.carId)}>
              {o.currentRegNo ?? o.chassisNo ?? 'Car'} · {o.name ?? 'Unknown'} · {o.jobs} jobs
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Merge two cars (admin/13): both side by side with the combined mileage, which one to keep, a
 * note, then confirm. Can be undone from the kept car's history for 30 days.
 */
export function MergePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [q, setQ] = useUrlState({ keep: '', merge: '' });
  const [note, setNote] = useState('');
  const keep = useQuery({
    queryKey: ['admin-car', q.keep],
    queryFn: () => fetchCar(q.keep),
    enabled: !!q.keep,
  });
  const merge = useQuery({
    queryKey: ['admin-car', q.merge],
    queryFn: () => fetchCar(q.merge),
    enabled: !!q.merge,
  });
  const run = useMutation({
    mutationFn: () => mergeCars(q.keep, q.merge, note.trim()),
    meta: { silent: true },
    onSuccess: async (r) => {
      toast.success(`Merged: ${r.moved.jobs} jobs moved`);
      await queryClient.invalidateQueries({ queryKey: ['admin-car'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-duplicates'] });
      void navigate(`/cars/${r.keepId}`);
    },
  });

  const header = (
    <PageHeader
      title="Merge two cars"
      description="The second car's jobs, plates and report orders move to the first. Nothing is deleted, and it can be undone for 30 days."
    />
  );
  if (!q.keep)
    return (
      <div className="flex flex-col gap-4">
        {header}
        <p className="text-sm">
          Start from a car&apos;s page, or from{' '}
          <Link to="/cars/duplicates" className="underline">
            possible duplicates
          </Link>
          .
        </p>
      </div>
    );
  if (keep.isPending || (q.merge && merge.isPending))
    return <LoadingSkeleton rows={4} label="Loading cars" />;
  if (keep.isError || merge.isError)
    return <ErrorState error={keep.error ?? merge.error} onRetry={() => void keep.refetch()} />;

  const k = keep.data;
  const m = merge.data;
  const timeline = m ? combinedTimeline(k, m) : [];
  const drops = dropsAfterMerge(timeline);
  const chassisClash = m && k.chassisNo && m.chassisNo && k.chassisNo !== m.chassisNo;
  const already = k.mergedInto || m?.mergedInto;

  return (
    <div className="flex flex-col gap-4">
      {header}
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_auto_1fr]">
        <CarSummary car={k} role="Keep" />
        <Button
          variant="outline"
          size="sm"
          className="self-center"
          disabled={!m}
          onClick={() => setQ({ keep: q.merge, merge: q.keep })}
        >
          <ArrowLeftRight aria-hidden /> Swap
        </Button>
        {m ? (
          <CarSummary car={m} role="Merge into it" />
        ) : (
          <PickOther keepId={k.id} onPick={(id) => setQ({ merge: id })} />
        )}
      </div>
      {m && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Mileage after merging</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                The second car&apos;s visits are in red.
              </p>
              {drops > 0 && (
                <p role="status" className="text-sm font-medium text-warning-700">
                  {drops === 1 ? 'One reading is' : `${drops} readings are`} lower than an earlier
                  one. If these really are the same car, the checks will flag it after the merge.
                </p>
              )}
              <MileageChart timeline={timeline} />
            </CardContent>
          </Card>
          {chassisClash ? (
            <p role="alert" className="text-sm text-destructive">
              These cars have different chassis numbers, so they are different cars. Fix the wrong
              chassis first, if one is wrong.
            </p>
          ) : already ? (
            <p role="alert" className="text-sm text-destructive">
              One of these cars was already merged.
            </p>
          ) : (
            <div className="flex flex-col gap-2 sm:max-w-xl">
              <Label htmlFor="merge-note">
                Why are these the same car? (kept in the audit log)
              </Label>
              <Textarea
                id="merge-note"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              {run.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {errorMessage(run.error)}
                </p>
              )}
              <Button
                className="self-start"
                disabled={note.trim().length < MIN_NOTE || run.isPending}
                onClick={() => run.mutate()}
              >
                {run.isPending ? 'Merging…' : 'Merge'}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
