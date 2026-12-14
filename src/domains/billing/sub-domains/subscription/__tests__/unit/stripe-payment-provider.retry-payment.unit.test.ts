import Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * feat-launch-ui-api-gaps routes-final § 5 (B7): the Stripe side of the payment retry — read the
 * subscription's latest invoice, charge it once with the card on file, and turn Stripe's answer into
 * an outcome: `paid`, `failed` (a declined card or no card — 5-A2, 5-A3) or `requires_action`
 * (3-D Secure — 5-A4, unverified against a live test card). Only an outage or a vanished record stays
 * an error.
 */

const stripeMocks = vi.hoisted(() => ({
  isStripeConfigured: vi.fn(() => true),
  retrieveStripeSubscriptionLatestInvoice: vi.fn(),
  payStripeInvoice: vi.fn(),
}));

vi.mock('@/infrastructure/payment/stripe.client.js', () => stripeMocks);

vi.mock('@/shared/config/env.config.js', () => ({
  env: { EMAIL_FROM_ADDRESS: 'noreply@platform.example.com' },
}));

const outboundErrorMocks = vi.hoisted(() => ({
  toClientFacingOutboundError: vi.fn((_error: unknown): unknown => null),
}));

// The failure mapping drags in the circuit breaker (and its Redis client); this suite checks that
// the provider hands the error to it, not what it maps to.
vi.mock('@/infrastructure/outbound/outbound-error.js', () => outboundErrorMocks);

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { StripePaymentProvider } from '@/domains/billing/sub-domains/subscription/stripe-payment-provider.js';
import { ServiceUnavailableError } from '@/shared/errors/index.js';

const HOSTED_INVOICE_URL = 'https://invoice.stripe.com/i/acct_test/hosted_retry';

function makeProvider(): StripePaymentProvider {
  return new StripePaymentProvider({} as never);
}

function latestInvoice({
  status,
  hasPaymentMethod = true,
}: {
  status: string | null;
  hasPaymentMethod?: boolean;
}) {
  return {
    invoice: { id: 'in_latest', status, hosted_invoice_url: HOSTED_INVOICE_URL },
    hasPaymentMethod,
  };
}

function cardError({
  code,
  declineCode,
}: {
  code?: string;
  declineCode?: string;
}): Stripe.errors.StripeCardError {
  return new Stripe.errors.StripeCardError({
    message: 'Your card was declined.',
    type: 'card_error',
    ...(code ? { code } : {}),
    ...(declineCode ? { decline_code: declineCode } : {}),
  });
}

