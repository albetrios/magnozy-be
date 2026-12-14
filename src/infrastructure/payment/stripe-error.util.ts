import Stripe from 'stripe';
import {
  type AppError,
  ConflictError,
  ServiceUnavailableError,
  UnprocessableEntityError,
} from '@/shared/errors/index.js';

/**
 * Whether a Stripe error counts against the `stripe` circuit.
 *
 * @remarks
 * - **Algorithm:** Stripe refusing this one request — a declined card (`StripeCardError`), an
 *   invalid or not-found request (`StripeInvalidRequestError`, `resource_missing` included), an
 *   idempotency-key conflict (`StripeIdempotencyError`) — does not count: Stripe answered.
 *   Outages, timeouts, connection, authentication and permission errors and rate limits do.
 * - **Failure modes:** none — pure predicate.
 * - **Side effects:** none.
 * - **Notes:** the `stripe` integration default in `outbound-defaults.ts`, so it applies to every
 *   Stripe `outboundCall`: a burst of declined cards or not-found lookups cannot open the circuit
 *   for every other billing call. Lives apart from `stripe.client.ts` because the outbound
 *   defaults import it, and the client imports the outbound module.
 */
export function countsStripeErrorAsCircuitFailure(error: unknown): boolean {
  return !(
    error instanceof Stripe.errors.StripeCardError ||
    error instanceof Stripe.errors.StripeInvalidRequestError ||
    error instanceof Stripe.errors.StripeIdempotencyError
  );
}

/**
 * Whether Stripe answered that the requested object does not exist (`resource_missing`) — for an
 * event, one from another account or mode, or older than Stripe keeps. No retry can fetch it.
 */
export function isStripeResourceMissing(error: unknown): boolean {
  return (
    error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing'
  );
}

/**
 * The client-facing error for a raw Stripe error that reached the HTTP layer, `null` for one that
 * is our own fault (it stays a 500 and reaches Sentry), or `undefined` when the error is not
 * Stripe's.
 *
 * @remarks
 * - **Algorithm:** a declined card → 422 `payment_declined`; an idempotency-key conflict → 422
 *   (the key was reused with other parameters); an object Stripe no longer has → 409
 *   `payment_provider_resource_missing` (our record is stale); a rate limit, an outage or a
 *   connection failure → 503 `errors:paymentProviderUnavailable`. An authentication or permission
 *   error, or any other invalid request, is our misconfiguration or bug → `null`.
 * - **Failure modes:** none — pure mapping.
 * - **Side effects:** none.
 * - **Notes:** the Stripe client rethrows Stripe's own errors (`rethrowIf`), so every HTTP path
 *   that calls Stripe reaches the error handler with one of these; before, all of them were 500s.
 */
export function toClientFacingStripeError(error: unknown): AppError | null | undefined {
  if (!(error instanceof Stripe.errors.StripeError)) return undefined;
  if (error instanceof Stripe.errors.StripeCardError) {
    return new UnprocessableEntityError('errors:paymentDeclined').withReason('payment_declined');
  }
  if (error instanceof Stripe.errors.StripeIdempotencyError) {
    return new UnprocessableEntityError('errors:idempotencyKeyReuse');
  }
  if (isStripeResourceMissing(error)) {
    return new ConflictError('errors:paymentProviderResourceMissing').withReason(
      'payment_provider_resource_missing',
    );
  }
  if (
    error instanceof Stripe.errors.StripeRateLimitError ||
    error instanceof Stripe.errors.StripeAPIError ||
    error instanceof Stripe.errors.StripeConnectionError
  ) {
    return new ServiceUnavailableError('errors:paymentProviderUnavailable');
  }
  return null;
}

/**
 * The Stripe error codes that mean a payment needs the card holder's authentication (3-D Secure)
 * before it can go through (feat-launch-ui-api-gaps routes-final § 5, 5-A4):
 * `invoice_payment_intent_requires_action` — what `invoices.pay` answers when the invoice's
 * PaymentIntent asks for an action — and `authentication_required`, the card decline an off-session
 * charge gets when the bank wants the card holder present.
 */
const STRIPE_AUTHENTICATION_REQUIRED_CODES: ReadonlySet<string> = new Set([
  'invoice_payment_intent_requires_action',
  'authentication_required',
]);

/**
 * A Stripe payment refusal, read from the error a charge threw: the card holder must authenticate,
 * or the card was declined (with Stripe's `decline_code` and `code`, either may be absent).
 */
export type StripePaymentRefusal =
  | { kind: 'authentication_required' }
  | { kind: 'card_declined'; declineCode: string | null; code: string | null };

/** A Stripe error's code, or `null` when there is none: the SDK sets a missing one to `''`, not `undefined`. */
function presentOrNull(value: string | undefined): string | null {
  return value === undefined || value === '' ? null : value;
}

/**
 * Reads a payment refusal out of an error a Stripe charge threw — `null` when the error is not one
 * (an outage, a bad request, a record Stripe no longer has, not Stripe's at all).
 *
 * @remarks
 * - **Algorithm:** a Stripe error whose `code` or `decline_code` is in
 *   {@link STRIPE_AUTHENTICATION_REQUIRED_CODES}, or whose PaymentIntent is `requires_action`, is
 *   `authentication_required` — whatever its class; then any `StripeCardError` is `card_declined`.
 * - **Failure modes:** none — pure predicate. The authentication code is the one Stripe documents for
 *   `invoices.pay`; it is not yet confirmed against a live 3-D Secure test card on the pinned API
 *   version (5-A4).
 * - **Side effects:** none.
 * - **Notes:** lives beside {@link toClientFacingStripeError} so the domain never imports Stripe's
 *   error classes; the payment retry answers both refusals as a `200` outcome, not an error.
 */
export function classifyStripePaymentRefusal(error: unknown): StripePaymentRefusal | null {
  if (!(error instanceof Stripe.errors.StripeError)) return null;
  if (
    STRIPE_AUTHENTICATION_REQUIRED_CODES.has(error.code ?? '') ||
    STRIPE_AUTHENTICATION_REQUIRED_CODES.has(error.decline_code ?? '') ||
    error.payment_intent?.status === 'requires_action'
  ) {
    return { kind: 'authentication_required' };
  }
  if (error instanceof Stripe.errors.StripeCardError) {
    return {
      kind: 'card_declined',
      declineCode: presentOrNull(error.decline_code),
      code: presentOrNull(error.code),
    };
  }
  return null;
}
