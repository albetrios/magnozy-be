import { DEFAULT_LANGUAGE, type SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import { baseTemplate, translateMailText } from './base.template.js';
import { emailCodeBlock, emailHeading, emailParagraph } from './email-parts.util.js';

/**
 * What a six-digit code email is for (change-sign-in EM10): signing in (the default) or proving a
 * new address during an email change. One code pipeline, two sets of copy.
 */
export const VERIFICATION_CODE_PURPOSE = {
  SIGN_IN: 'sign_in',
  EMAIL_CHANGE: 'email_change',
} as const;

/** One of {@link VERIFICATION_CODE_PURPOSE}'s values. */
export type VerificationCodePurpose =
  (typeof VERIFICATION_CODE_PURPOSE)[keyof typeof VERIFICATION_CODE_PURPOSE];

/** The `mail:` keys of each purpose's subject, eyebrow, heading, preheader and body. */
export const VERIFICATION_CODE_MAIL_KEYS: Record<
  VerificationCodePurpose,
  { subject: string; eyebrow: string; heading: string; preheader: string; body: string }
> = {
  [VERIFICATION_CODE_PURPOSE.SIGN_IN]: {
    subject: 'verificationCodeSubject',
    eyebrow: 'verificationCodeEyebrow',
    heading: 'verificationCodeHeading',
    preheader: 'verificationCodePreheader',
    body: 'verificationCodeBody',
  },
  [VERIFICATION_CODE_PURPOSE.EMAIL_CHANGE]: {
    subject: 'emailChangeCodeSubject',
    eyebrow: 'emailChangeEyebrow',
    heading: 'emailChangeCodeHeading',
    preheader: 'emailChangeCodePreheader',
    body: 'emailChangeCodeBody',
  },
};

/** Template variables for {@link verificationCodeTemplate} — the six-digit code, its TTL in minutes, the recipient's language and what the code is for. */
export interface VerificationCodeTemplateData {
  code: string;
  expiresInMinutes: number;
  locale?: SupportedLanguage;
  /** Chooses the copy; `sign_in` when absent. */
  purpose?: VerificationCodePurpose | undefined;
}

/**
 * Renders the six-digit verification-code HTML email (wrapped in `baseTemplate`): the sign-in code,
 * or the email-change code when `purpose` is `email_change` (change-sign-in EM10).
 * Emitted from the auth-method event handlers when a code is requested.
 *
 * @remarks
 * The code sits in the v4 code block, which HTML-escapes it as defence-in-depth in case the code
 * source ever changes. It is delivered as a code to type (never a clickable link), and it is kept
 * out of the subject and the preheader, which lock screens show to anyone nearby (D-C3); its
 * guess-resistance comes from the large keyspace + short TTL + single-use consume + per-user
 * attempt cap.
 */
export function verificationCodeTemplate(data: VerificationCodeTemplateData): string {
  const locale = data.locale ?? DEFAULT_LANGUAGE;
  const expiresInMinutes = data.expiresInMinutes;
  const keys = VERIFICATION_CODE_MAIL_KEYS[data.purpose ?? VERIFICATION_CODE_PURPOSE.SIGN_IN];
  const isEmailChange = data.purpose === VERIFICATION_CODE_PURPOSE.EMAIL_CHANGE;

  return baseTemplate({
    locale,
    pastel: isEmailChange ? 'sky' : 'lilac',
    eyebrow: translateMailText({ key: keys.eyebrow, locale }),
    title: translateMailText({ key: keys.heading, locale }),
    preheader: translateMailText({ key: keys.preheader, locale, values: { expiresInMinutes } }),
    body: `
      ${emailHeading(translateMailText({ key: keys.heading, locale }))}
      ${emailParagraph({ html: translateMailText({ key: keys.body, locale, values: { expiresInMinutes } }) })}
      ${emailCodeBlock({
        code: data.code,
        caption: translateMailText({
          key: 'codeExpiresCaption',
          locale,
          values: { expiresInMinutes },
        }),
        pastel: isEmailChange ? 'sky' : 'lilac',
      })}
      ${emailParagraph({ html: translateMailText({ key: 'neverShareCode', locale }), muted: true, small: true })}
      ${emailParagraph({ html: translateMailText({ key: 'ignoreIfNotRequested', locale }), muted: true, small: true })}
    `,
  });
}
