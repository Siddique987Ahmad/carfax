import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS } from '../../redis/redis.module';

// Counts the hit and starts the window on the first one, in one step, so every API instance
// sharing Redis sees the same count and two hits at once can't both slip past.
const HIT_SCRIPT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('TTL', KEYS[1])}
`;

export interface Hit {
  count: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window counters in Redis (api/14), shared by every API instance, plus the blocked IPs and
 * phones lists (Redis sets `blocked:ips`, `blocked:phones`; ops edit them by hand for now).
 * If Redis is down the limits are skipped, logged, rather than taking the API down with them.
 */
@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger('RateLimit');

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async hit(key: string, windowSeconds: number): Promise<Hit | null> {
    try {
      const [count, ttl] = (await this.redis.eval(HIT_SCRIPT, 1, `rl:${key}`, windowSeconds)) as [
        number,
        number,
      ];
      return { count, retryAfterSeconds: Math.max(ttl, 1) };
    } catch (error) {
      this.logger.warn(`rate limit skipped, Redis unavailable: ${(error as Error).message}`);
      return null;
    }
  }

  async isBlocked(kind: 'ips' | 'phones', value: string): Promise<boolean> {
    try {
      return (await this.redis.sismember(`blocked:${kind}`, value)) === 1;
    } catch {
      return false;
    }
  }
}
