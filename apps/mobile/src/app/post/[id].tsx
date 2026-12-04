import type { PostComment } from '@minglo/types';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, FlatList, StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PostCard, RichText } from '@/components/social/PostCard';
import { PostReportPanel } from '@/components/social/PostReportPanel';
import {
  Avatar,
  Button,
  ErrorState,
  PressableScale,
  Screen,
  Skeleton,
  Text,
  TextField,
} from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { SOCIAL_KEY, patchPost, timeAgo } from '@/lib/social';
import { useTheme } from '@/theme/ThemeProvider';

function CommentRow({
  comment,
  canDelete,
  onReply,
  onDelete,
}: {
  comment: PostComment;
  canDelete: boolean;
  onReply: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  return (
    <View
      style={[
        styles.row,
        { gap: spacing.sm, marginBottom: spacing.md, marginStart: comment.parentId ? 40 : 0 },
      ]}
    >
      <PressableScale
        accessibilityLabel={comment.author.displayName}
        onPress={() =>
          router.push({ pathname: '/member/[userId]', params: { userId: comment.author.userId } })
        }
      >
        <Avatar name={comment.author.displayName} size={32} />
      </PressableScale>
      <View style={styles.flex}>
        <Text variant="footnote">
          <Text variant="footnote" style={styles.bold}>
            {comment.author.displayName}
          </Text>
          {'  '}
          <Text variant="caption" tone="secondary">
            {timeAgo(comment.createdAt, t)}
          </Text>
        </Text>
        <RichText text={comment.body} />
        <View style={[styles.row, { gap: spacing.lg, marginTop: 2 }]}>
          {comment.parentId ? null : (
            <Text variant="caption" tone="link" onPress={onReply}>
              {t('social.reply')}
            </Text>
          )}
          {canDelete ? (
            <Text variant="caption" tone="danger" onPress={onDelete}>
              {t('social.delete')}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** One post with its comments and replies. */
export default function PostDetail() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { spacing, radii } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const postId = String(id);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<PostComment | null>(null);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const post = useQuery({
    queryKey: [...SOCIAL_KEY, 'post', postId],
    queryFn: () => api.social.get(postId),
    retry: false,
  });
  const comments = useInfiniteQuery({
    queryKey: [...SOCIAL_KEY, 'comments', postId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.social.comments(postId, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: post.isSuccess,
  });
  // Replies are listed right under the comment they answer.
  const ordered = useMemo(() => {
    const all = (comments.data?.pages ?? []).flatMap((p) => p.items);
    const top = all.filter((c) => !c.parentId);
    const replies = all.filter((c) => c.parentId);
    return top.flatMap((c) => [c, ...replies.filter((r) => r.parentId === c.id)]);
  }, [comments.data]);

  const bump = (delta: number) =>
    patchPost(qc, postId, (p) => ({
      ...p,
      counts: { ...p.counts, comments: Math.max(0, p.counts.comments + delta) },
    }));

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    setBusy(true);
    setError(null);
    try {
      await api.social.comment(postId, { body, parentId: replyTo?.id });
      setDraft('');
      setReplyTo(null);
      bump(1);
      await qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'comments', postId] });
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = (c: PostComment) =>
    Alert.alert(t('social.deleteCommentTitle'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('social.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await api.social.deleteComment(c.id);
            bump(-1);
            await qc.invalidateQueries({ queryKey: [...SOCIAL_KEY, 'comments', postId] });
          } catch (err) {
            setError(describeError(err, t).message);
          }
        },
      },
    ]);

  if (post.isLoading) {
    return (
      <Screen>
        <ScreenHeader title={t('social.post')} />
        <Skeleton height={240} radius={radii.lg} />
      </Screen>
    );
  }
  if (!post.data) {
    return (
      <Screen>
        <ScreenHeader title={t('social.post')} />
        <ErrorState
          title={post.error ? describeError(post.error, t).message : t('social.notFound')}
          actionLabel={t('common.back')}
          onAction={() => router.back()}
        />
      </Screen>
    );
  }
  const p = post.data;
  return (
    <Screen keyboard>
      <ScreenHeader title={t('social.post')} />
      <FlatList
        data={ordered}
        keyExtractor={(c) => c.id}
        ListHeaderComponent={
          <>
            <PostCard post={p} detail onReport={() => setReporting(true)} />
            {reporting ? <PostReportPanel post={p} onDone={() => setReporting(false)} /> : null}
            <Text variant="subtitle" style={{ marginBottom: spacing.md }}>
              {t('social.comments')}
            </Text>
          </>
        }
        renderItem={({ item }) => (
          <CommentRow
            comment={item}
            canDelete={item.mine || p.mine}
            onReply={() => setReplyTo(item)}
            onDelete={() => remove(item)}
          />
        )}
        ListEmptyComponent={
          comments.isLoading ? (
            <Skeleton height={60} />
          ) : (
            <Text variant="footnote" tone="secondary">
              {t('social.noComments')}
            </Text>
          )
        }
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (comments.hasNextPage && !comments.isFetchingNextPage) void comments.fetchNextPage();
        }}
        contentContainerStyle={{ paddingBottom: spacing.xl }}
        keyboardShouldPersistTaps="handled"
      />
      <View style={{ paddingBottom: spacing.md, gap: spacing.xs }}>
        {replyTo ? (
          <Text variant="caption" tone="secondary" onPress={() => setReplyTo(null)}>
            {t('social.replyingTo', { name: replyTo.author.displayName })}
          </Text>
        ) : null}
        <FormMessage text={error} />
        <View style={[styles.row, { gap: spacing.sm, alignItems: 'flex-end' }]}>
          <View style={styles.flex}>
            <TextField
              label={t('social.addComment')}
              value={draft}
              onChangeText={setDraft}
              maxLength={1000}
              multiline
            />
          </View>
          <Button
            label={t('social.send')}
            size="sm"
            fullWidth={false}
            loading={busy}
            disabled={!draft.trim()}
            onPress={() => void send()}
          />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  flex: { flex: 1 },
  bold: { fontWeight: '600' },
});
