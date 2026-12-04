/**
 * Platform-agnostic security helpers. Must not import Node-only modules so the
 * mobile app can use the same age rules as the backend.
 */

export const MINIMUM_USER_AGE = 18;

/** Calculates whole years between a date of birth and `now` (UTC calendar based). */
export function calculateAge(dateOfBirth: Date, now: Date = new Date()): number {
  if (Number.isNaN(dateOfBirth.getTime())) {
    throw new Error('Invalid date of birth');
  }
  let age = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dateOfBirth.getUTCDate())) {
    age -= 1;
  }
  return age;
}

/** True only when the person is at least {@link MINIMUM_USER_AGE}. Future dates are never adult. */
export function isAdult(dateOfBirth: Date, now: Date = new Date()): boolean {
  if (dateOfBirth.getTime() > now.getTime()) return false;
  return calculateAge(dateOfBirth, now) >= MINIMUM_USER_AGE;
}

/** Keys whose values must never appear in logs, analytics or error reports. */
export const SENSITIVE_KEYS: readonly string[] = [
  'password',
  'passwordHash',
  'newPassword',
  'currentPassword',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'authorization',
  'cookie',
  'otp',
  'otpCode',
  'verificationCode',
  'secret',
  'apiKey',
  'privateKey',
  'messageBody',
  'body',
  'content',
  'latitude',
  'longitude',
  'phone',
  'phoneNumber',
  'email',
  'dateOfBirth',
  'cardNumber',
  'receipt',
];

export const REDACTED = '[REDACTED]';

/**
 * Returns a deep copy of `value` with sensitive keys replaced by {@link REDACTED}.
 * Key matching is case-insensitive. Handles cycles and limits depth.
 */
export function redactSensitive<T>(
  value: T,
  keys: readonly string[] = SENSITIVE_KEYS,
  maxDepth = 8,
): T {
  const lowered = new Set(keys.map((k) => k.toLowerCase()));
  const seen = new WeakSet<object>();

  const walk = (input: unknown, depth: number): unknown => {
    if (input === null || typeof input !== 'object') return input;
    if (seen.has(input)) return '[Circular]';
    if (depth > maxDepth) return '[MaxDepth]';
    seen.add(input);
    if (Array.isArray(input)) return input.map((item) => walk(item, depth + 1));
    if (input instanceof Date) return new Date(input.getTime());
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = lowered.has(k.toLowerCase()) ? REDACTED : walk(v, depth + 1);
    }
    return out;
  };

  return walk(value, 0) as T;
}

/** Compares two strings in time proportional to the longer one, to avoid timing leaks. */
export function constantTimeEqual(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i += 1) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/** Masks an email for display, e.g. "ali@example.com" -> "a**@example.com". */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return REDACTED;
  return `${local[0]}${'*'.repeat(Math.max(local.length - 1, 2))}@${domain}`;
}

/**
 * Rounds coordinates to a coarse grid (~1.1 km at 2 decimals) so exact user
 * location is never exposed. Use for any value leaving the server.
 */
export function coarsenCoordinate(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Buckets a distance in km so clients cannot triangulate exact positions
 * from repeated precise distance readings.
 */
export function bucketDistanceKm(distanceKm: number): number {
  if (distanceKm < 0 || Number.isNaN(distanceKm)) return 0;
  if (distanceKm < 2) return 1;
  if (distanceKm < 10) return Math.ceil(distanceKm);
  if (distanceKm < 50) return Math.ceil(distanceKm / 5) * 5;
  return Math.ceil(distanceKm / 10) * 10;
}

/**
 * Canonical form used for duplicate-account detection. Lower-cases, and for
 * providers that ignore them, strips dots and `+tags` from the local part.
 */
export function normalizeEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at < 1) return trimmed;
  let local = trimmed.slice(0, at);
  let domain = trimmed.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

/** Small built-in list of throwaway-email domains. Extend via configuration later. */
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  '10minutemail.com',
  'tempmail.com',
  'temp-mail.org',
  'yopmail.com',
  'trashmail.com',
  'getnada.com',
  'sharklasers.com',
  'dispostable.com',
  'throwawaymail.com',
  'maildrop.cc',
]);

export function isDisposableEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

/** Masks an E.164 phone for display: +92•••••4567. */
export function maskPhone(phone: string): string {
  if (phone.length < 7) return '•••';
  return `${phone.slice(0, 3)}${'•'.repeat(Math.max(phone.length - 7, 3))}${phone.slice(-4)}`;
}

/**
 * Detects contact details in free text (bio, prompts) so profiles cannot be
 * used to leak private contact information or move people off-platform early.
 * Catches emails, phone-like digit runs (spaces/dashes allowed), and common
 * messenger handles. Intentionally conservative to limit false positives.
 */
export function containsContactInfo(text: string): boolean {
  const normalized = text.normalize('NFKC');
  if (
    /[A-Z0-9._%+-]+\s*(@|\(at\)|\[at\])\s*[A-Z0-9.-]+\s*(\.|\(dot\)|\[dot\])\s*[A-Z]{2,}/i.test(
      normalized,
    )
  ) {
    return true;
  }
  const digits = normalized.replace(/[\s().-]/g, '');
  if (/\+?\d{8,}/.test(digits)) return true;
  if (
    /\b(whats\s*app|wa\.me|telegram|t\.me|snap(chat)?|insta(gram)?|ig)\s*[:@]\s*\S+/i.test(
      normalized,
    )
  )
    return true;
  return false;
}
