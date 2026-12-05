import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import { AppError } from '../common/app-error';
import { PG_POOL } from '../infra/tokens';
import { refreshCompletion } from '../profiles/completion';
import { StorageService } from '../profiles/storage.service';
import { VerificationService } from '../profiles/verification.service';
import { AdminAuthService } from './admin-auth.service';

const notFound = () => new AppError(404, 'NOT_FOUND', 'Not found or already decided.');

/** Review queues: profile photos, verification selfies and held-back posts. */
@Injectable()
export class AdminContentService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
    private readonly verification: VerificationService,
    private readonly auth: AdminAuthService,
  ) {}

  async queue() {
    const [photos, verifications, posts] = await Promise.all([
      this.pool.query<{
        id: string;
        user_id: string;
        thumb_key: string;
        created_at: Date;
        dup: number;
      }>(
        `SELECT ph.id, ph.user_id, ph.thumb_key, ph.created_at,
                (SELECT count(*)::int FROM profile_photos o WHERE o.content_hash = ph.content_hash AND o.user_id <> ph.user_id) AS dup
           FROM profile_photos ph WHERE ph.moderation_status = 'pending' ORDER BY ph.created_at LIMIT 30`,
      ),
      this.pool.query<{
        id: string;
        user_id: string;
        kind: string;
        pose_challenge: string | null;
        evidence_key: string | null;
        created_at: Date;
        photo_key: string | null;
      }>(
        `SELECT v.id, v.user_id, v.kind, v.pose_challenge, v.evidence_key, v.created_at,
                (SELECT ph.thumb_key FROM profile_photos ph WHERE ph.user_id = v.user_id AND ph.moderation_status = 'approved'
                  ORDER BY ph.position LIMIT 1) AS photo_key
           FROM verification_requests v WHERE v.status = 'pending' AND v.evidence_key IS NOT NULL
          ORDER BY v.created_at LIMIT 30`,
      ),
      this.pool.query(
        `SELECT id, author_id AS "authorId", kind, body, report_count AS "reportCount", created_at AS "createdAt"
           FROM posts WHERE moderation_status = 'pending' AND deleted_at IS NULL ORDER BY created_at LIMIT 30`,
      ),
    ]);
    // Short-lived signed links; nothing is made public.
    const sign = (key: string | null) =>
      key ? this.storage.signDownload(key, 300) : Promise.resolve(null);
    return {
      photos: await Promise.all(
        photos.rows.map(async (p) => ({
          id: p.id,
          userId: p.user_id,
          createdAt: p.created_at,
          duplicateAccounts: p.dup,
          url: await sign(p.thumb_key),
        })),
      ),
      verifications: await Promise.all(
        verifications.rows.map(async (v) => ({
          id: v.id,
          userId: v.user_id,
          kind: v.kind,
          pose: v.pose_challenge,
          createdAt: v.created_at,
          selfieUrl: await sign(v.evidence_key),
          profilePhotoUrl: await sign(v.photo_key),
        })),
      ),
      posts: posts.rows,
    };
  }

  async decidePhoto(
    adminId: string,
    id: string,
    approved: boolean,
    reason: string | undefined,
    ip: string,
  ) {
    const userId = await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ user_id: string }>(
        `UPDATE profile_photos SET moderation_status = $2, moderation_reason = $3, moderated_at = now()
          WHERE id = $1 AND moderation_status = 'pending' RETURNING user_id`,
        [id, approved ? 'approved' : 'rejected', reason ?? null],
      );
      if (!rows[0]) throw notFound();
      await refreshCompletion(tx, rows[0].user_id);
      return rows[0].user_id;
    });
    await this.auth.audit(
      adminId,
      `photo.${approved ? 'approved' : 'rejected'}`,
      ip,
      { type: 'profile_photo', id },
      { userId, reason: reason ?? null },
    );
  }

  async decideVerification(
    adminId: string,
    id: string,
    approved: boolean,
    reason: string | undefined,
    ip: string,
  ) {
    await this.verification.decide({ requestId: id, approved, reason, adminId });
    await this.auth.audit(
      adminId,
      `verification.${approved ? 'approved' : 'rejected'}`,
      ip,
      { type: 'verification_request', id },
      { reason: reason ?? null },
    );
  }

  async decidePost(
    adminId: string,
    id: string,
    approved: boolean,
    reason: string | undefined,
    ip: string,
  ) {
    const { rowCount } = await this.pool.query(
      `UPDATE posts SET moderation_status = $2 WHERE id = $1 AND moderation_status = 'pending' AND deleted_at IS NULL`,
      [id, approved ? 'approved' : 'rejected'],
    );
    if (!rowCount) throw notFound();
    await this.auth.audit(
      adminId,
      `post.${approved ? 'approved' : 'rejected'}`,
      ip,
      { type: 'post', id },
      { reason: reason ?? null },
    );
  }
}
