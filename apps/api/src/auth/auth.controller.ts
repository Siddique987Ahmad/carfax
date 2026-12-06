import { RateLimit, TURNSTILE_HEADER } from '../common/throttle/rate-limit.guard';
import { RateLimiterService } from '../common/throttle/rate-limiter.service';
import { TurnstileService } from '../common/throttle/turnstile.service';
import { AUTH_AUDIENCES, PakistanMobileSchema } from '@carfax/shared';
import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, ApiTags, getSchemaPath } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { getConfig } from '../config';
import { AppError } from '../errors/app-error';
import { CurrentUser, Public, SignedIn } from '../access/access.decorators';
import { AuthService } from './auth.service';
import { SecondFactorService } from './second-factor.service';
import type { Audience } from './otp.service';
import { ADMIN_REFRESH_HOURS, REFRESH_TOKEN_DAYS, type SessionUser } from './token.service';

const AudienceSchema = z
  .enum(AUTH_AUDIENCES)
  .describe(
    'garage: the mobile app; web: the public website; admin: the admin panel (team members only)',
  );

class RequestCodeDto extends createZodDto(
  z.object({
    phone: PakistanMobileSchema,
    audience: AudienceSchema,
    channel: z
      .literal('sms')
      .optional()
      .describe('Only SMS, e.g. after "Send by SMS instead". Default: WhatsApp, then SMS.'),
    language: z.enum(['en', 'ur']).default('en').describe('Language of the message'),
  }),
) {}
class VerifyCodeDto extends createZodDto(
  z.object({
    phone: PakistanMobileSchema,
    audience: AudienceSchema,
    code: z.string().regex(/^\d{6}$/, 'Six digits'),
  }),
) {}
class RefreshDto extends createZodDto(
  z.object({
    refreshToken: z.string().min(20).optional().describe('Garage app; the website uses the cookie'),
    audience: z
      .enum(['web', 'admin'])
      .optional()
      .describe("Which cookie to use when there's no refreshToken: 'admin' for the admin panel"),
  }),
) {}

const SessionUserSchema = z.object({
  id: z.uuid(),
  audience: AudienceSchema,
  roles: z.array(z.string()),
  garages: z.array(z.object({ garageId: z.uuid(), role: z.string() })),
});
class CodeSentDto extends createZodDto(
  z.object({ sent: z.literal(true), expiresInSeconds: z.number() }),
) {}
const SignedInSchema = z.object({
  accessToken: z.string(),
  refreshToken: z
    .string()
    .optional()
    .describe('Garage app only; the website and the admin panel get an httpOnly cookie'),
  expiresIn: z.number().describe('Seconds until the access token expires'),
  user: SessionUserSchema.optional(),
});
class SignedInDto extends createZodDto(SignedInSchema) {}
const SecondFactorNeededSchema = z.object({
  secondFactor: z
    .object({
      status: z
        .enum(['setup', 'required'])
        .describe('setup: first sign-in, set up the authenticator app; required: enter its code'),
      ticket: z.string().describe('For the /auth/2fa/* calls; single use'),
      expiresInSeconds: z.number(),
    })
    .describe('Admin panel only: the second sign-in step comes next (admin/05)'),
});
class SecondFactorNeededDto extends createZodDto(SecondFactorNeededSchema) {}

class TicketDto extends createZodDto(z.object({ ticket: z.string().min(20).max(100) })) {}
class TotpVerifyDto extends createZodDto(
  z.object({
    ticket: z.string().min(20).max(100),
    code: z.string().regex(/^\d{6}$/, 'Six digits'),
  }),
) {}
class RecoveryDto extends createZodDto(
  z.object({ ticket: z.string().min(20).max(100), recoveryCode: z.string().min(10).max(20) }),
) {}
class TotpSetupDto extends createZodDto(
  z.object({
    otpauthUrl: z.string(),
    secret: z.string().describe("For typing in by hand, when the QR code can't be scanned"),
    qrSvg: z.string().describe('The QR code, as an SVG'),
  }),
) {}
class AdminSignedInDto extends createZodDto(
  SignedInSchema.extend({
    recoveryCodes: z
      .array(z.string())
      .optional()
      .describe('Only when the authenticator was just set up: show once, never again'),
    recoveryCodesLeft: z.number().optional().describe('After a recovery code: how many are left'),
  }),
) {}
class MeDto extends createZodDto(
  z.object({
    id: z.uuid(),
    phone: z.string(),
    name: z.string().nullable(),
    roles: z.array(z.string()),
    garages: z.array(z.object({ garageId: z.uuid(), role: z.string() })),
  }),
) {}

/** The website keeps its refresh token in this httpOnly cookie, out of reach of page scripts. */
export const REFRESH_COOKIE = 'carfax_refresh';

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

/**
 * The admin panel's refresh cookie (admin/06): a separate name so a person signed in to both the
 * website and the admin panel in one browser keeps both. SameSite=Strict: the panel and the API
 * are on one site (`admin.` and `api.` of the same domain; localhost ports in development).
 */
export const ADMIN_REFRESH_COOKIE = 'carfax_admin_refresh';
const cookieFor = (audience: 'web' | 'admin') =>
  audience === 'admin' ? ADMIN_REFRESH_COOKIE : REFRESH_COOKIE;

