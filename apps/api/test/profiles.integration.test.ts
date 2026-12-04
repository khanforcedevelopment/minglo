/**
 * Profile, media and verification integration tests (real Postgres + Redis,
 * local storage driver in a temp directory). Skipped without DATABASE_URL.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VerificationService } from '../src/profiles/verification.service';
import { type Harness, createHarness } from './harness';

const adminUrl = process.env.DATABASE_URL;

async function jpeg(color: string, width = 900, height = 1200, withGps = false): Promise<Buffer> {
  const img = sharp({ create: { width, height, channels: 3, background: color } }).jpeg();
  return withGps
    ? img
        .withExif({
          IFD0: { Artist: 'Secret Person' },
          IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '31/1 31/1 0/1' },
        })
        .toBuffer()
    : img.toBuffer();
}

/** Minimal MP4: ftyp + moov(mvhd + udta with a location atom) + mdat. */
function mp4(seconds: number): Buffer {
  const box = (type: string, ...children: Buffer[]) => {
    const body = Buffer.concat(children);
    const header = Buffer.alloc(8);
    header.writeUInt32BE(body.length + 8, 0);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, body]);
  };
  const ftyp = box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2mp41', 'latin1'));
  const mvhdBody = Buffer.alloc(100);
  mvhdBody.writeUInt32BE(1000, 12); // timescale
  mvhdBody.writeUInt32BE(seconds * 1000, 16); // duration
  const location = box('\xa9xyz', Buffer.from('+31.5204+074.3587/', 'latin1'));
  const moov = box('moov', box('mvhd', mvhdBody), box('udta', location));
  return Buffer.concat([ftyp, moov, box('mdat', Buffer.alloc(64, 1))]);
}

