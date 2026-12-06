import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { useCan } from '@/auth/session';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { HistoryLink } from '@/components/HistoryLink';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  ACTIONS_FOR,
  changeGarageStatus,
  fetchGarage,
  type GarageAction,
  type GarageDetail,
  lastJobLabel,
} from '@/lib/garages';
import { statusLabel } from '@/lib/format';
import { JobsChart } from './JobsChart';
import { LocationCheck } from './LocationCheck';
import { TrustCard } from './TrustCard';

const date = (iso: string) => new Date(iso).toLocaleDateString('en-PK', { dateStyle: 'medium' });
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });
const num = (n: number) => n.toLocaleString('en-PK');

const ACTION_TEXT: Record<
  GarageAction,
  { label: string; title: string; description: string; reason: string; done: string }
> = {
  approve: {
    label: 'Approve',
    title: 'Approve this garage?',
    description: 'Its staff can start logging jobs at once.',
    reason: 'How did you check it’s real? (kept in the audit log)',
    done: 'Garage approved',
  },
  suspend: {
    label: 'Suspend',
    title: 'Suspend this garage?',
    description:
      'New jobs stop syncing until it’s reactivated. Its old jobs stay. The garage sees the reason.',
    reason: 'Why? The garage will see this.',
    done: 'Garage suspended',
  },
  reactivate: {
    label: 'Reactivate',
    title: 'Reactivate this garage?',
    description: 'Its staff can log jobs again.',
    reason: 'Why is it OK again? (kept in the audit log)',
    done: 'Garage reactivated',
  },
};

function Actions({ garage }: { garage: GarageDetail }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (v: { action: GarageAction; reason: string }) =>
      changeGarageStatus(garage.id, v.action, v.reason),
    meta: { silent: true }, // the dialog shows the error
    onSuccess: (_d, v) => {
      toast.success(ACTION_TEXT[v.action].done);
      void queryClient.invalidateQueries({ queryKey: ['admin-garage', garage.id] });
      void queryClient.invalidateQueries({ queryKey: ['admin-garages'] });
    },
  });
  return (
    <div className="flex gap-2">
      {ACTIONS_FOR[garage.status].map((action) => {
        const text = ACTION_TEXT[action];
        return (
          <ConfirmDialog
            key={action}
            trigger={
              <Button variant={action === 'suspend' ? 'destructive' : 'default'}>
                {text.label}
              </Button>
            }
            title={text.title}
            description={text.description}
            confirmLabel={text.label}
            destructive={action === 'suspend'}
            requireReason={{ label: text.reason, minLength: 10 }}
            onConfirm={(reason) => change.mutateAsync({ action, reason: reason ?? '' })}
          />
        );
      })}
    </div>
  );
}

function Fact(props: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{props.label}</dt>
      <dd className="font-medium">{props.children}</dd>
    </div>
  );
}

/**
 * One garage (admin/08): is it real (profile, owner, location check), is it working (activity,
 * recent jobs), and the approve / suspend / reactivate buttons for those allowed (garages.manage).
 */
export function GarageDetailPage() {
  const { id = '' } = useParams();
  const can = useCan();
  const query = useQuery({
    queryKey: ['admin-garage', id],
    queryFn: () => fetchGarage(id),
    meta: { silent: true },
  });
  const back = (
    <Link to="/garages" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <ArrowLeft className="size-4" aria-hidden /> Garages
    </Link>
  );
  if (query.isPending)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <LoadingSkeleton rows={6} />
      </div>
    );
  if (query.error)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  const g = query.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        {back}
        <HistoryLink entity="garage" id={id} />
      </div>
      <PageHeader
        title={g.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge status={g.status} /> {g.city} · signed up {date(g.createdAt)}
          </span>
        }
        actions={can('garages.manage') ? <Actions garage={g} /> : undefined}
      />
      {g.statusReason && (
        <p className="rounded-md border bg-background p-3 text-sm">
          <span className="font-medium">{statusLabel(g.status)}</span>
          {g.statusChangedAt && <> on {dateTime(g.statusChangedAt)}</>}: {g.statusReason}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <Fact label="Owner">{g.owner.name ?? '—'}</Fact>
              <Fact label="Owner’s phone">
                <bdi>{g.owner.phone}</bdi>
              </Fact>
              <Fact label="Address">{g.address ?? '—'}</Fact>
              <Fact label="Trust score">{g.trustScore}</Fact>
              <Fact label="Bills sent by">
                {g.billSendMethod === 'wa_me' ? 'Garage’s WhatsApp' : 'Carfax WhatsApp'}
              </Fact>
              <Fact label="Name in reports">{g.showNameInReports ? 'Shown' : 'Hidden'}</Fact>
            </dl>
          </CardContent>
        </Card>
        <LocationCheck garage={g} />
      </div>

      <TrustCard garageId={g.id} />

      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
            <Fact label="Jobs, 7 days">{num(g.stats.jobsLast7Days)}</Fact>
            <Fact label="Jobs, 30 days">{num(g.stats.jobsLast30Days)}</Fact>
            <Fact label="All jobs">{num(g.stats.jobsTotal)}</Fact>
            <Fact label="Flagged">{num(g.stats.flaggedJobs)}</Fact>
            <Fact label="Last job">{lastJobLabel(g.stats.lastJobDate)}</Fact>
          </dl>
          <JobsChart days={g.jobsPerDay} />
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Staff</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y text-sm">
              {g.staff.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {m.name ?? 'No name'}{' '}
                      <span className="font-normal text-muted-foreground">
                        · {m.role === 'owner' ? 'Owner' : 'Mechanic'}
                        {!m.isActive && ' · disabled'}
                      </span>
                    </p>
                    <p className="text-muted-foreground">
                      <bdi>{m.phone}</bdi>
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {m.lastLoginAt ? `Seen ${date(m.lastLoginAt)}` : 'Never signed in'}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>History</CardTitle>
          </CardHeader>
          <CardContent>
            {g.history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No changes yet.</p>
            ) : (
              <ol className="flex flex-col gap-2 text-sm">
                {g.history.map((h) => (
                  <li key={`${h.action}-${h.at}`}>
                    <p>
                      <span className="font-medium">
                        {h.action.replace(/^garage\./, '').replace(/[._]/g, ' ')}
                      </span>
                      <span className="text-muted-foreground">
                        {' '}
                        · {dateTime(h.at)}
                        {h.by && <> · {h.by}</>}
                      </span>
                    </p>
                    {h.note && <p className="text-muted-foreground">{h.note}</p>}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent jobs</CardTitle>
        </CardHeader>
        <CardContent>
          {g.recentJobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No jobs logged yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Car</TableHead>
                  <TableHead className="hidden sm:table-cell">Odometer</TableHead>
                  <TableHead className="hidden sm:table-cell">Bill</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {g.recentJobs.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell className="whitespace-nowrap">{j.serviceDate}</TableCell>
                    <TableCell>
                      <span className="font-medium">{j.regNo ?? '—'}</span>{' '}
                      <span className="text-muted-foreground">{j.car}</span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {j.odometerKm === null ? 'Not working' : `${num(j.odometerKm)} km`}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {j.totalPkr === null ? '—' : `Rs ${num(j.totalPkr)}`}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={j.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
