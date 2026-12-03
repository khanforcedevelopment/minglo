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

describe('parseEnv', () => {
  it('applies defaults and coerces numbers', () => {
    const env = parseEnv(apiEnvSchema, {
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      REDIS_URL: 'redis://localhost:6379',
      API_PORT: '4001',
      CORS_ORIGINS: 'http://a.test, http://b.test',
    });
    expect(env.API_PORT).toBe(4001);
    expect(env.APP_ENV).toBe('development');
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
    expect(env.ENABLE_API_DOCS).toBe(false);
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
