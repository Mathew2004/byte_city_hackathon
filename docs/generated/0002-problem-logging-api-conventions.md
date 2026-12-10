# 0002 Problem brief, structured logging, API conventions

Date: 2026-12-10 (about 18:15, contest build window closes 22:00 UTC+06:00)

## Goal

The product is now known: the BYTE CITY AI Hackathon problem *Night Watch* (`problem_set/`).
Write a precise problem brief, point the agent instructions at it, add proper logging and API
design conventions to the template. No `/decide` logic yet.

## What changed

- `PROBLEM.md` (new): structured summary of both PDFs and Night 0: logistics and deadline, API
  contract, timing, request/response schemas, error codes, bank mechanics and pipeline, rule
  language, all built-in facts and features as one table, desk wording conventions, compile
  failures, a worked Night 0 example, scoring, a conditions checklist, and open questions the
  documents do not answer.
- `AGENTS.md` (rewritten for the contest): mission, deadline, delivery order, decided
  architecture (in-memory, one instance, no Postgres), API design rules, logging rules, test rules.
  `CLAUDE.md` and `README.md` point to `PROBLEM.md`.
- `src/lib/logger.js` (new): JSON-lines logger, levels, child loggers, error serialization with
  `cause`, key-based secret redaction at any depth, never throws on circular/BigInt values,
  optional synchronous append to `LOG_FILE`.
- `src/lib/http.js` (new): `HttpError(status, CODE)`, `requestLogger` (request id from a safe
  `X-Request-Id` or a UUID, echoed in the response; one access-log line per request with method,
  path, status, duration and `res.locals.logFields`; `/health` at debug; warning on client abort),
  `notFound` (404 `NOT_FOUND`), `errorHandler` (codes only: `MALFORMED_JSON`,
  `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `BAD_REQUEST`, `INTERNAL_ERROR`).
- `src/app.js`: `createApp({ logger })`; ETag off; JSON parsed for any Content-Type; body limit
  raised to 1 MB (a 413 would fail an event).
- `src/config.js`: `LOG_LEVEL` (validated) and `LOG_FILE`.
- `src/server.js`, `src/migrate.js`: use the logger; crashes (`uncaughtException`,
  `unhandledRejection`, listen errors) are logged as JSON then exit 1.
- `.gitignore`: `logs/`, `*.log`, `npm-debug.log*`. `compose.yaml`: passes `LOG_LEVEL`.

## Decisions and trade-offs

- **Own logger instead of pino**: about 50 lines, no dependency, synchronous writes so nothing is
  lost on `process.exit`. Fine for the contest load (bursts of ~30 requests). Revisit only if
  logging shows up in latency.
- **Logs to stdout**; a file only when `LOG_FILE` is set (container filesystem is read-only).
- **Error bodies use codes only**, matching the contest's `{"error":"CODE"}` format.
- **PDF hidden-content check**: text extracted with PyMuPDF and compared against rendered pages
  (contrast per text span, tiny fonts, off-page text, render mode, layers, annotations,
  attachments). Nothing hidden was found; the brief uses visible text only.
- **Architecture for the contest** (recorded in AGENTS.md): in-memory per-session state in one
  process; Postgres pipeline dormant.

## Migrations

None.

## Tests

- `npm run coverage`: 6 files, 136 tests, 100% statements/branches/functions/lines. New:
  `tests/logger.test.js`, `tests/http.test.js`; `tests/app.test.js` covers error codes, any
  Content-Type, 1 MB limit, request ids, access logs; `tests/server.test.js` covers JSON startup and
  shutdown logs, debug health logs, `LOG_FILE`, invalid `LOG_LEVEL`, `EADDRINUSE` logged.
- `npm run test:integration` (local Postgres 18.6): 24 passed.
- Docker: image rebuilt; `/health` 200 with `X-Request-Id`; `POST /decide` with bad JSON →
  400 `{"error":"MALFORMED_JSON"}`.

## Follow-ups / known limits

- Not deployed yet, no git repository yet (the submission needs a GitHub repository).
- `/decide` not implemented. Start with the Night 0 replay test (AGENTS.md delivery order).
- Open questions in PROBLEM.md §12, especially how several matched rules combine into one decision.
- The `uncaughtException`/`unhandledRejection` handlers are not covered by a test (no route can
  trigger them yet).
