# Data requirements — fix-account-disconnect-readd-2026-12-21-srty

- `data.only-live-automations-change` — NEW. A disconnect changes only `live` automations of the disconnected accounts to `paused`; drafts, paused and deleted ones and every other account's automations are untouched; nothing is deleted. Table detail: [db-changes.md](../db-changes.md).

## Before → after

none — every requirement here is NEW
