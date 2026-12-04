import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type { ProfilePhoto, ProfileVideo } from '@minglo/types';
import { type CropInput, MAX_PROFILE_PHOTOS } from '@minglo/validation';
import { AppError, Errors } from '../common/app-error';
import { insertOutboxEvent } from '../auth/db';
import { PG_POOL } from '../infra/tokens';
import { refreshCompletion } from './completion';
import { FeaturesService } from './features.service';
import { processImage } from './image';
import { MediaService } from './media.service';
import { inspectAndSanitizeMp4 } from './mp4';
import { StorageService } from './storage.service';

interface PhotoRow {
  id: string;
  position: number;
  object_key: string;
  thumb_key: string;
  width: number;
  height: number;
  moderation_status: 'pending' | 'approved' | 'rejected';
}

@Injectable()
export class PhotosService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
    private readonly media: MediaService,
    private readonly features: FeaturesService,
  ) {}

  /** Owner view: every photo with its moderation state. */
  async listOwn(userId: string): Promise<ProfilePhoto[]> {
    const { rows } = await this.pool.query<PhotoRow>(
      `SELECT id, position, object_key, thumb_key, width, height, moderation_status
         FROM profile_photos WHERE user_id = $1 ORDER BY position`,
      [userId],
    );
    return Promise.all(rows.map((r) => this.toView(r, true)));
  }

  /** What others see: approved photos only. */
  async listPublic(userId: string): Promise<ProfilePhoto[]> {
    const { rows } = await this.pool.query<PhotoRow>(
      `SELECT id, position, object_key, thumb_key, width, height, moderation_status
         FROM profile_photos WHERE user_id = $1 AND moderation_status = 'approved' ORDER BY position`,
      [userId],
    );
    return Promise.all(rows.map((r, i) => this.toView({ ...r, position: i }, false)));
  }

  async add(userId: string, uploadId: string, crop?: CropInput): Promise<ProfilePhoto> {
    const count = await this.count(userId);
    if (count >= MAX_PROFILE_PHOTOS) {
      throw Errors.conflict('PHOTO_LIMIT', `You can add up to ${MAX_PROFILE_PHOTOS} photos.`);
    }
    const upload = await this.media.consume(userId, uploadId, ['photo']);
    let processed;
    try {
      processed = await processImage(upload.body, crop);
    } catch (err) {
      await this.media.discard(upload.id, upload.objectKey);
      throw err;
    }
    const id = randomUUID();
    const objectKey = `photos/${userId}/${id}.jpg`;
    const thumbKey = `photos/${userId}/${id}_thumb.jpg`;
    await this.storage.put(objectKey, processed.full, 'image/jpeg');
    await this.storage.put(thumbKey, processed.thumb, 'image/jpeg');
    await this.media.discard(upload.id, upload.objectKey, 'consumed');

    try {
      const row = await withTransaction(this.pool, async (tx) => {
        // Serialise concurrent adds for the same user.
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`photos:${userId}`]);
        const { rows: posRows } = await tx.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM profile_photos WHERE user_id = $1',
          [userId],
        );
        const position = posRows[0]!.n;
        if (position >= MAX_PROFILE_PHOTOS) {
          throw Errors.conflict('PHOTO_LIMIT', `You can add up to ${MAX_PROFILE_PHOTOS} photos.`);
        }
        const { rows } = await tx.query<PhotoRow>(
          `INSERT INTO profile_photos (id, user_id, position, object_key, thumb_key, width, height, content_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, position, object_key, thumb_key, width, height, moderation_status`,
          [
            id,
            userId,
            position,
            objectKey,
            thumbKey,
            processed.width,
            processed.height,
            processed.hash,
          ],
        );
        // The same image on other accounts is a strong fake-profile signal for reviewers.
        const { rows: dup } = await tx.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM profile_photos WHERE content_hash = $1 AND user_id <> $2',
          [processed.hash, userId],
        );
        await insertOutboxEvent(tx, {
          aggregateType: 'profile_photo',
          aggregateId: id,
          eventType: 'media.moderation.requested',
          payload: { mediaType: 'photo', id, userId, duplicateAccounts: dup[0]!.n },
        });
        await refreshCompletion(tx, userId);
        return rows[0]!;
      });
      return this.toView(row, true);
    } catch (err) {
      await this.storage.delete([objectKey, thumbKey]);
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict('DUPLICATE_PHOTO', 'You already added this photo.');
      }
      throw err;
    }
  }

  async remove(userId: string, photoId: string): Promise<void> {
    const keys = await withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`photos:${userId}`]);
      const { rows } = await tx.query<{ object_key: string; thumb_key: string; position: number }>(
        'DELETE FROM profile_photos WHERE id = $1 AND user_id = $2 RETURNING object_key, thumb_key, position',
        [photoId, userId],
      );
      const row = rows[0];
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Photo not found.');
      await tx.query('SET CONSTRAINTS profile_photos_user_position_key DEFERRED');
      await tx.query(
        'UPDATE profile_photos SET position = position - 1 WHERE user_id = $1 AND position > $2',
        [userId, row.position],
      );
      await refreshCompletion(tx, userId);
      return [row.object_key, row.thumb_key];
    });
    await this.storage.delete(keys);
  }

  /** Sets the order; `photoIds` must list every photo exactly once. */
  async reorder(userId: string, photoIds: string[]): Promise<ProfilePhoto[]> {
    await withTransaction(this.pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`photos:${userId}`]);
      const { rows } = await tx.query<{ id: string }>(
        'SELECT id FROM profile_photos WHERE user_id = $1',
        [userId],
      );
      const current = new Set(rows.map((r) => r.id));
      if (current.size !== photoIds.length || photoIds.some((id) => !current.has(id))) {
        throw Errors.validation({ photoIds: 'List every photo exactly once' });
      }
      await tx.query('SET CONSTRAINTS profile_photos_user_position_key DEFERRED');
      await tx.query(
        `UPDATE profile_photos p SET position = o.ord - 1
           FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, ord)
          WHERE p.id = o.id AND p.user_id = $1`,
        [userId, photoIds],
      );
    });
    return this.listOwn(userId);
  }

  async count(userId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM profile_photos WHERE user_id = $1',
      [userId],
    );
    return rows[0]!.n;
  }

  async approvedCount(userId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM profile_photos WHERE user_id = $1 AND moderation_status = 'approved'`,
      [userId],
    );
    return rows[0]!.n;
  }

  /* ------------------------------ intro video ------------------------------ */

  async setIntroVideo(userId: string, uploadId: string): Promise<ProfileVideo> {
    await this.features.require('profile.introVideo');
    const upload = await this.media.consume(userId, uploadId, ['video']);
    let result;
    try {
      result = inspectAndSanitizeMp4(upload.body);
      if (result.durationMs > 30_500) {
        throw new AppError(422, 'VIDEO_TOO_LONG', 'Intro videos can be up to 30 seconds.');
      }
      if (result.durationMs < 1000)
        throw new AppError(422, 'VIDEO_TOO_SHORT', 'This video is too short.');
    } catch (err) {
      await this.media.discard(upload.id, upload.objectKey);
      throw err;
    }
    const ext = upload.contentType === 'video/quicktime' ? 'mov' : 'mp4';
    const objectKey = `videos/${userId}/${randomUUID()}.${ext}`;
    await this.storage.put(objectKey, result.sanitized, upload.contentType);
    await this.media.discard(upload.id, upload.objectKey, 'consumed');

    const previous = await withTransaction(this.pool, async (tx) => {
      const { rows: old } = await tx.query<{ object_key: string }>(
        'SELECT object_key FROM profile_videos WHERE user_id = $1 FOR UPDATE',
        [userId],
      );
      await tx.query(
        `INSERT INTO profile_videos (user_id, object_key, content_type, duration_ms, byte_size)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE
           SET object_key = EXCLUDED.object_key, content_type = EXCLUDED.content_type,
               duration_ms = EXCLUDED.duration_ms, byte_size = EXCLUDED.byte_size,
               moderation_status = 'pending', moderation_reason = NULL, moderated_at = NULL, created_at = now()`,
        [
          userId,
          objectKey,
          upload.contentType,
          Math.min(result.durationMs, 30_000),
          result.sanitized.length,
        ],
      );
      await insertOutboxEvent(tx, {
        aggregateType: 'profile_video',
        aggregateId: userId,
        eventType: 'media.moderation.requested',
        payload: { mediaType: 'video', id: userId, userId },
      });
      return old[0]?.object_key ?? null;
    });
    if (previous) await this.storage.delete([previous]);
    return {
      url: await this.storage.signDownload(objectKey),
      durationMs: Math.min(result.durationMs, 30_000),
      moderationStatus: 'pending',
    };
  }

  async removeIntroVideo(userId: string): Promise<void> {
    const { rows } = await this.pool.query<{ object_key: string }>(
      'DELETE FROM profile_videos WHERE user_id = $1 RETURNING object_key',
      [userId],
    );
    if (rows[0]) await this.storage.delete([rows[0].object_key]);
  }

  async video(userId: string, owner: boolean): Promise<ProfileVideo | null> {
    const { rows } = await this.pool.query<{
      object_key: string;
      duration_ms: number;
      moderation_status: ProfileVideo['moderationStatus'];
    }>(
      `SELECT object_key, duration_ms, moderation_status FROM profile_videos
        WHERE user_id = $1 AND ($2 OR moderation_status = 'approved')`,
      [userId, owner],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      url: await this.storage.signDownload(r.object_key),
      durationMs: r.duration_ms,
      ...(owner ? { moderationStatus: r.moderation_status } : {}),
    };
  }

  private async toView(r: PhotoRow, owner: boolean): Promise<ProfilePhoto> {
    const [url, thumbUrl] = await Promise.all([
      this.storage.signDownload(r.object_key),
      this.storage.signDownload(r.thumb_key),
    ]);
    return {
      id: r.id,
      position: r.position,
      url,
      thumbUrl,
      width: r.width,
      height: r.height,
      ...(owner ? { moderationStatus: r.moderation_status } : {}),
    };
  }
}
