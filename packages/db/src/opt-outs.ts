import { sql } from 'drizzle-orm';

/**
 * The opt-out key of a phone, in sql: a phone column or value → the hex SHA-256 kept in
 * `message_opt_outs.phone_hash` (workers/05). Node's sha256 of the same '+923…' string matches.
 */
export const phoneHash = (phone: unknown) =>
  sql`encode(sha256(convert_to(${phone}, 'UTF8')), 'hex')`;
