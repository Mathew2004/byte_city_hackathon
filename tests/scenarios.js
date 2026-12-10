// Replays every night in tests/json/ plus problem_set/Night_Watch_Night_0.json over real HTTP and
// compares each answer with the expected one, field by field, the way the grader scores it.
//
//   npm run test:scenarios                                          in-process server on a free port
//   NIGHT_WATCH_URL=https://byte-city.shirshen.me npm run test:scenarios   a deployed service
//
// Not part of `npm test` on purpose: it takes ~15 s of real waiting (gap timeouts, late copies)
// and a failure here must not block a deploy. The nights are built by tools/build-scenarios.js.
//
// How a night is sent: a delivery with wave "seq" is sent alone and its answer awaited. A run of
// consecutive "ooo" deliveries with the same `block` is sent concurrently in the order given by
// `waves[block].order` (a seq listed twice is sent twice), `stagger_ms` apart (default 20).
// `sleep_ms` waits before a send, `raw` is sent as the exact body. Every session_id gets a
// per-run suffix so the suite can run again against a live server without colliding.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = new URL('../', import.meta.url);
const NIGHTS = [
  'problem_set/Night_Watch_Night_0.json',
  ...readdirSync(new URL('tests/json/', ROOT)).filter((f) => f.endsWith('.json')).sort().map((f) => `tests/json/${f}`),
];
const RUN = Date.now().toString(36);
const DEADLINE_MS = 8000; // PROBLEM.md §3: every /decide answered within 8 s

// Fact names in the keyword table (PROBLEM.md §7.3, §7.4). Only these are graded; any other name
// in `facts` (a rule's undefined risk score, a window that does not exist) is ignored.
const BUILTINS = ['account.balance', 'txn.hour', 'txn.geo_is_home', 'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new', 'counterparty.first_seen_days', 'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add'];
const FEATURES = ['agents_90m', 'bills_20m', 'card_30m', 'card_cnt_5m', 'card_count_10m', 'card_max_120m',
  'card_max_30m', 'card_txn_15m', 'cash_count_60m', 'cash_max_45m', 'cashouts_10m', 'cp_senders_30m',
  'cust_amt_60m', 'dev_big_60m', 'dev_fail_30m', 'dev_people_60m', 'devices_60m', 'failed_25m',
  'failed_logins_20m', 'failed_logins_30m', 'failed_logins_45m', 'failed_logins_60m', 'last_memo',
  'last_out_memo', 'last_reset_method', 'mins_since_device_change', 'mins_since_fail', 'mins_since_login',
  'mins_since_out', 'mins_since_reset', 'mins_since_sim_swap', 'new_device', 'out_cnt_60m',
  'out_count_10m', 'out_count_15m', 'out_count_20m', 'out_count_25m', 'out_count_30m', 'out_new_sum_90m',
  'out_sum_30m_inc', 'out_sum_15m', 'out_sum_30m', 'out_sum_60m', 'out_sum_90m', 'payers_60m',
  'senders_15m', 'senders_to_cp_60m', 'small_card_10m', 'tr_max_60m'].map((f) => `f.${f}`);
const GRADED = new Set([...BUILTINS, ...FEATURES]);

let base;
let server;

before(async () => {
  if (process.env.NIGHT_WATCH_URL) {
    base = process.env.NIGHT_WATCH_URL.replace(/\/+$/, '');
    return;
  }
  process.env.LOG_LEVEL ??= 'error'; // read when server.js is imported
  const { createServer } = await import('../src/server.js');
  const { createEngine } = await import('../src/engine.js');
  const { createCompiler } = await import('../src/compiler/index.js');
  const quiet = () => {};
  server = createServer({ engine: createEngine({ compiler: createCompiler({ log: quiet }), log: quiet }) });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.closeAllConnections();
  server?.close();
});

