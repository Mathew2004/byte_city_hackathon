# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

AGENTS.md above is the source of truth (workflow, commands, rules, pitfalls). Do not duplicate it
here; update AGENTS.md instead. Extra notes for Claude Code:

## Every task

- First read `PROBLEM.md` (the contest problem; sources in `problem_set/`), then every file in
  `docs/generated/` (oldest first). Last step of every task: write the
  next `docs/generated/NNNN-slug.md` note in the format AGENTS.md describes.
- Remote: https://github.com/Mathew2004/byte_city_hackathon (branch `main`). Commit messages follow
  Conventional Commits (`feat`, `fix`, `test`, `docs`, `build`, `ci`, `chore`, `refactor`).

## Running single tests

```bash
npx vitest run --project unit tests/app.test.js            # one file
npx vitest run --project unit -t "returns a JSON 404"      # by test name
TEST_DATABASE_URL=... npx vitest run --project integration -t "concurrent"
```

Both projects run `tests/global-setup.js` first, which builds `dist/` (tests run the entry points
from source and from the bundle). Tests that start servers bind local ports; in the Claude Code
sandbox that fails with `listen EPERM` unless `sandbox.network.allowLocalBinding` is enabled.

## Big picture

- Two entry points, one image: `src/server.js` (API) and `src/migrate.js` (one-off migration job)
  are bundled by esbuild into `dist/server.cjs` and `dist/migrate.cjs`; the scratch image runs
  either. `compose.yaml` chains `db` (healthy) -> `migrate` (exits 0) -> `api`.
- `src/app.js` only builds the Express app; `server.js` owns process concerns (listen, timeouts,
  signals). Unit tests import `createApp` directly; entry points are tested as child processes
  (`tests/helpers.js`), which is why they are excluded from coverage.
- Migration safety lives in `src/migrate.js`, not in Drizzle: advisory lock -> `lock_timeout` ->
  history check (hash / timestamp vs `drizzle.__drizzle_migrations`) -> Drizzle `migrate()` in one
  transaction. Its behaviour is pinned by `tests/integration/migrate.test.js`, which builds
  fixture migration folders and points the CLI at them with `MIGRATIONS_DIR`.
