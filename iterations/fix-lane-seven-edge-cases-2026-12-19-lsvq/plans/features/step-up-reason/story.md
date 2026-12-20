Status: ready
Kind: flow
Depends on: none

# step-up-reason — fix-lane-seven-edge-cases-2026-12-19-lsvq

## Stories

A person with a 2FA app added today is asked for the email code, not the same app code again, when an action needs a strong confirmation.

## Rules

- SU1 (C1): `strong_step_up_required`, or `email_code_step_up_required` after a provisional app code.

## Acceptance criteria

- AC5: the two reasons; an email code then passes

## Work items

- ROUTE R5 in [KICKOFF.md](../../../KICKOFF.md); requirements: `access.step-up-names-working-factor`.
