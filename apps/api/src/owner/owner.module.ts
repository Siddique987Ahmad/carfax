import { Module } from '@nestjs/common';
import { OwnerController, OwnerDisputesController } from './owner.controller';
import { OwnerService } from './owner.service';

/** Car owners: claims, the free record and disputes (api/20). */
@Module({ controllers: [OwnerController, OwnerDisputesController], providers: [OwnerService] })
export class OwnerModule {}
