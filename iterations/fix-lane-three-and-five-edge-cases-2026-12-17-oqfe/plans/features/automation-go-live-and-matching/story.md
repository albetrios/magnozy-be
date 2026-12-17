Status: ready
Kind: flow
Depends on: none

# automation-go-live-and-matching — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

## Stories

As an automation builder, I can only go live with content Instagram will send, my emoji and accented keywords fire, and the pause text tells me waiting messages wait.

## Rules

- AU1, AU5: go-live checks card button names, card button links and invisible public replies ([§ 2](../../routes-final.md)).
- AU2, AU3: emoji / symbol exact keywords match; NFC on both sides in every mode.
- AU4: pause keep text only.

## Acceptance criteria

- AC2: Go-live with a card button name over 20 characters answers 400 naming that button (#14)
- AC3: An exact-match keyword 🔥 (and ❤️, !!!) matches the comment 🔥 (#49)
- AC4: 'café' (one letter é) matches 'café please' (e + accent) and the reverse, in contains, exact and similar (#50)
- AC10: The pause route's text says waiting messages wait until the automation is live again (#48)
- AC14: Go-live with an invisible-only public reply, or a card button with a name but no link, answers 400 naming the step (#52)

## Work items

- ROUTE R2, R7, R10 in [KICKOFF.md](../../../KICKOFF.md); requirements: `background.keywords-match-emoji-and-accents`, `integrations.go-live-content-sendable`, `operations.pause-text-matches-behaviour`.
