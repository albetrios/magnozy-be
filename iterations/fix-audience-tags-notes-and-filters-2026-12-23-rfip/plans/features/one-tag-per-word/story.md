Status: ready
Kind: flow
Depends on: none

# one-tag-per-word — fix-audience-tags-notes-and-filters-2026-12-23-rfip

## Stories

- As an owner I want "café" to be one tag however it was typed so that my counts and filters are right.

## Rules

- Contract C1–C5 in [routes-final.md](../../routes-final.md) (`data.one-tag-per-word`).

## Acceptance criteria

- AC1: "café lover", "naïve fan" and "ज़रूरी" in both forms are one tag on the person, in the tag list, in the filter (either form, the same people), in the export and through an automation; a tag stored earlier in the other form is reused — intake-files/BRIEF.md:42

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirement `data.one-tag-per-word`.
