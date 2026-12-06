import { CITIES, FLAG_CODES } from '@carfax/shared';
import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { AdminJobsService } from './jobs.service';

const filters = {
  garageId: z.uuid().optional(),
  city: z.enum(CITIES).optional(),
};
class FlaggedQueryDto extends createZodDto(
  z.object({
    ...filters,
    code: z.enum(FLAG_CODES).optional().describe('Only jobs with this open flag'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
) {}
class FlaggedCountsQueryDto extends createZodDto(z.object(filters)) {}

class FlaggedListDto extends createZodDto(
  z.object({
    items: z.array(
      z.object({
        id: z.uuid(),
        serviceDate: z.iso.date(),
        regNo: z.string().nullable(),
        odometerKm: z.number().int().nullable(),
        car: z.object({
          id: z.uuid(),
          name: z.string().nullable(),
          year: z.number().int().nullable(),
        }),
        garage: z.object({ id: z.uuid(), name: z.string(), city: z.string() }),
        codes: z.array(z.string()).describe('Its open flags (FLAG_CODES)'),
        flaggedAt: z.iso.datetime().describe('When its oldest open flag was raised: the wait'),
      }),
    ),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  }),
) {}
class FlaggedCountsDto extends createZodDto(
  z.object({
    total: z.number().int(),
    byCode: z.object(Object.fromEntries(FLAG_CODES.map((c) => [c, z.number().int()]))),
  }),
) {}

class JobParamDto extends createZodDto(z.object({ id: z.uuid() })) {}
class PhotoParamDto extends createZodDto(z.object({ id: z.uuid(), photoId: z.uuid() })) {}
class DecisionDto extends createZodDto(
  z.object({
    decision: z.enum(['approve', 'reject']),
    note: z
      .string()
      .trim()
      .min(5)
      .max(1000)
      .describe('Why: kept in the audit log, and the garage sees it as a review note'),
    correctedOdometerKm: z
      .number()
      .int()
      .min(0)
      .max(2_000_000)
      .optional()
      .describe('Approve only: the reading as it really is (e.g. the photo shows a misread)'),
  }),
) {}
class DecisionResultDto extends createZodDto(
  z.object({
    status: z.enum(['approved', 'rejected']),
    resolvedFlags: z.number().int(),
    odometerCorrected: z.boolean(),
  }),
) {}
class OriginalPhotoDto extends createZodDto(
  z.object({ url: z.string(), expiresInSeconds: z.number().int() }),
) {}
class JobReviewDto extends createZodDto(
  z.object({
    id: z.uuid(),
    status: z.string(),
    serviceDate: z.iso.date(),
    regNo: z.string().nullable(),
    odometerKm: z.number().int().nullable(),
    odometerNotWorking: z.boolean(),
    totalPkr: z.number().int().nullable(),
    notes: z.string().nullable(),
    excludedFromReports: z.boolean(),
    loggedAt: z.iso.datetime(),
    syncedAt: z.iso.datetime(),
    createdBy: z.string().nullable(),
    car: z.object({ id: z.uuid(), name: z.string().nullable(), year: z.number().int().nullable() }),
    garage: z.object({ id: z.uuid(), name: z.string(), city: z.string(), status: z.string() }),
    items: z.array(
      z.object({
        id: z.uuid(),
        workType: z.string(),
        description: z.string().nullable(),
        partName: z.string().nullable(),
        partPricePkr: z.number().int().nullable(),
        labourPricePkr: z.number().int().nullable(),
      }),
    ),
    photos: z.array(
      z.object({
        id: z.uuid(),
        kind: z.enum(['odometer', 'before', 'after']),
        takenAt: z.iso.datetime(),
        ocrReading: z.number().int().nullable().describe('What the phone read from the photo'),
        location: z.object({ lat: z.number(), lng: z.number() }).nullable(),
        distanceFromGarageKm: z.number().nullable(),
        exifTakenAt: z.iso.datetime().nullable(),
        state: z
          .enum(['ready', 'processing', 'invalid', 'not_uploaded'])
          .describe('invalid: not a readable photo (invalidReason)'),
        invalidReason: z.string().nullable(),
        displayUrl: z.string().nullable().describe('5-minute link to the display version'),
        thumbUrl: z.string().nullable(),
      }),
    ),
    flags: z.array(
      z.object({
        id: z.uuid(),
        code: z.string(),
        description: z.string(),
        details: z.record(z.string(), z.unknown()).nullable(),
        raisedAt: z.iso.datetime(),
        resolvedAt: z.iso.datetime().nullable(),
        resolvedBy: z.string().nullable(),
      }),
    ),
    carTimeline: z
      .array(
        z.object({
          jobId: z.uuid(),
          serviceDate: z.iso.date(),
          odometerKm: z.number().int().nullable(),
          status: z.string(),
          garage: z.string(),
          isThisJob: z.boolean(),
        }),
      )
      .describe('Every job of the car (merged duplicates included), oldest first'),
    decisions: z.array(
      z.object({
        action: z.string(),
        note: z.string().nullable(),
        at: z.iso.datetime(),
        by: z.string().nullable(),
      }),
    ),
    nextFlaggedJobId: z
      .uuid()
      .nullable()
      .describe('The next job in the queue, for "Approve and next"'),
  }),
) {}

/** Jobs for the ops team. The flagged queue (admin/09); reviewing one comes with admin/10. */
@ApiTags('admin')
@Controller('admin/jobs')
export class AdminJobsController {
  constructor(private readonly jobs: AdminJobsService) {}

  /** Flagged jobs waiting for review, oldest first. */
  @Get('flagged')
  @AdminPermission('jobs.view')
  @ApiOkResponse({ type: FlaggedListDto })
  async flagged(@Query() query: FlaggedQueryDto) {
    const { items, total } = await this.jobs.flagged(query);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** Counts for the tabs and the menu badge. */
  @Get('flagged/counts')
  @AdminPermission('jobs.view')
  @ApiOkResponse({ type: FlaggedCountsDto })
  counts(@Query() query: FlaggedCountsQueryDto) {
    return this.jobs.counts(query);
  }

  /** One job with everything needed to judge it (admin/10). */
  @Get(':id')
  @AdminPermission('jobs.view')
  @ApiOkResponse({ type: JobReviewDto })
  review(@Param() params: JobParamDto) {
    return this.jobs.review(params.id);
  }

  /** A 5-minute link to a photo's untouched original, when the display version isn't enough. */
  @Get(':id/photos/:photoId/original')
  @AdminPermission('jobs.view')
  @ApiOkResponse({ type: OriginalPhotoDto })
  original(@Param() params: PhotoParamDto, @CurrentUser() user: SessionUser) {
    return this.jobs.originalPhotoUrl(user.id, params.id, params.photoId);
  }

  /** Approve or reject, with a note; resolves every open flag. 409 unless flagged or submitted. */
  @Patch(':id')
  @AdminPermission('jobs.review')
  @ApiOkResponse({ type: DecisionResultDto })
  decide(
    @Param() params: JobParamDto,
    @Body() body: DecisionDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.jobs.decide(user.id, params.id, body);
  }
}
