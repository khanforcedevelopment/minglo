import { router } from 'expo-router';
import { I18nManager } from 'react-native';
import { useTranslation } from 'react-i18next';
import { TopBar } from './TopBar';
import { IconButton, Text } from '@/components/ui';

export function ScreenHeader({ title, close }: { title: string; close?: boolean }) {
  const { t } = useTranslation();
  const back = (
    <IconButton
      icon={close ? 'close' : I18nManager.isRTL ? 'arrow-forward' : 'arrow-back'}
      accessibilityLabel={close ? t('common.cancel') : t('common.back')}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
      variant="glass"
    />
  );
  return (
    <TopBar
      left={close ? <Text variant="title2">{title}</Text> : back}
      right={close ? back : <Text variant="subtitle">{title}</Text>}
    />
  );
}
