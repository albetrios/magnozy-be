# Pending and deferred — feat-launch-ui-api-gaps

What this iteration leaves open at the freeze, each with what closes it. "Unverified" means not confirmed against the
live provider.

## 1. Deferred by the user

| # | Item | Why | What closes it |
| --- | --- | --- | --- |
| PD-1 | B15 — Meta ads login and ads access (`with_ads`, the ads login configuration, `is_ads_login_offered`, `DELETE …/ad-access`) | Dropped after the build: "Not need right now that meta ad account login" ([D43](decisions.md)). R6b took the code out again; B1 stays. | A new iteration when ads are wanted. R6's report (row R6 in [AS-BUILT](../AS-BUILT.md)) records the shape that was built and removed. |
| PD-2 | B18 — the `new_follower` trigger | No Instagram webhook for a new follower (unverified) and the Graph API gives only a count ([D15](decisions.md)); the user confirmed not to build it ([D44](decisions.md)). | Revisit if Meta adds a follow event. B9's `followers_count` (the follow-check flip) is separate and built. |

## 2. Owner actions (before the frontend goes live)

| # | What to do | Why |
| --- | --- | --- |
| OA-1 | Meta app → Facebook Login for Business → valid OAuth redirect URIs: add `<FRONTEND_URL>/callback/meta` for each environment. | B1: the login now returns there ([D5](decisions.md), R6). |
| OA-2 | Remove `META_REDIRECT_URI` from each hosted environment file. | B1 retired the variable; it is no longer read. |
| OA-3 | With Stripe test mode, retry a past-due subscription paid by a 3-D Secure test card and check the answer is `requires_action` with the hosted invoice link. | How Stripe signals 3-D Secure on `invoices.pay` is unverified (R5, 5-A4); the tests use recorded fixtures. |

## 3. Deploy steps (next release)

