// Engine tests: Night 0 replay plus the edge cases of ordering, idempotency, ledger and rules.
// The compiler is replaced by a table of already-compiled rules, so these tests need no LLM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEngine } from '../src/engine.js';

const night0 = JSON.parse(readFileSync(new URL('../problem_set/Night_Watch_Night_0.json', import.meta.url), 'utf8'));

const leaf = (fact, op, value) => ({ fact, op, value });
const rule = (when, decision, reason, { freeze = false, stop = false } = {}) => ({ when, then: { decision, reason, freeze }, stop });

// Published compiled forms of the Night 0 rules (Rule Language p.8).
const ATO02 = rule({ all: [
  leaf('f.mins_since_sim_swap', 'lte', 60),
  leaf('counterparty.is_new', 'eq', true),
  { any: [leaf('event.amount', 'gte', 50000), leaf('f.out_count_10m', 'gte', 1)] },
] }, 'DECLINE', 'ACCOUNT_TAKEOVER', { freeze: true, stop: true });
const ATO03 = rule({ all: [
  leaf('f.failed_logins_45m', 'gte', 2),
  leaf('f.mins_since_sim_swap', 'lte', 60),
] }, 'HOLD', 'ACCOUNT_TAKEOVER');

// A fake compiler: rule text -> compiled rule. Texts starting with "@" are looked up in `table`.
function fakeCompiler(table = {}) {
  return {
    compile(text) {
      let c = null;
      if (text.includes('failed to log in')) c = ATO03;
      else if (text.includes('SIM')) c = ATO02;
      if (Object.hasOwn(table, text)) c = table[text];
      return { quick: c, final: Promise.resolve(c) };
    },
  };
}

const engineWith = (table) => createEngine({ compiler: fakeCompiler(table) });
const send = async (engine, ev) => engine.decide(JSON.stringify(ev));
const ACK = { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] };

const CUST = { id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 100, last_active_days: 1, avg_monthly_out: 30000, home_geo: 'Dhaka' };
const cust = (id) => ({ ...CUST, id });
const at = (min) => {
  const h = 22 + Math.floor(min / 60);
  const d = h >= 24 ? 11 : 10;
  return `2026-12-${d}T${String(h % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00+06:00`;
};

let sessionCounter = 0;
// Builds a night: start(rules, accounts) then helpers that fill the envelope.
function night({ rules = [], accounts = [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }], capacity = 5, def = { decision: 'APPROVE', reason: 'NONE' } } = {}) {
  const id = `T-${++sessionCounter}`;
  const env = (seq, type, min, rest = {}) => ({ session_id: id, seq, type, ts: at(min), received_at: at(min), ...rest });
  const ruleset = (rs) => ({ version: 'v', default: def, rules: rs.map((r, i) => ({ id: r.id || `R-${i + 1}`, priority: r.priority ?? (i + 1) * 10, enabled: r.enabled ?? true, text: r.text })) });
  return {
    id,
    env,
    ruleset,
    start: () => env(1, 'SESSION_START', 0, { config: { night_start: at(0), night_end: at(300), hold_capacity_per_hour: capacity, gap_timeout_ms: 1500, accounts, rules: ruleset(rules) } }),
    transfer: (seq, min, amount, rest = {}) => env(seq, 'TRANSFER', min, {
      customer: cust('C-1'), account_id: 'A-1', amount, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka',
      counterparty: { account_id: 'X-9', bank: 'Other', name: 'Payee', first_seen: null }, ...rest,
    }),
  };
}

