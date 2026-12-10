// Checks that need no database: the migration files themselves and the migrate CLI's failure modes.
// Behaviour against a real Postgres is in tests/integration/migrate.test.js.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { logs, root, run } from './helpers.js';

const folder = join(root, 'drizzle');
const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8'));

describe('migration files', () => {
  it('has at least the baseline migration', () => {
    expect(journal.entries.length).toBeGreaterThan(0);
    expect(journal.entries[0].tag).toBe('0000_baseline');
  });

  it('numbers entries 0, 1, 2, ... with matching tag prefixes', () => {
    journal.entries.forEach((entry, i) => {
      expect(entry.idx).toBe(i);
      expect(entry.tag.startsWith(String(i).padStart(4, '0') + '_')).toBe(true);
    });
  });

  it('has strictly increasing timestamps, or Drizzle would silently skip a migration', () => {
    for (let i = 1; i < journal.entries.length; i++) {
      expect(journal.entries[i].when, journal.entries[i].tag).toBeGreaterThan(journal.entries[i - 1].when);
    }
  });

  it('has no timestamp in the future (a clock-skewed machine would block every later migration)', () => {
    for (const entry of journal.entries) expect(entry.when, entry.tag).toBeLessThanOrEqual(Date.now());
  });

  it('has exactly one .sql file per journal entry', () => {
    const files = readdirSync(folder).filter((f) => f.endsWith('.sql')).sort();
    expect(files).toEqual(journal.entries.map((e) => `${e.tag}.sql`).sort());
  });

  it('has a snapshot for every migration, so drizzle-kit can diff the next one', () => {
    const snapshots = readdirSync(join(folder, 'meta')).filter((f) => f.endsWith('_snapshot.json')).sort();
    expect(snapshots).toEqual(journal.entries.map((e) => `${e.tag.slice(0, 4)}_snapshot.json`).sort());
  });

  it('never uses CREATE INDEX CONCURRENTLY, which cannot run inside the migration transaction', () => {
    for (const entry of journal.entries) {
      const sql = readFileSync(join(folder, `${entry.tag}.sql`), 'utf8');
      expect(sql, entry.tag).not.toMatch(/\bCONCURRENTLY\b/i);
    }
  });
});

describe('migrate CLI without a usable database', () => {
  describe.each(['src/migrate.js', 'dist/migrate.cjs'])('%s', (script) => {
    it('exits 1 when DATABASE_URL is missing', async () => {
      const { code, stdout } = await run(script);
      expect(code).toBe(1);
      expect(logs(stdout)).toEqual([expect.objectContaining({ level: 'error', msg: 'migration failed', err: expect.objectContaining({ message: 'DATABASE_URL is not set' }) })]);
    });

    it('exits 1 quickly when the database is unreachable', async () => {
      const { code, stdout } = await run(script, { DATABASE_URL: 'postgres://app:app@127.0.0.1:1/app' });
      expect(code).toBe(1);
      expect(logs(stdout)[0]).toMatchObject({ msg: 'migration failed', err: { code: 'ECONNREFUSED' } });
    });

    it('exits 1 when the migrations folder is missing', async () => {
      const { code, stdout } = await run(script, {
        DATABASE_URL: 'postgres://app:app@127.0.0.1:1/app',
        MIGRATIONS_DIR: 'does-not-exist',
      });
      expect(code).toBe(1);
      expect(logs(stdout)[0]).toMatchObject({ msg: 'migration failed' });
    });

    it('does not print the database password', async () => {
      const { stdout, stderr } = await run(script, { DATABASE_URL: 'postgres://app:s3cret-pw@127.0.0.1:1/app' });
      expect(stdout + stderr).not.toContain('s3cret-pw');
    });
  });
});
