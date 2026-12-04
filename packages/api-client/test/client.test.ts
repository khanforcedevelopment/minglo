import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, compareVersions, createApiClient, discoverQuery } from '../src/index';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('createApiClient', () => {
  it('sends auth and idempotency headers', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse(200, { ok: true }),
    );
    const client = createApiClient({
      baseUrl: 'http://api.test/',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getAccessToken: () => 'tok',
    });
    await client.request('/v1/x', {
      method: 'POST',
      body: { a: 1 },
      idempotencyKey: 'k'.repeat(16),
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://api.test/v1/x');
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok');
    expect(headers['Idempotency-Key']).toBe('k'.repeat(16));
  });

  it('maps API errors', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Nope', requestId: 'r1' } }),
    );
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(client.health()).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      requestId: 'r1',
    });
  });

  it('maps network failures', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const err = await client.health().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).isNetworkError).toBe(true);
  });
});

describe('compareVersions', () => {
  it('compares semantic versions numerically', () => {
    expect(compareVersions('1.2.10', '1.2.9')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBe(-1);
  });
});

describe('token refresh', () => {
  it('refreshes once on 401 and retries with the new token', async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).Authorization ?? '';
      seen.push(auth);
      return auth === 'Bearer fresh'
        ? jsonResponse(200, { ok: true })
        : jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'x', requestId: 'r' } });
    });
    const refreshAccessToken = vi.fn(async () => 'fresh');
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getAccessToken: () => 'stale',
      refreshAccessToken,
    });
    await expect(client.request('/v1/me')).resolves.toEqual({ ok: true });
    expect(seen).toEqual(['Bearer stale', 'Bearer fresh']);
    expect(refreshAccessToken).toHaveBeenCalledOnce();
  });

  it('never refreshes for anonymous requests and gives up when refresh fails', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(401, { error: { code: 'INVALID_CREDENTIALS', message: 'x', requestId: 'r' } }),
    );
    const refreshAccessToken = vi.fn(async () => null);
    const client = createApiClient({
      baseUrl: 'http://api.test',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getAccessToken: () => 'tok',
      refreshAccessToken,
    });
    await expect(
      client.request('/v1/auth/login/email', { method: 'POST', body: {}, anonymous: true }),
    ).rejects.toBeInstanceOf(ApiClientError);
    expect(refreshAccessToken).not.toHaveBeenCalled();
    expect(
      (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers,
    ).not.toHaveProperty('Authorization');

    await expect(client.request('/v1/me')).rejects.toBeInstanceOf(ApiClientError);
    expect(refreshAccessToken).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('discoverQuery', () => {
  it('joins lists and drops empty or false values', () => {
    expect(
      discoverQuery({
        section: 'nearby',
        countryCodes: ['PK', 'AE'],
        interests: [],
        onlineOnly: false,
        verifiedOnly: true,
        city: '',
      }),
    ).toMatchObject({
      section: 'nearby',
      countryCodes: 'PK,AE',
      interests: undefined,
      onlineOnly: undefined,
      verifiedOnly: true,
      city: undefined,
    });
  });
});
