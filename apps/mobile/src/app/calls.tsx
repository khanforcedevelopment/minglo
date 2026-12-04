import { Ionicons } from '@expo/vector-icons';
import type { CallHistoryItem } from '@minglo/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, FlatList, StyleSheet, View } from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { MessageReportPanel } from '@/components/chat/MessageActions';
import {
  Avatar,
  Chip,
  EmptyState,
  ErrorState,
  PressableScale,
  Screen,
  Skeleton,
  Text,
} from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import {
  CALLS_KEY,
  OPEN,
  formatCallDuration,
  isMissed,
  startCall,
  useCallAvailability,
} from '@/lib/calls';
import { timeAgo } from '@/lib/social';
import { useTheme } from '@/theme/ThemeProvider';

function CallRow({
  item,
  onPress,
  onLongPress,
}: {
  item: CallHistoryItem;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const missed = isMissed(item);
  const detail =
    item.status === 'ended' && item.answeredAt
      ? formatCallDuration(item.durationSeconds)
      : t(`calls.status.${missed ? 'missed' : item.status}`);
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityHint={t('calls.rowHint')}
      style={[styles.row, { paddingVertical: spacing.sm, gap: spacing.md }]}
    >
      <Avatar name={item.peer.displayName} size={44} />
      <View style={styles.flex}>
        <Text
          variant="bodyStrong"
          numberOfLines={1}
          style={missed ? { color: colors.danger } : null}
        >
          {item.peer.displayName}
        </Text>
        <View style={[styles.row, { gap: 4 }]}>
          <Ionicons
            name={item.direction === 'outgoing' ? 'arrow-up' : 'arrow-down'}
            size={13}
            color={missed ? colors.danger : colors.textMuted}
            accessibilityLabel={t(`calls.direction.${item.direction}`)}
          />
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {detail} · {timeAgo(item.createdAt, t)}
          </Text>
        </View>
      </View>
      <Ionicons
        name={item.kind === 'video' ? 'videocam-outline' : 'call-outline'}
        size={22}
        color={colors.accent}
        accessibilityLabel={t(`calls.kind.${item.kind}`)}
      />
    </PressableScale>
  );
}

/** Call history. Tap to call back; long-press to report or remove. */
export default function Calls() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const available = useCallAvailability();
  const [missedOnly, setMissedOnly] = useState(false);
  const [reporting, setReporting] = useState<CallHistoryItem | null>(null);
  const list = useInfiniteQuery({
    queryKey: [...CALLS_KEY, 'list', { missed: missedOnly }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.calls.list({ cursor: pageParam, missed: missedOnly }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = (list.data?.pages ?? []).flatMap((p) => p.items);

  const callBack = async (item: CallHistoryItem) => {
    const allowed = item.kind === 'video' ? available.video : available.audio;
    if (!allowed) {
      Alert.alert(t('call.failedTitle'), t('calls.unavailable'));
      return;
    }
    try {
      await startCall(item.conversationId, item.kind);
    } catch (err) {
      Alert.alert(t('call.failedTitle'), describeError(err, t).message);
    }
  };

  const options = (item: CallHistoryItem) => {
    Alert.alert(item.peer.displayName, undefined, [
      { text: t('calls.report'), onPress: () => setReporting(item) },
      {
        text: t('calls.remove'),
        style: 'destructive',
        onPress: () => {
          if (OPEN.includes(item.status)) return;
          void api.calls
            .hide(item.id)
            .then(() => list.refetch())
            .catch((err: unknown) =>
              Alert.alert(t('call.failedTitle'), describeError(err, t).message),
            );
        },
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  return (
    <Screen padded={false}>
      <View style={{ paddingHorizontal: spacing.lg }}>
        <ScreenHeader title={t('calls.title')} />
        <View style={[styles.row, { gap: spacing.sm, marginBottom: spacing.md }]}>
          <Chip
            label={t('calls.all')}
            selected={!missedOnly}
            onPress={() => setMissedOnly(false)}
          />
          <Chip
            label={t('calls.missed')}
            selected={missedOnly}
            onPress={() => setMissedOnly(true)}
          />
        </View>
        <Text variant="caption" tone="muted" style={{ marginBottom: spacing.sm }}>
          {t('calls.privacyNote')}
        </Text>
      </View>
      {reporting ? (
        <MessageReportPanel
          callId={reporting.id}
          peerName={reporting.peer.displayName}
          onDone={() => setReporting(null)}
          onBlocked={() => {
            setReporting(null);
            void list.refetch();
          }}
        />
      ) : null}
      {list.isLoading ? (
        <View style={{ paddingHorizontal: spacing.lg }}>
          <Skeleton height={240} />
        </View>
      ) : list.isError ? (
        <ErrorState
          title={describeError(list.error, t).message}
          actionLabel={t('common.retry')}
          onAction={() => void list.refetch()}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xl }}
          renderItem={({ item }) => (
            <CallRow
              item={item}
              onPress={() => void callBack(item)}
              onLongPress={() => options(item)}
            />
          )}
          onEndReached={() => {
            if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
          }}
          onRefresh={() => void list.refetch()}
          refreshing={list.isRefetching && !list.isFetchingNextPage}
          ListEmptyComponent={
            <EmptyState
              icon="call-outline"
              title={missedOnly ? t('calls.emptyMissed') : t('calls.empty')}
            />
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
