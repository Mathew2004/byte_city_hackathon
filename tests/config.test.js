import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('has safe defaults', () => {
    expect(loadConfig({})).toEqual({ port: 3000, logLevel: 'info', logFile: undefined });
  });

  it.each(['debug', 'info', 'warn', 'error'])('accepts LOG_LEVEL=%s', (level) => {
    expect(loadConfig({ LOG_LEVEL: level }).logLevel).toBe(level);
  });

  it.each(['', 'INFO', 'verbose', 'trace', 'toString', '__proto__'])('rejects LOG_LEVEL=%j', (level) => {
    expect(() => loadConfig({ LOG_LEVEL: level })).toThrow(/LOG_LEVEL must be one of/);
  });

  it('reads LOG_FILE, treating an empty value as unset', () => {
    expect(loadConfig({ LOG_FILE: 'logs/api.log' }).logFile).toBe('logs/api.log');
    expect(loadConfig({ LOG_FILE: '' }).logFile).toBeUndefined();
  });

  it.each([
    ['0', 0], // 0 = random free port, used by tests
    ['80', 80],
    ['8080', 8080],
    ['65535', 65535],
  ])('accepts PORT=%s', (value, port) => {
    expect(loadConfig({ PORT: value }).port).toBe(port);
  });

  it.each(['', ' ', 'abc', '-1', '65536', '99999', '3000.5', ' 3000', '3000 ', '0x50', '1e3', '123456'])(
    'rejects PORT=%j instead of starting on a surprising port',
    (value) => {
      expect(() => loadConfig({ PORT: value })).toThrow(/PORT must be an integer/);
    },
  );

  it('reads process.env when no env is passed', () => {
    const saved = process.env.PORT;
    process.env.PORT = '4321';
    try {
      expect(loadConfig().port).toBe(4321);
    } finally {
      if (saved === undefined) delete process.env.PORT;
      else process.env.PORT = saved;
    }
  });
});
