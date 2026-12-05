import type { Announcement } from '@minglo/types';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { type Href, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { Button, GlassCard, IconButton, Text } from '@/components/ui';
import { api } from '@/lib/api';
import { GROWTH_KEY, useAnnouncements } from '@/lib/growth';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * The newest feature announcement or campaign, written by the Minglo team.
 * Dismissing it hides it for good. Actions only open screens inside the app.
 */
export function AnnouncementBanner() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { colors, spacing } = useTheme();
  const list = useAnnouncements();
  const a: Announcement | undefined = list.data?.[0];
  if (!a) return null;

  const dismiss = () => {
    qc.setQueryData<Announcement[]>([...GROWTH_KEY, 'announcements'], (all) =>
      (all ?? []).filter((x) => x.id !== a.id),
    );
    void api.growth.dismissAnnouncement(a.id).catch(() => undefined);
  };

  return (
    <GlassCard style={{ padding: spacing.lg, gap: spacing.sm, marginBottom: spacing.md }}>
      <View style={styles.row}>
        <Ionicons
          name={a.kind === 'campaign' ? 'pricetag-outline' : 'sparkles-outline'}
          size={18}
          color={colors.accent}
        />
        <Text variant="caption" tone="accent" style={styles.flex}>
          {t(a.kind === 'campaign' ? 'announcements.campaign' : 'announcements.feature')}
        </Text>
        <IconButton
          icon="close"
          accessibilityLabel={t('announcements.dismiss')}
          onPress={dismiss}
        />
      </View>
      <Text variant="bodyStrong">{a.title}</Text>
      <Text variant="body" tone="secondary">
        {a.body}
      </Text>
      {a.actionPath && a.actionLabel ? (
        <Button
          label={a.actionLabel}
          size="sm"
          variant="outline"
          fullWidth={false}
          onPress={() => router.push(a.actionPath as Href)}
        />
      ) : null}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
});
