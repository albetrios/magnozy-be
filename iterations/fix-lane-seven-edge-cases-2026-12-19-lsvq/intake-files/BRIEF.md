# Brief — Lane 7 of the Round 2 bug run (server side): a STOP that holds, missed comments that get answered, a comment counted once, an expired key that refuses rotation, a step-up refusal that names the factor that works, API keys that say who may manage them, a team 2FA rule that locks nobody out, and an email check that refuses real-world bad addresses

Source: the "Magnozy QA · Round 2 · New Bugs on Latest Code (19 Dec 2026)" page (https://claude.ai/artifact/BjpmwxrdZz5uVqGpwaqVir), a test run against the latest code. This brief covers the server side of Lane 7: #15 (NAU-1), #16 (NAU-3), #19 (NAU-2), #28 (ACC-4), and the server part of #22 (TIM-3), #27 (ACC-2) and #29 (ACC-3). The owner added one more row: Round 1 bug #46 (AUTO-4, the contact email check), which the 19 Dec "Magnozy Bug Fix Check" page re-tested live and found still not fixed (`qa@-example.com` was saved). The website side is magnozy-fe's sibling iteration `fix-lane-seven-edge-cases-2026-12-19-lsvq`; the server owns the contract between them (C1–C4 below).

## What changes

1. **A comment written before STOP leaves the opt-out alone (#15).** When a team goes live (or answers missed comments), a keyword comment the person wrote before she sent STOP no longer clears her opt-out and starts a run that DMs her. The comment is passed over as "opted out". A keyword comment she writes after STOP still restarts her, as today.
2. **Comments left while nothing was live are answered (#16).** "Answer missed comments" (the go-live read of the last 7 days) also answers comments that arrived while no comment automation was live, not only those that were logged as "nothing matched". A comment that was already answered stays out.
3. **A re-checked comment is counted once (#19).** The re-check of a comment the go-live read sends through the engine again does not add one more to the person's `comment_count`.
4. **An expired API key refuses rotation (#22, contract C3).** Rotating a key whose end date has passed answers 409 with reason `api_key_expired` and "This key has expired. Create a new key instead." Nothing is deleted and no dead key is made.
5. **The step-up refusal names the factor that works (#27, contract C1).** Every 403 `errors:strongStepUpRequired` carries reason `strong_step_up_required`; when the caller's last check was a 2FA app code that is still provisional (added less than 3 days ago), the reason is `email_code_step_up_required`, because only an email code or a passkey will pass. The message says exactly that, in English and Spanish.
6. **Every API key says if the caller may manage it (#29, contract C2).** Every API key the server returns (list, get, create, rotate, update) carries `can_manage`: whether the caller may rotate or revoke it. Refusing a key created by someone with a higher role answers with its own key message and reason `api_key_creator_outranks_caller`, not the "member" text.
7. **The team 2FA rule needs the Owner and locks nobody out (#28, contract C4).** Changing the team's security policy (`security_policy`, which holds `mfa_required`) needs the Owner, a real person (never an API key), with a recent strong check; turning `mfa_required` on also needs the Owner's own session to have passed 2FA. A person without 2FA in a team with the rule still signs in (no 2FA step that offers no way through); the team stays closed to her (403 `mfa_required`) until she sets up 2FA.
8. **The contact email check refuses real-world bad addresses (Round 1 #46).** The email a person types to an automation's email question is refused (and asked again) when a part after the @ starts or ends with `-`, holds `_` or is longer than 63 letters, when a part is empty, when the ending is not letters (two or more) or a punycode `xn--` ending, when the name part is longer than 64, or when the whole is longer than 254 — on top of the dot rules already there. Good addresses (plus tags, hyphens inside a part, subdomains, punycode domains) still save, and the comment report shows the email as saved.

## Why

Each of these was seen on the latest code. A STOP that going live undoes breaks a person's opt-out and the rules on messaging; comments from a quiet week are never answered; a re-check doubles the comment count; Rotate on an expired key deletes it and makes a dead one; a new 2FA app traps the person in a "code checked, confirm again" loop forever; Rotate and Revoke show on keys the person can never change and the error names "a member"; an Admin can turn on the 2FA rule and lock out the Owner, who then cannot sign in; and an address that can never get mail is saved as the person's email.

## Affected screens, entities and routes

- Screens: none on the server. The website reads the new answers (`can_manage`, the three new reasons) in its own iteration.
- Entities: contact (opt-out, `comment_count`, email), automation run (comment gate), automation backfill (missed comments), Instagram webhook event (the re-check event), organization API key, organization settings (`security_policy`), sign-in (the second-factor step), step-up.
- Routes: no route is added, removed or renamed. Changed answers: `GET /tenancy/organization/api-keys`, `GET /tenancy/organization/api-keys/{api_key_id}`, `POST /tenancy/organization/api-keys`, `PATCH /tenancy/organization/api-keys/{api_key_id}`, `POST /tenancy/organization/api-keys/{api_key_id}/rotate`, `DELETE /tenancy/organization/api-keys/{api_key_id}`, `PATCH /tenancy/organization/settings`, every route behind a strong step-up, and the sign-in completions (email code, OAuth, passkey).

## Rules

- Reuse before create: the comment gate's opt-out branch, the backfill's re-check reader, the past-comment read's re-check key, `assertCallerHoldsMemberPermissionCodes`, the step-up helpers in `recent-step-up.util.ts`, `requireStrongRecentStepUpWhenBodyHas`, the Owner check of the organization service, `withoutUnmetOrganizationMfa`, and the one `normalizeContactEmail`. Improve them in place, never a second one.
- New messages through i18next keys (English first, then Spanish). Error answers use the existing reasons shape (`.withReason`), response codes per `docs/reference/api/response-codes.md`.
- Row-level security, the idempotency contract and the database-context rules stay as they are. The engine stays channel-neutral.
- The website follows the server: the contract (status, reason, field) is written down in this iteration's plan.

## Acceptance criteria

- [ ] A keyword comment written before the person's STOP, read by the go-live read after the STOP, leaves `opted_out_at` set, starts no run and is passed over as opted out; a keyword comment written after STOP still clears it (#15).
- [ ] A comment that arrived while no comment automation was live is answered by "Answer missed comments"; a comment already answered is not (#16).
- [ ] The re-check of a comment leaves the person's `comment_count` as it was (#19).
- [ ] Rotating an expired key answers 409 `api_key_expired` and the key is still there (#22).
- [ ] A strong step-up refusal carries `strong_step_up_required`; after a provisional 2FA app code it carries `email_code_step_up_required`; an email code then passes (#27).
- [ ] Every API key answer carries `can_manage`; an Admin sees `false` on the Owner's key, and revoking it answers 403 `api_key_creator_outranks_caller` with the key message (#29).
- [ ] An Admin changing `security_policy` gets 403 `owner_only`; an API key gets 403; the Owner without a recent strong check gets 403 `strong_step_up_required`; the Owner without 2FA turning `mfa_required` on gets 403 `mfa_required`; a person without 2FA in a team with the rule signs in and gets 403 `mfa_required` on the team until 2FA is set up (#28).
- [ ] `qa@-example.com`, `qa@example-.com`, `qa@exa_mple.com`, a 64-letter part, `a..b@x.com`, `.a@x.com`, `a.@x.com`, `a@.x.com`, `a@x..com`, `a@x.c` and `a@x.123` are refused; `qa@my-shop.com`, `qa@mail.my-shop.co.in`, `first.last+tag@example.com` and `qa@xn--bcher-kva.example` are saved; the comment report shows the saved email (Round 1 #46).

## Out of scope

- The website parts of Lane 7: #1, #3, #4, #5, #6, #17, #18, #20, #21, #26, and the website halves of #22, #27, #29 — magnozy-fe's iteration.
- The sign-up and team-invite email check (`trimmedEmail()`), which is a separate rule; any change there is its own follow-up.
- Every other bug of the run (other lanes).
