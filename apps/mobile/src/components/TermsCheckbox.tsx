import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { PressableScale, Text } from './ui';

export function TermsCheckbox({
  checked,
  onChange,
  error,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  error?: string;
}) {
  const { t } = useTranslation();
  const { colors, spacing, radii } = useTheme();
  return (
    <>
      <PressableScale
        haptic="selection"
        onPress={() => onChange(!checked)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={t('auth.acceptTerms')}
        style={[styles.terms, { marginBottom: spacing.sm }]}
        testID="terms-checkbox"
      >
        <View
          style={[
            styles.box,
            {
              borderRadius: radii.xs,
              borderColor: error ? colors.danger : colors.borderStrong,
              backgroundColor: checked ? colors.primary : 'transparent',
            },
          ]}
        >
          {checked ? <Ionicons name="checkmark" size={16} color={colors.textOnBrand} /> : null}
        </View>
        <Text variant="footnote" tone="secondary" style={styles.flex}>
          {t('auth.acceptTerms')}
        </Text>
      </PressableScale>
      {error ? (
        <Text variant="caption" tone="danger" style={{ marginBottom: spacing.md }}>
          {error}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  terms: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  box: { width: 24, height: 24, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
});
