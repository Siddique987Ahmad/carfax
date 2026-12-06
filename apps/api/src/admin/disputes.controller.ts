import { DISPUTE_STATUSES } from '@carfax/shared';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { AdminDisputesService, FIX_ACTIONS } from './disputes.service';

class DisputesQueryDto extends createZodDto(
  z.object({
    status: z.enum(DISPUTE_STATUSES).default('open'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
) {}
class DisputesDto extends createZodDto(
  z.object({
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
    items: z.array(
      z.object({
        id: z.uuid(),
        status: z.enum(DISPUTE_STATUSES),
        message: z.string(),
        createdAt: z.iso.datetime(),
        resolvedAt: z.iso.datetime().nullable(),
        car: z.object({ id: z.uuid(), name: z.string().nullable(), regNo: z.string().nullable() }),
        job: z
          .object({ id: z.uuid(), serviceDate: z.iso.date(), garage: z.string() })
          .nullable()
          .describe('Null when the dispute is about the car itself'),
      }),
    ),
  }),
) {}
class DisputeDto extends createZodDto(
  z.object({
    id: z.uuid(),
    status: z.enum(DISPUTE_STATUSES),
    message: z.string(),
    carId: z.uuid(),
    jobId: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
    owner: z.object({ name: z.string().nullable(), phone: z.string() }),
    resolution: z
      .object({ note: z.string(), at: z.iso.datetime(), by: z.string().nullable() })
      .nullable(),
    corrections: z
      .array(
        z.object({
          auditId: z.number().int(),
          action: z.enum(FIX_ACTIONS),
          note: z.string().nullable(),
          at: z.iso.datetime(),
          by: z.string().nullable(),
        }),
      )
      .describe('Changes to the job or car since the dispute was filed'),
    messages: z.array(
      z.object({
        status: z.string(),
        channel: z.string().nullable(),
        at: z.iso.datetime(),
        errorCode: z.string().nullable(),
      }),
    ),
  }),
) {}
class DisputeParamDto extends createZodDto(z.object({ id: z.uuid() })) {}
class ResolveDto extends createZodDto(
  z.object({
    outcome: z.enum(['fixed', 'rejected']),
    note: z.string().trim().min(5).max(300).describe('Sent to the owner'),
  }),
) {}
class ResolvedDto extends createZodDto(
  z.object({ id: z.uuid(), status: z.enum(['fixed', 'rejected']) }),
) {}

/** Car owners' disputes (admin/19): the queue, one dispute, and resolving it. */
@ApiTags('admin')
@Controller('admin/disputes')
export class AdminDisputesController {
  constructor(private readonly disputes: AdminDisputesService) {}

  /** Disputes by status; open ones oldest first. */
  @Get()
  @AdminPermission('disputes.manage')
  @ApiOkResponse({ type: DisputesDto })
  list(@Query() q: DisputesQueryDto) {
    return this.disputes.list(q);
  }

  /** One dispute with the owner, the corrections made since, and the messages sent. */
  @Get(':id')
  @AdminPermission('disputes.manage')
  @ApiOkResponse({ type: DisputeDto })
  get(@Param() p: DisputeParamDto) {
    return this.disputes.detail(p.id);
  }

  /**
   * Fixed (after correcting the job or car; 409 if nothing was corrected) or rejected, with a
   * note the owner is sent by WhatsApp or SMS. Audited.
   */
  @Post(':id/resolve')
  @HttpCode(200)
  @AdminPermission('disputes.manage')
  @ApiOkResponse({ type: ResolvedDto })
  resolve(
    @Param() p: DisputeParamDto,
    @Body() body: ResolveDto,
    @CurrentUser() actor: SessionUser,
  ) {
    return this.disputes.resolve(actor.id, p.id, body);
  }
}
