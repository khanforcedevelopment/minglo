import { Ionicons } from '@expo/vector-icons';
import { useNetInfo } from '@react-native-community/netinfo';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

/** Global offline indicator. Shown only when the OS reports no connectivity. */
export function OfflineBanner() {
  const { isConnected } = useNetInfo();
  const { colors, spacing, radii } = useTheme();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  if (isConnected !== false) return null;

  return (
    <Animated.View
      entering={FadeInUp}
      exiting={FadeOutUp}
      pointerEvents="none"
      style={[styles.wrap, { top: insets.top + spacing.sm }]}
      accessibilityLiveRegion="assertive"
      accessibilityRole="alert"
    >
      <View
        style={[
          styles.pill,
          {
            backgroundColor: colors.surfaceElevated,
            borderColor: colors.warning,
            borderRadius: radii.pill,
            paddingHorizontal: spacing.lg,
          },
        ]}
      >
        <Ionicons name="cloud-offline-outline" size={16} color={colors.warning} />
        <Text variant="caption" style={{ marginStart: spacing.sm }}>
          {t('states.offlineTitle')}
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 200 },
  pill: { flexDirection: 'row', alignItems: 'center', height: 34, borderWidth: 1 },
});
