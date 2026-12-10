import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { HttpError, errorHandler, requestLogger } from '../src/lib/http.js';

const fakeLog = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const fakeRes = (headersSent = false) => ({ headersSent, status: vi.fn().mockReturnThis(), json: vi.fn() });

describe('HttpError', () => {
  it('carries a status and a code, and the code is the message', () => {
    const err = new HttpError(409, 'STALE_SEQ');
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ status: 409, code: 'STALE_SEQ', message: 'STALE_SEQ' });
  });
});

describe('errorHandler', () => {
  it('answers HttpError with its status and {"error": code}, without logging', () => {
    const req = { log: fakeLog() };
    const res = fakeRes();
    errorHandler(new HttpError(400, 'MISSING_FIELD'), req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'MISSING_FIELD' });
    expect(req.log.error).not.toHaveBeenCalled();
  });

  it('maps body-parser parse failures to 400 MALFORMED_JSON', () => {
    const res = fakeRes();
    errorHandler(Object.assign(new Error('Unexpected token'), { status: 400, type: 'entity.parse.failed' }), { log: fakeLog() }, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'MALFORMED_JSON' });
  });

  it.each([
    [413, 'PAYLOAD_TOO_LARGE'],
    [415, 'UNSUPPORTED_MEDIA_TYPE'],
    [400, 'BAD_REQUEST'],
    [422, 'BAD_REQUEST'],
  ])('maps other client errors with status %i to %s and never leaks their message', (status, code) => {
    const req = { log: fakeLog() };
    const res = fakeRes();
    errorHandler(Object.assign(new Error('internal detail'), { statusCode: status }), req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith({ error: code });
    expect(req.log.warn).toHaveBeenCalledWith('client error', expect.any(Object));
  });

  it.each([
    ['a plain error', new Error('db password is hunter2')],
    ['a 5xx error', Object.assign(new Error('upstream secret'), { status: 503 })],
    ['a thrown string', 'oops'],
    ['a thrown null', null],
  ])('logs %s with its details and sends a generic 500', (_, err) => {
    const req = { log: fakeLog() };
    const res = fakeRes();
    errorHandler(err, req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'INTERNAL_ERROR' });
    expect(req.log.error).toHaveBeenCalledWith('unhandled error', { err });
  });

  it('hands over to Express when the response has already started', () => {
    const res = fakeRes(true);
    const next = vi.fn();
    const err = new Error('late');
    errorHandler(err, { log: fakeLog() }, res, next);
    expect(next).toHaveBeenCalledWith(err);
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe('requestLogger', () => {
  function setup(path = '/decide', headers = {}) {
    const childLog = fakeLog();
    const logger = { child: vi.fn(() => childLog) };
    const req = { method: 'POST', path, get: (h) => headers[h] };
    const res = Object.assign(new EventEmitter(), { statusCode: 200, locals: {}, set: vi.fn(), writableFinished: false });
    const next = vi.fn();
    requestLogger(logger)(req, res, next);
    return { childLog, logger, req, res, next };
  }

  it('puts a child logger with the request id on req.log and calls next', () => {
    const { logger, req, res, next, childLog } = setup('/decide', { 'x-request-id': 'abc-1' });
    expect(logger.child).toHaveBeenCalledWith({ requestId: 'abc-1' });
    expect(res.set).toHaveBeenCalledWith('X-Request-Id', 'abc-1');
    expect(req.log).toBe(childLog);
    expect(next).toHaveBeenCalled();
  });

  it('adds handler fields from res.locals.logFields to the access-log line', () => {
    const { res, childLog } = setup();
    res.locals.logFields = { session_id: 'S-014', seq: 6, decision: 'HOLD' };
    res.writableFinished = true;
    res.emit('finish');
    res.emit('close');
    expect(childLog.info).toHaveBeenCalledWith('request', expect.objectContaining({ method: 'POST', path: '/decide', status: 200, session_id: 'S-014', seq: 6, decision: 'HOLD' }));
    expect(childLog.warn).not.toHaveBeenCalled();
  });

  it('warns when the client closes the connection before the response is sent', () => {
    const { res, childLog } = setup();
    res.emit('close');
    expect(childLog.warn).toHaveBeenCalledWith('request aborted by client', expect.objectContaining({ path: '/decide' }));
    expect(childLog.info).not.toHaveBeenCalled();
  });
});
