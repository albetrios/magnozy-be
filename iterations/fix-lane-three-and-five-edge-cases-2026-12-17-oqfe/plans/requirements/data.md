# Data requirements — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

What is stored.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `data.one-tag-per-spelling` | CHANGED | One tag per spelling on the contact and in the catalog, also for two saves at once | [contact-tag-spellings](../features/contact-tag-spellings/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.one-tag-per-spelling` | "Sale" and "SALE" stored as two tags | one tag, the first spelling | D11 |
