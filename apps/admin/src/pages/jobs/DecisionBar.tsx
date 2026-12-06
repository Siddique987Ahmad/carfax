import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { decideJob, type JobReview } from '@/lib/jobs';
import { errorMessage } from '@/lib/query';

const MIN_NOTE = 5;

/**
 * Approve or reject (admin/10), always with a note, which the garage sees. A corrected reading
 * can go with an approval (e.g. the photo shows what was mistyped). "Approve and next" goes to
 * the next job in the queue. On phones the bar sits above the bottom menu.
 */
export function DecisionBar({ job }: { job: JobReview }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [corrected, setCorrected] = useState('');
  const photoReading = job.photos.find(
    (p) => p.kind === 'odometer' && p.ocrReading !== null,
  )?.ocrReading;
  const correctedKm = corrected.trim() === '' ? undefined : Number(corrected.replace(/\D/g, ''));
  const noteOk = note.trim().length >= MIN_NOTE;

  const decide = useMutation({
    mutationFn: (v: { decision: 'approve' | 'reject'; next?: boolean }) =>
      decideJob(job.id, {
        decision: v.decision,
        note: note.trim(),
        ...(v.decision === 'approve' && correctedKm !== undefined
          ? { correctedOdometerKm: correctedKm }
          : {}),
      }),
    meta: { silent: true },
    onSuccess: async (result, v) => {
      toast.success(result.status === 'approved' ? 'Approved' : 'Rejected');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['flagged-jobs'] }),
        queryClient.invalidateQueries({ queryKey: ['flagged-counts'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-job', job.id] }),
      ]);
      if (v.next)
        void navigate(job.nextFlaggedJobId ? `/jobs/${job.nextFlaggedJobId}` : '/jobs/flagged');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const busy = decide.isPending;

  return (
    <section
      aria-label="Decision"
      className="fixed inset-x-0 bottom-16 z-10 border-t bg-background p-3 shadow-lg md:sticky md:bottom-0 md:rounded-md md:border"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-2">
        <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
          <div className="grid gap-1">
            <Label htmlFor="decision-note">Note (the garage sees it)</Label>
            <Textarea
              id="decision-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. The photo shows 86,100 km: a typing mistake"
            />
          </div>
          <div className="grid content-start gap-1">
            <Label htmlFor="corrected-km">Corrected reading (km)</Label>
            <Input
              id="corrected-km"
              inputMode="numeric"
              value={corrected}
              onChange={(e) => setCorrected(e.target.value)}
              placeholder={job.odometerKm === null ? '—' : String(job.odometerKm)}
            />
            {photoReading !== undefined && photoReading !== job.odometerKm && (
              <button
                type="button"
                className="justify-self-start text-xs underline"
                onClick={() => setCorrected(String(photoReading))}
              >
                Use the photo’s reading ({photoReading?.toLocaleString('en-PK')})
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="destructive"
            disabled={!noteOk || busy}
            onClick={() => decide.mutate({ decision: 'reject', next: true })}
          >
            Reject
          </Button>
          <Button
            variant="outline"
            disabled={!noteOk || busy}
            onClick={() => decide.mutate({ decision: 'approve' })}
          >
            Approve
          </Button>
          <Button
            disabled={!noteOk || busy}
            onClick={() => decide.mutate({ decision: 'approve', next: true })}
          >
            Approve and next
          </Button>
        </div>
      </div>
    </section>
  );
}
