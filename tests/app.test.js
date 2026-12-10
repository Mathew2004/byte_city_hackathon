import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { request as httpRequest } from 'node:http';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/lib/logger.js';
import { logs } from './helpers.js';

let server;
let base;
let output = '';
const logger = createLogger({ level: 'debug', write: (line) => (output += line) });

beforeAll(async () => {
  server = createApp({ logger }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  output = '';
});

// fetch normalises paths like /a/../b, so send raw paths with node:http.
function rawRequest(path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method, headers }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

// The access-log line is written on 'finish', which can come just after the client has the response.
const requestLogs = async () => {
  await new Promise((r) => setTimeout(r, 20));
  return logs(output).filter((l) => l.msg === 'request');
};

describe('GET /health', () => {
  it('returns 200 with {"status":"ok"}', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('is never cached by proxies or clients', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('etag')).toBeNull();
  });

  it('does not reveal the framework', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('answers HEAD with 200 and no body (used by some load balancers)', async () => {
    const res = await fetch(`${base}/health`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  });

  it.each(['/health?probe=1', '/health/', '/HEALTH'])('also matches %s', async (path) => {
    expect((await fetch(`${base}${path}`)).status).toBe(200);
  });

  it('ignores request headers it does not need', async () => {
    const res = await fetch(`${base}/health`, { headers: { 'content-type': 'text/plain', authorization: 'Bearer x' } });
    expect(res.status).toBe(200);
  });

  it('handles many concurrent requests', async () => {
    const statuses = await Promise.all(Array.from({ length: 100 }, () => fetch(`${base}/health`).then((r) => r.status)));
    expect(statuses.every((s) => s === 200)).toBe(true);
  });
});

describe('unknown routes', () => {
  it.each([
    ['GET', '/'],
    ['GET', '/healthz'],
    ['GET', '/health/extra'],
    ['GET', '/api/health'],
    ['POST', '/health'],
    ['PUT', '/health'],
    ['DELETE', '/health'],
    ['PATCH', '/health'],
  ])('%s %s returns 404 {"error":"NOT_FOUND"}', async (method, path) => {
    const res = await fetch(`${base}${path}`, { method });
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await res.json()).toEqual({ error: 'NOT_FOUND' });
  });

  it.each(['/%', '/%E0%A4%A', '/../../etc/passwd', '/health/..%2f..%2fetc', `/${'a'.repeat(4000)}`])(
    'never fails with 5xx on odd path %s',
    async (path) => {
      const res = await rawRequest(path);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(res.body).not.toMatch(/at .*\.js/); // no stack trace
    },
  );
});

describe('request bodies', () => {
  const post = (body, headers = { 'content-type': 'application/json' }) =>
    rawRequest('/anything', { method: 'POST', headers, body });

  it.each([
    ['truncated JSON', '{"broken": '],
    ['not JSON at all', 'hello'],
    ['a bare string (only objects and arrays are accepted)', '"text"'],
    ['a bare number', '42'],
    ['trailing garbage', '{"a":1} x'],
  ])('answers %s with 400 {"error":"MALFORMED_JSON"}', async (_, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: 'MALFORMED_JSON' });
  });

  it.each([
    ['no Content-Type', {}],
    ['Content-Type text/plain', { 'content-type': 'text/plain' }],
  ])('parses the body as JSON even with %s', async (_, headers) => {
    const res = await post('{"broken": ', headers);
    expect(JSON.parse(res.body)).toEqual({ error: 'MALFORMED_JSON' }); // the parser ran
  });

  it('accepts a valid JSON body (then the route decides: here 404)', async () => {
    const res = await post('{"type":"SESSION_START"}');
    expect(res.status).toBe(404);
  });

  it('rejects bodies over 1 MB with 413 {"error":"PAYLOAD_TOO_LARGE"}', async () => {
    const res = await post(JSON.stringify({ data: 'x'.repeat(1.1 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(JSON.parse(res.body)).toEqual({ error: 'PAYLOAD_TOO_LARGE' });
  });

  it('accepts bodies just under 1 MB', async () => {
    const res = await post(JSON.stringify({ data: 'x'.repeat(1000 * 1000) }));
    expect(res.status).toBe(404);
  });

  it('answers an unsupported charset with 415 {"error":"UNSUPPORTED_MEDIA_TYPE"}', async () => {
    const res = await post('{}', { 'content-type': 'application/json; charset=klingon' });
    expect(res.status).toBe(415);
    expect(JSON.parse(res.body)).toEqual({ error: 'UNSUPPORTED_MEDIA_TYPE' });
  });
});

describe('request ids and access logs', () => {
  it('generates a request id and returns it in X-Request-Id', async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    const [line] = await requestLogs();
    expect(line.requestId).toBe(res.headers.get('x-request-id'));
  });

  it('keeps a safe incoming X-Request-Id', async () => {
    const res = await fetch(`${base}/nope`, { headers: { 'x-request-id': 'grader-S-014.6' } });
    expect(res.headers.get('x-request-id')).toBe('grader-S-014.6');
  });

  it.each([['too long', 'a'.repeat(129)], ['unsafe characters', 'x"}\n{"level":"error']])(
    'replaces an incoming X-Request-Id that is %s',
    async (_, id) => {
      const res = await rawRequest('/nope', { headers: { 'x-request-id': id.replace('\n', '') } });
      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    },
  );

  it('writes one info line per request with method, path, status and duration', async () => {
    await fetch(`${base}/nope?token=abc`);
    const lines = await requestLogs();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'info', method: 'GET', path: '/nope', status: 404 });
    expect(lines[0].durationMs).toBeTypeOf('number');
    expect(output).not.toContain('abc'); // the query string is never logged
  });

  it('logs /health only at debug level', async () => {
    await fetch(`${base}/health`);
    const [line] = await requestLogs();
    expect(line).toMatchObject({ level: 'debug', path: '/health', status: 200 });
  });

  it('logs client errors from the body parser as warnings', async () => {
    await rawRequest('/anything', { method: 'POST', headers: { 'content-type': 'application/json; charset=klingon' }, body: '{}' });
    await new Promise((r) => setTimeout(r, 20));
    expect(logs(output).find((l) => l.msg === 'client error')).toMatchObject({ level: 'warn' });
  });
});
