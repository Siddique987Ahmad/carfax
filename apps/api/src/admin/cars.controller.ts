import { JOB_STATUSES } from '@carfax/shared';
import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission } from '../access/access.decorators';
import { AdminCarsService, MIN_SEARCH_LENGTH, SEARCH_LIMIT } from './cars.service';

class CarSearchQueryDto extends createZodDto(
  z.object({
    q: z
      .string()
      .trim()
      .max(40)
      .describe(
        `Plate (current or past) or chassis number, any spelling; partial matches from ${MIN_SEARCH_LENGTH} characters`,
      ),
  }),
) {}

class CarSearchDto extends createZodDto(
  z.object({
    query: z.string().describe('The search as normalised (LEA-12 → LEA12)'),
    items: z
      .array(
        z.object({
          carId: z.uuid(),
          name: z.string().nullable(),
          year: z.number().int().nullable(),
          chassisNo: z.string().nullable(),
          currentRegNo: z.string().nullable(),
          match: z.object({
            kind: z.enum(['plate', 'chassis']),
            regNo: z.string().nullable(),
            current: z.boolean().describe('False: the car had this plate before'),
            from: z.iso.datetime().nullable(),
            to: z.iso.datetime().nullable(),
          }),
          mergedIntoId: z.uuid().nullable(),
          jobs: z.number().int(),
          lastJobDate: z.iso.date().nullable(),
        }),
      )
      .describe(`Exact matches first, at most ${SEARCH_LIMIT}`),
  }),
) {}

class CarParamDto extends createZodDto(z.object({ id: z.uuid() })) {}

class CarDetailDto extends createZodDto(
  z.object({
    id: z.uuid(),
    name: z.string().nullable(),
    make: z.string().nullable(),
    model: z.string().nullable(),
    year: z.number().int().nullable(),
    chassisNo: z.string().nullable(),
    createdAt: z.iso.datetime(),
    editedFields: z.array(z.string()).describe('Fields the team has corrected (admin/12)'),
    disputes: z
      .array(
        z.object({
          id: z.uuid(),
          jobId: z.uuid().nullable(),
          status: z.enum(['open', 'fixed', 'rejected']),
          createdAt: z.iso.datetime(),
        }),
      )
      .describe("Car owners' disputes, newest first (admin/19)"),
    mergedInto: z
      .object({ id: z.uuid(), regNo: z.string().nullable() })
      .nullable()
      .describe('Set when this car was merged into another (admin/13); its record lives there'),
    registrations: z.array(
      z.object({
        regNo: z.string(),
        regYear: z.number().int().nullable(),
        from: z.iso.datetime(),
        to: z.iso.datetime().nullable().describe('Null: the current plate'),
        endedReason: z.string().nullable(),
        fromMergedCar: z.boolean(),
      }),
    ),
    mergedCars: z
      .array(
        z.object({ id: z.uuid(), regNo: z.string().nullable(), chassisNo: z.string().nullable() }),
      )
      .describe('Duplicates merged into this car; their jobs are listed here'),
    jobs: z
      .array(
        z.object({
          id: z.uuid(),
          carId: z.uuid(),
          serviceDate: z.iso.date(),
          regNo: z.string().nullable(),
          odometerKm: z.number().int().nullable(),
          status: z.enum(JOB_STATUSES),
          excludedFromReports: z.boolean(),
          inReport: z.boolean().describe("Whether the car's report would include it"),
          garage: z.object({ id: z.uuid(), name: z.string(), city: z.string() }),
          workTypes: z.array(z.string()),
          openFlags: z.array(z.string()),
          editedFields: z.array(z.string()).describe('Fields the team has corrected'),
        }),
      )
      .describe('Every job, flagged and rejected included, oldest first'),
    history: z
      .array(
        z.object({
          id: z.number().int().describe('The audit entry; a merge is undone by this id'),
          undoable: z.boolean().describe('A merge that can still be undone (30 days, once)'),
          action: z.string(),
          entity: z.enum(['car', 'job']),
          entityId: z.uuid(),
          note: z.string().nullable(),
          before: z.record(z.string(), z.unknown()).nullable(),
          after: z.record(z.string(), z.unknown()).nullable(),
          at: z.iso.datetime(),
          by: z.string().nullable(),
        }),
      )
      .describe('Edits and decisions on the car and its jobs, newest first'),
  }),
) {}

/** Car search and detail (admin/11). No customer names or phones. */
@ApiTags('admin')
@Controller('admin/cars')
export class AdminCarsController {
  constructor(private readonly cars: AdminCarsService) {}

  /** Find a car by plate (current or past) or chassis number. */
  @Get()
  @AdminPermission('cars.view')
  @ApiOkResponse({ type: CarSearchDto })
  search(@Query() query: CarSearchQueryDto) {
    return this.cars.search(query.q);
  }

  /** One car: plates, merged duplicates and every job, marked with what the report would show. */
  @Get(':id')
  @AdminPermission('cars.view')
  @ApiOkResponse({ type: CarDetailDto })
  detail(@Param() params: CarParamDto) {
    return this.cars.detail(params.id);
  }
}
