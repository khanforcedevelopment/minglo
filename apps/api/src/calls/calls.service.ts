import { randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Pool, withTransaction } from '@minglo/database';
import type {
  Call,
  CallAvailability,
  CallHistoryItem,
  CallJoin,
  CallKind,
  CallPage,
  ConversationPeer,
} from '@minglo/types';
import type {
  CallListQuery,
  EndCallInput,
  ReportMessageInput,
  StartCallInput,
} from '@minglo/validation';
import type { Redis } from 'ioredis';
import { type Queryable, insertOutboxEvent } from '../auth/db';
import { RiskService } from '../auth/risk.service';
import { AppError, Errors } from '../common/app-error';
import { decodeKeyset, encodeKeyset } from '../discover/people';
import { PG_POOL, REDIS } from '../infra/tokens';
import { SafetyService } from '../match/safety.service';
import { CAN_MESSAGE } from '../messaging/sql';
import { FeaturesService } from '../profiles/features.service';
import { ProfileService } from '../profiles/profile.service';
import { RTC_PROVIDER, type RtcProvider } from './rtc';
import { CallsConfigService } from './settings';
import { CALL_COLUMNS, type CallRow, OPEN_STATUSES, callFrames, closeCallIn, toCall } from './sql';

const FLAGS: Record<CallKind, string> = { audio: 'calls.audio', video: 'calls.video' };
const notFound = () => new AppError(404, 'CALL_NOT_FOUND', 'Call not found.');
const UID_MAX = 2 ** 31 - 1;

/**
 * One-to-one calls. Minglo only does signalling (ring, accept, decline, end)
 * and signs short-lived RTC tokens; audio and video go through the provider
 * and are never recorded. Every step re-checks that the two people may still
 * talk, and the callee must accept before any media flows.
 */
