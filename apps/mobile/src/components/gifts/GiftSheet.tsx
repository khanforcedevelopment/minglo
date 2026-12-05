import type { Gift, GiftContext } from '@minglo/types';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, GlassCard, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { WALLET_KEY, newSpendKey, useGiftCatalog, useWallet } from '@/lib/coins';
import { useTheme } from '@/theme/ThemeProvider';
import { GiftIcon } from './GiftIcon';

/**
 * Picks and sends a gift. The server checks the balance, takes the coins and
 * records the gift in one transaction; the app only shows the result.
 */
export function GiftSheet({
  visible,
  onClose,
  recipientId,
  recipientName,
  context,
  contextId,
}: {
  visible: boolean;
  onClose: () => void;
  recipientId: string;
  recipientName: string;
  context: GiftContext;
  contextId?: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { colors, radii, spacing } = useTheme();
  const wallet = useWallet();
  const catalog = useGiftCatalog(visible);
  const [selected, setSelected] = useState<Gift | null>(null);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  // One key per attempt at sending the selected gift, so a retry after a
  // dropped connection is not charged twice.
  const key = useRef<string | null>(null);

  const balance = wallet.data?.balance ?? 0;
  const available = wallet.data?.gifts.available === true;

  const pick = (g: Gift) => {
    setSelected(g);
    setMessage(null);
    key.current = newSpendKey();
  };

  const send = async () => {
    if (!selected || sending) return;
    key.current ??= newSpendKey();
    setSending(true);
    setMessage(null);
    try {
      const res = await api.gifts.send({
        recipientId,
        giftId: selected.id,
        context,
        contextId,
        idempotencyKey: key.current,
      });
      qc.setQueryData(WALLET_KEY, (w: typeof wallet.data) =>
        w ? { ...w, balance: res.balance } : w,
      );
      void qc.invalidateQueries({ queryKey: ['coins', 'history'] });
      void qc.invalidateQueries({ queryKey: ['gifts', 'history'] });
      key.current = null;
      setMessage({ text: t('gifts.sent', { gift: selected.name, name: recipientName }), ok: true });
    } catch (err) {
      setMessage({ text: describeError(err, t).message, ok: false });
      void wallet.refetch();
    } finally {
      setSending(false);
    }
  };

  const short = selected ? selected.coins > balance : false;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('common.done')}>
        <Pressable style={styles.sheet} onPress={() => undefined}>
          <GlassCard style={{ padding: spacing.lg, gap: spacing.md, maxHeight: 520 }}>
            <View style={styles.row}>
              <Text variant="title3" style={styles.flex} numberOfLines={1}>
                {t('gifts.sendTo', { name: recipientName })}
              </Text>
              <Text
                variant="bodyStrong"
                accessibilityLabel={t('coins.balanceLabel', { count: balance })}
              >
                {t('coins.amount', { count: balance })}
              </Text>
            </View>
            {!available ? (
              <Text variant="footnote" tone="secondary">
                {t('gifts.unavailable')}
              </Text>
            ) : wallet.data?.frozen ? (
              <Text variant="footnote" tone="danger">
                {t('coins.frozen')}
              </Text>
            ) : null}
            <ScrollView contentContainerStyle={[styles.grid, { gap: spacing.sm }]}>
              {(catalog.data ?? []).map((g) => {
                const on = selected?.id === g.id;
                return (
                  <Pressable
                    key={g.id}
                    onPress={() => pick(g)}
                    disabled={!available}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on, disabled: !available }}
                    accessibilityLabel={t('gifts.option', { gift: g.name, count: g.coins })}
                    style={[
                      styles.gift,
                      {
                        borderRadius: radii.lg,
                        borderColor: on ? colors.accent : colors.border,
                        backgroundColor: colors.surface,
                        opacity: available ? 1 : 0.5,
                      },
                    ]}
                  >
                    <GiftIcon animation={g.animation} />
                    <Text variant="caption" style={{ marginTop: 6 }} numberOfLines={1}>
                      {g.name}
                    </Text>
                    <Text variant="caption" tone="muted">
                      {g.coins}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            {message ? (
              <Text
                variant="footnote"
                tone={message.ok ? 'success' : 'danger'}
                accessibilityLiveRegion="polite"
              >
                {message.text}
              </Text>
            ) : null}
            {short ? (
              <Button
                label={t('coins.getMore')}
                variant="outline"
                onPress={() => {
                  onClose();
                  router.push('/wallet');
                }}
              />
            ) : (
              <Button
                label={
                  selected
                    ? t('gifts.sendFor', { gift: selected.name, count: selected.coins })
                    : t('gifts.choose')
                }
                loading={sending}
                disabled={!selected || !available || wallet.data?.frozen === true}
                onPress={() => void send()}
              />
            )}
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  gift: {
    width: '23%',
    alignItems: 'center',
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
});
