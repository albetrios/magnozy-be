# Pending and deferred — fix-partly-fixed-bugs

Written during the build and completed at the Close, before the freeze (be-kickoff-iteration › Close).

## Deferred work

None: every ROUTE row R1–R3 is done, with one addition — the list summary skips the hidden hello
too ([D17](decisions.md)) — and the R1 follow-up commit that put the three list fields in the
OpenAPI response schema; R4 (acceptance) is the Close's `plans/acceptance.md`.

## Observations for a later iteration (not fixed here)

- **Production count of silenced automations ([D7](decisions.md)).** The run-time guard changes no
  stored row; how many production automations it silences (hello on, a link, starter or story
  start, not deleted) is unverified from here — the count query is in [db-changes.md](db-changes.md).
- **The go-live hello checks and the PRO count of a hidden hello ([D10](decisions.md)).** They still
  read the stored hello for the five starts; the website stores it off for them since 5cf099f8, so
  only automations saved before then are affected. A later fix can make them skip it as the run does.
- **Other ways to start without a hello step in the builder ([D6](decisions.md)).** The owner chose
  only link, conversation starter and the story starts; first message, shared post, ad message,
  default reply and the tag starts still send a stored hello if an old automation holds one.
