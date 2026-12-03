import { HttpException } from '@nestjs/common';

/**
 * Domain error with a stable machine-readable code. Messages are safe to show
 * to end users; never put secrets or internal identifiers in them.
 */
export class AppError extends HttpException {
  constructor(
    status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, details }, status);
  }
}

export const Errors = {
  validation: (details: Record<string, string>) =>
    new AppError(400, 'VALIDATION_FAILED', 'Some fields are invalid.', { fields: details }),
  unauthorized: (message = 'Please sign in again.') => new AppError(401, 'UNAUTHORIZED', message),
  invalidCredentials: () =>
    new AppError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.'),
  invalidCode: (attemptsLeft?: number) =>
    new AppError(400, 'INVALID_CODE', 'That code is incorrect or has expired.', {
      ...(attemptsLeft !== undefined ? { attemptsLeft } : {}),
    }),
  forbidden: (code: string, message: string, details?: Record<string, unknown>) =>
    new AppError(403, code, message, details),
  conflict: (code: string, message: string) => new AppError(409, code, message),
  tooMany: (code: string, message: string, retryAfterSeconds?: number) =>
    new AppError(429, code, message, retryAfterSeconds ? { retryAfterSeconds } : undefined),
  notConfigured: (what: string) =>
    new AppError(503, 'PROVIDER_NOT_CONFIGURED', `${what} is not available yet.`),
};