test('Night 0 replays exactly', async () => {
  const engine = engineWith();
  const byWave = [];
  for (const d of night0.deliveries) {
    const last = byWave[byWave.length - 1];
    if (d.wave === 'ooo' && last && last.ooo && last.block === d.block) last.items.push(d);
    else byWave.push({ ooo: d.wave === 'ooo', block: d.block, items: [d] });
  }
  for (const wave of byWave) {
    // An out-of-order block is sent at once, highest seq first.
    const items = wave.ooo ? [...wave.items].sort((a, b) => b.event.seq - a.event.seq) : wave.items;
    const answers = await Promise.all(items.map((d) => send(engine, d.event)));
    items.forEach((d, i) => {
      const { explanation: _a, ...got } = answers[i].body;
      const { explanation: _b, ...want } = d.body;
      assert.equal(answers[i].status, d.status, `seq ${d.event.seq} status`);
      assert.deepEqual(got, want, `seq ${d.event.seq} body`);
    });
  }
});

test('validation: every 400 code, and nothing is stored', async () => {
  const engine = engineWith();
  const n = night();
  assert.deepEqual(await engine.decide('{not json'), { status: 400, body: { error: 'MALFORMED_JSON' } });
  assert.deepEqual(await engine.decide(''), { status: 400, body: { error: 'MALFORMED_JSON' } });
  assert.deepEqual(await engine.decide('[1]'), { status: 400, body: { error: 'MALFORMED_JSON' } });
  assert.deepEqual(await engine.decide('null'), { status: 400, body: { error: 'MALFORMED_JSON' } });
  assert.equal((await send(engine, n.transfer(2, 1, 100))).body.error, 'UNKNOWN_SESSION');
  assert.deepEqual((await send(engine, n.start())).body, ACK);

  const bad = async (ev) => (await send(engine, ev)).body.error;
  const t = () => n.transfer(2, 1, 100);
  const without = (ev, key) => { const c = structuredClone(ev); delete c[key]; return c; };
  assert.equal(await bad(without(t(), 'amount')), 'MISSING_FIELD');
  assert.equal(await bad({ ...t(), amount: null }), 'MISSING_FIELD');
  assert.equal(await bad(without(t(), 'received_at')), 'MISSING_FIELD');
  assert.equal(await bad({ ...t(), customer: without(CUST, 'segment') }), 'MISSING_FIELD');
  assert.equal(await bad({ ...t(), counterparty: { account_id: 'X-9', bank: 'b', name: 'n' } }), 'MISSING_FIELD');
  for (const amount of [0, -5, 1.5, '100', true]) assert.equal(await bad({ ...t(), amount }), 'INVALID_FIELD', `amount ${amount}`);
  assert.equal(await bad({ ...t(), rail: 'SWIFT' }), 'INVALID_FIELD');
  assert.equal(await bad({ ...t(), ts: '2026-12-10 23:00:00' }), 'INVALID_FIELD');
  assert.equal(await bad({ ...t(), ts: '2026-02-30T23:00:00+06:00' }), 'INVALID_FIELD');
  assert.equal(await bad({ ...t(), seq: 0 }), 'INVALID_FIELD');
  assert.equal(await bad({ ...t(), memo: 5 }), 'INVALID_FIELD');
  assert.equal(await bad({ ...t(), type: 'REFUND' }), 'UNKNOWN_TYPE');
  assert.equal(await bad({ ...t(), account_id: 'A-404' }), 'UNKNOWN_ACCOUNT');
  assert.equal(await bad({ ...t(), rail: 'INTERNAL' }), 'UNKNOWN_ACCOUNT'); // payee X-9 is not ours
  assert.equal(await bad(n.env(2, 'LOGIN', 1, { customer: CUST, device_id: 'D', geo: 'Dhaka', success: 'yes' })), 'INVALID_FIELD');
  assert.equal(await bad({ ...t(), received_at: at(0) }), 'INVALID_FIELD'); // received before it happened

  // memo null and extra fields are fine; the seq slot was never used by the invalid events.
  const ok = await send(engine, { ...t(), memo: null, extra_field: { anything: 1 } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.balance_after, 99900);
});

test('duplicates, payload mismatch, stale seq and gap timeout', async () => {
  const engine = engineWith();
  const n = night();
  await send(engine, n.start());
  const first = await send(engine, n.transfer(2, 1, 1000));
  assert.equal(first.body.balance_after, 99000);
  // Exact replay, state untouched; key order does not matter.
  const again = n.transfer(2, 1, 1000);
  const reordered = Object.fromEntries(Object.entries(again).reverse());
  assert.deepEqual(await send(engine, reordered), first);
  assert.deepEqual(await send(engine, n.transfer(2, 1, 999)), { status: 409, body: { error: 'PAYLOAD_MISMATCH' } });
  assert.deepEqual(await send(engine, n.start()), { status: 200, body: ACK }); // SESSION_START duplicate does not reset

  // seq 3 is lost: seq 4 and 5 wait about 1.5 s, then are processed in order.
  const started = performance.now();
  const p5 = send(engine, n.transfer(5, 4, 1000));
  const p4 = send(engine, n.transfer(4, 3, 1000));
  const dup4 = send(engine, n.transfer(4, 3, 1000)); // duplicate while still waiting
  const [r4, r5, d4] = await Promise.all([p4, p5, dup4]);
  const waited = performance.now() - started;
  assert.ok(waited >= 1400 && waited < 2500, `waited ${waited}`);
  assert.equal(r4.body.balance_after, 98000);
  assert.equal(r5.body.balance_after, 97000);
  assert.deepEqual(d4, r4);
  // The late copy of seq 3 is stale; so is its duplicate.
  assert.deepEqual(await send(engine, n.transfer(3, 2, 1000)), { status: 409, body: { error: 'STALE_SEQ' } });
  assert.deepEqual(await send(engine, n.transfer(3, 2, 1000)), { status: 409, body: { error: 'STALE_SEQ' } });
  // seq 6 arrives in order: answered at once.
  const t6 = performance.now();
  assert.equal((await send(engine, n.transfer(6, 5, 1000))).body.balance_after, 96000);
  assert.ok(performance.now() - t6 < 200);
});

test('rush hour: 30 withdrawals at once never overdraw', async () => {
  const engine = engineWith();
  const n = night({ accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 10000 }] });
  await send(engine, n.start());
  const seqs = Array.from({ length: 30 }, (_, i) => i + 2).sort(() => Math.random() - 0.5);
  const tsOf = (seq) => `2026-12-10T22:01:${String(seq).padStart(2, '0')}+06:00`;
  const answers = await Promise.all(seqs.map((seq) => send(engine, n.transfer(seq, 1, 1000, { ts: tsOf(seq), received_at: tsOf(seq) }))));
  const bySeq = new Map(seqs.map((seq, i) => [seq, answers[i].body]));
  for (let seq = 2; seq <= 31; seq++) {
    const b = bySeq.get(seq);
    if (seq <= 11) assert.deepEqual([b.decision, b.balance_after], ['APPROVE', 10000 - (seq - 1) * 1000], `seq ${seq}`);
    else assert.deepEqual([b.decision, b.reason_codes, b.balance_after], ['DECLINE', ['INSUFFICIENT_FUNDS'], 0], `seq ${seq}`);
  }
});

