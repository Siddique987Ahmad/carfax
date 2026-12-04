import { AlertTriangle, Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/** Nothing to show: say why, and what to do about it if anything. */
export function EmptyState(props: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center"
    >
      <Inbox className="size-8 text-muted-foreground" aria-hidden />
      <p className="font-semibold">{props.title}</p>
      {props.description && <p className="text-sm text-muted-foreground">{props.description}</p>}
      {props.action}
    </div>
  );
}

/** Loading failed: a plain message (never a stack trace) and a way to try again. */
export function ErrorState(props: { title?: string; error?: unknown; onRetry?: () => void }) {
  const message =
    props.error instanceof Error ? props.error.message : 'Something went wrong. Please try again.';
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-2 rounded-lg border border-destructive/30 bg-danger-50 p-8 text-center"
    >
      <AlertTriangle className="size-8 text-destructive" aria-hidden />
      <p className="font-semibold">{props.title ?? "Couldn't load this"}</p>
      <p className="text-sm text-muted-foreground">{message}</p>
      {props.onRetry && (
        <Button variant="outline" size="sm" onClick={props.onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Placeholder rows while a list or detail loads. */
export function LoadingSkeleton(props: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={props.label ?? 'Loading'} className="flex flex-col gap-3">
      {Array.from({ length: props.rows ?? 5 }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}
