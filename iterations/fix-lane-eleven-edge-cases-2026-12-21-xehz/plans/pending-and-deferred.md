# Pending and deferred — fix-lane-eleven-edge-cases

Written during the build and completed at the Close, before the freeze (be-kickoff-iteration › Close).

## Deferred work

None: every ROUTE row R1–R4 is done, with the lead's additions — the R1 review fix ([D22](decisions.md))
and the #23 server support ([D23](decisions.md)); R5 (acceptance) is the Close's `plans/acceptance.md`.

## Observations for a later iteration (not fixed here)

- **`starts_on` after a carried count ([D25](decisions.md))** — when the plan changes mid-period
  (trial → paid, Free → paid, the switch-on cutover), the new period's count starts from the one
  before it, so `used` holds DMs sent before `starts_on`. The contract now says so; answering the
  earliest day exactly needs the carry's origin stored on `app.message_month_counts` (a schema
  change) — a later iteration, with the website's wording.

- **A suspended or invited team is missing from the person's data export under the application role
  (found by the D22 review fix).** The export's membership read (`MembershipRepository.listOrganizationsForUserDataExport`)
  joins `tenancy.organizations` in the person's user scope, where `organizations_user_discovery` shows
  only the teams they own or actively belong to. So a suspended or invited membership never reaches the
  file in production, although the membership row itself is theirs; on a connection that bypasses
  row-level security (the default test lane) it does, and now names its role (D22). Listing those teams
  means letting the person's own export read the name and slug of a team they are suspended from or only
  invited to — a row-level-security decision (a narrow SECURITY DEFINER reader, the form of
  `tenancy.resolve_main_roles_for_user`), for a privacy / tenancy iteration rather than a review fix.
- **The other three go-live part messages still quote the raw part ([D16](decisions.md)).**
  `automationProblems.channel_lacks_feature`, `permission_not_granted` and `feature_not_offered` read
  `"{{part}}" …`, where `part` can be a channel feature, a way to start, a step or a message kind. The
  channel features now have names (`errors:channelFeatureNames`, R4); the other three kinds have none
  yet. Naming them the same way (one translated name per part, nested in each message) belongs to a
  later automation iteration; the brief named only `plan_lacks_feature`.
- **An idle or expired session stays in the table until a refresh meets it ([D14](decisions.md)).**
  `GET /auth/me/sessions` now leaves those sessions out, but nothing revokes them early: the refresh
  still revokes a lapsed session on its next try and the session cleanup worker keeps its schedule
  (BRIEF › Out of scope). A worker that marks idle sessions revoked would make "Sign out everywhere
  else" and the session caps see the same set as the list; it is not needed for #83.

## Website side (magnozy-fe's iteration of the same name)

#23 (with the server's `limits.direct_messages.starts_on`, C5), #81 and the website part of #39 (the
Creator lock in the builder) are built by magnozy-fe's iteration
`fix-lane-eleven-edge-cases-2026-12-21-xehz` against the contract in `plans/routes-final.md`. #80
needs no website change (the invite page already shows the `revoked` copy).
