type Purpose =
  | 'register'
  | 'login'
  | 'step_up'
  | 'password_reset'
  | 'verify_email'
  | 'verify_phone'
  | 'account_deletion';

const SUBJECTS: Record<Purpose, string> = {
  register: 'Verify your Minglo account',
  login: 'Your Minglo sign-in code',
  step_up: 'Confirm it is you signing in to Minglo',
  password_reset: 'Reset your Minglo password',
  verify_email: 'Verify your email for Minglo',
  verify_phone: 'Verify your phone for Minglo',
  account_deletion: 'Confirm your Minglo account deletion',
};

/**
 * Plain-text OTP messages. Every message tells the user never to share the
 * code. Localised templates arrive with the notifications phase; English is
 * used for all locales until professionally translated copy exists.
 */
export function otpMessage(
  purpose: Purpose,
  code: string,
): { subject: string; text: string; sms: string } {
  const subject = SUBJECTS[purpose] ?? 'Your Minglo code';
  const warning =
    purpose === 'step_up'
      ? 'We noticed a sign-in from a new device. If this was not you, change your password now.'
      : 'If you did not request this, you can ignore this message.';
  return {
    subject,
    text: `Your Minglo code is ${code}. It expires in 10 minutes. Never share this code with anyone — Minglo staff will never ask for it.\n\n${warning}`,
    sms: `Minglo code: ${code}. Do not share it with anyone. Expires in 10 min.`,
  };
}
