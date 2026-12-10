// Runs the migrate CLI (source and bundle) against a real Postgres.
// Needs TEST_DATABASE_URL pointing at a server where the user may CREATE DATABASE; each test gets
// its own throwaway database, so tests never see each other's state.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { logs, root, run } from '../helpers.js';

const adminUrl = process.env.TEST_DATABASE_URL;
if (!adminUrl) throw new Error('Set TEST_DATABASE_URL to run integration tests (see README.md)');

const LOCK_ID = 727_100_001; // same as src/migrate.js
const admin = new pg.Client({ connectionString: adminUrl });
const created = [];
let counter = 0;

beforeAll(() => admin.connect());
afterAll(async () => {
  for (const name of created) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.end();
});

async function freshDatabase() {
  const name = `migrate_test_${process.pid}_${counter++}`;
  await admin.query(`CREATE DATABASE ${name}`);
  created.push(name);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

async function query(url, sql, params) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows;
  } finally {
    await client.end();
  }
}

const historyCount = async (url) =>
  Number((await query(url, 'SELECT count(*) FROM drizzle.__drizzle_migrations'))[0].count);
const tableExists = async (url, table) =>
  (await query(url, 'SELECT to_regclass($1) IS NOT NULL AS present', [table]))[0].present;

// Writes a migrations folder in Drizzle's format: meta/_journal.json plus one .sql file per entry.
function migrationsFolder(migrations) {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
  mkdirSync(join(dir, 'meta'));
  const entries = migrations.map((m, idx) => ({ idx, version: '7', when: m.when, tag: m.tag, breakpoints: true }));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify({ version: '7', dialect: 'postgresql', entries }));
  for (const m of migrations) writeFileSync(join(dir, `${m.tag}.sql`), m.sql);
  return dir;
}

const BP = '\n--> statement-breakpoint\n';
const createA = { tag: '0000_a', when: 1_000, sql: 'CREATE TABLE a (id int);' };
const createB = { tag: '0001_b', when: 2_000, sql: 'CREATE TABLE b (id int);' };