// One POST /decide. Never throws: a network error or a timeout comes back as status 0.
async function send(body) {
  const started = Date.now();
  try {
    const res = await fetch(`${base}/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, type: res.headers.get('content-type') || '', text, json, ms: Date.now() - started };
  } catch (err) {
    return { status: 0, type: '', text: String(err?.name || err), json: undefined, ms: Date.now() - started };
  }
}

const show = (v) => (v === undefined ? 'absent' : JSON.stringify(v));

// Every way the answer `got` differs from delivery `d`, as readable lines.
function compare(d, got) {
  const exp = d.body;
  const out = [];
  const diff = (field, want, have) => { if (!isDeepStrictEqual(want, have)) out.push(`${field}: want ${show(want)}, got ${show(have)}`); };

  if (got.status === 0) return [`no answer within ${DEADLINE_MS} ms (${got.text})`];
  diff('status', d.status, got.status);
  if (got.ms > DEADLINE_MS) out.push(`answered after ${got.ms} ms`);
  if (!/application\/json/i.test(got.type)) out.push(`content-type ${show(got.type)}`);
  if (got.json === null || typeof got.json !== 'object' || Array.isArray(got.json)) {
    return [...out, `body is not a JSON object: ${got.text.slice(0, 200)}`];
  }
  const body = got.json;
  if ('error' in exp) {
    diff('error', exp.error, body.error);
    return out;
  }
  for (const field of ['decision', 'reason_codes', 'matched_rules', 'actions']) diff(field, exp[field], body[field]);

  if ('balance_after' in exp) {
    diff('balance_after', exp.balance_after, body.balance_after);
    if (typeof body.explanation !== 'string' || !body.explanation.trim()) out.push('explanation missing on a money event');
  } else if (body.balance_after != null) {
    out.push(`balance_after on a non-money event: ${show(body.balance_after)}`);
  }

  const facts = body.facts ?? {};
  if (typeof facts !== 'object' || Array.isArray(facts)) return [...out, `facts is not an object: ${show(body.facts)}`];
  for (const [name, value] of Object.entries(exp.facts ?? {})) {
    if (!GRADED.has(name)) continue;
    if (!(name in facts)) out.push(`facts.${name}: want ${show(value)}, got absent`);
    else diff(`facts.${name}`, value, facts[name]);
  }
  for (const name of Object.keys(facts)) {
    if (name.startsWith('event.')) out.push(`facts echoes event field ${name}`);
    else if (GRADED.has(name) && !(name in (exp.facts ?? {}))) out.push(`facts.${name} sent but no enabled rule reads it (${show(facts[name])})`);
  }
  return out;
}

// The deliveries of a night grouped into send steps: one "seq" delivery, or one out-of-order block.
function steps(night) {
  const list = [];
  for (const d of night.deliveries) {
    const last = list.at(-1);
    if (d.wave === 'ooo' && last?.block === d.block) last.items.push(d);
    else list.push({ block: d.wave === 'ooo' ? d.block : undefined, items: [d] });
  }
  return list.map(({ block, items }) => {
    if (block === undefined) return { items, stagger: 0 };
    const wave = night.waves?.[block] ?? {};
    const bySeq = new Map(items.map((d) => [d.event?.seq, d]));
    const order = wave.order ? wave.order.map((s) => bySeq.get(s)).filter(Boolean) : items;
    return { items: order, stagger: wave.stagger_ms ?? 20 };
  });
}

function bodyOf(d) {
  if (d.raw !== undefined) return d.raw;
  const ev = d.event;
  if (ev && typeof ev === 'object' && typeof ev.session_id === 'string' && ev.session_id !== '') {
    return JSON.stringify({ ...ev, session_id: `${ev.session_id}-${RUN}` });
  }
  return JSON.stringify(ev);
}

async function replay(night) {
  const problems = [];
  for (const { items, stagger } of steps(night)) {
    await Promise.all(items.map(async (d, i) => {
      await delay(i * stagger + (d.sleep_ms ?? 0));
      const got = await send(bodyOf(d));
      const where = `seq ${d.event?.seq ?? '-'} ${d.event?.type ?? (d.raw !== undefined ? 'raw' : '-')}${d.note ? ` (${d.note})` : ''}`;
      for (const p of compare(d, got)) problems.push(`${where}: ${p}`);
    }));
  }
  return problems;
}

describe('scenario nights', { concurrency: true }, () => {
  it('GET /health answers 200 {"status":"ok"}', async () => {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(DEADLINE_MS) });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  for (const path of NIGHTS) {
    const night = JSON.parse(readFileSync(new URL(path, ROOT), 'utf8'));
    it(`${path.split('/').at(-1)}: ${night.description ?? night.night}`, async () => {
      const problems = await replay(night);
      assert.ok(problems.length === 0, `${problems.length} mismatch(es):\n  ${problems.join('\n  ')}`);
    });
  }
});
