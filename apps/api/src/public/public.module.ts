import { Module } from '@nestjs/common';
import { PublicSearchController } from './search.controller';
import { PublicSearchService } from './search.service';

/** Routes for the public website without sign-in (/v1/public/*). */
@Module({ controllers: [PublicSearchController], providers: [PublicSearchService] })
export class PublicModule {}
