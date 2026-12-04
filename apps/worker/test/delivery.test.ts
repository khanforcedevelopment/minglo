import { randomBytes } from 'node:crypto';
import type { WorkerEnv } from '@minglo/config';
import { seal } from '@minglo/security/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleDomainEvent } from '../src/delivery/handlers';
import { PermanentDeliveryError, createProviders } from '../src/delivery/providers';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;
const sealingKey = randomBytes(32).toString('base64');

const baseEnv = {
  APP_ENV: 'test',
  EMAIL_PROVIDER: 'console',
  SMS_PROVIDER: 'console',
  EMAIL_FROM: 'Minglo <no-reply@minglo.invalid>',
} as unknown as WorkerEnv;

function otpEnvelope(challengeId: string, channel: 'email' | 'sms', to: string, code = '123456') {
  const sealed = seal(
    JSON.stringify({ to, code, purpose: 'login', locale: 'en' }),
    sealingKey,
    challengeId,
  );
  return {
    aggregateType: 'otp_challenge',
    aggregateId: challengeId,
    outboxId: 1,
    payload: { challengeId, channel, sealed },
  };
}

describe('handleDomainEvent', () => {
  it('opens the sealed payload and sends through the right channel', async () => {
    const email = {
      name: 'fake',
      send: vi.fn(async (_m: { to: string; text: string }) => undefined),
    };
    const sms = {
      name: 'fake',
      send: vi.fn(async (_m: { to: string; text: string }) => undefined),
    };
    const deps = { sealingKey, email, sms, logger };

    await handleDomainEvent(
      'otp.delivery.requested',
      otpEnvelope('c1', 'email', 'a@example.com'),
      deps,
    );
    expect(email.send).toHaveBeenCalledOnce();
    expect(email.send.mock.calls[0]![0]).toMatchObject({ to: 'a@example.com' });
    expect(JSON.stringify(email.send.mock.calls[0]![0])).toContain('123456');

    await handleDomainEvent(
      'otp.delivery.requested',
      otpEnvelope('c2', 'sms', '+923001234567'),
      deps,
    );
    expect(sms.send).toHaveBeenCalledWith(expect.objectContaining({ to: '+923001234567' }));
  });

  it('refuses a payload moved to another challenge id', async () => {
    const envelope = otpEnvelope('original', 'email', 'a@example.com');
    envelope.payload.challengeId = 'other';
    const deps = {
      sealingKey,
      email: { name: 'x', send: vi.fn() },
      sms: { name: 'x', send: vi.fn() },
      logger,
    };
    await expect(handleDomainEvent('otp.delivery.requested', envelope, deps)).rejects.toThrow();
    expect(deps.email.send).not.toHaveBeenCalled();
  });

  it('treats malformed events as permanent failures and ignores unknown events', async () => {
    const deps = {
      sealingKey,
      email: { name: 'x', send: vi.fn() },
      sms: { name: 'x', send: vi.fn() },
      logger,
    };
    await expect(
      handleDomainEvent(
        'otp.delivery.requested',
        { aggregateType: 'x', aggregateId: 'x', outboxId: 1, payload: {} },
        deps,
      ),
    ).rejects.toBeInstanceOf(PermanentDeliveryError);
    expect(
      await handleDomainEvent(
        'something.else',
        { aggregateType: 'x', aggregateId: 'x', outboxId: 1, payload: {} },
        deps,
      ),
    ).toBe(false);
  });
});

describe('createProviders', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('console delivery works in test and refuses in production', async () => {
    const dev = createProviders(baseEnv, logger);
    await expect(
      dev.email.send({ to: 'a@example.com', subject: 's', text: 't' }),
    ).resolves.toBeUndefined();

    const prod = createProviders({ ...baseEnv, APP_ENV: 'production' } as WorkerEnv, logger);
    await expect(prod.sms.send({ to: '+1', text: 't' })).rejects.toBeInstanceOf(
      PermanentDeliveryError,
    );
  });

  it('requires credentials for real providers', () => {
    expect(() =>
      createProviders({ ...baseEnv, EMAIL_PROVIDER: 'resend' } as WorkerEnv, logger),
    ).toThrow(/RESEND_API_KEY/);
    expect(() =>
      createProviders({ ...baseEnv, SMS_PROVIDER: 'twilio' } as WorkerEnv, logger),
    ).toThrow(/TWILIO/);
  });

  it('maps provider HTTP errors to permanent or retryable failures', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { email } = createProviders(
      { ...baseEnv, EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test' } as WorkerEnv,
      logger,
    );
    const msg = { to: 'a@example.com', subject: 's', text: 't' };

    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await expect(email.send(msg)).resolves.toBeUndefined();
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 422 }));
    await expect(email.send(msg)).rejects.toBeInstanceOf(PermanentDeliveryError);
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    await expect(email.send(msg)).rejects.not.toBeInstanceOf(PermanentDeliveryError);
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 }));
    await expect(email.send(msg)).rejects.toThrow(/temporary/);
  });
});

describe('moderation events', () => {
  const event = (mediaType: 'photo' | 'video') => ({
    aggregateType: 'profile_photo',
    aggregateId: 'p1',
    outboxId: 1,
    payload: { mediaType, id: 'p1', userId: 'u1' },
  });

  it('auto-approves only with dev_auto_approve in development/test', async () => {
    const db = { query: vi.fn(async () => ({ rows: [] as never[], rowCount: 1 })) };
    const base = {
      sealingKey,
      email: { name: 'x', send: vi.fn() },
      sms: { name: 'x', send: vi.fn() },
      logger,
    };

    await handleDomainEvent('media.moderation.requested', event('photo'), {
      ...base,
      moderation: { db, provider: 'dev_auto_approve', appEnv: 'development' },
    });
    expect(db.query).toHaveBeenCalledOnce();
    expect(String((db.query.mock.calls[0] as unknown[])[0])).toContain('profile_photos');

    db.query.mockClear();
    await handleDomainEvent('media.moderation.requested', event('photo'), {
      ...base,
      moderation: { db, provider: 'dev_auto_approve', appEnv: 'production' },
    });
    await handleDomainEvent('media.moderation.requested', event('video'), {
      ...base,
      moderation: { db, provider: 'manual', appEnv: 'development' },
    });
    expect(db.query).not.toHaveBeenCalled();
  });

  it('never auto-approves verification requests', async () => {
    const db = { query: vi.fn(async () => ({ rows: [] as never[], rowCount: 1 })) };
    const deps = {
      sealingKey,
      email: { name: 'x', send: vi.fn() },
      sms: { name: 'x', send: vi.fn() },
      logger,
      moderation: { db, provider: 'dev_auto_approve' as const, appEnv: 'development' },
    };
    await handleDomainEvent(
      'verification.requested',
      {
        aggregateType: 'v',
        aggregateId: 'v',
        outboxId: 1,
        payload: { requestId: 'r', userId: 'u' },
      },
      deps,
    );
    expect(db.query).not.toHaveBeenCalled();
  });
});
