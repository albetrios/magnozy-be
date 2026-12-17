import { DEFAULT_LANGUAGE, type SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import { baseTemplate, translateMailText } from './base.template.js';
import {
  emailCallout,
  emailHeading,
  styleCopyBlock,
  type EmailPastel,
} from './email-parts.util.js';

/** Template variables for {@link accountNoticeTemplate} — the `mail:` keys of its parts and the recipient's language. */
export interface AccountNoticeTemplateData {
  /** The `mail:` key of the small label above the heading. */
  eyebrowKey: string;
  /** The `mail:` key of the heading (and the document title). */
  headingKey: string;
  /** The `mail:` key of the opening copy — trusted locale HTML made of `<p>` paragraphs. */
  bodyKey: string;
  /** The `mail:` key of the inbox preview line; the opening copy's text when absent. */
  preheaderKey?: string | undefined;
  /** Adds the "This wasn't you?" warning callout (the security notices). */
  withNotYouCallout?: boolean | undefined;
  /** The card's one pastel; blush when absent. */
  pastel?: EmailPastel | undefined;
  locale?: SupportedLanguage | undefined;
}

/**
 * Renders an account notice in the v4 layout — the four security notices (A-1) and the email-change
 * "this address already has an account" email (change-sign-in EM3). These were sent as a bare
 * `<p>` fragment before change-email-design-2026-12-17-ozkr (D-B2).
 *
 * @remarks
 * Every part is translated locale copy — no user or tenant value is interpolated, so nothing here
 * needs escaping; the copy's bare `<p>` / `<strong>` tags take the v4 inline styles through
 * {@link styleCopyBlock}.
 */
export function accountNoticeTemplate(data: AccountNoticeTemplateData): string {
  const locale = data.locale ?? DEFAULT_LANGUAGE;
  const heading = translateMailText({ key: data.headingKey, locale });
  const bodyHtml = translateMailText({ key: data.bodyKey, locale });
  const preheader =
    data.preheaderKey !== undefined
      ? translateMailText({ key: data.preheaderKey, locale })
      : bodyHtml
          .split('<')
          .map((part, index) => (index === 0 ? part : part.slice(part.indexOf('>') + 1)))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
  const callout = data.withNotYouCallout
    ? emailCallout({
        title: translateMailText({ key: 'securityNoticeNotYouTitle', locale }),
        html: translateMailText({ key: 'securityNoticeNotYouHtml', locale }).replace(/<\/?p>/g, ''),
      })
    : '';

  return baseTemplate({
    locale,
    pastel: data.pastel ?? 'blush',
    eyebrow: translateMailText({ key: data.eyebrowKey, locale }),
    title: heading,
    preheader,
    body: `
      ${emailHeading(heading)}
      ${styleCopyBlock(bodyHtml)}
      ${callout}
    `,
  });
}
