// The first team member (admin/04): there's no sign-up page for the admin panel.
//   pnpm --filter @carfax/api seed:admin --phone=03001234567 [--name="Ayesha"] [--role=admin|ops|support]
// Needs DATABASE_URL. Safe to run again: it only adds what's missing.
import { parseArgs } from 'node:util';
import { createDb } from '@carfax/db';
import { ADMIN_ROLES, type AdminRole } from '@carfax/shared';
import { seedStaff } from './auth/staff';

async function main() {
  const { values } = parseArgs({
    options: {
      phone: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string', default: 'admin' },
    },
  });
  if (!values.phone) throw new Error('Give --phone=03XXXXXXXXX');
  if (!ADMIN_ROLES.includes(values.role as AdminRole))
    throw new Error(`--role must be one of ${ADMIN_ROLES.join(', ')}`);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');

  const { db, pool } = createDb(url);
  try {
    const result = await seedStaff(db, {
      phone: values.phone,
      name: values.name,
      role: values.role as AdminRole,
    });
    console.log(
      `${result.created ? 'created' : 'updated'} ${result.phone} with the ${result.role} role; ` +
        'they can now sign in to the admin panel',
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
