import { Ionicons } from '@expo/vector-icons';
import type { Post, ReactionKind } from '@minglo/types';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Avatar, GlassCard, PressableScale, Text, VerifiedBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { SOCIAL_KEY, patchPost, timeAgo, tokenize } from '@/lib/social';
import { useTheme } from '@/theme/ThemeProvider';

export const REACTIONS: { kind: ReactionKind; icon: keyof typeof Ionicons.glyphMap }[] = [
  { kind: 'like', icon: 'thumbs-up' },
  { kind: 'love', icon: 'heart' },
  { kind: 'haha', icon: 'happy' },
  { kind: 'wow', icon: 'sparkles' },
  { kind: 'sad', icon: 'sad' },
  { kind: 'celebrate', icon: 'trophy' },
];

const VISIBILITY_ICON: Record<Post['visibility'], keyof typeof Ionicons.glyphMap> = {
  public: 'earth-outline',
  followers: 'people-outline',
  friends: 'person-add-outline',
  private: 'lock-closed-outline',
};

export const openPost = (id: string) => router.push({ pathname: '/post/[id]', params: { id } });
const openTag = (tag: string) => router.push({ pathname: '/hashtag/[tag]', params: { tag } });
const openMember = (userId: string) =>
  router.push({ pathname: '/member/[userId]', params: { userId } });

/** Post text with tappable #hashtags and highlighted @mentions. */
export function RichText({ text, numberOfLines }: { text: string; numberOfLines?: number }) {
  const { colors } = useTheme();
  return (
    <Text variant="body" numberOfLines={numberOfLines}>
      {tokenize(text).map((part, i) =>
        part.kind === 'text' ? (
          part.value
        ) : (
          <Text
            key={i}
            variant="body"
            style={{ color: colors.primary }}
            onPress={
              part.kind === 'tag' ? () => openTag(part.value.slice(1).toLowerCase()) : undefined
            }
          >
            {part.value}
          </Text>
        ),
      )}
    </Text>
  );
}

function Media({ post, width }: { post: Post; width: number }) {
  const { colors, radii, spacing } = useTheme();
  const { t } = useTranslation();
  if (post.media.length === 0) return null;
  const height = Math.round(width * 1.1);
  return (
    <ScrollView
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      style={{ marginTop: spacing.sm, borderRadius: radii.md }}
    >
      {post.media.map((m, i) =>
        m.kind === 'photo' ? (
          <Image
            key={m.id}
            source={{ uri: m.url }}
            style={{ width, height, borderRadius: radii.md }}
            contentFit="cover"
            accessibilityLabel={t('social.photoOf', { index: i + 1, count: post.media.length })}
          />
        ) : (
          <View
            key={m.id}
            style={[
              styles.video,
              {
                width,
                height: width * 0.6,
                borderRadius: radii.md,
                backgroundColor: colors.surface,
              },
            ]}
            accessibilityLabel={t('social.video')}
          >
            <Ionicons name="videocam" size={36} color={colors.textMuted} />
            <Text variant="footnote" tone="secondary">
              {t('social.videoSeconds', { seconds: Math.round((m.durationMs ?? 0) / 1000) })}
            </Text>
            <Text variant="caption" tone="secondary" align="center">
              {t('social.videoPlaybackSoon')}
            </Text>
          </View>
        ),
      )}
    </ScrollView>
  );
}

