import { DEFAULT_LANGUAGE, type SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import { baseTemplate, translateMailText } from './base.template.js';
import { escapeHtml } from './escape-html.util.js';
import { emailButton, emailEntityPanel, emailHeading, emailParagraph } from './email-parts.util.js';

/** Template variables for {@link invitationTemplate} — inviter, target organization, accept URL, TTL and the recipient's language. */
export interface InvitationTemplateData {
  inviterName: string;
  organizationName: string;
  acceptUrl: string;
  expiresInDays: number;
  locale?: SupportedLanguage;
}

/**
 * Renders the membership-invitation HTML email (wrapped in `baseTemplate`). Emitted
 * from `membership-invitation.events` handlers; the `acceptUrl` must already include
 * the signed invitation token so the recipient can complete acceptance.
 *
 * @remarks
 * All user/tenant-controlled and URL values are passed through {@link escapeHtml}
 * before interpolation. `inviterName` and `organizationName` carry display names;
 * `acceptUrl` is server-generated but escaping ensures `&` query-string delimiters
 * are correctly encoded as `&amp;` in HTML attributes and prevents injection if the
 * URL-construction code ever changes. The organization panel escapes its own values; the
 * button is the only link — no printed URL (D-C1).
 */
export function invitationTemplate(data: InvitationTemplateData): string {
  const locale = data.locale ?? DEFAULT_LANGUAGE;
  const inviterName = escapeHtml(data.inviterName);
  const organizationName = escapeHtml(data.organizationName);
  const acceptUrl = escapeHtml(data.acceptUrl);
  const expiresInDays = data.expiresInDays;

  return baseTemplate({
    locale,
    pastel: 'mint',
    eyebrow: translateMailText({ key: 'invitationEyebrow', locale }),
    reason: translateMailText({ key: 'invitationReason', locale }),
    title: translateMailText({
      key: 'invitationTitle',
      locale,
      values: { organizationName: data.organizationName },
    }),
    preheader: translateMailText({
      key: 'invitationPreheader',
      locale,
      values: {
        inviterName: data.inviterName,
        organizationName: data.organizationName,
        expiresInDays,
      },
    }),
    body: `
      ${emailHeading(translateMailText({ key: 'invitationHeading', locale }))}
      ${emailParagraph({ html: translateMailText({ key: 'invitationBody', locale, values: { inviterName, organizationName } }) })}
      ${emailEntityPanel({
        title: data.organizationName,
        subtitle: translateMailText({
          key: 'invitationPanelSubtitle',
          locale,
          values: { inviterName: data.inviterName },
        }),
        pastel: 'mint',
      })}
      ${emailButton({ href: acceptUrl, label: translateMailText({ key: 'invitationAccept', locale }) })}
      ${emailParagraph({ html: translateMailText({ key: 'invitationExpiry', locale, values: { expiresInDays } }), muted: true, small: true })}
      ${emailParagraph({ html: translateMailText({ key: 'invitationIgnore', locale }), muted: true, small: true })}
    `,
  });
}
