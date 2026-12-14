Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member reopening a broadcast draft I want its picture to show so that I see what I am sending.

## Rules
- Only a confirmed upload of the organization gets an address; 15 minutes (`files.upload-download-url`, `access.upload-read-own-organization`).

## Acceptance criteria
- `GET /uploads/{upload_id}` answers a `download_url` for a confirmed upload of the organization; 404 otherwise — intake-files/BRIEF.md:78

## Work items
- `files.upload-download-url`
- `access.upload-read-own-organization`
