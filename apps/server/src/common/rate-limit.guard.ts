import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

export interface RateLimitConfig {
  limit: number;
  windowMs: number;
}

export const RATE_LIMIT_KEY = 'rate_limit_config';

export const RateLimit = (limit: number, windowMs = 60_000) =>
  SetMetadata(RATE_LIMIT_KEY, { limit, windowMs } satisfies RateLimitConfig);

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, number[]>();
  private readonly defaultConfig: RateLimitConfig = {
    limit: 60,
    windowMs: 60_000,
  };

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const config =
      this.reflector.getAllAndOverride<RateLimitConfig>(RATE_LIMIT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? this.defaultConfig;

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();

    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0])?.trim() ||
      req.ip ||
      'unknown';
    const key = `${req.method}:${req.route?.path ?? req.path}:${ip}`;

    const now = Date.now();
    const cutoff = now - config.windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= config.limit) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + config.windowMs - now) / 1000),
      );
      res.setHeader?.('Retry-After', String(retryAfterSec));
      throw new HttpException(
        `Rate limit exceeded. Try again in ${retryAfterSec}s.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);

    // Opportunistic cleanup to keep memory bounded in long-lived servers
    if (this.buckets.size > 2000) {
      for (const [bucketKey, vals] of this.buckets.entries()) {
        if (vals.every((t) => t <= cutoff)) {
          this.buckets.delete(bucketKey);
        }
      }
    }

    return true;
  }
}
