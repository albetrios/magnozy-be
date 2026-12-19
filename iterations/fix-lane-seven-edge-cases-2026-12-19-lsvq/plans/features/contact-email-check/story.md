Status: ready
Kind: flow
Depends on: none

# contact-email-check — fix-lane-seven-edge-cases-2026-12-19-lsvq

## Stories

A person answering an automation's email question with an address that can never get mail is asked again; a good address is saved and shown in the report as saved.

## Rules

- The real-world shape (CE1); the database check accepts a punycode ending (CE2).

## Acceptance criteria

- AC8: the listed bad addresses are refused, the listed good ones saved; the report shows the saved email

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirements: `data.contact-email-real-world`.
