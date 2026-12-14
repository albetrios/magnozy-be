import Stripe from 'stripe';
import nock from 'nock';
import { describe, expect, test } from 'vitest';

import {
  payStripeInvoice,
  retrieveStripeSubscriptionLatestInvoice,
} from '@/infrastructure/payment/stripe.client.js';
import {
  classifyStripePaymentRefusal,
  toClientFacingStripeError,
} from '@/infrastructure/payment/stripe-error.util.js';
import { stripeCircuit } from '@/infrastructure/resilience/circuit-breaker.js';

import subscriptionLatestInvoiceFixture from './fixtures/stripe/subscription.retrieve.latest-invoice.response.json' with {
  type: 'json',
};
import invoicePayFixture from './fixtures/stripe/invoice.pay.response.json' with { type: 'json' };
import invoicePayCardDeclinedFixture from './fixtures/stripe/invoice.pay.card-declined.error.json' with {
  type: 'json',
};
import invoicePayRequiresActionFixture from './fixtures/stripe/invoice.pay.requires-action.error.json' with {
  type: 'json',
};
import { registerThirdPartyContractTestIsolationHooks } from './helpers/register-contract-test-hooks.js';
import {
  StripeRetryInvoiceContractSchema,
  StripeSubscriptionLatestInvoiceContractSchema,
} from './schemas/stripe.schemas.js';

registerThirdPartyContractTestIsolationHooks();

const stripeOutboundApiHostname = 'https://api.stripe.com';
const subscriptionId = subscriptionLatestInvoiceFixture.id;
const invoiceId = subscriptionLatestInvoiceFixture.latest_invoice.id;

/** The `expand[n]` values of a captured Stripe query (Stripe encodes arrays as `expand[0]=…`). */
function expandValuesOf(query: Record<string, unknown> | undefined): string[] {
  return Object.entries(query ?? {})
    .filter(([key]) => key.startsWith('expand'))
    .map(([, value]) => String(value));
}

/**
 * Contract for the payment retry's two Stripe calls (feat-launch-ui-api-gaps routes-final § 5,
 * 5-C1, 5-C5): the subscription read expanding `latest_invoice` and `customer`, and
 * `POST /v1/invoices/{id}/pay` with no payment method and the forwarded idempotency key — plus the two
 * refusals the retry answers as outcomes: a card decline (Stripe's documented `card_error`) and the
 * 3-D Secure answer `invoice_payment_intent_requires_action`. That last fixture's body is
 * **unverified** against a live 3-D Secure test card on the pinned API version (5-A4): its code is the
 * one Stripe documents for `invoices.pay`; the classifier reads the code whatever the error class.
 */
