import { ADMIN_ROLES } from '@carfax/shared';
import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import type { SessionUser } from '../auth/token.service';
import { AdminTeamService } from './team.service';

class TeamDto extends createZodDto(
  z.object({
    items: z.array(
      z.object({
        id: z.uuid(),
        name: z.string().nullable(),
        phone: z.string(),
        role: z.enum(ADMIN_ROLES),
        isActive: z.boolean(),
        secondFactor: z.boolean().describe('Authenticator app set up (admin/05)'),
        lastLoginAt: z.iso.datetime().nullable(),
        createdAt: z.iso.datetime(),
      }),
    ),
  }),
) {}
class AddMemberDto extends createZodDto(
  z.object({
    phone: z.string().trim().max(20).describe('Pakistani mobile, any spelling'),
    name: z.string().trim().min(2).max(80),
    role: z.enum(ADMIN_ROLES),
  }),
) {}
class AddedDto extends createZodDto(
  z.object({ id: z.uuid(), phone: z.string(), role: z.enum(ADMIN_ROLES) }),
) {}
class MemberParamDto extends createZodDto(z.object({ id: z.uuid() })) {}
class UpdateMemberDto extends createZodDto(
  z
    .object({
      role: z.enum(ADMIN_ROLES).optional(),
      isActive: z.boolean().optional(),
      reason: z.string().trim().min(5).max(500).describe('Why, for the audit log'),
    })
    .refine((b) => b.role !== undefined || b.isActive !== undefined, 'Change the role or status'),
) {}
class UpdatedDto extends createZodDto(
  z.object({ id: z.uuid(), role: z.enum(ADMIN_ROLES), isActive: z.boolean() }),
) {}

/** The team (admin/14): super admins add members, change roles and deactivate them. Audited. */
@ApiTags('admin')
@Controller('admin/team')
export class AdminTeamController {
  constructor(private readonly team: AdminTeamService) {}

  /** Every team member, active first. */
  @Get()
  @AdminPermission('team.manage')
  @ApiOkResponse({ type: TeamDto })
  list() {
    return this.team.list();
  }

  /** Add a member by phone; they sign in with OTP and set up the second factor. 409 if already on the team. */
  @Post()
  @AdminPermission('team.manage')
  @ApiCreatedResponse({ type: AddedDto })
  add(@Body() body: AddMemberDto, @CurrentUser() actor: SessionUser) {
    return this.team.add(actor.id, body);
  }

  /**
   * Change the role, or deactivate / reactivate. Deactivating ends their sessions. The last
   * active super admin can't be downgraded or deactivated (409).
   */
  @Patch(':id')
  @AdminPermission('team.manage')
  @ApiOkResponse({ type: UpdatedDto })
  update(
    @Param() p: MemberParamDto,
    @Body() body: UpdateMemberDto,
    @CurrentUser() actor: SessionUser,
  ) {
    return this.team.update(actor.id, p.id, body);
  }
}
