// Load and behaviour smoke test against a running service (local or deployed):
//   node tools/smoke.js https://your-host [nights=5]
// Runs several nights at the same time. Each night sends a 30-request burst on one account, a
// duplicate, a changed duplicate, a dropped event with a late copy, and bad requests, and checks
// the answers. Session ids are random, so it never collides with the grader's nights.
const [base = 'http://127.0.0.1:3000', nightsArg = '5'] = process.argv.slice(2);
const NIGHTS = Number(nightsArg) || 5;
const run = Math.random().toString(36).slice(2, 8);
const slow = [];

async function post(body, raw = false) {
  const started = performance.now();
  const res = await fetch(`${base}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw ? body : JSON.stringify(body) });
  const ms = performance.now() - started;
  slow.push(ms);
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, json, ms };
}

async function night(i) {
  const id = `SMOKE-${run}-${i}`;
  const problems = [];
  const expect = (what, ok, detail) => { if (!ok) problems.push(`${what}: ${JSON.stringify(detail)}`); };
  const ts = (seq) => `2026-12-10T22:${String(Math.floor(seq / 60)).padStart(2, '0')}:${String(seq % 60).padStart(2, '0')}+06:00`;
  const env = (seq, type, rest = {}) => ({ session_id: id, seq, type, ts: ts(seq), received_at: ts(seq), ...rest });
  const customer = { id: 'C-1', segment: 'GENERAL', age_band: '26-35', account_age_days: 400, last_active_days: 1, avg_monthly_out: 20000, home_geo: 'Dhaka' };
  const pay = (seq, amount = 1000) => env(seq, 'BILL_PAY', { customer, account_id: 'A-1', amount, biller_category: 'ELECTRICITY' });

  let r = await post(pay(2));
  expect('event before SESSION_START', r.status === 400 && r.json?.error === 'UNKNOWN_SESSION', r);
  r = await post(env(1, 'SESSION_START', { config: {
    night_start: ts(0), night_end: '2026-12-11T04:00:00+06:00', hold_capacity_per_hour: 5, gap_timeout_ms: 1500,
    accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 10000 }],
    rules: { version: 'smoke', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
  } }));
  expect('SESSION_START', r.status === 200 && r.json?.decision === 'ACK', r);

  // Rush hour: seq 2..31 at once, shuffled. Exactly the ten lowest seqs may be approved.
  const seqs = Array.from({ length: 30 }, (_, k) => k + 2).sort(() => Math.random() - 0.5);
  const answers = await Promise.all(seqs.map((s) => post(pay(s))));
  const approved = seqs.filter((_, k) => answers[k].json?.decision === 'APPROVE').sort((a, b) => a - b);
  expect('burst approvals', approved.join() === '2,3,4,5,6,7,8,9,10,11', approved);
  expect('burst statuses', answers.every((a) => a.status === 200), answers.filter((a) => a.status !== 200).length);
  const last = answers[seqs.indexOf(31)].json;
  expect('burst last answer', last?.decision === 'DECLINE' && last?.reason_codes?.[0] === 'INSUFFICIENT_FUNDS' && last?.balance_after === 0, last);

  // Duplicate and changed duplicate.
  r = await post(pay(5));
  expect('duplicate', r.status === 200 && r.json?.balance_after === 6000, r);
  r = await post(pay(5, 999));
  expect('payload mismatch', r.status === 409 && r.json?.error === 'PAYLOAD_MISMATCH', r);

  // seq 32 is dropped: 33 must be answered after about 1.5 s, and the late 32 is stale.
  r = await post(env(33, 'SIM_SWAP', { customer }));
  expect('gap wait', r.status === 200 && r.ms >= 1300 && r.ms < 4000, { status: r.status, ms: Math.round(r.ms) });
  r = await post(env(32, 'SIM_SWAP', { customer }));
  expect('stale seq', r.status === 409 && r.json?.error === 'STALE_SEQ', r);

  // Bad requests.
  r = await post('{"oops"', true);
  expect('malformed', r.status === 400 && r.json?.error === 'MALFORMED_JSON', r);
  r = await post({ ...pay(34), amount: -1 });
  expect('invalid amount', r.status === 400 && r.json?.error === 'INVALID_FIELD', r);
  r = await post({ ...pay(34), account_id: 'A-404' });
  expect('unknown account', r.status === 400 && r.json?.error === 'UNKNOWN_ACCOUNT', r);
  r = await post(env(34, 'SESSION_END'));
  expect('SESSION_END', r.status === 200 && r.json?.decision === 'ACK', r);
  return { id, problems };
}

const health = await fetch(`${base}/health`).then(async (r) => ({ status: r.status, body: await r.text() }), (e) => ({ status: 0, body: String(e) }));
console.log(`health: ${health.status} ${health.body}`);
const results = await Promise.all(Array.from({ length: NIGHTS }, (_, i) => night(i)));
let bad = 0;
for (const r of results) {
  bad += r.problems.length;
  console.log(`${r.id}: ${r.problems.length ? `FAIL\n  ${r.problems.join('\n  ')}` : 'ok'}`);
}
slow.sort((a, b) => a - b);
console.log(`requests: ${slow.length}, median ${Math.round(slow[slow.length >> 1])} ms, slowest ${Math.round(slow[slow.length - 1])} ms`);
process.exit(bad || health.status !== 200 ? 1 : 0);
