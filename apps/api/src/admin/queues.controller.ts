import { QUEUES, type QueueName } from '@carfax/queue';
import { redactPhoneNumbers } from '@carfax/shared';
import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminPermission } from '../access/access.decorators';
import { AppError } from '../errors/app-error';
import { QueueService } from '../queue/queue.module';

const QueueNameSchema = z.enum(Object.values(QUEUES) as [QueueName, ...QueueName[]]);
class QueueParamDto extends createZodDto(z.object({ queue: QueueNameSchema })) {}
class JobParamDto extends createZodDto(
  z.object({ queue: QueueNameSchema, jobId: z.string().min(1).max(100) }),
) {}
class FailedQueryDto extends createZodDto(
  z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
) {}

class QueueCountsDto extends createZodDto(
  z.array(
    z.object({
      queue: z.string(),
      waiting: z.number(),
      active: z.number(),
      delayed: z.number(),
      failed: z.number(),
      completed: z.number(),
    }),
  ),
) {}
class FailedJobsDto extends createZodDto(
  z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      data: z.unknown(),
      failedReason: z.string(),
      attemptsMade: z.number(),
      failedAt: z.iso.datetime().nullable(),
    }),
  ),
) {}

/**
 * The background queues for super admins (workers/01): the backend of the ops dashboard. A web UI
 * (Bull Board or the admin panel's own screen) comes with admin login (admin/04–06).
 */
@ApiTags('admin')
@Controller('admin/queues')
export class AdminQueuesController {
  constructor(private readonly queues: QueueService) {}

  /** How many jobs each queue has waiting, running, delayed, failed and done. For alerts too (setup/10). */
  @Get()
  @AdminPermission('queues.manage')
  @ApiOkResponse({ type: QueueCountsDto })
  async counts() {
    return Promise.all(
      Object.values(QUEUES).map(async (queue) => ({
        queue,
        ...(await this.queues.client
          .queue(queue)
          .getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed')),
      })),
    );
  }

  /** Jobs that failed all their tries, newest first. */
  @Get(':queue/failed')
  @AdminPermission('queues.manage')
  @ApiOkResponse({ type: FailedJobsDto })
  async failed(@Param() params: QueueParamDto, @Query() query: FailedQueryDto) {
    const jobs = await this.queues.client.queue(params.queue).getFailed(0, query.limit - 1);
    return jobs.map((job) => ({
      id: String(job.id),
      name: job.name,
      data: job.data,
      // Error messages can carry phone numbers (e.g. from Postgres).
      failedReason: redactPhoneNumbers(job.failedReason ?? ''),
      attemptsMade: job.attemptsMade,
      failedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
    }));
  }

  /** Puts a failed job back in the queue, after the cause is fixed. */
  @Post(':queue/jobs/:jobId/retry')
  @HttpCode(200)
  @AdminPermission('queues.manage')
  async retry(@Param() params: JobParamDto) {
    const job = await this.queues.client.queue(params.queue).getJob(params.jobId);
    if (!job) throw new AppError('NOT_FOUND', 404, 'Job not found');
    if (!(await job.isFailed()))
      throw new AppError('CONFLICT', 409, 'Only failed jobs can be retried');
    await job.retry('failed');
    return { retried: true };
  }
}
