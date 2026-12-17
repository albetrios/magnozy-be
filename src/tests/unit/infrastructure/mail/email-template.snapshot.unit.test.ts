import { describe, it, expect, beforeAll } from 'vitest';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { verificationCodeTemplate } from '@/infrastructure/mail/templates/verification-code.template.js';
import { invitationTemplate } from '@/infrastructure/mail/templates/invitation.template.js';
import { emailConfirmLinkTemplate } from '@/infrastructure/mail/templates/email-confirm-link.template.js';
import { accountNoticeTemplate } from '@/infrastructure/mail/templates/account-notice.template.js';
import { buildNotificationEmailHtml } from '@/domains/notify/sub-domains/notification/workers/notification-email-content.js';

// Email copy comes from the locale files, as in the API and the worker.
beforeAll(async () => {
  await initializeI18nextForBackgroundWork();
});

const SECURITY_NOTICES = [
  'FactorEnrolled',
  'RecoveryCodesChanged',
  'EmailChanged',
  'SessionsRevoked',
] as const;

// change-email-design-2026-12-17-ozkr: one snapshot per outgoing email (E1–E10), all on the v4 layout.
describe('mail templates (snapshots)', () => {
  it('E1 sign-in code matches snapshot', () => {
    expect(verificationCodeTemplate({ code: 'AB2CD3', expiresInMinutes: 15 })).toMatchSnapshot();
  });

  it('E2 email-change code matches snapshot', () => {
    expect(
      verificationCodeTemplate({ code: 'AB2CD3', expiresInMinutes: 15, purpose: 'email_change' }),
    ).toMatchSnapshot();
  });

  it('E3 address already has an account matches snapshot', () => {
    expect(
      accountNoticeTemplate({
        eyebrowKey: 'emailChangeEyebrow',
        headingKey: 'emailChangeAddressTakenHeading',
        bodyKey: 'emailChangeAddressTakenHtml',
        preheaderKey: 'emailChangeAddressTakenPreheader',
        pastel: 'sky',
      }),
    ).toMatchSnapshot();
  });

  it('E4 confirm email matches snapshot', () => {
    expect(
      emailConfirmLinkTemplate({
        confirmUrl: 'https://app.example.com/confirm-email?token=abc',
        expiresInHours: 24,
      }),
    ).toMatchSnapshot();
  });

  it('E5 team invitation matches snapshot', () => {
    const html = invitationTemplate({
      organizationName: 'Acme Corp',
      inviterName: 'Jane Doe',
      acceptUrl: 'https://app.example.com/invite/abc',
      expiresInDays: 7,
    });
    expect(html).toMatchSnapshot();
  });

  it.each(SECURITY_NOTICES)('E6–E9 security notice %s matches snapshot', (notice) => {
    expect(
      accountNoticeTemplate({
        eyebrowKey: 'securityEyebrow',
        headingKey: `securityNotice${notice}Heading`,
        bodyKey: `securityNotice${notice}Html`,
        withNotYouCallout: true,
        pastel: 'blush',
      }),
    ).toMatchSnapshot();
  });

  it('E10 notification email matches snapshot', () => {
    expect(
      buildNotificationEmailHtml({
        title: 'Automation stopped',
        message: 'Its post was deleted.',
        actionUrl: 'https://app.example.com/automations/aut_x',
      }),
    ).toMatchSnapshot();
  });

  it.each(['sign_in', 'email_change'] as const)(
    'keeps the %s code out of the inbox preview (D-C3)',
    (purpose) => {
      const codeEmail = verificationCodeTemplate({ code: 'ZX9QW8', expiresInMinutes: 15, purpose });
      const preheader = codeEmail.match(/<div class="preheader"[^>]*>([^<]*)/)?.[1] ?? '';
      expect(preheader).not.toBe('');
      expect(preheader).not.toContain('ZX9QW8');
      expect(codeEmail).toContain('ZX9QW8');
    },
  );

  it.each([
    {
      email: 'E4',
      url: 'https://app.example.com/confirm-email?token=abc',
      html: () =>
        emailConfirmLinkTemplate({
          confirmUrl: 'https://app.example.com/confirm-email?token=abc',
          expiresInHours: 24,
        }),
    },
    {
      email: 'E5',
      url: 'https://app.example.com/invite/abc',
      html: () =>
        invitationTemplate({
          organizationName: 'Acme Corp',
          inviterName: 'Jane Doe',
          acceptUrl: 'https://app.example.com/invite/abc',
          expiresInDays: 7,
        }),
    },
    {
      email: 'E10',
      url: 'https://app.example.com/automations/aut_x',
      html: () =>
        buildNotificationEmailHtml({
          title: 'Automation stopped',
          message: 'Its post was deleted.',
          actionUrl: 'https://app.example.com/automations/aut_x',
        }).html,
    },
  ])('$email prints its link only inside the button href (D-C1)', ({ url, html }) => {
    const rendered = html();
    expect(rendered.split(url).length - 1).toBe(1);
    expect(rendered).toContain(`href="${url}"`);
  });
});
