import { Ionicons } from '@expo/vector-icons';
import { StyleSheet } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { PressableScale } from './PressableScale';
import { Text } from './Text';

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
}

export function Chip({ label, selected, onPress, icon }: ChipProps) {
  const { colors, radii, spacing } = useTheme();
  return (
    <PressableScale
      haptic="selection"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={label}
      style={[
        styles.chip,
        {
          borderRadius: radii.pill,
          paddingHorizontal: spacing.lg,
          backgroundColor: selected ? colors.primary : colors.surfaceElevated,
          borderColor: selected ? colors.primary : colors.border,
        },
      ]}
    >
      {icon ? (
        <Ionicons
          name={icon}
          size={14}
          color={selected ? colors.textOnBrand : colors.textSecondary}
          style={{ marginEnd: spacing.xs }}
        />
      ) : null}
      <Text variant="caption" tone={selected ? 'onBrand' : 'secondary'}>
        {label}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  chip: { height: 36, flexDirection: 'row', alignItems: 'center', borderWidth: 1 },
});