describe('Stripe invoice retry contract (`stripe.client`)', () => {
  test('retrieveStripeSubscriptionLatestInvoice expands latest_invoice and customer and reads the card on file', async () => {
    let capturedQuery: Record<string, unknown> | undefined;
    nock(stripeOutboundApiHostname)
      .get(`/v1/subscriptions/${subscriptionId}`)
      .query((actualQuery) => {
        capturedQuery = actualQuery as Record<string, unknown>;
        return true;
      })
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionLatestInvoiceFixture);

    const latest = await retrieveStripeSubscriptionLatestInvoice({ subscriptionId });

    // Without both expansions Stripe answers ids only: no invoice status, no hosted page, and no
    // way to tell whether a card is on file.
    expect(expandValuesOf(capturedQuery)).toEqual(
      expect.arrayContaining(['latest_invoice', 'customer']),
    );
    StripeSubscriptionLatestInvoiceContractSchema.parse(subscriptionLatestInvoiceFixture);
    expect(latest.invoice?.id).toBe(invoiceId);
    expect(latest.invoice?.status).toBe('open');
    expect(latest.invoice?.hosted_invoice_url).toBe(
      subscriptionLatestInvoiceFixture.latest_invoice.hosted_invoice_url,
    );
    // The customer's invoice default is the card Stripe charges.
    expect(latest.hasPaymentMethod).toBe(true);
  });

  test('retrieveStripeSubscriptionLatestInvoice answers no card on file when no default is set anywhere', async () => {
    nock(stripeOutboundApiHostname)
      .get(`/v1/subscriptions/${subscriptionId}`)
      .query(() => true)
      .reply(200, {
        ...subscriptionLatestInvoiceFixture,
        customer: {
          ...subscriptionLatestInvoiceFixture.customer,
          invoice_settings: { default_payment_method: null },
        },
      });

    const latest = await retrieveStripeSubscriptionLatestInvoice({ subscriptionId });

    expect(latest.hasPaymentMethod).toBe(false);
  });

  test('retrieveStripeSubscriptionLatestInvoice answers no invoice when the subscription has none', async () => {
    nock(stripeOutboundApiHostname)
      .get(`/v1/subscriptions/${subscriptionId}`)
      .query(() => true)
      .reply(200, { ...subscriptionLatestInvoiceFixture, latest_invoice: null });

    await expect(
      retrieveStripeSubscriptionLatestInvoice({ subscriptionId }),
    ).resolves.toMatchObject({ invoice: null });
  });

  test('payStripeInvoice POSTs /v1/invoices/{id}/pay with no payment method and the idempotency key', async () => {
    let capturedBody: unknown;
    nock(stripeOutboundApiHostname)
      .post(`/v1/invoices/${invoiceId}/pay`, (body) => {
        capturedBody = body;
        return true;
      })
      .matchHeader('authorization', /^Bearer /)
      .matchHeader('idempotency-key', 'invoice-pay:org_contract:retry-contract-key')
      .reply(200, invoicePayFixture);

    const paid = await payStripeInvoice({
      invoiceId,
      options: { idempotencyKey: 'invoice-pay:org_contract:retry-contract-key' },
    });

    // No `payment_method` / `source`: Stripe charges the default card (5-D3). nock hands the form
    // body over as a null-prototype object, so it is read through JSON, not String().
    expect(capturedBody).toBeDefined();
    expect(JSON.stringify(capturedBody)).not.toMatch(/payment_method|source/);
    StripeRetryInvoiceContractSchema.parse(invoicePayFixture);
    expect(paid.status).toBe('paid');
    expect(paid.id).toBe(invoiceId);
  });

  test('a declined card is a StripeCardError read as card_declined with its decline code, and does not open the circuit', async () => {
    nock(stripeOutboundApiHostname)
      .post(`/v1/invoices/${invoiceId}/pay`)
      .reply(402, invoicePayCardDeclinedFixture);

    const error = await payStripeInvoice({
      invoiceId,
      options: { idempotencyKey: 'invoice-pay:org_contract:declined-key' },
    }).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(Stripe.errors.StripeCardError);
    expect(classifyStripePaymentRefusal(error)).toEqual({
      kind: 'card_declined',
      declineCode: 'insufficient_funds',
      code: 'card_declined',
    });
    expect(await stripeCircuit.getState()).toBe('CLOSED');
  });

  test('the 3-D Secure answer invoice_payment_intent_requires_action (unverified body, 5-A4) is read as authentication_required', async () => {
    nock(stripeOutboundApiHostname)
      .post(`/v1/invoices/${invoiceId}/pay`)
      .reply(402, invoicePayRequiresActionFixture);

    const error = await payStripeInvoice({
      invoiceId,
      options: { idempotencyKey: 'invoice-pay:org_contract:requires-action-key' },
    }).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(Stripe.errors.StripeError);
    expect(classifyStripePaymentRefusal(error)).toEqual({ kind: 'authentication_required' });
    expect(await stripeCircuit.getState()).toBe('CLOSED');
  });

  test('a subscription Stripe no longer has is resource_missing — not a refusal, a 409 for the caller', async () => {
    nock(stripeOutboundApiHostname)
      .get(`/v1/subscriptions/${subscriptionId}`)
      .query(() => true)
      .reply(404, {
        error: {
          type: 'invalid_request_error',
          code: 'resource_missing',
          message: `No such subscription: '${subscriptionId}'`,
          param: 'id',
        },
      });

    const error = await retrieveStripeSubscriptionLatestInvoice({ subscriptionId }).catch(
      (failure: unknown) => failure,
    );

    expect(classifyStripePaymentRefusal(error)).toBeNull();
    expect(toClientFacingStripeError(error)?.statusCode).toBe(409);
  });
});
