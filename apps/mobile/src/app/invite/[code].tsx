import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { analytics, savePendingInvite } from '@/lib/growth';
import { normalizeInviteCode } from '@/lib/growthCore';
import { useSession } from '@/stores/session';

/**
 * Opened from an invite link (`minglo://invite/CODE` or `https://<domain>/i/CODE`).
 * The code is kept until the person has an account, then used once.
 */
export default function InviteLink() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const status = useSession((s) => s.status);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const c = normalizeInviteCode(String(code ?? ''));
    if (c) analytics.track('invite.opened');
    void (c ? savePendingInvite(c, 'link') : Promise.resolve()).then(() => setSaved(true));
  }, [code]);
  if (!saved) return <View />;
  return <Redirect href={status === 'signedIn' ? '/(tabs)/match' : '/(auth)/welcome'} />;
}