describe.skipIf(!adminUrl)('profiles (integration)', () => {
  let h: Harness;

  const upload = async (
    token: string,
    file: Buffer,
    kind: 'photo' | 'video' | 'selfie' = 'photo',
    contentType = 'image/jpeg',
  ): Promise<string> => {
    const ticket = await h.call('POST', '/v1/media/uploads', {
      token,
      body: { kind, contentType, byteSize: file.length },
    });
    expect(ticket.status, JSON.stringify(ticket.body)).toBe(201);
    const put = await h.call('PUT', ticket.body.uploadUrl, { raw: file, contentType });
    expect(put.status).toBe(204);
    return ticket.body.uploadId as string;
  };

  const addPhoto = async (token: string, file: Buffer, crop?: object) => {
    const uploadId = await upload(token, file);
    return h.call('POST', '/v1/profiles/me/photos', {
      token,
      body: { uploadId, ...(crop ? { crop } : {}) },
    });
  };

  const approveAll = async (userId: string) => {
    await h.pool.query(
      `UPDATE profile_photos SET moderation_status = 'approved' WHERE user_id = $1`,
      [userId],
    );
    await h.pool.query(
      `UPDATE profile_videos SET moderation_status = 'approved' WHERE user_id = $1`,
      [userId],
    );
  };

  beforeAll(async () => {
    h = await createHarness('profiles');
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it('edits the profile, tracks completion and blocks contact details', async () => {
    const { token } = await h.register();
    const before = await h.call('GET', '/v1/profiles/me', { token });
    expect(before.status).toBe(200);
    expect(before.body.completionPercent).toBe(0);
    expect(before.body.missing).toContain('photos');
    expect(before.body.age).toBeGreaterThanOrEqual(18);

    const updated = await h.call('PATCH', '/v1/profiles/me', {
      token,
      body: {
        bio: 'Weekend hiker, weekday coder, full-time chai enthusiast.',
        pronouns: 'she/her',
        occupation: 'Engineer',
        heightCm: 165,
        languages: ['en', 'ur', 'en'],
        interests: ['hiking', 'coffee', 'travel'],
        hobbies: ['Chess', 'chess', 'Baking'],
        relationshipGoal: 'long_term',
        city: 'Lahore',
      },
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body).toMatchObject({
      pronouns: 'she/her',
      languages: ['en', 'ur'],
      hobbies: ['Chess', 'Baking'],
      interests: ['coffee', 'hiking', 'travel'],
    });
    expect(updated.body.completionPercent).toBe(45);

    const contact = await h.call('PATCH', '/v1/profiles/me', {
      token,
      body: { bio: 'text me on whatsapp: 0300 1234567' },
    });
    expect(contact.status).toBe(422);
    expect(contact.body.error.code).toBe('CONTACT_INFO_NOT_ALLOWED');

    const dob = await h.call('PATCH', '/v1/profiles/me', {
      token,
      body: { dateOfBirth: '1980-01-01' },
    });
    expect(dob.status).toBe(400);
    const badInterest = await h.call('PATCH', '/v1/profiles/me', {
      token,
      body: { interests: ['not_real'] },
    });
    expect(badInterest.status).toBe(400);

    const prompts = await h.call('PUT', '/v1/profiles/me/prompts', {
      token,
      body: {
        answers: [{ prompt: 'perfect_weekend', answer: 'Hiking at Margalla, then biryani.' }],
      },
    });
    expect(prompts.status).toBe(200);
    expect(prompts.body.prompts).toEqual([
      { prompt: 'perfect_weekend', answer: 'Hiking at Margalla, then biryani.' },
    ]);

    const options = await h.call('GET', '/v1/profiles/options', { token });
    expect(options.body.prompts).toContain('green_flag');
    expect(options.body.languages).toContain('ur');
  });

  it('uploads, crops and strips metadata from photos; others only see approved photos', async () => {
    const owner = await h.register();
    const viewer = await h.register();
    const added = await addPhoto(owner.token, await jpeg('#c0392b', 1200, 1600, true), {
      x: 0.1,
      y: 0.1,
      width: 0.8,
      height: 0.6,
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body).toMatchObject({
      position: 0,
      width: 960,
      height: 960,
      moderationStatus: 'pending',
    });

    // The stored file is a clean JPEG: no EXIF, so no GPS or personal details.
    const files = await readdir(path.join(h.storageDir, 'photos', owner.userId));
    expect(files).toHaveLength(2);
    const stored = await readFile(path.join(h.storageDir, 'photos', owner.userId, files[0]!));
    const meta = await sharp(stored).metadata();
    expect(meta.exif).toBeUndefined();
    expect(stored.toString('latin1')).not.toContain('Secret Person');
    // The raw upload was removed after processing.
    expect(await readdir(path.join(h.storageDir, 'incoming', owner.userId))).toEqual([]);

    // Pending photos are invisible to others.
    let seen = await h.call('GET', `/v1/profiles/${owner.userId}`, { token: viewer.token });
    expect(seen.status).toBe(200);
    expect(seen.body.photos).toEqual([]);

    await approveAll(owner.userId);
    seen = await h.call('GET', `/v1/profiles/${owner.userId}`, { token: viewer.token });
    expect(seen.body.photos).toHaveLength(1);
    expect(seen.body.photos[0].moderationStatus).toBeUndefined();

    const image = await h.call('GET', seen.body.photos[0].url);
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    const tampered = await h.call(
      'GET',
      seen.body.photos[0].url.replace(/.$/, (c: string) => (c === 'a' ? 'b' : 'a')),
    );
    expect(tampered.status).toBe(404);
  });

  it('rejects bad uploads, enforces nine photos, reorders and deletes', async () => {
    const { token, userId } = await h.register();

    const wrongType = await h.call('POST', '/v1/media/uploads', {
      token,
      body: { kind: 'photo', contentType: 'video/mp4', byteSize: 100 },
    });
    expect(wrongType.status).toBe(400);
    const tooBig = await h.call('POST', '/v1/media/uploads', {
      token,
      body: { kind: 'photo', contentType: 'image/jpeg', byteSize: 20 * 1024 * 1024 },
    });
    expect(tooBig.status).toBe(400);

    const ticket = await h.call('POST', '/v1/media/uploads', {
      token,
      body: { kind: 'photo', contentType: 'image/jpeg', byteSize: 10 },
    });
    const oversized = await h.call('PUT', ticket.body.uploadUrl, {
      raw: Buffer.alloc(50, 1),
      contentType: 'image/jpeg',
    });
    expect(oversized.status).toBe(413);

    const notImage = await addPhoto(token, Buffer.from('%PDF-1.7 definitely not a photo'));
    expect(notImage.status).toBe(422);
    expect(notImage.body.error.code).toBe('INVALID_IMAGE');
    const tiny = await addPhoto(token, await jpeg('#111111', 200, 200));
    expect(tiny.status).toBe(422);

    const colors = [
      '#e74c3c',
      '#e67e22',
      '#f1c40f',
      '#2ecc71',
      '#1abc9c',
      '#3498db',
      '#9b59b6',
      '#34495e',
      '#7f8c8d',
    ];
    const ids: string[] = [];
    for (const c of colors) {
      const res = await addPhoto(token, await jpeg(c, 400, 500));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      ids.push(res.body.id);
    }
    const tenth = await addPhoto(token, await jpeg('#000000', 400, 500));
    expect(tenth.status).toBe(409);
    expect(tenth.body.error.code).toBe('PHOTO_LIMIT');

    const reversed = [...ids].reverse();
    const reordered = await h.call('PUT', '/v1/profiles/me/photos/order', {
      token,
      body: { photoIds: reversed },
    });
    expect(reordered.status).toBe(200);
    expect(reordered.body.photos.map((p: { id: string }) => p.id)).toEqual(reversed);
    const partial = await h.call('PUT', '/v1/profiles/me/photos/order', {
      token,
      body: { photoIds: ids.slice(1) },
    });
    expect(partial.status).toBe(400);

    const del = await h.call('DELETE', `/v1/profiles/me/photos/${reversed[0]}`, { token });
    expect(del.status).toBe(204);
    const me = await h.call('GET', '/v1/profiles/me', { token });
    expect(me.body.photos.map((p: { position: number }) => p.position)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(me.body.photos[0].id).toBe(reversed[1]);

    const dupe = await addPhoto(token, await jpeg(colors[1]!, 400, 500));
    expect(dupe.status).toBe(409);
    expect(dupe.body.error.code).toBe('DUPLICATE_PHOTO');
    expect(
      (await h.pool.query('SELECT 1 FROM profile_photos WHERE user_id = $1', [userId])).rowCount,
    ).toBe(8);
  });

  it('applies pause, incognito, hidden online status and coarse distance', async () => {
    const a = await h.register();
    const b = await h.register();
    await h.call('PUT', '/v1/profiles/me/location', {
      token: a.token,
      body: { latitude: 31.520412, longitude: 74.358712, countryCode: 'PK', city: 'Lahore' },
    });
    await h.call('PUT', '/v1/profiles/me/location', {
      token: b.token,
      body: { latitude: 31.4697, longitude: 74.2728, countryCode: 'PK' },
    });

    const view = await h.call('GET', `/v1/profiles/${a.userId}`, { token: b.token });
    expect(view.status).toBe(200);
    expect(view.body.distance).toEqual({ bucketKm: 10, label: '~10 km' });
    expect(view.body.activity).toBe('active_today');
    expect(view.body.city).toBe('Lahore');
    // No exact coordinates or contact details anywhere in the response.
    const text = JSON.stringify(view.body);
    expect(text).not.toContain('31.52');
    expect(text).not.toContain('74.35');
    expect(text).not.toContain(a.email);

    await h.redis.set(`presence:user:${a.userId}`, '1', 'EX', 60);
    expect(
      (await h.call('GET', `/v1/profiles/${a.userId}`, { token: b.token })).body.activity,
    ).toBe('online');

    await h.call('PATCH', '/v1/profiles/me/privacy', {
      token: a.token,
      body: { hideDistance: true, hideOnlineStatus: true },
    });
    const hidden = await h.call('GET', `/v1/profiles/${a.userId}`, { token: b.token });
    expect(hidden.body.distance).toBeNull();
    expect(hidden.body.activity).toBe('hidden');

    const paused = await h.call('PATCH', '/v1/profiles/me/privacy', {
      token: a.token,
      body: { paused: true },
    });
    expect(paused.body).toMatchObject({ paused: true, hideDistance: true });
    expect((await h.call('GET', `/v1/profiles/${a.userId}`, { token: b.token })).status).toBe(404);
    // The owner can still preview it.
    expect((await h.call('GET', '/v1/profiles/me/preview', { token: a.token })).status).toBe(200);

    // Incognito is a Minglo VIP perk (advanced privacy).
    const denied = await h.call('PATCH', '/v1/profiles/me/privacy', {
      token: a.token,
      body: { paused: false, incognito: true },
    });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('PREMIUM_REQUIRED');
    await h.pool.query(
      `INSERT INTO membership_grants (user_id, tier, source) VALUES ($1, 'vip', 'admin')`,
      [a.userId],
    );
    await h.call('PATCH', '/v1/profiles/me/privacy', {
      token: a.token,
      body: { paused: false, incognito: true },
    });
    expect((await h.call('GET', `/v1/profiles/${a.userId}`, { token: b.token })).status).toBe(404);
    await h.call('PATCH', '/v1/profiles/me/privacy', {
      token: a.token,
      body: { incognito: false },
    });
    expect((await h.call('GET', `/v1/profiles/${a.userId}`, { token: b.token })).status).toBe(200);

    expect((await h.call('GET', `/v1/profiles/${a.userId}`)).status).toBe(401);
  });

  it('shares a profile with signed-in members only and can revoke the link', async () => {
    const a = await h.register();
    const b = await h.register();
    const link = await h.call('POST', '/v1/profiles/me/share-link', { token: a.token });
    expect(link.status).toBe(200);
    expect(link.body.url).toContain(`?p=${link.body.code}`);
    const same = await h.call('POST', '/v1/profiles/me/share-link', { token: a.token });
    expect(same.body.code).toBe(link.body.code);

    expect((await h.call('GET', `/v1/profiles/share/${link.body.code}`)).status).toBe(401);
    const opened = await h.call('GET', `/v1/profiles/share/${link.body.code}`, { token: b.token });
    expect(opened.status).toBe(200);
    expect(opened.body.userId).toBe(a.userId);

    await h.call('DELETE', '/v1/profiles/me/share-link', { token: a.token });
    expect(
      (await h.call('GET', `/v1/profiles/share/${link.body.code}`, { token: b.token })).status,
    ).toBe(404);
    const fresh = await h.call('POST', '/v1/profiles/me/share-link', { token: a.token });
    expect(fresh.body.code).not.toBe(link.body.code);
  });

  it('awards the verification badge only after an approved selfie review', async () => {
    const { token, userId } = await h.register();
    const off = await h.call('POST', '/v1/profiles/me/verification/selfie/challenge', { token });
    expect(off.status).toBe(403);
    expect(off.body.error.code).toBe('FEATURE_DISABLED');

    await h.setFlag('verification.selfie', true);
    const noPhoto = await h.call('POST', '/v1/profiles/me/verification/selfie/challenge', {
      token,
    });
    expect(noPhoto.body.error.code).toBe('PHOTO_REQUIRED');

    await addPhoto(token, await jpeg('#16a085'));
    const challenge = await h.call('POST', '/v1/profiles/me/verification/selfie/challenge', {
      token,
    });
    expect(challenge.status).toBe(200);
    expect(typeof challenge.body.pose).toBe('string');

    const selfieId = await upload(token, await jpeg('#d35400', 720, 960, true), 'selfie');
    const submitted = await h.call('POST', '/v1/profiles/me/verification/selfie', {
      token,
      body: { uploadId: selfieId, challengeId: challenge.body.challengeId },
    });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);

    const reuse = await h.call('POST', '/v1/profiles/me/verification/selfie', {
      token,
      body: { uploadId: selfieId, challengeId: challenge.body.challengeId },
    });
    expect(reuse.status).toBe(400);

    let me = await h.call('GET', '/v1/profiles/me', { token });
    expect(me.body.verified).toBe(false);
    expect(me.body.verification).toEqual({ selfie: 'pending', identity: 'unavailable' });

    // The database itself refuses a badge without an approved request.
    const other = await h.register();
    await expect(
      h.pool.query(
        'UPDATE profiles SET is_verified = true, verified_at = now() WHERE user_id = $1',
        [other.userId],
      ),
    ).rejects.toThrow(/approved verification request/);

    const { rows } = await h.pool.query<{ id: string }>(
      `SELECT id FROM verification_requests WHERE user_id = $1 AND status = 'pending'`,
      [userId],
    );
    await h.app.get(VerificationService).decide({ requestId: rows[0]!.id, approved: true });
    me = await h.call('GET', '/v1/profiles/me', { token });
    expect(me.body.verified).toBe(true);
    expect(me.body.verification.selfie).toBe('approved');
    expect(me.body.missing).not.toContain('verification');

    const identity = await h.call('POST', '/v1/profiles/me/verification/identity', { token });
    expect(identity.status).toBe(403);
    await h.setFlag('verification.selfie', false);
  });

  it('accepts a short intro video and removes location metadata', async () => {
    const { token, userId } = await h.register();
    const disabled = await h.call('PUT', '/v1/profiles/me/video', {
      token,
      body: { uploadId: await upload(token, mp4(5), 'video', 'video/mp4') },
    });
    expect(disabled.status).toBe(403);

    await h.setFlag('profile.introVideo', true);
    const tooLong = await h.call('PUT', '/v1/profiles/me/video', {
      token,
      body: { uploadId: await upload(token, mp4(45), 'video', 'video/mp4') },
    });
    expect(tooLong.body.error.code).toBe('VIDEO_TOO_LONG');
    const garbage = await h.call('PUT', '/v1/profiles/me/video', {
      token,
      body: {
        uploadId: await upload(
          token,
          Buffer.from('not a video at all, sorry'),
          'video',
          'video/mp4',
        ),
      },
    });
    expect(garbage.body.error.code).toBe('INVALID_VIDEO');

    const ok = await h.call('PUT', '/v1/profiles/me/video', {
      token,
      body: { uploadId: await upload(token, mp4(5), 'video', 'video/mp4') },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ durationMs: 5000, moderationStatus: 'pending' });
    const [file] = await readdir(path.join(h.storageDir, 'videos', userId));
    const stored = await readFile(path.join(h.storageDir, 'videos', userId, file!));
    expect(stored.toString('latin1')).not.toContain('udta');
    expect(stored.toString('latin1')).toContain('free');
    await h.setFlag('profile.introVideo', false);
  });
});
