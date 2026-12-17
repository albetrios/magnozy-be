# Data requirements — fix-lane-two-edge-cases-2026-12-17-nrvy

What is stored.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `data.mfa-required-is-boolean` | CHANGED | `security_policy.mfa_required` is stored only as a boolean | [team-security-strict](../features/team-security-strict/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.mfa-required-is-boolean` | any scalar saved; only `true` enforced | non-boolean refused with 400 | [D11](../decisions.md) |
