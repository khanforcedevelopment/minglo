import { type ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

export interface RequestContext {
  ip: string;
  userAgent: string | null;
  /** ISO country from a trusted edge header, when configured. */
  country: string | null;
  requestId: string;
}

export function buildRequestContext(req: FastifyRequest, countryHeader: string): RequestContext {
  const rawCountry = countryHeader ? req.headers[countryHeader.toLowerCase()] : undefined;
  const country =
    typeof rawCountry === 'string' &&
    /^[A-Z]{2}$/.test(rawCountry.toUpperCase()) &&
    rawCountry.toUpperCase() !== 'XX'
      ? rawCountry.toUpperCase()
      : null;
  const ua = req.headers['user-agent'];
  return {
    ip: req.ip,
    userAgent: typeof ua === 'string' ? ua.slice(0, 256) : null,
    country,
    requestId: String(req.id),
  };
}

/** Injects the raw Fastify request (used to build a RequestContext in controllers). */
export const Req = createParamDecorator((_: unknown, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<FastifyRequest>(),
);
