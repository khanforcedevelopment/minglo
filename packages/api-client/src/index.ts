import type {
  ApiErrorBody,
  AuthResult,
  AuthUser,
  HealthResponse,
  OtpChallengeInfo,
  PublicAppConfig,
  ReadinessResponse,
  RecoveryCodesResponse,
  SessionInfo,
  TotpSetupResponse,
  VersionResponse,
} from '@minglo/types';
import type {
  AppleLoginRequest,
  EmailLoginRequest,
  ForgotPasswordRequest,
  GoogleLoginRequest,
  MfaVerifyRequest,
  OtpVerifyRequest,
  PhoneLoginRequest,
  RegisterEmailRequest,
  RegisterPhoneRequest,
  ResetPasswordRequest,
  SocialCompleteRequest,
} from '@minglo/validation';

export interface ApiClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  /** Returns the current access token, if any. Tokens are never logged. */
  getAccessToken?: () => string | null | Promise<string | null>;
  fetchImpl?: typeof fetch;
  defaultHeaders?: Record<string, string>;
  /**
   * Called once when an authenticated request gets 401. Should rotate the
   * refresh token (single-flight) and return the new access token, or null
   * when the user must sign in again.
   */
  refreshAccessToken?: () => Promise<string | null>;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly requestId?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Skip the Authorization header (public auth endpoints). */
  anonymous?: boolean;
}

export function createApiClient(options: ApiClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 15_000;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

  async function request<T>(path: string, req: RequestOptions = {}): Promise<T> {
    try {
      return await send<T>(path, req, null);
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        err.status === 401 &&
        !req.anonymous &&
        options.refreshAccessToken
      ) {
        const fresh = await options.refreshAccessToken();
        if (fresh) return send<T>(path, req, fresh);
      }
      throw err;
    }
  }

  async function send<T>(
    path: string,
    req: RequestOptions,
    tokenOverride: string | null,
  ): Promise<T> {
    const url = new URL(`${baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
    for (const [k, v] of Object.entries(req.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...options.defaultHeaders,
    };
    if (req.body !== undefined) headers['Content-Type'] = 'application/json';
    if (req.idempotencyKey) headers['Idempotency-Key'] = req.idempotencyKey;
    const token = req.anonymous ? null : (tokenOverride ?? (await options.getAccessToken?.()));
    if (token) headers.Authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    req.signal?.addEventListener('abort', () => controller.abort(), { once: true });

    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        method: req.method ?? 'GET',
        headers,
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      const aborted = (err as Error).name === 'AbortError';
      throw new ApiClientError(
        aborted ? 'Request timed out' : 'Network request failed',
        0,
        aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    const data: unknown = text ? safeJson(text) : undefined;

    if (!response.ok) {
      const body = data as Partial<ApiErrorBody> | undefined;
      throw new ApiClientError(
        body?.error?.message ?? `Request failed with status ${response.status}`,
        response.status,
        body?.error?.code ?? 'HTTP_ERROR',
        body?.error?.requestId ?? response.headers.get('x-request-id') ?? undefined,
        (body?.error?.details as Record<string, unknown> | undefined) ?? undefined,
      );
    }
    return data as T;
  }

  return {
    request,
    health: () => request<HealthResponse>('/health'),
    ready: () => request<ReadinessResponse>('/ready'),
    version: () => request<VersionResponse>('/v1/version'),
    appConfig: () => request<PublicAppConfig>('/v1/app-config'),
    auth: {
      registerEmail: (body: RegisterEmailRequest) =>
        post<AuthResult>('/v1/auth/register/email', body),
      registerPhone: (body: RegisterPhoneRequest) =>
        post<AuthResult>('/v1/auth/register/phone', body),
      verifyOtp: (body: OtpVerifyRequest) => post<AuthResult>('/v1/auth/otp/verify', body),
      resendOtp: (challengeId: string) =>
        post<OtpChallengeInfo>('/v1/auth/otp/resend', { challengeId }),
      loginEmail: (body: EmailLoginRequest) => post<AuthResult>('/v1/auth/login/email', body),
      loginPhone: (body: PhoneLoginRequest) => post<AuthResult>('/v1/auth/login/phone', body),
      verifyMfa: (body: MfaVerifyRequest) => post<AuthResult>('/v1/auth/mfa/verify', body),
      google: (body: GoogleLoginRequest) => post<AuthResult>('/v1/auth/social/google', body),
      apple: (body: AppleLoginRequest) => post<AuthResult>('/v1/auth/social/apple', body),
      completeSocial: (body: SocialCompleteRequest) =>
        post<AuthResult>('/v1/auth/social/complete', body),
      refresh: (refreshToken: string) => post<AuthResult>('/v1/auth/refresh', { refreshToken }),
      forgotPassword: (body: ForgotPasswordRequest) =>
        post<OtpChallengeInfo>('/v1/auth/password/forgot', body),
      resetPassword: (body: ResetPasswordRequest) =>
        post<{ status: 'ok' }>('/v1/auth/password/reset', body),
      logout: () => request<void>('/v1/auth/logout', { method: 'POST' }),
    },
    me: {
      get: () => request<AuthUser>('/v1/me'),
      sessions: () => request<{ items: SessionInfo[] }>('/v1/me/sessions'),
      revokeSession: (id: string) =>
        request<void>(`/v1/me/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      revokeOtherSessions: () =>
        request<{ revoked: number }>('/v1/me/sessions/revoke-others', { method: 'POST' }),
      changePassword: (currentPassword: string, newPassword: string) =>
        request<void>('/v1/me/password', {
          method: 'POST',
          body: { currentPassword, newPassword },
        }),
      mfaSetup: () => request<TotpSetupResponse>('/v1/me/mfa/totp/setup', { method: 'POST' }),
      mfaEnable: (code: string) =>
        request<RecoveryCodesResponse>('/v1/me/mfa/totp/enable', {
          method: 'POST',
          body: { code },
        }),
      mfaDisable: (code: string) =>
        request<void>('/v1/me/mfa/totp/disable', { method: 'POST', body: { code } }),
      regenerateRecoveryCodes: (code: string) =>
        request<RecoveryCodesResponse>('/v1/me/mfa/recovery-codes', {
          method: 'POST',
          body: { code },
        }),
      startEmailChange: (email: string) =>
        request<OtpChallengeInfo>('/v1/me/email', { method: 'POST', body: { email } }),
      confirmEmailChange: (challengeId: string, code: string) =>
        request<AuthUser>('/v1/me/email/verify', { method: 'POST', body: { challengeId, code } }),
      startPhoneChange: (phone: string) =>
        request<OtpChallengeInfo>('/v1/me/phone', { method: 'POST', body: { phone } }),
      confirmPhoneChange: (challengeId: string, code: string) =>
        request<AuthUser>('/v1/me/phone/verify', { method: 'POST', body: { challengeId, code } }),
      requestDeletion: (body: { password?: string; reason?: string }) =>
        request<{ scheduledFor: string }>('/v1/me/deletion', { method: 'POST', body }),
      cancelDeletion: () =>
        request<{ cancelled: boolean }>('/v1/me/deletion', { method: 'DELETE' }),
    },
  };

  function post<T>(path: string, body: unknown): Promise<T> {
    return request<T>(path, { method: 'POST', body, anonymous: true });
  }
}

export type ApiClient = ReturnType<typeof createApiClient>;

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Compares dotted versions ("1.2.10" > "1.2.9"). Returns -1, 0 or 1. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}
