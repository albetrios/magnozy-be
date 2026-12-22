# Requirements — Background

The list of background work is [worker-changes.md](../worker-changes.md). Rules:

- `background.paused-run-leaves-dm` — a run waiting on a paused automation does not take her typed DM; the DM goes on to the normal matching ([D8](../decisions.md)).
- `background.story-events-reach-welcome-and-catch-all` — a story reply, story mention or shared post that no level-3 automation takes goes on to the first-message and catch-all levels ([D9](../decisions.md)).
- `background.story-once-key-per-event` — a story mention / repost with no story id is kept once per event, not once per person ([D10](../decisions.md)).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.paused-run-leaves-dm` | any waiting run takes her DM | only a run on a live automation | D8 |
| `background.story-events-reach-welcome-and-catch-all` | story kinds stop after level 3 | they go on to levels 4 and 5 | D9 |
| `background.story-once-key-per-event` | `mention:any` / `repost:any` | `mention:<event id>` / `repost:<event id>` | D10 |
