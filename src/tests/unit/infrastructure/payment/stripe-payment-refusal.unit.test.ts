import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';

import { classifyStripePaymentRefusal } from '@/infrastructure/payment/stripe-error.util.js';

/**
 * The payment retry's refusal reading (feat-launch-ui-api-gaps routes-final § 5, 5-A4): which Stripe
 * errors a charge throws are answers — authentication needed, or a declined card — and which stay
 * errors. The authentication codes are the ones Stripe documents; not yet confirmed against a live
 * 3-D Secure test card on the pinned API version.
 */
describe('classifyStripePaymentRefusal', () => {
  it.each([
    [
      'the invoices.pay code invoice_payment_intent_requires_action (a card error)',
      new Stripe.errors.StripeCardError({
        message: 'This payment requires additional user action before it can be completed.',
        type: 'card_error',
        code: 'invoice_payment_intent_requires_action',
      }),
    ],
    [
      'the same code on an invalid-request error',
      new Stripe.errors.StripeInvalidRequestError({
        message: 'This payment requires additional user action before it can be completed.',
        type: 'invalid_request_error',
        code: 'invoice_payment_intent_requires_action',
      }),
    ],
    [
      'the decline code authentication_required',
      new Stripe.errors.StripeCardError({
        message: 'Your card was declined. This transaction requires authentication.',
        type: 'card_error',
        code: 'card_declined',
        decline_code: 'authentication_required',
      }),
    ],
    [
      'a PaymentIntent left in requires_action',
      new Stripe.errors.StripeCardError({
        message: 'Your card was declined.',
        type: 'card_error',
        code: 'card_declined',
        payment_intent: { id: 'pi_test', status: 'requires_action' } as never,
      }),
    ],
  ])('%s → authentication_required', (_label, error) => {
    expect(classifyStripePaymentRefusal(error)).toEqual({ kind: 'authentication_required' });
  });

  it('a declined card → card_declined with its decline code and code', () => {
    const error = new Stripe.errors.StripeCardError({
      message: 'Your card has insufficient funds.',
      type: 'card_error',
      code: 'card_declined',
      decline_code: 'insufficient_funds',
    });

    expect(classifyStripePaymentRefusal(error)).toEqual({
      kind: 'card_declined',
      declineCode: 'insufficient_funds',
      code: 'card_declined',
    });
  });

  it('a card error with no codes → card_declined with nulls', () => {
    const error = new Stripe.errors.StripeCardError({
      message: 'Your card was declined.',
      type: 'card_error',
    });

    expect(classifyStripePaymentRefusal(error)).toEqual({
      kind: 'card_declined',
      declineCode: null,
      code: null,
    });
  });

  it.each([
    [
      'an outage',
      new Stripe.errors.StripeAPIError({ message: 'Internal error', type: 'api_error' }),
    ],
    ['a connection failure', new Stripe.errors.StripeConnectionError({ message: 'ECONNRESET' })],
    [
      'a record Stripe no longer has',
      new Stripe.errors.StripeInvalidRequestError({
        message: "No such invoice: 'in_missing'",
        type: 'invalid_request_error',
        code: 'resource_missing',
      }),
    ],
    ['not a Stripe error', new Error('boom')],
    ['not an error', 'declined'],
  ])('%s is not a refusal', (_label, error) => {
    expect(classifyStripePaymentRefusal(error)).toBeNull();
  });
});
