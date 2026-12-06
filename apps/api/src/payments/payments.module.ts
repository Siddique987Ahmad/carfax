import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller';
import { PaymentsService, providersFactory } from './payments.service';

/** Report payments (api/18). The status check for dropped callbacks is a worker job. */
@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService, providersFactory],
  exports: [PaymentsService],
})
export class PaymentsModule {}
