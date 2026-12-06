import { type Schema, unwrap } from '@carfax/api-client';
import { ADMIN_ROLES, type AdminRole } from '@carfax/shared';
import { api } from '@/lib/api';

export type TeamMember = Schema<'TeamDto'>['items'][number];
export const TEAM_ROLES = ADMIN_ROLES;

/** What each role may do, in a line, for the add and change-role dialogs. */
export const ROLE_HELP: Record<AdminRole, string> = {
  admin: 'Everything, including the team, refunds and the audit log',
  ops: 'Review jobs, manage garages, correct and merge cars',
  support: 'Look things up and handle disputes; no changes to records',
};

/** GET /v1/admin/team (admin/14). */
export const fetchTeam = () => unwrap(api.GET('/v1/admin/team'));

/** POST /v1/admin/team: they sign in with OTP and set up the authenticator. */
export const addMember = (body: { phone: string; name: string; role: AdminRole }) =>
  unwrap(api.POST('/v1/admin/team', { body }));

/** PATCH /v1/admin/team/:id: role, or active, with a reason. */
export const updateMember = (
  id: string,
  body: { role?: AdminRole; isActive?: boolean; reason: string },
) => unwrap(api.PATCH('/v1/admin/team/{id}', { params: { path: { id } }, body }));

/** POST /v1/admin/users/:id/2fa/reset (admin/05). */
export const resetSecondFactor = (id: string, reason: string) =>
  unwrap(
    api.POST('/v1/admin/users/{id}/2fa/reset', { params: { path: { id } }, body: { reason } }),
  );

/** Active super admins: the last one can't be downgraded or deactivated. */
export const activeAdmins = (team: TeamMember[]) =>
  team.filter((m) => m.role === 'admin' && m.isActive).length;
