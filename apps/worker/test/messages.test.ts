import { describe, expect, it } from 'vitest';
import { OTP_LOCALES, otpMessage } from '../src/delivery/messages';

describe('OTP messages', () => {
  it('has every language with the code in each part', () => {
    expect(OTP_LOCALES.sort()).toEqual(['ar', 'en', 'es', 'fr', 'pt', 'ur']);
    for (const l of OTP_LOCALES) {
      const m = otpMessage('login', '482913', l);
      expect(m.text).toContain('482913');
      expect(m.sms).toContain('482913');
      expect(m.subject.length).toBeGreaterThan(5);
      expect(m.sms.length).toBeLessThanOrEqual(70); // one SMS segment even in UCS-2
    }
  });

  it('uses the member language and falls back to English', () => {
    expect(otpMessage('register', '1', 'ar').subject).toBe('تأكيد حسابك في Minglo');
    expect(otpMessage('register', '1', 'fr-CA').subject).toBe('Vérifiez votre compte Minglo');
    expect(otpMessage('register', '1', 'de').subject).toBe('Verify your Minglo account');
    expect(otpMessage('register', '1').subject).toBe('Verify your Minglo account');
  });

  it('warns about new devices on step-up', () => {
    expect(otpMessage('step_up', '1', 'es').text).toMatch(/dispositivo nuevo/);
  });
});
