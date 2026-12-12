import type { Logger } from '@minglo/observability';
import { pushIncomingCall } from '../calls';
import { pushGift } from '../coins';
import { open } from '@minglo/security/node';
import {
  type PushProvider,
  type RealtimeLink,
  approveMessageMedia,
  pushNewMessage,
  pushSocialEvent,
} from '../messaging';
import { approvePostMedia, fanOutPost } from '../social';
import { otpMessage } from './messages';
import { type EmailProvider, PermanentDeliveryError, type SmsProvider } from './providers';

export interface DeliveryDeps {
  sealingKey: string;
  email: EmailProvider;
  sms: SmsProvider;
  logger: Logger;
  /** Needed for moderation events; optional so delivery-only callers stay simple. */
  moderation?: ModerationDeps;
  push?: PushProvider;
  realtime?: RealtimeLink;
}

export interface ModerationDeps {
  db: {
    query<R = unknown>(
      sql: string,
      params?: unknown[],
    ): Promise<{ rows: R[]; rowCount: number | null }>;
  };
  /** dev_auto_approve only takes effect in development/test. */
  provider: 'manual' | 'dev_auto_approve';
  appEnv: string;
}

interface ModerationEvent {
  mediaType: 'photo' | 'video' | 'post_media' | 'message_media';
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
      const message = otpMessage(otp.purpose, otp.code, otp.locale);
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
      if (event.mediaType === 'message_media') {
        await approveMessageMedia(m.db, event.id, deps.realtime);
        deps.logger.warn(
          { mediaType: event.mediaType, id: event.id },
          '[DEV ONLY] media auto-approved',
        );
        return true;
      }
      if (event.mediaType === 'post_media') {
        await approvePostMedia(m.db, event.id);
        deps.logger.warn(
          { mediaType: event.mediaType, id: event.id },
          '[DEV ONLY] media auto-approved',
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
    case 'post.created': {
      const event = envelope.payload as { postId?: string };
      const m = deps.moderation;
      if (!m || !event?.postId) throw new PermanentDeliveryError('malformed post event');
      const result = await fanOutPost(m.db, event.postId);
      deps.logger.info({ postId: event.postId, ...result }, 'post fanned out');
      return true;
    }
    case 'message.created': {
      const event = envelope.payload as Parameters<typeof pushNewMessage>[3];
      const m = deps.moderation;
      if (!m || !event?.messageId || !event.recipientId)
        throw new PermanentDeliveryError('malformed message event');
      if (!deps.push) return false;
      // Log ids and counts only: never message text or push tokens.
      const result = await pushNewMessage(m.db, deps.push, deps.realtime, event);
      deps.logger.info({ messageId: event.messageId, ...result }, 'message push processed');
      return true;
    }
    case 'call.ringing': {
      const event = envelope.payload as Parameters<typeof pushIncomingCall>[2];
      const m = deps.moderation;
      if (!m || !event?.callId || !event.calleeId)
        throw new PermanentDeliveryError('malformed call event');
      if (!deps.push) return false;
      const result = await pushIncomingCall(m.db, deps.push, event);
      deps.logger.info({ callId: event.callId, ...result }, 'call push processed');
      return true;
    }
    case 'match.created':
    case 'message_request.created':
    case 'message_request.accepted': {
      const m = deps.moderation;
      if (!m || !deps.push) return false;
      const sent = await pushSocialEvent(
        m.db,
        deps.push,
        name,
        (envelope.payload ?? {}) as Record<string, unknown>,
      );
      deps.logger.info({ event: name, sent }, 'push processed');
      return true;
    }
    case 'live.escalated': {
      // Moderators are alerted from the admin dashboard (Phase 13); until then the
      // warning goes to the logs, where on-call can run live:terminate.
      const event = (envelope.payload ?? {}) as { streamId?: string; reports?: number };
      deps.logger.warn(
        { event: name, streamId: event.streamId, reports: event.reports },
        'live stream flagged by reports: needs moderator review',
      );
      return true;
    }
    case 'live.started':
    case 'live.terminated':
    case 'live.spending_alert':
    case 'calls.spending_alert':
      deps.logger.info({ event: name }, 'live event recorded');
      return true;
    case 'gift.sent': {
      const event = envelope.payload as Parameters<typeof pushGift>[2];
      const m = deps.moderation;
      if (!m || !event?.giftTransactionId || !event.recipientId)
        throw new PermanentDeliveryError('malformed gift event');
      if (!deps.push) return false;
      const sent = await pushGift(m.db, deps.push, event);
      deps.logger.info({ giftTransactionId: event.giftTransactionId, sent }, 'gift push processed');
      return true;
    }
    case 'coins.purchased':
      deps.logger.info({ event: name }, 'coins purchased');
      return true;
    case 'billing.membership_changed':
      // Apps refresh their membership on open and after a purchase; nothing to push yet.
      deps.logger.info({ event: name }, 'membership changed');
      return true;
    case 'post.commented':
    case 'post.reported':
    case 'user.followed':
    case 'friend_request.created':
    case 'friend_request.accepted':
    case 'match.super_liked':
      // In-app notifications for these arrive with the notifications work (later phase).
      deps.logger.info({ event: name }, 'social event recorded (notifications pending)');
      return false;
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