test('ledger: holds, capacity, verdicts, internal transfers, freeze', async () => {
  const HOLD_BIG = rule(leaf('event.amount', 'gte', 5000), 'HOLD', 'MULE_ACTIVITY');
  const FREEZE = rule(leaf('event.memo', 'contains_any', ['FREEZE ME']), 'DECLINE', 'ACCOUNT_TAKEOVER', { freeze: true, stop: true });
  const engine = engineWith({ '@hold': HOLD_BIG, '@freeze': FREEZE });
  const n = night({
    rules: [{ text: '@freeze' }, { text: '@hold' }],
    capacity: 2,
    accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 50000 }, { account_id: 'A-2', customer_id: 'C-2', balance: 0 }],
  });
  await send(engine, n.start());
  const internal = { rail: 'INTERNAL', counterparty: { account_id: 'A-2', bank: 'Byte City Bank', name: 'Two', first_seen: null } };
  const salary = (seq, min, account, amount) => n.env(seq, 'SALARY_CREDIT', min, { customer: cust(account === 'A-1' ? 'C-1' : 'C-2'), account_id: account, amount, source: 'Employer' });
  const verdict = (seq, min, ref, v) => n.env(seq, 'ANALYST_VERDICT', min, { ref_seq: ref, verdict: v });
  const bal = async (seq, min, account) => (await send(engine, salary(seq, min, account, 1))).body.balance_after - 1;

  // seq 2: approved internal transfer credits A-2 at once.
  let r = await send(engine, n.transfer(2, 1, 1000, internal));
  assert.deepEqual([r.body.decision, r.body.balance_after], ['APPROVE', 49000]);
  // seq 3: held internal transfer reserves, does not credit yet.
  r = await send(engine, n.transfer(3, 2, 6000, internal));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.balance_after], ['HOLD', ['MULE_ACTIVITY'], ['R-2'], 43000]);
  assert.equal(await bal(4, 3, 'A-2'), 1000);
  // seq 5: second hold of the hour. seq 6: capacity used up -> APPROVE with the system code.
  r = await send(engine, n.transfer(5, 4, 5000));
  assert.deepEqual([r.body.decision, r.body.balance_after], ['HOLD', 38000]);
  r = await send(engine, n.transfer(6, 5, 5000));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.balance_after], ['APPROVE', ['HOLD_CAPACITY_EXCEEDED'], ['R-2'], 33000]);
  // seq 7: LEGIT on the internal hold pays A-2. seq 8: repeating it changes nothing.
  assert.deepEqual((await send(engine, verdict(7, 6, 3, 'LEGIT'))).body, ACK);
  await send(engine, verdict(8, 7, 3, 'FRAUD'));
  assert.equal(await bal(9, 8, 'A-2'), 7001);
  // seq 10: FRAUD on the other hold gives the money back. Verdicts on non-holds do nothing.
  await send(engine, verdict(10, 9, 5, 'FRAUD'));
  await send(engine, verdict(11, 10, 6, 'FRAUD'));
  await send(engine, verdict(12, 11, 99, 'LEGIT'));
  assert.equal(await bal(13, 12, 'A-1'), 38000);
  // seq 14: capacity never comes back in the same hour.
  r = await send(engine, n.transfer(14, 13, 5000));
  assert.deepEqual([r.body.decision, r.body.reason_codes], ['APPROVE', ['HOLD_CAPACITY_EXCEEDED']]);
  // seq 15 at 23:05: a new clock hour has capacity again.
  r = await send(engine, n.transfer(15, 65, 5000));
  assert.equal(r.body.decision, 'HOLD');
  // seq 16: decline with freeze. seq 17: frozen. seq 18: money in still credited.
  r = await send(engine, n.transfer(16, 66, 10, { memo: 'please freeze me' }));
  assert.deepEqual([r.body.decision, r.body.actions, r.body.matched_rules], ['DECLINE', [{ type: 'FREEZE', account_id: 'A-1' }], ['R-1']]);
  r = await send(engine, n.transfer(17, 67, 10));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.actions, r.body.facts], ['DECLINE', ['ACCOUNT_FROZEN'], [], [], {}]);
  r = await send(engine, salary(18, 68, 'A-1', 500));
  assert.deepEqual([r.body.decision, r.body.reason_codes], ['APPROVE', ['NONE']]);
});

