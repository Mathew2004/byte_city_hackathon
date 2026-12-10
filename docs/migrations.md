# Database migrations

The schema will change many times while the product takes shape. Every change goes through a
migration file, is tested, and is deployed in a way that never needs downtime and never needs a
schema rollback. This file is the rulebook. Agents: follow it exactly.

## How it works

- Tables are defined in `src/db/schema.js` (Drizzle ORM).
- `npm run db:generate` compares the schema with the last snapshot in `drizzle/meta/` and writes the
  next SQL file, `drizzle/NNNN_name.sql`, plus a journal entry and a snapshot.
- `npm run db:migrate` (locally) or `node migrate.cjs` (in the image) runs `src/migrate.js`, which:
  1. takes a Postgres advisory lock, so concurrent runs apply migrations one after another;
  2. sets `lock_timeout = 5s`, so a DDL statement that cannot get its lock fails instead of
     blocking all API queries queued behind it;
  3. refuses to run if an applied migration file was edited, or if an unapplied migration is older
     than the last applied one (Drizzle would silently skip it);
  4. applies all pending migrations in **one transaction**: all succeed or none do;
  5. records each one in `drizzle.__drizzle_migrations`.
- Migrations run as a separate one-off step **before** the new API version starts: the `migrate`
  service in `compose.yaml`, or a release job in production. The API process never migrates.
  (Reasons: several replicas would race, startup would be slow and could time out health checks,
  and the API's database user should not need DDL rights.)

## Workflow for a schema change

1. Read the latest files in `docs/generated/` and the current `src/db/schema.js`.
2. Edit `src/db/schema.js`.
3. `npm run db:generate -- --name=<short_snake_case_description>`.
4. **Read the generated SQL.** drizzle-kit turns a rename into drop + add (data loss) unless you
   answer its prompt, and it never writes backfills. Fix the SQL by hand if needed, before it is
   ever applied anywhere.
5. For changes the schema cannot express (data backfill, extension, trigger), write a custom one:
   `npx drizzle-kit generate --custom --name=<name>` and put the SQL in the empty file.
6. `npm run db:check` and `npm test` (checks journal order, file and snapshot consistency).
7. `TEST_DATABASE_URL=... npm run test:integration`, then apply to your local database with
   `npm run db:migrate` and run the app against it.
8. Write the iteration note in `docs/generated/` and say which deploy phase (expand or contract)
   this migration belongs to.

## Hard rules

1. **Never edit or delete a migration that has been applied anywhere** (any shared database:
   staging, production, a teammate's). Add a new migration that fixes it. `migrate.js` refuses to
   run if an applied file's hash changed.
2. **Never reorder, renumber or re-timestamp existing migrations.**
3. **Every migration must work with the previous release of the code** still running, because
   during a rolling deploy old and new API containers run at the same time, and a rollback runs the
   old image against the new schema. That rules out, in a single release:
   dropping or renaming a column or table the old code uses, adding a `NOT NULL` column without a
   default, narrowing a type, adding a constraint the old code could violate.
   Use expand/contract (below) for those.
4. **No down migrations.** Recovery is roll-forward: write a new migration. Rule 3 makes rolling
   back the *code* safe without touching the schema.
5. **One concern per migration**, with a name that says what it does.
6. **Keep each migration fast.** Everything runs in one transaction that holds its locks until the
   end. Anything that rewrites or scans a big table must be planned (see "Big tables").
7. **Never put secrets or environment-specific data in a migration.**
8. **Never use `CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY` inside a migration**: they
   cannot run in a transaction and the migration fails. A unit test enforces this. See "Big tables".

## Expand / contract recipes

Each step below is a separate release (deploy), in order.

**Add a required column**
1. Add it nullable, or `NOT NULL DEFAULT <constant>` (Postgres 11+ adds a constant default without
   rewriting the table). Deploy code that writes it.
2. Backfill existing rows (custom migration, in batches if the table is big).
3. `ALTER TABLE ... ALTER COLUMN ... SET NOT NULL`. On a big table, first add
   `CHECK (col IS NOT NULL) NOT VALID`, then `VALIDATE CONSTRAINT` in a later migration; then
   `SET NOT NULL` uses the validated check and does not scan.

**Rename a column or table**
1. Add the new column. Deploy code that writes both and reads the old one.
2. Backfill new from old. Deploy code that reads the new one (still writes both).
3. Deploy code that no longer uses the old column.
4. Drop the old column.

**Drop a column or table**
1. Deploy code that no longer reads or writes it (with Drizzle, remove it from `schema.js` only in
   step 2; until then the code simply stops using it).
2. Next release: remove it from `schema.js`, generate, deploy the drop.

**Change a column type**: add a new column of the new type, then follow the rename recipe.

**Add a foreign key or check constraint on existing data**
1. `ADD CONSTRAINT ... NOT VALID` (fast, only checks new rows).
2. Later migration: `VALIDATE CONSTRAINT ...` (scans without blocking writes).

**Add a unique constraint**: create a unique index first (see "Big tables"), then
`ADD CONSTRAINT ... UNIQUE USING INDEX ...`.

## Big tables

- **Indexes:** on a table with real traffic, create the index outside the migration first, by hand
  or with a release job: `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_name ON ...;`. Then the
  migration contains `CREATE INDEX IF NOT EXISTS idx_name ON ...;`, which is a no-op where the
  index exists and still builds it on fresh databases (dev, CI, tests). If a concurrent build
  fails, it leaves an `INVALID` index: drop it and retry.
- **Backfills:** update in batches (for example 5,000 rows per statement) so one transaction does
  not lock or bloat the table. A backfill too big for one deploy transaction is a separate script
  or job, not a migration.
- **Locks:** `lock_timeout` is 5 s. If a migration fails with "canceling statement due to lock
  timeout", something held a conflicting lock (long transaction, open psql session). Find it in
  `pg_stat_activity`, then retry the deploy. Only if a statement legitimately needs longer, put
  `SET LOCAL lock_timeout = '30s';` at the top of that migration (applies to the migration
  transaction only).
- Statements that take an `ACCESS EXCLUSIVE` lock (most `ALTER TABLE`) block reads too while they
  wait. Keep them short and separate from slow work.

## Merging branches that both add migrations

drizzle-kit numbers files and records a timestamp (`when`) when you generate them. If two branches
each generate a migration:

- the numbers collide (`0003_a`, `0003_b`), and/or
- the one merged second may be **older** than one already applied, which Drizzle would skip.

Fix, on the branch merged second: delete your unapplied migration file, its snapshot and its
journal entry, merge `main`, and run `npm run db:generate` again. `npm run db:check`, the unit
tests (timestamps must increase) and `migrate.js` (refuses an older unapplied migration) all catch
this if it is missed.

## Deploy order

1. Back up the database (or confirm point-in-time recovery is on) before any migration that drops
   or rewrites data.
2. Build the image once; the same image is used for the migration and the API.
3. Run the migration job: `docker run --rm -e DATABASE_URL=... <image> node migrate.cjs`.
   If it fails, nothing was applied (one transaction); the old API keeps running. Fix and retry.
4. Roll out the API. Old and new versions overlap; rule 3 keeps that safe.
5. Contract steps (drops) go out in a later release, after no running code uses the old shape.

## Database roles (production)

- Migration job: a role that owns the schema (DDL rights).
- API: a role with only `SELECT, INSERT, UPDATE, DELETE` on the app tables (plus sequence usage).
  Grant new tables to it in the migration that creates them, or set
  `ALTER DEFAULT PRIVILEGES` once. Then a bug or injection in the API cannot drop a table.

## Testing migrations

- `tests/migrate.test.js` (unit, no database): journal order, file/snapshot consistency, no
  `CONCURRENTLY`, CLI failure modes.
- `tests/integration/migrate.test.js` (real Postgres, each test in a fresh database): fresh apply,
  idempotency, incremental apply, concurrency, waiting for the lock, full rollback on failure,
  lock timeout, edited and out-of-order migrations, database ahead of code.
- For a migration with a backfill or data transformation, add an integration test that seeds data
  with the previous migrations, applies the new one and checks the data.
