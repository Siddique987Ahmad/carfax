import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { CarMergeService, UNDO_DAYS } from '../cars/car-merge.service';
import { AdminCarsService } from './cars.service';

const note = z.string().trim().min(5).max(1000).describe('Why: kept in the audit log');

const DuplicateCar = z.object({
  id: z.uuid(),
  name: z.string().nullable(),
  year: z.number().int().nullable(),
  regNo: z.string().nullable(),
  chassisNo: z.string().nullable(),
  jobs: z.number().int(),
});
class DuplicatesDto extends createZodDto(
  z.object({
    items: z.array(
      z.object({
        reason: z
          .string()
          .describe('plate_and_chassis_disagree (api/06) or plate_one_character_apart'),
        a: DuplicateCar,
        b: DuplicateCar,
      }),
    ),
  }),
) {}
class MergeDto extends createZodDto(
  z.object({
    keepId: z.uuid().describe('The car that stays'),
    mergeId: z.uuid().describe('The car merged into it; it keeps a pointer, nothing is deleted'),
    note,
  }),
) {}
class MergeResultDto extends createZodDto(
  z.object({
    auditId: z.number().int().describe(`Undo with this, within ${UNDO_DAYS} days`),
    keepId: z.uuid(),
    mergeId: z.uuid(),
    moved: z.object({ jobs: z.number().int(), reportOrders: z.number().int() }),
  }),
) {}
class UndoParamDto extends createZodDto(z.object({ auditId: z.coerce.number().int().min(1) })) {}
class NoteDto extends createZodDto(z.object({ note })) {}
class UndoResultDto extends createZodDto(z.object({ keepId: z.uuid(), mergeId: z.uuid() })) {}
class DismissDto extends createZodDto(z.object({ carId: z.uuid(), otherCarId: z.uuid(), note })) {}

/** Merging duplicate cars (admin/13). Registered before AdminCarsController's `cars/:id`. */
@ApiTags('admin')
@Controller('admin/cars')
export class AdminMergesController {
  constructor(
    private readonly cars: AdminCarsService,
    private readonly merges: CarMergeService,
  ) {}

  /** Likely duplicates: open pairs from sync (api/06) and plates one character apart. */
  @Get('duplicates')
  @AdminPermission('cars.view')
  @ApiOkResponse({ type: DuplicatesDto })
  duplicates() {
    return this.cars.duplicates();
  }

  /** A pair that isn't the same car: not suggested again. Audited. */
  @Post('duplicates/dismiss')
  @AdminPermission('cars.edit')
  @HttpCode(204)
  async dismiss(@Body() body: DismissDto, @CurrentUser() actor: SessionUser) {
    await this.merges.dismiss(actor.id, body.carId, body.otherCarId, body.note);
  }

  /**
   * Merge one car into another: jobs, reminders, report orders and plates move to the kept car in
   * one transaction; the flag checks run again. 409 for different chassis numbers or a car
   * already merged.
   */
  @Post('merge')
  @AdminPermission('cars.edit')
  @HttpCode(200)
  @ApiOkResponse({ type: MergeResultDto })
  merge(@Body() body: MergeDto, @CurrentUser() actor: SessionUser) {
    return this.merges.merge(actor.id, body.keepId, body.mergeId, body.note);
  }

  /** Undo a merge within 30 days, once: everything it moved goes back. */
  @Post('merge/:auditId/undo')
  @AdminPermission('cars.edit')
  @HttpCode(200)
  @ApiOkResponse({ type: UndoResultDto })
  undo(@Param() p: UndoParamDto, @Body() body: NoteDto, @CurrentUser() actor: SessionUser) {
    return this.merges.undo(actor.id, p.auditId, body.note);
  }
}
