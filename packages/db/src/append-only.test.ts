import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from './schema/audit';
import { withSystem } from './scope';
import { createTestDatabase } from './testing/test-db';

// As carfax_app (t.app.db), the role the API and workers run as.
let t: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => {
  t = await createTestDatabase({ migrated: true });
});
afterAll(async () => {
  await t?.drop();
});

describe('the audit log is add-only for the app (db/06, admin/20)', () => {
  it('the app can add and read rows, but not change or delete them', async () => {
    const [row] = await withSystem(t.app.db, (tx) =>
      tx.insert(auditLogs).values({ action: 'test.add', entity: 'test' }).returning(),
    );
    const cause = async (q: ReturnType<typeof sql>) => {
      try {
        await withSystem(t.app.db, (tx) => tx.execute(q));
        return 'ran';
      } catch (e) {
        return (e as { cause?: { code?: string } }).cause?.code;
      }
    };
    // 42501: permission denied.
    expect(await cause(sql`update audit_logs set note = 'x' where id = ${row!.id}`)).toBe('42501');
    expect(await cause(sql`delete from audit_logs where id = ${row!.id}`)).toBe('42501');
    expect(await cause(sql`truncate audit_logs`)).toBe('42501');
    expect(await cause(sql`update dealer_credit_ledger set change = 1`)).toBe('42501');
    expect(await cause(sql`delete from dealer_credit_ledger`)).toBe('42501');
  });
});
