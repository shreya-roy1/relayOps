import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Protects mutating/admin routes when ADMIN_API_KEY is configured.
 * When unset (e.g., local zero-config demo), requests are allowed through.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expectedKey = this.configService.get<string>('ADMIN_API_KEY')?.trim();
    if (!expectedKey) {
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    const headerKey = req.headers['x-api-key'];
    const authHeader = req.headers.authorization;

    const provided =
      (typeof headerKey === 'string' ? headerKey.trim() : '') ||
      (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '');

    if (!provided || !safeEquals(provided, expectedKey)) {
      throw new UnauthorizedException('Valid ADMIN_API_KEY required.');
    }

    return true;
  }
}
