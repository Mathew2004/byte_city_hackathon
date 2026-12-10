// Feature and operator tests against hand-computed values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES, KNOWN_FACTS } from '../src/keywords.js';
import { computeFeature, factReader } from '../src/facts.js';
import { evalCond } from '../src/rules.js';

const T = 100000 * 60; // "now" in wall seconds, on a minute boundary
const C = { id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 1, last_active_days: 1, avg_monthly_out: 30000, home_geo: 'Dhaka' };
const ago = (mins, ev, secs = 0) => ({ ev: { customer: C, ...ev }, t: T - mins * 60 - secs });
const sorted = (h) => h.sort((a, b) => a.t - b.t);
const feature = (name, history, ev) => computeFeature(FEATURES[name], sorted(history), { customer: C, ...ev }, T);

const transfer = (amount, rest = {}) => ({ type: 'TRANSFER', account_id: 'A-1', amount, device_id: 'D-1', counterparty: { account_id: 'X-1', first_seen: null }, ...rest });
const cashout = (amount, agent, rest = {}) => ({ type: 'MFS_CASHOUT', account_id: 'A-1', amount, agent_id: agent, ...rest });
const card = (amount, rest = {}) => ({ type: 'CARD_TXN', account_id: 'A-1', amount, card_id: 'K-1', ...rest });
const login = (success, rest = {}) => ({ type: 'LOGIN', device_id: 'D-1', success, ...rest });

test('the keyword table has every feature', () => {
  assert.equal(Object.keys(FEATURES).length, 49);
  assert.equal(KNOWN_FACTS.size, 36 + 8 + 49);
  for (const n of ['f.failed_logins_20m', 'f.failed_logins_60m', 'f.out_count_25m', 'f.out_sum_90m', 'f.out_sum_30m_inc']) assert.ok(FEATURES[n], n);
  for (const n of ['f.failed_logins_25m', 'f.out_count_60m', 'f.out_sum_45m']) assert.equal(FEATURES[n], undefined, n);
});

test('windows include both ends and nothing older', () => {
  const h = [ago(10, transfer(100)), ago(10, transfer(200), 1), ago(0, card(50), 30), ago(3, { type: 'BILL_PAY', account_id: 'A-1', amount: 7 })];
  // exactly 10 minutes ago counts; 10 minutes and 1 second ago does not
  assert.equal(feature('f.out_count_10m', [...h], transfer(1)), 3);
  assert.equal(feature('f.out_count_15m', [...h], transfer(1)), 4);
  assert.equal(feature('f.out_sum_15m', [...h], transfer(1)), 357);
  assert.equal(feature('f.out_sum_30m', [...h], transfer(5)), 357);
  assert.equal(feature('f.out_sum_30m_inc', [...h], transfer(5)), 362); // the current event counts too
  assert.equal(feature('f.bills_20m', [...h], transfer(1)), 1);
  assert.equal(feature('f.out_count_10m', [], transfer(1)), 0);
  // another account's events never count
  assert.equal(feature('f.out_count_10m', [...h], transfer(1, { account_id: 'A-2' })), 0);
});

test('a missing key on the current event makes the feature missing, not zero', () => {
  const h = [ago(1, card(50))];
  assert.equal(feature('f.card_count_10m', [...h], card(1)), 1);
  assert.equal(feature('f.card_count_10m', [...h], transfer(1)), undefined); // a transfer has no card
  assert.equal(feature('f.cp_senders_30m', [...h], card(1)), undefined); // a card payment has no payee
  assert.equal(feature('f.dev_fail_30m', [], cashout(1, 'G-1')), undefined); // no device on a cash-out
});

test('max, small-card filter and inclusive max', () => {
  const h = [ago(100, card(900)), ago(20, card(80)), ago(5, card(100)), ago(2, card(101))];
  assert.equal(feature('f.card_max_30m', [...h], card(5000)), 101);
  assert.equal(feature('f.card_max_120m', [...h], card(5000)), 5000); // includes the current event
  assert.equal(feature('f.card_max_120m', [...h], card(5)), 900);
  assert.equal(feature('f.card_max_30m', [], card(5)), undefined);
  assert.equal(feature('f.card_max_120m', [], card(5)), 5);
  assert.equal(feature('f.small_card_10m', [...h], card(5)), 1); // only the 100 in the last 10 minutes
  assert.equal(feature('f.card_cnt_5m', [...h], card(5)), 2);
  assert.equal(feature('f.card_txn_15m', [...h], card(5)), 2);
  assert.equal(feature('f.card_30m', [...h], card(5)), 3);
  assert.equal(feature('f.tr_max_60m', [...h], transfer(5)), undefined);
});

