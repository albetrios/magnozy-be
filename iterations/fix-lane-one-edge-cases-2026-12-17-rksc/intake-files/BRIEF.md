# Brief — Lane 1 of the edge-case bug run: clear 400s for bad text, one inbox reply per send, and a safe upload confirm/delete

Source: the "Magnozy Edge-Case Bugs" page, an edge-case test run against the test copy on 16 Dec 2026 (55 bugs). Lane 1 holds the ten backend bugs that other bugs depend on or that are rated High: #6, #13, #17, #33, #35, #7 (text checks), #34, #42 (inbox reply) and #11, #29 (upload confirm and delete). Bugs #3, #4 and #18 were dropped by the owner as not bugs.

## What changes

1. **Hidden NUL character (#6, #13, #17, #33, #35).** Any text a client sends that holds the NUL character (U+0000) is refused with the normal 400 validation error, naming the field, instead of crashing with 500 "Something went wrong". This covers team names and renames, API key names, team security settings, automation names, keywords and step messages, profile fields (first name, last name, job title, language), bug reports, passkey names (signed-in and signed-out), Instagram account stop words, saved replies, notes, tags, inbox replies, broadcast and segment names, contact properties, and every inbox and contact search. Should a NUL still reach the database, the API answers 400 with a clear message, never 500.
2. **Invisible-only text (#7).** A required name made only of spaces and invisible characters (zero-width space and similar) is refused like an empty name. Invisible characters inside real text, such as the joiner inside an emoji, are kept.
3. **One reply per send (#34).** When Instagram fails for a moment and the team inbox sends the same reply again, the customer gets the text exactly once, and no second copy is left behind with a Retry button.
4. **A failed reply changes nothing (#42).** A reply that Instagram did not accept (Instagram down, or the customer's 24-hour window closed) does not move the chat out of "waiting on us", does not assign it, does not set a response time, and does not add to the analytics response count. A later successful Retry does all of that then.
5. **Upload confirm is safe to repeat (#11).** Two "upload done" calls close together both answer OK, and the file stays usable. A good file is never marked failed by a repeated confirm.
6. **Upload confirm and delete don't race (#29).** Confirm and delete of the same file run one after the other. A deleted file leaves no copy in storage, wherever it was stored.

## Why

Each of these was seen on the test copy. The NUL and invisible-text bugs turn harmless bad input into server errors and log noise, or into empty-looking names. The inbox bugs make customers get the same message twice, and they hide unanswered customers behind "answered" counts. The upload bugs break good files for good and leave paid storage nobody can reach.

## Affected screens, entities and routes

- Screens: none. The website keeps working as it is; it now receives a 400 where it used to receive a 500.
- Entities: organization, organization API key, organization settings, user profile, passkey, automation, Instagram account settings, saved reply, contact, contact tag, broadcast, segment, Instagram conversation message, upload.
- Routes: no route is added, removed or renamed. The routes that take the text fields above answer 400 instead of 500. The inbox reply route and its Retry route, and the upload confirm and delete routes, keep their paths, methods and success codes.

## Rules

- The 400 uses the standard validation error shape: snake_case `errors[].field`, and translated messages through i18next keys (English first, then the other locales).
- The NUL check lives once, in the shared text helpers, so every request schema built on them gets it. A mapped database error is the safety net, not the main check.
- "Empty" means only whitespace and invisible format characters. The stored text itself is never rewritten.
- Inbox: Instagram's acceptance is the moment a reply counts. Before it, nothing about the conversation, its assignment or the analytics changes. The idempotency rules stay as documented: a replay of a finished request returns the same answer.
- Uploads: confirm and delete take the same row lock. Confirm moves a file only while it is still pending, and confirming an already confirmed file answers OK. Delete and the tombstone clean-up remove the object at the key it really lives at.
- Row-level security and the database-context rules stay as they are.

## Acceptance criteria

- [ ] Making or renaming a team with a NUL in the name answers 400 naming `name`, not 500 (#6).
- [ ] An automation with a NUL in its name, a keyword or a step message answers 400, not 500 (#13).
- [ ] Profile, bug report and passkey name saves with a NUL answer 400, not 500 (#17).
- [ ] Saving Instagram account stop words with a NUL answers 400, not 500 (#33).
- [ ] Saved replies, notes, tags, inbox replies, broadcast and segment names, contact properties and inbox and contact searches with a NUL answer 400, not 500 (#35).
- [ ] A database error caused by a NUL or an untranslatable character answers 400 with a clear message, not 500.
- [ ] A team name of only zero-width spaces answers 400; a name with an emoji that holds a zero-width joiner is still accepted (#7).
- [ ] After an Instagram failure, a resend of the same reply reaches the customer once, and no failed copy with Retry is left behind (#34).
- [ ] A failed reply leaves the conversation state, the assignment, the response time and the analytics response count unchanged; a successful send still updates them (#42).
- [ ] Two upload confirms at the same moment both answer OK, and the upload ends confirmed (#11).
- [ ] An upload deleted while it is being confirmed leaves no object in storage (#29).

## Out of scope

- Every other bug of the run: Lanes 2 to 6 of the lane plan, each its own iteration. Invisible-only inbox replies, saved replies and tags (#39), the tag length cut (#38) and the invisible public reply (#52) come in a later lane and reuse this lane's helper.
- Frontend changes. Each row checks that magnozy-fe needs none.
- Bugs #3, #4 and #18, dropped by the owner.
