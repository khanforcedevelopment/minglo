import type { JobsOptions } from 'bullmq';

/**
 * Queue catalogue. Each queue maps to a dedicated worker type so heavy
 * workloads (media, moderation) can be scaled independently later.
 */
export const QUEUES = {
  system: 'system',
  domainEvents: 'domain-events',
  notifications: 'notifications',
  email: 'email',
  media: 'media',
  moderation: 'moderation',
  analytics: 'analytics',
  payments: 'payments',
  cleanup: 'cleanup',
  deadLetter: 'dead-letter',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Retries with exponential backoff; completed jobs are trimmed to bound Redis memory. */
export const defaultJobOptions: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 3_600, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 3_600 },
};

export interface DeadLetterPayload {
  queue: string;
  jobName: string;
  jobId: string | undefined;
  attemptsMade: number;
  failedReason: string;
  /** Job data is kept for replay; it must never contain secrets or message bodies. */
  data: unknown;
  failedAt: string;
}

/** True when the job has exhausted its retries and should go to the dead-letter queue. */
export function isFinalFailure(attemptsMade: number, maxAttempts: number | undefined): boolean {
  return attemptsMade >= (maxAttempts ?? 1);
}
