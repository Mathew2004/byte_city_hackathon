# byte-city API: Night Watch

Service for the BYTE CITY AI Hackathon problem *Night Watch* (see [PROBLEM.md](PROBLEM.md) and the
official sources in `problem_set/`). Built on a production-ready Node.js template; today it serves:

```
GET /health  ->  200 {"status":"ok"}
```

Stack: Node.js 24, Express 5, PostgreSQL 18 + Drizzle (migrations), Vitest, esbuild, Docker.
Rules for contributors and coding agents are in [AGENTS.md](AGENTS.md). The migration rulebook is
[docs/migrations.md](docs/migrations.md). Each iteration's notes are in [docs/generated/](docs/generated/).

## Run

Everything in Docker (Postgres, then the migration job, then the API):

```bash
docker compose up --build
curl http://127.0.0.1:8080/health
```

`docker compose down -v` deletes the database volume. If port 5432 or 8080 is taken:
`DB_PORT=5433 API_PORT=8081 docker compose up --build`.

Local development:

```bash
npm install
npm run dev               # http://localhost:3000/health
```

With a local database: `docker compose up -d db`, then
`DATABASE_URL=postgres://app:app@localhost:5432/app npm run db:migrate`.

## Configuration

| Variable | Default | Used by | Meaning |
| --- | --- | --- | --- |
| `PORT` | `3000` | API | Port to listen on. Must be an integer 0-65535 or the process exits. |
| `LOG_LEVEL` | `info` | API, migrate | `debug`, `info`, `warn` or `error`. Logs are JSON lines on stdout. |
| `LOG_FILE` | unset | API, migrate | Also append logs to this file (local debugging; `logs/` and `*.log` are gitignored). |
| `DATABASE_URL` | none (required) | migrate | Postgres connection string. Use `sslmode=require` for managed databases. |
| `POSTGRES_PASSWORD` | `app` | compose | Password for the compose Postgres. Set a real one outside local use. |
| `DB_PORT`, `API_PORT` | `5432`, `8080` | compose | Host ports, bound to 127.0.0.1. |

## Tests

```bash
npm test                  # unit: app, config, server and migrate entry points (source and bundle)
npm run coverage          # same, fails under 100% coverage
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:integration
```

Integration tests need a Postgres user allowed to `CREATE DATABASE`; each test uses its own
throwaway database. Quick local server: `docker compose up -d db` and use
`postgres://app:app@localhost:5432/app` as `TEST_DATABASE_URL`.

CI (`.github/workflows/ci.yml`) runs the migration checks, unit tests with coverage, integration
tests against Postgres, then builds the image and checks the compose stack end to end (health,
migration exit code, Docker healthcheck, idempotent re-migration, clean SIGTERM stop).

## Production image

- Multi-stage build; runtime is `FROM scratch` with only the Node binary (copied from the same
  `node:24-alpine` that built the bundle), its shared libraries, `server.cjs`, `migrate.cjs` and
  `drizzle/`. No shell, no npm, no `node_modules`.
- Runs as uid 65534, has a Node-based `HEALTHCHECK`, handles SIGTERM.
- Migrations: same image, `node migrate.cjs`, run once per release before the API rolls out.

```bash
docker build -t byte-city-api:$(git rev-parse --short HEAD) .
docker run --rm -e DATABASE_URL=... byte-city-api:<sha> node migrate.cjs
docker run -d -p 127.0.0.1:8080:3000 byte-city-api:<sha>
```
