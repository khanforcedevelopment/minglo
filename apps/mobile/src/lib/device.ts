import type { DeviceInfo } from '@minglo/validation';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const INSTALLATION_KEY = 'minglo.installationId';
let cached: string | null = null;

/**
 * Random per-installation id (not a hardware identifier). The server only
 * stores a keyed hash of it, for device management and abuse limits.
 */
async function installationId(): Promise<string> {
  if (cached) return cached;
  let id: string | null = null;
  try {
    id = await SecureStore.getItemAsync(INSTALLATION_KEY);
  } catch {
    id = null;
  }
  if (!id) {
    id = Crypto.randomUUID().replace(/-/g, '');
    try {
      await SecureStore.setItemAsync(INSTALLATION_KEY, id);
    } catch {
      // Keep the in-memory id for this run.
    }
  }
  cached = id;
  return id;
}

export async function getDeviceInfo(): Promise<DeviceInfo> {
  const platform =
    Platform.OS === 'android' || Platform.OS === 'ios' || Platform.OS === 'web'
      ? Platform.OS
      : 'unknown';
  return {
    installationId: await installationId(),
    platform,
    model: Device.modelName?.slice(0, 80) ?? undefined,
    osVersion: Device.osVersion?.slice(0, 40) ?? undefined,
    appVersion: Constants.expoConfig?.version ?? undefined,
  };
}
