import { escapeHtml } from './escape-html.util.js';

/**
 * The brand's v4 design tokens every email is drawn with — copied from the v4 product prototype
 * (change-email-design-2026-12-17-ozkr, D-B1). Hex only: Outlook ignores `rgba()` and `color-mix()`,
 * so the v4 translucent lines and tints are pre-mixed over white.
 */
export const EMAIL_COLOR = {
  ink: '#1E1730',
  primary: '#2A1F4D',
  onPrimary: '#FFFFFF',
  primaryDeep: '#3D2A8C',
  muted: '#5A5270',
  faint: '#7A7290',
  line: '#E2E1E4',
  lineSoft: '#F1F0F2',
  paper: '#F6F3FA',
  canvas: '#EFEAF7',
  card: '#FFFFFF',
  danger: '#C0283C',
  dangerTint: '#F9EAEC',
  dangerLine: '#EFC4CA',
} as const;

/** The v4 pastels, each with the ink that goes on it (text is always ink on a pastel, never pastel on white). */
export const EMAIL_PASTEL = {
  lilac: { fill: '#CDBDFF', soft: '#EEE8FF', ink: '#2E1F73' },
  mint: { fill: '#B4EBCB', soft: '#DDF6E8', ink: '#0B4A2E' },
  butter: { fill: '#FFE58A', soft: '#FFF5C9', ink: '#5C4300' },
  blush: { fill: '#FFC2D4', soft: '#FFE4EC', ink: '#7A1639' },
  sky: { fill: '#BFD9FF', soft: '#E3EEFF', ink: '#1B3F8C' },
} as const;

/** One of {@link EMAIL_PASTEL}'s names — the one pastel an email's card carries. */
export type EmailPastel = keyof typeof EMAIL_PASTEL;

/** The v4 type stacks: each names the v4 face first and degrades to system fonts (D-B4). */
export const EMAIL_FONT = {
  display:
    "'Bricolage Grotesque','Trebuchet MS',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif",
  body: "'Hanken Grotesk',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
  mono: "'DM Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,'Courier New',monospace",
} as const;

/**
 * The email heading — Bricolage Grotesque ExtraBold with the v4's tight tracking.
 *
 * @remarks `text` is trusted HTML: escape any untrusted value in it at the caller.
 */
export function emailHeading(text: string): string {
  return `<h1 class="mz-heading" style="margin:0 0 14px;font-family:${EMAIL_FONT.display};font-size:30px;line-height:1.1;font-weight:800;letter-spacing:-1.1px;color:${EMAIL_COLOR.ink};">${text}</h1>`;
}

/**
 * One body paragraph in the v4 body face.
 *
 * @remarks `html` is trusted HTML: escape any untrusted value in it at the caller.
 */
export function emailParagraph({
  html,
  muted = false,
  small = false,
}: {
  html: string;
  muted?: boolean;
  small?: boolean;
}): string {
  const color = muted ? EMAIL_COLOR.muted : EMAIL_COLOR.ink;
  const size = small ? '13px' : '16px';
  const lineHeight = small ? '1.5' : '1.6';
  return `<p class="${muted ? 'mz-muted' : 'mz-text'}" style="margin:0 0 16px;font-family:${EMAIL_FONT.body};font-size:${size};line-height:${lineHeight};color:${color};">${html}</p>`;
}

/**
 * Gives every bare `<p>` and `<strong>` of a translated HTML block (the security notice copy)
 * the v4 inline styles, so copy written as plain paragraphs looks like the rest of the email.
 *
 * @remarks `html` is trusted locale copy; it is not escaped here.
 */
export function styleCopyBlock(html: string): string {
  return html
    .replace(
      /<p>/g,
      `<p class="mz-text" style="margin:0 0 16px;font-family:${EMAIL_FONT.body};font-size:16px;line-height:1.6;color:${EMAIL_COLOR.ink};">`,
    )
    .replace(/<strong>/g, `<strong style="font-weight:700;">`);
}

/**
 * The v4 primary button (plum, white text, 52 px tall, radius 16) as a bulletproof table button,
 * with no printed URL under it (D-C1).
 *
 * @remarks `href` must already be HTML-escaped; `label` is trusted copy.
 */
export function emailButton({ href, label }: { href: string; label: string }): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin:28px 0 8px;">
  <tr>
    <td align="center" bgcolor="${EMAIL_COLOR.primary}" class="mz-button-cell" style="border-radius:16px;background:${EMAIL_COLOR.primary};">
      <a href="${href}" target="_blank" class="mz-button" style="display:block;padding:16px 24px;font-family:${EMAIL_FONT.body};font-size:16px;line-height:20px;font-weight:700;color:${EMAIL_COLOR.onPrimary};text-decoration:none;border-radius:16px;">${label}&nbsp;&rarr;</a>
    </td>
  </tr>
