import { History } from 'lucide-react';
import { Link } from 'react-router';
import { useCan } from '@/auth/session';
import { historyLink } from '@/lib/audit';

/** "History": the audit log filtered to this record (admin/20). Super admins only. */
export function HistoryLink({ entity, id }: { entity: string; id: string }) {
  const can = useCan();
  if (!can('audit.view')) return null;
  return (
    <Link
      to={historyLink(entity, id)}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-2 hover:underline"
    >
      <History className="size-4" aria-hidden /> History
    </Link>
  );
}
