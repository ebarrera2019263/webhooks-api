import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from './public.decorator';

export const API_KEY_HEADER = 'x-api-key';

/**
 * Global guard that requires a valid `X-API-Key` header on protected routes.
 *
 * If no `API_KEY` is configured, the guard is a no-op so the service can run
 * open for local demos. Routes marked with `@Public()` are always exempt.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string | null>('apiKey');
    // No key configured -> open mode.
    if (!expected) return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const provided = request.headers[API_KEY_HEADER];
    if (typeof provided !== 'string' || provided !== expected) {
      throw new UnauthorizedException('Missing or invalid API key');
    }
    return true;
  }
}
