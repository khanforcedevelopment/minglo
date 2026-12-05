import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';
import { giftArt } from '@/lib/coins';

/** Original round gift artwork: a gradient disc with an icon. */
export function GiftIcon({ animation, size = 44 }: { animation: string; size?: number }) {
  const art = giftArt(animation);
  return (
    <LinearGradient
      colors={art.colors}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.disc, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <Ionicons name={art.icon} size={Math.round(size * 0.5)} color="#fff" />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  disc: { alignItems: 'center', justifyContent: 'center' },
});
