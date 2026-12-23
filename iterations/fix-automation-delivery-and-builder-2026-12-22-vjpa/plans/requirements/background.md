# Requirements — Background

- `background.stopped-lane-holds-nobody` (#23) — a DM that cannot go now never delays a comment answer, whatever stopped it; one that can still goes first.
- `background.removed-step-ends-its-runs` (#21) — a live edit ends the runs waiting for what it removed, in the same save; everyone else is untouched; a run left with nothing to send never blocks a new start.
- `background.second-comment-keeps-first-button` (#15) — a second comment never ends a run whose DM she holds unless its replacement can go out now.

## Before → after

- During a DM stop: comment answers up to a quarter of an hour late → at once.
- After a removed follow-up: "already in progress" for good → she can start again.
- After a second comment: dead button, nothing for a day → her button sends the link.
