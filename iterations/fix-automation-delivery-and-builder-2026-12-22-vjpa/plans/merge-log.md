# Merge log — fix-automation-delivery-and-builder

Every merge of a lane into lane A (the iteration branch), or of `origin/main` into it, and each conflict met (be-kickoff-iteration › Parallel lanes rule 9).

| When (IST) | Merge | Conflicts | Resolution |
| --- | --- | --- | --- |
| 2026-12-22 20:41 | `lane-sending` (`e88c15a`, `e9131a9`, `d3bda23`: #22, #23) → lane A | none | — |
| 2026-12-22 20:45 | `lane-runs` (`2f4bbe9`, `80a6bd9`: #21, #15) → lane A | `instagram-outgoing-message.service.ts`, the import list | Kept both sides' names; typecheck and both sub-domains' tests rerun on lane A |
| 2026-12-22 20:47 | `lane-target` (`ff4d624`: #17) → lane A | none | — |
| 2026-12-22 21:36 | `lane-sending` (`e36838e`, `add3911`: review fixes #22, #15) → lane A | none | — |
| 2026-12-22 21:38 | `lane-runs` (`48843bb`: review fixes #21) → lane A | none | — |
| 2026-12-22 23:21 | `lane-runs` (`030980f`, `955acfa`, `014cea1`: last review fixes #15, #22) → lane A | none | — |
| 2026-12-23 00:15 | `main` (`345fb44`: #111) → lane A | `automation.serializer.ts`, the list row's target fields | Kept both: main's scope and dates, our post id without a leftover (#17) |
| 2026-12-23 00:40 | `lane-runs` (`b7efe69`, `70f3a62`: a bulk end of any size, #21) → lane A | none | — |
| 2026-12-23 08:05 | `main` (`e4c1c1d`: #113, lane 12) → lane A | `pnpm-lock.yaml`; `test-selection-log.md` | Took main's lockfile: it moves pnpm and hono to the same versions, so `fb7913e` adds nothing any more. Kept both log rows. Our maybe-delivered list renamed `INSTAGRAM_QUEUED_SEND_MAYBE_DELIVERED_GROUPS` beside main's narrower one for direct replies |
