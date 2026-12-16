import { runtimeConfig } from './runtime.js';
import { PrivateRateLimit } from './private-rate-limit.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Database } from './database.module.js';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ApiExceptionFilter, requestIdMiddleware } from './http.js';
import { AppModule } from './app.module.js';

const config = runtimeConfig(process.env);
const app = await NestFactory.create(AppModule, {
  logger: false,
  abortOnError: false,
});
app.use(requestIdMiddleware);
const limiter = new PrivateRateLimit();
if (config.trustProxy)
  app.getHttpAdapter().getInstance().set('trust proxy', config.trustProxy);
if (config.origins.length)
  app.enableCors({
    origin: config.origins,
    credentials: false,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-StruchKai-Profile'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
app.use(
  (
    request: IncomingMessage & { ip?: string },
    response: ServerResponse,
    next: () => void,
  ) => {
    const path = new URL(
      request.url ?? '/',
      'http://127.0.0.1',
    ).pathname.toLowerCase();
    if (
      !/^\/v1\/(account|admin|library|automation|playback|reader|sync|profiles)(\/|$)/.test(
        path,
      )
    ) {
      next();
      return;
    }
    response.setHeader('Cache-Control', 'no-store');
    const result = limiter.take(
      request.ip ?? request.socket.remoteAddress ?? 'unknown',
      request.headers.authorization,
    );
    if (result.allowed) {
      next();
      return;
    }
    response.setHeader('Retry-After', String(result.retryAfter));
    response.writeHead(429, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        code: 'OPERATION_NOT_ALLOWED',
        message: 'Demasiadas solicitudes',
        requestId: response.getHeader('X-Request-Id'),
      }),
    );
  },
);
app.useGlobalFilters(new ApiExceptionFilter());
app.enableShutdownHooks();
try {
  await app
    .get(Database)
    .check()
    .catch(() => {
      throw new Error('PostgreSQL no disponible o migración pendiente');
    });
  await app.listen(config.port, config.host);
  console.info('API local en ' + (await app.getUrl()));
} catch (error) {
  await app.close();
  throw error;
}
