import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../src/lib/logger.js';

function capture(options = {}) {
  let output = '';
  const logger = createLogger({ write: (line) => (output += line), ...options });
  return { logger, lines: () => output.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)), raw: () => output };
}

describe('createLogger', () => {
  it('writes one JSON object per line with time, level and msg', () => {
    const { logger, raw, lines } = capture();
    logger.info('hello', { a: 1 });
    expect(raw().endsWith('\n')).toBe(true);
    expect(raw().split('\n')).toHaveLength(2);
    const [line] = lines();
    expect(line).toMatchObject({ level: 'info', msg: 'hello', a: 1 });
    expect(new Date(line.time).toISOString()).toBe(line.time);
  });

  it('defaults to level info and drops lower levels', () => {
    const { logger, lines } = capture();
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    expect(lines().map((l) => l.level)).toEqual(['info', 'warn', 'error']);
  });

  it.each([
    ['debug', ['debug', 'info', 'warn', 'error']],
    ['warn', ['warn', 'error']],
    ['error', ['error']],
  ])('at level %s writes %j', (level, expected) => {
    const { logger, lines } = capture({ level });
    for (const l of ['debug', 'info', 'warn', 'error']) logger[l](l);
    expect(lines().map((l) => l.level)).toEqual(expected);
  });

  it('works without fields', () => {
    const { logger, lines } = capture();
    logger.info('plain');
    expect(Object.keys(lines()[0]).sort()).toEqual(['level', 'msg', 'time']);
  });

  it('keeps every line on one line even when values contain newlines', () => {
    const { logger, raw } = capture();
    logger.info('multi\nline', { text: 'a\nb' });
    expect(raw().split('\n')).toHaveLength(2);
  });

  it('serialises errors with name, message, code, stack and cause', () => {
    const { logger, lines } = capture();
    const cause = Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
    logger.error('failed', { err: new Error('Failed query: ALTER TABLE', { cause }) });
    const { err } = lines()[0];
    expect(err).toMatchObject({ name: 'Error', message: 'Failed query: ALTER TABLE' });
    expect(err.stack).toMatch(/Error: Failed query/);
    expect(err.cause).toMatchObject({ message: 'canceling statement due to lock timeout', code: '55P03' });
  });

  it('redacts secret-looking keys at any depth, and keeps the rest', () => {
    const { logger, raw, lines } = capture();
    logger.info('x', {
      password: 'p1',
      apiKey: 'k1',
      api_key: 'k2',
      DATABASE_URL: 'postgres://u:p2@h/db',
      databaseUrl: 'postgres://u:p3@h/db',
      headers: { authorization: 'Bearer t1', cookie: 'c1' },
      nested: [{ clientSecret: 's1', accessToken: 't2' }],
      amount: 15000,
      memo: 'invest bonus',
    });
    for (const secret of ['p1', 'k1', 'k2', 'p2', 'p3', 't1', 'c1', 's1', 't2']) expect(raw()).not.toContain(secret);
    expect(lines()[0]).toMatchObject({ password: '[REDACTED]', amount: 15000, memo: 'invest bonus' });
  });

  it('does not redact null or undefined secrets (shows they are absent)', () => {
    const { logger, lines } = capture();
    logger.info('x', { password: null });
    expect(lines()[0].password).toBeNull();
  });

  it('never throws on values JSON cannot represent', () => {
    const { logger, lines } = capture();
    const circular = {};
    circular.self = circular;
    expect(() => logger.info('circular', { circular })).not.toThrow();
    expect(() => logger.info('bigint', { n: 10n })).not.toThrow();
    const [a, b] = lines();
    expect(a).toMatchObject({ level: 'info', msg: 'circular', logError: expect.any(String) });
    expect(b).toMatchObject({ msg: 'bigint', logError: expect.any(String) });
  });

  it('child loggers add their fields to every line and keep the level', () => {
    const { logger, lines } = capture({ level: 'warn' });
    const child = logger.child({ requestId: 'r1' }).child({ session_id: 'S-1' });
    child.info('dropped');
    child.warn('kept', { seq: 3 });
    expect(lines()).toEqual([expect.objectContaining({ msg: 'kept', requestId: 'r1', session_id: 'S-1', seq: 3 })]);
  });

  it('lets call fields override bound fields but never time/level/msg order', () => {
    const { logger, lines } = capture();
    logger.child({ a: 1 }).info('m', { a: 2 });
    expect(lines()[0].a).toBe(2);
  });

  it('appends to a file as well as the stream when file is given', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'log-')), 'app.log');
    writeFileSync(file, 'existing\n');
    const { logger, raw } = capture({ file });
    logger.info('one');
    logger.child({ c: 1 }).warn('two');
    expect(readFileSync(file, 'utf8')).toBe(`existing\n${raw()}`);
  });

  it('writes to process.stdout by default', () => {
    const original = process.stdout.write;
    let written = '';
    process.stdout.write = (line) => (written += line);
    try {
      createLogger().info('to stdout');
    } finally {
      process.stdout.write = original;
    }
    expect(JSON.parse(written)).toMatchObject({ msg: 'to stdout' });
  });
});
