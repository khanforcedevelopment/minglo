import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

export function TopBar({
  title,
  left,
  right,
}: {
  title?: string;
  left?: ReactNode;
  right?: ReactNode;
}) {
  const { spacing } = useTheme();
  return (
    <View style={[styles.row, { paddingVertical: spacing.md }]}>
      <View style={styles.side}>
        {left ?? (title ? <Text variant="title2">{title}</Text> : null)}
      </View>
      <View style={[styles.right, { gap: spacing.sm }]}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 56,
  },
  side: { flexShrink: 1 },
  right: { flexDirection: 'row', alignItems: 'center' },
});
