import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CarsModule } from '../cars/cars.module';
import { AdminAuditController } from './audit.controller';
import { AdminAuditService } from './audit.service';
import { AdminCarsController } from './cars.controller';
import { AdminCarsService } from './cars.service';
import { AdminCorrectionsController } from './corrections.controller';
import { AdminCorrectionsService } from './corrections.service';
import { AdminMergesController } from './merges.controller';
import { AdminDisputesController } from './disputes.controller';
import { AdminDisputesService } from './disputes.service';
import { AdminGarageTrustController } from './garage-trust.controller';
import { AdminGarageTrustService } from './garage-trust.service';
import { AdminGaragesController } from './garages.controller';
import { AdminGaragesService } from './garages.service';
import { AdminJobsController } from './jobs.controller';
import { AdminJobsService } from './jobs.service';
import { AdminDealersController } from './dealers.controller';
import { AdminDealersService } from './dealers.service';
import { AdminOrdersController } from './orders.controller';
import { AdminOrdersService } from './orders.service';
import { AdminQueuesController } from './queues.controller';
import { AdminStatsController } from './stats.controller';
import { AdminStatsService } from './stats.service';
import { AdminTeamController } from './team.controller';
import { AdminTeamService } from './team.service';
import { AdminUsersController } from './users.controller';

/** Admin routes (/v1/admin/*). The admin plans add theirs here. */
@Module({
  imports: [AuthModule, CarsModule],
  controllers: [
    AdminQueuesController,
    AdminUsersController,
    AdminTeamController,
    // Before AdminGaragesController: `garages/risk` must not match `garages/:id`.
    AdminGarageTrustController,
    AdminGaragesController,
    AdminJobsController,
    // Before AdminCarsController: `cars/duplicates` must not match `cars/:id`.
    AdminMergesController,
    AdminCarsController,
    AdminCorrectionsController,
    AdminStatsController,
    AdminOrdersController,
    AdminDealersController,
    AdminDisputesController,
    AdminAuditController,
  ],
  providers: [
    AdminGaragesService,
    AdminJobsService,
    AdminCarsService,
    AdminCorrectionsService,
    AdminTeamService,
    AdminGarageTrustService,
    AdminStatsService,
    AdminOrdersService,
    AdminDealersService,
    AdminDisputesService,
    AdminAuditService,
  ],
})
export class AdminModule {}
