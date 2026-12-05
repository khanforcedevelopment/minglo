import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { Errors } from '../common/app-error';
import { type AdminContext, AdminAuthService } from './admin-auth.service';

export const ADMIN_PERMISSION = 'admin:permission';

/** Marks a dashboard route with the permission it needs (e.g. `users:read`). */
export const RequirePermission = (permission: string) => SetMetadata(ADMIN_PERMISSION, permission);

type AdminRequest = FastifyRequest & { admin?: AdminContext };

export function adminToken(req: FastifyRequest): string {
  const header = req.headers.authorization;
  return typeof header === 'string' && header.startsWith('Admin ') ? header.slice(6).trim() : '';
}

/**
 * Admin routes take `Authorization: Admin <token>` (never a member token),
 * need an active MFA-verified session and the route's permission.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly auth: AdminAuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const admin = await this.auth.authenticate(adminToken(req));
    const needed = this.reflector.getAllAndOverride<string | undefined>(ADMIN_PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!needed)
      throw Errors.forbidden('ADMIN_PERMISSION_MISSING', 'This route has no permission set.');
    if (!admin.permissions.includes(needed)) {
      throw Errors.forbidden('ADMIN_FORBIDDEN', 'Your role cannot do this.', {
        permission: needed,
      });
    }
    req.admin = admin;
    return true;
  }
}

export const CurrentAdmin = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AdminContext => {
    const admin = ctx.switchToHttp().getRequest<AdminRequest>().admin;
    if (!admin) throw Errors.unauthorized();
    return admin;
  },
);
