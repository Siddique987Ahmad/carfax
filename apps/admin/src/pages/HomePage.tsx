import { Link } from 'react-router';
import { HealthCard } from '@/components/HealthCard';
import { PageHeader } from '@/components/PageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { config } from '@/config';

/** Placeholder home (admin/01): the dashboard comes with admin/16. */
export function HomePage() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Dashboard" description="The product metrics come with admin/16." />
      <section className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <Link to="/garages" className="hover:underline">
                Garages to approve
              </Link>
            </CardTitle>
            <CardDescription>Comes with admin/07 and admin/08.</CardDescription>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <Link to="/jobs/flagged" className="hover:underline">
                Flagged jobs
              </Link>
            </CardTitle>
            <CardDescription>Comes with admin/09 and admin/10.</CardDescription>
          </CardHeader>
        </Card>
      </section>
      <HealthCard />
      <Card>
        <CardContent className="text-sm text-muted-foreground">
          API: <span className="font-mono break-all">{config.apiUrl}</span>
        </CardContent>
      </Card>
    </div>
  );
}
