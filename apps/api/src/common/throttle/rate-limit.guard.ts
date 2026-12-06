import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppError } from '../../errors/app-error';
import { LIMITS, type LimitName } from './limits';
import { RateLimiterService } from './rate-limiter.service';
import { TurnstileService } from './turnstile.service';

const RATE_LIMITS = 'carfax:rate-limits';

/** Applies named limits from LIMITS to a route (api/14); several can be stacked. */
export const RateLimit = (...names: LimitName[]) => SetMetadata(RATE_LIMITS, names);

export const TURNSTILE_HEADER = 'x-turnstile-token';

/**
 * Runs after the access guard on every route (APP_GUARD): refuses blocked IPs, then counts the
 * route's limits. Over a limit: 429 RATE_LIMITED with `retryAfterSeconds` (and a Retry-After
 * header). Past a limit's `humanCheckAfter`: a valid Turnstile token is needed, or 403
 * HUMAN_CHECK_REQUIRED-style FORBIDDEN with `reason: 'human_check'`.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiterService,
    private readonly turnstile: TurnstileService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<Request & { user?: { id: string } }>();
    if (req.ip && (await this.limiter.isBlocked('ips', req.ip)))
      throw new AppError('FORBIDDEN', 403, 'Access from this network is blocked');
    const names = this.reflector.getAllAndOverride<LimitName[] | undefined>(RATE_LIMITS, [
      context.getHandler(),
      context.getClass(),
    ]);
    for (const name of names ?? []) {
      const rule = LIMITS[name];
      const who = rule.by === 'account' ? req.user?.id : req.ip;
      if (!who) continue;
      const hit = await this.limiter.hit(`${name}:${who}`, rule.windowSeconds);
      if (!hit) continue;
      if (hit.count > rule.limit)
        throw new AppError('RATE_LIMITED', 429, 'Too many requests; try again later', {
          retryAfterSeconds: hit.retryAfterSeconds,
        });
      if ('humanCheckAfter' in rule && hit.count > rule.humanCheckAfter) {
        const token = req.headers[TURNSTILE_HEADER];
        if (!(await this.turnstile.verify(typeof token === 'string' ? token : undefined, req.ip)))
          throw new AppError('FORBIDDEN', 403, 'Please confirm you are not a robot', {
            reason: 'human_check',
          });
      }
    }
    return true;
  }
}
