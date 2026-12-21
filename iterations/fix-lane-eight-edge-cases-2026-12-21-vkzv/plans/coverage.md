# Coverage — fix-lane-eight-edge-cases-2026-12-21-vkzv

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| intake-files/BRIEF.md:7 | #36 a paused automation leaves her next DM alone | `background.paused-run-leaves-dm` | paused-run-leaves-dm | AC1 | covered |
| intake-files/BRIEF.md:8 | #46 #47 story replies, mentions and shared posts reach the welcome and the catch-all | `background.story-events-reach-welcome-and-catch-all` | story-events-fall-through | AC2 | covered |
| intake-files/BRIEF.md:9 | #45 every story mention / repost gets its own thank-you | `background.story-once-key-per-event` | story-once-key | AC3 | covered |
| intake-files/BRIEF.md:10 | #41 an automation's quick-reply tap is a tap | `integrations.automation-quick-reply-tap` | quick-reply-tap | AC4 | covered |
| intake-files/BRIEF.md:11 | #30 every notification link opens the team's page (C1) | `notifications.team-page-links` | team-notification-links | AC5 | covered |
| intake-files/BRIEF.md (Out of scope) | the website parts, #31, other lanes, old notices' links | — | — | — | out-of-scope ([D6](decisions.md), [D14](decisions.md)) |

## Reconciliation

n/a — a brief has no `PRD.md` or `schema-routes.md` to reconcile; the brief was checked against the code on `main` ([D7](decisions.md)).

## Delta

n/a — Baseline none (MODE initial).