test('distinct counts, with and without the current event', () => {
  const h = [
    ago(50, transfer(10, { account_id: 'A-2' })), ago(20, transfer(10, { account_id: 'A-3' })), ago(5, transfer(10, { account_id: 'A-3' })),
    ago(80, cashout(10, 'G-1')), ago(8, cashout(10, 'G-2')), ago(7, cashout(20000, 'G-2', { device_id: 'D-1' })),
  ];
  const me = transfer(10);
  assert.equal(feature('f.payers_60m', [...h], me), 2); // A-2, A-3; not me
  assert.equal(feature('f.senders_to_cp_60m', [...h], me), 3); // plus me
  assert.equal(feature('f.cp_senders_30m', [...h], me), 2); // A-3 and me
  assert.equal(feature('f.senders_15m', [...h], me), 2);
  assert.equal(feature('f.senders_15m', [], me), 1);
  assert.equal(feature('f.agents_90m', [...h], me), 2); // a transfer is not a cash-out, so only G-1, G-2
  assert.equal(feature('f.agents_90m', [...h], cashout(1, 'G-3')), 3);
  assert.equal(feature('f.agents_90m', [...h], cashout(1, 'G-2')), 2);
  assert.equal(feature('f.cashouts_10m', [...h], me), 2);
  assert.equal(feature('f.cash_count_60m', [...h], me), 2); // by customer
  assert.equal(feature('f.cash_max_45m', [...h], me), 20000);
  assert.equal(feature('f.dev_big_60m', [...h], me), 1); // only the cash-out that carried a device and >= 10000
});

test('logins: failed counts, devices, people, minutes since', () => {
  const other = { ...C, id: 'C-2' };
  const h = [
    ago(50, login(false)), ago(44, login(false), 59), ago(26, login(true, { device_id: 'D-2' })), ago(25, login(false)),
    ago(3, login(false, { customer: other })), ago(2, login(true), 30),
  ];
  const me = transfer(10);
  assert.equal(feature('f.failed_logins_20m', [...h], me), 0);
  assert.equal(feature('f.failed_25m', [...h], me), 1);
  assert.equal(feature('f.failed_logins_30m', [...h], me), 1);
  assert.equal(feature('f.failed_logins_45m', [...h], me), 2);
  assert.equal(feature('f.failed_logins_60m', [...h], me), 3);
  assert.equal(feature('f.dev_fail_30m', [...h], me), 2); // same device, any customer
  assert.equal(feature('f.devices_60m', [...h], me), 2);
  assert.equal(feature('f.dev_people_60m', [...h], me), 2);
  assert.equal(feature('f.mins_since_fail', [...h], me), 25);
  assert.equal(feature('f.mins_since_login', [...h], me), 2); // 2 min 30 s rounds down
  assert.equal(feature('f.mins_since_sim_swap', [...h], me), undefined);
  assert.equal(feature('f.cust_amt_60m', [...h, ago(9, transfer(700))], me), 700); // logins carry no amount
});

test('"latest earlier event" features', () => {
  const h = [
    ago(30, transfer(1, { memo: 'old' })), ago(20, cashout(1, 'G', { memo: 'cash memo' })), ago(10, transfer(1)),
    ago(9, { type: 'PASSWORD_RESET', method: 'SMS_OTP' }), ago(8, { type: 'PASSWORD_RESET', method: 'CALL_CENTER' }),
    ago(7, { type: 'DEVICE_CHANGE', old_device_id: 'D-1', new_device_id: 'D-9' }), ago(6, { type: 'SIM_SWAP' }),
  ];
  const me = transfer(10);
  assert.equal(feature('f.last_memo', [...h], me), undefined); // the latest transfer had no memo
  assert.equal(feature('f.last_out_memo', [...h], me), undefined);
  assert.equal(feature('f.last_out_memo', h.slice(0, 2), me), 'cash memo');
  assert.equal(feature('f.last_memo', h.slice(0, 2), me), 'old');
  assert.equal(feature('f.last_reset_method', [...h], me), 'CALL_CENTER');
  assert.equal(feature('f.mins_since_reset', [...h], me), 8);
  assert.equal(feature('f.new_device', [...h], me), 'D-9');
  assert.equal(feature('f.mins_since_device_change', [...h], me), 7);
  assert.equal(feature('f.mins_since_sim_swap', [...h], me), 6);
  assert.equal(feature('f.mins_since_out', [...h], me), 10);
  assert.equal(feature('f.out_new_sum_90m', [ago(5, transfer(40)), ago(4, transfer(60, { counterparty: { account_id: 'X-1', first_seen: '2026-01-01' } }))], me), 40);
});

