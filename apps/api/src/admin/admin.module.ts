import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminQueuesController } from './queues.controller';
import { AdminUsersController } from './users.controller';

/** Admin routes (/v1/admin/*). The admin plans add theirs here. */
@Module({ imports: [AuthModule], controllers: [AdminQueuesController, AdminUsersController] })
export class AdminModule {}
