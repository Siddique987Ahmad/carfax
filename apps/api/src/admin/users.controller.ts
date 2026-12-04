import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiNoContentResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission, CurrentUser } from '../access/access.decorators';
import { SecondFactorService } from '../auth/second-factor.service';
import type { SessionUser } from '../auth/token.service';

class UserParamDto extends createZodDto(z.object({ id: z.uuid() })) {}
class ResetDto extends createZodDto(
  z.object({
    reason: z
      .string()
      .trim()
      .min(10)
      .max(500)
      .describe('Why, for the audit log (e.g. "Lost phone, confirmed on a call")'),
  }),
) {}

/** Team members, for super admins. The team screen comes with admin/14. */
@ApiTags('admin')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly secondFactor: SecondFactorService) {}

  /**
   * Clears a team member's second factor and recovery codes (admin/05): they set it up again at
   * their next sign-in, and their admin-panel sessions end. Not your own. Audited.
   */
  @Post(':id/2fa/reset')
  @AdminPermission('team.manage')
  @HttpCode(204)
  @ApiNoContentResponse()
  async resetSecondFactor(
    @Param() params: UserParamDto,
    @Body() body: ResetDto,
    @CurrentUser() actor: SessionUser,
  ) {
    await this.secondFactor.reset(actor.id, params.id, body.reason);
  }
}
