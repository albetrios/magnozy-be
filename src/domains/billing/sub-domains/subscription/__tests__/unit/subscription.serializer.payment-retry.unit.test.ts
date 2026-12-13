import { describe, expect, it, vi } from 'vitest';

import { serializePaymentRetry } from '@/domains/billing/sub-domains/subscription/subscription.serializer.js';
import { PAYMENT_RETRY_FAILURE_MESSAGE_KEY } from '@/domains/billing/sub-domains/subscription/subscription-payment-retry.util.js';

/** A translator that answers a recognisable sentence per key, so the test sees it was used. */
const translate = vi.fn((messageKey: string) => `translated:${messageKey}`);

describe('serializePaymentRetry (feat-launch-ui-api-gaps routes-final § 5, 5-D4)', () => {
  it('paid → status, invoice id, no next action, no failure message', () => {
    const output = serializePaymentRetry({
      outcome: { status: 'paid', invoiceId: 'in_paid' },
      translate,
    });

    expect(output).toEqual({ status: 'paid', invoice_id: 'in_paid', next_action_url: null });
    expect(output).not.toHaveProperty('failure_message');
  });

  it('requires_action → the hosted invoice page as next_action_url', () => {
    const output = serializePaymentRetry({
      outcome: {
        status: 'requires_action',
        invoiceId: 'in_three_d_secure',
        nextActionUrl: 'https://invoice.stripe.com/i/acct_test/hosted',
      },
      translate,
    });

    expect(output).toEqual({
      status: 'requires_action',
      invoice_id: 'in_three_d_secure',
      next_action_url: 'https://invoice.stripe.com/i/acct_test/hosted',
    });
    expect(output).not.toHaveProperty('failure_message');
  });

  it('requires_action without a hosted page keeps next_action_url null', () => {
    expect(
      serializePaymentRetry({
        outcome: { status: 'requires_action', invoiceId: 'in_no_page', nextActionUrl: null },
        translate,
      }).next_action_url,
    ).toBeNull();
  });

  it('failed → the translated message of its reason, never the reason slug or a raw key', () => {
    translate.mockClear();
    const output = serializePaymentRetry({
      outcome: { status: 'failed', invoiceId: 'in_declined', failureReason: 'insufficient_funds' },
      translate,
    });

    expect(translate).toHaveBeenCalledWith(PAYMENT_RETRY_FAILURE_MESSAGE_KEY.insufficient_funds);
    expect(output).toEqual({
      status: 'failed',
      invoice_id: 'in_declined',
      next_action_url: null,
      failure_message: `translated:${PAYMENT_RETRY_FAILURE_MESSAGE_KEY.insufficient_funds}`,
    });
  });

  it('answers snake_case keys only', () => {
    const output = serializePaymentRetry({
      outcome: { status: 'failed', invoiceId: 'in_keys', failureReason: 'no_payment_method' },
      translate,
    });

    for (const key of Object.keys(output)) {
      expect(key).toMatch(/^[a-z]+(?:_[a-z]+)*$/);
    }
  });
});
