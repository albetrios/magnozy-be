# Brief — Lane 2 of the edge-case bug run: one owner per team, strict team security settings, safe webhook adds, team notification rules that work, honest comment replies, literal customer names, real posts only and one email-code sign-in

Source: the "Magnozy Edge-Case Bugs" page, an edge-case test run against the test copy on 16 Dec 2026 (55 bugs). Lane 2 holds ten independent bugs: eight on the server, fixed here (#8, #23, #30, #31, #41, #43, #51, #19), and two on the website (#1, #2), fixed in magnozy-fe's own iteration. Bugs #3, #4 and #18 were dropped by the owner as not bugs.

## What changes

1. **One owner after two transfers at once (#8).** When the owner hands the team to person A and to person B at the same moment (two tabs or a double click), exactly one transfer wins. The other is refused, because the person sending it is no longer the owner. The team never ends with two people holding the Owner role.
2. **"MFA required" takes only true or false (#23).** In the team security settings, `mfa_required` must be a real boolean. The text `"true"`, the number `1` or `"yes"` is refused with the 400 validation error naming the field, instead of being saved and shown as on while nothing is enforced.
3. **Adding a webhook with an address already in use is refused (#30).** Adding a webhook whose address a live webhook of the team already has answers 409 "this address already exists". The live webhook keeps its secret, its events and its state. Adding the address of a deleted webhook still brings that webhook back, as today.
4. **Team notification rules work (#31).** A team rule set to "off by default" sends nothing to a person who never chose for that notification; a person who turned it on still gets it. A rule set to "mandatory" sends even to a person who turned it off. A mute ("muted until") still silences the channel while it lasts, and wins over both.
5. **A reply to a deleted comment is not "answered" (#41).** When a team member replies to a comment its author already deleted on Instagram, the answer is 404 "comment not found" and the comment is marked deleted, as hide and delete already do. It is never saved as answered by the team.
6. **A customer's name is sent as written (#43).** The `{name}` fill-in (automations, broadcasts) and the `{first_name}` / `{username}` fill-ins (saved replies) put the customer's name into the message exactly as she wrote it. Symbols such as `$'`, `` $` ``, `$&` or `$1` in a name are plain text, never instructions that repeat or move parts of the message.
7. **A specific post must be one of the account's posts (#51).** Going live with "specific post" checks that the post is one of this Instagram account's stored posts, as "from post" already does; another account's post or a made-up id is refused with `target_post_not_found`. A live automation's save that moves it to such a post is refused the same way.
8. **Email-code sign-in is added once (#19).** Adding the email-code sign-in way when the person already has it answers 409 "you already have this". A person who already holds extra copies from before can remove a copy while one remains; the last one stays always on.

## Why

Each was seen on the test copy, or found in the code (#30). #8 leaves the former owner with full Owner power after giving the team away. #23 makes a team believe MFA is required while members get in without it. #30 silently changes a live webhook's secret, so the customer's server rejects every message. #31 makes admins believe a notice is off (or forced on) while emails go out as before. #41 hides an unanswered comment behind "answered". #43 lets anyone change the business's message by choosing their Instagram name. #51 lets an automation go live on a post it can never answer. #19 piles up sign-in rows that can't be removed.

## Affected screens, entities and routes

- Screens: none. The website keeps working as it is; it receives the new refusals where it used to receive a wrong success.
- Entities: organization, membership, organization settings, webhook, organization notification policy, notification, Instagram comment, saved reply, automation, broadcast, auth method.
- Routes: no route is added, removed or renamed, and no success status changes. Changed answers: the ownership transfer (403 for the losing request), the organization settings update (400 for a non-boolean `mfa_required`), the webhook create (409 for a live address), the Instagram comment reply (404 for a comment gone on Instagram), the automation go-live and live save (409 `automation_not_ready` with `target_post_not_found`), and the auth-method create (409 for a second email-code way) and delete (a duplicate email-code way can be removed).

## Rules

- Request and response bodies stay snake_case; errors use the standard shape with a translated message key (English first, then the other locales) and a `reason` where the route documents one.
- Only what the request asks is checked; no stored data is rewritten by a migration in this lane.
- A race is settled in the database (a guarded write or a row lock), not by a read before the write.
- The webhook add keeps its per-team cap and its advisory lock; reviving a deleted webhook keeps working.
- Notification rule order for one channel: a live mute silences it; else "mandatory" sends it; else the person's own stored choice; else the team rule's default; else the notification kind's default. Locked channels stay on unless muted.
- The comment reply's idempotency and lock rules stay as documented; a 404 frees the idempotency key like any other error answer.
- Any text field this lane adds or changes uses the shared text helpers (`storableString` / `trimmedString` once Lane 1 is in `main`), never a bare `z.string()`.
- Row-level security and the database-context rules stay as they are.

## Acceptance criteria

- [ ] Two ownership transfers sent at once to two different members: one answers 200, the other 403 `errors:onlyOwnerCanTransfer`; the team has one Owner (#8).
- [ ] `PATCH /organization/settings` with `security_policy.mfa_required` set to `"true"`, `1` or `"yes"` answers 400 naming the field; `true` and `false` still save (#23).
- [ ] Creating a webhook with the address of a live webhook answers 409 and leaves the live webhook's secret and events unchanged; the address of a deleted webhook still revives it (#30).
- [ ] A team rule "off by default" stops the email to a person with no stored choice; "mandatory" sends to a person who turned it off; a live mute still wins (#31).
- [ ] A reply to a comment gone on Instagram answers 404 `instagram_comment_not_found` and marks the comment deleted, never answered (#41).
- [ ] A customer named `$'$'$'` gets `hi $'$'$', thanks for writing!` from a saved reply and from an automation or broadcast `{name}` (#43).
- [ ] Going live with a specific post that is not one of the account's stored posts answers 409 with `target_post_not_found`; a stored post still goes live (#51).
- [ ] A second "add email-code sign-in" answers 409; an extra copy from before can be removed while one remains; the last one is still refused (#19).

## Out of scope

- Every other bug of the run: Lanes 1 and 3–6, each its own iteration. #9 (role change to Owner, Lane 4) and #10 (two invites at once, Lane 6) change the same membership service as #8; this lane keeps its change there small.
- The website bugs #1 and #2: magnozy-fe's own fix-lane-two-edge-cases iteration.
- Rewriting data already stored by the old behaviour (a non-boolean `mfa_required`, a team left with two Owner roles): no migration in this lane.
- Bugs #3, #4 and #18, dropped by the owner.
