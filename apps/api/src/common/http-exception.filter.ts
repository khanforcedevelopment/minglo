import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Logger } from '@minglo/observability';
import type { ApiErrorBody } from '@minglo/types';
import type { FastifyReply, FastifyRequest } from 'fastify';

/** Normalises every error into the ApiErrorBody shape without leaking internals. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Something went wrong. Please try again.';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      code = HttpStatus[status] ?? 'HTTP_ERROR';
      if (
        typeof res === 'object' &&
        res !== null &&
        typeof (res as { code?: unknown }).code === 'string'
      ) {
        code = (res as { code: string }).code;
        details = (res as { details?: unknown }).details;
      }
      message =
        typeof res === 'string'
          ? res
          : typeof (res as { message?: unknown }).message === 'string'
            ? (res as { message: string }).message
            : exception.message;
    } else if ((exception as { statusCode?: number }).statusCode === 429) {
      status = 429;
      code = 'RATE_LIMITED';
      message = 'Too many requests. Please slow down.';
    }

    if (status >= 500) {
      this.logger.error(
        {
          err:
            exception instanceof Error
              ? { name: exception.name, message: exception.message, stack: exception.stack }
              : exception,
          requestId: request.id,
          url: request.url,
        },
        'unhandled error',
      );
    }

    const body: ApiErrorBody = {
      error: { code, message, requestId: String(request.id), ...(details ? { details } : {}) },
    };
    const retryAfter = (details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (status === 429 && retryAfter) void reply.header('retry-after', String(retryAfter));
    void reply.status(status).send(body);
  }
}
