import { type ReactNode, useId, useState } from 'react';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export interface ConfirmDialogProps {
  /** The button (or other element) that opens it. */
  trigger: ReactNode;
  title: string;
  description?: ReactNode;
  /** Extra fields shown above the reason, e.g. a role picker. */
  body?: ReactNode;
  confirmLabel?: string;
  /** Red confirm button, for things like suspending a garage or rejecting a job. */
  destructive?: boolean;
  /**
   * Ask why, and refuse to confirm without it: the admin plans need a reason for every change,
   * which goes in the audit log.
   */
  requireReason?: { label?: string; minLength?: number };
  /** May be async; the dialog stays open, with its buttons off, until it finishes. A thrown error is shown. */
  onConfirm: (reason: string | undefined) => unknown;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonId = useId();
  const minLength = props.requireReason?.minLength ?? 5;
  const reasonOk = !props.requireReason || reason.trim().length >= minLength;

  const change = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    if (!next) {
      setReason('');
      setError(null);
    }
  };
  const confirm = async () => {
    if (!reasonOk) return;
    setBusy(true);
    setError(null);
    try {
      await props.onConfirm(props.requireReason ? reason.trim() : undefined);
      setBusy(false);
      change(false);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'It didn’t work. Please try again.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>{props.trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          {props.description && <DialogDescription>{props.description}</DialogDescription>}
        </DialogHeader>
        {props.body}
        {props.requireReason && (
          <div className="grid gap-2">
            <Label htmlFor={reasonId}>{props.requireReason.label ?? 'Reason'}</Label>
            <Textarea
              id={reasonId}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              aria-describedby={`${reasonId}-hint`}
            />
            <p id={`${reasonId}-hint`} className="text-xs text-muted-foreground">
              Required, at least {minLength} characters. It’s saved in the audit log.
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => change(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={props.destructive ? 'destructive' : 'default'}
            onClick={confirm}
            disabled={!reasonOk || busy}
          >
            {busy ? 'Working…' : (props.confirmLabel ?? 'Confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
