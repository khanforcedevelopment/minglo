import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './ui';

/** Inline form-level message (errors are announced to screen readers). */
export function FormMessage({
  text,
  tone = 'danger',
}: {
  text: string | null;
  tone?: 'danger' | 'success' | 'secondary';
}) {
  const { spacing } = useTheme();
  if (!text) return null;
  return (
    <Text
      variant="footnote"
      tone={tone}
      style={{ marginVertical: spacing.md }}
      accessibilityRole={tone === 'danger' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
    >
      {text}
    </Text>
  );
}
