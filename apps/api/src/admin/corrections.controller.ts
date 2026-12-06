import { WorkTypeSchema } from '@carfax/shared';
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { AppError } from '../errors/app-error';
import { AdminCorrectionsService } from './corrections.service';

const note = z
  .string()
  .trim()
  .min(5)
  .max(1000)
  .describe('Why: kept in the audit log with the values before and after');
const nullableText = z.string().trim().min(1).max(50).nullable().optional();

class CarEditDto extends createZodDto(
  z
    .strictObject({
      note,
      make: nullableText,
      model: nullableText,
      year: z.number().int().min(1950).max(2100).nullable().optional(),
      chassisNo: z
        .string()
        .trim()
        .max(40)
        .nullable()
        .optional()
        .describe('Any spelling; null removes it'),
      regNo: z
        .string()
        .trim()
        .max(20)
        .optional()
        .describe('Any spelling; the old plate is kept as history'),
    })
    .refine((b) => Object.keys(b).length > 1, 'Change at least one field'),
) {}

class JobEditDto extends createZodDto(
  z
    .strictObject({
      note,
      odometerKm: z
        .number()
        .int()
        .min(0)
        .max(2_000_000)
        .nullable()
        .optional()
        .describe("null: the odometer wasn't working"),
      serviceDate: z.iso.date().optional(),
      items: z
        .array(
          z.strictObject({
            workType: WorkTypeSchema,
            description: z.string().trim().max(200).optional(),
            partName: z.string().trim().max(100).optional(),
            partPricePkr: z.number().int().min(0).max(100_000_000).optional(),
            labourPricePkr: z.number().int().min(0).max(100_000_000).optional(),
          }),
        )
        .min(1)
        .max(20)
        .optional()
        .describe('Replaces every work line; the total is recalculated'),
    })
    .refine((b) => Object.keys(b).length > 1, 'Change at least one field'),
) {}

class EditResultDto extends createZodDto(
  z.object({ changed: z.array(z.string()).describe('The fields that changed') }),
) {}

class IdParamDto extends createZodDto(z.object({ id: z.uuid() })) {}

class RequestsQueryDto extends createZodDto(
  z.object({
    status: z.enum(['open', 'approved', 'rejected']).default('open'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
) {}

class RequestsDto extends createZodDto(
  z.object({
    total: z.number().int(),
    items: z.array(
      z.object({
        id: z.uuid(),
        message: z.string(),
        proposed: z.record(z.string(), z.unknown()).nullable(),
        status: z.enum(['open', 'approved', 'rejected']),
        decisionNote: z.string().nullable(),
        createdAt: z.iso.datetime(),
        decidedAt: z.iso.datetime().nullable(),
        requestedBy: z.string().nullable(),
        decidedBy: z.string().nullable(),
        garage: z.object({ id: z.uuid(), name: z.string(), city: z.string() }),
        job: z.object({
          id: z.uuid(),
          carId: z.uuid(),
          serviceDate: z.iso.date(),
          regNo: z.string().nullable(),
          odometerKm: z.number().int().nullable(),
          status: z.string(),
          workTypes: z.array(z.string()),
        }),
      }),
    ),
  }),
) {}

class DecideParamDto extends createZodDto(
  z.object({ id: z.uuid(), decision: z.enum(['approve', 'reject']) }),
) {}
class DecideRequestDto extends createZodDto(
  z.object({
    note: z
      .string()
      .trim()
      .min(5)
      .max(1000)
      .optional()
      .describe('Shown to the garage. Required to reject'),
  }),
) {}
class DecideResultDto extends createZodDto(
  z.object({ status: z.enum(['approved', 'rejected']), changed: z.array(z.string()) }),
) {}

/** Corrections by ops (admin/12): edit a car or a job, and garage correction requests. */
@ApiTags('admin')
@Controller('admin')
export class AdminCorrectionsController {
  constructor(private readonly corrections: AdminCorrectionsService) {}

  /**
   * Fix a car's plate, chassis, make, model or year, with a note. Audited with before and after.
   * A plate or chassis another car has is refused with MERGE_INSTEAD (details.carId).
   */
  @Patch('cars/:id')
  @AdminPermission('cars.edit')
  @ApiOkResponse({ type: EditResultDto })
  editCar(@Param() p: IdParamDto, @Body() body: CarEditDto, @CurrentUser() actor: SessionUser) {
    const { note, ...edit } = body;
    return this.corrections.editCar(actor.id, p.id, edit, note);
  }

  /**
   * Fix a job's odometer reading, service date or work lines, with a note the garage sees.
   * Audited; the car's flag checks run again.
   */
  @Patch('jobs/:id/fields')
  @AdminPermission('jobs.review')
  @ApiOkResponse({ type: EditResultDto })
  editJob(@Param() p: IdParamDto, @Body() body: JobEditDto, @CurrentUser() actor: SessionUser) {
    const { note, ...edit } = body;
    return this.corrections.editJob(actor.id, p.id, edit, note);
  }

  /** Garage correction requests (api/08b); open ones oldest first. */
  @Get('correction-requests')
  @AdminPermission('jobs.view')
  @ApiOkResponse({ type: RequestsDto })
  requests(@Query() q: RequestsQueryDto) {
    return this.corrections.requests(q.status, q.page, q.pageSize);
  }

  /** Approve (applies the proposed values) or reject (a note is required). 409 if decided. */
  @Post('correction-requests/:id/:decision')
  @AdminPermission('jobs.review')
  @HttpCode(200)
  @ApiOkResponse({ type: DecideResultDto })
  decide(
    @Param() p: DecideParamDto,
    @Body() body: DecideRequestDto,
    @CurrentUser() actor: SessionUser,
  ) {
    if (p.decision === 'reject' && !body.note)
      throw new AppError('VALIDATION_FAILED', 400, 'Say why, for the garage');
    return this.corrections.decideRequest(actor.id, p.id, p.decision, body.note);
  }
}