test('rules: order, stop, disabled, default, confirmed fraud, history before an update', async () => {
  const table = {
    '@a': rule(leaf('event.amount', 'gte', 100), 'HOLD', 'MULE_ACTIVITY'),
    '@b': rule(leaf('event.amount', 'gte', 200), 'DECLINE', 'ACCOUNT_TAKEOVER', { stop: true }),
    '@c': rule(leaf('event.amount', 'gte', 1), 'APPROVE', 'CARD_TESTING'),
    '@never': rule(leaf('event.amount', 'gte', 1), 'DECLINE', 'DORMANT_REACTIVATION'),
    '@fraud': rule(leaf('counterparty.confirmed_fraud', 'eq', true), 'DECLINE', 'SOCIAL_ENGINEERING_SCAM', { stop: true }),
    '@count': rule(leaf('f.out_count_30m', 'gte', 2), 'HOLD', 'MULE_ACTIVITY', { stop: true }),
    '@trap': rule({ not: leaf('undefined.risk_score', 'gte', 50) }, 'HOLD', 'NONE'),
    '@type': rule(leaf('counterparty.is_new', 'eq', 1), 'DECLINE', 'NONE'),
  };
  const engine = engineWith(table);
  const n = night({ rules: [
    { id: 'Z', priority: 10, text: '@a' },
    { id: 'B', priority: 20, text: '@b' },
    { id: 'A', priority: 20, text: '@c' },
    { id: 'OFF', priority: 1, enabled: false, text: '@never' },
    { id: 'LAST', priority: 99, text: '@never' },
  ] });
  await send(engine, n.start());
  // 50: A (approve) and LAST (decline) match; the strictest decision wins, reasons in order.
  let r = await send(engine, n.transfer(2, 1, 50));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.matched_rules], ['DECLINE', ['CARD_TESTING', 'DORMANT_REACTIVATION'], ['A', 'LAST']]);
  // 250: Z, A, B match in that order; B stops, so LAST is never reached.
  r = await send(engine, n.transfer(3, 2, 250));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.actions], ['DECLINE', ['MULE_ACTIVITY', 'CARD_TESTING', 'ACCOUNT_TAKEOVER'], ['Z', 'A', 'B'], []]);

  // New ruleset mid-night: the count feature sees the two transfers made before the update.
  await send(engine, n.env(4, 'RULES_UPDATE', 3, { rules: n.ruleset([{ id: 'F', text: '@fraud' }, { id: 'C', text: '@count' }, { id: 'T', text: '@trap' }, { id: 'Y', text: '@type' }]) }));
  r = await send(engine, n.transfer(5, 4, 10));
  assert.deepEqual([r.body.decision, r.body.matched_rules], ['HOLD', ['C']]);
  assert.deepEqual(r.body.facts, { 'counterparty.confirmed_fraud': false, 'f.out_count_30m': 2, 'counterparty.is_new': true });
  // FRAUD verdict on the declined transfer (seq 3) marks payee X-9, whatever we decided.
  await send(engine, n.env(6, 'ANALYST_VERDICT', 5, { ref_seq: 3, verdict: 'FRAUD' }));
  r = await send(engine, n.transfer(7, 6, 10));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.facts['counterparty.confirmed_fraud']], ['DECLINE', ['SOCIAL_ENGINEERING_SCAM'], ['F'], true]);
  // Another payee, 40 minutes later: count window is empty; the undefined fact is missing, so
  // "not (risk score >= 50)" is true; the type trap never matches.
  r = await send(engine, n.transfer(8, 46, 10, { counterparty: { account_id: 'X-1', bank: 'b', name: 'n', first_seen: '2026-12-01' } }));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.matched_rules], ['HOLD', ['NONE'], ['T']]);
  assert.deepEqual(r.body.facts, { 'counterparty.confirmed_fraud': false, 'f.out_count_30m': 0, 'counterparty.is_new': false });
});

