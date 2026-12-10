# 0001 Initial template: /health, migrations, production Docker

Date: 2026-12-10

## Goal

Create a production-ready API template, modelled on the hall-dining project
(`personal-project-3206/hall-dining`: Express 5, Drizzle, esbuild bundle, `FROM scratch` image),
before the product domain is known. Only `GET /health` returning 200. The template must handle
frequent schema migrations safely, deploy with Docker, and be tested from every angle.

## What changed

- `package.json`, `.nvmrc`: single package at the repo root (API only, no frontend). Node 24
  (current LTS), Express 5.3, drizzle-orm 0.45, pg 8.23, drizzle-kit 0.31, esbuild 0.28, Vitest 5.1.
- `src/app.js`: `createApp()` with `GET /health` (`{"status":"ok"}`, `Cache-Control: no-store`),
  JSON 404, `errorHandler` (keeps exposed 4xx, generic 500, logs the error), `x-powered-by` off,
  JSON body limit 100 kb.
- `src/config.js`: `loadConfig(env)` validates `PORT` strictly (rejects `''`, `' 80'`, `1e3`, ...).
- `src/server.js`: listen, keep-alive 65 s / headers 66 s, SIGTERM/SIGINT graceful shutdown with
  10 s forced exit, rethrows listen errors.
- `src/migrate.js`: one-off migration CLI: advisory lock, then `lock_timeout = 5s`, history check
  (edited applied migration, out-of-order unapplied migration), Drizzle migrator (one
  transaction), warning when the database is ahead of the code. Prints the Postgres cause.
- `src/db/schema.js` (empty), `drizzle.config.js`, `drizzle/0000_baseline.sql` (empty baseline so
  the pipeline works before the first table).
- `Dockerfile`, `.dockerignore`, `compose.yaml`, `.gitignore`, `.github/workflows/ci.yml`.
- `AGENTS.md` (rules, pitfalls table, deploy notes), `CLAUDE.md` (imports AGENTS.md),
  `README.md`, `docs/migrations.md` (migration rulebook).
- Tests: `tests/app.test.js`, `tests/config.test.js`, `tests/server.test.js`,
  `tests/migrate.test.js`, `tests/integration/migrate.test.js`, `tests/helpers.js`,
  `tests/global-setup.js` (builds `dist/` once), `vitest.config.js` (projects `unit` and
  `integration`, 100% coverage threshold).

## Decisions and trade-offs

- **Liveness only.** `/health` does not touch Postgres, so a database outage does not make the
  orchestrator restart all API containers. A `/ready` can be added when a platform needs it.
- **No database pool yet.** Nothing in the API queries the database, so no pool is created;
  AGENTS.md says how to add one (one pool, timeouts, `error` handler, close on shutdown).
- **Migrations as a separate job**, never at API startup: replicas would race, startup would be
  slow, and the API role should not need DDL rights.
- **Drizzle migrator wrapped, not replaced.** Drizzle only compares timestamps, so `migrate.js`
  adds the checks it lacks (edited and skipped migrations) instead of writing a custom migrator.
- **Advisory lock before `lock_timeout`.** Otherwise a second migrator would time out waiting for
  the first instead of waiting its turn (tested).
- **Docker differs from hall-dining in two ways:** the Node binary comes from the same
  `node:24-alpine` image that builds the bundle (hall-dining used Alpine's `nodejs` package, which
  can be a different major version than the build image), and **no UPX** (UPX added ~0.5 s per
  start, which the Node-based `HEALTHCHECK` would pay every 15 s, raises memory use and trips some
  scanners). Cost: larger image, about 184 MB reported by `docker image ls` (the official Node
  binary includes full ICU). The bundle is not minified, for readable stack traces (1.6 MB).
- **`chroot /rootfs node` in the build** proves the copied filesystem has every library Node needs.
- Compose hardening: `read_only`, `tmpfs /tmp`, `cap_drop: ALL`, `no-new-privileges`, ports
  bound to 127.0.0.1, Postgres 18 volume on `/var/lib/postgresql`.

## Bugs found by the tests

1. Express 5 calls the `listen` callback with the error on `EADDRINUSE`; the callback then read
   `server.address().port` of a server that was not listening and crashed with a misleading
   `TypeError`. Fixed: the callback rethrows the real error.
2. Drizzle wraps Postgres errors as `Failed query: ...`, so a lock timeout was logged without the
   reason. Fixed: `migrate.js` prints `err.cause.message`.

## Migrations

`0000_baseline` (empty). No schema yet. Deploy note: none.

## Tests

- Unit (`npm test`, no database): 78 tests, 4 files. Health (200, JSON, no-store, HEAD, trailing
  slash, case, query string, 100 concurrent requests), 404 for other methods and paths, odd and
  malicious paths never 5xx, malformed JSON 400, oversized body 413, error handler branches,
  `PORT` validation, server entry point from source and bundle (SIGTERM, SIGINT, idle keep-alive
  connection does not delay shutdown, double signal, bad `PORT`, port in use, starts without a
  database), migration file consistency, migrate CLI failures (no URL, unreachable database,
  missing folder, password never printed). `npm run coverage`: 100% statements, branches,
  functions, lines.
- Integration (`npm run test:integration`, Postgres 18.6 local): 24 tests (12 each for source and
  bundle): real migrations on an empty database, idempotency, incremental apply, statement
  breakpoints, 3 concurrent runs, waiting on the lock longer than `lock_timeout`, full rollback on
  failure, lock timeout instead of hanging, edited migration refused, out-of-order migration
  refused, database ahead of code allowed with warning, `SET LOCAL lock_timeout` override.
- Docker (manual, same steps as CI): image builds; runtime has Node 24, working ICU and root CAs;
  `docker compose up` runs migrate (exit 0) then the API; `/health` 200 on the published port;
  Docker healthcheck `healthy`; second migrate run is a no-op; `docker compose stop api` takes
  under 1 s and exits 0.
- `npm run db:check` passes; `npm run db:generate` reports no schema changes.

## Follow-ups / known limits

- CI workflow is written but not run yet (no git repository or remote).
- Pin `node:24-alpine` and `postgres:18-alpine` by digest before the first production deploy.
- Not added until needed: structured logging and request ids, `trust proxy`, rate limiting, CORS,
  security headers, metrics, `/ready`, a database pool, linting.
