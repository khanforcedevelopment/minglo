import { useQueryClient } from '@tanstack/react-query';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Button, Chip, GlassCard, Screen, Text, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { LIVE_KEY, useLiveRoom } from '@/lib/live';
import { useTheme } from '@/theme/ThemeProvider';

const RULES = ['adults', 'nudity', 'private', 'respect'] as const;

/** Title, the live safety rules, camera and microphone permission, then go live. */
export default function GoLive() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const mic = await requestRecordingPermissionsAsync();
      const cam = await ImagePicker.requestCameraPermissionsAsync();
      if (!mic.granted || !cam.granted) {
        setError(t('liveRoom.permissionNeeded'));
        return;
      }
      const join = await api.live.start({ title: title.trim(), acceptRules: true });
      useLiveRoom.getState().enter(join);
      void qc.invalidateQueries({ queryKey: LIVE_KEY });
      router.replace({ pathname: '/live/[id]', params: { id: join.stream.id } });
    } catch (err) {
      setError(describeError(err, t).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll keyboard>
      <ScreenHeader title={t('live.goLive')} />
      <TextField
        label={t('liveRoom.titleLabel')}
        value={title}
        onChangeText={setTitle}
        maxLength={80}
        placeholder={t('liveRoom.titlePlaceholder')}
      />
      <GlassCard style={{ padding: spacing.lg, gap: spacing.sm, marginTop: spacing.lg }}>
        <Text variant="subtitle">{t('liveRoom.rulesTitle')}</Text>
        {RULES.map((r) => (
          <View key={r} style={[styles.rule, { gap: spacing.sm }]}>
            <Text variant="body">•</Text>
            <Text variant="footnote" tone="secondary" style={styles.flex}>
              {t(`liveRoom.rules.${r}`)}
            </Text>
          </View>
        ))}
        <Text variant="caption" tone="muted">
          {t('liveRoom.notRecorded')}
        </Text>
        <Chip
          label={t('liveRoom.acceptRules')}
          icon={accepted ? 'checkbox' : 'square-outline'}
          selected={accepted}
          onPress={() => setAccepted(!accepted)}
        />
      </GlassCard>
      <FormMessage text={error} />
      <View style={{ marginTop: spacing.lg }}>
        <Button
          label={t('live.goLive')}
          icon="radio-outline"
          disabled={!accepted || title.trim().length === 0}
          loading={busy}
          onPress={() => void start()}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rule: { flexDirection: 'row', alignItems: 'flex-start' },
  flex: { flex: 1 },
});