test('nights are isolated', async () => {
  const engine = engineWith();
  const a = night();
  const b = night();
  await Promise.all([send(engine, a.start()), send(engine, b.start())]);
  const [ra, rb] = await Promise.all([send(engine, a.transfer(2, 1, 100)), send(engine, b.transfer(2, 1, 70000))]);
  assert.equal(ra.body.balance_after, 99900);
  assert.equal(rb.body.balance_after, 30000);
});

test('a slow compile: events queue behind the ruleset event, late results are swapped in', async () => {
  const HOLD_ALL = rule(leaf('event.amount', 'gte', 1), 'HOLD', 'MULE_ACTIVITY', { stop: true });
  const delays = { '@fast': 100, '@slow': 700 };
  const compiler = { compile: (text) => ({ quick: null, final: new Promise((r) => { setTimeout(() => r(HOLD_ALL), delays[text]); }) }) };
  const engine = createEngine({ compiler, compileBudgetMs: 300, rulesWaitMs: 300 });
  const n = night({ rules: [{ text: '@fast' }] });
  // SESSION_START waits for the 100 ms compile, so the very next event already sees the rule.
  const t0 = performance.now();
  await send(engine, n.start());
  assert.ok(performance.now() - t0 >= 90);
  assert.equal((await send(engine, n.transfer(2, 1, 10))).body.decision, 'HOLD');

  // RULES_UPDATE with a 700 ms compile and a 300 ms budget: it is ACKed at ~300 ms without the
  // rule; the transfer sent with it waits its turn, then uses the default; a later one gets the rule.
  const t1 = performance.now();
  const [upd, early] = await Promise.all([
    send(engine, n.env(3, 'RULES_UPDATE', 2, { rules: n.ruleset([{ id: 'S', text: '@slow' }]) })),
    send(engine, n.transfer(4, 3, 10)),
  ]);
  const took = performance.now() - t1;
  assert.ok(took >= 280 && took < 650, `took ${took}`);
  assert.deepEqual(upd.body, ACK);
  assert.deepEqual([early.body.decision, early.body.matched_rules], ['APPROVE', []]);
  await new Promise((r) => { setTimeout(r, 500); });
  const late = await send(engine, n.transfer(5, 4, 10));
  assert.deepEqual([late.body.decision, late.body.matched_rules], ['HOLD', ['S']]);
  // The duplicate of the early transfer still gets its first answer.
  assert.deepEqual(await send(engine, n.transfer(4, 3, 10)), early);
});

