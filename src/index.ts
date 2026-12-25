import { mkdirSync } from 'node:fs';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import pino from 'pino';
import { config } from './config';
import { StoreDatabase, StoreError } from './db';
import { SaleEmailCron } from './emailCron';
import { ImageStore } from './imageStore';
import { buildRouter } from './routes';
import { SessionStore } from './sessionStore';

async function main(): Promise<void> {
  mkdirSync(path.dirname(config.logging.path), { recursive: true });
  const destination = pino.destination({ dest: config.logging.path, sync: false, mkdir: true });
  const logger = pino({ level: config.logging.level, base: { service: 'streamcart-api' } }, destination);

  const database = new StoreDatabase();
  const sessions = new SessionStore();
  const imageStore = new ImageStore();

  await database.initialize();
  await sessions.connect();
  await imageStore.initialize();

  const emailCron = new SaleEmailCron(database, logger);
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((request, response, next) => {
    const started = process.hrtime.bigint();
    response.on('finish', () => {
      const elapsedMs = Number(process.hrtime.bigint() - started) / 1_000_000;
      logger.info({
        method: request.method,
        path: request.originalUrl,
        status: response.statusCode,
        elapsed_ms: Math.round(elapsedMs)
      }, 'request');
    });
    next();
  });

  app.use('/images', express.static(imageStore.directory, {
    fallthrough: false,
    maxAge: '1h',
    etag: true
  }));
  app.use(buildRouter(database, sessions, imageStore, emailCron));

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    const statusCode = error instanceof StoreError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : 'Unexpected error';
    logger.error({ err: error, statusCode }, 'request failed');
    response.status(statusCode).json({ error: statusCode === 500 ? 'Internal server error' : message });
  });

  const server = app.listen(config.api.port, config.api.host, () => {
    logger.info({
      host: config.api.host,
      port: config.api.port,
      availability_zone: config.deployment.availabilityZone,
      instance_type: config.deployment.apiInstanceType,
      database_host: config.database.host,
      redis_url: config.redis.url,
      image_directory: config.images.directory,
      security_group_source: config.deployment.securityGroupSource,
      security_group_ports: config.deployment.securityGroupPorts
    }, 'storefront started');
  });
  server.requestTimeout = 120_000;
  server.headersTimeout = 125_000;
  emailCron.start();

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutdown started');
    emailCron.stop();
    server.close(async () => {
      await Promise.allSettled([database.close(), sessions.close()]);
      destination.flushSync();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  process.stderr.write(`${new Date().toISOString()} startup failed: ${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
