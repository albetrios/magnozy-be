# Pending and deferred — fix-broadcasts-tell-the-truth

Written before the freeze (be-kickoff-iteration › Close).

## Deferred work

- none: every bug of the batch is built whole. Bug 20 is out of scope on the owner's word (`intake-files/BRIEF.md` › Out of scope).

## Observations for a later iteration (not fixed here)

- **Matched of a "When their chat opens" broadcast** is its audience, by design (BC10): people whose chat never opened are in Matched only.
- **An edit can lose a lock race to a reply** ([D28](decisions.md)): when a person the broadcast already reached answers in the moment the owner saves the edit, one of the two steps back. The owner sees "try again" and the old broadcast stays; nothing is half-saved.
- **The copy of already reached people is one statement** in the request. Not measured above a few people; a "When their chat opens" broadcast that reached very many could need it in pieces.

## Deploy

- Four migrations run before the release, in name order. Two recount `sent` and `taps` once and lock the broadcast tables while they run.
- For the minutes a worker of the previous release runs beside the new one, it counts by the old rule: an unclear answer in no number, a tap each time.
- A rollback of the worker: first cancel or hold the `scheduled` broadcasts that have `already_received` recipients; the previous worker does not leave those people out.
- magnozy-be is released before magnozy-fe.

## Website side (magnozy-fe's iteration of the same name)

- Bugs 18, 21, 24 and 25 and the website halves of 16, 17, 19, 22, 23 and 26, against the contract in [routes-final.md](routes-final.md).
