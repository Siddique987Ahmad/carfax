import { CITIES, GARAGE_STATUSES } from '@carfax/shared';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { AdminGaragesService, GARAGE_ACTIONS, GARAGE_LIST_SORTS } from './garages.service';

class GarageListQueryDto extends createZodDto(
  z.object({
    status: z.enum(GARAGE_STATUSES).optional().describe('Leave out for every status'),
    city: z.enum(CITIES).optional(),
    q: z.string().trim().max(100).optional().describe("Garage name, or the owner's phone"),
    sort: z
      .enum(GARAGE_LIST_SORTS)
      .default('newest')
      .describe('newest; most_jobs (last 7 days); least_active (longest without a job first)'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
) {}

class GarageListDto extends createZodDto(
  z.object({
    items: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        city: z.string(),
        status: z.enum(GARAGE_STATUSES),
        trustScore: z.number().int(),
        createdAt: z.iso.datetime(),
        ownerName: z.string().nullable(),
        ownerPhone: z.string(),
        jobsLast7Days: z.number().int().describe('Jobs with a service date in the last 7 days'),
        lastJobDate: z.iso.date().nullable().describe('Service date of its latest job'),
      }),
    ),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  }),
) {}

class GarageParamDto extends createZodDto(z.object({ id: z.uuid() })) {}
class GarageActionParamDto extends createZodDto(
  z.object({ id: z.uuid(), action: z.enum(GARAGE_ACTIONS) }),
) {}
class GarageActionDto extends createZodDto(
  z.object({
    reason: z
      .string()
      .trim()
      .min(10)
      .max(500)
      .describe('Kept in the audit log; the garage sees it (e.g. why it was suspended)'),
  }),
) {}
class GarageStatusDto extends createZodDto(
  z.object({
    status: z.enum(GARAGE_STATUSES),
    statusReason: z.string(),
    statusChangedAt: z.iso.datetime(),
  }),
) {}

const point = { lat: z.number(), lng: z.number() };
class GarageDetailDto extends createZodDto(
  z.object({
    id: z.uuid(),
    name: z.string(),
    city: z.string(),
    address: z.string().nullable(),
    location: z.object(point).nullable().describe("The garage's map pin"),
    status: z.enum(GARAGE_STATUSES),
    statusReason: z.string().nullable(),
    statusChangedAt: z.iso.datetime().nullable(),
    trustScore: z.number().int(),
    billSendMethod: z.string(),
    reminderSendMethod: z.string(),
    showNameInReports: z.boolean(),
    createdAt: z.iso.datetime(),
    owner: z.object({ id: z.uuid(), name: z.string().nullable(), phone: z.string() }),
    staff: z.array(
      z.object({
        id: z.uuid(),
        name: z.string().nullable(),
        phone: z.string(),
        role: z.enum(['owner', 'mechanic']),
        isActive: z.boolean(),
        lastLoginAt: z.iso.datetime().nullable(),
        joinedAt: z.iso.datetime(),
      }),
    ),
    stats: z.object({
      jobsTotal: z.number().int(),
      jobsLast7Days: z.number().int(),
      jobsLast30Days: z.number().int(),
      flaggedJobs: z.number().int(),
      lastJobDate: z.iso.date().nullable(),
    }),
    jobsPerDay: z
      .array(z.object({ date: z.iso.date(), jobs: z.number().int() }))
      .describe('The last 30 days, oldest first, by service date'),
    recentJobs: z.array(
      z.object({
        id: z.uuid(),
        serviceDate: z.iso.date(),
        regNo: z.string().nullable(),
        car: z.string().nullable(),
        status: z.string(),
        odometerKm: z.number().int().nullable(),
        totalPkr: z.number().int().nullable(),
      }),
    ),
    photoPoints: z
      .array(
        z.object({
          jobId: z.uuid(),
          takenAt: z.iso.datetime(),
          ...point,
          distanceKm: z.number().nullable().describe('From the pin; null without a pin'),
          far: z.boolean().describe('More than 2 km from the pin: a warning sign'),
        }),
      )
      .describe('Where its last 50 odometer photos were taken (phone GPS, else EXIF)'),
    farPhotos: z.number().int(),
    history: z.array(
      z.object({
        action: z.string(),
        note: z.string().nullable(),
        at: z.iso.datetime(),
        by: z.string().nullable(),
      }),
    ),
  }),
) {}

/** Garages for the ops team (admin/07); detail and actions come with admin/08. */
@ApiTags('admin')
@Controller('admin/garages')
export class AdminGaragesController {
  constructor(private readonly garages: AdminGaragesService) {}

  /** Every garage with its activity, filtered, sorted and a page at a time. */
  @Get()
  @AdminPermission('garages.view')
  @ApiOkResponse({ type: GarageListDto })
  async list(@Query() query: GarageListQueryDto) {
    const { items, total } = await this.garages.list(query);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** One garage: profile, owner, staff, activity, recent jobs, photo locations, history (admin/08). */
  @Get(':id')
  @AdminPermission('garages.view')
  @ApiOkResponse({ type: GarageDetailDto })
  detail(@Param() params: GarageParamDto) {
    return this.garages.detail(params.id);
  }

  /**
   * approve (pending → active), suspend (pending or active → suspended; new jobs stop syncing) or
   * reactivate (suspended → active), with a reason. Audited. 409 from any other status.
   */
  @Post(':id/:action')
  @AdminPermission('garages.manage')
  @HttpCode(200)
  @ApiOkResponse({ type: GarageStatusDto })
  changeStatus(
    @Param() params: GarageActionParamDto,
    @Body() body: GarageActionDto,
    @CurrentUser() actor: SessionUser,
  ) {
    return this.garages.changeStatus(actor.id, params.id, params.action, body.reason);
  }
}