@Injectable()
export class CallsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(RTC_PROVIDER) private readonly rtc: RtcProvider,
    private readonly features: FeaturesService,
    private readonly risk: RiskService,
    private readonly config: CallsConfigService,
    private readonly profiles: ProfileService,
    private readonly safety: SafetyService,
  ) {}

  /** What the app may offer this member right now (buttons are hidden when false). */
  async availability(userId: string): Promise<CallAvailability> {
    const [audio, video] = await Promise.all([
      this.features.enabled(FLAGS.audio),
      this.features.enabled(FLAGS.video),
    ]);
    if (!audio && !video) return { audio: false, video: false, reason: 'disabled' };
    if (!this.rtc.available) return { audio: false, video: false, reason: 'provider' };
    if (!(await this.inAllowedRegion([userId]))) {
      return { audio: false, video: false, reason: 'region' };
    }
    return { audio, video, reason: null };
  }

  async start(userId: string, input: StartCallInput): Promise<CallJoin> {
    await this.features.require(FLAGS[input.kind]);
    if (!this.rtc.available) throw Errors.notConfigured('Calling');
    const { rows } = await this.pool.query<{ peer_id: string; can_call: boolean }>(
      `SELECT cm.peer_id, ${CAN_MESSAGE('cm.user_id', 'cm.peer_id')} AS can_call
         FROM conversation_members cm WHERE cm.conversation_id = $1 AND cm.user_id = $2`,
      [input.conversationId, userId],
    );
    const member = rows[0];
    if (!member) throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    if (!member.can_call) {
      throw Errors.forbidden('CANNOT_CALL', 'You can no longer call this person.');
    }
    const peerId = member.peer_id;
    // Both people must be in a country where calling passed compliance review.
    // The error does not say which side failed, so it never reveals the peer's country.
    if (!(await this.inAllowedRegion([userId, peerId]))) {
      throw Errors.forbidden(
        'CALLS_NOT_AVAILABLE_IN_REGION',
        'Calling is not available in your region yet.',
      );
    }
    const config = await this.config.get();
    await this.risk.enforce(`call:day:${userId}`, config.perDay, 86_400, 'CALL_RATE_LIMITED');
    await this.risk.enforce(
      `call:pair:${userId}:${peerId}`,
      config.perHourToSamePerson,
      3600,
      'CALL_RATE_LIMITED',
    );

    const row = await withTransaction(this.pool, async (tx) => {
      // Serialise call setup per person so two calls can never ring at once.
      for (const id of [userId, peerId].sort()) {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`call:${id}`]);
      }
      await this.expireRinging(tx, [userId, peerId], config.ringSeconds);
      const busy = await tx.query<{ caller_id: string; callee_id: string }>(
        `SELECT caller_id, callee_id FROM calls
          WHERE status IN ${OPEN_STATUSES}
            AND (caller_id = ANY($1::uuid[]) OR callee_id = ANY($1::uuid[]))`,
        [[userId, peerId]],
      );
      const mine = busy.rows.some((b) => b.caller_id === userId || b.callee_id === userId);
      if (mine) throw Errors.conflict('ALREADY_IN_CALL', 'Finish your current call first.');
      if (busy.rows.length > 0) throw Errors.conflict('USER_BUSY', 'They are on another call.');
      // Re-check inside the transaction: a block between the check and now wins.
      const ok = await tx.query<{ ok: boolean }>(
        `SELECT ${CAN_MESSAGE('$1::uuid', '$2::uuid')} AS ok`,
        [userId, peerId],
      );
      if (!ok.rows[0]?.ok)
        throw Errors.forbidden('CANNOT_CALL', 'You can no longer call this person.');

      const callerUid = randomInt(1, UID_MAX);
      let calleeUid = randomInt(1, UID_MAX);
      while (calleeUid === callerUid) calleeUid = randomInt(1, UID_MAX);
      const inserted = await tx.query<CallRow>(
        `INSERT INTO calls AS c (conversation_id, caller_id, callee_id, kind, provider, channel, caller_uid, callee_uid)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${CALL_COLUMNS}`,
        [
          input.conversationId,
          userId,
          peerId,
          input.kind,
          this.rtc.name,
          randomBytes(18).toString('base64url'),
          callerUid,
          calleeUid,
        ],
      );
      const call = inserted.rows[0]!;
      await insertOutboxEvent(tx, {
        aggregateType: 'call',
        aggregateId: call.id,
        eventType: 'call.ringing',
        payload: { callId: call.id, callerId: userId, calleeId: peerId, kind: input.kind },
      });
      return call;
    });
    await this.broadcast(row, config.ringSeconds, 'call.incoming');
    return this.join(row, userId, config.ringSeconds);
  }

  async accept(userId: string, callId: string): Promise<CallJoin> {
    const config = await this.config.get();
    const row = await withTransaction(this.pool, async (tx) => {
      const call = await this.lockCall(tx, callId, userId);
      if (call.callee_id !== userId) throw notFound();
      if (call.status !== 'ringing') {
        throw Errors.conflict('CALL_NOT_RINGING', 'This call has already ended.');
      }
      if (Date.now() - call.created_at.getTime() > config.ringSeconds * 1000) {
        const missed = await closeCallIn(tx, callId, 'missed', 'timeout');
        return { expired: missed };
      }
      const ok = await tx.query<{ ok: boolean }>(
        `SELECT ${CAN_MESSAGE('$1::uuid', '$2::uuid')} AS ok`,
        [call.caller_id, call.callee_id],
      );
      if (!ok.rows[0]?.ok) {
        const ended = await closeCallIn(tx, callId, 'cancelled', 'unavailable');
        return { blocked: ended };
      }
      const { rows } = await tx.query<CallRow>(
        `UPDATE calls c SET status = 'accepted', answered_at = now() WHERE c.id = $1
         RETURNING ${CALL_COLUMNS}`,
        [callId],
      );
      return { accepted: rows[0]! };
    });
    if ('expired' in row) {
      if (row.expired) await this.broadcast(row.expired, config.ringSeconds);
      throw new AppError(410, 'CALL_EXPIRED', 'This call is no longer ringing.');
    }
    if ('blocked' in row) {
      if (row.blocked) await this.broadcast(row.blocked, config.ringSeconds);
      throw Errors.forbidden('CANNOT_CALL', 'You can no longer talk to this person.');
    }
    await this.broadcast(row.accepted, config.ringSeconds);
    return this.join(row.accepted, userId, config.ringSeconds);
  }

  /** Callee declines, caller cancels, or either hangs up a live call. */
  async end(userId: string, callId: string, input: EndCallInput): Promise<Call> {
    const config = await this.config.get();
    const row = await withTransaction(this.pool, async (tx) => {
      const call = await this.lockCall(tx, callId, userId);
      if (input.worstQuality !== undefined) {
        await tx.query(
          'UPDATE calls SET worst_quality = greatest(coalesce(worst_quality, 0), $2) WHERE id = $1',
          [callId, input.worstQuality],
        );
      }
      if (call.status === 'ringing') {
        const status = call.callee_id === userId ? 'declined' : 'cancelled';
        return (await closeCallIn(tx, callId, status, input.reason)) ?? call;
      }
      if (call.status === 'accepted') {
        return (await closeCallIn(tx, callId, 'ended', input.reason)) ?? call;
      }
      return call;
    });
    await this.broadcast(row, config.ringSeconds);
    return toCall(row, userId, config.ringSeconds);
  }

  /** A fresh token for a live call (tokens are short-lived). */
  async renewToken(userId: string, callId: string): Promise<CallJoin> {
    const config = await this.config.get();
    const row = await this.callFor(userId, callId);
    if (row.status !== 'accepted' && !(row.status === 'ringing' && row.caller_id === userId)) {
      throw Errors.conflict('CALL_NOT_ACTIVE', 'This call is not active.');
    }
    const ok = await this.pool.query<{ ok: boolean }>(
      `SELECT ${CAN_MESSAGE('$1::uuid', '$2::uuid')} AS ok`,
      [row.caller_id, row.callee_id],
    );
    if (!ok.rows[0]?.ok)
      throw Errors.forbidden('CANNOT_CALL', 'You can no longer talk to this person.');
    return this.join(row, userId, config.ringSeconds);
  }

  async get(userId: string, callId: string): Promise<Call> {
    const config = await this.config.get();
    return toCall(await this.callFor(userId, callId), userId, config.ringSeconds);
  }

  async list(userId: string, q: CallListQuery): Promise<CallPage> {
    const config = await this.config.get();
    const cursor = decodeKeyset(q.cursor);
    const params: unknown[] = [userId, q.limit + 1];
    let where = `(c.caller_id = $1 OR c.callee_id = $1) AND NOT ($1 = ANY(c.hidden_by))`;
    if (q.missed) where += ` AND c.callee_id = $1 AND c.status IN ('missed', 'cancelled')`;
    if (cursor && typeof cursor.k === 'string') {
      params.push(cursor.k, cursor.id);
      where += ` AND (c.created_at, c.id) < ($3::timestamptz, $4::uuid)`;
    }
    const { rows } = await this.pool.query<CallRow>(
      `SELECT ${CALL_COLUMNS} FROM calls c WHERE ${where}
        ORDER BY c.created_at DESC, c.id DESC LIMIT $2`,
      params,
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    const items = await this.withPeers(
      userId,
      page.map((r) => toCall(r, userId, config.ringSeconds)),
    );
    return {
      items,
      nextCursor:
        rows.length > q.limit && last
          ? encodeKeyset({ k: last.created_at.toISOString(), id: last.id })
          : null,
    };
  }

  /** Removes a finished call from your history only. */
  async hide(userId: string, callId: string): Promise<void> {
    const row = await this.callFor(userId, callId);
    if (row.status === 'ringing' || row.status === 'accepted') {
      throw Errors.conflict('CALL_NOT_FINISHED', 'End the call first.');
    }
    await this.pool.query(
      `UPDATE calls SET hidden_by = array_append(hidden_by, $2::uuid)
        WHERE id = $1 AND NOT ($2::uuid = ANY(hidden_by))`,
      [callId, userId],
    );
  }

  async report(userId: string, callId: string, input: ReportMessageInput) {
    const row = await this.callFor(userId, callId);
    const peerId = row.caller_id === userId ? row.callee_id : row.caller_id;
    await this.risk.enforce(`report:${userId}`, 20, 86_400, 'REPORT_RATE_LIMITED');
    let reportId: string;
    try {
      const { rows } = await this.pool.query<{ id: string }>(
        `INSERT INTO user_reports (reporter_id, reported_id, reason, details, context, call_id)
         VALUES ($1, $2, $3, $4, 'call', $5) RETURNING id`,
        [userId, peerId, input.reason, input.details || null, callId],
      );
      reportId = rows[0]!.id;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw Errors.conflict('ALREADY_REPORTED', 'You already reported this call.');
      }
      throw err;
    }
    // Blocking also ends the call if it is still live.
    if (input.alsoBlock) await this.safety.block(userId, peerId);
    return { reportId };
  }

  /* -------------------------------- helpers -------------------------------- */

  private join(row: CallRow, viewer: string, ringSeconds: number): CallJoin {
    const uid = row.caller_id === viewer ? row.caller_uid : row.callee_uid;
    const peerUid = row.caller_id === viewer ? row.callee_uid : row.caller_uid;
    const creds = this.rtc.issue(row.channel, uid);
    return {
      call: toCall(row, viewer, ringSeconds),
      rtc: {
        provider: 'agora',
        appId: creds.appId,
        channel: row.channel,
        uid,
        peerUid,
        token: creds.token,
        expiresAt: creds.expiresAt.toISOString(),
      },
    };
  }

  private async callFor(userId: string, callId: string): Promise<CallRow> {
    const { rows } = await this.pool.query<CallRow>(
      `SELECT ${CALL_COLUMNS} FROM calls c WHERE c.id = $1 AND (c.caller_id = $2 OR c.callee_id = $2)`,
      [callId, userId],
    );
    if (!rows[0]) throw notFound();
    return rows[0];
  }

  private async lockCall(tx: Queryable, callId: string, userId: string): Promise<CallRow> {
    const { rows } = await tx.query<CallRow>(
      `SELECT ${CALL_COLUMNS} FROM calls c
        WHERE c.id = $1 AND (c.caller_id = $2 OR c.callee_id = $2) FOR UPDATE`,
      [callId, userId],
    );
    if (!rows[0]) throw notFound();
    return rows[0];
  }

  /** Ringing calls past their time become missed (the worker also sweeps these). */
  private async expireRinging(tx: Queryable, users: string[], ringSeconds: number) {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM calls
        WHERE status = 'ringing' AND created_at < now() - make_interval(secs => $2)
          AND (caller_id = ANY($1::uuid[]) OR callee_id = ANY($1::uuid[]))
        FOR UPDATE`,
      [users, ringSeconds],
    );
    for (const r of rows) await closeCallIn(tx, r.id, 'missed', 'timeout');
  }

  private async inAllowedRegion(userIds: string[]): Promise<boolean> {
    const { allowedCountries } = await this.config.get();
    if (allowedCountries.length === 0) return false;
    // Profile country and the most recent device country (from sign-in) must both be allowed.
    const { rows } = await this.pool.query<{ user_id: string; countries: string[] }>(
      `SELECT u.id AS user_id,
              array_remove(ARRAY[p.country_code::text,
                (SELECT d.last_country::text FROM user_devices d
                  WHERE d.user_id = u.id AND d.last_country IS NOT NULL
                  ORDER BY d.last_seen_at DESC LIMIT 1)], NULL) AS countries
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id
        WHERE u.id = ANY($1::uuid[])`,
      [userIds],
    );
    if (rows.length !== userIds.length) return false;
    return rows.every(
      (r) => r.countries.length > 0 && r.countries.every((c) => allowedCountries.includes(c)),
    );
  }

  private async broadcast(row: CallRow, ringSeconds: number, type?: 'call.incoming') {
    try {
      for (const f of callFrames(row, ringSeconds, type)) {
        await this.redis.publish(f.channel, f.frame);
      }
    } catch {
      // Best effort: apps also read the call over HTTP and the push channel.
    }
  }

  private async withPeers(viewerId: string, calls: Call[]): Promise<CallHistoryItem[]> {
    if (calls.length === 0) return [];
    const ids = [...new Set(calls.map((c) => c.peerId))];
    const [visible, names] = await Promise.all([
      this.profiles.getManyPublic(viewerId, ids),
      this.pool.query<{ user_id: string; display_name: string | null }>(
        'SELECT user_id, display_name FROM profiles WHERE user_id = ANY($1::uuid[])',
        [ids],
      ),
    ]);
    const profileMap = new Map(visible.map((p) => [p.userId, p]));
    const nameMap = new Map(names.rows.map((n) => [n.user_id, n.display_name]));
    return calls.map((c) => {
      const p = profileMap.get(c.peerId);
      const peer: ConversationPeer = p
        ? {
            userId: p.userId,
            displayName: p.displayName,
            verified: p.verified,
            photoUrl: p.photos[0]?.thumbUrl ?? null,
            activity: p.activity,
            available: true,
          }
        : {
            userId: c.peerId,
            displayName: nameMap.get(c.peerId) ?? 'Minglo member',
            verified: false,
            photoUrl: null,
            activity: null,
            available: false,
          };
      return { ...c, peer };
    });
  }
}
