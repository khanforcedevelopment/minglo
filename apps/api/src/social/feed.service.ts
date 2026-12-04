import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from '@minglo/database';
import type { Community, HashtagStat, PostPage } from '@minglo/types';
import type { Redis } from 'ioredis';
import { AppError, Errors } from '../common/app-error';
import { PG_POOL, REDIS } from '../infra/tokens';
import { FeaturesService } from '../profiles/features.service';
import { PostsService } from './posts.service';
import { RewardsService } from './rewards.service';
import { POST_JOINS, VISIBLE_POST, decodeIdCursor } from './sql';

const TRENDING_KEY = 'social:trending:v1';
const TRENDING_TAGS_KEY = 'social:trending-tags:v1';
const TRENDING_SECONDS = 120;
const TRENDING_WINDOW_HOURS = 48;
const TRENDING_SIZE = 200;

type Page = { cursor?: string; limit: number };

/**
 * Feeds. The home feed is hybrid: most authors' posts are pushed into
 * followers' `feed_items` by the worker (fan-out on write), while posts from
 * very popular authors, your own posts and your communities are pulled at
 * read time. Trending is ranked globally, cached in Redis and filtered per
 * viewer.
 */
@Injectable()
export class FeedService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly features: FeaturesService,
    private readonly posts: PostsService,
    private readonly rewards: RewardsService,
  ) {}

  async home(userId: string, query: Page): Promise<PostPage> {
    await this.features.require('social.feed');
    const after = this.cursor(query.cursor);
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT p.id FROM posts p ${POST_JOINS}
        WHERE ($2::uuid IS NULL OR p.id < $2::uuid)
          AND (p.author_id = $1
               OR p.id IN (SELECT fi.post_id FROM feed_items fi WHERE fi.user_id = $1)
               OR p.author_id IN (SELECT a.author_id FROM feed_pull_authors a
                                   JOIN user_follows f ON f.followee_id = a.author_id AND f.follower_id = $1)
               OR p.community_id IN (SELECT m.community_id FROM community_members m WHERE m.user_id = $1))
          AND ${VISIBLE_POST('$1')}
        ORDER BY p.id DESC LIMIT $3`,
      [userId, after, query.limit + 1],
    );
    return this.posts.page(userId, rows, query.limit);
  }

  async trending(userId: string, query: Page): Promise<PostPage> {
    await this.features.require('social.feed');
    const offset = query.cursor ? Number.parseInt(query.cursor, 10) : 0;
    if (!Number.isInteger(offset) || offset < 0 || offset > TRENDING_SIZE) {
      throw Errors.validation({ cursor: 'Invalid cursor' });
    }
    let ranked: string[];
    const hit = await this.redis.get(TRENDING_KEY);
    if (hit) {
      ranked = JSON.parse(hit) as string[];
    } else {
      const { rows } = await this.pool.query<{ id: string }>(
        `SELECT p.id FROM posts p
          WHERE p.deleted_at IS NULL AND p.visibility = 'public' AND p.moderation_status = 'approved'
            AND p.created_at > now() - make_interval(hours => $1)
          ORDER BY (p.reaction_count + 2 * p.comment_count + 3 * p.share_count + 1)
                   / power(extract(epoch FROM now() - p.created_at) / 3600 + 2, 1.5) DESC, p.id DESC
          LIMIT $2`,
        [TRENDING_WINDOW_HOURS, TRENDING_SIZE],
      );
      ranked = rows.map((r) => r.id);
      await this.redis.set(TRENDING_KEY, JSON.stringify(ranked), 'EX', TRENDING_SECONDS);
    }
    const slice = ranked.slice(offset, offset + query.limit);
    const next = offset + query.limit;
    return {
      items: await this.posts.hydrate(userId, slice),
      nextCursor: next < ranked.length ? String(next) : null,
    };
  }

  async hashtag(userId: string, tag: string, query: Page): Promise<PostPage> {
    await this.features.require('social.feed');
    const after = this.cursor(query.cursor);
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT p.id FROM hashtags h
         JOIN post_hashtags ph ON ph.hashtag_id = h.id
         JOIN posts p ON p.id = ph.post_id ${POST_JOINS}
        WHERE h.tag = lower($2) AND ($3::uuid IS NULL OR p.id < $3::uuid) AND ${VISIBLE_POST('$1')}
        ORDER BY p.id DESC LIMIT $4`,
      [userId, tag, after, query.limit + 1],
    );
    return this.posts.page(userId, rows, query.limit);
  }

  async trendingHashtags(): Promise<HashtagStat[]> {
    await this.features.require('social.feed');
    const hit = await this.redis.get(TRENDING_TAGS_KEY);
    if (hit) return JSON.parse(hit) as HashtagStat[];
    const { rows } = await this.pool.query<{ tag: string; posts: string }>(
      `SELECT h.tag, count(*) AS posts
         FROM posts p JOIN post_hashtags ph ON ph.post_id = p.id JOIN hashtags h ON h.id = ph.hashtag_id
        WHERE p.deleted_at IS NULL AND p.visibility = 'public' AND p.moderation_status = 'approved'
          AND p.created_at > now() - make_interval(hours => $1)
        GROUP BY h.tag ORDER BY count(*) DESC, h.tag LIMIT 20`,
      [TRENDING_WINDOW_HOURS],
    );
    const tags = rows.map((r) => ({ tag: r.tag, posts: Number(r.posts) }));
    await this.redis.set(TRENDING_TAGS_KEY, JSON.stringify(tags), 'EX', TRENDING_SECONDS);
    return tags;
  }

  /* ------------------------------- communities ----------------------------- */

  async communities(userId: string): Promise<Community[]> {
    await this.features.require('social.feed');
    const { rows } = await this.pool.query<{ slug: string; member_count: number; joined: boolean }>(
      `SELECT c.slug, c.member_count,
              EXISTS (SELECT 1 FROM community_members m WHERE m.community_id = c.id AND m.user_id = $1) AS joined
         FROM communities c
         LEFT JOIN interests i ON i.id = c.interest_id
        WHERE c.is_active
        ORDER BY EXISTS (SELECT 1 FROM user_interests ui WHERE ui.user_id = $1 AND ui.interest_id = c.interest_id) DESC,
                 c.member_count DESC, c.slug`,
      [userId],
    );
    return rows.map((r) => ({ slug: r.slug, memberCount: r.member_count, joined: r.joined }));
  }

  async join(userId: string, slug: string): Promise<Community> {
    await this.features.require('social.feed');
    const id = await this.communityId(slug);
    const { rowCount } = await this.pool.query(
      'INSERT INTO community_members (community_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [id, userId],
    );
    if (rowCount) {
      await this.pool.query(
        'UPDATE communities SET member_count = member_count + 1 WHERE id = $1',
        [id],
      );
      await this.rewards.award(this.pool, userId, 'community_joiner');
    }
    return this.community(userId, slug);
  }

  async leave(userId: string, slug: string): Promise<Community> {
    const id = await this.communityId(slug);
    const { rowCount } = await this.pool.query(
      'DELETE FROM community_members WHERE community_id = $1 AND user_id = $2',
      [id, userId],
    );
    if (rowCount) {
      await this.pool.query(
        'UPDATE communities SET member_count = greatest(member_count - 1, 0) WHERE id = $1',
        [id],
      );
    }
    return this.community(userId, slug);
  }

  async communityPosts(userId: string, slug: string, query: Page): Promise<PostPage> {
    await this.features.require('social.feed');
    const id = await this.communityId(slug);
    const after = this.cursor(query.cursor);
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT p.id FROM posts p ${POST_JOINS}
        WHERE p.community_id = $2 AND ($3::uuid IS NULL OR p.id < $3::uuid) AND ${VISIBLE_POST('$1')}
        ORDER BY p.id DESC LIMIT $4`,
      [userId, id, after, query.limit + 1],
    );
    return this.posts.page(userId, rows, query.limit);
  }

  private async community(userId: string, slug: string): Promise<Community> {
    const found = (await this.communities(userId)).find((c) => c.slug === slug);
    if (!found) throw new AppError(404, 'COMMUNITY_NOT_FOUND', 'Community not found.');
    return found;
  }

  private async communityId(slug: string): Promise<string> {
    const { rows } = await this.pool.query<{ id: string }>(
      'SELECT id FROM communities WHERE slug = $1 AND is_active',
      [slug],
    );
    if (!rows[0]) throw new AppError(404, 'COMMUNITY_NOT_FOUND', 'Community not found.');
    return rows[0].id;
  }

  private cursor(raw: string | undefined): string | null {
    const after = decodeIdCursor(raw);
    if (after === 'invalid') throw Errors.validation({ cursor: 'Invalid cursor' });
    return after;
  }
}
