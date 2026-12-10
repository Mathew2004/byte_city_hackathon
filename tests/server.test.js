// Runs the real entry point as a child process, from source and from the esbuild bundle the
// Docker image ships, to cover startup, config errors and graceful shutdown.
import { describe, it, expect } from 'vitest';
import { connect, createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logs, run, startServer } from './helpers.js';

describe.each(['src/server.js', 'dist/server.cjs'])('%s', (script) => {
  it('serves /health and exits 0 on SIGTERM (docker stop)', async () => {
    const server = await startServer(script);
    const res = await fetch(`${server.url}/health`);
    expect(res.status).toBe(200);
    server.child.kill('SIGTERM');
    const { code } = await server.exited;
    expect(code).toBe(0);
  });

  it('exits 0 on SIGINT (Ctrl+C)', async () => {
    const server = await startServer(script);
    server.child.kill('SIGINT');
    expect((await server.exited).code).toBe(0);
  });

  it('does not wait for idle keep-alive connections when stopping', async () => {
    const server = await startServer(script);
    const socket = connect(server.port, '127.0.0.1');
    await once(socket, 'connect');
    socket.write('GET /health HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n');
    await once(socket, 'data'); // response received; the connection now sits idle

    const started = Date.now();
    server.child.kill('SIGTERM');
    expect((await server.exited).code).toBe(0);
    expect(Date.now() - started).toBeLessThan(3000); // well under the 10 s force-exit timer
    socket.destroy();
  });

  it('ignores a second signal while already stopping', async () => {
    const server = await startServer(script);
    server.child.kill('SIGTERM');
    server.child.kill('SIGTERM');
    const { code, stdout } = await server.exited;
    expect(code).toBe(0);
    expect(logs(stdout).filter((l) => l.msg.startsWith('shutting down'))).toHaveLength(1);
  });

  it('writes structured JSON logs: startup, shutdown, and no per-request line for /health at info', async () => {
    const server = await startServer(script);
    await fetch(`${server.url}/health`);
    await fetch(`${server.url}/nope`);
    server.child.kill('SIGTERM');
    const lines = logs((await server.exited).stdout);
    expect(lines.every((l) => typeof l.time === 'string' && typeof l.level === 'string')).toBe(true);
    expect(lines.map((l) => l.msg)).toEqual(['API listening', 'request', 'shutting down, finishing open requests', 'stopped']);
    expect(lines[1]).toMatchObject({ method: 'GET', path: '/nope', status: 404 });
  });

  it('logs /health requests at LOG_LEVEL=debug', async () => {
    const server = await startServer(script, { LOG_LEVEL: 'debug' });
    await fetch(`${server.url}/health`);
    server.child.kill('SIGTERM');
    const lines = logs((await server.exited).stdout);
    expect(lines.find((l) => l.msg === 'request')).toMatchObject({ level: 'debug', path: '/health', status: 200 });
  });

  it('also appends the logs to LOG_FILE when set', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'logs-')), 'api.log');
    const server = await startServer(script, { LOG_FILE: file });
    server.child.kill('SIGTERM');
    const { stdout } = await server.exited;
    expect(readFileSync(file, 'utf8')).toBe(stdout);
  });

  it('fails fast on an invalid LOG_LEVEL', async () => {
    const { code, stderr } = await run(script, { LOG_LEVEL: 'verbose' });
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/LOG_LEVEL must be one of/);
  });

  it('fails fast on an invalid PORT', async () => {
    const { code, stderr } = await run(script, { PORT: 'abc' });
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/PORT must be an integer/);
  });

  it('fails fast when the port is already taken', async () => {
    const blocker = createServer().listen(0);
    await once(blocker, 'listening');
    try {
      const { code, stdout } = await run(script, { PORT: String(blocker.address().port) });
      expect(code).toBe(1);
      const line = logs(stdout).find((l) => l.msg === 'cannot listen');
      expect(line).toMatchObject({ level: 'error', err: { code: 'EADDRINUSE' } });
    } finally {
      blocker.close();
    }
  });

  it('does not need any database to start (liveness is independent of Postgres)', async () => {
    const server = await startServer(script, { DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' });
    expect((await fetch(`${server.url}/health`)).status).toBe(200);
    server.child.kill('SIGTERM');
    await server.exited;
  });
});
