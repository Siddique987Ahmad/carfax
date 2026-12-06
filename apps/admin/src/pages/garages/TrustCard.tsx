import type { SpotCheckResult } from '@carfax/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@/auth/session';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { errorMessage } from '@/lib/query';
import {
  addSpotCheck,
  fetchTrust,
  localToIso,
  RESULT_LABELS,
  scoreTone,
  setReportExclusion,
} from '@/lib/trust';

const date = (iso: string) => new Date(iso).toLocaleDateString('en-PK', { dateStyle: 'medium' });
const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

function SpotCheckDialog({
  garageId,
  onDone,
}: {
  garageId: string;
  onDone: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [visitedAt, setVisitedAt] = useState(nowLocal);
  const [result, setResult] = useState<SpotCheckResult>('ok');
  const [notes, setNotes] = useState('');
  const [exclude, setExclude] = useState<'' | 'keep' | 'exclude'>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = visitedAt && (result !== 'removed' || exclude !== '');
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await addSpotCheck(garageId, {
        visitedAt: localToIso(visitedAt),
        result,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(result === 'removed' ? { excludeJobs: exclude === 'exclude' } : {}),
      });
      toast.success(result === 'removed' ? 'Visit logged; garage suspended' : 'Visit logged');
      setOpen(false);
      await onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (busy) return;
        setOpen(v);
        if (v) {
          setVisitedAt(nowLocal());
          setResult('ok');
          setNotes('');
          setExclude('');
          setError(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">Log a visit</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Log a spot-check visit</DialogTitle>
          <DialogDescription>
            Kept as the garage&apos;s visit history and in the audit log.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label htmlFor="visit-at">When</Label>
            <Input
              id="visit-at"
              type="datetime-local"
              value={visitedAt}
              onChange={(e) => setVisitedAt(e.target.value)}
            />
          </div>
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">Result</legend>
            {(Object.keys(RESULT_LABELS) as SpotCheckResult[]).map((r) => (
              <label key={r} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="result"
                  checked={result === r}
                  onChange={() => setResult(r)}
                />
                {RESULT_LABELS[r]}
                {r === 'removed' && (
                  <span className="text-muted-foreground"> (suspends the garage)</span>
                )}
              </label>
            ))}
          </fieldset>
          {result === 'removed' && (
            <fieldset className="grid gap-1 rounded-md border border-danger-600 p-2">
              <legend className="px-1 text-sm font-medium">Its past jobs in reports</legend>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="exclude"
                  checked={exclude === 'keep'}
                  onChange={() => setExclude('keep')}
                />
                Keep them: the work was real
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="exclude"
                  checked={exclude === 'exclude'}
                  onChange={() => setExclude('exclude')}
                />
                Take them out of reports
              </label>
            </fieldset>
          )}
          <div className="grid gap-1">
            <Label htmlFor="visit-notes">Notes</Label>
            <Textarea
              id="visit-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={!ok || busy}
            variant={result === 'removed' ? 'destructive' : 'default'}
          >
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The garage's trust (admin/15): its score now, the reasons, spot-check visits, and whether its
 * jobs are kept out of reports.
 */
export function TrustCard({ garageId }: { garageId: string }) {
  const can = useCan();
  const queryClient = useQueryClient();
  const trust = useQuery({
    queryKey: ['garage-trust', garageId],
    queryFn: () => fetchTrust(garageId),
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['garage-trust', garageId] }),
      queryClient.invalidateQueries({ queryKey: ['admin-garage', garageId] }),
      queryClient.invalidateQueries({ queryKey: ['garage-risk'] }),
    ]);
  if (!trust.data) return null;
  const t = trust.data;
  const excluded = t.excludedJobs > 0;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          Trust <StatusBadge status={String(t.score)} tone={scoreTone(t.score)} />
        </CardTitle>
        {can('garages.manage') && <SpotCheckDialog garageId={garageId} onDone={refresh} />}
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {t.reasons.length === 0 ? (
          <p className="text-muted-foreground">No warning signs in the last 30 days.</p>
        ) : (
          <ul className="list-disc ps-5" aria-label="Why the score is lower">
            {t.reasons.map((r) => (
              <li key={r.code}>
                {r.text} <span className="text-muted-foreground">(−{r.penalty})</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={excluded ? 'font-medium text-danger-700' : 'text-muted-foreground'}>
            {excluded
              ? `${t.excludedJobs} jobs are kept out of reports.`
              : 'Its jobs count in reports.'}
          </p>
          {can('garages.manage') && (
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm">
                  {excluded ? 'Put jobs back in reports' : 'Take jobs out of reports'}
                </Button>
              }
              title={
                excluded ? 'Put its jobs back in reports?' : 'Take all its jobs out of reports?'
              }
              description={
                excluded
                  ? 'The jobs taken out together go back. Reports already bought don’t change.'
                  : 'Reports built from now on leave them out. Reports already bought don’t change.'
              }
              confirmLabel={excluded ? 'Put back' : 'Take out'}
              destructive={!excluded}
              requireReason={{ label: 'Why? (kept in the audit log)', minLength: 10 }}
              onConfirm={async (reason) => {
                const r = await setReportExclusion(garageId, !excluded, reason!);
                toast.success(`${r.jobs} jobs ${excluded ? 'back in' : 'out of'} reports`);
                await refresh();
              }}
            />
          )}
        </div>
        <div>
          <h3 className="mb-1 font-medium">Visits</h3>
          {t.spotChecks.length === 0 ? (
            <p className="text-muted-foreground">Never visited.</p>
          ) : (
            <ol className="flex flex-col divide-y" aria-label="Spot-check visits">
              {t.spotChecks.map((v) => (
                <li key={v.id} className="py-1.5">
                  <p>
                    <span className="font-medium">{RESULT_LABELS[v.result]}</span>
                    <span className="text-muted-foreground">
                      {' '}
                      · {date(v.visitedAt)}
                      {v.by && ` · ${v.by}`}
                    </span>
                  </p>
                  {v.notes && <p className="text-muted-foreground">{v.notes}</p>}
                </li>
              ))}
            </ol>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
