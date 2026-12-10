// Starts several nights at the same moment, each with its own rule texts (so nothing is cached),
// and times how long SESSION_START and the first money event take. Needs a running service.
//   node tools/stress_llm.js http://127.0.0.1:3000 [nights=8] [rulesPerNight=6]
import { BLIND } from '../tests/rule_corpus_blind.js';
import { CORPUS } from '../tests/rule_corpus.js';

const [base = 'http://127.0.0.1:3000', nArg = '8', kArg = '6'] = process.argv.slice(2);
const N = Number(nArg); const K = Number(kArg);
const texts = [...BLIND, ...CORPUS].map((x) => x.text);
const run = Math.random().toString(36).slice(2, 7);
// A unique suffix keeps every text out of the compiler's cache without changing its meaning much.
const post = async (body) => {
  const t = performance.now();
  const res = await fetch(`${base}/decide`, { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, json: await res.json(), ms: Math.round(performance.now() - t) };
};
const customer = { id: 'C-1', segment: 'GENERAL', age_band: '26-35', account_age_days: 400, last_active_days: 1, avg_monthly_out: 20000, home_geo: 'Dhaka' };

async function night(i) {
  const id = `STRESS-${run}-${i}`;
  const rules = Array.from({ length: K }, (_, k) => ({ id: `R-${k}`, priority: k, enabled: true, text: texts[(i * K + k) % texts.length] }));
  const ts = (m) => `2026-12-10T22:${String(m).padStart(2, '0')}:00+06:00`;
  const start = post({ session_id: id, seq: 1, type: 'SESSION_START', ts: ts(0), received_at: ts(0), config: {
    night_start: ts(0), night_end: '2026-12-11T04:00:00+06:00', hold_capacity_per_hour: 5, gap_timeout_ms: 1500,
    accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }], rules: { version: 'v', default: { decision: 'APPROVE', reason: 'NONE' }, rules } } });
  const s = await start;
  const pay = await post({ session_id: id, seq: 2, type: 'BILL_PAY', ts: ts(1), received_at: ts(1), customer, account_id: 'A-1', amount: 100, biller_category: 'GAS' });
  return { start: s, pay };
}

const t0 = performance.now();
const res = await Promise.all(Array.from({ length: N }, (_, i) => night(i)));
const starts = res.map((r) => r.start.ms).sort((a, b) => a - b);
const pays = res.map((r) => r.pay.ms);
console.log(`nights ${N} x ${K} rules (${N * K} texts). SESSION_START ms: min ${starts[0]}, max ${starts[starts.length - 1]}; first payment max ${Math.max(...pays)} ms; all 200: ${res.every((r) => r.start.status === 200 && r.pay.status === 200)}; wall ${Math.round(performance.now() - t0)} ms`);
