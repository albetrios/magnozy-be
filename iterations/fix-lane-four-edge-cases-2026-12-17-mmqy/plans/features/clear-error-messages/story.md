Status: ready
Kind: flow
Depends on: none

# clear-error-messages — fix-lane-four-edge-cases-2026-12-17-mmqy

## Stories

As an admin or a customer, when the server refuses something, I read a true sentence about my case.

## Rules

- The webhook allow list is checked before DNS, with its own message (WH1).
- Card setup without a billing account: 422 `billing_account_missing` (BL1).
- Every not-found resource name is translated in every locale (TR1).
- A broadcast's content error names a broadcast (BC1).

## Acceptance criteria

- AC4: A host off the allow list: "not on the allow list", no DNS lookup; a private address keeps its message
- AC5: Card setup without a billing account: 422 `billing_account_missing`
- AC6: "Tracked link not found", "Contact tag not found"; a test guards every name
- AC7: A broadcast with a bad message: "This broadcast cannot be saved …"

## Work items

- ROUTE R4, R5, R6, R7 in [KICKOFF.md](../../../KICKOFF.md); requirements: `integrations.webhook-allow-list-first`, `operations.card-setup-needs-billing-account`, `quality.not-found-reads-as-a-sentence`, `quality.broadcast-errors-say-broadcast`.
