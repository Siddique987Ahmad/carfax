import { CLAIM_METHODS, DISPUTE_STATUSES, ReportSnapshotSchema } from '@carfax/shared';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, SignedIn } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { RateLimit } from '../common/throttle/rate-limit.guard';
import { AppError } from '../errors/app-error';
import { OwnerService } from './owner.service';

class ClaimDto extends createZodDto(
  z.object({
    plate: z
      .string()
      .trim()
      .min(3)
      .max(20)
      .optional()
      .describe('Finds the car; not proof on its own'),
    chassisNo: z
      .string()
      .trim()
      .min(6)
      .max(40)
      .optional()
      .describe('The full chassis number from the registration book: proof if it matches'),
  }),
) {}
class ClaimResultDto extends createZodDto(
  z.object({
    carId: z.string().uuid(),
    method: z.enum(CLAIM_METHODS),
    alreadyClaimed: z.boolean(),
  }),
) {}
const ownerCar = z.object({
  carId: z.string().uuid(),
  make: z.string().nullable(),
  model: z.string().nullable(),
  year: z.number().int().nullable(),
  regNo: z.string().nullable(),
  method: z.enum(CLAIM_METHODS),
  claimedAt: z.string(),
  recordsUntil: z
    .string()
    .nullable()
    .describe('Someone claimed the car after you: records up to this day'),
});
class OwnerCarsDto extends createZodDto(z.object({ cars: z.array(ownerCar) })) {}
class RecordDto extends createZodDto(
  z.object({ recordsUntil: z.string().nullable(), report: ReportSnapshotSchema }),
) {}
class DisputeDto extends createZodDto(
  z.object({
    carId: z.string().uuid(),
    jobId: z.string().uuid().optional().describe("The record you say is wrong (a service's jobId)"),
    message: z.string().trim().min(5).max(2000),
  }),
) {}
const dispute = z.object({
  id: z.string().uuid(),
  carId: z.string().uuid(),
  jobId: z.string().uuid().nullable(),
  message: z.string(),
  status: z.enum(DISPUTE_STATUSES),
  resolutionNote: z.string().nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
});
class DisputeViewDto extends createZodDto(dispute) {}
class DisputesDto extends createZodDto(z.object({ disputes: z.array(dispute) })) {}

const webOnly = (user: SessionUser) => {
  if (user.audience !== 'web')
    throw new AppError('FORBIDDEN', 403, 'Sign in on the website to manage your car');
};

/** Car owners: claim a car, see its record for free (api/20). */
@ApiTags('owner')
@Controller('owner')
export class OwnerController {
  constructor(private readonly owner: OwnerService) {}

  /**
   * Claim a car. Proof is your phone being on one of its service records, or its full chassis
   * number; a plate alone isn't enough. 403 `not_verified` otherwise (also for cars we don't
   * know). 10 tries an hour.
   */
  @Post('claim')
  @SignedIn()
  @HttpCode(200)
  @RateLimit('ownerClaim')
  @ApiOkResponse({ type: ClaimResultDto })
  claim(@CurrentUser() user: SessionUser, @Body() body: ClaimDto) {
    webOnly(user);
    return this.owner.claim(user.id, body);
  }

  @Get('cars')
  @SignedIn()
  @ApiOkResponse({ type: OwnerCarsDto })
  async cars(@CurrentUser() user: SessionUser) {
    return { cars: await this.owner.cars(user.id) };
  }

  /** Your car's record, in the report's shape, free. 404 for a car you haven't claimed. */
  @Get('cars/:carId')
  @SignedIn()
  @ApiOkResponse({ type: RecordDto })
  record(@CurrentUser() user: SessionUser, @Param('carId', ParseUUIDPipe) carId: string) {
    return this.owner.record(user.id, carId);
  }
}

/** An owner reporting a wrong record (api/20); ops reviews it (admin/19). */
@ApiTags('owner')
@Controller('disputes')
export class OwnerDisputesController {
  constructor(private readonly owner: OwnerService) {}

  /** Report a wrong record on a car you claimed. It shows as "under review" until ops decide. */
  @Post()
  @SignedIn()
  @RateLimit('disputes')
  @ApiCreatedResponse({ type: DisputeViewDto })
  create(@CurrentUser() user: SessionUser, @Body() body: DisputeDto) {
    webOnly(user);
    return this.owner.dispute(user.id, body);
  }

  /** Your disputes and what was decided. */
  @Get()
  @SignedIn()
  @ApiOkResponse({ type: DisputesDto })
  list(@CurrentUser() user: SessionUser) {
    return this.owner.disputes(user.id);
  }
}
