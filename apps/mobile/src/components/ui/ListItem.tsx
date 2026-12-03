import { Ionicons } from '@expo/vector-icons';
import { type ReactNode } from 'react';
import { I18nManager, StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { PressableScale } from './PressableScale';
import { Text } from './Text';

export interface ListItemProps {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

export function ListItem({
  icon,
  title,
  subtitle,
  right,
  onPress,
  disabled,
  destructive,
}: ListItemProps) {
  const { colors, spacing, radii } = useTheme();
  const body = (
    <View style={[styles.row, { paddingVertical: spacing.md, paddingHorizontal: spacing.lg }]}>
      {icon ? (
        <View
          style={[
            styles.icon,
            {
              backgroundColor: destructive ? 'rgba(248,113,113,0.12)' : colors.primarySoft,
              borderRadius: radii.sm,
              marginEnd: spacing.md,
            },
          ]}
        >
          <Ionicons name={icon} size={18} color={destructive ? colors.danger : colors.textLink} />
        </View>
      ) : null}
      <View style={styles.flex}>
        <Text variant="callout" tone={destructive ? 'danger' : 'primary'}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" tone="muted" style={{ marginTop: 2 }}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ??
        (onPress ? (
          <Ionicons
            name={I18nManager.isRTL ? 'chevron-back' : 'chevron-forward'}
            size={18}
            color={colors.textMuted}
          />
        ) : null)}
    </View>
  );
  if (!onPress) return <View style={disabled ? { opacity: 0.55 } : null}>{body}</View>;
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      scaleTo={0.985}
      accessibilityLabel={title}
    >
      {body}
    </PressableScale>
  );
}

export function ListGroup({ title, children }: { title?: string; children: ReactNode }) {
  const { colors, radii, spacing } = useTheme();
  return (
    <View style={{ marginBottom: spacing.xl }}>
      {title ? (
        <Text
          variant="overline"
          tone="muted"
          style={{ marginBottom: spacing.sm, marginStart: spacing.xs }}
        >
          {title}
        </Text>
      ) : null}
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: radii.lg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          overflow: 'hidden',
        }}
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 56 },
  icon: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
});
