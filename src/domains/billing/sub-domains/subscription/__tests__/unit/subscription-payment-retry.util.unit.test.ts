import { describe, expect, it } from 'vitest';

import { PAYMENT_RETRY_FAILURE_REASON } from '@/domains/billing/sub-domains/subscription/subscription.constants.js';
import {
  PAYMENT_RETRY_FAILURE_MESSAGE_KEY,
  toPaymentRetryFailureReason,
} from '@/domains/billing/sub-domains/subscription/subscription-payment-retry.util.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import esErrors from '@/shared/locales/es/errors.json' with { type: 'json' };

/** Reads a dotted key (`paymentRetryFailed.declined`) out of a locale namespace. */
function readLocaleValue({
  locale,
  dottedKey,
}: {
  locale: Record<string, unknown>;
  dottedKey: string;
}): unknown {
  return dottedKey
    .split('.')
    .reduce<unknown>(
      (node, segment) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[segment] : undefined,
      locale,
    );
}

describe('toPaymentRetryFailureReason (feat-launch-ui-api-gaps 5-D4)', () => {
  it.each([
    ['insufficient_funds', 'card_declined', PAYMENT_RETRY_FAILURE_REASON.INSUFFICIENT_FUNDS],
    ['expired_card', 'expired_card', PAYMENT_RETRY_FAILURE_REASON.EXPIRED_CARD],
    ['incorrect_cvc', 'incorrect_cvc', PAYMENT_RETRY_FAILURE_REASON.INCORRECT_CVC],
    ['invalid_cvc', 'card_declined', PAYMENT_RETRY_FAILURE_REASON.INCORRECT_CVC],
    ['processing_error', 'processing_error', PAYMENT_RETRY_FAILURE_REASON.PROCESSING_ERROR],
  ])('decline code %s → %s', (declineCode, code, expected) => {
    expect(toPaymentRetryFailureReason({ declineCode, code })).toBe(expected);
  });

  it('falls back to the error code when the decline carries no decline code', () => {
    expect(toPaymentRetryFailureReason({ declineCode: null, code: 'expired_card' })).toBe(
      PAYMENT_RETRY_FAILURE_REASON.EXPIRED_CARD,
    );
  });

  it.each([
    // Stripe advises not to tell the card holder a card is lost, stolen or flagged.
    ['lost_card', 'card_declined'],
    ['stolen_card', 'card_declined'],
    ['fraudulent', 'card_declined'],
    ['generic_decline', 'card_declined'],
    [null, null],
    [undefined, undefined],
  ])('decline code %s is the generic declined', (declineCode, code) => {
    expect(toPaymentRetryFailureReason({ declineCode, code })).toBe(
      PAYMENT_RETRY_FAILURE_REASON.DECLINED,
    );
  });

  it('does not read prototype keys as decline codes', () => {
    expect(toPaymentRetryFailureReason({ declineCode: 'constructor', code: 'toString' })).toBe(
      PAYMENT_RETRY_FAILURE_REASON.DECLINED,
    );
  });
});

describe('PAYMENT_RETRY_FAILURE_MESSAGE_KEY', () => {
  const reasons = Object.values(PAYMENT_RETRY_FAILURE_REASON);

  it('has a key for every failure reason, in the errors namespace', () => {
    expect(Object.keys(PAYMENT_RETRY_FAILURE_MESSAGE_KEY).sort()).toEqual([...reasons].sort());
    for (const reason of reasons) {
      expect(PAYMENT_RETRY_FAILURE_MESSAGE_KEY[reason]).toMatch(/^errors:paymentRetryFailed\./);
    }
  });

  it.each(reasons)('the %s message exists in en and es', (reason) => {
    const dottedKey = PAYMENT_RETRY_FAILURE_MESSAGE_KEY[reason].replace(/^errors:/, '');
    for (const locale of [enErrors, esErrors]) {
      const value = readLocaleValue({ locale: locale as Record<string, unknown>, dottedKey });
      expect(typeof value).toBe('string');
      expect(String(value).length).toBeGreaterThan(0);
    }
  });
});
