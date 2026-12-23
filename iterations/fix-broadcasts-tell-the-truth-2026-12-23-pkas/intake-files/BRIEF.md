# Brief — Bugs 16–19 and 21–26: a broadcast is never lost by an edit, stops with its account, and every number and note on the Broadcasts pages is true

Source: the "Magnozy QA · Round 5 · Inbox, Audience, Broadcasts" page (https://claude.ai/artifact/HXKE1GkxHABhcQavYEEa7r), Iteration 3. Every bug was checked against `main` (magnozy-be `41a9968`, magnozy-fe `85642cd`) before planning: all ten are still present. Bug 20 is left out on the owner's word. This one brief serves both repositories; magnozy-be's plan owns the contract.

## What changes

1. **An edit never loses a scheduled broadcast (bug 16).** The new copy is saved first; the scheduled one is taken off the schedule only in the same step that schedules the copy, or after the copy is saved as a draft. When anything is refused, the scheduled broadcast stays scheduled. A broadcast whose saved segment was deleted opens with its own copy of the people, so the edit can be saved.
2. **A broadcast that started is never stopped by an edit (bug 17).** The open editor notices the start and says how many people already got it. Save draft keeps the change as a new draft and the broadcast goes on; a broadcast that started cannot be replaced.
3. **"People reached" counts everyone reached (bug 18).** People a cancelled broadcast already reached stay in the total.
4. **Disconnecting an account cancels its broadcasts (bug 19).** Scheduled, waiting and sending ones end as cancelled; nothing old goes out after the account is added back. The disconnect boxes say so.
5. **A "When their chat opens" broadcast shows its numbers and its report while it waits (bug 21).**
6. **One rule for "not sure" people (bug 22).** A person whose message Instagram took without a clear answer counts in Sent everywhere, with a "not confirmed" note, so the boxes add up and match the filter.
7. **Tapped counts people (bug 23).** Each person counts once, for a button, a quick reply or a tracked link; the box is called "Tapped".
8. **The Skipped box never names a wrong reason (bug 24).**
9. **The Send now box counts the people who really get it (bug 25)** — without the ones skipped for an automation, and it says how many are skipped.
10. **A stopped sending is explained (bug 26).** When Instagram stops the account's broadcasts, the Broadcasts page and the open report say why, until when, or offer Reconnect; the card says "On hold".

## Why

A one-word fix cancelled a broadcast for good; a typo fix stopped one halfway; an old "today only" offer went out after a reconnect; and the report, the top line and the send box told the owner numbers and reasons that were not true.

## Affected screens, entities and routes

- Screens: Broadcasts (list, hero, card), broadcast editor and its send confirm, broadcast report, Settings › Connected accounts (the disconnect boxes).
- Entities: broadcast, broadcast recipient, channel account.
- Routes: none is added, removed or renamed. Changed: the Broadcast object (a number and the sending stop), the send and cancel of a broadcast (one optional field each), the disconnect of an account or a connection (its broadcasts end).

## Rules

- A broadcast is never sent twice to a person whose answer was unclear.
- Cancel pressed on purpose still stops a sending broadcast. A "When their chat opens" broadcast can still be edited while it waits.
- A paused account still holds its broadcasts and sends them on Resume; its note stays first.
- Broadcasts of other accounts and other organizations are never touched.
- Viewers see every note, without the actions they may not take.
- Every new sentence is an i18n key in every locale of its repository.
- Permissions, row-level security and the idempotency contract stay as they are.

## Acceptance criteria

- [ ] AC1 Editing a scheduled broadcast whose segment was deleted saves, keeps the same people, and schedules the new copy (bug 16).
- [ ] AC2 When saving or scheduling the edited copy is refused or the connection drops, the original broadcast is still scheduled (bug 16).
- [ ] AC3 With the editor open past the start, the editor says the broadcast started and how many people got it (bug 17).
- [ ] AC4 Save draft, or Schedule, after the start leaves the broadcast sending to everyone and keeps the change as a new draft (bug 17).
- [ ] AC5 Cancelling a broadcast that reached people does not lower "people reached so far", also after a reload (bug 18).
- [ ] AC6 Disconnecting an account, or its business, cancels its scheduled, waiting and sending broadcasts; after the account is added back nobody gets them (bug 19).
- [ ] AC7 Every disconnect box says that the unfinished broadcasts are cancelled (bug 19).
- [ ] AC8 A waiting broadcast's card shows Sent, Replied and Tapped, and its report opens and stays open (bug 21).
- [ ] AC9 With unclear answers, Matched equals Sent + Skipped + Failed once done, Sent equals the Sent filter, and the note says how many are not confirmed (bug 22).
- [ ] AC10 One person tapping three times and another once shows 2 Tapped, 100% of sent, equal to the Tapped filter; opening a tracked link counts a person once (bug 23).
- [ ] AC11 The Skipped box never contradicts the reasons in the rows (bug 24).
- [ ] AC12 The Send now box leaves out people outside the window and people skipped for an automation while the switch is on, and counts them while it is off (bug 25).
- [ ] AC13 When Instagram stops the sending mid-way, the Broadcasts page and the report say why and until when, or offer Reconnect to those who may; the card says "On hold"; no note while sending runs (bug 26).

## Out of scope

- Bug 20 (the hand-over sentence in Settings) and every other bug of the page.
- A report for cancelled broadcasts.
- The time a stop lasts, and what is retried.
