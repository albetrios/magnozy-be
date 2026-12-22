# Merge log — fix-automation-delivery-and-builder

Every merge of a lane into lane A (the iteration branch), or of `origin/main` into it, and each conflict met (be-kickoff-iteration › Parallel lanes rule 9).

| When (IST) | Merge | Conflicts | Resolution |
| --- | --- | --- | --- |
| 2026-12-22 20:41 | `lane-sending` (`e88c15a`, `e9131a9`, `d3bda23`: #22, #23) → lane A | none | — |
| 2026-12-22 20:45 | `lane-runs` (`2f4bbe9`, `80a6bd9`: #21, #15) → lane A | `instagram-outgoing-message.service.ts`, the import list | Kept both sides' names; typecheck and both sub-domains' tests rerun on lane A |
| 2026-12-22 20:47 | `lane-target` (`ff4d624`: #17) → lane A | none | — |
