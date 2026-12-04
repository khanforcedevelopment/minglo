import { Ionicons } from '@expo/vector-icons';
import type { PublicProfile } from '@minglo/types';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type LayoutChangeEvent, ScrollView, StyleSheet, View } from 'react-native';
import { Chip, GlassCard, Text, VerifiedBadge } from '@/components/ui';
import { languageName } from '@/lib/labels';
import { useTheme } from '@/theme/ThemeProvider';

/** Read-only profile, as another member sees it. Used by preview and shared links. */
export function ProfileView({ profile }: { profile: PublicProfile }) {
  const { t, i18n } = useTranslation();
  const { colors, gradients, radii, spacing } = useTheme();
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);

  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);
  const details = [
    profile.occupation && { icon: 'briefcase-outline' as const, text: profile.occupation },
    profile.education && { icon: 'school-outline' as const, text: profile.education },
    profile.heightCm && { icon: 'resize-outline' as const, text: `${profile.heightCm} cm` },
    profile.relationshipGoal && {
      icon: 'heart-outline' as const,
      text: t(`options.${profile.relationshipGoal}`),
    },
    profile.pronouns && { icon: 'person-outline' as const, text: profile.pronouns },
  ].filter(Boolean) as { icon: keyof typeof Ionicons.glyphMap; text: string }[];

  return (
    <View onLayout={onLayout}>
      <View
        style={[styles.hero, { borderRadius: radii.xl, backgroundColor: colors.surfaceElevated }]}
      >
        {profile.photos.length > 0 && width > 0 ? (
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
          >
            {profile.photos.map((p) => (
              <Image
                key={p.id}
                source={{ uri: p.url }}
                placeholder={{ uri: p.thumbUrl }}
                style={{ width, height: '100%' }}
                contentFit="cover"
                accessibilityLabel={t('profileView.photoOf', { name: profile.displayName })}
              />
            ))}
          </ScrollView>
        ) : (
          <View style={styles.noPhoto}>
            <Ionicons name="image-outline" size={40} color={colors.textMuted} />
            <Text tone="muted" style={{ marginTop: spacing.sm }}>
              {t('profileView.noPhotos')}
            </Text>
          </View>
        )}
        {profile.photos.length > 1 ? (
          <View style={[styles.dots, { top: spacing.md }]} pointerEvents="none">
            {profile.photos.map((p, i) => (
              <View
                key={p.id}
                style={[
                  styles.dot,
                  { backgroundColor: i === index ? '#fff' : 'rgba(255,255,255,0.4)' },
                ]}
              />
            ))}
          </View>
        ) : null}
        <LinearGradient colors={gradients.cardScrim} style={styles.scrim} pointerEvents="none" />
        <View style={[styles.heroInfo, { padding: spacing.lg }]} pointerEvents="none">
          <View style={styles.row}>
            <Text variant="title1" tone="onBrand">
              {profile.displayName}, {profile.age}
            </Text>
            {profile.verified ? (
              <View style={{ marginStart: spacing.sm }}>
                <VerifiedBadge size={22} />
              </View>
            ) : null}
          </View>
          <Text variant="footnote" style={styles.heroSub}>
            {[
              profile.city ?? profile.countryCode,
              profile.distance
                ? t('profileView.distance', { label: profile.distance.label })
                : null,
              profile.activity !== 'hidden' && profile.activity !== 'inactive'
                ? t(`profileView.activity.${profile.activity}`)
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      </View>

      {profile.introVideo ? (
        <GlassCard style={{ marginTop: spacing.lg }}>
          <View style={styles.row}>
            <Ionicons name="videocam-outline" size={18} color={colors.textMuted} />
            <Text style={{ marginStart: spacing.sm }}>
              {t('profileView.introVideo', {
                seconds: Math.round(profile.introVideo.durationMs / 1000),
              })}
            </Text>
          </View>
        </GlassCard>
      ) : null}

      {profile.bio ? (
        <Section title={t('profileView.about')}>
          <Text>{profile.bio}</Text>
        </Section>
      ) : null}

      {details.length > 0 ? (
        <Section title={t('profileView.basics')}>
          <View style={styles.wrap}>
            {details.map((d) => (
              <Chip key={d.text} label={d.text} icon={d.icon} />
            ))}
          </View>
        </Section>
      ) : null}

      {profile.prompts.map((p) => (
        <Section key={p.prompt} title={t(`prompts.${p.prompt}`)}>
          <Text variant="title3">{p.answer}</Text>
        </Section>
      ))}

      {profile.interests.length + profile.hobbies.length > 0 ? (
        <Section title={t('profileView.interests')}>
          <View style={styles.wrap}>
            {profile.interests.map((i) => (
              <Chip key={i} label={t(`interests.${i}`)} />
            ))}
            {profile.hobbies.map((h) => (
              <Chip key={h} label={h} />
            ))}
          </View>
        </Section>
      ) : null}

      {profile.languages.length > 0 ? (
        <Section title={t('profileView.languages')}>
          <View style={styles.wrap}>
            {profile.languages.map((l) => (
              <Chip key={l} label={languageName(l, i18n.language)} />
            ))}
          </View>
        </Section>
      ) : null}
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const { spacing } = useTheme();
  return (
    <GlassCard style={{ marginTop: spacing.lg }}>
      <Text variant="footnote" tone="muted" style={{ marginBottom: spacing.sm }}>
        {title}
      </Text>
      {children}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  hero: { height: 480, overflow: 'hidden' },
  noPhoto: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  dots: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', gap: 4 },
  dot: { flex: 1, height: 3, borderRadius: 2 },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 180 },
  heroInfo: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  heroSub: { color: 'rgba(255,255,255,0.86)', marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
