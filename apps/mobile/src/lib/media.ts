import { api } from './api';

export type UploadKind = 'photo' | 'video' | 'selfie' | 'voice';

/**
 * Uploads a local file (camera/library URI) to private storage through a
 * short-lived signed URL and returns the upload id for the next API call.
 */
export async function uploadLocalFile(
  kind: UploadKind,
  uri: string,
  contentType:
    'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/quicktime' | 'audio/mp4',
): Promise<string> {
  const file = await fetch(uri);
  const blob = await file.blob();
  const ticket = await api.profiles.createUpload({ kind, contentType, byteSize: blob.size });
  const put = await fetch(ticket.uploadUrl, { method: 'PUT', headers: ticket.headers, body: blob });
  if (!put.ok) throw new Error(`Upload failed (${put.status})`);
  return ticket.uploadId;
}

/** Normalises picker MIME types to the ones the API accepts. */
export function imageContentType(mime?: string | null): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (mime === 'image/png') return 'image/png';
  if (mime === 'image/webp') return 'image/webp';
  return 'image/jpeg';
}
