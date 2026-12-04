import { createHash, randomBytes } from 'node:crypto';
import { type Db, schema, withSystem } from '@carfax/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import QRCode from 'qrcode';
import { getConfig } from '../config';
import { DB } from '../db/db.module';
import { AppError } from '../errors/app-error';
import { REDIS } from '../redis/redis.module';
import { open, seal } from './secret-box';
import { findStaff } from './staff';
import { type IssuedTokens, type SessionUser, TokenService } from './token.service';
import { base32Encode, matchTotp, newTotpSecret, otpauthUrl } from './totp';

/** How long the step between the phone code and the authenticator code may take. */
export const TICKET_TTL_SECONDS = 5 * 60;
/** Wrong authenticator or recovery codes allowed per ticket; then sign in again from the start. */
export const SECOND_FACTOR_MAX_ATTEMPTS = 5;
export const RECOVERY_CODE_COUNT = 10;

export type SecondFactorStatus = 'setup' | 'required';
export interface SecondFactorTicket {
  status: SecondFactorStatus;
  ticket: string;
  expiresInSeconds: number;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** Recovery codes: 10 base32 characters (50 bits), shown as XXXXX-XXXXX. */
const newRecoveryCode = () => {
  const raw = base32Encode(randomBytes(7)).slice(0, 10);
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
};
const normaliseRecoveryCode = (code: string) => code.toUpperCase().replace(/[^A-Z2-7]/g, '');

// Counts a try on the ticket and returns its user, in one step. The 6th try deletes the ticket.
const ATTEMPT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then return {'missing'} end
local n = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
if n > tonumber(ARGV[1]) then
  redis.call('DEL', KEYS[1])
  return {'locked'}
end
return {'ok', redis.call('HGET', KEYS[1], 'userId'), tostring(tonumber(ARGV[1]) - n)}
`;

/**
 * The admin panel's second factor (admin/05): after the phone code, an authenticator-app code
 * (set up on first sign-in) or a one-time recovery code. Tokens are only issued here, never after
 * the phone code alone. The authenticator secret is stored encrypted (secret-box.ts).
 */
@Injectable()
export class SecondFactorService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly tokens: TokenService,
  ) {}

  private ticketKey = (ticket: string) => `2fa-ticket:${sha256(ticket)}`;

  /** After a team member's phone code: a short, single-use ticket for the second step. */
  async issueTicket(userId: string): Promise<SecondFactorTicket> {
    const [user] = await withSystem(this.db, (tx) =>
      tx
        .select({ enabledAt: schema.users.totpEnabledAt })
        .from(schema.users)
        .where(eq(schema.users.id, userId)),
    );
    const ticket = randomBytes(32).toString('base64url');
    const key = this.ticketKey(ticket);
    await this.redis
      .multi()
      .hset(key, { userId, attempts: 0 })
      .expire(key, TICKET_TTL_SECONDS)
      .exec();
    return {
      status: user?.enabledAt ? 'required' : 'setup',
      ticket,
      expiresInSeconds: TICKET_TTL_SECONDS,
    };
  }

  private async peek(ticket: string): Promise<string> {
    const userId = await this.redis.hget(this.ticketKey(ticket), 'userId');
    if (!userId) throw expired();
    return userId;
  }

  /** Counts a try against the ticket; returns the user and the tries left after this one. */
  private async attempt(ticket: string): Promise<{ userId: string; attemptsLeft: number }> {
    const result = (await this.redis.eval(
      ATTEMPT_SCRIPT,
      1,
      this.ticketKey(ticket),
      SECOND_FACTOR_MAX_ATTEMPTS,
    )) as string[];
    if (result[0] === 'missing') throw expired();
    if (result[0] === 'locked')
      throw new AppError('OTP_LOCKED', 400, 'Too many wrong codes; sign in again');
    return { userId: result[1]!, attemptsLeft: Number(result[2]) };
  }

  private async loadUser(userId: string) {
    const [user] = await withSystem(this.db, (tx) =>
      tx.select().from(schema.users).where(eq(schema.users.id, userId)),
    );
    // Still a team member? The role may have gone since the phone code.
    if (!user || !(await findStaff(this.db, user.phone))) throw expired();
    return user;
  }

  /**
   * First sign-in: a new secret, stored encrypted but not active until a code from it is entered
   * (`verify`). Calling it again replaces the secret (e.g. the QR code was scanned into the wrong app).
   */
  async setup(ticket: string): Promise<{ otpauthUrl: string; secret: string; qrSvg: string }> {
    const user = await this.loadUser(await this.peek(ticket));
    if (user.totpEnabledAt)
      throw new AppError('CONFLICT', 409, 'The authenticator app is already set up');
    const secret = newTotpSecret();
    await withSystem(this.db, (tx) =>
      tx
        .update(schema.users)
        .set({ totpSecretEnc: seal(secret, getConfig().TOTP_ENCRYPTION_KEY) })
        .where(and(eq(schema.users.id, user.id), isNull(schema.users.totpEnabledAt))),
    );
    const url = otpauthUrl(secret, user.phone);
    const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { otpauthUrl: url, secret, qrSvg };
  }

  /**
   * An authenticator code. On first sign-in it switches the second factor on and returns the
   * recovery codes, shown once. A code can't be used twice, even within its 30 seconds.
   */
  async verify(
    ticket: string,
    code: string,
    now = new Date(),
  ): Promise<IssuedTokens & { user: SessionUser; recoveryCodes?: string[] }> {
    const { userId, attemptsLeft } = await this.attempt(ticket);
    const user = await this.loadUser(userId);
    if (!user.totpSecretEnc)
      throw new AppError('BAD_REQUEST', 400, 'Set up the authenticator app first');
    const secret = open(user.totpSecretEnc, getConfig().TOTP_ENCRYPTION_KEY);
    const step = matchTotp(secret, code, now);
    // Replay: the step must be later than the last one used. SET … GET is atomic.
    const lastKey = `2fa-last-step:${userId}`;
    const fresh =
      step !== null &&
      Number(
        (await this.redis.eval(
          `local last = tonumber(redis.call('GET', KEYS[1]) or '-1')
         if tonumber(ARGV[1]) <= last then return 0 end
         redis.call('SET', KEYS[1], ARGV[1], 'EX', 120)
         return 1`,
          1,
          lastKey,
          step,
        )) as number,
      ) === 1;
    if (!fresh) throw new AppError('OTP_INVALID', 400, 'Wrong code', { attemptsLeft });

    let recoveryCodes: string[] | undefined;
    if (!user.totpEnabledAt) {
      recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
      await withSystem(this.db, async (tx) => {
        await tx
          .update(schema.users)
          .set({ totpEnabledAt: now })
          .where(eq(schema.users.id, userId));
        await tx
          .delete(schema.adminRecoveryCodes)
          .where(eq(schema.adminRecoveryCodes.userId, userId));
        await tx
          .insert(schema.adminRecoveryCodes)
          .values(
            recoveryCodes!.map((c) => ({ userId, codeHash: sha256(normaliseRecoveryCode(c)) })),
          );
        await tx.insert(schema.auditLogs).values({
          actorId: userId,
          action: 'user.2fa_enabled',
          entity: 'user',
          entityId: userId,
        });
      });
    }
    return { ...(await this.signIn(ticket, userId)), ...(recoveryCodes ? { recoveryCodes } : {}) };
  }

  /** A recovery code instead of the authenticator (phone lost). Each code works once. */
  async recover(
    ticket: string,
    code: string,
  ): Promise<IssuedTokens & { user: SessionUser; recoveryCodesLeft: number }> {
    const { userId, attemptsLeft } = await this.attempt(ticket);
    const user = await this.loadUser(userId);
    if (!user.totpEnabledAt)
      throw new AppError('BAD_REQUEST', 400, 'Set up the authenticator app first');
    const left = await withSystem(this.db, async (tx) => {
      const [used] = await tx
        .update(schema.adminRecoveryCodes)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(schema.adminRecoveryCodes.userId, userId),
            eq(schema.adminRecoveryCodes.codeHash, sha256(normaliseRecoveryCode(code))),
            isNull(schema.adminRecoveryCodes.usedAt),
          ),
        )
        .returning({ id: schema.adminRecoveryCodes.id });
      if (!used) return null;
      await tx.insert(schema.auditLogs).values({
        actorId: userId,
        action: 'user.2fa_recovery_code_used',
        entity: 'user',
        entityId: userId,
      });
      const [row] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.adminRecoveryCodes)
        .where(
          and(
            eq(schema.adminRecoveryCodes.userId, userId),
            isNull(schema.adminRecoveryCodes.usedAt),
          ),
        );
      return row!.n;
    });
    if (left === null)
      throw new AppError('OTP_INVALID', 400, 'Wrong recovery code', { attemptsLeft });
    return { ...(await this.signIn(ticket, userId)), recoveryCodesLeft: left };
  }

  /** Both factors passed: the ticket is used up and the tokens are issued. */
  private async signIn(ticket: string, userId: string) {
    if ((await this.redis.del(this.ticketKey(ticket))) !== 1) throw expired();
    await withSystem(this.db, (tx) =>
      tx.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, userId)),
    );
    const loaded = await this.tokens.loadSessionUser(userId, 'admin');
    const { isActive: _, ...session } = loaded;
    return { ...(await this.tokens.issue(session)), user: session };
  }

  /**
   * A super admin clears another team member's second factor (lost phone and recovery codes): they
   * set it up again at their next sign-in. Their admin-panel sessions end. Audited.
   */
  async reset(actorId: string, userId: string, reason: string): Promise<void> {
    if (actorId === userId)
      throw new AppError('FORBIDDEN', 403, 'Ask another super admin to reset your second factor');
    await withSystem(this.db, async (tx) => {
      const [user] = await tx
        .select({ id: schema.users.id, enabledAt: schema.users.totpEnabledAt })
        .from(schema.users)
        .where(eq(schema.users.id, userId));
      if (!user) throw new AppError('NOT_FOUND', 404, 'No such user');
      await tx
        .update(schema.users)
        .set({ totpSecretEnc: null, totpEnabledAt: null })
        .where(eq(schema.users.id, userId));
      await tx
        .delete(schema.adminRecoveryCodes)
        .where(eq(schema.adminRecoveryCodes.userId, userId));
      await tx
        .update(schema.refreshTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(schema.refreshTokens.userId, userId),
            eq(schema.refreshTokens.audience, 'admin'),
            isNull(schema.refreshTokens.revokedAt),
          ),
        );
      await tx.insert(schema.auditLogs).values({
        actorId,
        action: 'user.2fa_reset',
        entity: 'user',
        entityId: userId,
        note: reason,
        before: { totpEnabledAt: user.enabledAt?.toISOString() ?? null },
        after: { totpEnabledAt: null },
      });
    });
  }
}

const expired = () =>
  new AppError('UNAUTHORIZED', 401, 'This sign-in has expired; start again', { reason: 'ticket' });
