import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { TopBar } from '@/components/TopBar';
import {
  Avatar,
  IconButton,
  ListGroup,
  ListItem,
  PressableScale,
  Screen,
  Text,
} from '@/components/ui';
import { useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';

export default function ProfileScreen() {
  const user = useSession((st) => st.user);
  const { t } = useTranslation();
  const { colors, gradients, radii, spacing } = useTheme();
  // No signed-in user exists until Phase 2; completion shows the empty starting point.
  const completion = 0;

  const displayName = user?.displayName ?? t('profile.previewName');

  return (
    <Screen scroll>
      <TopBar
        title={t('profile.title')}
        right={
          <IconButton
            icon="settings-outline"
            accessibilityLabel={t('profile.settings')}
            onPress={() => router.push('/settings')}
            variant="glass"
          />
        }
      />
      <Animated.View entering={FadeInDown.duration(400)} style={styles.center}>
        <Avatar name={displayName} size={112} ring />
        <Text variant="title2" style={{ marginTop: spacing.md }}>
          {displayName}
        </Text>
        <Text variant="footnote" tone="muted" style={{ marginTop: 2 }}>
          {t('profile.completion', { percent: completion })}
        </Text>
        <View
          style={[
            styles.track,
            {
              backgroundColor: colors.surfaceElevated,
              borderRadius: radii.pill,
              marginTop: spacing.sm,
            },
          ]}
        >
          <View
            style={[
              styles.fill,
              {
                width: `${Math.max(completion, 4)}%`,
                backgroundColor: colors.accent,
                borderRadius: radii.pill,
              },
            ]}
          />
        </View>
      </Animated.View>

      <Animated.View entering={FadeInDown.delay(100).duration(400)}>
        <PressableScale
          onPress={() => router.push('/subscription')}
          scaleTo={0.98}
          accessibilityLabel={t('profile.getGold')}
          style={{ marginTop: spacing.xxl }}
        >
          <LinearGradient
            colors={gradients.aurora}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.card, { borderRadius: radii.xl, padding: spacing.xl }]}
          >
            <View style={styles.row}>
              <LinearGradient colors={gradients.gold} style={styles.crown}>
                <Ionicons name="diamond" size={20} color="#3B2A00" />
              </LinearGradient>
              <View style={[styles.flex, { marginStart: spacing.md }]}>
                <Text variant="subtitle" tone="onBrand">
                  {t('profile.getGold')}
                </Text>
                <Text variant="footnote" style={{ color: 'rgba(255,255,255,0.82)' }}>
                  {t('profile.goldBody')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#fff" />
            </View>
          </LinearGradient>
        </PressableScale>
      </Animated.View>

      <View style={{ marginTop: spacing.xl }}>
        <ListGroup>
          <ListItem
            icon="create-outline"
            title={t('profile.editProfile')}
            subtitle={t('common.comingSoon')}
            disabled
          />
          <ListItem
            icon="wallet-outline"
            title={t('profile.wallet')}
            onPress={() => router.push('/wallet')}
          />
          <ListItem
            icon="notifications-outline"
            title={t('profile.notifications')}
            onPress={() => router.push('/notifications')}
          />
          <ListItem
            icon="settings-outline"
            title={t('profile.settings')}
            onPress={() => router.push('/settings')}
          />
        </ListGroup>
        <ListGroup>
          <ListItem
            icon="shield-checkmark-outline"
            title={t('profile.safety')}
            subtitle={t('common.comingSoon')}
            disabled
          />
          <ListItem
            icon="help-buoy-outline"
            title={t('profile.help')}
            subtitle={t('common.comingSoon')}
            disabled
          />
        </ListGroup>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', marginTop: 8 },
  track: { width: 180, height: 6, overflow: 'hidden' },
  fill: { height: 6 },
  card: { overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center' },
  crown: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1 },
});