test('default decision, lost rules update, verdict edge cases', async () => {
  const engine = engineWith({ '@big': rule(leaf('event.amount', 'gte', 1000), 'DECLINE', 'NONE', { freeze: true }) });
  const n = night({ rules: [], def: { decision: 'HOLD', reason: 'DORMANT_REACTIVATION' }, capacity: 1 });
  await send(engine, n.start());
  // No rules at all: the default applies, with its own reason, and uses hold capacity.
  let r = await send(engine, n.transfer(2, 1, 100));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.matched_rules, r.body.facts], ['HOLD', ['DORMANT_REACTIVATION'], [], {}]);
  r = await send(engine, n.transfer(3, 2, 100));
  assert.deepEqual([r.body.decision, r.body.reason_codes], ['APPROVE', ['HOLD_CAPACITY_EXCEEDED']]);
  // seq 4 (a RULES_UPDATE) is lost: seq 5 waits, then still runs under the old ruleset.
  r = await send(engine, n.transfer(5, 4, 5000));
  assert.deepEqual([r.body.decision, r.body.reason_codes], ['APPROVE', ['HOLD_CAPACITY_EXCEEDED']]);
  assert.equal((await send(engine, n.env(4, 'RULES_UPDATE', 3, { rules: n.ruleset([{ text: '@big' }]) }))).body.error, 'STALE_SEQ');
  // A verdict about a given-up seq, about itself, and about a non-money event: no effect.
  for (const [seq, ref] of [[6, 4], [7, 7], [8, 1]]) {
    assert.deepEqual((await send(engine, n.env(seq, 'ANALYST_VERDICT', seq, { ref_seq: ref, verdict: 'FRAUD' }))).body, ACK);
  }
  // Exactly the available balance can be spent; one Taka more cannot.
  r = await send(engine, n.transfer(9, 9, 94801));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.balance_after], ['DECLINE', ['INSUFFICIENT_FUNDS'], 94800]);
  r = await send(engine, n.transfer(10, 10, 94800));
  assert.deepEqual([r.body.decision, r.body.balance_after], ['APPROVE', 0]);
});

