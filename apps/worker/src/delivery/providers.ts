import type { WorkerEnv } from '@minglo/config';
import type { Logger } from '@minglo/observability';

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
}

export interface OutboundSms {
  to: string;
  text: string;
}

export interface EmailProvider {
  readonly name: string;
  send(message: OutboundEmail): Promise<void>;
}

export interface SmsProvider {
  readonly name: string;
  send(message: OutboundSms): Promise<void>;
}

/** Permanent failures (bad address, rejected by provider) should not be retried. */
export class PermanentDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentDeliveryError';
  }
}

const isLocal = (env: WorkerEnv) => env.APP_ENV === 'development' || env.APP_ENV === 'test';

/**
 * Development-only provider: writes the message to the worker log instead of
 * sending it. Refuses to run in staging/production so codes can never leak to logs there.
 */
class ConsoleProvider implements EmailProvider, SmsProvider {
  readonly name = 'console';
  constructor(
    private readonly env: WorkerEnv,
    private readonly logger: Logger,
    private readonly channel: 'email' | 'sms',
  ) {}

  async send(message: OutboundEmail | OutboundSms): Promise<void> {
    if (!isLocal(this.env)) {
      throw new PermanentDeliveryError('console delivery is disabled outside development/test');
    }
    this.logger.warn(`[DEV ONLY — not sent] ${this.channel} to ${message.to}: ${message.text}`);
  }
}

class ResendEmailProvider implements EmailProvider {
  readonly name = 'resend';
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: OutboundEmail): Promise<void> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      throw new PermanentDeliveryError(`resend rejected message (${res.status})`);
    }
    if (!res.ok) throw new Error(`resend temporary failure (${res.status})`);
  }
}

class TwilioSmsProvider implements SmsProvider {
  readonly name = 'twilio';
  constructor(
    private readonly accountSid: string,
    private readonly authToken: string,
    private readonly from: string,
  ) {}

  async send(message: OutboundSms): Promise<void> {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${this.accountSid}:${this.authToken}`).toString('base64')}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: message.to, From: this.from, Body: message.text }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      throw new PermanentDeliveryError(`twilio rejected message (${res.status})`);
    }
    if (!res.ok) throw new Error(`twilio temporary failure (${res.status})`);
  }
}

/**
 * Picks providers from configuration. A real provider with missing credentials
 * is a configuration error at boot, never a silent fallback to logging.
 */
export function createProviders(
  env: WorkerEnv,
  logger: Logger,
): { email: EmailProvider; sms: SmsProvider } {
  let email: EmailProvider;
  if (env.EMAIL_PROVIDER === 'resend') {
    if (!env.RESEND_API_KEY) throw new Error('EMAIL_PROVIDER=resend requires RESEND_API_KEY');
    email = new ResendEmailProvider(env.RESEND_API_KEY, env.EMAIL_FROM);
  } else {
    email = new ConsoleProvider(env, logger, 'email');
  }

  let sms: SmsProvider;
  if (env.SMS_PROVIDER === 'twilio') {
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM_NUMBER) {
      throw new Error(
        'SMS_PROVIDER=twilio requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER',
      );
    }
    sms = new TwilioSmsProvider(
      env.TWILIO_ACCOUNT_SID,
      env.TWILIO_AUTH_TOKEN,
      env.TWILIO_FROM_NUMBER,
    );
  } else {
    sms = new ConsoleProvider(env, logger, 'sms');
  }

  if (!isLocal(env) && (email.name === 'console' || sms.name === 'console')) {
    logger.warn(
      'OTP delivery provider not configured for this environment; codes will not be sent',
    );
  }
  return { email, sms };
}
