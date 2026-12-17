import i18next from 'i18next';
import { DEFAULT_LANGUAGE, type SupportedLanguage } from '@/shared/constants/i18n.constants.js';
import { PROJECT_BRAND_NAME } from '@/shared/constants/project-identity.constants.js';
import { escapeHtml } from './escape-html.util.js';
import { EMAIL_COLOR, EMAIL_FONT, EMAIL_PASTEL, type EmailPastel } from './email-parts.util.js';

/**
 * One line of email copy from the `mail` namespace, in `locale`. `{{brandName}}` is always
 * available to the copy (the project's brand name), so no locale file spells the brand out.
 *
 * @remarks
 * Values are inserted as given (i18next's own escaping is off): escape every untrusted value with
 * {@link escapeHtml} first when the line lands in HTML. Plain-text lines (a subject, the title and
 * preheader the base template escapes itself) take raw values.
 */
export function translateMailText({
  key,
  locale,
  values = {},
}: {
  key: string;
  locale: SupportedLanguage;
  values?: Record<string, string | number> | undefined;
}): string {
  return i18next.t(`mail:${key}`, {
    lng: locale,
    brandName: PROJECT_BRAND_NAME,
    ...values,
    interpolation: { escapeValue: false },
  });
}

/** Invisible filler after the preheader so the inbox preview does not run on into the body copy. */
const PREHEADER_FILLER = '&#8199;&#847;&zwnj;&nbsp;'.repeat(40);

/** The `<head>` styles: mobile sizing and the v4 dark theme for clients that honour them. */
const LAYOUT_STYLES = `
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    body { margin: 0 !important; padding: 0 !important; width: 100% !important; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { border-collapse: separate; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    a { text-decoration: none; }
    .mz-button:hover { opacity: 0.92; }
    @media only screen and (max-width: 620px) {
      .mz-container { width: 100% !important; }
      .mz-page-pad { padding: 20px 12px 32px !important; }
      .mz-card-pad { padding: 32px 24px 28px !important; }
      .mz-footer-pad { padding: 24px 12px 0 !important; }
      .mz-heading { font-size: 26px !important; letter-spacing: -0.8px !important; }
      .mz-code { font-size: 32px !important; letter-spacing: 8px !important; padding-left: 8px !important; }
    }
    @media (prefers-color-scheme: dark) {
      .mz-body, .mz-page { background: #15111F !important; background-image: none !important; }
      .mz-card { background: #1F1930 !important; border-color: #3A3349 !important; }
      .mz-heading, .mz-text, .mz-wordmark { color: #F3EEFF !important; }
      .mz-muted { color: #B9B0CE !important; }
      .mz-faint { color: #8F86A8 !important; }
      .mz-rule { border-color: #3A3349 !important; }
      .mz-panel { background: #15111F !important; border-color: #3A3349 !important; }
      .mz-code-cell { background: #2B2443 !important; border-color: #5A4C8C !important; }
      .mz-code { color: #F3EEFF !important; }
      .mz-code-caption { color: #CDBDFF !important; }
      .mz-button-cell { background: #CDBDFF !important; }
      .mz-button { color: #1E1730 !important; }
      .mz-callout { background: #3A1E28 !important; border-color: #6B2C3A !important; }
      .mz-callout-title { color: #FF8A8A !important; }
    }`;

/**
 * The brand lockup: the tilted lilac→blush tile and the lowercase wordmark (v4 prototype). Drawn
 * with a table cell and text — no image request, nothing to invert (D-B3).
 */
