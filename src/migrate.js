// Applies pending migrations from ./drizzle, then exits. Run it as a one-off step before the new
// API version starts (compose: the `migrate` service; production: a release job). Never run it
// from the API process itself. See docs/migrations.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { loadConfig } from './config.js';
import { createLogger } from './lib/logger.js';

// Any fixed number works; every migrate process takes the same lock, so two deploys or replicas
// starting at once apply migrations one after the other instead of racing.
const ADVISORY_LOCK_ID = 727_100_001;
// A DDL statement waiting for a lock blocks every query queued behind it, which takes the API down.
// Fail fast instead and retry the deploy. A migration can raise it with SET LOCAL lock_timeout.
const LOCK_TIMEOUT = '5s';

const config = loadConfig();
const logger = createLogger({ level: config.logLevel, file: config.logFile });

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  const folder = process.env.MIGRATIONS_DIR ?? 'drizzle';
  const migrations = readMigrationFiles({ migrationsFolder: folder });
  const tags = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')).entries.map((e) => e.tag);

  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    // Take the lock before setting lock_timeout, so a second migrator waits for the first instead of failing.
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);
    await client.query(`SET lock_timeout = '${LOCK_TIMEOUT}'`);
    await checkHistory(client, migrations, tags);
    // Drizzle applies all pending migrations in one transaction: either all of them or none.
    await migrate(drizzle({ client }), { migrationsFolder: folder });
    logger.info('migrations are up to date', { migrations: migrations.length });
  } finally {
    await client.end(); // ending the session also releases the advisory lock
  }
}

// Drizzle only compares timestamps: it silently ignores an edited migration and silently skips a
// migration older than the last applied one (common after merging two branches). Refuse both.
async function checkHistory(client, migrations, tags) {
  const { rows: [table] } = await client.query(
    "SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present",
  );
  if (!table.present) return;
  const { rows } = await client.query('SELECT hash, created_at FROM drizzle.__drizzle_migrations');
  const applied = new Map(rows.map((r) => [Number(r.created_at), r.hash]));
  const lastApplied = Math.max(0, ...applied.keys());

  const problems = [];
  migrations.forEach((m, i) => {
    const hash = applied.get(m.folderMillis);
    if (hash === undefined && m.folderMillis < lastApplied) {
      problems.push(`${tags[i]} is older than the last applied migration and would be skipped. Regenerate it.`);
    } else if (hash !== undefined && hash !== m.hash) {
      problems.push(`${tags[i]} was edited after it was applied. Revert it and add a new migration.`);
    }
  });
  if (problems.length) throw new Error(`Migration history check failed:\n- ${problems.join('\n- ')}`);

  // The database is ahead of this code, e.g. an image rollback. Allowed, because migrations must
  // stay compatible with the previous release (expand/contract), but worth a log line.
  const known = new Set(migrations.map((m) => m.folderMillis));
  const unknown = [...applied.keys()].filter((t) => !known.has(t)).length;
  if (unknown) logger.warn('database has migrations this release does not know about', { unknown });
}

main().catch((err) => {
  // Drizzle wraps the Postgres error ("Failed query: ..."); the logger also prints err.cause,
  // which holds the reason (lock timeout, syntax error, ...).
  logger.error('migration failed', { err });
  process.exit(1);
});
