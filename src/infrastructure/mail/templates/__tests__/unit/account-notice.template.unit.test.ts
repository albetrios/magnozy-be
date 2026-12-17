import { beforeAll, describe, expect, it } from 'vitest';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { accountNoticeTemplate } from '@/infrastructure/mail/templates/account-notice.template.js';

beforeAll(async () => {
  await initializeI18nextForBackgroundWork();
});

describe('accountNoticeTemplate', () => {
  it('wraps a security notice in the v4 layout with the not-you callout', () => {
    const html = accountNoticeTemplate({
      eyebrowKey: 'securityEyebrow',
      headingKey: 'securityNoticeSessionsRevokedHeading',
      bodyKey: 'securityNoticeSessionsRevokedHtml',
      withNotYouCallout: true,
    });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Other sessions signed out');
    expect(html).toContain("This wasn't you?");
    expect(html).toContain('class="mz-callout"');
  });

  it('uses the opening copy as the preheader when none is named, and no callout unless asked', () => {
    const html = accountNoticeTemplate({
      eyebrowKey: 'emailChangeEyebrow',
      headingKey: 'emailChangeAddressTakenHeading',
      bodyKey: 'securityNoticeSessionsRevokedHtml',
    });
    expect(html).toMatch(
      /<div class="preheader"[^>]*>Every other session on your account was just signed out\./,
    );
    expect(html).not.toContain('class="mz-callout"');
  });

  it('renders in the recipient language', () => {
    const html = accountNoticeTemplate({
      eyebrowKey: 'securityEyebrow',
      headingKey: 'securityNoticeEmailChangedHeading',
      bodyKey: 'securityNoticeEmailChangedHtml',
      withNotYouCallout: true,
      locale: 'es',
    });
    expect(html).toContain('<html lang="es">');
    expect(html).toContain('Tu correo de acceso cambió');
    expect(html).toContain('¿No fuiste tú?');
  });
});