describe.each(['src/migrate.js', 'dist/migrate.cjs'])('%s', (script) => {
  const migrate = (url, folder, extraEnv = {}) =>
    run(script, { DATABASE_URL: url, ...(folder && { MIGRATIONS_DIR: folder }), ...extraEnv });

  it('applies the real ./drizzle migrations to an empty database', async () => {
    const url = await freshDatabase();
    const { code, stdout } = await migrate(url);
    expect(code).toBe(0);
    expect(stdout).toMatch(/migrations are up to date/);
    const journal = JSON.parse(readFileSync(join(root, 'drizzle/meta/_journal.json'), 'utf8'));
    expect(await historyCount(url)).toBe(journal.entries.length);
  });

  it('is idempotent: a second run changes nothing', async () => {
    const url = await freshDatabase();
    const folder = migrationsFolder([createA, createB]);
    expect((await migrate(url, folder)).code).toBe(0);
    expect((await migrate(url, folder)).code).toBe(0);
    expect(await historyCount(url)).toBe(2);
  });

  it('applies only the new migration when one is added later', async () => {
    const url = await freshDatabase();
    expect((await migrate(url, migrationsFolder([createA]))).code).toBe(0);
    expect(await tableExists(url, 'b')).toBe(false);
    expect((await migrate(url, migrationsFolder([createA, createB]))).code).toBe(0);
    expect(await tableExists(url, 'b')).toBe(true);
    expect(await historyCount(url)).toBe(2);
  });

  it('runs statements separated by statement-breakpoint', async () => {
    const url = await freshDatabase();
    const folder = migrationsFolder([{ tag: '0000_x', when: 1_000, sql: `CREATE TABLE x (id int);${BP}INSERT INTO x VALUES (1), (2);` }]);
    expect((await migrate(url, folder)).code).toBe(0);
    expect((await query(url, 'SELECT count(*) FROM x'))[0].count).toBe('2');
  });

  it('serialises concurrent runs (several replicas or deploys at once)', async () => {
    const url = await freshDatabase();
    // The sleep widens the race window: without the advisory lock, two runs would both try CREATE TABLE.
    const folder = migrationsFolder([{ tag: '0000_slow', when: 1_000, sql: `SELECT pg_sleep(1);${BP}CREATE TABLE slow (id int);` }]);
    const results = await Promise.all([migrate(url, folder), migrate(url, folder), migrate(url, folder)]);
    expect(results.map((r) => r.code)).toEqual([0, 0, 0]);
    expect(await historyCount(url)).toBe(1);
  });

  it('waits for another migrator instead of timing out', async () => {
    const url = await freshDatabase();
    const holder = new pg.Client({ connectionString: url });
    await holder.connect();
    await holder.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    const pending = migrate(url, migrationsFolder([createA]));
    await new Promise((r) => setTimeout(r, 6_000)); // longer than the 5 s lock_timeout
    await holder.end(); // releases the lock
    expect((await pending).code).toBe(0);
    expect(await tableExists(url, 'a')).toBe(true);
  });

  it('rolls back every pending migration when one fails', async () => {
    const url = await freshDatabase();
    const broken = { tag: '0001_broken', when: 2_000, sql: `CREATE TABLE b (id int);${BP}SELECT * FROM no_such_table;` };
    const { code, stdout } = await migrate(url, migrationsFolder([createA, broken]));
    expect(code).toBe(1);
    expect(stdout).toMatch(/migration failed/);
    expect(stdout).toMatch(/no_such_table/); // the Postgres cause is logged, not only Drizzle's wrapper
    expect(await tableExists(url, 'a')).toBe(false);
    expect(await tableExists(url, 'b')).toBe(false);
    expect(await historyCount(url)).toBe(0);
  });

  it('gives up after the lock timeout instead of blocking traffic behind a locked table', async () => {
    const url = await freshDatabase();
    expect((await migrate(url, migrationsFolder([createA]))).code).toBe(0);

    const app = new pg.Client({ connectionString: url }); // e.g. a long transaction in the API
    await app.connect();
    await app.query('BEGIN');
    await app.query('LOCK TABLE a IN ACCESS SHARE MODE');
    const alter = { tag: '0001_alter', when: 2_000, sql: 'ALTER TABLE a ADD COLUMN name text;' };
    const started = Date.now();
    const { code, stdout } = await migrate(url, migrationsFolder([createA, alter]));
    await app.query('ROLLBACK');
    await app.end();

    expect(code).toBe(1);
    expect(stdout).toMatch(/lock timeout/);
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it('refuses to run when an applied migration was edited', async () => {
    const url = await freshDatabase();
    expect((await migrate(url, migrationsFolder([createA]))).code).toBe(0);
    const edited = { ...createA, sql: 'CREATE TABLE a (id bigint);' };
    const { code, stdout } = await migrate(url, migrationsFolder([edited, createB]));
    expect(code).toBe(1);
    expect(stdout).toMatch(/0000_a was edited after it was applied/);
    expect(await tableExists(url, 'b')).toBe(false);
  });

  it('refuses to run when a new migration is older than the last applied one (Drizzle would skip it)', async () => {
    const url = await freshDatabase();
    expect((await migrate(url, migrationsFolder([createA, createB]))).code).toBe(0);
    // Typical after merging two branches: this file was generated before 0001_b but merged after it.
    const late = { tag: '0002_late', when: 1_500, sql: 'CREATE TABLE late (id int);' };
    const { code, stdout } = await migrate(url, migrationsFolder([createA, createB, late]));
    expect(code).toBe(1);
    expect(stdout).toMatch(/0002_late is older than the last applied migration/);
    expect(await tableExists(url, 'late')).toBe(false);
  });

  it('allows a database that is ahead of the code (image rollback), with a warning', async () => {
    const url = await freshDatabase();
    expect((await migrate(url, migrationsFolder([createA, createB]))).code).toBe(0);
    const { code, stdout } = await migrate(url, migrationsFolder([createA]));
    expect(code).toBe(0);
    expect(logs(stdout).find((l) => l.level === 'warn')).toMatchObject({ unknown: 1 });
  });

  it('honours SET LOCAL lock_timeout inside a migration that needs longer', async () => {
    const url = await freshDatabase();
    const sql = `SET LOCAL lock_timeout = '30s';${BP}CREATE TABLE c (id int);`;
    expect((await migrate(url, migrationsFolder([{ tag: '0000_c', when: 1_000, sql }]))).code).toBe(0);
    expect(await tableExists(url, 'c')).toBe(true);
  });
});