test('built-in facts and the event-field whitelist', () => {
  const ev = {
    type: 'TRANSFER', ts: '2026-12-11T00:10:00+06:00', account_id: 'A-1', amount: 15000, geo: 'Dhaka', risk_score: 99, memo: '',
    customer: { ...C, avg_monthly_out: 0 }, counterparty: { account_id: 'X-1', first_seen: '2026-12-01' },
  };
  const t = Date.UTC(2026, 11, 11, 0, 10, 0) / 1000;
  const history = [{ ev: { type: 'BENEFICIARY_ADD', customer: C, beneficiary: { account_id: 'X-1' } }, t: t - 125 }];
  const get = factReader({ ev, t, hour: 0, balance: 500, history, fraudPayees: new Set(['X-1']) });
  assert.equal(get('account.balance'), 500);
  assert.equal(get('txn.hour'), 0);
  assert.equal(get('txn.geo_is_home'), true);
  assert.equal(get('txn.amount_pct_of_monthly_avg'), 1500000); // divisor is max(1, 0)
  assert.equal(get('counterparty.is_new'), false);
  assert.equal(get('counterparty.first_seen_days'), 10);
  assert.equal(get('counterparty.confirmed_fraud'), true);
  assert.equal(get('counterparty.mins_since_beneficiary_add'), 2);
  assert.equal(get('event.amount'), 15000);
  assert.equal(get('event.memo'), ''); // an empty string is present
  assert.equal(get('event.risk_score'), undefined); // not in the keyword table
  assert.equal(get('event.ts'), undefined);
  assert.equal(get('event.merchant.category'), undefined);
  assert.equal(get('f.failed_logins_50m'), undefined);

  const card = factReader({ ev: { type: 'CARD_TXN', amount: 10, customer: C }, t, hour: 0, balance: 1, history, fraudPayees: new Set() });
  assert.equal(card('counterparty.is_new'), undefined);
  assert.equal(card('counterparty.confirmed_fraud'), undefined);
  assert.equal(card('txn.geo_is_home'), undefined);
});

test('operators: missing values, strict types, lists, text search', () => {
  const facts = { n: 5, s: 'Bkash Agent ঢাকা', b: true, e: '', big: 9007199254740000 };
  const ok = (fact, op, value) => evalCond({ fact, op, value }, (name) => facts[name]);
  // missing: everything false except is_missing, and "not" flips it
  for (const op of ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any']) assert.equal(ok('nope', op, [1]), false, op);
  assert.equal(ok('nope', 'is_missing'), true);
  assert.equal(ok('n', 'is_missing'), false);
  assert.equal(evalCond({ not: { fact: 'nope', op: 'neq', value: 1 } }, () => undefined), true);
  // strict types
  assert.equal(ok('b', 'eq', true), true);
  assert.equal(ok('b', 'eq', 1), false);
  assert.equal(ok('b', 'neq', 1), false);
  assert.equal(ok('n', 'eq', '5'), false);
  assert.equal(ok('n', 'neq', '5'), false);
  assert.equal(ok('n', 'neq', 6), true);
  assert.equal(ok('s', 'gt', 1), false);
  assert.equal(ok('n', 'gte', '5'), false);
  assert.equal(ok('n', 'gte', 5), true);
  assert.equal(ok('n', 'gt', 5), false);
  assert.equal(ok('n', 'lte', 5), true);
  assert.equal(ok('n', 'lt', 5), false);
  assert.equal(ok('big', 'gt', 4294967296), true);
  // lists
  assert.equal(ok('n', 'in', []), false);
  assert.equal(ok('n', 'not_in', []), true);
  assert.equal(ok('n', 'in', ['5', 5]), true);
  assert.equal(ok('n', 'in', ['5', true]), false);
  assert.equal(ok('n', 'not_in', ['5']), true);
  assert.equal(ok('n', 'not_in', [5]), false);
  // contains_any: NFC + lower case on both sides
  assert.equal(ok('s', 'contains_any', ['BKASH']), true);
  assert.equal(ok('s', 'contains_any', ['ঢাকা']), true);
  assert.equal(ok('s', 'contains_any', ['nagad', '']), true); // empty string matches any present string
  assert.equal(ok('e', 'contains_any', ['']), true);
  assert.equal(ok('s', 'contains_any', []), false);
  assert.equal(ok('n', 'contains_any', ['5']), false);
  assert.equal(ok('s', 'contains_any', [5]), false);
  assert.equal(evalCond({ fact: 'x', op: 'contains_any', value: ['é'] }, () => 'CAFÉ'), true);
  // groups
  assert.equal(evalCond({ all: [] }, () => 1), true);
  assert.equal(evalCond({ any: [] }, () => 1), false);
  assert.equal(evalCond({ not: { any: [] } }, () => 1), true);
});
