# Pending and deferred — fix-lane-eleven-edge-cases

Written during the build and completed at the Close (be-kickoff-iteration › Close).

## Deferred work

None yet: the rows still open are listed in `KICKOFF.md`'s ROUTE.

## Observations for a later iteration (not fixed here)

- **A suspended or invited team is missing from the person's data export under the application role
  (found by the D22 review fix).** The export's membership read (`MembershipRepository.listOrganizationsForUserDataExport`)
  joins `tenancy.organizations` in the person's user scope, where `organizations_user_discovery` shows
  only the teams they own or actively belong to. So a suspended or invited membership never reaches the
  file in production, although the membership row itself is theirs; on a connection that bypasses
  row-level security (the default test lane) it does, and now names its role (D22). Listing those teams
  means letting the person's own export read the name and slug of a team they are suspended from or only
  invited to — a row-level-security decision (a narrow SECURITY DEFINER reader, the form of
  `tenancy.resolve_main_roles_for_user`), for a privacy / tenancy iteration rather than a review fix.
