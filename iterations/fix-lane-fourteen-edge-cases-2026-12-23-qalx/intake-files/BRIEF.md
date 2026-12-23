# Brief — Lane 14 of the Round 4 bug run (server side): her real name in public replies and buttons, a DM count that keeps counting, and "today" that starts at midnight

Source: the "Magnozy QA · Round 4" page (https://claude.ai/artifact/Qc9CLzVE4BFRZ56DNbF5G1), a test run against the latest code of 22 Dec 2026. Lane 14 takes bugs 1, 5, 8, 10, 11 and 12 of that page. This brief covers the server side: #12 (AU-F4), #10 (AU-E1) and the server part of #8 (AU-S2). The website side is magnozy-fe's sibling iteration of the same name, which takes #1, #5, #11 and the website part of #8. Every bug was checked against `main` (`9bd38f8`) before planning: all three server bugs are still present.

## What changes

1. **`{name}` becomes her name in the public reply and in button titles (#12).** The reply under her comment and every button title we send — the hello's buttons, the follow ask's buttons, a message's link buttons, a card's button, quick replies — fill `{name}` the way the message text does: her name, else her username, else the word is left out. A button title is cut to fit its 20 characters. A title that fills to nothing takes a default title, so Instagram never refuses the message.
2. **The sending side and the Billing page count DMs in the same month (#10).** With the billing-period counters on, the worker adds each DM to the same period the Billing page reads, so "DMs sent this month" moves with every DM.
3. **A day window counts the team's calendar days (#8, server part).** In an audience condition, "within N days" chosen by the owner starts at midnight in the organization's time zone, N − 1 days before today: 1 day is today since midnight, 7 days is since midnight six days ago — the rule the automation health numbers already use. The contact list, saved segments and broadcasts read the same rule.

## Why

Each was seen on the latest code: customers read "Thanks {name}" in public under their comment; the DM number on Billing freezes after its first read once the new counting is on; just after midnight the "today" filter still lists yesterday's people, so a "today only" broadcast reaches them.

## Affected screens, entities and routes

- Screens: none on the server. The website reads the same answers.
- Entities: Instagram outgoing message (its composed text and buttons, the public reply), message month count (the worker's period), broadcast segment condition (the day windows).
- Routes: none added, removed or renamed. Changed answers: `GET /app/contacts` (its `conditions`), the segment routes' counts, the broadcast audience, `GET /app/usage` and `GET /billing/entitlements` (the count keeps moving with the flag on).

## Rules

- Reuse before create: the one name fill (`fillInstagramName`), the one quota-period reader (billing's subscription service, as the API wires it), the one organization-day read (`readOrganizationDay`), the one condition builder.
- A name with `$` or other signs is still sent as plain text. `{name}` in the hello and message text still works.
- With the billing-period counters off, both processes keep counting by calendar month. A DM given back is not counted. The number starts again at 0 on the reset date.
- The fixed 90-day automation lookback, the hour windows and the 24-hour broadcast rest are not day windows an owner picks: unchanged.
- Row-level security, the idempotency contract and the database-context rules stay as they are. No new route, no migration.
- Never fix a website bug here.

## Acceptance criteria

- [ ] A public reply "Thanks {name}, check your DMs" goes out as "Thanks Nina Rao, check your DMs", with and without the @mention; with no name it uses her username (#12).
- [ ] A link button "For {name}" goes out, and is stored for the inbox, as "For Nina Rao"; a long name is cut so the title holds at most 20 characters; no sent title holds the word "{name}" (#12).
- [ ] With the billing-period counters on, a DM claimed by the worker's own services raises the count the API reads for the organization's billing period (#10).
- [ ] With the billing-period counters off, the count is by calendar month as before (#10).
- [ ] Just after midnight in the organization's time zone, `ran` with `days: 1` matches only people whose run started after that midnight; `days: 7` starts at midnight six days ago (#8).
- [ ] The rule follows the organization's own time zone, and a saved segment and a broadcast audience give the same people as the list (#8).

## Out of scope

- The website parts of Lane 14: #1, #5, #11 and the website part of #8 — magnozy-fe's iteration.
- The "within last days" operator of a date custom property (a date, not a moment).
- Switching the billing-period counters on in production.
- Bugs 2, 3, 4, 6, 7, 9, 13, 14 and 15 of the run (Lane 13).
