import { randomUUID } from 'node:crypto';

// Throw this from handlers for an expected client error: the response is
// HTTP <status> {"error":"<CODE>"}. Codes are UPPER_SNAKE_CASE and stable; clients match on them.
export class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const CLIENT_ERROR_CODES = { 413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA_TYPE' };
const VALID_REQUEST_ID = /^[\w.:-]{1,128}$/;

// Gives every request an id (taken from X-Request-Id when it is safe, otherwise generated),
// returns it in the X-Request-Id header, puts a child logger on req.log and writes one access-log
// line when the response is sent. Handlers can add fields to that line through res.locals.logFields
// (for example session_id, seq, decision), which makes a night traceable from the logs alone.
export function requestLogger(logger) {
  return (req, res, next) => {
    const incoming = req.get('x-request-id');
    const requestId = incoming && VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    req.log = logger.child({ requestId });
    res.set('X-Request-Id', requestId);
    const started = process.hrtime.bigint();
    const fields = () => ({
      method: req.method,
      path: req.path, // never the query string, which may carry secrets
      status: res.statusCode,
      durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e4) / 100,
      ...res.locals.logFields,
    });

    res.on('finish', () => {
      // Health probes arrive every few seconds; keep them out of normal logs.
      if (req.path === '/health') req.log.debug('request', fields());
      else req.log.info('request', fields());
    });
    res.on('close', () => {
      // The client gave up (e.g. its timeout) before we answered.
      if (!res.writableFinished) req.log.warn('request aborted by client', fields());
    });
    next();
  };
}

export function notFound(req, res) {
  res.status(404).json({ error: 'NOT_FOUND' });
}

// Expected client errors keep their status and get a code; anything else is a bug: logged with its
// stack and answered with a generic 500, so stack traces, SQL or secrets never reach the client.
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.code });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'MALFORMED_JSON' });
  const status = err?.status ?? err?.statusCode;
  if (status >= 400 && status < 500) {
    req.log.warn('client error', { err });
    return res.status(status).json({ error: CLIENT_ERROR_CODES[status] ?? 'BAD_REQUEST' });
  }
  req.log.error('unhandled error', { err });
  res.status(500).json({ error: 'INTERNAL_ERROR' });
}
