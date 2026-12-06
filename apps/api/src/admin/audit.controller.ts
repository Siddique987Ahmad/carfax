import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission } from '../access/access.decorators';
import { AdminAuditService } from './audit.service';

const name = z
  .string()
  .trim()
  .max(60)
  .regex(/^[a-z_]+(\.[a-z_]*)?$/);
class AuditQueryDto extends createZodDto(
  z
    .object({
      actor: z
        .union([z.uuid(), z.literal('system')])
        .optional()
        .describe("A user id, or 'system'"),
      entity: name.optional().describe("e.g. 'car', 'garage', 'job'"),
      entity_id: z.uuid().optional(),
      action: name
        .optional()
        .describe("Exact ('car.merge'), or a whole area ending in '.' ('car.')"),
      from: z.iso.date().optional().describe('Pakistan day, inclusive'),
      to: z.iso.date().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(50),
    })
    .refine((q) => !q.from || !q.to || q.from <= q.to, 'from must be before to'),
) {}
const Json = z.record(z.string(), z.unknown()).nullable();
class AuditDto extends createZodDto(
  z.object({
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
    items: z.array(
      z.object({
        id: z.number().int(),
        action: z.string(),
        entity: z.string(),
        entityId: z.uuid().nullable(),
        note: z.string().nullable(),
        before: Json,
        after: Json,
        at: z.iso.datetime(),
        actor: z
          .object({ id: z.uuid(), name: z.string().nullable(), phone: z.string().nullable() })
          .nullable()
          .describe('Null: the system (workers, automatic checks)'),
      }),
    ),
  }),
) {}
class AuditFiltersDto extends createZodDto(
  z.object({
    actions: z.array(z.string()),
    entities: z.array(z.string()),
    actors: z.array(z.object({ id: z.uuid(), name: z.string().nullable(), phone: z.string() })),
  }),
) {}

/** The audit log (admin/20): read-only, super admins only. */
@ApiTags('admin')
@Controller('admin/audit')
export class AdminAuditController {
  constructor(private readonly audit: AdminAuditService) {}

  /** Who changed what and when, newest first, with the values before and after. */
  @Get()
  @AdminPermission('audit.view')
  @ApiOkResponse({ type: AuditDto })
  list(@Query() q: AuditQueryDto) {
    const { entity_id, ...rest } = q;
    return this.audit.list({ ...rest, entityId: entity_id });
  }

  /** The actions, record kinds and people in the log, for the filters. */
  @Get('filters')
  @AdminPermission('audit.view')
  @ApiOkResponse({ type: AuditFiltersDto })
  filters() {
    return this.audit.filters();
  }
}
