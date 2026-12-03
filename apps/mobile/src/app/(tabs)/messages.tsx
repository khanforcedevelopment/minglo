import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { TopBar } from '@/components/TopBar';
import {
  Avatar,
  EmptyState,
  PreviewBanner,
  PressableScale,
  Screen,
  SyntheticBadge,
  Text,
} from '@/components/ui';
import { syntheticConversations, syntheticProfiles } from '@/dev/synthetic';
import { env } from '@/lib/env';
import { useTheme } from '@/theme/ThemeProvider';

export default function MessagesScreen() {
  const { t } = useTranslation();
  const { colors, spacing, radii, typography } = useTheme();
  const [query, setQuery] = useState('');
  const conversations = (env.devPreview ? syntheticConversations : []).filter((c) =>
    c.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const matches = env.devPreview ? syntheticProfiles.slice(0, 5) : [];

  return (
    <Screen>
      <TopBar title={t('messages.title')} right={env.devPreview ? <SyntheticBadge /> : null} />
      <View
        style={[
          styles.search,
          {
            backgroundColor: colors.inputBackground,
            borderRadius: radii.pill,
            borderColor: colors.border,
            paddingHorizontal: spacing.lg,
            marginBottom: spacing.lg,
          },
        ]}
      >
        <Ionicons name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('messages.searchPlaceholder')}
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            { color: colors.textPrimary, fontFamily: typography.fontFamily.body },
          ]}
          accessibilityLabel={t('messages.searchPlaceholder')}
        />
      </View>
      {env.devPreview ? <PreviewBanner text={t('messages.previewBanner')} /> : null}
      {matches.length > 0 ? (
        <>
          <Text variant="overline" tone="muted" style={{ marginBottom: spacing.md }}>
            {t('messages.newMatches')}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, marginBottom: spacing.xl }}
            contentContainerStyle={{ gap: spacing.lg }}
          >
            {matches.map((m) => (
              <View key={m.id} style={styles.match}>
                <Avatar
                  name={m.name}
                  size={62}
                  ring
                  online={m.online}
                  colors={[m.gradient[0], m.gradient[1]]}
                />
                <Text variant="caption" style={{ marginTop: 6 }}>
                  {m.name}
                </Text>
              </View>
            ))}
          </ScrollView>
        </>
      ) : null}
      <FlatList
        data={conversations}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ paddingBottom: 120, flexGrow: 1 }}
        ItemSeparatorComponent={() => (
          <View
            style={{
              height: StyleSheet.hairlineWidth,
              backgroundColor: colors.border,
              marginStart: 76,
            }}
          />
        )}
        renderItem={({ item }) => (
          <PressableScale
            scaleTo={0.985}
            accessibilityLabel={item.name}
            style={[styles.row, { paddingVertical: spacing.md }]}
          >
            <Avatar name={item.name} size={56} online={item.online} />
            <View style={[styles.flex, { marginStart: spacing.md }]}>
              <View style={styles.between}>
                <Text variant="bodyStrong">{item.name}</Text>
                <Text variant="caption" tone="muted">
                  {item.time}
                </Text>
              </View>
              <View style={[styles.between, { marginTop: 2 }]}>
                <Text
                  variant="footnote"
                  tone={item.unread ? 'primary' : 'muted'}
                  numberOfLines={1}
                  style={styles.flex}
                >
                  {item.preview}
                </Text>
                {item.unread ? (
                  <View style={[styles.unread, { backgroundColor: colors.accent }]}>
                    <Text variant="caption" tone="onBrand">
                      {item.unread}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          </PressableScale>
        )}
        ListEmptyComponent={
          <EmptyState
            icon="chatbubbles-outline"
            title={t('messages.emptyTitle')}
            body={t('messages.emptyBody')}
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 46,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, height: '100%', marginStart: 8, fontSize: 15 },
  match: { alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  unread: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    marginStart: 8,
  },
});
