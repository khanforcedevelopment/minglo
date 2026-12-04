import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { hmacHex, safeEqualHex } from '@minglo/security/node';
import { Errors } from '../common/app-error';
import { API_ENV } from '../infra/tokens';

export interface SignedUpload {
  url: string;
  headers: Record<string, string>;
}

/** Claims carried by a local-driver signed URL. */
interface LocalGrant {
  k: string; // object key
  op: 'put' | 'get';
  e: number; // expiry (unix seconds)
  ct?: string; // required content type (put)
  sz?: number; // maximum size in bytes (put)
}

const KEY_PATTERN = /^[a-z]+\/[A-Za-z0-9/_.-]+$/;

/**
 * Private object storage. Buckets are never public: clients upload with a
 * short-lived signed PUT URL and read with short-lived signed GET URLs.
 *
 * - `local`: files on disk, URLs are HMAC-signed API routes (development/test only).
 * - `s3`: any S3-compatible service, presigned URLs.
 */
@Injectable()
export class StorageService {
  private readonly s3: S3Client | null;
  private readonly root: string;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {
    this.root = path.resolve(env.STORAGE_LOCAL_DIR);
    if (env.STORAGE_DRIVER === 's3') {
      if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
        throw new Error(
          'STORAGE_DRIVER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY',
        );
      }
      this.s3 = new S3Client({
        region: env.S3_REGION,
        endpoint: env.S3_ENDPOINT,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
        credentials: {
          accessKeyId: env.S3_ACCESS_KEY_ID,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY,
        },
      });
    } else {
      if (env.APP_ENV !== 'development' && env.APP_ENV !== 'test') {
        throw new Error('STORAGE_DRIVER=local is only allowed in development/test');
      }
      this.s3 = null;
    }
  }

  get driver(): 'local' | 's3' {
    return this.s3 ? 's3' : 'local';
  }

  async signUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    ttlSeconds: number,
  ): Promise<SignedUpload> {
    this.assertKey(key);
    if (this.s3) {
      const url = await getSignedUrl(
        this.s3,
        new PutObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key, ContentType: contentType }),
        { expiresIn: ttlSeconds },
      );
      return { url, headers: { 'content-type': contentType } };
    }
    const token = this.signGrant({
      k: key,
      op: 'put',
      e: this.expiry(ttlSeconds),
      ct: contentType,
      sz: maxBytes,
    });
    return {
      url: `${this.env.API_PUBLIC_URL}/v1/media/upload/${token}`,
      headers: { 'content-type': contentType },
    };
  }

  async signDownload(key: string, ttlSeconds = this.env.MEDIA_URL_TTL_SECONDS): Promise<string> {
    this.assertKey(key);
    if (this.s3) {
      return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }), {
        expiresIn: ttlSeconds,
      });
    }
    // Round expiry so repeated requests produce cacheable, identical URLs.
    const e = Math.ceil((Date.now() / 1000 + ttlSeconds) / 300) * 300;
    return `${this.env.API_PUBLIC_URL}/v1/media/files/${this.signGrant({ k: key, op: 'get', e })}`;
  }

  async get(key: string): Promise<Buffer> {
    this.assertKey(key);
    if (this.s3) {
      const res = await this.s3.send(
        new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }),
      );
      if (!res.Body)
        throw Errors.forbidden('UPLOAD_MISSING', 'The upload was not found. Please try again.');
      return Buffer.from(await res.Body.transformToByteArray());
    }
    try {
      return await readFile(this.localPath(key));
    } catch {
      throw Errors.forbidden('UPLOAD_MISSING', 'The upload was not found. Please try again.');
    }
  }

  async size(key: string): Promise<number | null> {
    this.assertKey(key);
    try {
      if (this.s3) {
        const head = await this.s3.send(
          new HeadObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }),
        );
        return head.ContentLength ?? null;
      }
      return (await stat(this.localPath(key))).size;
    } catch {
      return null;
    }
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.assertKey(key);
    if (this.s3) {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.env.S3_BUCKET,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
      return;
    }
    const file = this.localPath(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  }

  async delete(keys: string[]): Promise<void> {
    const valid = keys.filter((k) => KEY_PATTERN.test(k));
    if (valid.length === 0) return;
    if (this.s3) {
      for (let i = 0; i < valid.length; i += 1000) {
        await this.s3.send(
          new DeleteObjectsCommand({
            Bucket: this.env.S3_BUCKET,
            Delete: { Objects: valid.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
          }),
        );
      }
      return;
    }
    await Promise.all(valid.map((k) => rm(this.localPath(k), { force: true })));
  }

  /* ---------------------------- local driver ---------------------------- */

  /** Verifies a local signed URL token; returns its grant or null. */
  verifyGrant(token: string, op: 'put' | 'get'): LocalGrant | null {
    if (this.s3) return null;
    const [body, sig] = token.split('.');
    if (!body || !sig || !/^[a-f0-9]{64}$/.test(sig)) return null;
    if (!safeEqualHex(sig, this.mac(body))) return null;
    try {
      const grant = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as LocalGrant;
      if (grant.op !== op || grant.e < Date.now() / 1000 || !KEY_PATTERN.test(grant.k)) return null;
      return grant;
    } catch {
      return null;
    }
  }

  async writeLocal(grant: LocalGrant, body: Buffer): Promise<void> {
    const file = this.localPath(grant.k);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  }

  async readLocal(grant: LocalGrant): Promise<Buffer | null> {
    try {
      return await readFile(this.localPath(grant.k));
    } catch {
      return null;
    }
  }

  private signGrant(grant: LocalGrant): string {
    const body = Buffer.from(JSON.stringify(grant)).toString('base64url');
    return `${body}.${this.mac(body)}`;
  }

  private mac(body: string): string {
    return hmacHex(this.env.AUTH_HASH_PEPPER, `media-url:${body}`);
  }

  private expiry(ttlSeconds: number): number {
    return Math.floor(Date.now() / 1000) + ttlSeconds;
  }

  private localPath(key: string): string {
    const file = path.resolve(this.root, key);
    if (!file.startsWith(this.root + path.sep)) throw new Error('invalid storage key');
    return file;
  }

  private assertKey(key: string) {
    if (!KEY_PATTERN.test(key) || key.includes('..')) throw new Error('invalid storage key');
  }
}
