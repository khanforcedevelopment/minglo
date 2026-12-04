import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { type Pool } from '@minglo/database';
import type { UploadTicket } from '@minglo/types';
import type { CreateUploadInput } from '@minglo/validation';
import { AppError, Errors } from '../common/app-error';
import { RiskService } from '../auth/risk.service';
import { API_ENV, PG_POOL } from '../infra/tokens';
import { StorageService } from './storage.service';

const UPLOAD_TTL_SECONDS = 15 * 60;
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'audio/mp4': 'm4a',
};

export interface ConsumedUpload {
  id: string;
  kind: 'photo' | 'video' | 'selfie' | 'voice';
  contentType: string;
  objectKey: string;
  body: Buffer;
}

/**
 * Upload tickets: the client asks for a signed URL, PUTs the file to private
 * storage, then hands the upload id to the photo/video/verification endpoint,
 * which validates and processes it. Unconsumed uploads expire and are deleted.
 */
@Injectable()
export class MediaService {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
    private readonly risk: RiskService,
  ) {}

  async createUpload(userId: string, input: CreateUploadInput): Promise<UploadTicket> {
    await this.risk.enforce(`media:upload:${userId}`, 60, 3600, 'UPLOAD_RATE_LIMITED');
    const id = randomUUID();
    const objectKey = `incoming/${userId}/${id}.${EXTENSIONS[input.contentType]}`;
    const expiresAt = new Date(Date.now() + UPLOAD_TTL_SECONDS * 1000);
    await this.pool.query(
      `INSERT INTO media_uploads (id, user_id, kind, content_type, byte_size, object_key, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, userId, input.kind, input.contentType, input.byteSize, objectKey, expiresAt],
    );
    const signed = await this.storage.signUpload(
      objectKey,
      input.contentType,
      input.byteSize,
      UPLOAD_TTL_SECONDS,
    );
    return {
      uploadId: id,
      uploadUrl: signed.url,
      headers: signed.headers,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /**
   * Claims an upload for processing. It must belong to the user, match the
   * expected kind, be unexpired and not larger than declared.
   */
  async consume(
    userId: string,
    uploadId: string,
    kinds: ConsumedUpload['kind'][],
  ): Promise<ConsumedUpload> {
    const { rows } = await this.pool.query<{
      id: string;
      kind: ConsumedUpload['kind'];
      content_type: string;
      byte_size: number;
      object_key: string;
    }>(
      `UPDATE media_uploads SET status = 'consumed', consumed_at = now()
        WHERE id = $1 AND user_id = $2 AND status = 'pending' AND expires_at > now() AND kind = ANY($3::text[])
        RETURNING id, kind, content_type, byte_size, object_key`,
      [uploadId, userId, kinds],
    );
    const row = rows[0];
    if (!row)
      throw new AppError(404, 'UPLOAD_NOT_FOUND', 'The upload has expired. Please try again.');
    const size = await this.storage.size(row.object_key);
    if (size === null)
      throw Errors.forbidden('UPLOAD_MISSING', 'The upload was not found. Please try again.');
    if (size > row.byte_size) {
      await this.discard(row.id, row.object_key);
      throw new AppError(413, 'UPLOAD_TOO_LARGE', 'The file is larger than expected.');
    }
    return {
      id: row.id,
      kind: row.kind,
      contentType: row.content_type,
      objectKey: row.object_key,
      body: await this.storage.get(row.object_key),
    };
  }

  /** Deletes the raw upload once it has been processed or rejected. */
  async discard(uploadId: string, objectKey: string, status: 'consumed' | 'rejected' = 'rejected') {
    await this.storage.delete([objectKey]);
    if (status === 'rejected') {
      await this.pool.query(`UPDATE media_uploads SET status = 'rejected' WHERE id = $1`, [
        uploadId,
      ]);
    }
  }

  get ttlSeconds() {
    return this.env.MEDIA_URL_TTL_SECONDS;
  }
}
