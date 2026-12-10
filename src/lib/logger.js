// Structured logger: one JSON object per line on stdout, so any host (Docker, Render, Fly, ...)
// can collect, search and filter it. Optionally also appended to a local file (LOG_FILE) for
// replaying and debugging nights on a developer machine. No dependency on purpose: a few lines
// of code, nothing to bundle, nothing that buffers and loses lines when the process exits.
import { openSync, writeSync } from 'node:fs';

export const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

// Values under these keys are never written, at any depth.
const SECRET_KEY = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|database_?url/i;

function replacer(key, value) {
  if (key && value != null && SECRET_KEY.test(key)) return '[REDACTED]';
  if (value instanceof Error) {
    // Error properties are not enumerable, so JSON.stringify would print {}.
    return { name: value.name, message: value.message, code: value.code, stack: value.stack, cause: value.cause };
  }
  return value;
}

export function createLogger({ level = 'info', file, write = (line) => process.stdout.write(line), bindings = {} } = {}) {
  const fd = file ? openSync(file, 'a') : null;
  return build({ min: LEVELS[level], fd, write, bindings });
}

function build({ min, fd, write, bindings }) {
  const emit = (level, msg, fields) => {
    if (LEVELS[level] < min) return;
    const record = { time: new Date().toISOString(), level, msg, ...bindings, ...fields };
    let line;
    try {
      line = JSON.stringify(record, replacer);
    } catch (err) {
      // Circular objects or BigInt: never let logging crash a request.
      line = JSON.stringify({ time: record.time, level, msg, logError: err.message });
    }
    line += '\n';
    write(line);
    if (fd !== null) writeSync(fd, line); // synchronous, so lines written just before exit are kept
  };
  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    // A logger that adds the same fields to every line, e.g. the request id.
    child: (more) => build({ min, fd, write, bindings: { ...bindings, ...more } }),
  };
}
