import { rm } from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectsCommand, S3Client } from '@aws-sdk/client-s3';
import type { WorkerEnv } from '@minglo/config';

export interface StorageDeleter {
  delete(keys: string[]): Promise<void>;
}

const KEY_PATTERN = /^[a-z]+\/[A-Za-z0-9/_.-]+$/;

/** Delete-only access to media storage (same drivers as the API). */
export function createStorageDeleter(env: WorkerEnv): StorageDeleter {
  if (env.STORAGE_DRIVER === 's3') {
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new Error(
        'STORAGE_DRIVER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY',
      );
    }
    const client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    });
    return {
      async delete(keys) {
        const valid = keys.filter((k) => KEY_PATTERN.test(k) && !k.includes('..'));
        for (let i = 0; i < valid.length; i += 1000) {
          const res = await client.send(
            new DeleteObjectsCommand({
              Bucket: env.S3_BUCKET,
              Delete: { Objects: valid.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
            }),
          );
          if (res.Errors?.length)
            throw new Error(`storage delete failed for ${res.Errors.length} objects`);
        }
      },
    };
  }
  const root = path.resolve(env.STORAGE_LOCAL_DIR);
  return {
    async delete(keys) {
      for (const key of keys) {
        if (!KEY_PATTERN.test(key) || key.includes('..')) continue;
        const file = path.resolve(root, key);
        if (file.startsWith(root + path.sep)) await rm(file, { force: true });
      }
    },
  };
}
