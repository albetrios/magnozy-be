# Brief — Lanes 3 and 5 of the edge-case bug run (server side): clear errors, tags that ignore capitals, invisible text refused, safe automation go-live and keyword matching

Source: the "Magnozy Edge-Case Bugs" page, an edge-case test run against the test copy on 16 Dec 2026 (55 bugs). Lane 3 holds bugs #22, #14 + #49 + #50, #40, #36 + #37, #5, #12 and #48; Lane 5 holds #28, #38 + #39, #52 and #54 + #55, each Lane 5 bug building on a Lane 3 one. This brief covers the server side of all of them; the website side of #5 and #48, and #54 and #55 (website only), are magnozy-fe's sibling iteration. Bugs #3, #4 and #18 were dropped by the owner as not bugs. Lane 1 (albetrios/magnozy-be#63) is not merged yet; this iteration is built on top of it and reuses its `isBlankText` helper.

## What changes

1. **Very long id in the address (#22).** An address whose id is longer than the router allows (101+ letters) answers in the normal error shape, with a request id and a translated message, instead of Fastify's raw `FST_ERR_MAX_PARAM_LENGTH` 414 body. Every other framework error the router raises before a route runs gets the same normal shape.
2. **Card button name at go-live (#14).** Going live with a card whose button name is longer than 20 characters is refused with a 400 naming that button, as for a normal button.
3. **Emoji-only exact keyword (#49).** An exact-match keyword made only of emoji or symbols (🔥, ❤️, !!!) matches a comment that is exactly that keyword, so it can fire; a keyword that cleaning leaves empty is never silently skipped.
4. **Accents typed two ways (#50).** Keyword matching treats the two Unicode forms of the same letter (é as one letter, or e + accent) as equal in every match mode (Unicode NFC on both sides).
5. **Empty team reply (#40).** A team reply whose text is empty answers 400 with its own "write a message first" message, not "at most 1000 bytes"; a too-long one keeps the byte message.
6. **Tag spellings (#36, #37).** Two new spellings of one tag ("Sale" and "SALE"), in one save or in two saves at once, end as one tag on the contact and one tag in the catalog; the count and the filter see every contact. Removing a tag matches it ignoring capitals, in the single and the bulk remove, as adding already does.
7. **Wrong code while signed in (#5).** A wrong or expired code while turning 2FA on, a 2FA method that is already removed, and a wrong email-change code answer a 4xx that is not 401 (400 for a wrong code, 404 for a method that is gone), so the website does not sign the person out; one wrong email-change code costs one try.
8. **Deleting a file in use (#12).** Deleting an uploaded file that a team logo or a profile photo uses is refused (409, naming what uses it), so no picture breaks; an Editor who may not change the logo can no longer break it this way.
9. **Pause and keep text (#48).** The API text of "pause, keep" says what the server does: messages already waiting wait while the automation is paused and go once it is live again; people in the middle continue then. No behaviour change.
10. **Bad short-link codes (#28).** Every short-link code that cannot exist — too long for the code check (65+ letters) or too long for the router — answers 404 "link not found", like any unknown code.
11. **Tag name length (#38).** A new tag name longer than 50 characters answers 400 "1 to 50 characters" instead of being cut to 50 and saved.
12. **Invisible-only text (#39).** A team reply, a saved reply text and a tag made only of invisible characters (zero-width space and similar) answer 400 like blank text, using Lane 1's `isBlankText`.
13. **Go-live content checks (#52).** Going live with a public reply made only of invisible characters, or with a card button that has a name but no link, is refused with a 400 naming the step, using `isBlankText` for the reply.

## Why

Each of these was seen on the test copy. Customers silently miss automation messages (#14, #49, #50, #52); team members get confusing errors or are signed out by a typo (#5, #40, #22, #28); tags double up, miscount and refuse to go (#36, #37, #38); a deleted file breaks the team logo (#12); invisible replies reach customers as empty messages (#39); and the API promises paused messages still go out when they wait (#48).

## Affected screens, entities and routes

- Screens: none on this side; magnozy-fe's sibling iteration fixes the reply box (#54, #55), the 2FA screens (#5) and the pause toast (#48).
- Entities: automation (go-live checks, keyword matching), Instagram conversation message (team reply text), contact and contact tag (tag spellings, length, invisible names), saved reply, MFA method and email change, upload (delete), tracked link, the HTTP server's framework errors.
- Routes: no route is added, removed or renamed, and no success code changes. Error answers change as stated above (400, 404, 409 where a 401, a 414, a 500 or a silent success was). Route descriptions change where their error list or their text changes (pause, upload delete, MFA confirm and remove, email change confirm, team reply, tag routes, tracked link).

## Rules

- Errors use the standard problem shape (snake_case `errors[].field`, translated i18next keys — English first, then the other locales) and carry the request id.
- Reuse before create: `isBlankText` from Lane 1 for every invisible-only check; the existing tag-spelling step for add, remove and new tags; the existing error handler for framework errors. No second helper.
- Tags keep the spelling the account already has; the first spelling of a new tag wins.
- The stored text is never rewritten by a check.
- Row-level security and the database-context rules stay as they are; any database uniqueness needed for #36 is a migration with its own RLS review.

## Acceptance criteria

- [ ] A path id of 101+ letters answers the normal error body with a request id, not `FST_ERR_MAX_PARAM_LENGTH` (#22).
- [ ] Go-live with a card button name over 20 characters answers 400 naming that button (#14).
- [ ] An exact-match keyword 🔥 (and ❤️, !!!) matches the comment 🔥 (#49).
- [ ] 'café' (one letter é) matches 'café please' (e + accent) and the reverse, in contains, exact and similar (#50).
- [ ] A team reply of '   ' answers 400 with the "write a message first" message; one over 1000 bytes keeps the byte message (#40).
- [ ] Adding 'Sale' and 'SALE' (one save, or two saves at once) leaves the contact and the catalog with one tag; count and filter find every contact (#36).
- [ ] Removing 'vip' removes 'VIP', in the single and the bulk remove (#37).
- [ ] A wrong 2FA enrol code, a second remove of a 2FA method and a wrong email-change code answer 400 / 404, never 401; one wrong email-change code uses one try (#5).
- [ ] Deleting a file that is a team logo or a profile photo answers 409 and the picture keeps working (#12).
- [ ] The pause route's text says waiting messages wait until the automation is live again (#48).
- [ ] A 65-letter and a 5,000-letter short-link code both answer 404 "link not found" (#28).
- [ ] A 70-letter new tag name answers 400 "1 to 50 characters" (#38).
- [ ] A team reply, a saved reply and a tag of only zero-width spaces answer 400 (#39).
- [ ] Go-live with an invisible-only public reply, or a card button with a name but no link, answers 400 naming the step (#52).

## Out of scope

- Every other bug of the run: Lanes 1, 2, 4 and 6 (each its own iteration). #53 (Lane 6) changes the automation validator too; this iteration keeps its #52 change to the card and reply checks so the two merge cleanly.
- The website changes, done in magnozy-fe's sibling iteration.
- Bugs #3, #4 and #18, dropped by the owner.
