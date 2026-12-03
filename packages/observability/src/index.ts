import { pino, type Logger, type LoggerOptions } from 'pino';
import { SENSITIVE_KEYS } from '@minglo/security';

export type { Logger };

/**
 * Builds pino redaction paths so sensitive keys are censored at the top level,
 * one level deep and inside common request containers.
 */
export function buildRedactPaths(keys: readonly string[] = SENSITIVE_KEYS): string[] {
  const paths = new Set<string>([
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-api-key"]',
    'res.headers["set-cookie"]',
  ]);
  for (const key of keys) {
    paths.add(key);
    paths.add(`*.${key}`);
    paths.add(`req.body.${key}`);
  }
  return [...paths];
}

export interface CreateLoggerOptions {
  service: string;
  level?: string;
  environment?: string;
  version?: string;
  pretty?: boolean;
}

/**
 * Structured JSON logger with redaction. Never log message bodies, tokens or
 * precise locations — they are censored automatically, but avoid passing them.
 */
export function createLogger(opts: CreateLoggerOptions): Logger {
  const options: LoggerOptions = {
    level: opts.level ?? 'info',
    base: {
      service: opts.service,
      env: opts.environment ?? 'development',
      version: opts.version ?? '0.0.0',
    },
    redact: { paths: buildRedactPaths(), censor: '[REDACTED]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
  };
  return pino(options);
}

/** Generates a request id (UUID v4 via Web Crypto, available in Node 22). */
export function generateRequestId(): string {
  return globalThis.crypto.randomUUID();
}

/** Accepts an incoming request id only if it is a safe, bounded token. */
export function sanitizeRequestId(value: unknown): string {
  if (typeof value === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(value)) return value;
  return generateRequestId();
}
