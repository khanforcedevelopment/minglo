import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Pool, type PoolClient, withTransaction } from '@minglo/database';
import { containsContactInfo } from '@minglo/security';
import type {
  CommentPage,
  Post,
  PostAuthor,
  PostComment,
  PostMedia,
  PostPage,
  PostVisibility,
  ReactionKind,
} from '@minglo/types';
import {
  type CommentInput,
  type CreatePostInput,
  type ReportPostInput,
  type SharePostInput,
  type UpdatePostInput,
  extractHashtags,
} from '@minglo/validation';
import { type Queryable, insertOutboxEvent } from '../auth/db';
import { RiskService } from '../auth/risk.service';
import { AppError, Errors } from '../common/app-error';
import { decodeKeyset, encodeKeyset } from '../discover/people';
import { PG_POOL } from '../infra/tokens';
import { FeaturesService } from '../profiles/features.service';
import { processImage } from '../profiles/image';
import { MediaService } from '../profiles/media.service';
import { inspectAndSanitizeMp4 } from '../profiles/mp4';
import { ProfileService } from '../profiles/profile.service';
import { StorageService } from '../profiles/storage.service';
import { RewardsService } from './rewards.service';
import { SocialSettingsService } from './settings';
import { POST_JOINS, VISIBLE_POST, decodeIdCursor, encodeIdCursor } from './sql';

const MAX_VIDEO_MS = 60_000;

interface PostRow {
  id: string;
  author_id: string;
  kind: Post['kind'];
  body: string | null;
  visibility: PostVisibility;
  shared_post_id: string | null;
  moderation_status: 'pending' | 'approved' | 'rejected';
  reaction_count: number;
  comment_count: number;
  share_count: number;
  created_at: Date;
  edited_at: Date | null;
  community: string | null;
  display_name: string;
  is_verified: boolean;
  author_thumb: string | null;
  my_reaction: ReactionKind | null;
  saved: boolean;
  hashtags: string[];
  mentions: { userId: string; displayName: string }[];
  media: {
    id: string;
    kind: 'photo' | 'video';
    object_key: string;
    thumb_key: string | null;
    width: number | null;
    height: number | null;
    duration_ms: number | null;
    moderation_status: 'pending' | 'approved' | 'rejected';
  }[];
}

