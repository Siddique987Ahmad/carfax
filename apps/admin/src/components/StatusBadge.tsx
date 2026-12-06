import { Badge } from '@/components/ui/badge';
import { statusLabel } from '@/lib/format';
import { cn } from '@/lib/utils';

type Tone = 'success' | 'warning' | 'danger' | 'neutral';

/** How each status in the database reads at a glance (garages, jobs, orders, messages, disputes). */
const TONES: Record<string, Tone> = {
  active: 'success',
  approved: 'success',
  delivered: 'success',
  paid: 'success',
  sent: 'success',
  read: 'success',
  fixed: 'success',
  pending: 'warning',
  paused: 'warning',
  submitted: 'warning',
  flagged: 'warning',
  queued: 'warning',
  open: 'warning',
  suspended: 'danger',
  rejected: 'danger',
  failed: 'danger',
  refunded: 'neutral',
  cancelled: 'neutral',
  closed: 'neutral',
};
const STYLES: Record<Tone, string> = {
  success: 'bg-success-50 text-success-700 border-success-100',
  warning: 'bg-warning-50 text-warning-700 border-warning-100',
  danger: 'bg-danger-50 text-danger-700 border-danger-100',
  neutral: 'bg-muted text-muted-foreground border-border',
};

export function StatusBadge(props: { status: string; tone?: Tone; className?: string }) {
  const tone = props.tone ?? TONES[props.status] ?? 'neutral';
  return (
    <Badge variant="outline" data-tone={tone} className={cn(STYLES[tone], props.className)}>
      {statusLabel(props.status)}
    </Badge>
  );
}
