import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchHealth } from '@/lib/health';
import { errorMessage } from '@/lib/query';

/** The API's health (admin/03), on the home page until the dashboard (admin/16). */
export function HealthCard() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    meta: { silent: true },
    refetchInterval: 60_000,
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>API</CardTitle>
        {health.data && (
          <Badge variant={health.data.status === 'ok' ? 'default' : 'destructive'}>
            {health.data.status === 'ok' ? 'OK' : 'Degraded'}
          </Badge>
        )}
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {health.isPending && <p>Checking…</p>}
        {health.isError && <p className="text-destructive">{errorMessage(health.error)}</p>}
        {health.data && (
          <dl className="grid grid-cols-2 gap-1">
            <dt>Database</dt>
            <dd>{health.data.checks.database}</dd>
            <dt>Redis</dt>
            <dd>{health.data.checks.redis}</dd>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