function Header({ post, onMore }: { post: Post; onMore?: () => void }) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  return (
    <View style={[styles.row, { gap: spacing.sm }]}>
      <PressableScale
        onPress={() =>
          post.mine ? router.push('/profile-preview') : openMember(post.author.userId)
        }
        accessibilityLabel={post.author.displayName}
        style={[styles.row, styles.flex, { gap: spacing.sm }]}
      >
        {post.author.photoUrl ? (
          <Image source={{ uri: post.author.photoUrl }} style={styles.avatar} />
        ) : (
          <Avatar name={post.author.displayName} size={40} />
        )}
        <View style={styles.flex}>
          <View style={[styles.row, { gap: 4 }]}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {post.author.displayName}
            </Text>
            {post.author.verified ? <VerifiedBadge size={14} /> : null}
          </View>
          <View style={[styles.row, { gap: 4 }]}>
            <Text variant="caption" tone="secondary">
              {timeAgo(post.createdAt, t)}
              {post.editedAt ? ` · ${t('social.edited')}` : ''}
            </Text>
            <Ionicons name={VISIBILITY_ICON[post.visibility]} size={12} color={colors.textMuted} />
            {post.community ? (
              <Text
                variant="caption"
                style={{ color: colors.primary }}
                onPress={() =>
                  router.push({
                    pathname: '/community/[slug]',
                    params: { slug: post.community ?? '' },
                  })
                }
              >
                {t(`interests.${post.community}`, { defaultValue: post.community })}
              </Text>
            ) : null}
          </View>
        </View>
      </PressableScale>
      {onMore ? (
        <PressableScale onPress={onMore} accessibilityLabel={t('social.more')} hitSlop={10}>
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.textMuted} />
        </PressableScale>
      ) : null}
    </View>
  );
}

function Action({
  icon,
  label,
  active,
  onPress,
  onLongPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  active?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      haptic="selection"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      style={[styles.row, styles.action]}
    >
      <Ionicons name={icon} size={20} color={active ? colors.primary : colors.textSecondary} />
      <Text variant="footnote" tone="secondary" style={{ marginStart: 4 }}>
        {label}
      </Text>
    </PressableScale>
  );
}

