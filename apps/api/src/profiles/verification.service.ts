import { randomInt, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type { SelfieChallenge, VerificationState } from '@minglo/types';
import type { Redis } from 'ioredis';
import { AppError, Errors } from '../common/app-error';
import { insertOutboxEvent } from '../auth/db';
import { PG_POOL, REDIS } from '../infra/tokens';
import { refreshCompletion } from './completion';
import { FeaturesService } from './features.service';
import { processImage } from './image';
import { MediaService } from './media.service';
import { StorageService } from './storage.service';

/** Poses the person is asked to copy, so a stolen photo cannot pass. */
export const SELFIE_POSES = [
  'thumbs_up',
  'peace_sign',
  'hand_on_chin',
  'touch_left_ear',
  'point_up',
  'wave',
] as const;
const CHALLENGE_TTL_SECONDS = 600;

/**
 * Selfie verification: the member takes a live selfie copying a random pose;
 * a reviewer compares it with their profile photos. The badge is only set when
 * a request is approved (also enforced by a database trigger). Selfies are
 * private evidence, never shown to other members, and deleted after review.
 *
 * Government ID verification is only offered through an external provider and
 * stays disabled until one is chosen; Minglo never stores identity documents.
 */
@Injectable()
export class VerificationService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly features: FeaturesService,
  ) {}

  async startSelfie(userId: string): Promise<SelfieChallenge> {
    await this.features.require('verification.selfie');
    await this.assertCanRequest(userId);
    const challengeId = randomUUID();
    const pose = SELFIE_POSES[randomInt(SELFIE_POSES.length)]!;
    await this.redis.set(
      `verify:selfie:${challengeId}`,
      JSON.stringify({ userId, pose }),
      'EX',
      CHALLENGE_TTL_SECONDS,
    );
    return {
      challengeId,
      pose,
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async submitSelfie(
    userId: string,
    uploadId: string,
    challengeId: string,
  ): Promise<{ status: VerificationState }> {
    await this.features.require('verification.selfie');
    const raw = await this.redis.getdel(`verify:selfie:${challengeId}`);
    const challenge = raw ? (JSON.parse(raw) as { userId: string; pose: string }) : null;
    if (!challenge || challenge.userId !== userId) {
      throw new AppError(400, 'CHALLENGE_EXPIRED', 'This step has expired. Please start again.');
    }
    await this.assertCanRequest(userId);

    const upload = await this.media.consume(userId, uploadId, ['selfie']);
    let image;
    try {
      image = await processImage(upload.body);
    } catch (err) {
      await this.media.discard(upload.id, upload.objectKey);
      throw err;
    }
    const requestId = randomUUID();
    const evidenceKey = `verification/${userId}/${requestId}.jpg`;
    await this.storage.put(evidenceKey, image.full, 'image/jpeg');
    await this.media.discard(upload.id, upload.objectKey, 'consumed');

    try {
      await withTransaction(this.pool, async (tx) => {
        await tx.query(
          `INSERT INTO verification_requests (id, user_id, kind, pose_challenge, evidence_key, provider)
           VALUES ($1, $2, 'selfie', $3, $4, 'manual')`,
          [requestId, userId, challenge.pose, evidenceKey],
        );
        await insertOutboxEvent(tx, {
          aggregateType: 'verification_request',
          aggregateId: requestId,
          eventType: 'verification.requested',
          payload: { requestId, userId, kind: 'selfie' },
        });
      });
    } catch (err) {
      await this.storage.delete([evidenceKey]);
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict(
          'VERIFICATION_PENDING',
          'Your verification is already being reviewed.',
        );
      }
      throw err;
    }
    return { status: 'pending' };
  }

  /** ID verification needs an external provider; no documents are ever stored by Minglo. */
  async startIdentity(): Promise<never> {
    await this.features.require('verification.identity');
    throw Errors.notConfigured('Identity verification');
  }

  /**
   * Records a reviewer's (or provider's) decision. Approval is the only way the
   * verification badge is switched on. Called from the admin tools (Phase 13).
   */
  async decide(input: {
    requestId: string;
    approved: boolean;
    reason?: string;
    adminId?: string | null;
  }): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ user_id: string; kind: 'selfie' | 'identity' }>(
        `UPDATE verification_requests
            SET status = $2, decision_reason = $3, decided_by = $4, decided_at = now()
          WHERE id = $1 AND status = 'pending'
          RETURNING user_id, kind`,
        [
          input.requestId,
          input.approved ? 'approved' : 'rejected',
          input.reason ?? null,
          input.adminId ?? null,
        ],
      );
      const row = rows[0];
      if (!row)
        throw new AppError(404, 'NOT_FOUND', 'Verification request not found or already decided.');
      if (input.approved) {
        await tx.query(
          `UPDATE profiles SET is_verified = true, verified_at = now(), verification_kind = $2 WHERE user_id = $1`,
          [row.user_id, row.kind],
        );
        await refreshCompletion(tx, row.user_id);
      }
      await insertOutboxEvent(tx, {
        aggregateType: 'verification_request',
        aggregateId: input.requestId,
        eventType: 'verification.decided',
        payload: { requestId: input.requestId, userId: row.user_id, approved: input.approved },
      });
    });
  }

  private async assertCanRequest(userId: string) {
    const { rows } = await this.pool.query<{ verified: boolean; photos: number; pending: boolean }>(
      `SELECT p.is_verified AS verified,
              (SELECT count(*)::int FROM profile_photos ph WHERE ph.user_id = p.user_id AND ph.moderation_status <> 'rejected') AS photos,
              EXISTS (SELECT 1 FROM verification_requests v WHERE v.user_id = p.user_id AND v.kind = 'selfie' AND v.status = 'pending') AS pending
         FROM profiles p WHERE p.user_id = $1`,
      [userId],
    );
    const r = rows[0];
    if (!r) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
    if (r.verified) throw Errors.conflict('ALREADY_VERIFIED', 'Your profile is already verified.');
    if (r.pending)
      throw Errors.conflict('VERIFICATION_PENDING', 'Your verification is already being reviewed.');
    if (r.photos < 1) {
      throw Errors.forbidden(
        'PHOTO_REQUIRED',
        'Add at least one photo of yourself before verifying.',
      );
    }
  }
}
