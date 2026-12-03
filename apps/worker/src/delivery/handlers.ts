import type { Logger } from '@minglo/observability';
import { open } from '@minglo/security/node';
import { otpMessage } from './messages';
import { type EmailProvider, PermanentDeliveryError, type SmsProvider } from './providers';

export interface DeliveryDeps {
  sealingKey: string;
  email: EmailProvider;
  sms: SmsProvider;
  logger: Logger;
}

interface OtpDeliveryEvent {
  challengeId: string;
  channel: 'email' | 'sms';
  sealed: string;
}

interface SealedOtp {
  to: string;
  code: string;
  purpose: Parameters<typeof otpMessage>[0];
  locale: string;
}

/** Envelope produced by the outbox relay (see outbox.ts). */
export interface OutboxEnvelope<T = unknown> {
  aggregateType: string;
  aggregateId: string;
  payload: T;
  outboxId: string | number;
}

/** Routes outbox domain events to handlers. Returns whether the event was handled. */
export async function handleDomainEvent(
  name: string,
  envelope: OutboxEnvelope,
  deps: DeliveryDeps,
): Promise<boolean> {
  switch (name) {
    case 'otp.delivery.requested': {
      const event = envelope.payload as OtpDeliveryEvent;
      if (!event?.sealed || !event.challengeId)
        throw new PermanentDeliveryError('malformed otp event');
      // Bound to the challenge id: a payload copied to another job cannot be opened.
      const otp = JSON.parse(open(event.sealed, deps.sealingKey, event.challengeId)) as SealedOtp;
      const message = otpMessage(otp.purpose, otp.code);
      if (event.channel === 'email') {
        await deps.email.send({ to: otp.to, subject: message.subject, text: message.text });
      } else {
        await deps.sms.send({ to: otp.to, text: message.sms });
      }
      deps.logger.info({ challengeId: event.challengeId, channel: event.channel }, 'otp delivered');
      return true;
    }
    case 'auth.suspicious_login':
    case 'auth.password_changed':
    case 'account.deletion_scheduled':
      // User-facing notifications for these arrive with the notifications phase.
      deps.logger.info({ event: name }, 'security event recorded (notification pending Phase 6)');
      return false;
    default:
      return false;
  }
}
