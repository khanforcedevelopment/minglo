import type { LiveGuest, LiveGuestRequest, LiveViewer } from '@minglo/types';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Avatar, Button, Chip, GlassCard, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { LIVE_KEY, useLiveRoom } from '@/lib/live';
import { useTheme } from '@/theme/ThemeProvider';

type Tab = 'requests' | 'guests' | 'viewers';

function Row({ name, children }: { name: string; children: React.ReactNode }) {
  const { spacing } = useTheme();
  return (
    <View style={[styles.row, { gap: spacing.sm, paddingVertical: spacing.xs }]}>
      <Avatar name={name} size={36} />
      <Text variant="body" numberOfLines={1} style={styles.flex}>
        {name}
      </Text>
      {children}
    </View>
  );
}

/** Host tools: guest requests, guests on screen, and viewers to mute or remove. */
export function HostPanel({
  streamId,
  visible,
  onClose,
}: {
  streamId: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [tab, setTab] = useState<Tab>('requests');
  const pending = useLiveRoom((s) => s.pendingRequests);
  const guests = useLiveRoom((s) => s.guests);
  const requests = useQuery({
    queryKey: [...LIVE_KEY, 'requests', streamId, pending.length],
    queryFn: () => api.live.guestRequests(streamId),
    enabled: visible && tab === 'requests',
  });
  const viewers = useQuery({
    queryKey: [...LIVE_KEY, 'viewers', streamId],
    queryFn: () => api.live.viewers(streamId),
    enabled: visible && tab === 'viewers',
    refetchInterval: visible && tab === 'viewers' ? 15_000 : false,
  });

  const fail = (err: unknown) =>
    Alert.alert(t('liveRoom.actionFailed'), describeError(err, t).message);

  const decide = async (r: LiveGuestRequest, accept: boolean) => {
    try {
      await api.live.decideGuest(streamId, r.id, accept);
      useLiveRoom.setState((s) => ({
        pendingRequests: s.pendingRequests.filter((p) => p.id !== r.id),
      }));
      void requests.refetch();
    } catch (err) {
      fail(err);
    }
  };

  const removeGuest = async (g: LiveGuest) => {
    try {
      await api.live.removeGuest(streamId, g.userId);
    } catch (err) {
      fail(err);
    }
  };

  const moderate = (v: LiveViewer) => {
    Alert.alert(v.displayName, undefined, [
      {
        text: v.muted ? t('liveRoom.unmuteViewer') : t('liveRoom.muteViewer'),
        onPress: () =>
          void api.live
            .moderate(streamId, { action: v.muted ? 'unmute' : 'mute', userId: v.userId })
            .then(() => viewers.refetch())
            .catch(fail),
      },
      {
        text: t('liveRoom.removeViewer'),
        style: 'destructive',
        onPress: () =>
          void api.live
            .moderate(streamId, { action: 'remove', userId: v.userId })
            .then(() => viewers.refetch())
            .catch(fail),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('common.done')}>
        <Pressable style={styles.sheet} onPress={() => undefined}>
          <GlassCard style={{ padding: spacing.lg, gap: spacing.md, maxHeight: 460 }}>
            <View style={[styles.row, { gap: spacing.sm }]}>
              {(['requests', 'guests', 'viewers'] as const).map((k) => (
                <Chip
                  key={k}
                  label={t(`liveRoom.host.${k}`, {
                    count: k === 'requests' ? pending.length : k === 'guests' ? guests.length : 0,
                  })}
                  selected={tab === k}
                  onPress={() => setTab(k)}
                />
              ))}
            </View>
            <ScrollView>
              {tab === 'requests' ? (
                (requests.data ?? []).length === 0 ? (
                  <Text variant="footnote" tone="secondary">
                    {t('liveRoom.host.noRequests')}
                  </Text>
                ) : (
                  (requests.data ?? []).map((r) => (
                    <Row key={r.id} name={r.user.displayName}>
                      <Button
                        label={t('liveRoom.host.decline')}
                        size="sm"
                        variant="ghost"
                        fullWidth={false}
                        onPress={() => void decide(r, false)}
                      />
                      <Button
                        label={t('liveRoom.host.accept')}
                        size="sm"
                        fullWidth={false}
                        onPress={() => void decide(r, true)}
                      />
                    </Row>
                  ))
                )
              ) : null}
              {tab === 'guests' ? (
                guests.length === 0 ? (
                  <Text variant="footnote" tone="secondary">
                    {t('liveRoom.host.noGuests')}
                  </Text>
                ) : (
                  guests.map((g) => (
                    <Row key={g.userId} name={g.displayName}>
                      <Button
                        label={t('liveRoom.host.removeGuest')}
                        size="sm"
                        variant="ghost"
                        fullWidth={false}
                        onPress={() => void removeGuest(g)}
                      />
                    </Row>
                  ))
                )
              ) : null}
              {tab === 'viewers' ? (
                (viewers.data ?? []).length === 0 ? (
                  <Text variant="footnote" tone="secondary">
                    {t('liveRoom.host.noViewers')}
                  </Text>
                ) : (
                  (viewers.data ?? []).map((v) => (
                    <Row key={v.userId} name={v.displayName}>
                      {v.muted ? (
                        <Text variant="caption" tone="muted">
                          {t('liveRoom.host.muted')}
                        </Text>
                      ) : null}
                      <Button
                        label={t('liveRoom.host.manage')}
                        size="sm"
                        variant="ghost"
                        fullWidth={false}
                        onPress={() => moderate(v)}
                      />
                    </Row>
                  ))
                )
              ) : null}
            </ScrollView>
          </GlassCard>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 12,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  sheet: { width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  flex: { flex: 1 },
});
