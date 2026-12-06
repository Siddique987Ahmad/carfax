import { Module } from '@nestjs/common';
import {
  ReportController,
  ReportOrdersController,
  SharedReportController,
} from './orders.controller';
import { ReportService } from './report.service';
import { ReportOrdersService } from './orders.service';

/** Report orders for buyers (api/16) and the reports themselves (api/17); payment is api/18. */
@Module({
  controllers: [ReportOrdersController, ReportController, SharedReportController],
  providers: [ReportOrdersService, ReportService],
})
export class ReportsModule {}
