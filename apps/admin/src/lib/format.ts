/** A database status for people: 'not_returned' → 'Not returned'. */
export function statusLabel(status: string): string {
  const words = status.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'Super admin',
  ops: 'Ops',
  support: 'Support',
};
/** Team roles as people say them: `admin` is "Super admin" (admin/06). */
export const roleLabel = (role: string) => ROLE_LABELS[role] ?? role;
