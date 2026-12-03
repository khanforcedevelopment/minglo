import { Ionicons } from '@expo/vector-icons';
import type { ProfilePhoto } from '@minglo/types';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, I18nManager, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

const SLOTS = 9;

interface Props {
  photos: ProfilePhoto[];
  busy: boolean;
  onAdd: () => void;
  onRemove: (photo: ProfilePhoto) => void;
  onMove: (photo: ProfilePhoto, direction: -1 | 1) => void;
}

/**
 * 3×3 photo grid. The first photo is the main one. Each photo can be moved
 * earlier/later (accessible alternative to drag and drop) or removed; photos
 * waiting for review are labelled.
 */
export function PhotoGrid({ photos, busy, onAdd, onRemove, onMove }: Props) {
  const { t } = useTranslation();
  const { colors, radii, spacing } = useTheme();
  const back = I18nManager.isRTL ? 'chevron-forward' : 'chevron-back';
  const forward = I18nManager.isRTL ? 'chevron-back' : 'chevron-forward';

  return (
    <View style={styles.grid}>
      {Array.from({ length: SLOTS }, (_, i) => {
        const photo = photos[i];
        const cell = [
          styles.cell,
          { borderRadius: radii.lg, backgroundColor: colors.surfaceElevated },
        ];
        if (!photo) {
          const isNext = i === photos.length;
          return (
            <Pressable
              key={`empty-${i}`}
              style={[cell, styles.empty, { borderColor: colors.border }]}
              onPress={isNext && !busy ? onAdd : undefined}
              disabled={!isNext || busy}
              accessible={isNext}
              accessibilityElementsHidden={!isNext}
              importantForAccessibility={isNext ? 'yes' : 'no-hide-descendants'}
              accessibilityRole="button"
              accessibilityLabel={isNext ? t('profileEdit.addPhoto') : undefined}
            >
              {isNext && busy ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <Ionicons name="add" size={28} color={isNext ? colors.primary : colors.textMuted} />
              )}
            </Pressable>
          );
        }
        return (
          <View key={photo.id} style={cell}>
            <Image
              source={{ uri: photo.thumbUrl }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
            />
            {i === 0 ? (
              <View
                style={[
                  styles.tag,
                  { backgroundColor: colors.primary, top: spacing.xs, start: spacing.xs },
                ]}
              >
                <Text variant="caption" tone="onBrand">
                  {t('profileEdit.mainPhoto')}
                </Text>
              </View>
            ) : null}
            {photo.moderationStatus && photo.moderationStatus !== 'approved' ? (
              <View style={[styles.status, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
                <Text variant="caption" tone="onBrand">
                  {t(`profileEdit.photoStatus.${photo.moderationStatus}`)}
                </Text>
              </View>
            ) : null}
            <View style={styles.actions}>
              <IconChip
                icon={back}
                label={t('profileEdit.moveEarlier')}
                disabled={i === 0 || busy}
                onPress={() => onMove(photo, -1)}
              />
              <IconChip
                icon="trash-outline"
                label={t('profileEdit.removePhoto')}
                disabled={busy}
                onPress={() => onRemove(photo)}
              />
              <IconChip
                icon={forward}
                label={t('profileEdit.moveLater')}
                disabled={i === photos.length - 1 || busy}
                onPress={() => onMove(photo, 1)}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

function IconChip({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={[styles.iconChip, { opacity: disabled ? 0.35 : 1 }]}
    >
      <Ionicons name={icon} size={16} color="#fff" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { width: '31.5%', aspectRatio: 0.8, overflow: 'hidden' },
  empty: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tag: { position: 'absolute', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  status: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '42%',
    alignItems: 'center',
    paddingVertical: 4,
  },
  actions: {
    position: 'absolute',
    left: 4,
    right: 4,
    bottom: 4,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  iconChip: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
