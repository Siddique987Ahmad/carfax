import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule, type AppModuleOptions } from './app.module';
import { getConfig } from './config';

/** Creates the API with its global setup, without listening. Used by main.ts, openapi.ts and tests. */
export async function createApp(
  options: { preview?: boolean } & AppModuleOptions = {},
): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(options), {
    bufferLogs: true,
    preview: options.preview ?? false,
    // Keeps each request's raw body next to the parsed one: the WhatsApp webhook's signature is
    // over the exact bytes (workers/04).
    rawBody: true,
  });
  if (!options.preview) {
    app.useLogger(app.get(Logger));
    // Startup lines were held back (bufferLogs) until the logger existed. Flush them now: without
    // this they only come out on listen(), so an app started with init() alone (tests) loses them.
    app.flushLogs();
  }
  app.setGlobalPrefix('v1');
  // Security headers (api/14). The API serves JSON only (and the API docs), so the defaults fit,
  // except the docs page's inline scripts: no content security policy on a JSON API.
  app.use(helmet({ contentSecurityPolicy: false }));
  if (!options.preview && getConfig().TRUST_PROXY_HOPS > 0)
    app.set('trust proxy', getConfig().TRUST_PROXY_HOPS);
  if (!options.preview) {
    // The admin panel (and later the website) call the API from their own origins (admin/03).
    // Bearer tokens, not cookies, so no credentials mode.
    const { CORS_ORIGINS, NODE_ENV } = getConfig();
    const origins =
      CORS_ORIGINS.length || NODE_ENV === 'production'
        ? CORS_ORIGINS
        : ['http://localhost:5173', 'http://localhost:4173', 'http://localhost:3001'];
    // Credentials: the admin panel's refresh cookie (admin/06). Only the listed origins.
    app.enableCors({ origin: origins, maxAge: 600, credentials: true });
  }
  // A sync push of 50 jobs with their items and photos is larger than Express's 100 kB default.
  app.useBodyParser('json', { limit: '1mb' });
  app.enableShutdownHooks();
  return app;
}

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Carfax for Pakistan API')
    .setDescription(
      'Errors always have the shape { error: { code, message, details?, requestId } }. ' +
        'Codes are listed in ERROR_CODES (@carfax/shared).',
    )
    .setVersion('1')
    .addBearerAuth()
    .build();
  return cleanupOpenApiDoc(SwaggerModule.createDocument(app, config));
}
