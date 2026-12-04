import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { SyntheticBadge, Text, VerifiedBadge } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import type { DeckCard } from './types';

/** Full-bleed profile card: main photo (or gradient art for dev previews) with the basics. */
export function ProfileCard({ profile, onOpen }: { profile: DeckCard; onOpen?: () => void }) {
  const { gradients, radii, spacing, colors } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={[styles.card, { borderRadius: radii.xl, backgroundColor: colors.surface }]}>
      <LinearGradient
        colors={profile.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {profile.photoUrl ? (
        <Image
          source={{ uri: profile.photoUrl }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessibilityLabel={t('profileView.photoOf', { name: profile.name })}
        />
      ) : (
        <View style={styles.artWrap} pointerEvents="none">
          <Text style={styles.initial}>{profile.name[0]}</Text>
        </View>
      )}
      <View style={[styles.badges, { top: spacing.lg, start: spacing.lg, gap: spacing.sm }]}>
        {profile.synthetic ? <SyntheticBadge /> : null}
        {profile.superLikedYou ? (
          <View
            style={[
              styles.superTag,
              { backgroundColor: colors.superLike, borderRadius: radii.pill },
            ]}
          >
            <Ionicons name="star" size={12} color="#fff" />
            <Text variant="caption" tone="onBrand">
              {' '}
              {t('match.superLikedYou')}
            </Text>
          </View>
        ) : null}
      </View>
      <LinearGradient colors={gradients.cardScrim} style={styles.scrim} />
      {onOpen ? (
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={t('match.viewProfile')}
          hitSlop={12}
          style={[styles.infoButton, { top: spacing.lg, end: spacing.lg }]}
        >
          <Ionicons name="information-circle" size={30} color="#fff" />
        </Pressable>
      ) : null}
      <View style={[styles.info, { padding: spacing.xl }]} pointerEvents="none">
        <View style={styles.row}>
          <Text variant="title1" tone="onBrand">
            {profile.name}, {profile.age}
          </Text>
          {profile.verified ? (
            <View style={{ marginStart: spacing.sm }}>
              <VerifiedBadge size={22} />
            </View>
          ) : null}
        </View>
        <View style={[styles.row, { marginTop: spacing.xs }]}>
          {profile.online ? (
            <View style={[styles.dot, { backgroundColor: colors.success }]} />
          ) : null}
          <Ionicons name="location-outline" size={14} color="rgba(255,255,255,0.8)" />
          <Text variant="footnote" style={styles.dim}>
            {' '}
            {profile.subtitle}
          </Text>
        </View>
        <Text variant="body" style={[styles.dim, { marginTop: spacing.sm }]} numberOfLines={2}>
          {profile.bio}
        </Text>
        <View style={[styles.row, { marginTop: spacing.md, flexWrap: 'wrap', gap: spacing.sm }]}>
          {profile.tags.map((i) => (
            <View key={i} style={[styles.tag, { borderRadius: radii.pill }]}>
              <Text variant="caption" tone="onBrand">
                {i}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, overflow: 'hidden' },
  artWrap: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  initial: {
    fontSize: 220,
    lineHeight: 260,
    color: 'rgba(255,255,255,0.10)',
    fontFamily: 'PlusJakartaSans_800ExtraBold',
  },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '60%' },
  info: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  badges: { position: 'absolute', flexDirection: 'row', alignItems: 'center' },
  superTag: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  infoButton: { position: 'absolute', zIndex: 2 },
  dim: { color: 'rgba(255,255,255,0.86)' },
  dot: { width: 8, height: 8, borderRadius: 4, marginEnd: 6 },
  tag: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.3)',
  },
});
