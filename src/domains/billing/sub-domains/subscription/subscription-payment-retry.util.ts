import { PAYMENT_RETRY_FAILURE_REASON } from './subscription.constants.js';
import type { PaymentRetryFailureReason } from './subscription.types.js';

/**
 * The payment provider's decline codes that carry their own failure message (feat-launch-ui-api-gaps
 * routes-final § 5, 5-D4) — Stripe's `decline_code`, or its `code` when the decline has none
 * (`expired_card`, `incorrect_cvc`, `processing_error` come as both). Every other code is a plain
 * `declined`: Stripe advises not to tell the card holder about a lost, stolen or fraud-flagged card.
 */
const FAILURE_REASON_BY_DECLINE_CODE: ReadonlyMap<string, PaymentRetryFailureReason> = new Map([
  ['insufficient_funds', PAYMENT_RETRY_FAILURE_REASON.INSUFFICIENT_FUNDS],
  ['expired_card', PAYMENT_RETRY_FAILURE_REASON.EXPIRED_CARD],
  ['incorrect_cvc', PAYMENT_RETRY_FAILURE_REASON.INCORRECT_CVC],
  ['invalid_cvc', PAYMENT_RETRY_FAILURE_REASON.INCORRECT_CVC],
  ['processing_error', PAYMENT_RETRY_FAILURE_REASON.PROCESSING_ERROR],
]);

/**
 * The translation key of each failure reason — the payment retry's `failure_message` (5-D4, 5-A2,
 * 5-A3), in the `errors` namespace (`en` first, then `es`).
 */
export const PAYMENT_RETRY_FAILURE_MESSAGE_KEY: Readonly<
  Record<PaymentRetryFailureReason, string>
> = {
  declined: 'errors:paymentRetryFailed.declined',
  insufficient_funds: 'errors:paymentRetryFailed.insufficientFunds',
  expired_card: 'errors:paymentRetryFailed.expiredCard',
  incorrect_cvc: 'errors:paymentRetryFailed.incorrectCvc',
  processing_error: 'errors:paymentRetryFailed.processingError',
  no_payment_method: 'errors:paymentRetryFailed.noPaymentMethod',
};

/**
 * Narrows a card refusal to a {@link PaymentRetryFailureReason} (5-D4): the decline code first, then
 * the error code, against the codes that have their own message; anything else — or nothing — is
 * `declined`.
 *
 * @remarks
 * - **Algorithm:** the first of `declineCode`, `code` found in the decline-code table wins.
 * - **Failure modes:** none — an unknown or missing code is the generic `declined`.
 * - **Side effects:** none — pure.
 */
export function toPaymentRetryFailureReason({
  declineCode,
  code,
}: {
  declineCode: string | null | undefined;
  code: string | null | undefined;
}): PaymentRetryFailureReason {
  for (const candidate of [declineCode, code]) {
    const reason = candidate ? FAILURE_REASON_BY_DECLINE_CODE.get(candidate) : undefined;
    if (reason) return reason;
  }
  return PAYMENT_RETRY_FAILURE_REASON.DECLINED;
}
