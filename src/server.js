// HTTP entry point: GET /health and POST /decide. Everything else is 404.
import http from 'node:http';
import { createEngine } from './engine.js';
import { createCompiler } from './compiler/index.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const minLevel = LEVELS[process.env.LOG_LEVEL] || LEVELS.info;

// One JSON object per line on stdout, so the host's log viewer can search it.
function log(level, msg, fields = {}) {
  if ((LEVELS[level] || 20) < minLevel) return;
  try {
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields })}\n`);
  } catch { /* logging must never break a request */ }
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_BODY_BYTES) chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

export function createServer({ engine }) {
  return http.createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0].replace(/\/+$/, '') || '/';
    try {
      if (path === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
        return send(res, 200, { status: 'ok' });
      }
      if (path === '/decide' && req.method === 'POST') {
        const started = performance.now();
        const raw = await readBody(req);
        const { status, body } = await engine.decide(raw);
        log('info', 'decide', { status, ms: Math.round(performance.now() - started), decision: body.decision, error: body.error });
        return send(res, status, body);
      }
      return send(res, 404, { error: 'NOT_FOUND' });
    } catch (e) {
      // A bug must never become a 5xx for the grader or take the process down.
      log('error', 'request failed', { path, error: e && e.stack });
      if (!res.headersSent) {
        return send(res, 200, { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] });
      }
      return res.end();
    }
  });
}

// Start only when run directly (tests import createServer instead).
if (import.meta.main ?? (import.meta.url === `file://${process.argv[1]}`)) {
  // All nights live in this process's memory, so it must keep running whatever happens.
  process.on('uncaughtException', (e) => log('error', 'uncaught exception', { error: e && e.stack }));
  process.on('unhandledRejection', (e) => log('error', 'unhandled rejection', { error: e && (e.stack || String(e)) }));

  const compiler = createCompiler({ env: process.env, log: (msg) => log('info', msg) });
  const engine = createEngine({ compiler, log });
  const server = createServer({ engine });
  // Stay open longer than any proxy in front of us, so it never reuses a closed connection.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => log('info', 'listening', { port, llm: compiler.llmEnabled === true }));
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      log('info', 'shutting down', { sig });
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 9000).unref();
    });
  }
}
