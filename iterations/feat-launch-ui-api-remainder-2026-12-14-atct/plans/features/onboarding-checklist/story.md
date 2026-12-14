Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want the getting-started checklist to tick itself from what the organization really did so that it is true on every device.

## Rules
- Four facts, computed on request for the active organization (`operations.onboarding-checklist`); `automation:read`, team (`access.same-permissions-as-neighbours`).

## Acceptance criteria
- `GET /app/onboarding/checklist` answers the four booleans — intake-files/BRIEF.md:77

## Work items
- `operations.onboarding-checklist`
- `access.organization-from-token`
- `access.same-permissions-as-neighbours`
