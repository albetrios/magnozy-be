import { DEFAULT_LANGUAGE, type SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import { baseTemplate, translateMailText } from './base.template.js';
import { escapeHtml } from './escape-html.util.js';
import { emailButton, emailHeading, emailParagraph } from './email-parts.util.js';

/** Template variables for {@link emailConfirmLinkTemplate} — the confirm link, its lifetime in hours and the recipient's language. */
export interface EmailConfirmLinkTemplateData {
  confirmUrl: string;
  expiresInHours: number;
  locale?: SupportedLanguage;
}

/**
 * Renders the confirm-your-email HTML email (wrapped in `baseTemplate`) — feat-instagram-dm-sending
 * UN6. Emitted from the auth-method event handlers when a signed-in person asks for the link.
 *
 * @remarks
 * The `confirmUrl` is server-built (`<FRONTEND_URL>/confirm-email?token=<token>`) but still passed
 * through {@link escapeHtml} so a `&` in the address is encoded for the HTML attribute. The button is
 * the only link — no printed URL (D-C1).
 */
export function emailConfirmLinkTemplate(data: EmailConfirmLinkTemplateData): string {
  const locale = data.locale ?? DEFAULT_LANGUAGE;
  const confirmUrl = escapeHtml(data.confirmUrl);
  const expiresInHours = data.expiresInHours;

  return baseTemplate({
    locale,
    pastel: 'mint',
    eyebrow: translateMailText({ key: 'emailConfirmEyebrow', locale }),
    title: translateMailText({ key: 'emailConfirmHeading', locale }),
    preheader: translateMailText({
      key: 'emailConfirmPreheader',
      locale,
      values: { expiresInHours },
    }),
    body: `
      ${emailHeading(translateMailText({ key: 'emailConfirmHeading', locale }))}
      ${emailParagraph({ html: translateMailText({ key: 'emailConfirmBody', locale, values: { expiresInHours } }) })}
      ${emailButton({ href: confirmUrl, label: translateMailText({ key: 'emailConfirmButton', locale }) })}
      ${emailParagraph({ html: translateMailText({ key: 'ignoreIfNotRequested', locale }), muted: true, small: true })}
    `,
  });
}