</table>`;
}

/**
 * The one-time code panel: the code in large spaced DM Mono on the email's pastel, with its
 * lifetime under it. The code stays text to type, never a link.
 *
 * @remarks The code is HTML-escaped here; `caption` is trusted copy.
 */
export function emailCodeBlock({
  code,
  caption,
  pastel = 'lilac',
}: {
  code: string;
  caption: string;
  pastel?: EmailPastel;
}): string {
  const tone = EMAIL_PASTEL[pastel];
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin:28px 0 24px;">
  <tr>
    <td align="center" bgcolor="${tone.soft}" class="mz-code-cell" style="padding:28px 16px 22px;border-radius:20px;background:${tone.soft};border:1.5px dashed ${tone.fill};">
      <div class="mz-code" style="font-family:${EMAIL_FONT.mono};font-size:40px;line-height:44px;font-weight:500;letter-spacing:12px;padding-left:12px;color:${EMAIL_COLOR.ink};">${escapeHtml(code)}</div>
      <div class="mz-code-caption" style="margin-top:12px;font-family:${EMAIL_FONT.mono};font-size:11px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:${tone.ink};">${caption}</div>
    </td>
  </tr>
</table>`;
}

/**
 * A warning callout in the v4 danger tint — the security notices' "This wasn't you?".
 *
 * @remarks `title` and `html` are trusted copy.
 */
export function emailCallout({ title, html }: { title: string; html: string }): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin:24px 0 4px;">
  <tr>
    <td bgcolor="${EMAIL_COLOR.dangerTint}" class="mz-callout" style="padding:18px 20px;border-radius:16px;background:${EMAIL_COLOR.dangerTint};border:1px solid ${EMAIL_COLOR.dangerLine};">
      <div class="mz-callout-title" style="margin:0 0 6px;font-family:${EMAIL_FONT.body};font-size:15px;line-height:1.4;font-weight:700;color:${EMAIL_COLOR.danger};">&#9888;&nbsp;${title}</div>
      <div class="mz-text" style="font-family:${EMAIL_FONT.body};font-size:14px;line-height:1.55;color:${EMAIL_COLOR.ink};">${html}</div>
    </td>
  </tr>
</table>`;
}

/** Splits a text into characters as a reader sees them. */
const CHARACTERS = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * A nested v4 panel naming who and what (the invitation's organization and inviter): a tilted
 * pastel initial tile, a title and a muted line.
 *
 * @remarks `title` and `subtitle` are HTML-escaped here; the tile shows the title's first
 * character as a reader sees it — an emoji, a flag or a family whole, never half of one.
 */
export function emailEntityPanel({
  title,
  subtitle,
  pastel = 'mint',
}: {
  title: string;
  subtitle: string;
  pastel?: EmailPastel;
}): string {
  const tone = EMAIL_PASTEL[pastel];
  const [first] = CHARACTERS.segment(title.trim());
  const initial = escapeHtml((first?.segment ?? '?').toUpperCase());
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin:24px 0 8px;">
  <tr>
    <td bgcolor="${EMAIL_COLOR.paper}" class="mz-panel" style="padding:16px 18px;border-radius:18px;background:${EMAIL_COLOR.paper};border:1px solid ${EMAIL_COLOR.line};">
      <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
        <tr>
          <td width="52" valign="middle" style="width:52px;">
            <div style="width:44px;height:44px;line-height:44px;text-align:center;border-radius:14px;background:${tone.fill};border:1.5px solid ${EMAIL_COLOR.ink};font-family:${EMAIL_FONT.display};font-size:20px;font-weight:800;color:${EMAIL_COLOR.ink};transform:rotate(-4deg);">${initial}</div>
          </td>
          <td valign="middle" style="padding-left:8px;">
            <div class="mz-text" style="font-family:${EMAIL_FONT.display};font-size:18px;line-height:1.25;font-weight:800;letter-spacing:-0.4px;color:${EMAIL_COLOR.ink};">${escapeHtml(title)}</div>
            <div class="mz-muted" style="margin-top:2px;font-family:${EMAIL_FONT.body};font-size:13px;line-height:1.4;color:${EMAIL_COLOR.muted};">${escapeHtml(subtitle)}</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;
}
