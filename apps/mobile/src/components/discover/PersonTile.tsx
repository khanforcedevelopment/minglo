import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { Avatar, PressableScale, Text, VerifiedBadge } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

export interface TilePerson {
  userId: string;
  displayName: string;
  age: number;
  verified: boolean;
  photoUrl: string | null;
  online?: boolean;
  subtitle?: string;
}

/** Grid tile for a member: photo (or initials), name, age, badges. */
export function PersonTile({
  person,
  onPress,
  width,
}: {
  person: TilePerson;
  onPress: () => void;
  width?: number;
}) {
  const { colors, radii, spacing, gradients } = useTheme();
  return (
    <PressableScale
      scaleTo={0.97}
      onPress={onPress}
      accessibilityLabel={`${person.displayName}, ${person.age}`}
      style={[
        styles.tile,
        width ? { width, height: width * 1.32 } : styles.ratio,
        { borderRadius: radii.lg, backgroundColor: colors.surfaceElevated },
      ]}
    >
      {person.photoUrl ? (
        <Image
          source={{ uri: person.photoUrl }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
      ) : (
        <View style={styles.center}>
          <Avatar name={person.displayName} size={64} />
        </View>
      )}
      <LinearGradient colors={gradients.cardScrim} style={styles.scrim} />
      <View style={[styles.info, { padding: spacing.sm }]}>
        <View style={styles.row}>
          {person.online ? (
            <View style={[styles.dot, { backgroundColor: colors.success }]} />
          ) : null}
          <Text variant="bodyStrong" tone="onBrand" numberOfLines={1} style={styles.shrink}>
            {person.displayName}, {person.age}
          </Text>
          {person.verified ? (
            <View style={{ marginStart: 4 }}>
              <VerifiedBadge size={14} />
            </View>
          ) : null}
        </View>
        {person.subtitle ? (
          <Text variant="caption" style={styles.sub} numberOfLines={1}>
            {person.subtitle}
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  tile: { overflow: 'hidden' },
  ratio: { aspectRatio: 0.76 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '50%' },
  info: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  shrink: { flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4, marginEnd: 5 },
  sub: { color: 'rgba(255,255,255,0.82)' },
});
