import { Module } from '@nestjs/common';
import { AdminQueuesController } from './queues.controller';

/** Admin routes (/v1/admin/*). The admin plans add theirs here. */
@Module({ controllers: [AdminQueuesController] })
export class AdminModule {}
