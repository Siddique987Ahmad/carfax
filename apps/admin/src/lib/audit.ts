import { type Schema, unwrap } from '@carfax/api-client';
import { api } from '@/lib/api';

export type AuditEntry = Schema<'AuditDto'>['items'][number];
export type AuditFilters = {
  actor: string;
  entity: string;
  entityId: string;
  action: string;
  from: string;
  to: string;
};
export const AUDIT_PAGE_SIZE = 50;

/** GET /v1/admin/audit (admin/20), newest first. */
export const fetchAudit = (f: AuditFilters, page: number) =>
  unwrap(
    api.GET('/v1/admin/audit', {
      params: {
        query: {
          page,
          pageSize: AUDIT_PAGE_SIZE,
          ...(f.actor ? { actor: f.actor } : {}),
          ...(f.entity ? { entity: f.entity } : {}),
          ...(f.entityId ? { entity_id: f.entityId } : {}),
          ...(f.action ? { action: f.action } : {}),
          ...(f.from ? { from: f.from } : {}),
          ...(f.to ? { to: f.to } : {}),
        },
      },
    }),
  );

export const fetchAuditFilters = () => unwrap(api.GET('/v1/admin/audit/filters'));

/** Where a record lives in the admin panel, for the "changed record" link. */
export function entityLink(entity: string, id: string | null): string | null {
  if (!id) return null;
  const paths: Record<string, string> = {
    garage: '/garages',
    car: '/cars',
    job: '/jobs',
    report_order: '/orders',
    dealer_account: '/dealers',
    dispute: '/disputes',
  };
  return paths[entity] ? `${paths[entity]}/${id}` : null;
}

/** "History" from a garage, car or job page: the log filtered to that record. */
export const historyLink = (entity: string, id: string) => `/audit?entity=${entity}&entityId=${id}`;

export interface DiffRow {
  field: string;
  before: string;
  after: string;
  changed: boolean;
}

const show = (v: unknown): string =>
  v === undefined ? '' : v === null ? '—' : typeof v === 'string' ? v : JSON.stringify(v);

/**
 * Before and after, field by field (admin/20): every key of either side, changed ones marked.
 * A side that's missing (an add, or a delete) shows as empty.
 */
export function auditDiff(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): DiffRow[] {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  return keys.map((field) => {
    const b = before?.[field];
    const a = after?.[field];
    return {
      field,
      before: show(b),
      after: show(a),
      changed: JSON.stringify(b) !== JSON.stringify(a),
    };
  });
}
