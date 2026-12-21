Status: ready
Kind: flow
Depends on: none

# plan-refusal-in-words — fix-lane-eleven-edge-cases-2026-12-21-xehz

## Stories

- As an owner on a plan without a feature I want the go-live refusal to name the feature as the builder does so that I know what to switch off or upgrade for.

## Rules

- AP1: one translated name per channel feature, nested in the `plan_lacks_feature` message; `field` and `reason` unchanged (`quality.plan-refusal-names-feature`).

## Acceptance criteria

- AC4: go-live with "Ask for their email" on a plan without it → 409, `features.email_ask`, `plan_lacks_feature`, "Ask for their email needs a higher plan."; no raw key in any feature's message — intake-files/BRIEF.md:34

## Work items

- ROUTE R4 in [KICKOFF.md](../../../KICKOFF.md); requirements: `quality.plan-refusal-names-feature`.
