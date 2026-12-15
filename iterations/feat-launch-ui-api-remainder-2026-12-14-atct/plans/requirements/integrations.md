# Integrations — feat-launch-ui-api-remainder-2026-12-14-atct

| Id | Kind | Requirement |
| --- | --- | --- |
| `integrations.meta-business-name-read` | NEW | At connect, Meta is asked for the business portfolio's name; a refusal leaves it unknown and the connect goes on ([D10](../decisions.md); *unverified* until kickoff). |
| `integrations.meta-assigned-account-details` | CHANGED | The assigned Instagram accounts read also asks for each account's name and follower count, in the same call ([D11](../decisions.md)). |
| `integrations.meta-ad-account-of-ad` | NEW | Listing ad accounts reads, in one batched call, which ad account each of the organization's ad-comment automations' ads belongs to ([D9](../decisions.md); *unverified* until kickoff). |
| `integrations.ai-writer-provider` | NEW | The AI writer is chosen by one setting: `off` (default, production) or `local` (a deterministic template writer, no outside call); a real model provider is a later change ([D4](../decisions.md)). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.meta-assigned-account-details` | id and username | id, username, name, follower count | D11 |
