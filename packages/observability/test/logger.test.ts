import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { buildRedactPaths, sanitizeRequestId } from '../src/index';

describe('logger redaction', () => {
  it('censors sensitive fields', () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const logger = pino({ redact: { paths: buildRedactPaths(), censor: '[REDACTED]' } }, stream);
    logger.info({ password: 'p', user: { email: 'e@x.com', id: 'u1' } }, 'login');
    const entry = JSON.parse(lines[0]!);
    expect(entry.password).toBe('[REDACTED]');
    expect(entry.user.email).toBe('[REDACTED]');
    expect(entry.user.id).toBe('u1');
  });

  it('sanitizes request ids', () => {
    expect(sanitizeRequestId('abc12345')).toBe('abc12345');
    expect(sanitizeRequestId('<script>')).not.toBe('<script>');
  });
});
