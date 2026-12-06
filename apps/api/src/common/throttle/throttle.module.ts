import { Global, Module } from '@nestjs/common';
import { RateLimiterService } from './rate-limiter.service';
import { TurnstileService } from './turnstile.service';

/** Rate limits, blocked lists and the human check (api/14). The guard is registered in AppModule. */
@Global()
@Module({
  providers: [RateLimiterService, TurnstileService],
  exports: [RateLimiterService, TurnstileService],
})
export class ThrottleModule {}
