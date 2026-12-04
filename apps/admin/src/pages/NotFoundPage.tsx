import { Link } from 'react-router';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';

export function NotFoundPage() {
  return (
    <EmptyState
      title="Page not found"
      action={
        <Button asChild size="sm">
          <Link to="/">Go to the dashboard</Link>
        </Button>
      }
    />
  );
}
