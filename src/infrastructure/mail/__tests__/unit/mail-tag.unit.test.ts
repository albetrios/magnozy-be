import { buildMailCategoryTag, toResendTagText } from '@/infrastructure/mail/mail.service.js';
import { NOTIFICATION_TYPES } from '@/shared/constants/notification.constants.js';
import { describe, expect, it } from 'vitest';

/** What Resend accepts in a tag name or value (it answers 422 `validation_error` otherwise). */
const RESEND_TAG_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

describe('toResendTagText', () => {
  it('keeps a value Resend already accepts', () => {
    expect(toResendTagText('verification-code')).toBe('verification-code');
    expect(toResendTagText('team-alert-ownerProblem_2')).toBe('team-alert-ownerProblem_2');
  });

  it('turns every character outside [A-Za-z0-9_-] into an underscore', () => {
    expect(toResendTagText('notification-automation.stopped')).toBe(
      'notification-automation_stopped',
    );
    expect(toResendTagText('a b/c:d.é')).toBe('a_b_c_d__');
  });

  it('cuts the result to 256 characters', () => {
    expect(toResendTagText('x'.repeat(300))).toHaveLength(256);
  });
});

describe('buildMailCategoryTag', () => {
  it('names the tag `category` and makes the value Resend-safe', () => {
    expect(buildMailCategoryTag('notification-membership.invite_accepted')).toEqual({
      name: 'category',
      value: 'notification-membership_invite_accepted',
    });
  });

  it.each(NOTIFICATION_TYPES)('gives notification type %s a tag Resend accepts', (type) => {
    const tag = buildMailCategoryTag(`notification-${type}`);
    expect(tag.name).toMatch(RESEND_TAG_PATTERN);
    expect(tag.value).toMatch(RESEND_TAG_PATTERN);
  });
});
