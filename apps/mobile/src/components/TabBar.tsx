import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PressableScale, Text } from '@/components/ui';
import { useUnreadCount } from '@/lib/messaging';
import { useTheme } from '@/theme/ThemeProvider';

const ICONS: Record<string, [keyof typeof Ionicons.glyphMap, keyof typeof Ionicons.glyphMap]> = {
  match: ['flame', 'flame-outline'],
  discover: ['compass', 'compass-outline'],
  feed: ['newspaper', 'newspaper-outline'],
  live: ['radio', 'radio-outline'],
  messages: ['chatbubbles', 'chatbubbles-outline'],
  profile: ['person-circle', 'person-circle-outline'],
};

function TabItem({
  focused,
  label,
  name,
  badge,
  onPress,
}: {
  focused: boolean;
  label: string;
  name: string;
  badge?: number;
  onPress: () => void;
}) {
  const { colors, gradients, motion } = useTheme();
  const icons = ICONS[name] ?? ['ellipse', 'ellipse-outline'];
  const pill = useAnimatedStyle(() => ({
    opacity: withSpring(focused ? 1 : 0, motion.spring.gentle),
    transform: [{ scale: withSpring(focused ? 1 : 0.6, motion.spring.snappy) }],
  }));
  return (
    <PressableScale
      onPress={onPress}
      haptic="selection"
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
      style={styles.item}
      testID={`tab-${name}`}
    >
      <View style={styles.iconWrap}>
        <Animated.View style={[StyleSheet.absoluteFill, pill]}>
          <LinearGradient
            colors={gradients.brand}
            style={styles.pill}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          />
        </Animated.View>
        <Ionicons
          name={focused ? icons[0] : icons[1]}
          size={22}
          color={focused ? colors.textOnBrand : colors.tabIconInactive}
        />
        {badge ? (
          <View style={[styles.badge, { backgroundColor: colors.accent }]}>
            <Text variant="caption" tone="onBrand" style={styles.badgeText}>
              {badge > 99 ? '99+' : badge}
            </Text>
          </View>
        ) : null}
      </View>
      <Text
        variant="caption"
        style={{
          color: focused ? colors.tabIconActive : colors.tabIconInactive,
          fontSize: 11,
          marginTop: 2,
        }}
        numberOfLines={1}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

/** Floating glass tab bar with animated active indicator. */
export function TabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const { colors, radii, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const unread = useUnreadCount();
  return (
    <View
      style={[styles.outer, { paddingBottom: Math.max(insets.bottom, 10) }]}
      pointerEvents="box-none"
    >
      <View style={[styles.bar, { borderRadius: radii.xl, borderColor: colors.border }]}>
        <BlurView
          intensity={40}
          tint={scheme === 'dark' ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.tabBar }]} />
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const options = descriptors[route.key]?.options;
          const label = typeof options?.title === 'string' ? options.title : route.name;
          return (
            <TabItem
              key={route.key}
              name={route.name}
              label={label}
              focused={focused}
              badge={route.name === 'messages' ? unread : undefined}
              onPress={() => {
                const event = emitter.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!focused && !event.defaultPrevented) navigateToTab(route.key);
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 14 },
  bar: {
    flexDirection: 'row',
    height: 68,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', height: '100%' },
  iconWrap: { width: 46, height: 30, alignItems: 'center', justifyContent: 'center' },
  pill: { flex: 1, borderRadius: 15 },
  badge: {
    position: 'absolute',
    top: -4,
    right: 2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10, lineHeight: 12 },
});