/** A feed post with reactions, comments, sharing, saving and reporting. */
export const PostCard = memo(function PostCard({
  post,
  detail,
  onReport,
}: {
  post: Post;
  /** On the detail screen, comments are already below the card. */
  detail?: boolean;
  onReport?: (post: Post) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { colors, spacing, radii } = useTheme();
  const { width } = useWindowDimensions();
  const [picker, setPicker] = useState(false);
  const mediaWidth = width - spacing.xl * 2 - spacing.lg * 2;
  const fail = (err: unknown) => Alert.alert(t('social.failed'), describeError(err, t).message);

  const react = async (kind: ReactionKind | null) => {
    setPicker(false);
    const before = post;
    const delta = (kind ? 1 : 0) - (post.myReaction ? 1 : 0);
    patchPost(qc, post.id, (p) => ({
      ...p,
      myReaction: kind,
      counts: { ...p.counts, reactions: Math.max(0, p.counts.reactions + delta) },
    }));
    try {
      if (kind) await api.social.react(post.id, kind);
      else await api.social.unreact(post.id);
    } catch (err) {
      patchPost(qc, post.id, () => before);
      fail(err);
    }
  };

  const toggleSave = async () => {
    const saved = !post.saved;
    patchPost(qc, post.id, (p) => ({ ...p, saved }));
    try {
      if (saved) await api.social.save(post.id);
      else await api.social.unsave(post.id);
      void qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'list', 'saved'] });
    } catch (err) {
      patchPost(qc, post.id, (p) => ({ ...p, saved: !saved }));
      fail(err);
    }
  };

  const target = post.kind === 'share' ? post.shared : post;
  const canShare = !!target && target.visibility === 'public' && !target.mine;
  const share = () =>
    Alert.alert(t('social.shareTitle'), t('social.shareBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('social.shareConfirm'),
        onPress: async () => {
          if (!target) return;
          try {
            await api.social.share(target.id);
            void qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'list'] });
          } catch (err) {
            fail(err);
          }
        },
      },
    ]);

  const remove = () =>
    Alert.alert(t('social.deleteTitle'), t('social.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('social.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await api.social.remove(post.id);
            patchPost(qc, post.id, () => null);
            if (detail && router.canGoBack()) router.back();
          } catch (err) {
            fail(err);
          }
        },
      },
    ]);

  const more = () =>
    Alert.alert(
      t('social.more'),
      undefined,
      post.mine
        ? [
            { text: t('social.delete'), style: 'destructive', onPress: remove },
            { text: t('common.cancel'), style: 'cancel' },
          ]
        : [
            { text: t('social.report'), style: 'destructive', onPress: () => onReport?.(post) },
            { text: t('common.cancel'), style: 'cancel' },
          ],
    );

  const reaction = REACTIONS.find((r) => r.kind === post.myReaction);
  return (
    <GlassCard style={{ padding: spacing.lg, marginBottom: spacing.md }}>
      <Header post={post} onMore={post.mine || onReport ? more : undefined} />
      {post.moderationStatus === 'pending' ? (
        <View
          style={[
            styles.pending,
            { backgroundColor: colors.surface, borderRadius: radii.sm, marginTop: spacing.sm },
          ]}
        >
          <Ionicons name="time-outline" size={14} color={colors.textMuted} />
          <Text variant="caption" tone="secondary" style={styles.flex}>
            {t('social.pendingReview')}
          </Text>
        </View>
      ) : null}
      {post.body ? (
        <PressableScale
          onPress={detail ? undefined : () => openPost(post.id)}
          disabled={detail}
          scaleTo={1}
          style={{ marginTop: spacing.sm }}
        >
          <RichText text={post.body} numberOfLines={detail ? undefined : 8} />
        </PressableScale>
      ) : null}
      <Media post={post} width={mediaWidth} />
      {post.kind === 'share' ? (
        post.shared ? (
          <PressableScale
            onPress={() => post.shared && openPost(post.shared.id)}
            scaleTo={0.99}
            style={[
              styles.shared,
              { borderColor: colors.border, borderRadius: radii.md, marginTop: spacing.sm },
            ]}
          >
            <Header post={post.shared} />
            {post.shared.body ? (
              <View style={{ marginTop: spacing.xs }}>
                <RichText text={post.shared.body} numberOfLines={5} />
              </View>
            ) : null}
            <Media post={post.shared} width={mediaWidth - spacing.md * 2} />
          </PressableScale>
        ) : (
          <Text variant="footnote" tone="secondary" style={{ marginTop: spacing.sm }}>
            {t('social.sharedUnavailable')}
          </Text>
        )
      ) : null}
      {picker ? (
        <View
          style={[
            styles.row,
            styles.picker,
            { backgroundColor: colors.surface, borderRadius: radii.pill, marginTop: spacing.sm },
          ]}
        >
          {REACTIONS.map((r) => (
            <PressableScale
              key={r.kind}
              onPress={() => void react(r.kind)}
              accessibilityLabel={t(`social.reactions.${r.kind}`)}
              haptic="selection"
              style={styles.reaction}
            >
              <Ionicons
                name={r.icon}
                size={24}
                color={post.myReaction === r.kind ? colors.primary : colors.textSecondary}
              />
            </PressableScale>
          ))}
        </View>
      ) : null}
      <View style={[styles.row, styles.actions, { marginTop: spacing.sm }]}>
        <Action
          icon={reaction ? reaction.icon : 'thumbs-up-outline'}
          label={
            post.counts.reactions > 0
              ? String(post.counts.reactions)
              : t(`social.reactions.${post.myReaction ?? 'like'}`)
          }
          active={!!post.myReaction}
          onPress={() => void react(post.myReaction ? null : 'like')}
          onLongPress={() => setPicker((v) => !v)}
        />
        <Action
          icon="chatbubble-outline"
          label={post.counts.comments > 0 ? String(post.counts.comments) : t('social.comment')}
          onPress={() => (detail ? undefined : openPost(post.id))}
        />
        {canShare ? (
          <Action
            icon="arrow-redo-outline"
            label={post.counts.shares > 0 ? String(post.counts.shares) : t('social.share')}
            onPress={share}
          />
        ) : null}
        <Action
          icon={post.saved ? 'bookmark' : 'bookmark-outline'}
          label={t(post.saved ? 'social.saved' : 'social.save')}
          active={post.saved}
          onPress={() => void toggleSave()}
        />
      </View>
    </GlassCard>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
  avatar: { width: 40, height: 40, borderRadius: 20 },
  video: { alignItems: 'center', justifyContent: 'center', gap: 6, padding: 16 },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8 },
  shared: { borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  actions: { justifyContent: 'space-between' },
  action: { paddingVertical: 6, paddingHorizontal: 4 },
  picker: { justifyContent: 'space-around', paddingVertical: 6 },
  reaction: { padding: 6 },
});