| # | Step | Why |
| --- | --- | --- |
| DS-1 | Drop the trigger `trg_users_goal_values` (and its function) in a later release, once no running release writes the old goal values. | R1's expand phase: it maps an old value written by a release still running during the deploy. |
| DS-2 | Contract migration for `app.contact_tags`, once no running release names the old index: the clash check (stop when one account holds two names equal ignoring case, in its rows or its contacts' held names), then the unique `(organization_id, channel_account_id, lower(name))` index, then drop `idx_contact_tags_account_name`; add the new index's name to `TAG_NAME_UNIQUE_INDEXES`. Start from `git show b335bae:migrations/20261213100900_app_contact_tags_name_unique_ignoring_case.sql` and its test (both in `_to_delete/`); print counts, not tag names, in the `RAISE`. | [D45](decisions.md): the index was restaged out of this release, because the previous release's on-demand insert names the old index as its `ON CONFLICT` target and a `lower(name)` index would make it answer 500 during the deploy. |

## 4. Sibling-repository work (magnozy-fe)

| # | What | Source |
| --- | --- | --- |
| FE-1 | Swap the `REPLACE_WITH_API` stand-ins of its `launch-2026-12-12-ntwn` iteration for the routes in [frontend-route-map.md](frontend-route-map.md). | [D4](decisions.md) |
| FE-2 | Keep the ads controls and the "They follow you" template hidden. | PD-1, PD-2 |
| FE-3 | Read the onboarding goals `comments · email · sell · support`, the invite link `/invite/<id>?token=`, and the Meta return page `/callback/meta`. | B3, B2, B1 |
| FE-4 | Show the Studio price the API returns (₹6,799 / ₹64,788 yr in the seed); no backend change. | [D16](decisions.md) |

## 5. Tech debt found, not caused here

| # | What | Evidence |
| --- | --- | --- |
| TD-1 | The domain unit matrix check fails: the contact-export and contact-property sub-domains have no unit test. | Fails the same on a clean worktree of `main` (`72f4263`). |
| TD-2 | `pnpm validate:constants` flags the value 100000 in two files (`CONTACT_EXPORT_MAX_ROWS`, `CONTACT_BULK_ACTION_MATCH_MAX_COUNT`). | Present on `main`; this iteration's own duplicate (128) was fixed by moving `MFA_SESSION_TOKEN_MAX_LENGTH` to `src/shared/constants/security.constants.ts`. |
| TD-3 | The test selector escalates any migration with a dollar-quoted body, and one that names a table through an alias (`link.first_clicked_at`), to the full suite. | `pnpm test:select` on this change; see [test-report.md](test-report.md). |
| TD-4 | Most links built from `FRONTEND_URL` (the invitation email, the OAuth return pages, notices) append their path as is, so a value set with a trailing slash gives `//invite/…`; only the Meta return page strips it. Older than this iteration; the fix is one strip in the env schema's `FRONTEND_URL` transform. | `membership-invitation.event-handlers.ts:33` · `meta-graph.client.ts:205` (`withoutTrailingSlashes`) |

## 6. Pre-merge review findings left as follow-ups (minor)

| # | Finding | Where | What closes it |
| --- | --- | --- | --- |
| RF-1 | A client `X-Idempotency-Key` longer than 217 characters makes the Stripe key exceed Stripe's 255, so the call fails with a 500. Shared by every Stripe operation, not new here. | `subscription.service.ts` `buildStripeIdempotencyKey` | Hash the client key when the joined key is over 255; one unit case at 255 characters. |
| RF-2 | Two overlapping retry-payment tries with different keys: Stripe charges once, but the second may get a 500 if Stripe refuses an already-paid invoice as an invalid request (unverified). | `stripe-payment-provider.ts` retry catch | On an invalid-request refusal, read the invoice again and answer `paid` when it is; add a contract fixture. Check with the owner's Stripe test (OA-3). |
| RF-3 (nit) | The tag clash check's `RAISE EXCEPTION` prints the clashing tag names into the deploy log. Moot in this release: the migration left it ([D45](decisions.md)); DS-2 carries the fix. | `migrations/20261213100900_app_contact_tags_name_unique_ignoring_case.sql:69` | A later migration (or the operator runbook) prints only counts and internal ids. |
| RF-4 (nit) | `readQuietHours` reads a missing organization row as "not quiet", so a future caller with the wrong scope would send at night instead of failing. Today's one caller passes the job's own scope. | `instagram-send-lane.repository.ts:302` | Throw when the organization row is missing; keep "not quiet" only for a missing settings row. |
| RF-5 | Migration `20261213101200` holds `NO FORCE` (an `ACCESS EXCLUSIVE` lock) on `app.tracked_links` through the `tapped_at` fill and the two report index builds on `app.broadcast_recipients`, so tracked-link redirects wait for the whole file. | `migrations/20261213101200_app_broadcast_recipients_public_id_tapped_at.sql` | Move the `tapped_at` fill (and the `tracked_links` bracket) into its own file before the index builds, or record the production row counts first; fine at today's volumes (unverified). |
| RF-6 | The `messages_sent` fill scans 12 monthly parts of the conversation messages inside one transaction, under the 300 s statement timeout. | `migrations/20261213101301_app_automation_counts_messages_sent_fill.sql` | Record the production row counts before deploying; if large, fill in batches from a one-time job instead. |
| RF-7 (nit) | The `cbac_` public-id default is a literal in the migration while `brr_` uses the constants; only `cbac_` has a format check. | `20261213101000_…` / `20261213101200_…` | Align when either table is next touched. |
| RF-8 (nit) | A failed `POST /auth/mfa/login` clears the `mfa_challenge` cookie on any non-validation error, an outage included, so a reload after a 503 starts the sign-in again. | `auth-mfa.handlers.ts` `failureEndedCookieTicket` | Keep the cookie on a 5xx. (The read's own outage case was fixed at Close: only a person no longer found answers 404.) |
