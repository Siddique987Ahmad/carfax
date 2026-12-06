import { Module } from '@nestjs/common';
import { DealerController } from './dealer.controller';
import { DealerService } from './dealer.service';

/** Dealers' own routes (/v1/dealer/*, api/19). */
@Module({ controllers: [DealerController], providers: [DealerService] })
export class DealerModule {}
