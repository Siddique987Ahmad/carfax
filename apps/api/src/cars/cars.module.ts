import { Module } from '@nestjs/common';
import { CarIdentityService } from './car-identity.service';
import { CarMergeService } from './car-merge.service';
import { CarsController } from './cars.controller';

@Module({
  controllers: [CarsController],
  providers: [CarIdentityService, CarMergeService],
  exports: [CarIdentityService, CarMergeService],
})
export class CarsModule {}