function brandLockup({ tileSize, fontSize }: { tileSize: number; fontSize: number }): string {
  const wordmark = PROJECT_BRAND_NAME.toLowerCase();
  const initial = wordmark.charAt(0);
  const tileRadius = Math.round(tileSize * 0.32);
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0">
  <tr>
    <td width="${tileSize}" height="${tileSize}" align="center" valign="middle" bgcolor="${EMAIL_PASTEL.lilac.fill}" style="width:${tileSize}px;height:${tileSize}px;border-radius:${tileRadius}px;background:${EMAIL_PASTEL.lilac.fill};background-image:linear-gradient(135deg,${EMAIL_PASTEL.lilac.fill},${EMAIL_PASTEL.blush.fill});transform:rotate(-5deg);font-family:${EMAIL_FONT.display};font-size:${Math.round(tileSize * 0.58)}px;line-height:${tileSize}px;font-weight:800;color:${EMAIL_COLOR.ink};">${initial}</td>
    <td style="padding-left:10px;font-family:${EMAIL_FONT.display};font-size:${fontSize}px;line-height:${tileSize}px;font-weight:800;letter-spacing:-0.6px;color:${EMAIL_COLOR.ink};" class="mz-wordmark">${wordmark}</td>
  </tr>
</table>`;
}

/**
 * Shared HTML email layout — the brand's v4 look every transactional email renders through
 * (change-email-design-2026-12-17-ozkr): the brand lockup, a white card with the v4 gradient edge,
 * an eyebrow in the email's one pastel, the caller's body, and a footer that says why the email
 * was sent.
 *
 * @remarks
 * - **Escaping:** `title`, `preheader`, `eyebrow`, `reason` and `footerText` are HTML-escaped inside
 *   this wrapper, so callers may pass raw user/tenant strings without double-encoding. `body` is
 *   trusted HTML composed by the caller — any user/tenant values interpolated into `body` must still
 *   be escaped at the caller site (see `escapeHtml` and `invitationTemplate`). Audit reference:
 *   2026-06-03 finding #13 (close the implicit escaping contract).
 * - **Clients:** a 600 px table layout with inline styles on every element that matters, so Gmail
 *   and Outlook render it without the `<head>` styles; those add only the phone sizing and the v4
 *   dark theme (Apple Mail, Outlook.com). Fonts name the v4 faces and fall back to system stacks.
 */
export function baseTemplate(options: {
  title: string;
  preheader?: string;
  body: string;
  /** The small uppercase label above the heading (what kind of email this is). */
  eyebrow?: string;
  /** The email's one pastel (v4: one pastel per card); lilac when absent. */
  pastel?: EmailPastel;
  /** Why the recipient got this email; the generic account line when absent. */
  reason?: string;
  footerText?: string;
  /** The recipient's language: the `lang` attribute and the default footer. */
  locale?: SupportedLanguage;
}): string {
  const { title, preheader, body, eyebrow, footerText } = options;
  const locale = options.locale ?? DEFAULT_LANGUAGE;
  const tone = EMAIL_PASTEL[options.pastel ?? 'lilac'];

  const safeTitle = escapeHtml(title);
  const safePreheader = preheader !== undefined ? escapeHtml(preheader) : undefined;
  const safeReason = escapeHtml(
    options.reason ?? translateMailText({ key: 'footerReasonAccount', locale }),
  );
  const safeFooterText = escapeHtml(
    footerText ?? translateMailText({ key: 'automatedFooter', locale }),
  );
  const safeTagline = escapeHtml(translateMailText({ key: 'footerTagline', locale }));

  const eyebrowRow = eyebrow
    ? `<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
                    <tr>
                      <td bgcolor="${tone.soft}" style="padding:6px 12px 6px 10px;border-radius:999px;background:${tone.soft};border:1px solid ${tone.fill};font-family:${EMAIL_FONT.mono};font-size:11px;line-height:14px;font-weight:500;letter-spacing:1px;text-transform:uppercase;color:${tone.ink};"><span style="color:${tone.ink};">&#9679;</span>&nbsp;&nbsp;${escapeHtml(eyebrow)}</td>
                    </tr>
                  </table>`
    : '';

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${safeTitle}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700..800&amp;family=Hanken+Grotesk:wght@400;600;700&amp;family=DM+Mono:wght@400;500&amp;display=swap" rel="stylesheet">
  <style>${LAYOUT_STYLES}
  </style>
</head>
<body class="mz-body" style="margin:0;padding:0;background:${EMAIL_COLOR.paper};">
  ${safePreheader ? `<div class="preheader" style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${safePreheader}${PREHEADER_FILLER}</div>` : ''}
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" bgcolor="${EMAIL_COLOR.paper}" class="mz-page" style="background:${EMAIL_COLOR.paper};background-image:radial-gradient(700px 420px at 96% -8%, #DDF3E6, ${EMAIL_COLOR.paper} 62%),radial-gradient(640px 420px at -6% 104%, #FBE1E9, ${EMAIL_COLOR.paper} 60%);">
    <tr>
      <td align="center" class="mz-page-pad" style="padding:40px 16px 48px;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="600" class="mz-container" style="width:600px;max-width:600px;">
          <tr>
            <td style="padding:0 8px 22px;">${brandLockup({ tileSize: 34, fontSize: 22 })}</td>
          </tr>
          <tr>
            <td bgcolor="${EMAIL_COLOR.card}" class="mz-card" style="background:${EMAIL_COLOR.card};border:1px solid ${EMAIL_COLOR.line};border-radius:24px;overflow:hidden;box-shadow:0 1px 2px rgba(20,12,40,0.06),0 24px 48px -24px rgba(20,12,40,0.22);">
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td height="6" bgcolor="${EMAIL_PASTEL.lilac.fill}" style="height:6px;line-height:6px;font-size:0;border-radius:24px 24px 0 0;background:${EMAIL_PASTEL.lilac.fill};background-image:linear-gradient(90deg,${EMAIL_PASTEL.lilac.fill},${EMAIL_PASTEL.blush.fill} 55%,${EMAIL_PASTEL.butter.fill});">&nbsp;</td>
                </tr>
                <tr>
                  <td class="mz-card-pad" style="padding:40px 48px 36px;">
                  ${eyebrowRow}
                  ${body}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="mz-footer-pad" style="padding:28px 8px 0;">
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td style="padding:0 0 16px;border-bottom:1px solid ${EMAIL_COLOR.line};" class="mz-rule">
                    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
                      <tr>
                        <td valign="middle">${brandLockup({ tileSize: 22, fontSize: 15 })}</td>
                        <td valign="middle" align="right" class="mz-muted" style="font-family:${EMAIL_FONT.body};font-size:13px;line-height:22px;color:${EMAIL_COLOR.muted};">${safeTagline}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td class="mz-muted" style="padding:16px 0 6px;font-family:${EMAIL_FONT.body};font-size:12.5px;line-height:1.6;color:${EMAIL_COLOR.muted};">${safeReason}</td>
                </tr>
                <tr>
                  <td class="mz-faint" style="font-family:${EMAIL_FONT.mono};font-size:11px;line-height:1.6;letter-spacing:0.3px;color:${EMAIL_COLOR.faint};">${safeFooterText}</td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
