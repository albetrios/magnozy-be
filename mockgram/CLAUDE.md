# Mockgram — rules for AI agents

- **On demand only.** Start Mockgram (`pnpm mockgram:start`) or run its test cases only when the user asks
  ("start mockgram", "test mockgram", "run S-HOOK-10"). Never as part of `pnpm test`, a commit, a push or CI.
- **Copy database only.** The test copy uses `mockgram/.run/app.env` and the copy database `magnozy_ti` in
  `mockgram-postgres`; `hide-env-local.cjs` hides `.env.local` from it. Never point it at `.env.local`, the `magnozy` database or `magnozy-be-postgres`, and never
  weaken the checks in `lib/env.js` (`copyOnlyProblems`) or `lib/shared.js` (`testDbContainer`).
- **Ask first** before a test marked "ask first" (time jump, row change, restart mode) or a plan change.
- **Change Mockgram only** when what magnozy-be sends to, receives from or reads from Instagram changed
  (skill: `agent-os/skills/be-mockgram/SKILL.md`).
- **Report:** record results with `tools/record-result.mjs`, build with `report/build.mjs`, publish as a private
  artifact (see `report/README.md`).
- No real keys, real emails (only `@example.com`), real Instagram ids or personal paths in any file here.
