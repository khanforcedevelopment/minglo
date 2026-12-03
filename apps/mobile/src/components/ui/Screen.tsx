import { LinearGradient } from 'expo-linear-gradient';
import { type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { type Edge, SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';

export interface ScreenProps {
  children: ReactNode;
  scroll?: boolean;
  /** Adds the subtle brand glow behind content. */
  glow?: boolean;
  edges?: Edge[];
  contentStyle?: ViewStyle;
  keyboard?: boolean;
  padded?: boolean;
}

export function Screen({
  children,
  scroll,
  glow = true,
  edges = ['top'],
  contentStyle,
  keyboard,
  padded = true,
}: ScreenProps) {
  const { colors, spacing, scheme } = useTheme();
  const padding = padded ? { paddingHorizontal: spacing.xl } : null;

  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[styles.scroll, padding, contentStyle]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flex, padding, contentStyle]}>{children}</View>
  );

  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      {glow ? (
        <LinearGradient
          pointerEvents="none"
          colors={
            scheme === 'dark'
              ? ['rgba(108,43,217,0.26)', 'rgba(216,27,116,0.08)', 'rgba(216,27,116,0)']
              : ['rgba(108,43,217,0.10)', 'rgba(216,27,116,0.04)', 'rgba(216,27,116,0)']
          }
          locations={[0, 0.55, 1]}
          start={{ x: 0.2, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.glow}
        />
      ) : null}
      <SafeAreaView edges={edges} style={styles.flex}>
        {keyboard ? (
          <KeyboardAvoidingView
            style={styles.flex}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            {body}
          </KeyboardAvoidingView>
        ) : (
          body
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1, paddingBottom: 120 },
  glow: { position: 'absolute', top: 0, left: 0, right: 0, height: 420 },
});
