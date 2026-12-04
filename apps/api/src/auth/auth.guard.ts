import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  createParamDecorator,
} from '@nestjs/common';
import type { Pool } from '@minglo/database';
import type { Redis } from 'ioredis';
import type { FastifyRequest } from 'fastify';
import { Errors } from '../common/app-error';
import { PG_POOL, REDIS } from '../infra/tokens';
import { SessionService } from './session.service';
import { TokenService } from './token.service';

export interface AuthContext {
  userId: string;
  sessionId: string;
  amr: string[];
}

type AuthedRequest = FastifyRequest & { auth?: AuthContext };

/** Requires a valid, non-revoked access token (Authorization: Bearer …). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) throw Errors.unauthorized();
    const claims = await this.tokens.verifyAccessToken(header.slice(7).trim());
    if (await this.sessions.isRevoked(claims.sid, claims.sub)) throw Errors.unauthorized();
    req.auth = { userId: claims.sub, sessionId: claims.sid, amr: claims.amr ?? [] };
    this.touchLastActive(claims.sub);
    return true;
  }

  /** Records "last active" at most every 5 minutes per user; never blocks the request. */
  private touchLastActive(userId: string) {
    this.redis
      .set(`activity:touch:${userId}`, '1', 'EX', 300, 'NX')
      .then((fresh) =>
        fresh === 'OK'
          ? this.pool.query('UPDATE users SET last_active_at = now() WHERE id = $1', [userId])
          : undefined,
      )
      .catch(() => undefined);
  }
}

export const CurrentAuth = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthContext => {
    const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
    if (!auth) throw Errors.unauthorized();
    return auth;
  },
);
