import { GARAGE_STATUSES, SPOT_CHECK_RESULTS } from '@carfax/shared';
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { AdminGarageTrustService } from './garage-trust.service';

const Stats = z.object({
  jobs: z.number().int(),
  rejected: z.number().int(),
  flagged: z.number().int(),
  noPhoto: z.number().int(),
  photosWithLocation: z.number().int(),
  farPhotos: z.number().int(),
  topCarJobs: z.number().int(),
});
const Reason = z.object({
  code: z.enum(['rejected', 'flagged', 'noPhoto', 'farPhotos', 'sameCar']),
  penalty: z.number().int(),
  text: z.string().describe('e.g. "38% of jobs flagged in 30 days"'),
});
const Visit = z.object({ visitedAt: z.iso.datetime(), result: z.enum(SPOT_CHECK_RESULTS) });

class RiskDto extends createZodDto(
  z.object({
    items: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        city: z.string(),
        status: z.enum(GARAGE_STATUSES),
        score: z.number().int().describe('Now, from the last 30 days'),
        savedScore: z.number().int().describe('As saved by the nightly worker'),
        reasons: z.array(Reason),
        stats: Stats,
        lastSpotCheck: Visit.nullable(),
      }),
    ),
  }),
) {}
class TrustDto extends createZodDto(
  z.object({
    score: z.number().int(),
    reasons: z.array(Reason),
    stats: Stats,
    spotChecks: z.array(
      Visit.extend({ id: z.uuid(), notes: z.string().nullable(), by: z.string().nullable() }),
    ),
    excludedJobs: z.number().int().describe('Jobs kept out of reports'),
    approvedJobs: z.number().int(),
  }),
) {}
class IdDto extends createZodDto(z.object({ id: z.uuid() })) {}
class SpotCheckDto extends createZodDto(
  z.object({
    visitedAt: z.iso.datetime(),
    result: z.enum(SPOT_CHECK_RESULTS),
    notes: z.string().trim().max(2000).optional(),
    excludeJobs: z
      .boolean()
      .optional()
      .describe('Required when result is removed: keep its past jobs out of reports?'),
  }),
) {}
class CreatedDto extends createZodDto(z.object({ id: z.uuid() })) {}
class ExclusionDto extends createZodDto(
  z.object({
    exclude: z.boolean(),
    reason: z.string().trim().min(10).max(500).describe('Kept in the audit log'),
  }),
) {}
class ExclusionResultDto extends createZodDto(
  z.object({ jobs: z.number().int().describe('Jobs changed') }),
) {}

/**
 * Garage trust scores and spot-checks (admin/15). Registered before AdminGaragesController, whose
 * `:id` and `:id/:action` routes would otherwise catch these paths.
 */
@ApiTags('admin')
@Controller('admin/garages')
export class AdminGarageTrustController {
  constructor(private readonly trust: AdminGarageTrustService) {}

  /** The riskiest garages first, with the reasons (not suspended garages). */
  @Get('risk')
  @AdminPermission('garages.view')
  @ApiOkResponse({ type: RiskDto })
  risk() {
    return this.trust.risk();
  }

  /** One garage's score, reasons, spot-check visits and report exclusion. */
  @Get(':id/trust')
  @AdminPermission('garages.view')
  @ApiOkResponse({ type: TrustDto })
  detail(@Param() p: IdDto) {
    return this.trust.trust(p.id);
  }

  /** Log a visit. `removed` suspends the garage and needs `excludeJobs`. Audited. */
  @Post(':id/spot-checks')
  @AdminPermission('garages.manage')
  @ApiCreatedResponse({ type: CreatedDto })
  addSpotCheck(@Param() p: IdDto, @Body() body: SpotCheckDto, @CurrentUser() actor: SessionUser) {
    return this.trust.addSpotCheck(actor.id, p.id, body);
  }

  /** Keep all of this garage's jobs out of reports, or put them back. Audited. */
  @Post(':id/report-exclusion')
  @AdminPermission('garages.manage')
  @HttpCode(200)
  @ApiOkResponse({ type: ExclusionResultDto })
  setExclusion(@Param() p: IdDto, @Body() body: ExclusionDto, @CurrentUser() actor: SessionUser) {
    return this.trust.setExclusion(actor.id, p.id, body.exclude, body.reason);
  }
}
