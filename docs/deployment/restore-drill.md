# Monthly restore drill (deployment)

Canonical process: **[backup-drills.md](../process/backup-drills.md)** — RTO recording, `RTO_MINUTES` threshold, artifacts.

This page covers deployment wiring only.

---

## Workflow

| Workflow                               | File                                                                                           | When                                         | Required?             |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------- |
| **Monthly backup restore & RTO drill** | [scheduled-monthly-restore-rto.yml](../../.github/workflows/scheduled-monthly-restore-rto.yml) | 1st of month 06:00 UTC + `workflow_dispatch` | Yes (compliance gate) |

Fully automated: install dependencies → Neon PITR child branch in the GitHub Environment's own Neon project (**`magnozy-be-production`**, branch `production`) → migrate → advance id sequences → restore smoke (`pnpm db:restore:smoke`) → RTO assert → branch delete (the branch also expires after 1 hour).

The restore smoke never deletes anything: every migration applied, every table reads, the reference rows every deploy seeds (permission codes, plans) present, every id sequence past the ids in its column, then the app boots on the copy and a new user signs in by email code, reads `/auth/me/context` (which must carry an organization and its permissions) and logs out. No test suite runs on the copy — their setup truncates every table — and the test harness refuses to wipe a database that is not on the runner itself.

---

## GitHub Environment secrets (required)

| Secret | Purpose |
| --- | --- |
| `MONTHLY_DATABASE_RESTORE_DRILL_NEON_API_KEY` | Neon API authentication — an **organization** API key preferred (with a personal key the drill looks up the key's only organization) |

Both drills run in the **`restore-drill`** GitHub Environment (`main` only, no reviewer), so a scheduled run never waits for an approval; the secret is set there by hand — see [backup-drills.md](../process/backup-drills.md#github-environment-secrets-required). The workflow resolves which environment's data to restore from the git ref (single trunk: `main` → `production`; environment ≠ branch, there is no `dev` branch) and finds that environment's Neon project **`magnozy-be-<environment>`** by name via the Neon API.

**Parent branch:** that project's only branch, named after the environment (`production`). The drill branch logs in as the roles production uses, never Neon's project owner: `magnozy_be_migrator` over its direct endpoint for migrations, the sequence advance and the smoke's database checks (it bypasses row-level security and owns the tables), and `magnozy_be_app` / `magnozy_be_maintenance` over its pooled one for the app. Every URL comes from the Neon API on every run and are masked in the (public) logs; the Neon API key reaches only the steps that call Neon. See [backup-drills.md](../process/backup-drills.md#what-gets-measured-automated).

The workflow **fails** when secrets are missing, when the parent Neon branch is not found, when restore steps do not complete, or when `restore_seconds` ≥ `RTO_MINUTES × 60` (default **60 minutes**).

---

## CI artifacts

| Artifact                   | Contents                        |
| -------------------------- | ------------------------------- |
| `restore-drill-rto`        | Automated timing JSON           |
| `restore-drill-rto-report` | Consolidated report for the run |

---

## Related

- [backup-drills.md](../process/backup-drills.md) — full drill procedure
- [dr-runbook.md](../process/dr-runbook.md) — disaster recovery runbook
- [credentials-and-env.md](../integrations/credentials-and-env.md) — secret setup
