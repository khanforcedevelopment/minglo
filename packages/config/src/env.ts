import { z } from 'zod';

const appEnv = z.enum(['development', 'test', 'staging', 'production']).default('development');
const port = z.coerce.number().int().min(1).max(65535);
const bool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const common = {
  APP_ENV: appEnv,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  APP_VERSION: z.string().default('0.1.0'),
  GIT_COMMIT: z.string().optional(),
};

export const apiEnvSchema = z.object({
  ...common,
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: port.default(4000),
  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  REDIS_URL: z.string().url(),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  MIN_SUPPORTED_APP_VERSION: z.string().default('0.1.0'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(300),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(15000),
  ENABLE_API_DOCS: bool,
});

export const realtimeEnvSchema = z.object({
  ...common,
  REALTIME_HOST: z.string().default('0.0.0.0'),
  REALTIME_PORT: port.default(4100),
  REDIS_URL: z.string().url(),
  REALTIME_MAX_CONNECTIONS: z.coerce.number().int().min(1).default(10000),
  REALTIME_HEARTBEAT_MS: z.coerce.number().int().min(5000).default(25000),
});

export const workerEnvSchema = z.object({
  ...common,
  WORKER_HEALTH_PORT: port.default(4200),
  REDIS_URL: z.string().url(),
  DATABASE_URL: z.string().url(),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type RealtimeEnv = z.infer<typeof realtimeEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Validates environment variables. Error messages list variable names and
 * problems only — never the values, which may be secrets.
 */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return result.data;
}
