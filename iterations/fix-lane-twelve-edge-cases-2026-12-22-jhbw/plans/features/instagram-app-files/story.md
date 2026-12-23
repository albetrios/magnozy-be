Status: ready
Kind: flow
Depends on: none

# instagram-app-files — fix-lane-twelve-edge-cases-2026-12-22-jhbw

## Stories

- As a team member I want a photo the owner sent from the Instagram app to show in the inbox thread so that the thread shows what she was sent, not an empty bubble.

## Rules

- AF1–AF3 ([routes-final § 3](../../routes-final.md)): an Instagram-app echo keeps its files and the kind from them; its files are copied after the commit by the same job as hers (`files.instagram-app-message-files`).

## Acceptance criteria

- AC3: an Instagram-app echo with one photo is stored with that photo as its attachment (kind `image`), and its file is copied like a customer's — intake-files/BRIEF.md:32

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `files.instagram-app-message-files`.
