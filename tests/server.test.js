// HTTP-level tests: the real server on a random local port, with a compiler that knows no rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { createEngine } from '../src/engine.js';

const compiler = { compile: () => ({ quick: null, final: Promise.resolve(null) }) };

async function withServer(fn) {
  const server = createServer({ engine: createEngine({ compiler }) });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.closeAllConnections(); server.close(); }
}

const post = async (base, body, headers = {}) => {
  const res = await fetch(`${base}/decide`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, type: res.headers.get('content-type'), json: await res.json() };
};

test('health, 404 and malformed bodies', async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok' });
    assert.equal((await fetch(`${base}/health/`)).status, 200);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal((await fetch(`${base}/decide`)).status, 404); // GET is not a route

    for (const body of ['', '{', 'hello', '[]', '"x"', '5', 'null', '{"a":1}{"b":2}']) {
      const r = await post(base, body);
      assert.deepEqual([r.status, r.json], [400, { error: 'MALFORMED_JSON' }], `body ${JSON.stringify(body)}`);
      assert.match(r.type, /application\/json/);
    }
    // Any Content-Type (or a wrong one) still works.
    const r = await post(base, { session_id: 'nope', seq: 2, type: 'SESSION_END', ts: '2026-12-10T22:00:00+06:00', received_at: '2026-12-10T22:00:00+06:00' }, { 'Content-Type': 'text/plain' });
    assert.deepEqual([r.status, r.json], [400, { error: 'UNKNOWN_SESSION' }]);
  });
});

test('a burst of 30 requests over real HTTP is processed in seq order', async () => {
  await withServer(async (base) => {
    const env = (seq, type, rest) => ({ session_id: 'H-1', seq, type, ts: `2026-12-10T22:00:${String(seq).padStart(2, '0')}+06:00`, received_at: '2026-12-10T22:01:00+06:00', ...rest });
    const customer = { id: 'C-1', segment: 'GENERAL', age_band: '60+', account_age_days: 9, last_active_days: 0, avg_monthly_out: 0, home_geo: 'Dhaka' };
    const start = await post(base, env(1, 'SESSION_START', { config: {
      night_start: '2026-12-10T22:00:00+06:00', night_end: '2026-12-11T04:00:00+06:00', hold_capacity_per_hour: 3, gap_timeout_ms: 1500,
      accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 5000 }], rules: { version: 'v', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
    } }));
    assert.equal(start.json.decision, 'ACK');
    const seqs = Array.from({ length: 30 }, (_, i) => i + 2).reverse();
    const answers = await Promise.all(seqs.map((seq) => post(base, env(seq, 'BILL_PAY', { customer, account_id: 'A-1', amount: 1000, biller_category: 'GAS' }))));
    const approved = seqs.filter((_, i) => answers[i].json.decision === 'APPROVE');
    assert.deepEqual(approved.sort((a, b) => a - b), [2, 3, 4, 5, 6]); // exactly the first five, by seq
    for (const a of answers) assert.equal(a.status, 200);
    assert.deepEqual(answers[0].json.reason_codes, ['INSUFFICIENT_FUNDS']);
    assert.equal(answers[0].json.balance_after, 0);
  });
});
