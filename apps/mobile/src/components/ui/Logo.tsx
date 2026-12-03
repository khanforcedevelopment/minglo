import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

/** Original Minglo mark: gradient tile with a stylised "m" and a heart spark. */
export function LogoMark({ size = 64 }: { size?: number }) {
  const { gradients } = useTheme();
  return (
    <LinearGradient
      colors={gradients.brandVivid}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.mark, { width: size, height: size, borderRadius: size * 0.3 }]}
      accessibilityLabel="Minglo"
    >
      <Text
        style={{
          color: '#fff',
          fontFamily: 'PlusJakartaSans_800ExtraBold',
          fontSize: size * 0.56,
          lineHeight: size * 0.7,
          marginTop: -size * 0.04,
        }}
      >
        m
      </Text>
      <View style={[styles.spark, { top: size * 0.12, right: size * 0.12 }]}>
        <Ionicons name="heart" size={size * 0.22} color="#fff" />
      </View>
    </LinearGradient>
  );
}

export function Wordmark({ size = 28 }: { size?: number }) {
  return (
    <View style={styles.row}>
      <LogoMark size={size * 1.15} />
      <Text
        variant="title2"
        style={{
          fontSize: size,
          lineHeight: size * 1.25,
          marginStart: 10,
          fontFamily: 'PlusJakartaSans_800ExtraBold',
          letterSpacing: -0.8,
        }}
      >
        minglo
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { alignItems: 'center', justifyContent: 'center' },
  spark: { position: 'absolute' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
