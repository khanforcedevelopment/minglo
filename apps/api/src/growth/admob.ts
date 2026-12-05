import { type KeyObject, createPublicKey, verify } from 'node:crypto';

/**
 * AdMob rewarded-ad server-side verification (SSV). AdMob calls our URL with
 * the reward in the query string and an ECDSA (SHA-256, DER) signature over
 * everything before `&signature=`. `signature` and `key_id` are always the
 * last two parameters. Public keys come from Google and are cached for at
 * most 24 hours, as Google asks.
 */

export const ADMOB_KEYS = Symbol('ADMOB_KEYS');
export const ADMOB_KEYS_URL = 'https://gstatic.com/admob/reward/verifier-keys.json';
const KEY_TTL_MS = 24 * 60 * 60 * 1000;

export interface AdmobKeySource {
  key(keyId: string): Promise<KeyObject | null>;
}

export interface SsvReward {
  adUnit: string;
  userId: string | null;
  customData: string | null;
  rewardItem: string | null;
  rewardAmount: number;
  transactionId: string;
  timestamp: number;
}

/** Parses Google's key list; unknown entries are skipped. */
export function parseAdmobKeys(body: unknown): Map<string, KeyObject> {
  const out = new Map<string, KeyObject>();
  const list = (body as { keys?: unknown })?.keys;
  if (!Array.isArray(list)) return out;
  for (const k of list as Record<string, unknown>[]) {
    const id = k?.keyId;
    try {
      if (typeof k?.pem === 'string') {
        out.set(String(id), createPublicKey(k.pem));
      } else if (typeof k?.base64 === 'string') {
        out.set(
          String(id),
          createPublicKey({ key: Buffer.from(k.base64, 'base64'), format: 'der', type: 'spki' }),
        );
      }
    } catch {
      // A key we cannot read is ignored; callbacks signed with it fail closed.
    }
  }
  return out;
}

export function createAdmobKeySource(
  fetchImpl: typeof fetch = fetch,
  url = ADMOB_KEYS_URL,
): AdmobKeySource {
  let cache: { at: number; keys: Map<string, KeyObject> } | null = null;
  const load = async (force: boolean) => {
    if (!force && cache && Date.now() - cache.at < KEY_TTL_MS) return cache.keys;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`AdMob key fetch failed (${res.status})`);
    cache = { at: Date.now(), keys: parseAdmobKeys(await res.json()) };
    return cache.keys;
  };
  return {
    async key(keyId) {
      const keys = await load(false);
      if (keys.has(keyId)) return keys.get(keyId) ?? null;
      // A new key may have been published since the last fetch.
      return (await load(true)).get(keyId) ?? null;
    },
  };
}

/**
 * Checks the signature on the raw query string (exactly as received, not
 * re-encoded) and returns the reward, or null when it does not verify.
 */
export async function verifySsv(rawQuery: string, keys: AdmobKeySource): Promise<SsvReward | null> {
  const at = rawQuery.indexOf('&signature=');
  if (at <= 0) return null;
  const signed = rawQuery.slice(0, at);
  const tail = new URLSearchParams(rawQuery.slice(at + 1));
  const signature = tail.get('signature');
  const keyId = tail.get('key_id');
  if (!signature || !keyId || !/^\d{1,20}$/.test(keyId)) return null;
  const key = await keys.key(keyId);
  if (!key) return null;
  let ok = false;
  try {
    // Node's base64 decoder accepts both the standard and URL-safe alphabets.
    ok = verify(
      'sha256',
      Buffer.from(signed, 'utf8'),
      { key, dsaEncoding: 'der' },
      Buffer.from(signature, 'base64'),
    );
  } catch {
    ok = false;
  }
  if (!ok) return null;
  const p = new URLSearchParams(signed);
  const transactionId = p.get('transaction_id');
  const amount = Number(p.get('reward_amount') ?? '0');
  if (!transactionId) return null;
  return {
    adUnit: p.get('ad_unit') ?? '',
    userId: p.get('user_id'),
    customData: p.get('custom_data'),
    rewardItem: p.get('reward_item'),
    rewardAmount: Number.isFinite(amount) ? amount : 0,
    transactionId,
    timestamp: Number(p.get('timestamp') ?? '0'),
  };
}
