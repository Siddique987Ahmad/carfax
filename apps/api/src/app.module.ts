import { PublicModule } from './public/public.module';
import { ReportsModule } from './reports/reports.module';
import { PaymentsModule } from './payments/payments.module';
import { DealerModule } from './dealer/dealer.module';
import { OwnerModule } from './owner/owner.module';
import { RateLimitGuard } from './common/throttle/rate-limit.guard';
import { ThrottleModule } from './common/throttle/throttle.module';
import { type DynamicModule, Module, type Type } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { SentryModule } from '@sentry/nestjs/setup';
import { LoggerModule } from 'nestjs-pino';
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod';
import type { DestinationStream } from 'pino';
import { AccessGuard } from './access/access.guard';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { BillsModule } from './bills/bills.module';
import { CarsModule } from './cars/cars.module';
import { getConfig } from './config';
import { CustomersModule } from './customers/customers.module';
import { DbModule } from './db/db.module';
import { AllExceptionsFilter } from './errors/exception.filter';
import { GaragesModule } from './garages/garages.module';
import { JobsModule } from './jobs/jobs.module';
import { HealthController } from './health/health.controller';
import { loggerParams } from './logging';
import { MessagingModule } from './messaging/messaging.module';
import { RedisModule } from './redis/redis.module';
import { RemindersModule } from './reminders/reminders.module';
import { QueueModule } from './queue/queue.module';
import { StorageModule } from './storage/storage.module';
import { SyncModule } from './sync/sync.module';
import { UploadsModule } from './uploads/uploads.module';
import { WebhooksModule } from './webhooks/webhooks.module';

export interface AppModuleOptions {
  /** Where logs go; tests pass an in-memory stream. Defaults to stdout. */
  logStream?: DestinationStream;
  /** Extra modules, e.g. test-only controllers. */
  imports?: Type[];
}

@Module({
  imports: [
    SentryModule.forRoot(),
    DbModule,
    RedisModule,
    ThrottleModule,
    ReportsModule,
    PaymentsModule,
    DealerModule,
    OwnerModule,
    MessagingModule,
    AuthModule,
    GaragesModule,
    CarsModule,
    StorageModule,
    UploadsModule,
    QueueModule,
    SyncModule,
    JobsModule,
    CustomersModule,
    BillsModule,
    RemindersModule,
    AdminModule,
    WebhooksModule,
    PublicModule,
  ],
  controllers: [HealthController],
  providers: [
    // Every route must declare who may call it (api/04); routes without a rule are refused.
    { provide: APP_GUARD, useClass: AccessGuard },
    // Then blocked IPs, rate limits and the human check (api/14); after access, so it knows the user.
    { provide: APP_GUARD, useClass: RateLimitGuard },
    // Every body, query and param with a Zod DTO is checked; failures become VALIDATION_FAILED.
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    // Responses with a Zod DTO are checked too, so the API can't send fields it shouldn't.
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {
  static register(options: AppModuleOptions = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // Read lazily: building openapi.json (preview mode) must not need any environment.
        LoggerModule.forRootAsync({
          useFactory: () => loggerParams(getConfig(), options.logStream),
        }),
        ...(options.imports ?? []),
      ],
    };
  }
}
