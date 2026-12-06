import type { AdminRole } from '@carfax/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useSession } from '@/auth/session';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/StatusBadge';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { roleLabel } from '@/lib/format';
import { errorMessage } from '@/lib/query';
import {
  activeAdmins,
  addMember,
  fetchTeam,
  resetSecondFactor,
  ROLE_HELP,
  TEAM_ROLES,
  type TeamMember,
  updateMember,
} from '@/lib/team';

const dateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Never';

function RoleSelect(props: { id: string; value: AdminRole; onChange: (r: AdminRole) => void }) {
  return (
    <div className="grid gap-1">
      <select
        id={props.id}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value as AdminRole)}
        className="h-9 rounded-md border bg-background px-2 text-sm"
      >
        {TEAM_ROLES.map((r) => (
          <option key={r} value={r}>
            {roleLabel(r)}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">{ROLE_HELP[props.value]}</p>
    </div>
  );
}

function AddMemberDialog({ onDone }: { onDone: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ phone: '', name: '', role: 'ops' as AdminRole });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = form.phone.trim().length >= 10 && form.name.trim().length >= 2;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await addMember({ phone: form.phone.trim(), name: form.name.trim(), role: form.role });
      toast.success('Added. They can sign in now and will set up their authenticator.');
      setOpen(false);
      setForm({ phone: '', name: '', role: 'ops' });
      await onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
      <DialogTrigger asChild>
        <Button size="sm">
          <UserPlus aria-hidden /> Add member
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a team member</DialogTitle>
          <DialogDescription>
            They sign in with a code sent to this number, then set up an authenticator app.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label htmlFor="member-phone">Mobile number</Label>
            <Input
              id="member-phone"
              inputMode="tel"
              placeholder="0300 1234567"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="member-name">Name</Label>
            <Input
              id="member-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="member-role">Role</Label>
            <RoleSelect
              id="member-role"
              value={form.role}
              onChange={(role) => setForm({ ...form, role })}
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!ok || busy}>
            {busy ? 'Adding…' : 'Add'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChangeRoleDialog(props: {
  member: TeamMember;
  locked: boolean;
  onDone: () => Promise<unknown>;
}) {
  const [role, setRole] = useState<AdminRole>(props.member.role);
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm">
          Change role
        </Button>
      }
      title={`Change ${props.member.name ?? props.member.phone}'s role`}
      description="Their access changes at their next request."
      body={
        <div className="flex flex-col gap-2">
          <Label htmlFor={`role-${props.member.id}`}>Role</Label>
          <RoleSelect id={`role-${props.member.id}`} value={role} onChange={setRole} />
          {props.locked && role !== 'admin' && (
            <p className="text-sm text-destructive">
              This is the last active super admin. Make someone else super admin first.
            </p>
          )}
        </div>
      }
      confirmLabel="Change role"
      requireReason={{ label: 'Why? (kept in the audit log)' }}
      onConfirm={async (reason) => {
        if (role === props.member.role) throw new Error('Pick a different role');
        await updateMember(props.member.id, { role, reason: reason! });
        toast.success('Role changed');
        await props.onDone();
      }}
    />
  );
}

/**
 * The team (admin/14), for super admins: who has access, their role, last sign-in and whether
 * the authenticator is set up. Members are deactivated, never deleted.
 */
export function TeamPage() {
  const session = useSession();
  const me = session.status === 'signedIn' ? session.user.id : null;
  const queryClient = useQueryClient();
  const team = useQuery({ queryKey: ['admin-team'], queryFn: fetchTeam });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin-team'] });

  if (team.isPending) return <LoadingSkeleton rows={4} label="Loading the team" />;
  if (team.isError) return <ErrorState error={team.error} onRetry={() => team.refetch()} />;
  const admins = activeAdmins(team.data.items);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Team"
        description="Who can use this panel. Changes are kept in the audit log."
        actions={<AddMemberDialog onDone={refresh} />}
      />
      <ul className="flex flex-col divide-y rounded-md border" aria-label="Team members">
        {team.data.items.map((m) => {
          const lastAdmin = m.role === 'admin' && m.isActive && admins <= 1;
          return (
            <li
              key={m.id}
              className="flex flex-col gap-2 p-3 md:flex-row md:items-center md:justify-between"
            >
              <div className={m.isActive ? '' : 'text-muted-foreground'}>
                <p className="font-medium">
                  {m.name ?? 'No name'} {m.id === me && <span className="text-xs">(you)</span>}
                </p>
                <p className="text-sm">
                  <bdi>{m.phone}</bdi> · {roleLabel(m.role)}{' '}
                  {!m.isActive && <StatusBadge status="inactive" />}
                </p>
                <p className="text-xs text-muted-foreground">
                  Last sign-in: {dateTime(m.lastLoginAt)} ·{' '}
                  {m.secondFactor ? (
                    'Authenticator set up'
                  ) : (
                    <span className="text-warning-700">Authenticator not set up yet</span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {m.isActive && <ChangeRoleDialog member={m} locked={lastAdmin} onDone={refresh} />}
                {m.secondFactor && m.id !== me && (
                  <ConfirmDialog
                    trigger={
                      <Button variant="outline" size="sm">
                        Reset 2FA
                      </Button>
                    }
                    title="Reset their authenticator?"
                    description="They set it up again at their next sign-in, and their panel sessions end."
                    confirmLabel="Reset"
                    requireReason={{
                      label: 'Why? (e.g. lost phone, confirmed on a call)',
                      minLength: 10,
                    }}
                    onConfirm={async (reason) => {
                      await resetSecondFactor(m.id, reason!);
                      toast.success('Authenticator reset');
                      await refresh();
                    }}
                  />
                )}
                {m.id !== me &&
                  (m.isActive ? (
                    <ConfirmDialog
                      trigger={
                        <Button variant="outline" size="sm" disabled={lastAdmin}>
                          Deactivate
                        </Button>
                      }
                      title="Deactivate this member?"
                      description="They are signed out and can't sign in again. Their past actions stay in the audit log."
                      confirmLabel="Deactivate"
                      destructive
                      requireReason={{ label: 'Why? (kept in the audit log)' }}
                      onConfirm={async (reason) => {
                        await updateMember(m.id, { isActive: false, reason: reason! });
                        toast.success('Deactivated');
                        await refresh();
                      }}
                    />
                  ) : (
                    <ConfirmDialog
                      trigger={
                        <Button variant="outline" size="sm">
                          Reactivate
                        </Button>
                      }
                      title="Reactivate this member?"
                      description="They can sign in again with their current role."
                      confirmLabel="Reactivate"
                      requireReason={{ label: 'Why? (kept in the audit log)' }}
                      onConfirm={async (reason) => {
                        await updateMember(m.id, { isActive: true, reason: reason! });
                        toast.success('Reactivated');
                        await refresh();
                      }}
                    />
                  ))}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