interface StoredMedia {
  id: string;
  kind: 'photo' | 'video';
  objectKey: string;
  thumbKey: string | null;
  contentType: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

const notFound = () => new AppError(404, 'POST_NOT_FOUND', 'This post is not available.');

/**
 * Posts: create (text, photos, a short video), edit, delete, share, react,
 * comment, save and report. Visibility (public, followers, friends, only me),
 * blocks, incognito and moderation are applied on every read.
 */
@Injectable()
export class PostsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly features: FeaturesService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly profiles: ProfileService,
    private readonly risk: RiskService,
    private readonly settings: SocialSettingsService,
    private readonly rewards: RewardsService,
  ) {}

  /* --------------------------------- create -------------------------------- */

  async create(userId: string, input: CreatePostInput): Promise<Post> {
    await this.features.require('social.feed');
    const config = await this.settings.get();
    await this.risk.enforce(`post:${userId}`, config.postsPerHour, 3600, 'POST_RATE_LIMITED');
    this.assertClean(input.body);

    const communityId = input.community
      ? await this.memberCommunity(userId, input.community)
      : null;
    const mentions = await this.visibleMentions(userId, input.mentions);
    const stored = await this.storeMedia(userId, input.mediaUploadIds);
    const kind: Post['kind'] =
      stored.length === 0 ? 'text' : stored[0]!.kind === 'video' ? 'video' : 'photo';

    try {
      const postId = await withTransaction(this.pool, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO posts (author_id, kind, body, visibility, community_id, moderation_status)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [
            userId,
            kind,
            input.body || null,
            input.visibility,
            communityId,
            stored.length > 0 ? 'pending' : 'approved',
          ],
        );
        const id = rows[0]!.id;
        for (const [position, m] of stored.entries()) {
          await tx.query(
            `INSERT INTO post_media (id, post_id, kind, position, object_key, thumb_key, content_type,
                                     width, height, duration_ms)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              m.id,
              id,
              m.kind,
              position,
              m.objectKey,
              m.thumbKey,
              m.contentType,
              m.width,
              m.height,
              m.durationMs,
            ],
          );
          await insertOutboxEvent(tx, {
            aggregateType: 'post_media',
            aggregateId: m.id,
            eventType: 'media.moderation.requested',
            payload: { mediaType: 'post_media', id: m.id, userId, postId: id },
          });
        }
        await this.attachHashtags(tx, id, input.body);
        for (const m of mentions) {
          await tx.query('INSERT INTO post_mentions (post_id, user_id) VALUES ($1, $2)', [id, m]);
        }
        await insertOutboxEvent(tx, {
          aggregateType: 'post',
          aggregateId: id,
          eventType: 'post.created',
          payload: { postId: id, authorId: userId, mentions },
        });
        await this.rewards.award(tx, userId, 'first_post');
        return id;
      });
      return this.getOne(userId, postId);
    } catch (err) {
      await this.storage.delete(
        stored.flatMap((m) => [m.objectKey, ...(m.thumbKey ? [m.thumbKey] : [])]),
      );
      throw err;
    }
  }

  async update(userId: string, postId: string, input: UpdatePostInput): Promise<Post> {
    await this.features.require('social.feed');
    this.assertClean(input.body);
    await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ kind: Post['kind']; body: string | null }>(
        `SELECT kind, body FROM posts WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [postId, userId],
      );
      const post = rows[0];
      if (!post) throw notFound();
      const body = input.body === undefined ? post.body : input.body || null;
      if (post.kind === 'text' && !body) throw Errors.validation({ body: 'Write something' });
      await tx.query(
        `UPDATE posts SET body = $2, visibility = coalesce($3, visibility), edited_at = now() WHERE id = $1`,
        [postId, body, input.visibility ?? null],
      );
      if (input.body !== undefined) {
        await this.detachHashtags(tx, postId);
        await this.attachHashtags(tx, postId, body);
      }
    });
    return this.getOne(userId, postId);
  }

  async remove(userId: string, postId: string): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ shared_post_id: string | null }>(
        `UPDATE posts SET deleted_at = now() WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL
         RETURNING shared_post_id`,
        [postId, userId],
      );
      if (!rows[0]) throw notFound();
      await this.detachHashtags(tx, postId);
      await tx.query('DELETE FROM feed_items WHERE post_id = $1', [postId]);
      await tx.query('DELETE FROM saved_posts WHERE post_id = $1', [postId]);
      // Media files are removed by the worker.
      await tx.query(
        `INSERT INTO storage_deletions (object_key)
         SELECT k FROM post_media m, LATERAL unnest(ARRAY[m.object_key, m.thumb_key]) k
          WHERE m.post_id = $1 AND k IS NOT NULL`,
        [postId],
      );
      await tx.query('DELETE FROM post_media WHERE post_id = $1', [postId]);
      if (rows[0].shared_post_id) {
        await tx.query(
          'UPDATE posts SET share_count = greatest(share_count - 1, 0) WHERE id = $1',
          [rows[0].shared_post_id],
        );
      }
    });
  }

  async share(userId: string, postId: string, input: SharePostInput): Promise<Post> {
    await this.features.require('social.feed');
    const config = await this.settings.get();
    await this.risk.enforce(`post:${userId}`, config.postsPerHour, 3600, 'POST_RATE_LIMITED');
    this.assertClean(input.body);
    const id = await withTransaction(this.pool, async (tx) => {
      const target = await this.visibleRow(tx, userId, postId);
      // Sharing a share shares the original.
      const originalId = target.kind === 'share' ? target.shared_post_id : target.id;
      if (!originalId) throw notFound();
      const original = await this.visibleRow(tx, userId, originalId);
      if (original.visibility !== 'public' || original.author_id === userId) {
        throw Errors.forbidden('NOT_SHAREABLE', 'Only other people’s public posts can be shared.');
      }
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO posts (author_id, kind, body, visibility, shared_post_id)
         VALUES ($1, 'share', $2, $3, $4) RETURNING id`,
        [userId, input.body || null, input.visibility, originalId],
      );
      const newId = rows[0]!.id;
      await tx.query('UPDATE posts SET share_count = share_count + 1 WHERE id = $1', [originalId]);
      await this.attachHashtags(tx, newId, input.body);
      await insertOutboxEvent(tx, {
        aggregateType: 'post',
        aggregateId: newId,
        eventType: 'post.created',
        payload: { postId: newId, authorId: userId, sharedPostId: originalId, mentions: [] },
      });
      return newId;
    });
    return this.getOne(userId, id);
  }

  /* ---------------------------- reactions and saves ------------------------ */

  async react(userId: string, postId: string, reaction: ReactionKind): Promise<Post> {
    await this.features.require('social.feed');
    await withTransaction(this.pool, async (tx) => {
      const post = await this.visibleRow(tx, userId, postId);
      const { rows } = await tx.query<{ inserted: boolean }>(
        `INSERT INTO post_reactions (post_id, user_id, reaction) VALUES ($1, $2, $3)
         ON CONFLICT (post_id, user_id) DO UPDATE SET reaction = EXCLUDED.reaction
         RETURNING (xmax = 0) AS inserted`,
        [postId, userId, reaction],
      );
      if (rows[0]?.inserted) {
        const { rows: c } = await tx.query<{ reaction_count: number }>(
          'UPDATE posts SET reaction_count = reaction_count + 1 WHERE id = $1 RETURNING reaction_count',
          [postId],
        );
        if ((c[0]?.reaction_count ?? 0) >= 10 && post.author_id !== userId) {
          await this.rewards.award(tx, post.author_id, 'ten_reactions');
        }
      }
    });
    return this.getOne(userId, postId);
  }

  async unreact(userId: string, postId: string): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      const { rowCount } = await tx.query(
        'DELETE FROM post_reactions WHERE post_id = $1 AND user_id = $2',
        [postId, userId],
      );
      if (rowCount) {
        await tx.query(
          'UPDATE posts SET reaction_count = greatest(reaction_count - 1, 0) WHERE id = $1',
          [postId],
        );
      }
    });
  }

  async save(userId: string, postId: string): Promise<void> {
    await this.features.require('social.feed');
    await this.visibleRow(this.pool, userId, postId);
    await this.pool.query(
      'INSERT INTO saved_posts (user_id, post_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [userId, postId],
    );
  }

  async unsave(userId: string, postId: string): Promise<void> {
    await this.pool.query('DELETE FROM saved_posts WHERE user_id = $1 AND post_id = $2', [
      userId,
      postId,
    ]);
  }

  async saved(userId: string, query: { cursor?: string; limit: number }): Promise<PostPage> {
    await this.features.require('social.feed');
    const cursor = decodeKeyset(query.cursor);
    if (cursor && (typeof cursor.k !== 'string' || cursor.s !== 'saved')) {
      throw Errors.validation({ cursor: 'Invalid cursor' });
    }
    const { rows } = await this.pool.query<{ post_id: string; created_at: Date }>(
      `SELECT post_id, created_at FROM saved_posts
        WHERE user_id = $1 AND ($2::timestamptz IS NULL OR (created_at, post_id) < ($2::timestamptz, $3::uuid))
        ORDER BY created_at DESC, post_id DESC LIMIT $4`,
      [userId, cursor?.k ?? null, cursor?.id ?? null, query.limit + 1],
    );
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: await this.hydrate(
        userId,
        page.map((r) => r.post_id),
      ),
      nextCursor:
        rows.length > query.limit && last
          ? encodeKeyset({ k: last.created_at.toISOString(), id: last.post_id, s: 'saved' })
          : null,
    };
  }

  /* -------------------------------- comments ------------------------------- */

  async comments(
    userId: string,
    postId: string,
    query: { cursor?: string; limit: number },
  ): Promise<CommentPage> {
    await this.features.require('social.feed');
    await this.visibleRow(this.pool, userId, postId);
    const after = decodeIdCursor(query.cursor);
    if (after === 'invalid') throw Errors.validation({ cursor: 'Invalid cursor' });
    const rows = await this.commentRows(userId, postId, after, query.limit + 1, null);
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: page,
      nextCursor: rows.length > query.limit && last ? encodeIdCursor(last.id) : null,
    };
  }

  private async commentRows(
    userId: string,
    postId: string,
    after: string | null,
    limit: number,
    onlyId: string | null,
  ): Promise<PostComment[]> {
    const { rows } = await this.pool.query<{
      id: string;
      parent_id: string | null;
      author_id: string;
      body: string;
      created_at: Date;
      display_name: string;
      is_verified: boolean;
      thumb_key: string | null;
    }>(
      `SELECT c.id, c.parent_id, c.author_id, c.body, c.created_at, cp.display_name, cp.is_verified,
              (SELECT ph.thumb_key FROM profile_photos ph WHERE ph.user_id = c.author_id
                  AND ph.moderation_status = 'approved' ORDER BY ph.position LIMIT 1) AS thumb_key
         FROM post_comments c
         JOIN users cu ON cu.id = c.author_id
         JOIN profiles cp ON cp.user_id = c.author_id
        WHERE c.post_id = $1 AND c.deleted_at IS NULL
          AND cu.status = 'active' AND cu.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM user_blocks b
                           WHERE (b.blocker_id = $2 AND b.blocked_id = c.author_id)
                              OR (b.blocker_id = c.author_id AND b.blocked_id = $2))
          AND ($3::uuid IS NULL OR c.id > $3::uuid)
          AND ($5::uuid IS NULL OR c.id = $5::uuid)
        ORDER BY c.id LIMIT $4`,
      [postId, userId, after, limit, onlyId],
    );
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        postId,
        parentId: r.parent_id,
        author: {
          userId: r.author_id,
          displayName: r.display_name,
          verified: r.is_verified,
          photoUrl: r.thumb_key ? await this.storage.signDownload(r.thumb_key) : null,
        },
        body: r.body,
        mine: r.author_id === userId,
        createdAt: r.created_at.toISOString(),
      })),
    );
  }

  async comment(userId: string, postId: string, input: CommentInput): Promise<PostComment> {
    await this.features.require('social.feed');
    await this.risk.enforce(`comment:${userId}`, 60, 600, 'COMMENT_RATE_LIMITED');
    this.assertClean(input.body);
    const id = await withTransaction(this.pool, async (tx) => {
      const post = await this.visibleRow(tx, userId, postId);
      if (input.parentId) {
        const parent = await tx.query(
          `SELECT 1 FROM post_comments WHERE id = $1 AND post_id = $2 AND parent_id IS NULL AND deleted_at IS NULL`,
          [input.parentId, postId],
        );
        if (!parent.rowCount)
          throw Errors.validation({ parentId: 'You can only reply to a comment on this post' });
      }
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO post_comments (post_id, author_id, parent_id, body) VALUES ($1, $2, $3, $4) RETURNING id`,
        [postId, userId, input.parentId ?? null, input.body],
      );
      await tx.query('UPDATE posts SET comment_count = comment_count + 1 WHERE id = $1', [postId]);
      await insertOutboxEvent(tx, {
        aggregateType: 'post',
        aggregateId: postId,
        eventType: 'post.commented',
        payload: { postId, commentId: rows[0]!.id, authorId: userId, postAuthorId: post.author_id },
      });
      await this.rewards.award(tx, userId, 'first_comment');
      return rows[0]!.id;
    });
    const [created] = await this.commentRows(userId, postId, null, 1, id);
    return created!;
  }

  async deleteComment(userId: string, commentId: string): Promise<void> {
    await withTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query<{ post_id: string }>(
        `UPDATE post_comments c SET deleted_at = now()
           FROM posts p
          WHERE c.id = $1 AND c.post_id = p.id AND c.deleted_at IS NULL
            AND (c.author_id = $2 OR p.author_id = $2)
          RETURNING c.post_id`,
        [commentId, userId],
      );
      if (!rows[0]) throw new AppError(404, 'COMMENT_NOT_FOUND', 'Comment not found.');
      await tx.query(
        'UPDATE posts SET comment_count = greatest(comment_count - 1, 0) WHERE id = $1',
        [rows[0].post_id],
      );
    });
  }

  /* --------------------------------- reports ------------------------------- */

  async report(
    userId: string,
    postId: string,
    input: ReportPostInput,
  ): Promise<{ reportId: string }> {
    await this.risk.enforce(`report:${userId}`, 20, 86_400, 'REPORT_RATE_LIMITED');
    const config = await this.settings.get();
    return withTransaction(this.pool, async (tx) => {
      const post = await this.visibleRow(tx, userId, postId);
      if (post.author_id === userId)
        throw Errors.validation({ postId: 'You cannot report your own post' });
      let reportId: string;
      try {
        await tx.query('SAVEPOINT report');
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO user_reports (reporter_id, reported_id, reason, details, context, post_id)
           VALUES ($1, $2, $3, $4, 'post', $5) RETURNING id`,
          [userId, post.author_id, input.reason, input.details || null, postId],
        );
        reportId = rows[0]!.id;
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          await tx.query('ROLLBACK TO SAVEPOINT report');
          throw Errors.conflict('ALREADY_REPORTED', 'You already reported this post.');
        }
        throw err;
      }
      const { rows: c } = await tx.query<{ report_count: number }>(
        'UPDATE posts SET report_count = report_count + 1 WHERE id = $1 RETURNING report_count',
        [postId],
      );
      if ((c[0]?.report_count ?? 0) >= config.autoHideReports) {
        // Enough people flagged it: hide until a moderator reviews it.
        await tx.query(`UPDATE posts SET moderation_status = 'pending' WHERE id = $1`, [postId]);
      }
      await insertOutboxEvent(tx, {
        aggregateType: 'user_report',
        aggregateId: reportId,
        eventType: 'post.reported',
        payload: { reportId, postId, reportedId: post.author_id, reason: input.reason },
      });
      return { reportId };
    });
  }

  /* ---------------------------------- reads -------------------------------- */

  async getOne(userId: string, postId: string): Promise<Post> {
    const [post] = await this.hydrate(userId, [postId]);
    if (!post) throw notFound();
    return post;
  }

  async byAuthor(
    userId: string,
    authorId: string,
    query: { cursor?: string; limit: number },
  ): Promise<PostPage> {
    await this.features.require('social.feed');
    const after = decodeIdCursor(query.cursor);
    if (after === 'invalid') throw Errors.validation({ cursor: 'Invalid cursor' });
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT p.id FROM posts p ${POST_JOINS}
        WHERE p.author_id = $2 AND ${VISIBLE_POST('$1')}
          AND ($3::uuid IS NULL OR p.id < $3::uuid)
        ORDER BY p.id DESC LIMIT $4`,
      [userId, authorId, after, query.limit + 1],
    );
    return this.page(userId, rows, query.limit);
  }

  /** Builds a page from id rows fetched with `limit + 1`. */
  async page(userId: string, rows: { id: string }[], limit: number): Promise<PostPage> {
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: await this.hydrate(
        userId,
        page.map((r) => r.id),
      ),
      nextCursor: rows.length > limit && last ? encodeIdCursor(last.id) : null,
    };
  }

  /** Full posts in the given order; anything the viewer may not see is left out. */
  async hydrate(userId: string, ids: string[], depth = 0): Promise<Post[]> {
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<PostRow>(
      `SELECT p.id, p.author_id, p.kind, p.body, p.visibility, p.shared_post_id, p.moderation_status,
              p.reaction_count, p.comment_count, p.share_count, p.created_at, p.edited_at,
              c.slug AS community, ap.display_name, ap.is_verified,
              (SELECT ph.thumb_key FROM profile_photos ph WHERE ph.user_id = p.author_id
                  AND ph.moderation_status = 'approved' ORDER BY ph.position LIMIT 1) AS author_thumb,
              (SELECT r.reaction FROM post_reactions r WHERE r.post_id = p.id AND r.user_id = $1) AS my_reaction,
              EXISTS (SELECT 1 FROM saved_posts s WHERE s.post_id = p.id AND s.user_id = $1) AS saved,
              coalesce((SELECT array_agg(h.tag ORDER BY h.tag) FROM post_hashtags ph2
                          JOIN hashtags h ON h.id = ph2.hashtag_id WHERE ph2.post_id = p.id), '{}') AS hashtags,
              coalesce((SELECT json_agg(json_build_object('userId', m.user_id, 'displayName', mp.display_name))
                          FROM post_mentions m JOIN profiles mp ON mp.user_id = m.user_id
                         WHERE m.post_id = p.id
                           AND NOT EXISTS (SELECT 1 FROM user_blocks b
                                            WHERE (b.blocker_id = $1 AND b.blocked_id = m.user_id)
                                               OR (b.blocker_id = m.user_id AND b.blocked_id = $1))), '[]') AS mentions,
              coalesce((SELECT json_agg(json_build_object(
                          'id', pm.id, 'kind', pm.kind, 'object_key', pm.object_key, 'thumb_key', pm.thumb_key,
                          'width', pm.width, 'height', pm.height, 'duration_ms', pm.duration_ms,
                          'moderation_status', pm.moderation_status) ORDER BY pm.position)
                          FROM post_media pm
                         WHERE pm.post_id = p.id AND (p.author_id = $1 OR pm.moderation_status = 'approved')), '[]') AS media
         FROM posts p ${POST_JOINS}
         LEFT JOIN communities c ON c.id = p.community_id
        WHERE p.id = ANY($2::uuid[]) AND ${VISIBLE_POST('$1')}`,
      [userId, ids],
    );
    const sharedIds =
      depth === 0 ? rows.flatMap((r) => (r.shared_post_id ? [r.shared_post_id] : [])) : [];
    const shared = new Map(
      (await this.hydrate(userId, [...new Set(sharedIds)], depth + 1)).map((p) => [p.id, p]),
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out: Post[] = [];
    for (const id of ids) {
      const r = byId.get(id);
      if (!r) continue;
      const mine = r.author_id === userId;
      const author: PostAuthor = {
        userId: r.author_id,
        displayName: r.display_name,
        verified: r.is_verified,
        photoUrl: r.author_thumb ? await this.storage.signDownload(r.author_thumb) : null,
      };
      const media: PostMedia[] = await Promise.all(
        r.media.map(async (m) => ({
          id: m.id,
          kind: m.kind,
          url: await this.storage.signDownload(m.object_key),
          thumbUrl: m.thumb_key ? await this.storage.signDownload(m.thumb_key) : null,
          width: m.width,
          height: m.height,
          durationMs: m.duration_ms,
          ...(mine ? { moderationStatus: m.moderation_status } : {}),
        })),
      );
      out.push({
        id: r.id,
        author,
        kind: r.kind,
        body: r.body,
        visibility: r.visibility,
        community: r.community,
        media,
        shared: r.shared_post_id ? (shared.get(r.shared_post_id) ?? null) : null,
        hashtags: r.hashtags,
        mentions: r.mentions,
        counts: { reactions: r.reaction_count, comments: r.comment_count, shares: r.share_count },
        myReaction: r.my_reaction,
        saved: r.saved,
        mine,
        ...(mine ? { moderationStatus: r.moderation_status } : {}),
        createdAt: r.created_at.toISOString(),
        editedAt: r.edited_at ? r.edited_at.toISOString() : null,
      });
    }
    return out;
  }

  /* --------------------------------- helpers ------------------------------- */

  private assertClean(text: string | undefined | null) {
    if (text && containsContactInfo(text)) {
      throw new AppError(
        422,
        'CONTACT_INFO_NOT_ALLOWED',
        'Please keep contact details out of posts.',
      );
    }
  }

  private async visibleRow(
    db: Queryable,
    userId: string,
    postId: string,
  ): Promise<{
    id: string;
    author_id: string;
    kind: Post['kind'];
    visibility: PostVisibility;
    shared_post_id: string | null;
  }> {
    const { rows } = await db.query<{
      id: string;
      author_id: string;
      kind: Post['kind'];
      visibility: PostVisibility;
      shared_post_id: string | null;
    }>(
      `SELECT p.id, p.author_id, p.kind, p.visibility, p.shared_post_id
         FROM posts p ${POST_JOINS}
        WHERE p.id = $2 AND ${VISIBLE_POST('$1')}`,
      [userId, postId],
    );
    if (!rows[0]) throw notFound();
    return rows[0];
  }

  private async memberCommunity(userId: string, slug: string): Promise<string> {
    const { rows } = await this.pool.query<{ id: string; member: boolean }>(
      `SELECT c.id, EXISTS (SELECT 1 FROM community_members m WHERE m.community_id = c.id AND m.user_id = $2) AS member
         FROM communities c WHERE c.slug = $1 AND c.is_active`,
      [slug, userId],
    );
    if (!rows[0]) throw new AppError(404, 'COMMUNITY_NOT_FOUND', 'Community not found.');
    if (!rows[0].member)
      throw Errors.forbidden('NOT_A_MEMBER', 'Join the community to post in it.');
    return rows[0].id;
  }

  private async visibleMentions(userId: string, ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)].filter((id) => id !== userId);
    if (unique.length === 0) return [];
    const visible = await this.profiles.getManyPublic(userId, unique);
    return visible.map((p) => p.userId);
  }

  private async storeMedia(userId: string, uploadIds: string[]): Promise<StoredMedia[]> {
    const stored: StoredMedia[] = [];
    const cleanup = () =>
      this.storage.delete(
        stored.flatMap((m) => [m.objectKey, ...(m.thumbKey ? [m.thumbKey] : [])]),
      );
    try {
      for (const uploadId of uploadIds) {
        const upload = await this.media.consume(userId, uploadId, ['photo', 'video']);
        if (upload.kind === 'video' && uploadIds.length > 1) {
          await this.media.discard(upload.id, upload.objectKey);
          throw Errors.validation({
            mediaUploadIds: 'A post can have one video, or up to 10 photos',
          });
        }
        const id = randomUUID();
        if (upload.kind === 'photo') {
          let processed;
          try {
            processed = await processImage(upload.body);
          } catch (err) {
            await this.media.discard(upload.id, upload.objectKey);
            throw err;
          }
          const objectKey = `posts/${userId}/${id}.jpg`;
          const thumbKey = `posts/${userId}/${id}_thumb.jpg`;
          await this.storage.put(objectKey, processed.full, 'image/jpeg');
          await this.storage.put(thumbKey, processed.thumb, 'image/jpeg');
          stored.push({
            id,
            kind: 'photo',
            objectKey,
            thumbKey,
            contentType: 'image/jpeg',
            width: processed.width,
            height: processed.height,
            durationMs: null,
          });
        } else if (upload.kind === 'video') {
          let result;
          try {
            result = inspectAndSanitizeMp4(upload.body);
            if (result.durationMs > MAX_VIDEO_MS + 500) {
              throw new AppError(422, 'VIDEO_TOO_LONG', 'Videos can be up to 60 seconds.');
            }
            if (result.durationMs < 1000)
              throw new AppError(422, 'VIDEO_TOO_SHORT', 'This video is too short.');
          } catch (err) {
            await this.media.discard(upload.id, upload.objectKey);
            throw err;
          }
          const ext = upload.contentType === 'video/quicktime' ? 'mov' : 'mp4';
          const objectKey = `posts/${userId}/${id}.${ext}`;
          await this.storage.put(objectKey, result.sanitized, upload.contentType);
          stored.push({
            id,
            kind: 'video',
            objectKey,
            thumbKey: null,
            contentType: upload.contentType,
            width: null,
            height: null,
            durationMs: Math.min(result.durationMs, MAX_VIDEO_MS),
          });
        } else {
          await this.media.discard(upload.id, upload.objectKey);
          throw Errors.validation({ mediaUploadIds: 'Unsupported upload' });
        }
        await this.media.discard(upload.id, upload.objectKey, 'consumed');
      }
    } catch (err) {
      await cleanup();
      throw err;
    }
    return stored;
  }

  private async attachHashtags(tx: PoolClient, postId: string, body: string | null | undefined) {
    for (const tag of extractHashtags(body)) {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO hashtags (tag, post_count) VALUES ($1, 1)
         ON CONFLICT (tag) DO UPDATE SET post_count = hashtags.post_count + 1
         RETURNING id`,
        [tag],
      );
      await tx.query(
        'INSERT INTO post_hashtags (post_id, hashtag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [postId, rows[0]!.id],
      );
    }
  }

  private async detachHashtags(tx: PoolClient, postId: string) {
    await tx.query(
      `WITH gone AS (DELETE FROM post_hashtags WHERE post_id = $1 RETURNING hashtag_id)
       UPDATE hashtags h SET post_count = greatest(h.post_count - 1, 0) FROM gone WHERE h.id = gone.hashtag_id`,
      [postId],
    );
  }
}