describe('StripePaymentProvider.retryLatestInvoicePayment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stripeMocks.isStripeConfigured.mockReturnValue(true);
    stripeMocks.retrieveStripeSubscriptionLatestInvoice.mockResolvedValue(
      latestInvoice({ status: 'open' }),
    );
    stripeMocks.payStripeInvoice.mockResolvedValue({
      id: 'in_latest',
      status: 'paid',
      hosted_invoice_url: HOSTED_INVOICE_URL,
    });
    outboundErrorMocks.toClientFacingOutboundError.mockReturnValue(null);
  });

  it('charges the open invoice with the forwarded idempotency key and answers paid', async () => {
    const outcome = await makeProvider().retryLatestInvoicePayment({
      providerSubscriptionId: 'sub_provider',
      idempotencyKey: 'invoice-pay:org_public:client-key',
    });

    expect(outcome).toEqual({ status: 'paid', invoiceId: 'in_latest' });
    expect(stripeMocks.retrieveStripeSubscriptionLatestInvoice).toHaveBeenCalledWith({
      subscriptionId: 'sub_provider',
    });
    expect(stripeMocks.payStripeInvoice).toHaveBeenCalledTimes(1);
    expect(stripeMocks.payStripeInvoice).toHaveBeenCalledWith({
      invoiceId: 'in_latest',
      options: { idempotencyKey: 'invoice-pay:org_public:client-key' },
    });
  });

  it('sends no idempotency key option when none is given', async () => {
    await makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' });

    expect(stripeMocks.payStripeInvoice).toHaveBeenCalledWith({
      invoiceId: 'in_latest',
      options: {},
    });
  });

  it('charges an uncollectible invoice too', async () => {
    stripeMocks.retrieveStripeSubscriptionLatestInvoice.mockResolvedValue(
      latestInvoice({ status: 'uncollectible' }),
    );

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).resolves.toEqual({ status: 'paid', invoiceId: 'in_latest' });
    expect(stripeMocks.payStripeInvoice).toHaveBeenCalledTimes(1);
  });

  it('an invoice already paid answers paid without a second charge', async () => {
    stripeMocks.retrieveStripeSubscriptionLatestInvoice.mockResolvedValue(
      latestInvoice({ status: 'paid' }),
    );

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).resolves.toEqual({ status: 'paid', invoiceId: 'in_latest' });
    expect(stripeMocks.payStripeInvoice).not.toHaveBeenCalled();
  });

  it.each(['draft', 'void', null])(
    'an invoice in status %s is nothing to retry (null)',
    async (status) => {
      stripeMocks.retrieveStripeSubscriptionLatestInvoice.mockResolvedValue(
        latestInvoice({ status }),
      );

      await expect(
        makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
      ).resolves.toBeNull();
      expect(stripeMocks.payStripeInvoice).not.toHaveBeenCalled();
    },
  );

  it('no latest invoice is nothing to retry (null)', async () => {
    stripeMocks.retrieveStripeSubscriptionLatestInvoice.mockResolvedValue({
      invoice: null,
      hasPaymentMethod: true,
    });

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).resolves.toBeNull();
  });

  it('Stripe not configured answers null without a call', async () => {
    stripeMocks.isStripeConfigured.mockReturnValue(false);

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).resolves.toBeNull();
    expect(stripeMocks.retrieveStripeSubscriptionLatestInvoice).not.toHaveBeenCalled();
  });

  it('no card on file answers failed no_payment_method without charging (5-A3)', async () => {
    stripeMocks.retrieveStripeSubscriptionLatestInvoice.mockResolvedValue(
      latestInvoice({ status: 'open', hasPaymentMethod: false }),
    );

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).resolves.toEqual({
      status: 'failed',
      invoiceId: 'in_latest',
      failureReason: 'no_payment_method',
    });
    expect(stripeMocks.payStripeInvoice).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: 'card_declined', declineCode: 'insufficient_funds' }, 'insufficient_funds'],
    [{ code: 'expired_card' }, 'expired_card'],
    [{ code: 'card_declined', declineCode: 'stolen_card' }, 'declined'],
    [{}, 'declined'],
  ])('a declined card %o answers failed %s (5-A2)', async (codes, failureReason) => {
    stripeMocks.payStripeInvoice.mockRejectedValue(cardError(codes));

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).resolves.toEqual({ status: 'failed', invoiceId: 'in_latest', failureReason });
  });

  it.each([
    [
      'code invoice_payment_intent_requires_action',
      { code: 'invoice_payment_intent_requires_action' },
    ],
    [
      'decline code authentication_required',
      { code: 'card_declined', declineCode: 'authentication_required' },
    ],
  ])(
    '3-D Secure (%s) answers requires_action with the hosted invoice page (5-A4, unverified)',
    async (_label, codes) => {
      stripeMocks.payStripeInvoice.mockRejectedValue(cardError(codes));

      await expect(
        makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
      ).resolves.toEqual({
        status: 'requires_action',
        invoiceId: 'in_latest',
        nextActionUrl: HOSTED_INVOICE_URL,
      });
    },
  );

  it('an invoice still open after the charge answers requires_action with its hosted page', async () => {
    stripeMocks.payStripeInvoice.mockResolvedValue({
      id: 'in_latest',
      status: 'open',
      hosted_invoice_url: 'https://invoice.stripe.com/i/acct_test/after_pay',
    });

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).resolves.toEqual({
      status: 'requires_action',
      invoiceId: 'in_latest',
      nextActionUrl: 'https://invoice.stripe.com/i/acct_test/after_pay',
    });
  });

  it('a Stripe outage on the charge stays an error, mapped by the outbound failure mapping', async () => {
    const outage = new Stripe.errors.StripeAPIError({
      message: 'Internal error',
      type: 'api_error',
    });
    const mapped = new ServiceUnavailableError('errors:paymentProviderUnavailable');
    stripeMocks.payStripeInvoice.mockRejectedValue(outage);
    outboundErrorMocks.toClientFacingOutboundError.mockReturnValue(mapped);

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).rejects.toBe(mapped);
    expect(outboundErrorMocks.toClientFacingOutboundError).toHaveBeenCalledWith(outage);
  });

  it('a failed read stays an error and charges nothing', async () => {
    const outage = new Stripe.errors.StripeConnectionError({ message: 'ECONNRESET' });
    stripeMocks.retrieveStripeSubscriptionLatestInvoice.mockRejectedValue(outage);

    await expect(
      makeProvider().retryLatestInvoicePayment({ providerSubscriptionId: 'sub_provider' }),
    ).rejects.toBe(outage);
    expect(stripeMocks.payStripeInvoice).not.toHaveBeenCalled();
  });
});
