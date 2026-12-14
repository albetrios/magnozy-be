# Files — feat-launch-ui-api-remainder-2026-12-14-atct

| Id | Kind | Requirement |
| --- | --- | --- |
| `files.upload-download-url` | CHANGED | A confirmed upload of the organization can be read back through a short-lived (15-minute) address, so a reopened broadcast draft shows its picture; anything else gets no address ([D8](../decisions.md)). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `files.upload-download-url` | reading an upload gives its details only; a read address exists only inside the sending engine | the read also gives a 15-minute address for a confirmed organization upload | D8 |
