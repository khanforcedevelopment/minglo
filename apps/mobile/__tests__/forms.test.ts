import { profileSetupSchema, registrationSchema } from '@minglo/validation';

describe('mobile form schemas (shared with backend)', () => {
  it('rejects under-18 profile setup', () => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() - 17);
    const result = profileSetupSchema.safeParse({
      displayName: 'Test',
      dateOfBirth: d.toISOString().slice(0, 10),
      gender: 'woman',
      interestedIn: 'men',
      country: 'PK',
      relationshipGoal: 'long_term',
      interests: ['a', 'b', 'c'],
    });
    expect(result.success).toBe(false);
  });

  it('requires accepted terms on registration', () => {
    expect(
      registrationSchema.safeParse({
        email: 'a@b.co',
        password: 'abcdefgh12',
        confirmPassword: 'abcdefgh12',
        acceptTerms: false,
      }).success,
    ).toBe(false);
  });
});
