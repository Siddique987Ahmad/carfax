import { Injectable, Logger } from '@nestjs/common';
import { getConfig } from '../../config';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Cloudflare Turnstile, the human check (api/14). The website sends the widget's token in the
 * `x-turnstile-token` header. Without TURNSTILE_SECRET_KEY (allowed outside production) any
 * non-empty token passes, so local development works without Cloudflare; a missing one never does.
 */
@Injectable()
export class TurnstileService {
  private readonly logger = new Logger('Turnstile');

  async verify(token: string | undefined, ip: string | undefined): Promise<boolean> {
    if (!token) return false;
    const secret = getConfig().TURNSTILE_SECRET_KEY;
    if (!secret) return true;
    try {
      const body = new URLSearchParams({
        secret,
        response: token,
        ...(ip ? { remoteip: ip } : {}),
      });
      const res = await fetch(VERIFY_URL, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(5000),
      });
      const result = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
      if (!result.success) this.logger.warn(`token refused: ${result['error-codes']?.join(',')}`);
      return result.success === true;
    } catch (error) {
      // Cloudflare unreachable: refuse, the person can try again.
      this.logger.error(`verification failed: ${(error as Error).message}`);
      return false;
    }
  }
}