test('a huge ruleset compiles only its first 50 rules; the rest are kept and skipped', async () => {
  const texts = [];
  const engine = createEngine({ compiler: { compile: (text) => { texts.push(text); return { quick: null, final: Promise.resolve(null) }; } } });
  const n = night({ rules: Array.from({ length: 120 }, (_, i) => ({ text: `rule ${i}` })) });
  assert.deepEqual((await send(engine, n.start())).body, ACK);
  assert.equal(texts.length, 50);
  assert.equal(texts[49], 'rule 49');
  assert.equal(engine.sessions.get(n.id).ruleset.rules.length, 120);
});

test('duplicates may carry another received_at; other changes are a mismatch', async () => {
  const engine = engineWith();
  const n = night();
  await send(engine, n.start());
  const first = await send(engine, n.transfer(2, 1, 100));
  assert.deepEqual(await send(engine, { ...n.transfer(2, 1, 100), received_at: '2026-12-10T22:09:59+06:00' }), first);
  assert.equal((await send(engine, { ...n.transfer(2, 1, 100), geo: 'Khulna' })).body.error, 'PAYLOAD_MISMATCH');
  assert.equal((await send(engine, { ...n.transfer(2, 1, 100), memo: null })).body.error, 'PAYLOAD_MISMATCH');
});

test('an unlisted field nested too deep for the compare is still a normal event', async () => {
  const engine = engineWith();
  const n = night();
  await send(engine, n.start());
  const deep = '{"a":'.repeat(100000) + '1' + '}'.repeat(100000);
  const raw = JSON.stringify(n.transfer(2, 1, 100)).slice(0, -1) + `,"extra":${deep}}`;
  const first = await engine.decide(raw);
  assert.equal(first.status, 200);
  assert.equal(first.body.decision, 'APPROVE');
  assert.equal(first.body.balance_after, 99900);
  assert.deepEqual(await engine.decide(raw), first); // the same copy again is a duplicate
  assert.equal((await send(engine, n.transfer(2, 1, 100))).body.error, 'PAYLOAD_MISMATCH');
});

