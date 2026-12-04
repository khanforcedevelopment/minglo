import { describe, expect, it } from 'vitest';
import {
  redeemPromoSchema,
  revenueCatWebhookSchema,
  liveListQuerySchema,
  liveModerateSchema,
  startLiveSchema,
  callListQuerySchema,
  endCallSchema,
  startCallSchema,
  discoverQuerySchema,
  matchFiltersSchema,
  reportUserSchema,
  swipeSchema,
  cursorPaginationSchema,
  dateOfBirthSchema,
  emailSchema,
  forgotPasswordRequestSchema,
  mfaVerifyRequestSchema,
  registerEmailRequestSchema,
  fieldErrors,
  idempotencyKeySchema,
  otpSchema,
  passwordSchema,
  phoneSchema,
  profileSetupSchema,
  registrationSchema,
  commentSchema,
  createPostSchema,
  extractHashtags,
} from '../src/index';

function yearsAgo(years: number, extraDays = 0): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + extraDays);
  return d.toISOString().slice(0, 10);
}

describe('validation schemas', () => {
  it('normalises emails', () => {
    expect(emailSchema.parse('  Ali@Example.COM ')).toBe('ali@example.com');
    expect(emailSchema.safeParse('nope').success).toBe(false);
  });

  it('enforces password policy', () => {
    expect(passwordSchema.safeParse('short1').success).toBe(false);
    expect(passwordSchema.safeParse('longpassword').success).toBe(false);
    expect(passwordSchema.safeParse('longpassword1').success).toBe(true);
  });

  it('validates phone and OTP formats', () => {
    expect(phoneSchema.safeParse('+923001234567').success).toBe(true);
    expect(phoneSchema.safeParse('03001234567').success).toBe(false);
    expect(otpSchema.safeParse('123456').success).toBe(true);
    expect(otpSchema.safeParse('12345a').success).toBe(false);
  });

  it('blocks users under 18', () => {
    expect(dateOfBirthSchema.safeParse(yearsAgo(18, 1)).success).toBe(false);
    expect(dateOfBirthSchema.safeParse(yearsAgo(18, -1)).success).toBe(true);
    expect(dateOfBirthSchema.safeParse('2000-02-31').success).toBe(false);
    expect(dateOfBirthSchema.safeParse('31/01/2000').success).toBe(false);
  });

  it('requires matching passwords and accepted terms', () => {
    const result = registrationSchema.safeParse({
      email: 'a@b.com',
      password: 'longpassword1',
      confirmPassword: 'different1234',
      acceptTerms: false,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = fieldErrors(result.error);
      expect(errors.confirmPassword).toBe('Passwords do not match');
      expect(errors.acceptTerms).toBeDefined();
    }
  });

  it('validates profile setup', () => {
    const ok = profileSetupSchema.safeParse({
      displayName: 'Ayesha',
      dateOfBirth: yearsAgo(25),
      gender: 'woman',
      interestedIn: 'men',
      country: 'PK',
      relationshipGoal: 'long_term',
      interests: ['travel', 'music', 'coffee'],
    });
    expect(ok.success).toBe(true);
  });

  it('bounds pagination and idempotency keys', () => {
    expect(cursorPaginationSchema.parse({}).limit).toBe(20);
    expect(cursorPaginationSchema.safeParse({ limit: 1000 }).success).toBe(false);
    expect(idempotencyKeySchema.safeParse('0190f5c2-7a51-7cc0-b2a4-6a0d1b8a3c11').success).toBe(
      true,
    );
    expect(idempotencyKeySchema.safeParse('short').success).toBe(false);
  });
});

describe('auth request schemas', () => {
  const base = {
    displayName: 'Sara',
    dateOfBirth: '1996-04-12',
    gender: 'woman',
    countryCode: 'PK',
    preferences: { interestedIn: 'men', ageMin: 22, ageMax: 35, maxDistanceKm: 40 },
    acceptTerms: true,
    email: 'sara@example.com',
    password: 'Strong-pass-12',
    device: { installationId: 'abcdefghijklmnop1234', platform: 'android' },
  };

  it('accepts a complete email registration', () => {
    expect(registerEmailRequestSchema.safeParse(base).success).toBe(true);
  });

  it('requires accepted terms, an adult birth date and a valid device id', () => {
    expect(registerEmailRequestSchema.safeParse({ ...base, acceptTerms: false }).success).toBe(
      false,
    );
    expect(
      registerEmailRequestSchema.safeParse({ ...base, dateOfBirth: '2012-01-01' }).success,
    ).toBe(false);
    expect(
      registerEmailRequestSchema.safeParse({
        ...base,
        device: { installationId: 'short', platform: 'android' },
      }).success,
    ).toBe(false);
    expect(
      registerEmailRequestSchema.safeParse({
        ...base,
        preferences: { ...base.preferences, ageMin: 40, ageMax: 30 },
      }).success,
    ).toBe(false);
  });

  it('takes exactly one of authenticator code or recovery code', () => {
    const mfaToken = 'x'.repeat(40);
    expect(mfaVerifyRequestSchema.safeParse({ mfaToken, code: '123456' }).success).toBe(true);
    expect(mfaVerifyRequestSchema.safeParse({ mfaToken }).success).toBe(false);
    expect(
      mfaVerifyRequestSchema.safeParse({ mfaToken, code: '123456', recoveryCode: 'ABCDE-FGHIJ' })
        .success,
    ).toBe(false);
  });

  it('takes exactly one of email or phone for password recovery', () => {
    expect(forgotPasswordRequestSchema.safeParse({ email: 'a@example.com' }).success).toBe(true);
    expect(forgotPasswordRequestSchema.safeParse({ phone: '+923001234567' }).success).toBe(true);
    expect(forgotPasswordRequestSchema.safeParse({}).success).toBe(false);
    expect(
      forgotPasswordRequestSchema.safeParse({ email: 'a@example.com', phone: '+923001234567' })
        .success,
    ).toBe(false);
  });
});

describe('match schemas', () => {
  const id = '0190a1b2-0000-7000-8000-00000000000a';
  it('accepts only known swipe actions and rejects extra fields', () => {
    expect(swipeSchema.safeParse({ targetId: id, action: 'super_like' }).success).toBe(true);
    expect(swipeSchema.safeParse({ targetId: id, action: 'love' }).success).toBe(false);
    expect(swipeSchema.safeParse({ targetId: id, action: 'like', match: true }).success).toBe(
      false,
    );
  });

  it('defaults report context and caps details', () => {
    const r = reportUserSchema.parse({ userId: id, reason: 'spam_scam' });
    expect(r.context).toBe('profile');
    expect(r.alsoBlock).toBe(false);
    expect(
      reportUserSchema.safeParse({ userId: id, reason: 'other', details: 'x'.repeat(1001) })
        .success,
    ).toBe(false);
  });

  it('limits filter goals', () => {
    expect(matchFiltersSchema.safeParse({ relationshipGoals: ['long_term'] }).success).toBe(true);
    expect(matchFiltersSchema.safeParse({ relationshipGoals: ['forever'] }).success).toBe(false);
  });
});

describe('discover query', () => {
  it('parses comma lists and booleans from the query string', () => {
    const q = discoverQuerySchema.parse({
      section: 'nearby',
      countryCodes: 'PK,AE',
      onlineOnly: 'true',
      ageMin: '25',
    });
    expect(q).toMatchObject({
      section: 'nearby',
      mode: 'dating',
      limit: 20,
      countryCodes: ['PK', 'AE'],
      onlineOnly: true,
      ageMin: 25,
    });
  });

  it('rejects unknown sections, inverted ages and extra keys', () => {
    expect(discoverQuerySchema.safeParse({ section: 'everyone' }).success).toBe(false);
    expect(discoverQuerySchema.safeParse({ ageMin: '40', ageMax: '30' }).success).toBe(false);
    expect(discoverQuerySchema.safeParse({ admin: 'true' }).success).toBe(false);
  });
});

describe('social schemas', () => {
  it('needs text or media and caps attachments', () => {
    expect(createPostSchema.safeParse({}).success).toBe(false);
    expect(createPostSchema.safeParse({ body: '   ' }).success).toBe(false);
    const ok = createPostSchema.parse({ body: 'Hello' });
    expect(ok.visibility).toBe('public');
    expect(ok.mediaUploadIds).toEqual([]);
    const ids = Array.from({ length: 11 }, () => '0190a1b2-0000-7000-8000-000000000001');
    expect(createPostSchema.safeParse({ mediaUploadIds: ids }).success).toBe(false);
    expect(createPostSchema.safeParse({ body: 'x', visibility: 'secret' }).success).toBe(false);
    expect(createPostSchema.safeParse({ body: 'x', authorId: 'someone' }).success).toBe(false);
  });

  it('extracts lowercase hashtags once, ignoring number-only tags', () => {
    expect(extractHashtags('Chai #Karachi #karachi #2024 #chai_time')).toEqual([
      'karachi',
      'chai_time',
    ]);
  });

  it('limits comments', () => {
    expect(commentSchema.safeParse({ body: '' }).success).toBe(false);
    expect(commentSchema.safeParse({ body: 'x'.repeat(1001) }).success).toBe(false);
  });
});

describe('call schemas', () => {
  it('accepts a call start and rejects unknown kinds', () => {
    const conversationId = '0190a1b2-0000-7000-8000-0000000000c1';
    expect(startCallSchema.safeParse({ conversationId, kind: 'video' }).success).toBe(true);
    expect(startCallSchema.safeParse({ conversationId, kind: 'screen' }).success).toBe(false);
    expect(startCallSchema.safeParse({ conversationId: 'x', kind: 'audio' }).success).toBe(false);
  });

  it('defaults the end reason and bounds the quality report', () => {
    expect(endCallSchema.parse({})).toEqual({ reason: 'hangup' });
    expect(endCallSchema.safeParse({ worstQuality: 9 }).success).toBe(false);
    expect(endCallSchema.safeParse({ reason: 'recorded' }).success).toBe(false);
  });

  it('parses the missed-calls filter', () => {
    expect(callListQuerySchema.parse({ missed: 'true' }).missed).toBe(true);
    expect(callListQuerySchema.parse({}).missed).toBeFalsy();
  });
});

describe('live schemas', () => {
  it('requires a title and the safety rules to go live', () => {
    expect(startLiveSchema.safeParse({ title: 'Hi', acceptRules: true }).success).toBe(true);
    expect(startLiveSchema.safeParse({ title: 'Hi', acceptRules: false }).success).toBe(false);
    expect(startLiveSchema.safeParse({ title: '  ', acceptRules: true }).success).toBe(false);
  });

  it('defaults the discovery tab and checks country codes', () => {
    expect(liveListQuerySchema.parse({}).tab).toBe('popular');
    expect(liveListQuerySchema.safeParse({ country: 'pk' }).success).toBe(false);
    expect(liveListQuerySchema.safeParse({ country: 'PK', tab: 'nearby' }).success).toBe(true);
  });

  it('allows only host moderation actions', () => {
    const userId = '0190a1b2-0000-7000-8000-0000000000c1';
    expect(liveModerateSchema.safeParse({ action: 'mute', userId }).success).toBe(true);
    expect(liveModerateSchema.safeParse({ action: 'terminate', userId }).success).toBe(false);
  });
});

describe('membership schemas', () => {
  it('normalizes promo codes and rejects odd ones', () => {
    expect(redeemPromoSchema.parse({ code: ' welcome-vip ' })).toEqual({ code: 'WELCOME-VIP' });
    expect(redeemPromoSchema.safeParse({ code: 'ab' }).success).toBe(false);
    expect(redeemPromoSchema.safeParse({ code: 'DROP TABLE' }).success).toBe(false);
    expect(redeemPromoSchema.safeParse({ code: 'OK-CODE', tier: 'vip' }).success).toBe(false);
  });

  it('accepts RevenueCat events with unknown fields and needs an id and type', () => {
    const ok = revenueCatWebhookSchema.safeParse({
      api_version: '1.0',
      event: { id: 'e1', type: 'SOMETHING_NEW', brand_new_field: 1, app_user_id: 'u' },
    });
    expect(ok.success).toBe(true);
    expect(revenueCatWebhookSchema.safeParse({ event: { type: 'RENEWAL' } }).success).toBe(false);
    expect(
      revenueCatWebhookSchema.safeParse({ event: { id: 'e', type: 'X', price: 'free' } }).success,
    ).toBe(false);
  });
});
