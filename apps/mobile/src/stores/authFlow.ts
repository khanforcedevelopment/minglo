import type { OtpChallengeInfo } from '@minglo/types';
import { create } from 'zustand';

/**
 * In-memory state shared by the multi-screen auth flows. Never persisted:
 * passwords and tokens here disappear when the app closes.
 */
export interface RegistrationDraft {
  method: 'email' | 'phone' | 'social';
  email?: string;
  password?: string;
  phone?: string;
  socialToken?: string;
}

interface AuthFlowState {
  draft: RegistrationDraft | null;
  challenge: OtpChallengeInfo | null;
  challengeReason: 'verify_contact' | 'suspicious_login' | 'otp_login' | 'password_reset' | null;
  mfaToken: string | null;
  setDraft: (draft: RegistrationDraft | null) => void;
  setChallenge: (challenge: OtpChallengeInfo, reason: AuthFlowState['challengeReason']) => void;
  setMfaToken: (token: string | null) => void;
  reset: () => void;
}

export const useAuthFlow = create<AuthFlowState>()((set) => ({
  draft: null,
  challenge: null,
  challengeReason: null,
  mfaToken: null,
  setDraft: (draft) => set({ draft }),
  setChallenge: (challenge, challengeReason) => set({ challenge, challengeReason }),
  setMfaToken: (mfaToken) => set({ mfaToken }),
  reset: () => set({ draft: null, challenge: null, challengeReason: null, mfaToken: null }),
}));
