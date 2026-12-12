import { emailSchema, passwordSchema, phoneSchema } from '@minglo/validation';
import type { SessionInfo } from '@minglo/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FormMessage } from '@/components/FormMessage';
import { ScreenHeader } from '@/components/ScreenHeader';
import {
  Button,
  GlassCard,
  ListGroup,
  ListItem,
  Screen,
  Skeleton,
  Text,
  TextField,
} from '@/components/ui';
import { api } from '@/lib/api';
import { describeError } from '@/lib/auth';
import { useAuthFlow } from '@/stores/authFlow';
import { signOutLocally, useSession } from '@/stores/session';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDate as formatLocaleDate } from '@/lib/format';

type Panel = null | 'email' | 'phone' | 'password' | 'mfaSetup' | 'mfaDisable' | 'delete';

/** Account & security: contacts, signed-in devices, two-step verification, password, deletion. */
export default function Security() {
  const { t, i18n } = useTranslation();
  const { spacing } = useTheme();
  const queryClient = useQueryClient();
  const user = useSession((s) => s.user);
  const setUser = useSession((s) => s.setUser);
  const setChallenge = useAuthFlow((s) => s.setChallenge);
  const [panel, setPanel] = useState<Panel>(null);
  const [value, setValue] = useState('');
  const [value2, setValue2] = useState('');
  const [message, setMessage] = useState<{ text: string; tone: 'danger' | 'success' } | null>(null);
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const fresh = await api.me.get();
      setUser(fresh);
      return fresh;
    },
  });
  const sessions = useQuery({ queryKey: ['me', 'sessions'], queryFn: () => api.me.sessions() });
  const account = me.data ?? user;

  const open = (next: Panel) => {
    setPanel(panel === next ? null : next);
    setValue('');
    setValue2('');
    setMessage(null);
  };
  const fail = (err: unknown) =>
    setMessage({ text: describeError(err, t).message, tone: 'danger' });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['me'] });
  };

  const revoke = useMutation({
    mutationFn: (id: string) => api.me.revokeSession(id),
    onSuccess: refresh,
    onError: fail,
  });
  const revokeOthers = useMutation({
    mutationFn: () => api.me.revokeOtherSessions(),
    onSuccess: refresh,
    onError: fail,
  });

  const startContact = async (channel: 'email' | 'phone') => {
    const parsed = (channel === 'email' ? emailSchema : phoneSchema).safeParse(value);
    if (!parsed.success) {
      setMessage({ text: parsed.error.issues[0]?.message ?? '', tone: 'danger' });
      return;
    }
    try {
      const challenge =
        channel === 'email'
          ? await api.me.startEmailChange(parsed.data)
          : await api.me.startPhoneChange(parsed.data);
      setChallenge(challenge, 'verify_contact');
      setPanel(null);
      router.push('/(auth)/verify-otp');
    } catch (err) {
      fail(err);
    }
  };

  const changePassword = async () => {
    const parsed = passwordSchema.safeParse(value2);
    if (!parsed.success) {
      setMessage({ text: parsed.error.issues[0]?.message ?? '', tone: 'danger' });
      return;
    }
    try {
      await api.me.changePassword(value, value2);
      setPanel(null);
      setMessage({ text: t('security.passwordChanged'), tone: 'success' });
      refresh();
    } catch (err) {
      fail(err);
    }
  };

  const beginMfa = async () => {
    open('mfaSetup');
    try {
      setMfaSetup(await api.me.mfaSetup());
    } catch (err) {
      fail(err);
    }
  };

  const enableMfa = async () => {
    try {
      const res = await api.me.mfaEnable(value);
      setRecoveryCodes(res.recoveryCodes);
      setMfaSetup(null);
      setPanel(null);
      refresh();
    } catch (err) {
      fail(err);
    }
  };

  const disableMfa = async () => {
    try {
      await api.me.mfaDisable(value.trim());
      setPanel(null);
      refresh();
    } catch (err) {
      fail(err);
    }
  };

  const requestDeletion = async () => {
    try {
      await api.me.requestDeletion(account?.hasPassword ? { password: value } : {});
      setPanel(null);
      refresh();
    } catch (err) {
      fail(err);
    }
  };

  const cancelDeletion = async () => {
    try {
      await api.me.cancelDeletion();
      refresh();
    } catch (err) {
      fail(err);
    }
  };

  const formatDate = (iso: string) => formatLocaleDate(iso, i18n.language);
  const deviceTitle = (s: SessionInfo) =>
    [s.deviceModel ?? s.platform ?? '—', s.current ? `· ${t('security.thisDevice')}` : '']
      .join(' ')
      .trim();

  return (
    <Screen scroll keyboard>
      <ScreenHeader title={t('security.title')} />
      <FormMessage text={message?.text ?? null} tone={message?.tone} />

      {account?.deletionScheduledFor ? (
        <GlassCard style={{ marginBottom: spacing.lg, padding: spacing.lg, gap: spacing.md }}>
          <Text variant="bodyStrong" tone="danger">
            {t('security.deleteScheduled', { date: formatDate(account.deletionScheduledFor) })}
          </Text>
          <Button
            label={t('security.cancelDeletion')}
            variant="secondary"
            size="md"
            onPress={() => void cancelDeletion()}
          />
        </GlassCard>
      ) : null}

      {recoveryCodes ? (
        <GlassCard style={{ marginBottom: spacing.lg, padding: spacing.lg, gap: spacing.sm }}>
          <Text variant="title3">{t('security.recoveryTitle')}</Text>
          <Text variant="footnote" tone="secondary">
            {t('security.recoveryBody')}
          </Text>
          <View style={styles.codes}>
            {recoveryCodes.map((c) => (
              <Text key={c} variant="bodyStrong" selectable style={styles.code}>
                {c}
              </Text>
            ))}
          </View>
          <Button label={t('common.done')} size="md" onPress={() => setRecoveryCodes(null)} />
        </GlassCard>
      ) : null}

      <ListGroup title={t('settings.account')}>
        <ListItem
          icon="mail-outline"
          title={account?.email ?? t('security.emailLabel')}
          subtitle={
            account?.email
              ? account.emailVerified
                ? t('security.verified')
                : t('security.notVerified')
              : undefined
          }
          onPress={() => open('email')}
        />
        {panel === 'email' ? (
          <Inline>
            <TextField
              label={t('auth.email')}
              value={value}
              onChangeText={setValue}
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <Button
              label={t('authFlow.sendCode')}
              size="md"
              onPress={() => void startContact('email')}
            />
          </Inline>
        ) : null}
        <ListItem
          icon="call-outline"
          title={account?.phone ?? t('security.phoneLabel')}
          subtitle={
            account?.phone
              ? account.phoneVerified
                ? t('security.verified')
                : t('security.notVerified')
              : undefined
          }
          onPress={() => open('phone')}
        />
        {panel === 'phone' ? (
          <Inline>
            <TextField
              label={t('authFlow.phone')}
              value={value}
              onChangeText={(v) => setValue(v.replace(/[^\d+]/g, ''))}
              keyboardType="phone-pad"
            />
            <Button
              label={t('authFlow.sendCode')}
              size="md"
              onPress={() => void startContact('phone')}
            />
          </Inline>
        ) : null}
        <ListItem
          icon="key-outline"
          title={t('security.changePassword')}
          onPress={() => open('password')}
        />
        {panel === 'password' ? (
          <Inline>
            {account?.hasPassword ? (
              <TextField
                label={t('security.currentPassword')}
                secure
                value={value}
                onChangeText={setValue}
                autoComplete="current-password"
              />
            ) : null}
            <TextField
              label={t('authFlow.newPassword')}
              secure
              value={value2}
              onChangeText={setValue2}
              autoComplete="new-password"
            />
            <Button label={t('common.save')} size="md" onPress={() => void changePassword()} />
          </Inline>
        ) : null}
      </ListGroup>

      <ListGroup title={t('security.mfa')}>
        <ListItem
          icon="shield-checkmark-outline"
          title={t('security.mfa')}
          right={
            <Text variant="footnote" tone={account?.mfaEnabled ? 'success' : 'muted'}>
              {account?.mfaEnabled ? t('security.mfaOn') : t('security.mfaOff')}
            </Text>
          }
          onPress={() => (account?.mfaEnabled ? open('mfaDisable') : void beginMfa())}
        />
        {panel === 'mfaSetup' && mfaSetup ? (
          <Inline>
            <Text variant="footnote" tone="secondary">
              {t('security.mfaSetupBody')}
            </Text>
            <Text variant="caption" tone="muted">
              {t('security.secretKey')}
            </Text>
            <Text variant="bodyStrong" selectable style={styles.code}>
              {mfaSetup.secret.replace(/(.{4})/g, '$1 ').trim()}
            </Text>
            <Button
              label={t('security.openAuthenticator')}
              variant="secondary"
              size="md"
              onPress={() => void Linking.openURL(mfaSetup.otpauthUrl).catch(() => undefined)}
            />
            <TextField
              label={t('authFlow.mfaSubtitle')}
              value={value}
              onChangeText={setValue}
              keyboardType="number-pad"
              maxLength={6}
            />
            <Button
              label={t('security.enable')}
              size="md"
              disabled={value.length !== 6}
              onPress={() => void enableMfa()}
            />
          </Inline>
        ) : null}
        {panel === 'mfaDisable' ? (
          <Inline>
            <Text variant="footnote" tone="secondary">
              {t('security.disablePrompt')}
            </Text>
            <TextField
              label={t('authFlow.recoveryCode')}
              value={value}
              onChangeText={setValue}
              autoCapitalize="none"
            />
            <Button
              label={t('security.disable')}
              variant="secondary"
              size="md"
              onPress={() => void disableMfa()}
            />
          </Inline>
        ) : null}
      </ListGroup>

      <ListGroup title={t('security.devices')}>
        {sessions.isLoading ? (
          <View style={{ padding: spacing.lg }}>
            <Skeleton height={44} />
          </View>
        ) : (
          (sessions.data?.items ?? []).map((s) => (
            <ListItem
              key={s.id}
              icon={
                s.platform === 'ios'
                  ? 'logo-apple'
                  : s.platform === 'android'
                    ? 'logo-android'
                    : 'phone-portrait-outline'
              }
              title={deviceTitle(s)}
              subtitle={t('security.lastActive', { date: formatDate(s.lastUsedAt) })}
              right={
                s.current ? undefined : (
                  <Button
                    label={t('security.signOutDevice')}
                    variant="ghost"
                    size="sm"
                    onPress={() => revoke.mutate(s.id)}
                  />
                )
              }
            />
          ))
        )}
        <ListItem
          icon="exit-outline"
          title={t('security.signOutOthers')}
          onPress={() => revokeOthers.mutate()}
        />
      </ListGroup>

      <ListGroup>
        <ListItem
          icon="trash-outline"
          title={t('security.deleteTitle')}
          destructive
          onPress={() => open('delete')}
        />
        {panel === 'delete' ? (
          <Inline>
            <Text variant="footnote" tone="secondary">
              {t('security.deleteBody', { days: 30 })}
            </Text>
            {account?.hasPassword ? (
              <TextField
                label={t('security.passwordToConfirm')}
                secure
                value={value}
                onChangeText={setValue}
              />
            ) : null}
            <Button
              label={t('security.deleteConfirm')}
              variant="danger"
              size="md"
              onPress={() => void requestDeletion()}
            />
          </Inline>
        ) : null}
      </ListGroup>

      <Button
        label={t('settings.logout')}
        variant="ghost"
        onPress={() =>
          void api.auth
            .logout()
            .catch(() => undefined)
            .then(signOutLocally)
            .then(() => router.replace('/(auth)/welcome'))
        }
      />
    </Screen>
  );
}

function Inline({ children }: { children: React.ReactNode }) {
  const { spacing } = useTheme();
  return (
    <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.sm }}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  codes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  code: { fontVariant: ['tabular-nums'], letterSpacing: 1 },
});
