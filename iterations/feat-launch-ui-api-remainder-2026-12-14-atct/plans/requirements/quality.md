# Quality — feat-launch-ui-api-remainder-2026-12-14-atct

Audit, privacy, retention, limits, idempotency, performance.

| Id | Kind | Requirement |
| --- | --- | --- |
| `quality.backward-compatible-responses` | NEW | Existing responses only gain fields; every new query or body field is optional; nothing is renamed or removed (`BRIEF.md:66`). |
| `quality.list-without-n-plus-one` | NEW | The automation list's summary and the ad accounts' counts are built per page, never with one read per row (`BRIEF.md:24`). |
| `quality.ai-writer-off-by-default` | NEW | With no setting the AI writer is off and its routes answer not found (`ai_writer_disabled`); production never turns on by accident ([D4](../decisions.md)). |
| `quality.ai-writes-nothing` | NEW | The AI routes store nothing, send nothing and take no idempotency key (`BRIEF.md:62`). |
| `quality.translation-keys` | NEW | Every new user-facing message or reason is a translation key, English first; OpenAPI copy in every locale. |

## Before → after

none — every requirement here is NEW
