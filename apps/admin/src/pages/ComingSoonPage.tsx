import { PageHeader } from '@/components/PageHeader';
import { EmptyState } from '@/components/states';

/** A section whose screen isn't built yet. */
export function ComingSoonPage(props: { title: string; plan: string }) {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={props.title} />
      <EmptyState title="Not built yet" description={`This screen comes with ${props.plan}.`} />
    </div>
  );
}
