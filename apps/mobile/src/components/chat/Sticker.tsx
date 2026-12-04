import { STICKER_IDS, type StickerId } from '@minglo/validation';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text as RNText, View } from 'react-native';
import { PressableScale, Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Minglo's own sticker set: a system emoji on a branded card with a short caption. */
const ART: Record<StickerId, { glyph: string; colors: [string, string] }> = {
  hello_wave: { glyph: '👋', colors: ['#7C3AED', '#EC4899'] },
  coffee_date: { glyph: '☕', colors: ['#92400E', '#F59E0B'] },
  big_laugh: { glyph: '😂', colors: ['#F59E0B', '#EF4444'] },
  heart_eyes: { glyph: '😍', colors: ['#DB2777', '#F43F5E'] },
  high_five: { glyph: '🙌', colors: ['#0EA5E9', '#6366F1'] },
  good_night: { glyph: '🌙', colors: ['#1E1B4B', '#6D28D9'] },
  thinking: { glyph: '🤔', colors: ['#475569', '#0EA5E9'] },
  party: { glyph: '🎉', colors: ['#9333EA', '#F97316'] },
  thank_you: { glyph: '🙏', colors: ['#059669', '#14B8A6'] },
  miss_you: { glyph: '💭', colors: ['#6366F1', '#A855F7'] },
  hug: { glyph: '🤗', colors: ['#F97316', '#EC4899'] },
  on_fire: { glyph: '🔥', colors: ['#DC2626', '#F59E0B'] },
};

export function isStickerId(id: string | null): id is StickerId {
  return !!id && (STICKER_IDS as readonly string[]).includes(id);
}

export function Sticker({ id, size = 120 }: { id: StickerId; size?: number }) {
  const { t } = useTranslation();
  const art = ART[id];
  const label = t(`chat.stickers.${id}`);
  return (
    <LinearGradient
      colors={art.colors}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[styles.sticker, { width: size, height: size, borderRadius: size * 0.24 }]}
    >
      <RNText style={{ fontSize: size * 0.42 }}>{art.glyph}</RNText>
      <Text variant="caption" tone="onBrand" numberOfLines={1} style={styles.caption}>
        {label}
      </Text>
    </LinearGradient>
  );
}

export function StickerPicker({ onPick }: { onPick: (id: StickerId) => void }) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: spacing.sm, paddingVertical: spacing.sm }}
      style={styles.picker}
    >
      {STICKER_IDS.map((id) => (
        <PressableScale
          key={id}
          onPress={() => onPick(id)}
          accessibilityLabel={t('chat.sendSticker', { name: t(`chat.stickers.${id}`) })}
        >
          <Sticker id={id} size={76} />
        </PressableScale>
      ))}
    </ScrollView>
  );
}

/** Quick emoji row for the composer. */
export const QUICK_EMOJI = ['😊', '😂', '😍', '🥰', '😉', '👍', '🙏', '🔥', '❤️', '🎉'];

export function EmojiRow({ onPick }: { onPick: (emoji: string) => void }) {
  const { spacing } = useTheme();
  return (
    <View style={[styles.emojiRow, { gap: spacing.xs, paddingVertical: spacing.xs }]}>
      {QUICK_EMOJI.map((e) => (
        <PressableScale key={e} onPress={() => onPick(e)} accessibilityLabel={e}>
          <RNText style={styles.emoji}>{e}</RNText>
        </PressableScale>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  sticker: { alignItems: 'center', justifyContent: 'center', padding: 6 },
  caption: { marginTop: 2, fontWeight: '700' },
  picker: { flexGrow: 0 },
  emojiRow: { flexDirection: 'row', flexWrap: 'wrap' },
  emoji: { fontSize: 24, padding: 2 },
});
