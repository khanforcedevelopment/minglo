import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Chip } from './ui';

export type ContactMethod = 'email' | 'phone';

/** Email / phone toggle used by sign-up, sign-in and recovery. */
export function MethodSwitch({
  value,
  onChange,
}: {
  value: ContactMethod;
  onChange: (m: ContactMethod) => void;
}) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  return (
    <View style={[styles.row, { marginBottom: spacing.lg }]} accessibilityRole="tablist">
      <Chip
        label={t('authFlow.emailTab')}
        icon="mail-outline"
        selected={value === 'email'}
        onPress={() => onChange('email')}
      />
      <Chip
        label={t('authFlow.phoneTab')}
        icon="call-outline"
        selected={value === 'phone'}
        onPress={() => onChange('phone')}
      />
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', gap: 8 } });