function setRefreshCookie(res: Response, audience: 'web' | 'admin', token: string) {
  res.cookie(cookieFor(audience), token, {
    httpOnly: true,
    secure: getConfig().NODE_ENV === 'production',
    sameSite: audience === 'admin' ? 'strict' : 'lax',
    path: '/v1/auth',
    // The server decides when the session ends (12 hours for admin); this only tidies the cookie.
    maxAge:
      audience === 'admin' ? ADMIN_REFRESH_HOURS * 3_600_000 : REFRESH_TOKEN_DAYS * 86_400_000,
  });
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly secondFactor: SecondFactorService,
    private readonly turnstile: TurnstileService,
    private readonly limiter: RateLimiterService,
  ) {}

  /**
   * Sends a 6-digit code to the phone (WhatsApp first, SMS fallback). At most 3 per phone per 15
   * minutes and 10 per IP per hour (429 with `retryAfterSeconds`). From the website (`audience:
   * web`) a Cloudflare Turnstile token is needed in the `x-turnstile-token` header (403 otherwise);
   * the garage app and the admin panel don't send one.
   */
  @Post('otp/request')
  @Public()
  @HttpCode(200)
  @RateLimit('otpRequestIp')
  @ApiOkResponse({ type: CodeSentDto })
  async requestCode(@Body() body: RequestCodeDto, @Req() req: Request) {
    if (body.audience === 'web') {
      const token = req.headers[TURNSTILE_HEADER];
      if (!(await this.turnstile.verify(typeof token === 'string' ? token : undefined, req.ip)))
        throw new AppError('FORBIDDEN', 403, 'Please confirm you are not a robot', {
          reason: 'human_check',
        });
    }
    if (await this.limiter.isBlocked('phones', body.phone))
      throw new AppError('FORBIDDEN', 403, 'This number is blocked');
    const { expiresInSeconds } = await this.auth.requestCode(body.phone, body.audience, {
      channel: body.channel,
      locale: body.language,
    });
    return { sent: true as const, expiresInSeconds };
  }

  /**
   * Checks the code and signs in, creating the user on first login. The admin panel gets no tokens
   * here: a `secondFactor` ticket for the authenticator step instead (admin/05).
   */
  @Post('otp/verify')
  @Public()
  @HttpCode(200)
  @ApiExtraModels(SignedInDto, SecondFactorNeededDto)
  @ApiOkResponse({
    schema: {
      oneOf: [{ $ref: getSchemaPath(SignedInDto) }, { $ref: getSchemaPath(SecondFactorNeededDto) }],
    },
  })
  async verifyCode(@Body() body: VerifyCodeDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.verifyCode(body.phone, body.audience, body.code);
    if ('secondFactor' in result) return result;
    const { accessToken, refreshToken, expiresIn, user } = result;
    return this.respond(res, body.audience, { accessToken, refreshToken, expiresIn, user });
  }

  /** Admin first sign-in: a new authenticator secret and its QR code (admin/05). */
  @Post('2fa/setup')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ type: TotpSetupDto })
  setupSecondFactor(@Body() body: TicketDto) {
    return this.secondFactor.setup(body.ticket);
  }

  /**
   * The authenticator code: signs in to the admin panel. Right after setup it also returns the 10
   * recovery codes, once. 5 wrong codes and the sign-in starts again.
   */
  @Post('2fa/verify')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ type: AdminSignedInDto })
  async verifySecondFactor(@Body() body: TotpVerifyDto, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, 'admin', await this.secondFactor.verify(body.ticket, body.code));
  }

  /** A recovery code instead of the authenticator. Each works once. */
  @Post('2fa/recovery')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ type: AdminSignedInDto })
  async recoverSecondFactor(@Body() body: RecoveryDto, @Res({ passthrough: true }) res: Response) {
    return this.respond(
      res,
      'admin',
      await this.secondFactor.recover(body.ticket, body.recoveryCode),
    );
  }

  /**
   * New tokens for an old refresh token (body for the garage app; cookie for the website and,
   * with `audience: 'admin'`, the admin panel). Rotates it.
   */
  @Post('refresh')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ type: SignedInDto })
  async refresh(
    @Body() body: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = body.refreshToken ?? readCookie(req, cookieFor(body.audience ?? 'web'));
    if (!token) throw new AppError('UNAUTHORIZED', 401, 'Sign in again', { reason: 'missing' });
    const { audience, ...tokens } = await this.auth.refresh(token);
    return this.respond(res, audience, tokens);
  }

  /** Signs out this device: every token from this login stops working. */
  @Post('logout')
  @Public()
  @HttpCode(204)
  async logout(
    @Body() body: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookie = cookieFor(body.audience ?? 'web');
    const token = body.refreshToken ?? readCookie(req, cookie);
    if (token) await this.auth.logout(token);
    res.clearCookie(cookie, { path: '/v1/auth' });
  }

  /** The signed-in user. */
  @Get('me')
  @SignedIn()
  @ApiOkResponse({ type: MeDto })
  me(@CurrentUser() user: SessionUser) {
    return this.auth.me(user);
  }

  private respond<
    T extends { accessToken: string; refreshToken: string; expiresIn: number; user?: SessionUser },
  >(res: Response, audience: Audience, tokens: T): Omit<T, 'refreshToken'> | T {
    if (audience === 'web' || audience === 'admin') {
      setRefreshCookie(res, audience, tokens.refreshToken);
      const { refreshToken: _, ...rest } = tokens;
      return rest;
    }
    return tokens;
  }
}
