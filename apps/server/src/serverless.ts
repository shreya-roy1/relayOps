import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import express, { type Request, type Response } from 'express';
import { AppModule } from './app.module';

const server = express();
let initPromise: Promise<void> | null = null;

async function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const app = await NestFactory.create(
        AppModule,
        new ExpressAdapter(server),
      );
      app.enableCors({
        origin: process.env.CORS_ORIGIN
          ? process.env.CORS_ORIGIN.split(',')
          : true,
        methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      });
      await app.init();
    })();
  }
  return initPromise;
}

export async function handler(req: Request, res: Response): Promise<void> {
  await ensureInitialized();
  server(req, res);
}

export default handler;
