/**
 * The 2FA methods the pending sign-in step accepts (`GET /auth/mfa/challenge`,
 * feat-launch-ui-api-gaps 4-D4) — exactly what `POST /auth/mfa/login` takes, listed in this order.
 * No passkey: at sign-in a passkey is a first factor, never the second.
 */
export const MFA_CHALLENGE_METHOD = {
  TOTP: 'totp',
  RECOVERY_CODE: 'recovery_code',
} as const;

/** One value of {@link MFA_CHALLENGE_METHOD}. */
export type MfaChallengeMethod = (typeof MFA_CHALLENGE_METHOD)[keyof typeof MFA_CHALLENGE_METHOD];

/** The pending 2FA step of a sign-in, read without spending its ticket (4-D3). */
export interface MfaChallenge {
  /** `totp` and / or `recovery_code`, in that order; `[]` only for a person who must use 2FA and has none. */
  methods: MfaChallengeMethod[];
  /** When the ticket ends — 5 minutes after the first factor; reading never extends it. */
  expires_at: Date;
}

/**
 * Email verification-code send result.
 *
 * The raw verification code is intentionally absent — it is dispatched only via
 * `AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED` and the resulting email. Tests use
 * `captureNextVerificationCode` (src/tests/helpers/verification-code.helper.ts) to read it.
 *
 * `messageKey` is translated by the HTTP handler via `translateMessageKeyPayload`
 * before reaching the API response.
 */
export interface EmailSendCodeResult {
  messageKey: string;
  /** Seconds before a new code may be asked for this email (60; 0 where the resend spacing is off). */
  resend_after_seconds: number;
  /** Seconds the sent code stays valid (900 — the 15-minute code lifetime). */
  expires_in_seconds: number;
  /**
   * TEST_MODE-only affordance: the plaintext verification code, echoed so an out-of-process client
   * (a k6 load test; magnozy-fe's code screen on a dev box) can complete the passwordless flow without
   * reading the email. Populated ONLY when `env.TEST_MODE` is on — a `.refine()` forbids
   * `TEST_MODE=true` in production, and no deployed env file sets it (only `pnpm setup:local`, in
   * `.env.local`), so this is always `undefined` outside a test/load run or a dev box. In-process
   * tests should prefer `captureNextVerificationCode`.
   */
  debug_verification_code?: string;
}