test('internal transfers, frozen receivers, and confirmed-fraud payees', async () => {
  const table = {
    '@freeze-big': rule(leaf('event.amount', 'gte', 50000), 'DECLINE', 'MULE_ACTIVITY', { freeze: true, stop: true }),
    '@hold-mid': rule(leaf('event.amount', 'gte', 1000), 'HOLD', 'SOCIAL_ENGINEERING_SCAM'),
  };
  const engine = engineWith(table);
  const n = night({
    rules: [{ text: '@freeze-big' }, { text: '@hold-mid' }],
    accounts: [
      { account_id: 'A-1', customer_id: 'C-1', balance: 100000 },
      { account_id: 'A-2', customer_id: 'C-2', balance: 60000 },
    ],
  });
  await send(engine, n.start());
  const c2 = cust('C-2');
  const toA1 = { customer: c2, account_id: 'A-2', rail: 'INTERNAL', counterparty: { account_id: 'A-1', bank: 'Byte City Bank', name: 'One', first_seen: null } };
  // A-2 sends 55000 to A-1: declined and A-2 frozen.
  let r = await send(engine, n.transfer(2, 1, 55000, toA1));
  assert.deepEqual([r.body.decision, r.body.actions, r.body.balance_after], ['DECLINE', [{ type: 'FREEZE', account_id: 'A-2' }], 60000]);
  // A-1 pays 500 into frozen A-2: approved, and A-2 is still credited.
  const toA2 = { rail: 'INTERNAL', counterparty: { account_id: 'A-2', bank: 'Byte City Bank', name: 'Two', first_seen: '2026-11-01' } };
  r = await send(engine, n.transfer(3, 2, 500, toA2));
  assert.deepEqual([r.body.decision, r.body.balance_after], ['APPROVE', 99500]);
  // A-1 sends 2000 to A-2: held, A-2 not credited; then FRAUD returns it and marks A-2 as a fraudster.
  r = await send(engine, n.transfer(4, 3, 2000, toA2));
  assert.deepEqual([r.body.decision, r.body.balance_after], ['HOLD', 97500]);
  await send(engine, n.env(5, 'ANALYST_VERDICT', 4, { ref_seq: 4, verdict: 'FRAUD' }));
  // A-2's own balance is checked through a money-in event: 60000 + 500, the held 2000 never arrived.
  r = await send(engine, n.env(6, 'REMITTANCE_IN', 5, { customer: c2, account_id: 'A-2', amount: 1, source_country: 'MY' }));
  assert.deepEqual([r.body.decision, r.body.reason_codes, r.body.balance_after], ['APPROVE', ['NONE'], 60501]);
  // A-1 got its 2000 back.
  r = await send(engine, n.transfer(7, 6, 1, { counterparty: { account_id: 'X-5', bank: 'b', name: 'n', first_seen: null } }));
  assert.equal(r.body.balance_after, 99499);
  // A FRAUD verdict on an APPROVED transfer (seq 3) also marks its payee; money does not move.
  const engine2 = engineWith({ '@cf': rule(leaf('counterparty.confirmed_fraud', 'eq', true), 'DECLINE', 'MULE_ACTIVITY', { stop: true }) });
  const m = night({ rules: [{ text: '@cf' }] });
  await send(engine2, m.start());
  r = await send(engine2, m.transfer(2, 1, 100));
  assert.deepEqual([r.body.decision, r.body.facts], ['APPROVE', { 'counterparty.confirmed_fraud': false }]);
  await send(engine2, m.env(3, 'ANALYST_VERDICT', 2, { ref_seq: 2, verdict: 'FRAUD' }));
  r = await send(engine2, m.transfer(4, 3, 100));
  assert.deepEqual([r.body.decision, r.body.balance_after, r.body.facts], ['DECLINE', 99900, { 'counterparty.confirmed_fraud': true }]);
  // A LEGIT verdict on the approved transfer changes nothing.
  await send(engine2, m.env(5, 'ANALYST_VERDICT', 4, { ref_seq: 2, verdict: 'LEGIT' }));
  r = await send(engine2, m.transfer(6, 5, 100, { counterparty: { account_id: 'X-2', bank: 'b', name: 'n', first_seen: null } }));
  assert.deepEqual([r.body.decision, r.body.balance_after], ['APPROVE', 99800]);
});

test('facts: every fact of every enabled rule, also after a stop, null when missing', async () => {
  const table = {
    '@stop': rule(leaf('event.amount', 'gte', 1), 'APPROVE', 'NONE', { stop: true }),
    '@later': rule({ any: [leaf('f.card_max_30m', 'gte', 1), leaf('f.mins_since_login', 'is_missing', null), leaf('undefined.risk', 'gt', 1), leaf('event.memo', 'eq', 'x')] }, 'HOLD', 'NONE'),
    '@off': rule(leaf('f.out_sum_90m', 'gte', 1), 'HOLD', 'NONE'),
  };
  const engine = engineWith(table);
  const n = night({ rules: [{ text: '@stop' }, { text: '@later' }, { text: '@off', enabled: false }] });
  await send(engine, n.start());
  const r = await send(engine, n.transfer(2, 1, 100));
  assert.deepEqual([r.body.matched_rules, r.body.reason_codes], [['R-1'], ['NONE']]);
  // card_max_30m: a transfer has no card -> null. mins_since_login: no login yet -> null.
  // No event.* fields, no undefined names, nothing from the disabled rule.
  assert.deepEqual(r.body.facts, { 'f.card_max_30m': null, 'f.mins_since_login': null });
});
