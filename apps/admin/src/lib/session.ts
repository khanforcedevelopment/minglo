import 'server-only';
import { cookies } from 'next/headers';

export const SESSION_COOKIE = 'minglo_admin';
const API = () => process.env.ADMIN_API_URL ?? 'http://localhost:4000';

export interface AdminMe {
  id: string;
  role: string;
  permissions: string[];
}

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string; message: string };

/** Calls the API with the admin session from the httpOnly cookie (or a given token). */
export async function adminFetch<T>(
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
): Promise<ApiResult<T>> {
  const token = init.token ?? (await cookies()).get(SESSION_COOKIE)?.value;
  try {
    const res = await fetch(`${API()}${path}`, {
      method: init.method ?? 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
      headers: {
        ...(token ? { authorization: `Admin ${token}` } : {}),
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (res.status === 204) return { ok: true, status: 204, data: undefined as T };
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const err = (json.error ?? {}) as { code?: string; message?: string };
      return {
        ok: false,
        status: res.status,
        code: err.code ?? 'ERROR',
        message: err.message ?? `HTTP ${res.status}`,
      };
    }
    return { ok: true, status: res.status, data: json as T };
  } catch (err) {
    return { ok: false, status: 0, code: 'UNREACHABLE', message: (err as Error).message };
  }
}

export async function setSession(token: string, maxAgeSeconds: number) {
  (await cookies()).set({
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: maxAgeSeconds,
  });
}

export async function clearSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function currentAdmin(): Promise<AdminMe | null> {
  const me = await adminFetch<AdminMe>('/v1/admin/auth/me');
  return me.ok ? me.data : null;
}

export const can = (me: AdminMe | null, permission: string) =>
  !!me && me.permissions.includes(permission);
