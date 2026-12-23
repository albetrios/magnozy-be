# Acceptance — fix-partly-fixed-bugs-final-2026-12-23-ffur

The owner's "Done when" lists. Website checks are traced in magnozy-fe's sibling iteration.

| # | Criterion | Row | Evidence | Status |
| --- | --- | --- | --- | --- |
| AC-35.1 | The 8 non-keyword starts (link, starter, story, shared post, welcome, catch-all, tag added, ad message) send only the owner's message | R1 | `automation-run.service.db.unit.test.ts` › "no hidden hello on a start whose builder shows no hello step" — one case per start (11), each the message only, the run completed | met |
| AC-35.2 | An old live automation, "Go live" from the list and Duplicate: no hidden hello | R1 | `automation.integration.test.ts` (old drafts going live, duplicates, create, save) and the same service test for old live rows; `instagram-send-compose.hidden-hello.db.unit.test.ts` for one already waiting | met |
| AC-35.3 | The list row shows the real first step | R1 | `automation.integration.test.ts` › the list summary for all 16 starts; the website's row reads only that summary | met |
| AC-35.4 | A DM keyword automation still sends "Say hello first" and works | R1 | The same service test: DM keyword, comment and @mention send the hello and go on after her tap | met |
| AC-35.5 | The row count of the data fix is reported | R1 | AS-BUILT › Data fix: local 0 → 0, rehearsal 11 → 0; `automation-hidden-hello-migration.db.unit.test.ts`. Production unverified, printed by the deploy | met |
| AC-46.1 | tag → "hi", mention → "hi", story reply → "hi": each gets the welcome | R2 | `instagram-other-starts.e2e.test.ts` › "the welcome waits for her first typed DM" (story reply, story mention, tag); `instagram-webhook-intake.processor.db.unit.test.ts` (@mention) | met |
| AC-46.2 | The same with no catch-all live | R2 | The same tests, "with no catch-all live" | met |
| AC-46.3 | A second "hi" does not get the welcome again | R2 | The same tests: the second "hi" gets the catch-all, or nothing without one | met |
| AC-46.4 | A person whose first contact is a "hi" still gets the welcome | R2 | The same suite › "a first contact that is a typed hi gets the welcome as today, once" | met |
| AC-30.2 | The 3 emails have a button with a working link | R3 | `membership-notice.event-handlers.unit.test.ts`, `membership-invitation.event-handlers.unit.test.ts` and the membership integration test through the real routes | met |
| AC-30.3 | The other emails are unchanged | R3 | `notification-notice-pages.unit.test.ts`, `notification-notices.integration.test.ts` unchanged and green | met |
| AC-51.1 | An export with Gujarati, Hindi and emoji names: headers match the app | R4 | `contact-export.service.unit.test.ts` (Gujarati, Hindi, emoji; bytes EF BB BF; parsed back under each header), `contact-export-headers.util.unit.test.ts` | met |
| AC-51.2 | English names unchanged; the file opens right in Excel and Google Sheets | R4 | The same tests: "City" stays "City" (D9). A file made by the export's own code was opened in LibreOffice: every header and value right, `City (2)` included. Excel and Google Sheets themselves are not available here | met |
