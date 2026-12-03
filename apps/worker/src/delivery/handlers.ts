import type { Logger } from '@minglo/observability';
import { open } from '@minglo/security/node';
import { otpMessage } from './messages';
import { type EmailProvider, PermanentDeliveryError, type SmsProvider } from './providers';

export interface DeliveryDeps {
  sealingKey: string;
  email: EmailProvider;
  sms: SmsProvider;
  logger: Logger;
  /** Needed for moderation events; optional so delivery-only callers stay simple. */
  moderation?: ModerationDeps;
}

export interface ModerationDeps {
  db: { query(sql: string, params?: unknown[]): Promise<{ rowCount: number | null }> };
  /** dev_auto_approve only takes effect in development/test. */
  provider: 'manual' | 'dev_auto_approve';
  appEnv: string;
}

interface ModerationEvent {
  mediaType: 'photo' | 'video';
  id: string;
  userId: string;
  duplicateAccounts?: number;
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
    case 'media.moderation.requested': {
      const event = envelope.payload as ModerationEvent;
      const m = deps.moderation;
      if (!m || !event?.id) throw new PermanentDeliveryError('malformed moderation event');
      const autoApprove =
        m.provider === 'dev_auto_approve' && (m.appEnv === 'development' || m.appEnv === 'test');
      if (!autoApprove) {
        // Stays pending until a reviewer decides (admin moderation tools, Phase 13).
        deps.logger.info(
          {
            mediaType: event.mediaType,
            id: event.id,
            duplicateAccounts: event.duplicateAccounts ?? 0,
          },
          'media queued for manual review',
        );
        return true;
      }
      const sql =
        event.mediaType === 'photo'
          ? `UPDATE profile_photos SET moderation_status = 'approved', moderation_reason = 'dev auto-approve', moderated_at = now()
              WHERE id = $1 AND moderation_status = 'pending'`
          : `UPDATE profile_videos SET moderation_status = 'approved', moderation_reason = 'dev auto-approve', moderated_at = now()
              WHERE user_id = $1 AND moderation_status = 'pending'`;
      await m.db.query(sql, [event.id]);
      deps.logger.warn(
        { mediaType: event.mediaType, id: event.id },
        '[DEV ONLY] media auto-approved',
      );
      return true;
    }
    case 'verification.requested':
      // Selfies are always reviewed by a person (or a provider later); never auto-approved.
      deps.logger.info({ event: name }, 'verification queued for manual review');
      return true;
    case 'verification.decided':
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
