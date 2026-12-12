import { describe, expect, it } from 'vitest';
import {
  EnvValidationError,
  apiEnvSchema,
  brand,
  defaultFeatureFlags,
  isRtlLocale,
  parseEnv,
} from '../src/index';

describe('brand', () => {
  it('has the required identity', () => {
    expect(brand.appName).toBe('Minglo');
    expect(brand.androidPackage).toBe('com.minglo.app');
    expect(brand.minimumUserAge).toBe(18);
  });
});

describe('feature flags', () => {
  it('keeps unfinished and compliance-sensitive features off by default', () => {
    for (const flag of Object.values(defaultFeatureFlags)) {
      expect(flag.enabled).toBe(false);
    }
  });
});

const authVars = {
  AUTH_JWT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----',
  AUTH_JWT_PUBLIC_KEY: '-----BEGIN PUBLIC KEY-----\\nabc\\n-----END PUBLIC KEY-----',
  AUTH_HASH_PEPPER: 'x'.repeat(32),
  DATA_SEALING_KEY: 'A'.repeat(43) + '=',
};

describe('parseEnv', () => {
  it('applies defaults and coerces numbers', () => {
    const env = parseEnv(apiEnvSchema, {
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      REDIS_URL: 'redis://localhost:6379',
      API_PORT: '4001',
      CORS_ORIGINS: 'http://a.test, http://b.test',
      GOOGLE_OAUTH_CLIENT_IDS: 'a.apps.googleusercontent.com',
      ...authVars,
    });
    expect(env.API_PORT).toBe(4001);
    expect(env.APP_ENV).toBe('development');
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
    expect(env.ENABLE_API_DOCS).toBe(false);
    expect(env.ACCESS_TOKEN_TTL_SECONDS).toBe(900);
    expect(env.GOOGLE_OAUTH_CLIENT_IDS).toEqual(['a.apps.googleusercontent.com']);
    expect(env.AUTH_JWT_PRIVATE_KEY).toBe(
      '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
    );
    expect(env.CAPTCHA_PROVIDER).toBe('none');
  });

  it('treats empty values as not set', () => {
    const env = parseEnv(apiEnvSchema, {
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      REDIS_URL: 'redis://localhost:6379',
      S3_ENDPOINT: '',
      API_PORT: '',
      ...authVars,
    });
    expect(env.S3_ENDPOINT).toBeUndefined();
    expect(env.API_PORT).toBe(4000);
  });

  it('rejects weak auth secrets', () => {
    expect(() =>
      parseEnv(apiEnvSchema, {
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        REDIS_URL: 'redis://localhost:6379',
        ...authVars,
        AUTH_HASH_PEPPER: 'short',
        DATA_SEALING_KEY: 'bm90LTMyLWJ5dGVz',
      }),
    ).toThrow(/AUTH_HASH_PEPPER[\s\S]*DATA_SEALING_KEY/);
  });

  it('reports missing variables without leaking values', () => {
    try {
      parseEnv(apiEnvSchema, { REDIS_URL: 'not a url', SECRET_THING: 'super-secret' });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError);
      const message = (err as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('REDIS_URL');
      expect(message).not.toContain('super-secret');
      expect(message).not.toContain('not a url');
    }
  });
});

describe('locales', () => {
  it('marks Arabic and Urdu as RTL', () => {
    expect(isRtlLocale('ar')).toBe(true);
    expect(isRtlLocale('ur')).toBe(true);
    expect(isRtlLocale('en')).toBe(false);
  });
});
