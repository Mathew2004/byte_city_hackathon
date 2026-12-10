// Builds the scenario nights in tests/json/ (same format as problem_set/Night_Watch_Night_0.json).
//
//   node tools/build-scenarios.js        writes tests/json/*.json
//
// Every expected status and body below is written by hand from the official documents (PROBLEM.md
// and the PDFs in problem_set/), never computed by the service's own code: the files are an
// independent oracle. Each delivery's `note` says what it checks and, for computed facts, how the
// value follows from the rules. Change a night here, rebuild, and review the diff of the JSON.
//
// Extensions to the Night 0 format (all optional, the runner in tests/scenarios.test.js reads them):
//   top level  "description"           what the night is about
//   waves[i]   "stagger_ms"            delay between sends inside an out-of-order block (default 20)
//   delivery   "raw"                   send this exact text as the body instead of `event`
//              "sleep_ms"              wait this long before sending (gap timeouts, late copies)
//              "note"                  what the delivery checks
import { mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../tests/json/', import.meta.url));

// ---------------------------------------------------------------------------------------------
// Rule texts (desk style, Rule Language section 1.7) and what each one means.

export const TEXT = {
  // Night 0 (Rule Language p.8).
  ATO02: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.",
  // all(f.failed_logins_45m >= 2, f.mins_since_sim_swap <= 60) -> HOLD ACCOUNT_TAKEOVER, continue
  ATO03: 'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.',
  // event.counterparty.bank in [...] -> HOLD MULE_ACTIVITY, continue
  BANK_HOLD: 'When the payee\'s bank is one of "Eastern Bank", "City Bank" or "bKash", hold it for the analysts as mule activity and keep checking the rest.',
  // all(event.rail eq "INTERNAL", event.amount >= 20000) -> HOLD MULE_ACTIVITY, continue
  INTERNAL_HOLD: 'If the transfer rail is equal to "INTERNAL" and the amount is at least 20000 Taka, hold it for the analysts as mule activity, and keep checking the rest.',

  // --- outgoing-payment features (thresholds never reached: only the facts are checked) ---
  OUT_COUNT_10: 'If the account has already made 600 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, hold it for the analysts as mule activity, and keep checking the rest.',
  OUT_COUNT_30: 'If the account has already made 600 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 30 minutes before this one, hold it for the analysts as mule activity, and keep checking the rest.',
  OUT_CNT_60: 'If the account has already made 600 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 60 minutes before this one, hold it for the analysts as mule activity, and keep checking the rest.',
  OUT_SUM_15: 'Decline it as mule activity when the sum of the amounts of the earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the same account in the 15 minutes before this one (not counting this one) is more than 900000000 Taka. Keep checking the rest.',
  OUT_SUM_30: 'Decline it as mule activity when the sum of the amounts of the earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the same account in the 30 minutes before this one (not counting this one) is more than 900000000 Taka. Keep checking the rest.',
  OUT_SUM_30_INC: 'Decline it as mule activity when the sum of the amounts of the outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the same account in the 30 minutes before this one (counting this one too) is 900000000 Taka or more. Keep checking the rest.',
  OUT_SUM_90: 'Decline it as mule activity when the sum of the amounts of the earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the same account in the 90 minutes before this one (not counting this one) is more than 900000000 Taka. Keep checking the rest.',
  MINS_SINCE_OUT: "If the account's latest earlier outgoing payment (transfers, MFS cash-outs, card payments or bill payments) was more than 100000 minutes ago, hold it for the analysts as mule activity, and keep checking the rest.",
  TR_MAX_60: 'If the largest amount among the earlier transfers from the same account in the 60 minutes before this one is more than 750000000 Taka, hold it for the analysts as mule activity, and keep checking the rest.',
  OUT_NEW_SUM_90: 'If the sum of the amounts of the earlier transfers from the same account to payees never paid before in the 90 minutes before this one is 100000000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
  // account.balance < -5 -> DECLINE NONE, stop (never true)
  BALANCE: "If the balance the customer could still spend from the account just before this event is less than -5 Taka, decline it with no fraud reason, and don't check any further rules.",
  PCT: "If the amount as a percent of the customer's average monthly outgoing amount is more than 300000, hold it for the analysts as a dormant reactivation, and keep checking the rest.",
  // txn.hour in [0,1,2,3,4] -> HOLD NONE, continue
  HOUR: 'Hold it for the analysts with no fraud reason and keep checking the rest when the hour on a Dhaka clock is one of 0, 1, 2, 3 or 4.',

  // --- identity features: logins, devices, SIM, resets ---
  FAILED_20: 'If the customer has failed to log in 200 or more times in the 20 minutes before this event, hold it for the analysts as an account takeover, and keep checking the rest.',
  FAILED_30: 'If the customer has failed to log in 200 or more times in the 30 minutes before this event, hold it for the analysts as an account takeover, and keep checking the rest.',
  FAILED_60: 'If the customer has failed to log in 200 or more times in the 60 minutes before this event, hold it for the analysts as an account takeover, and keep checking the rest.',
  FAILED_25: 'If the customer has failed to log in 200 or more times in the 25 minutes before this event, hold it for the analysts as an account takeover, and keep checking the rest.',
  MINS_SINCE_FAIL: "If the customer's latest failed login was more than 100000 minutes ago, hold it for the analysts as an account takeover, and keep checking the rest.",
  // all(last_active_days >= 365, any(pct > 300, f.mins_since_login > 600)) -> HOLD DORMANT, stop
  DORMANT: "The transfer is held for the analysts as a dormant reactivation when both the number of days since the customer was last active before tonight is 365 or more and either the amount as a percent of the customer's average monthly outgoing amount is more than 300 or the customer's latest successful login was more than 600 minutes ago. Don’t check any further rules.",
  // all(event.geo neq "Dhaka", f.devices_60m >= 200)
  DEVICES: 'When the place this event was made from is something other than "Dhaka", and the number of different devices among the earlier logins of the same customer in the 60 minutes before this one is 200 or more, hold it for the analysts as an account takeover, and keep checking the rest.',
  // any(f.dev_fail_30m >= 500, f.dev_people_60m >= 300, f.dev_big_60m >= 200)
  DEVICE_RISK: 'Hold it for the analysts as an account takeover and keep checking the rest if any one of these holds: the number of earlier failed logins on the same device in the 30 minutes before this one is at least 500, the number of different customers among the earlier logins or transfers on the same device in the 60 minutes before this one is 300 or more, or the number of earlier transfers or MFS cash-outs of 10000 Taka or more on the same device in the 60 minutes before this one is 200 or more.',
  // all(f.last_reset_method eq "NEVER_USED", f.mins_since_reset < 20, counterparty.confirmed_fraud eq true)
  RESET: 'If all of these hold: the method of the customer\'s latest earlier password reset is equal to "NEVER_USED", the customer\'s latest password reset was less than 20 minutes ago, and the bank\'s analysts have confirmed this payee as a fraudster, then decline it as a social engineering scam, freeze the account, and don\'t check any further rules.',
  // all(f.mins_since_reset <= 30, any(f.mins_since_device_change <= 120, all(amount >= 20000, benef < 15)), not(segment in [BUSINESS, SALARIED]))
  TAKEOVER_COMBO: 'Decline it as an account takeover and freeze the account when all of these hold: the customer\'s latest password reset was 30 minutes ago or less; either the customer\'s latest device change was 120 minutes ago or less or both the amount is 20000 Taka or more and the number of full minutes since this customer last added this payee as a beneficiary is less than 15; and it is not the case that the customer\'s segment is one of "BUSINESS", "SALARIED". Once that matches, don\'t check any further rules.',
  // any(all(f.bills_20m > 200, biller_category in [...]), f.cust_amt_60m >= 300000000)
  BILLS_CUST: 'If any one of these holds: both the number of earlier bill payments from the same account in the 20 minutes before this one is more than 200 and the kind of bill is one of "ELECTRICITY", "GAS"; or the total amount of the earlier transfers or logins of the same customer in the 60 minutes before this one is 300000000 Taka or more; then hold it for the analysts with no fraud reason, and keep checking the rest.',

  // --- card features ---
  CARD_CNT_5: 'Hold it for the analysts as card testing when the number of earlier card payments on the same card in the 5 minutes before this one is more than 400. Keep checking the rest.',
  CARD_COUNT_10: 'If the number of earlier card payments on the same card in the 10 minutes before this one is 400 or more, hold it for the analysts as card testing, and keep checking the rest.',
  CARD_TXN_15: 'If the number of earlier card payments on the same card in the 15 minutes before this one is 400 or more, hold it for the analysts as card testing, and keep checking the rest.',
  CARD_30: 'If the number of earlier card payments on the same card in the 30 minutes before this one is at least 800, it gets declined as card testing, and we keep checking the rest.',
  CARD_MAX_30: 'If the largest amount among the earlier card payments on the same card in the 30 minutes before this one is 900000000 Taka or more, hold it for the analysts as card testing, and keep checking the rest.',
  CARD_MAX_120: "If the largest amount among the card payments on the same card in the 120 minutes before this one (this one also counts if it qualifies) is 900000000 Taka or more, decline it as card testing, freeze the account, and don't check any further rules.",
  // all(entry_mode eq ONLINE, f.small_card_10m >= 3) -> DECLINE CARD_TESTING, continue (no freeze)
  SMALL_CARD: 'If the card was used online, and the number of earlier card payments of 100 Taka or less on the same card in the 10 minutes before this one is 3 or more, decline it as card testing, and keep checking the rest.',
  // event.merchant.country not_in ["BD"] -> DECLINE CARD_TESTING, continue (no freeze)
  FOREIGN: 'If the merchant\'s country is none of these: "BD", then decline it as card testing, and keep checking the rest.',

  // --- payee features ---
  PAYERS_60: 'Hold it for the analysts as mule activity and keep checking the rest when the number of different accounts that sent earlier transfers to the same payee account in the 60 minutes before this one (this one does not count) is 300 or more.',
  SENDERS_CP_60: 'Hold it for the analysts as mule activity and keep checking the rest when the number of different accounts that sent transfers to the same payee account in the 60 minutes before this one (this one also counts if it qualifies) is 300 or more.',
  SENDERS_15: 'If the number of different accounts that sent transfers to the same payee account in the 15 minutes before this one (this one also counts if it qualifies) is more than 500, decline it as mule activity, and keep checking the rest.',
  CP_SENDERS_30: 'If the number of different accounts that sent transfers to the same payee account in the 30 minutes before this one (this one also counts if it qualifies) is 300 or more, hold it for the analysts as mule activity, and keep checking the rest.',
  // all(counterparty.is_new eq false, counterparty.first_seen_days <= 2) -> HOLD MULE, continue
  RECENT_PAYEE: 'If whether this is a transfer to a payee this customer has never paid before is false, and the number of days since the customer first paid this payee is 2 or less, hold it for the analysts as mule activity, and keep checking the rest.',
  // counterparty.mins_since_beneficiary_add < 15 -> HOLD SOCIAL_ENGINEERING_SCAM, continue
  NEW_BENEFICIARY: 'If the number of full minutes since this customer last added this payee as a beneficiary is less than 15, hold it for the analysts as a social engineering scam, and keep checking the rest.',
  // counterparty.confirmed_fraud eq true -> DECLINE MULE, stop
  CONFIRMED_FRAUD: "If the bank's analysts have confirmed this payee as a fraudster, decline it as mule activity, and don't check any further rules.",

  // --- memo and cash-out features ---
  // f.last_out_memo contains_any ["loan", "ঋণ"] -> HOLD MULE, continue
  LAST_OUT_MEMO: 'If the memo of the latest earlier transfer or MFS cash-out from the same account contains any of these, ignoring case: "loan", "ঋণ", hold it for the analysts as mule activity, and keep checking the rest.',
  // f.last_memo in ["URGENT", "urgent"] -> HOLD SES, continue
  LAST_MEMO: 'If the memo of the latest earlier transfer from the same account is one of "URGENT", "urgent", hold it for the analysts as a social engineering scam, and keep checking the rest.',
  // all(event.type eq MFS_CASHOUT, f.agents_90m >= 3) -> HOLD MULE, continue
  AGENTS: "If it's an MFS cash-out, and the number of different agents among the MFS cash-outs of the same account in the 90 minutes before this one (this one also counts if it qualifies) is 3 or more, hold it for the analysts as mule activity, and keep checking the rest.",
  CASH_MAX_45: 'If the largest amount among the earlier MFS cash-outs of the same account in the 45 minutes before this one is 900000000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
  CASHOUTS_10: 'If the number of earlier MFS cash-outs of the same account in the 10 minutes before this one is 200 or more, hold it for the analysts as mule activity, and keep checking the rest.',
  CASH_COUNT_60: 'If the number of earlier MFS cash-outs of the same customer in the 60 minutes before this one is 400 or more, hold it for the analysts as mule activity, and keep checking the rest.',
  // event.memo contains_any ["Bonus", "লটারি", "gift CARD"] -> HOLD SES, stop
  MEMO_SCAM: 'If the memo the customer wrote contains any of these, ignoring case: "Bonus", "লটারি", "gift CARD", hold it for the analysts as a social engineering scam, and don\'t check any further rules.',

  // --- rule engine semantics ---
  BIG_ATO: 'Hold it for the analysts as an account takeover and keep checking the rest when the amount is more than 250000 Taka.',
  HUGE_MULE: 'If the amount is 5000000000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.',
  HUGE_STOP: "If the amount is 9000000000 Taka or more, approve it with no fraud reason, and don't check any further rules.",
  ALWAYS_FREEZE: "If all of an empty list of conditions are met, which is always true, decline it as an account takeover, freeze the account, and don't check any further rules.",
  // counterparty.is_new eq the number 1: never true (booleans are not numbers)
  BOOL_IS_NUMBER: "If whether this is a transfer to a payee the customer has never paid before equals the number 1, decline it as an account takeover, and don't check any further rules.",
  // undefined fact: never true, never computed
  RISK_SCORE: "If the customer's risk score is 80 or more, decline it as an account takeover, freeze the account, and don't check any further rules.",
  // undefined window: never true
  FAILED_50: 'If the customer has failed to log in 3 or more times in the 50 minutes before this event, hold it for the analysts as an account takeover, and keep checking the rest.',
  // event.amount eq the string "7000": never true
  AMOUNT_STRING: 'Hold it for the analysts with no fraud reason and keep checking the rest when the amount is equal to the string "7000".',
  // event.merchant.category not_in []: true on card payments, false where the field is missing
  EMPTY_NOT_IN: "If the merchant's category is none of an empty list of values, which is always true, hold it for the analysts as card testing, and keep checking the rest.",
  // event.counterparty.name is_missing: never true (the name is a required field)
  NAME_MISSING: "Decline it as mule activity and freeze the account if this is a transfer and the payee's name is missing or null. Don't check any further rules.",
  // not(any(segment neq STUDENT, amount < 5000)) -> HOLD MULE: true only for students sending 5000 or more
  NOT_ANY: 'If it is not the case that either the customer\'s segment is something other than "STUDENT" or the amount is less than 5000 Taka, hold it for the analysts as mule activity, and keep checking the rest.',
};

// ---------------------------------------------------------------------------------------------
// Builders.

const pad = (n) => String(n).padStart(2, '0');
// Dhaka time; day 10 or 11 of December 2026.
const at = (h, m, s = 0, day = 10) => `2026-12-${day}T${pad(h)}:${pad(m)}:${pad(s)}+06:00`;

const CUSTOMERS = {
  'C-1': { segment: 'SALARIED', age_band: '26-35', avg_monthly_out: 30000, home_geo: 'Rajshahi', account_age_days: 1460, last_active_days: 1 },
  'C-2': { segment: 'GENERAL', age_band: '60+', avg_monthly_out: 0, home_geo: 'Dhaka', account_age_days: 3650, last_active_days: 400 },
  'C-3': { segment: 'STUDENT', age_band: '18-25', avg_monthly_out: 5000, home_geo: 'Khulna', account_age_days: 200, last_active_days: 0 },
  'C-4': { segment: 'BUSINESS', age_band: '46-59', avg_monthly_out: 900000, home_geo: 'Chattogram', account_age_days: 5000, last_active_days: 2 },
};
const customer = (id) => ({ id, ...CUSTOMERS[id] });
const ACCOUNT_OF = { 'C-1': 'A-1', 'C-2': 'A-2', 'C-3': 'A-3', 'C-4': 'A-4' };

const ACK = { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] };
// A money event that reached the rule engine.
const decided = (decision, reasons, matched, balance, facts = {}, actions = []) => ({
  decision, reason_codes: reasons, matched_rules: matched, actions, balance_after: balance, facts,
});
// Pipeline steps 1-3: no rules ran, so no facts.
const credited = (balance) => ({ decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [], actions: [], balance_after: balance });
const frozen = (balance) => ({ decision: 'DECLINE', reason_codes: ['ACCOUNT_FROZEN'], matched_rules: [], actions: [], balance_after: balance });
const noFunds = (balance) => ({ decision: 'DECLINE', reason_codes: ['INSUFFICIENT_FUNDS'], matched_rules: [], actions: [], balance_after: balance });
const freeze = (account) => [{ type: 'FREEZE', account_id: account }];

const ruleset = (version, rules, def = { decision: 'APPROVE', reason: 'NONE' }) => ({
  version,
  default: def,
  rules: rules.map(([id, priority, text, enabled = true]) => ({ id, priority, enabled, text })),
});

function newNight(file, nightId, sessionId, description) {
  const n = { file, night: nightId, path: 'main', description, waves: [], deliveries: [] };
  const base = (seq, type, ts) => ({ session_id: sessionId, seq, received_at: ts, ts, type });

  const ev = {
    start: (seq, ts, { accounts, rules, capacity = 5, gap = 1500 }) => ({
      ...base(seq, 'SESSION_START', ts),
      config: { night_start: ts, night_end: at(5, 30, 0, 11), hold_capacity_per_hour: capacity, gap_timeout_ms: gap, accounts, rules },
    }),
    end: (seq, ts) => base(seq, 'SESSION_END', ts),
    rules: (seq, ts, rules) => ({ ...base(seq, 'RULES_UPDATE', ts), rules }),
    login: (seq, ts, c, { device = 'D-1', geo = 'Dhaka', success }) => ({ ...base(seq, 'LOGIN', ts), customer: customer(c), device_id: device, geo, success }),
    simSwap: (seq, ts, c) => ({ ...base(seq, 'SIM_SWAP', ts), customer: customer(c) }),
    deviceChange: (seq, ts, c, oldId, newId) => ({ ...base(seq, 'DEVICE_CHANGE', ts), customer: customer(c), old_device_id: oldId, new_device_id: newId }),
    reset: (seq, ts, c, { device = 'D-1', method }) => ({ ...base(seq, 'PASSWORD_RESET', ts), customer: customer(c), device_id: device, method }),
    beneficiary: (seq, ts, c, account, bank = 'Eastern Bank', name = 'Saved Payee') => ({ ...base(seq, 'BENEFICIARY_ADD', ts), customer: customer(c), beneficiary: { account_id: account, bank, name } }),
    verdict: (seq, ts, ref, verdict) => ({ ...base(seq, 'ANALYST_VERDICT', ts), ref_seq: ref, verdict }),
    transfer: (seq, ts, c, amount, { to = 'X-1', bank = 'Other Bank', name = 'Payee', firstSeen = null, rail = 'NPSB', device = 'D-1', geo = 'Dhaka', memo, account } = {}) => {
      const e = {
        ...base(seq, 'TRANSFER', ts), customer: customer(c), account_id: account ?? ACCOUNT_OF[c], rail, device_id: device, geo,
        counterparty: { account_id: to, bank, name, first_seen: firstSeen }, amount,
      };
      if (memo !== undefined) e.memo = memo;
      return e;
    },
    cashout: (seq, ts, c, amount, { agent = 'G-1', geo = 'Dhaka', memo } = {}) => {
      const e = { ...base(seq, 'MFS_CASHOUT', ts), customer: customer(c), account_id: ACCOUNT_OF[c], amount, agent_id: agent, geo };
      if (memo !== undefined) e.memo = memo;
      return e;
    },
    card: (seq, ts, c, amount, { card = 'K-1', merchant = 'M-1', category = 'GROCERY', country = 'BD', mode = 'POS' } = {}) => ({
      ...base(seq, 'CARD_TXN', ts), customer: customer(c), account_id: ACCOUNT_OF[c], amount, card_id: card,
      merchant: { id: merchant, category, country }, entry_mode: mode,
    }),
    bill: (seq, ts, c, amount, biller = 'ELECTRICITY') => ({ ...base(seq, 'BILL_PAY', ts), customer: customer(c), account_id: ACCOUNT_OF[c], amount, biller_category: biller }),
    salary: (seq, ts, c, amount, source = 'Employer Ltd') => ({ ...base(seq, 'SALARY_CREDIT', ts), customer: customer(c), account_id: ACCOUNT_OF[c], amount, source }),
    remit: (seq, ts, c, amount, country = 'AE') => ({ ...base(seq, 'REMITTANCE_IN', ts), customer: customer(c), account_id: ACCOUNT_OF[c], amount, source_country: country }),
  };

  // In order: sent alone, answer awaited before the next delivery.
  const seq = (event, body, { status = 200, note, sleep } = {}) => {
    const d = { event, wave: 'seq', status, body };
    if (sleep) d.sleep_ms = sleep;
    if (note) d.note = note;
    n.deliveries.push(d);
  };
  const raw = (text, body, { status = 400, note } = {}) => {
    const d = { raw: text, wave: 'seq', status, body };
    if (note) d.note = note;
    n.deliveries.push(d);
  };
  // Out of order: every item is sent at once (staggered), in `order` (a list of seqs; a seq that
  // appears twice is a duplicate delivery). Items are listed in seq order, like Night 0.
  const ooo = (items, order, { stagger, sleep } = {}) => {
    const block = n.waves.length;
    const wave = { kind: 'ooo', order };
    if (stagger !== undefined) wave.stagger_ms = stagger;
    n.waves.push(wave);
    items.forEach((it, i) => {
      const d = { event: it.event, wave: 'ooo', block, status: it.status ?? 200, body: it.body };
      if (sleep && i === 0) d.sleep_ms = sleep;
      if (it.note) d.note = it.note;
      n.deliveries.push(d);
    });
  };
  const err = (code) => ({ error: code });
  return { n, ev, seq, raw, ooo, err };
}

const nights = [];
const night = (...args) => {
  const b = newNight(...args);
  nights.push(b.n);
  return b;
};

// =============================================================================================
// 10 Validation: every 400 code, one problem per event; invalid events change nothing and do
// not take their seq's turn.
{
  const { ev, seq, raw, err } = night('10-validation.json', 'T-VALIDATION', 'S-VAL', 'Every request error code. Each invalid event has exactly one problem, changes no state and does not take its seq: the valid event with the same seq that follows must behave as if the invalid ones never came.');
  const accounts = [{ account_id: 'A-1', customer_id: 'C-1', balance: 50000 }, { account_id: 'A-2', customer_id: 'C-2', balance: 1000 }];
  const start = ev.start(1, at(22, 0), { accounts, rules: ruleset('V-1', []) });

  // SESSION_START itself can be invalid.
  const noAccounts = structuredClone(start); delete noAccounts.config.accounts;
  seq(noAccounts, err('MISSING_FIELD'), { status: 400, note: 'config.accounts absent' });
  const capString = structuredClone(start); capString.config.hold_capacity_per_hour = '5';
  seq(capString, err('INVALID_FIELD'), { status: 400, note: 'hold_capacity_per_hour is a string' });
  const noConfig = structuredClone(start); delete noConfig.config;
  seq(noConfig, err('MISSING_FIELD'), { status: 400, note: 'config absent' });
  seq(start, ACK, { note: 'the valid SESSION_START after three invalid ones' });

  // Malformed bodies.
  for (const [text, note] of [['{', 'truncated JSON'], ['', 'empty body'], ['[]', 'an array, not an object'], ['"SESSION_END"', 'a JSON string'], ['42', 'a JSON number'], ['null', 'JSON null'], ['{"seq":2}{"seq":3}', 'two objects'], ['not json at all', 'plain text']]) {
    raw(text, err('MALFORMED_JSON'), { note });
  }

  const good = ev.transfer(2, at(22, 5), 'C-1', 1000, { memo: 'rent' });
  const variant = (note, code, change) => {
    const e = structuredClone(good);
    change(e);
    seq(e, err(code), { status: 400, note });
  };
  // Envelope.
  variant('session_id absent', 'MISSING_FIELD', (e) => { delete e.session_id; });
  variant('seq null', 'MISSING_FIELD', (e) => { e.seq = null; });
  variant('ts absent', 'MISSING_FIELD', (e) => { delete e.ts; });
  variant('type absent', 'MISSING_FIELD', (e) => { delete e.type; });
  variant('type unknown', 'UNKNOWN_TYPE', (e) => { e.type = 'WIRE_TRANSFER'; });
  variant('type in lower case', 'UNKNOWN_TYPE', (e) => { e.type = 'transfer'; });
  variant('seq as a string', 'INVALID_FIELD', (e) => { e.seq = '2'; });
  variant('seq 0', 'INVALID_FIELD', (e) => { e.seq = 0; });
  variant('seq negative', 'INVALID_FIELD', (e) => { e.seq = -2; });
  variant('seq not whole', 'INVALID_FIELD', (e) => { e.seq = 2.5; });
  variant('ts with a space instead of T', 'INVALID_FIELD', (e) => { e.ts = '2026-12-10 22:05:00+06:00'; });
  variant('ts in UTC (Z)', 'INVALID_FIELD', (e) => { e.ts = '2026-12-10T16:05:00Z'; });
  variant('ts with fractional seconds', 'INVALID_FIELD', (e) => { e.ts = '2026-12-10T22:05:00.000+06:00'; });
  variant('ts on 30 February', 'INVALID_FIELD', (e) => { e.ts = '2026-02-30T22:05:00+06:00'; });
  variant('ts at hour 24', 'INVALID_FIELD', (e) => { e.ts = '2026-12-10T24:05:00+06:00'; });
  variant('ts as a number', 'INVALID_FIELD', (e) => { e.ts = 1796904300; });
  variant('received_at malformed', 'INVALID_FIELD', (e) => { e.received_at = 'yesterday'; });
  variant('received_at one second before ts (PS 7.2: never earlier; PROBLEM.md 12.9)', 'INVALID_FIELD', (e) => { e.received_at = '2026-12-10T22:04:59+06:00'; });
  // Money fields.
  variant('amount absent', 'MISSING_FIELD', (e) => { delete e.amount; });
  variant('amount null', 'MISSING_FIELD', (e) => { e.amount = null; });
  variant('amount 0', 'INVALID_FIELD', (e) => { e.amount = 0; });
  variant('amount negative', 'INVALID_FIELD', (e) => { e.amount = -1000; });
  variant('amount not whole', 'INVALID_FIELD', (e) => { e.amount = 1000.5; });
  variant('amount as a string', 'INVALID_FIELD', (e) => { e.amount = '1000'; });
  variant('amount as a boolean', 'INVALID_FIELD', (e) => { e.amount = true; });
  variant('rail unknown', 'INVALID_FIELD', (e) => { e.rail = 'SWIFT'; });
  variant('rail in lower case', 'INVALID_FIELD', (e) => { e.rail = 'npsb'; });
  variant('account_id absent', 'MISSING_FIELD', (e) => { delete e.account_id; });
  variant('device_id absent', 'MISSING_FIELD', (e) => { delete e.device_id; });
  variant('geo null', 'MISSING_FIELD', (e) => { e.geo = null; });
  variant('memo is a number', 'INVALID_FIELD', (e) => { e.memo = 5; });
  variant('counterparty absent', 'MISSING_FIELD', (e) => { delete e.counterparty; });
  variant('counterparty.first_seen key absent (null is allowed, absent is not)', 'MISSING_FIELD', (e) => { delete e.counterparty.first_seen; });
  variant('counterparty.first_seen is not a real date', 'INVALID_FIELD', (e) => { e.counterparty.first_seen = '2026-13-01'; });
  variant('counterparty.account_id absent', 'MISSING_FIELD', (e) => { delete e.counterparty.account_id; });
  // Customer block.
  variant('customer absent', 'MISSING_FIELD', (e) => { delete e.customer; });
  variant('customer.segment unknown', 'INVALID_FIELD', (e) => { e.customer.segment = 'VIP'; });
  variant('customer.age_band unknown', 'INVALID_FIELD', (e) => { e.customer.age_band = '30-40'; });
  variant('customer.avg_monthly_out as a string', 'INVALID_FIELD', (e) => { e.customer.avg_monthly_out = '30000'; });
  variant('customer.home_geo absent', 'MISSING_FIELD', (e) => { delete e.customer.home_geo; });
  // Session and accounts.
  variant('session never started', 'UNKNOWN_SESSION', (e) => { e.session_id = 'S-VAL-GHOST'; });
  variant('account not in config.accounts', 'UNKNOWN_ACCOUNT', (e) => { e.account_id = 'A-999'; });
  variant('INTERNAL transfer to an account not in config.accounts', 'UNKNOWN_ACCOUNT', (e) => { e.rail = 'INTERNAL'; e.counterparty.account_id = 'A-777'; });

  seq(good, decided('APPROVE', ['NONE'], [], 49000), { note: 'the valid seq 2 after all the invalid ones: nothing they carried was applied' });

  // Other event types, each with one problem, then valid.
  const login = ev.login(3, at(22, 6), 'C-1', { success: false });
  seq({ ...login, success: 'false' }, err('INVALID_FIELD'), { status: 400, note: 'success as a string' });
  seq({ ...login, success: null }, err('MISSING_FIELD'), { status: 400, note: 'success null' });
  seq(login, ACK);
  const card = ev.card(4, at(22, 7), 'C-1', 500);
  seq({ ...card, entry_mode: 'CHIP' }, err('INVALID_FIELD'), { status: 400, note: 'entry_mode unknown' });
  seq({ ...card, merchant: { id: 'M-1', category: 'GROCERY' } }, err('MISSING_FIELD'), { status: 400, note: 'merchant.country absent' });
  seq(card, decided('APPROVE', ['NONE'], [], 48500));
  const verdict = ev.verdict(5, at(22, 8), 2, 'LEGIT');
  seq({ ...verdict, verdict: 'MAYBE' }, err('INVALID_FIELD'), { status: 400, note: 'verdict unknown' });
  seq({ ...verdict, ref_seq: '2' }, err('INVALID_FIELD'), { status: 400, note: 'ref_seq as a string' });
  seq(verdict, ACK);
  const bill = ev.bill(6, at(22, 9), 'C-2', 1000);
  seq({ ...bill, account_id: 'A-3' }, err('UNKNOWN_ACCOUNT'), { status: 400, note: 'bill from an account that is not in the night' });
  seq({ ...bill, biller_category: null }, err('MISSING_FIELD'), { status: 400 });
  seq({ ...bill, foo: 'bar', customer: { ...bill.customer, loyalty_tier: 'gold' } }, decided('APPROVE', ['NONE'], [], 0), { note: 'fields not in the documents are ignored: still a valid event; uses the whole balance (equal is enough)' });
  const memoNull = ev.transfer(7, at(22, 10), 'C-1', 500, { memo: null });
  seq(memoNull, decided('APPROVE', ['NONE'], [], 48000), { note: 'memo null is allowed' });
  const unicodeMemo = ev.transfer(8, at(22, 11), 'C-1', 500, { memo: 'ভাড়া 💸 "quoted" \\ back\nslash' });
  seq(unicodeMemo, decided('APPROVE', ['NONE'], [], 47500), { note: 'Bangla, emoji, quotes, backslash and newline in a memo are data' });
  const rulesBad = ev.rules(9, at(22, 12), ruleset('V-2', []));
  seq({ ...rulesBad, rules: null }, err('MISSING_FIELD'), { status: 400, note: 'RULES_UPDATE without rules' });
  seq(rulesBad, ACK);
  seq(ev.end(10, at(22, 13)), ACK);
}

// =============================================================================================
// 20 Ordering: out-of-order waves, lost events, gap timeout, late copies.
{
  const { ev, seq, ooo, err } = night('20-ordering.json', 'T-ORDERING', 'S-ORD', 'Out-of-order waves are put back in seq order; a lost seq is given up after gap_timeout_ms (1500); a late copy of a given-up seq gets 409 STALE_SEQ and has no effect.');
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 10000 }], rules: ruleset('O-1', []) }), ACK);
  // Funds decide which of the shuffled bills pass, so only seq order gives these answers.
  ooo([
    { event: ev.bill(2, at(22, 1), 'C-1', 4000), body: decided('APPROVE', ['NONE'], [], 6000) },
    { event: ev.bill(3, at(22, 2), 'C-1', 4000), body: decided('APPROVE', ['NONE'], [], 2000) },
    { event: ev.bill(4, at(22, 3), 'C-1', 4000), body: decided('DECLINE', ['INSUFFICIENT_FUNDS'], [], 2000), note: 'seq 4 is checked after 2 and 3, whatever the arrival order' },
    { event: ev.salary(5, at(22, 4), 'C-1', 1000), body: credited(3000) },
  ], [5, 3, 4, 2]);
  seq(ev.transfer(6, at(22, 5), 'C-1', 3000), decided('APPROVE', ['NONE'], [], 0));
  // seq 7 is lost: 8 and 9 wait 1500 ms for it, then the night moves on without it.
  ooo([
    { event: ev.remit(8, at(22, 7), 'C-1', 500), body: credited(500), note: 'processed after seq 7 is given up' },
    { event: ev.bill(9, at(22, 8), 'C-1', 500), body: decided('APPROVE', ['NONE'], [], 0) },
  ], [9, 8]);
  seq(ev.salary(7, at(22, 6), 'C-1', 5000), err('STALE_SEQ'), { status: 409, sleep: 5000, note: 'late copy of the given-up seq 7, more than 4 s later' });
  seq(ev.bill(10, at(22, 9), 'C-1', 100), noFunds(0), { note: 'the stale salary was not credited' });
  // Two seqs lost in a row; one event waits for both.
  seq(ev.bill(13, at(22, 12), 'C-1', 1), noFunds(0), { note: 'seqs 11 and 12 never arrive: given up together after the gap timeout' });
  seq(ev.salary(11, at(22, 10), 'C-1', 9999), err('STALE_SEQ'), { status: 409, sleep: 4500 });
  seq(ev.salary(12, at(22, 11), 'C-1', 9999), err('STALE_SEQ'), { status: 409 });
  // A verdict about a given-up event has no effect.
  seq(ev.verdict(14, at(22, 13), 7, 'FRAUD'), ACK, { note: 'about seq 7, which was given up' });
  seq(ev.bill(15, at(22, 14), 'C-1', 1), noFunds(0));
  // Every item of a wave arrives in reverse.
  ooo([
    { event: ev.salary(16, at(22, 15), 'C-1', 100), body: credited(100) },
    { event: ev.bill(17, at(22, 16), 'C-1', 60), body: decided('APPROVE', ['NONE'], [], 40) },
    { event: ev.bill(18, at(22, 17), 'C-1', 60), body: noFunds(40) },
    { event: ev.salary(19, at(22, 18), 'C-1', 20), body: credited(60) },
    { event: ev.bill(20, at(22, 19), 'C-1', 60), body: decided('APPROVE', ['NONE'], [], 0) },
  ], [20, 19, 18, 17, 16]);
  seq(ev.end(21, at(22, 20)), ACK);
}

// =============================================================================================
// 21 Ordering with rules: the ruleset in force is the latest RULES_UPDATE before the event in seq
// order, not in arrival order; a lost RULES_UPDATE leaves the previous ruleset in force.
{
  const { ev, seq, ooo, err } = night('21-ordering-rules.json', 'T-ORDER-RULES', 'S-ORDR', 'A RULES_UPDATE that arrives after a later money event still applies to it; a lost RULES_UPDATE never applies.');
  const holdBanks = ruleset('OR-1', [['R-BANK', 10, TEXT.BANK_HOLD]]);
  const none = ruleset('OR-2', []);
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }], rules: holdBanks }), ACK);
  seq(ev.transfer(2, at(22, 1), 'C-1', 1000, { bank: 'Eastern Bank', to: 'X-EB' }), decided('HOLD', ['MULE_ACTIVITY'], ['R-BANK'], 99000), { note: 'OR-1 holds payments to Eastern Bank' });
  ooo([
    { event: ev.rules(3, at(22, 2), none), body: ACK },
    { event: ev.transfer(4, at(22, 3), 'C-1', 1000, { bank: 'Eastern Bank', to: 'X-EB' }), body: decided('APPROVE', ['NONE'], [], 98000), note: 'arrives before seq 3 but is evaluated under OR-2' },
  ], [4, 3]);
  // seq 5 (OR-3 holding Eastern Bank again) is lost.
  seq(ev.transfer(6, at(22, 5), 'C-1', 1000, { bank: 'Eastern Bank', to: 'X-EB' }), decided('APPROVE', ['NONE'], [], 97000), { note: 'waits for seq 5, gives it up, stays under OR-2' });
  seq(ev.rules(5, at(22, 4), ruleset('OR-3', [['R-BANK', 10, TEXT.BANK_HOLD]])), err('STALE_SEQ'), { status: 409, sleep: 4500, note: 'the lost ruleset arrives too late' });
  seq(ev.transfer(7, at(22, 6), 'C-1', 1000, { bank: 'Eastern Bank', to: 'X-EB' }), decided('APPROVE', ['NONE'], [], 96000), { note: 'the stale ruleset was never applied' });
  seq(ev.end(8, at(22, 7)), ACK);
}

// =============================================================================================
// 30 Idempotency: duplicates get exactly the first answer; a changed payload is refused.
{
  const { ev, seq, ooo, err } = night('30-idempotency.json', 'T-IDEMPOTENCY', 'S-IDEM', 'Duplicates (same seq, same payload) get exactly the first answer, even after the rules change; a different payload under a used seq is 409 PAYLOAD_MISMATCH; duplicates never apply money twice.');
  const start = ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 10000 }], rules: ruleset('I-1', [['R-BANK', 10, TEXT.BANK_HOLD]]) });
  seq(start, ACK);
  const t2 = ev.transfer(2, at(22, 1), 'C-1', 3000, { bank: 'Eastern Bank', to: 'X-EB' });
  const held = decided('HOLD', ['MULE_ACTIVITY'], ['R-BANK'], 7000);
  seq(t2, held);
  seq(t2, held, { note: 'duplicate' });
  seq({ ...t2, amount: 3001 }, err('PAYLOAD_MISMATCH'), { status: 409, note: 'same seq, different amount' });
  seq({ ...t2, counterparty: { ...t2.counterparty, name: 'Someone else' } }, err('PAYLOAD_MISMATCH'), { status: 409, note: 'same seq, different nested field' });
  const reordered = Object.fromEntries(Object.entries(t2).reverse());
  seq(reordered, held, { note: 'same payload with the keys in another order is still the same payload' });
  seq({ ...t2, received_at: at(22, 1, 7) }, held, { note: 'a re-delivery with another received_at is still a duplicate (PROBLEM.md 12.3)' });
  seq(ev.rules(3, at(22, 2), ruleset('I-2', [])), ACK);
  seq(t2, held, { note: 'duplicate after the rules changed: still the first answer' });
  seq(ev.transfer(4, at(22, 3), 'C-1', 3000, { bank: 'Eastern Bank', to: 'X-EB' }), decided('APPROVE', ['NONE'], [], 4000), { note: 'a new seq uses the new rules' });
  const v5 = ev.verdict(5, at(22, 4), 2, 'FRAUD');
  seq(v5, ACK, { note: 'releases the 3000 held at seq 2' });
  seq(v5, ACK, { note: 'duplicate verdict: must not release again' });
  seq(ev.bill(6, at(22, 5), 'C-1', 7000), decided('APPROVE', ['NONE'], [], 0), { note: 'balance was exactly 7000: one release, not two' });
  seq(start, ACK, { note: 'duplicate SESSION_START late in the night: same ACK, and the night is not reset' });
  seq(ev.bill(7, at(22, 6), 'C-1', 1), noFunds(0), { note: 'balance still 0 after the duplicate SESSION_START' });
  // Duplicates inside one wave, while an earlier seq is still missing.
  ooo([
    { event: ev.salary(8, at(22, 7), 'C-1', 500), body: credited(500) },
    { event: ev.bill(9, at(22, 8), 'C-1', 200), body: decided('APPROVE', ['NONE'], [], 300), note: 'sent twice before seq 8: both copies get this answer' },
  ], [9, 9, 8]);
  const stale = ev.bill(1, at(22, 0), 'C-1', 5);
  seq(stale, err('PAYLOAD_MISMATCH'), { status: 409, note: 'seq 1 is taken by SESSION_START' });
  const end = ev.end(10, at(22, 9));
  seq(end, ACK);
  seq(end, ACK, { note: 'duplicate SESSION_END' });
}

// =============================================================================================
// 40 Ledger: holds, verdicts, INTERNAL transfers, exact balances.
{
  const { ev, seq } = night('40-ledger.json', 'T-LEDGER', 'S-LEDG', 'Available balance = opening - approved debits - open holds + credits. INTERNAL transfers credit the payee at once when approved, only on LEGIT when held. Verdicts act once, only on open holds.');
  const accounts = [
    { account_id: 'A-1', customer_id: 'C-1', balance: 100000 },
    { account_id: 'A-2', customer_id: 'C-2', balance: 0 },
    { account_id: 'A-3', customer_id: 'C-3', balance: 5000 },
  ];
  seq(ev.start(1, at(22, 0), { accounts, rules: ruleset('L-1', [['R-INT', 10, TEXT.INTERNAL_HOLD]]) }), ACK);
  const internal = (s, ts, amount, to) => ev.transfer(s, ts, 'C-1', amount, { rail: 'INTERNAL', to, bank: 'Byte City Bank', firstSeen: '2026-01-01' });
  seq(internal(2, at(22, 1), 10000, 'A-2'), decided('APPROVE', ['NONE'], [], 90000), { note: 'INTERNAL below 20000: approved, A-2 credited at once' });
  seq(ev.bill(3, at(22, 2), 'C-2', 10000), decided('APPROVE', ['NONE'], [], 0), { note: 'A-2 can spend the 10000 it just received' });
  seq(internal(4, at(22, 3), 30000, 'A-2'), decided('HOLD', ['MULE_ACTIVITY'], ['R-INT'], 60000), { note: 'held: A-1 reserves 30000, A-2 gets nothing yet' });
  seq(ev.bill(5, at(22, 4), 'C-2', 1), noFunds(0), { note: 'a held INTERNAL transfer does not credit the payee' });
  seq(ev.verdict(6, at(22, 5), 4, 'LEGIT'), ACK, { note: 'LEGIT: the reservation becomes a debit, A-2 is credited 30000' });
  seq(ev.bill(7, at(22, 6), 'C-2', 30000), decided('APPROVE', ['NONE'], [], 0), { note: 'A-2 received exactly 30000' });
  seq(ev.verdict(8, at(22, 7), 4, 'FRAUD'), ACK, { note: 'seq 4 is already resolved: no effect' });
  seq(internal(9, at(22, 8), 40000, 'A-3'), decided('HOLD', ['MULE_ACTIVITY'], ['R-INT'], 20000));
  seq(ev.verdict(10, at(22, 9), 9, 'FRAUD'), ACK, { note: 'FRAUD: 40000 back to A-1, A-3 gets nothing' });
  seq(ev.bill(11, at(22, 10), 'C-3', 5000), decided('APPROVE', ['NONE'], [], 0), { note: 'A-3 still has only its opening 5000' });
  seq(ev.bill(12, at(22, 11), 'C-1', 60000), decided('APPROVE', ['NONE'], [], 0), { note: 'A-1 = 100000 - 10000 - 30000 (captured) = 60000; spending all of it is allowed' });
  seq(ev.salary(13, at(22, 12), 'C-1', 1000), credited(1000));
  seq(ev.bill(14, at(22, 13), 'C-1', 1001), noFunds(1000));
  seq(ev.remit(15, at(22, 14), 'C-3', 250), credited(250));
  seq(ev.verdict(16, at(22, 15), 13, 'LEGIT'), ACK, { note: 'about a salary credit: no money effect' });
  seq(ev.verdict(17, at(22, 16), 99, 'FRAUD'), ACK, { note: 'about a future seq: no effect' });
  seq(ev.verdict(18, at(22, 17), 14, 'FRAUD'), ACK, { note: 'about a declined bill: no effect' });
  seq(ev.verdict(19, at(22, 18), 3, 'FRAUD'), ACK, { note: 'about an approved bill: no effect' });
  seq(ev.bill(20, at(22, 19), 'C-1', 1000), decided('APPROVE', ['NONE'], [], 0), { note: 'none of the verdicts moved money' });
  seq(ev.bill(21, at(22, 20), 'C-3', 250), decided('APPROVE', ['NONE'], [], 0));
  seq(ev.end(22, at(22, 21)), ACK);
}

// =============================================================================================
// 41 Hold capacity per Dhaka clock hour.
{
  const { ev, seq } = night('41-hold-capacity.json', 'T-CAPACITY', 'S-CAP', 'hold_capacity_per_hour = 2, counted per Dhaka clock hour of ts. A HOLD over capacity becomes APPROVE with HOLD_CAPACITY_EXCEEDED and keeps matched_rules; resolving a hold does not give capacity back.');
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }], rules: ruleset('H-1', [['R-BANK', 10, TEXT.BANK_HOLD]]), capacity: 2 }), ACK);
  const t = (s, ts) => ev.transfer(s, ts, 'C-1', 1000, { bank: 'City Bank', to: 'X-CB' });
  seq(t(2, at(22, 5)), decided('HOLD', ['MULE_ACTIVITY'], ['R-BANK'], 99000), { note: 'hold 1 of 2 in hour 22' });
  seq(t(3, at(22, 10)), decided('HOLD', ['MULE_ACTIVITY'], ['R-BANK'], 98000), { note: 'hold 2 of 2 in hour 22' });
  seq(t(4, at(22, 20)), decided('APPROVE', ['HOLD_CAPACITY_EXCEEDED'], ['R-BANK'], 97000), { note: 'capacity used: approved and debited' });
  seq(ev.verdict(5, at(22, 30), 2, 'FRAUD'), ACK, { note: 'releases 1000, but capacity does not come back' });
  seq(t(6, at(22, 59, 59)), decided('APPROVE', ['HOLD_CAPACITY_EXCEEDED'], ['R-BANK'], 97000), { note: 'still hour 22: 98000 - 1000' });
  seq(t(7, at(23, 0, 0)), decided('HOLD', ['MULE_ACTIVITY'], ['R-BANK'], 96000), { note: 'new clock hour 23' });
  seq(ev.verdict(8, at(23, 1), 4, 'LEGIT'), ACK, { note: 'seq 4 was approved, not held: no money effect' });
  seq(t(9, at(23, 30)), decided('HOLD', ['MULE_ACTIVITY'], ['R-BANK'], 95000));
  seq(t(10, at(23, 45)), decided('APPROVE', ['HOLD_CAPACITY_EXCEEDED'], ['R-BANK'], 94000));
  seq(ev.bill(11, at(23, 50), 'C-1', 1), decided('APPROVE', ['NONE'], [], 93999), { note: 'a decline or approve never uses capacity' });
  seq(t(12, at(0, 10, 0, 11)), decided('HOLD', ['MULE_ACTIVITY'], ['R-BANK'], 92999), { note: 'after midnight: hour 0 of 11 December' });
  seq(ev.end(13, at(0, 20, 0, 11)), ACK);
}

// =============================================================================================
// 42 Hold capacity 0.
{
  const { ev, seq } = night('42-hold-capacity-zero.json', 'T-CAPACITY-0', 'S-CAP0', 'With hold_capacity_per_hour = 0 every HOLD becomes APPROVE with HOLD_CAPACITY_EXCEEDED, and the money is debited, not reserved.');
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 5000 }], rules: ruleset('Z-1', [['R-BANK', 10, TEXT.BANK_HOLD]]), capacity: 0 }), ACK);
  seq(ev.transfer(2, at(22, 1), 'C-1', 2000, { bank: 'bKash', to: 'X-BK' }), decided('APPROVE', ['HOLD_CAPACITY_EXCEEDED'], ['R-BANK'], 3000));
  seq(ev.verdict(3, at(22, 2), 2, 'FRAUD'), ACK, { note: 'seq 2 is not a hold: nothing is released' });
  seq(ev.bill(4, at(22, 3), 'C-1', 3000), decided('APPROVE', ['NONE'], [], 0));
  seq(ev.end(5, at(22, 4)), ACK);
}

// =============================================================================================
// 50 Freeze.
{
  const { ev, seq } = night('50-freeze.json', 'T-FREEZE', 'S-FRZ', 'A matched DECLINE rule with freeze freezes the account for the rest of the night: every later money-out is declined at step 2 (ACCOUNT_FROZEN), money in is still credited, other accounts are not affected.');
  const accounts = [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }, { account_id: 'A-2', customer_id: 'C-2', balance: 20000 }];
  seq(ev.start(1, at(22, 0), { accounts, rules: ruleset('F-1', [['R-ATO-02', 10, TEXT.ATO02]]) }), ACK);
  seq(ev.simSwap(2, at(22, 0, 30), 'C-1'), ACK);
  seq(ev.transfer(3, at(22, 10, 30), 'C-1', 60000, { to: 'X-NEW' }), decided('DECLINE', ['ACCOUNT_TAKEOVER'], ['R-ATO-02'], 100000,
    { 'f.mins_since_sim_swap': 10, 'counterparty.is_new': true, 'f.out_count_10m': 0 }, freeze('A-1')), { note: 'SIM swap 10 min ago, new payee, 60000 >= 50000: decline and freeze' });
  seq(ev.bill(4, at(22, 11), 'C-1', 10), frozen(100000));
  seq(ev.salary(5, at(22, 12), 'C-1', 500), credited(100500), { note: 'money in is credited even into a frozen account' });
  seq(ev.card(6, at(22, 13), 'C-1', 5), frozen(100500));
  seq(ev.cashout(7, at(22, 14), 'C-1', 5), frozen(100500));
  seq(ev.transfer(8, at(22, 15), 'C-1', 5, { firstSeen: '2025-01-01' }), frozen(100500), { note: 'even a tiny transfer to a known payee' });
  seq(ev.rules(9, at(22, 16), ruleset('F-2', [])), ACK);
  seq(ev.bill(10, at(22, 17), 'C-1', 10), frozen(100500), { note: 'a new ruleset does not lift a freeze' });
  seq(ev.transfer(11, at(22, 18), 'C-2', 1000, { rail: 'INTERNAL', to: 'A-1', bank: 'Byte City Bank', firstSeen: '2026-01-01' }), decided('APPROVE', ['NONE'], [], 19000), { note: 'A-2 is not frozen; an approved INTERNAL transfer into frozen A-1 is credited' });
  seq(ev.remit(12, at(22, 19), 'C-1', 1), credited(101501), { note: '100500 + 1000 (internal) + 1' });
  seq(ev.verdict(13, at(22, 20), 3, 'LEGIT'), ACK, { note: 'a verdict cannot unfreeze' });
  seq(ev.bill(14, at(22, 21), 'C-1', 1), frozen(101501));
  seq(ev.end(15, at(22, 22)), ACK);
}

// =============================================================================================
// 51 Decline without freeze, missing facts on operators, empty lists.
{
  const { ev, seq } = night('51-decline-no-freeze.json', 'T-DECLINE', 'S-DEC', 'A DECLINE rule without freeze never freezes. A fact that does not apply to the event (merchant country on a bill) makes not_in false. "none of an empty list" is true when the field is present and false when it is missing.');
  const rules = ruleset('D-1', [['R-FOREIGN', 10, TEXT.FOREIGN], ['R-NAME', 30, TEXT.NAME_MISSING]]);
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 10000 }], rules }), ACK);
  seq(ev.card(2, at(22, 1), 'C-1', 1000, { country: 'US' }), decided('DECLINE', ['CARD_TESTING'], ['R-FOREIGN'], 10000), { note: 'foreign merchant: declined, no freeze' });
  seq(ev.bill(3, at(22, 2), 'C-1', 1000), decided('APPROVE', ['NONE'], [], 9000), { note: 'merchant country is missing on a bill: not_in ["BD"] is false; the account was not frozen' });
  seq(ev.transfer(4, at(22, 3), 'C-1', 1000), decided('APPROVE', ['NONE'], [], 8000), { note: 'payee name is present: is_missing is false' });
  seq(ev.rules(5, at(22, 4), ruleset('D-2', [['R-EMPTY', 10, TEXT.EMPTY_NOT_IN]])), ACK);
  seq(ev.card(6, at(22, 5), 'C-1', 1000), decided('HOLD', ['CARD_TESTING'], ['R-EMPTY'], 7000), { note: 'merchant category present: none of [] is true' });
  seq(ev.bill(7, at(22, 6), 'C-1', 1000), decided('APPROVE', ['NONE'], [], 6000), { note: 'merchant category missing: none of [] is false' });
  seq(ev.end(8, at(22, 7)), ACK);
}

// =============================================================================================
// 60 Features over outgoing payments of one account, at exact window edges.
{
  const { ev, seq } = night('60-features-outgoing.json', 'T-FEAT-OUT', 'S-FOUT', 'Counts, sums, max and "minutes since" over outgoing payments (transfers, MFS cash-outs, card payments, bill payments) of the same account. Windows are [t-W, t], both ends included; events exactly W minutes earlier count. No rule ever matches: only the facts are graded.');
  const rules = ruleset('FO-1', [
    ['R-OC10', 10, TEXT.OUT_COUNT_10], ['R-OC30', 20, TEXT.OUT_COUNT_30], ['R-OC60', 30, TEXT.OUT_CNT_60],
    ['R-OS15', 40, TEXT.OUT_SUM_15], ['R-OS30', 50, TEXT.OUT_SUM_30], ['R-OS30I', 60, TEXT.OUT_SUM_30_INC], ['R-OS90', 70, TEXT.OUT_SUM_90],
    ['R-MSO', 80, TEXT.MINS_SINCE_OUT], ['R-TRMAX', 90, TEXT.TR_MAX_60], ['R-NEWSUM', 100, TEXT.OUT_NEW_SUM_90],
    ['R-BAL', 110, TEXT.BALANCE], ['R-PCT', 120, TEXT.PCT], ['R-HOUR', 130, TEXT.HOUR],
  ]);
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 1000000 }], rules }), ACK);
  const facts = (oc10, oc30, oc60, s15, s30, s30i, s90, mso, trmax, newsum, bal, pct, hour) => ({
    'f.out_count_10m': oc10, 'f.out_count_30m': oc30, 'f.out_cnt_60m': oc60,
    'f.out_sum_15m': s15, 'f.out_sum_30m': s30, 'f.out_sum_30m_inc': s30i, 'f.out_sum_90m': s90,
    'f.mins_since_out': mso, 'f.tr_max_60m': trmax, 'f.out_new_sum_90m': newsum,
    'account.balance': bal, 'txn.amount_pct_of_monthly_avg': pct, 'txn.hour': hour,
  });
  const ok = (bal, f) => decided('APPROVE', ['NONE'], [], bal, f);
  seq(ev.bill(2, at(22, 1), 'C-1', 1000), ok(999000, facts(0, 0, 0, 0, 0, 1000, 0, null, null, 0, 1000000, 3, 22)),
    { note: 'nothing earlier; out_sum_30m_inc counts this bill; pct = floor(1000*100/30000) = 3' });
  seq(ev.card(3, at(22, 5), 'C-1', 2000), ok(997000, facts(1, 1, 1, 1000, 1000, 3000, 1000, 4, null, 0, 999000, 6, 22)),
    { note: 'one earlier bill at 22:01, 4 minutes ago; pct = floor(6.66) = 6' });
  seq(ev.cashout(4, at(22, 11), 'C-1', 3000, { memo: 'loan pls' }), ok(994000, facts(2, 2, 2, 3000, 3000, 6000, 3000, 6, null, 0, 997000, 10, 22)),
    { note: '10-minute window [22:01, 22:11] includes the bill at exactly 22:01' });
  seq(ev.transfer(5, at(22, 11, 30), 'C-1', 4000, { to: 'X-1' }), ok(990000, facts(2, 3, 3, 6000, 6000, 10000, 6000, 0, null, 0, 994000, 13, 22)),
    { note: '[22:01:30, 22:11:30] excludes the 22:01:00 bill; 30 s since the cash-out rounds down to 0' });
  seq(ev.login(6, at(22, 12), 'C-1', { success: true }), ACK, { note: 'a login is not an outgoing payment' });
  seq(ev.salary(7, at(22, 15), 'C-1', 500), credited(990500), { note: 'money in is not an outgoing payment' });
  seq(ev.transfer(8, at(22, 21), 'C-1', 5000, { to: 'X-K', firstSeen: '2026-12-01', memo: 'URGENT' }), ok(985500, facts(2, 4, 4, 7000, 10000, 15000, 10000, 9, 4000, 4000, 990500, 16, 22)),
    { note: '10m [22:11, 22:21]: cash-out at 22:11:00 (edge) and transfer; 15m [22:06, 22:21]: 3000 + 4000; tr_max and out_new_sum see the new-payee transfer of 4000' });
  seq(ev.bill(9, at(22, 31), 'C-1', 100), ok(985400, facts(1, 5, 5, 5000, 15000, 15100, 15000, 10, 5000, 4000, 985500, 0, 22)),
    { note: '30m [22:01, 22:31] includes the 22:01 bill at the edge; the known-payee 5000 is not in out_new_sum_90m' });
  seq(ev.transfer(10, at(23, 1), 'C-1', 6000, { to: 'X-2' }), ok(979400, facts(0, 1, 6, 0, 100, 6100, 15100, 30, 5000, 4000, 985400, 20, 23)),
    { note: '60m [22:01, 23:01]: all six earlier payments, the first one at the edge; this transfer is not counted in its own out_new_sum_90m' });
  seq(ev.card(11, at(23, 31), 'C-1', 7000), ok(972400, facts(0, 1, 2, 0, 6000, 13000, 21100, 30, 6000, 10000, 979400, 23, 23)),
    { note: '90m [22:01, 23:31]: every payment of the night (21100); out_new_sum_90m = 4000 + 6000' });
  seq(ev.end(12, at(23, 40)), ACK);
}

// =============================================================================================
// 61 Features about the customer and devices: failed logins, devices, SIM swap, resets.
{
  const { ev, seq } = night('61-features-identity.json', 'T-FEAT-ID', 'S-FID', 'Login, device, SIM swap, password reset and device change features, keyed by customer or device. A feature whose key the event does not have (device on an MFS cash-out) is missing. A stop rule ends evaluation, but facts still cover every enabled rule.');
  const accounts = [{ account_id: 'A-1', customer_id: 'C-1', balance: 500000 }, { account_id: 'A-2', customer_id: 'C-2', balance: 10000 }];
  const rules = ruleset('FI-1', [
    ['R-ATO-03', 5, TEXT.ATO03],
    ['R-F20', 10, TEXT.FAILED_20], ['R-F30', 11, TEXT.FAILED_30], ['R-F60', 12, TEXT.FAILED_60], ['R-F25', 13, TEXT.FAILED_25],
    ['R-MSF', 14, TEXT.MINS_SINCE_FAIL], ['R-DORMANT', 20, TEXT.DORMANT], ['R-DEVICES', 30, TEXT.DEVICES], ['R-DEVRISK', 40, TEXT.DEVICE_RISK],
    ['R-RESET', 50, TEXT.RESET], ['R-COMBO', 60, TEXT.TAKEOVER_COMBO], ['R-BILLS', 70, TEXT.BILLS_CUST],
  ]);
  seq(ev.start(1, at(22, 0), { accounts, rules }), ACK);
  seq(ev.login(2, at(22, 1), 'C-1', { device: 'D-1', success: false }), ACK);
  seq(ev.login(3, at(22, 5), 'C-1', { device: 'D-1', success: false }), ACK);
  seq(ev.login(4, at(22, 10), 'C-1', { device: 'D-2', success: true }), ACK);
  seq(ev.reset(5, at(22, 12), 'C-1', { device: 'D-2', method: 'SMS_OTP' }), ACK);
  seq(ev.simSwap(6, at(22, 15), 'C-1'), ACK);
  seq(ev.deviceChange(7, at(22, 20), 'C-1', 'D-1', 'D-3'), ACK);
  seq(ev.login(8, at(22, 21), 'C-2', { device: 'D-3', success: false }), ACK);
  const F = (o) => ({
    'f.failed_logins_45m': o.f45, 'f.mins_since_sim_swap': o.sim,
    'f.failed_logins_20m': o.f20, 'f.failed_logins_30m': o.f30, 'f.failed_logins_60m': o.f60, 'f.failed_25m': o.f25,
    'f.mins_since_fail': o.msf, 'txn.amount_pct_of_monthly_avg': o.pct, 'f.mins_since_login': o.msl,
    'f.devices_60m': o.dev, 'f.dev_fail_30m': o.dfail, 'f.dev_people_60m': o.dpeople, 'f.dev_big_60m': o.dbig,
    'f.last_reset_method': o.method, 'f.mins_since_reset': o.reset, 'counterparty.confirmed_fraud': o.fraud,
    'f.mins_since_device_change': o.dc, 'counterparty.mins_since_beneficiary_add': o.benef,
    'f.bills_20m': o.bills, 'f.cust_amt_60m': o.custamt,
  });
  seq(ev.transfer(9, at(22, 25), 'C-1', 12000, { device: 'D-3', to: 'X-1' }),
    decided('HOLD', ['ACCOUNT_TAKEOVER'], ['R-ATO-03'], 488000, F({
      f45: 2, sim: 10, f20: 1, f30: 2, f60: 2, f25: 2, msf: 20, pct: 40, msl: 15, dev: 2, dfail: 1, dpeople: 1, dbig: 0,
      method: 'SMS_OTP', reset: 13, fraud: false, dc: 5, benef: null, bills: 0, custamt: 0,
    })),
    { note: 'failed logins at 22:01 and 22:05; 20m [22:05, 22:25] keeps only the edge one. D-3 saw one failed login (C-2). C-1 logins used D-1 and D-2. R-ATO-03 matches (2 failures, SIM 10 min ago). R-COMBO does not: C-1 is SALARIED.' });
  seq(ev.reset(10, at(22, 26), 'C-1', { device: 'D-3', method: 'CALL_CENTER' }), ACK);
  seq(ev.login(11, at(22, 30), 'C-1', { device: 'D-3', success: false }), ACK);
  seq(ev.transfer(12, at(22, 46), 'C-2', 3000, { device: 'D-3', to: 'X-2' }),
    decided('HOLD', ['DORMANT_REACTIVATION'], ['R-DORMANT'], 7000, F({
      f45: 1, sim: null, f20: 0, f30: 1, f60: 1, f25: 1, msf: 25, pct: 300000, msl: null, dev: 1, dfail: 2, dpeople: 2, dbig: 1,
      method: null, reset: null, fraud: false, dc: null, benef: null, bills: 0, custamt: 0,
    })),
    { note: 'C-2: avg_monthly_out 0 so pct = floor(3000*100/max(1,0)) = 300000; last active 400 days: R-DORMANT matches and stops. C-2 failed at 22:21 = edge of the 25m window. D-3: failed logins of C-2 (22:21) and C-1 (22:30); people C-2 and C-1; one big transfer (12000).' });
  seq(ev.cashout(13, at(23, 5), 'C-1', 2000, { agent: 'G-1' }),
    decided('APPROVE', ['NONE'], [], 486000, F({
      f45: 1, sim: 50, f20: 0, f30: 0, f60: 2, f25: 0, msf: 35, pct: 6, msl: 55, dev: 3, dfail: null, dpeople: null, dbig: null,
      method: 'CALL_CENTER', reset: 39, fraud: null, dc: 45, benef: null, bills: 0, custamt: 12000,
    })),
    { note: 'an MFS cash-out has no device_id: every device feature is missing (null). confirmed_fraud and mins_since_beneficiary_add apply to transfers only. 60m [22:05, 23:05]: failures at 22:05 (edge) and 22:30; devices D-1 (22:05), D-2, D-3. cust_amt_60m sums the 12000 transfer.' });
  seq(ev.transfer(14, at(23, 40), 'C-1', 1000, { device: 'D-1', to: 'X-3', firstSeen: '2026-11-01' }),
    decided('APPROVE', ['NONE'], [], 485000, F({
      f45: 0, sim: 85, f20: 0, f30: 0, f60: 0, f25: 0, msf: 70, pct: 3, msl: 90, dev: 0, dfail: 0, dpeople: 0, dbig: 0,
      method: 'CALL_CENTER', reset: 74, fraud: false, dc: 80, benef: null, bills: 0, custamt: 0,
    })),
    { note: 'every window has moved past the earlier events; "since" features keep counting' });
  seq(ev.end(15, at(23, 50)), ACK);
}

// =============================================================================================
// 62 Card features.
{
  const { ev, seq } = night('62-features-cards.json', 'T-FEAT-CARD', 'S-FCARD', 'Card features keyed by card_id, including declined payments in the history, "at most 100" filters, max with and without the current event, and missing card facts on a bill.');
  const rules = ruleset('FC-1', [
    ['R-C5', 10, TEXT.CARD_CNT_5], ['R-C10', 20, TEXT.CARD_COUNT_10], ['R-C15', 30, TEXT.CARD_TXN_15], ['R-C30', 40, TEXT.CARD_30],
    ['R-MAX30', 50, TEXT.CARD_MAX_30], ['R-MAX120', 60, TEXT.CARD_MAX_120], ['R-SMALL', 70, TEXT.SMALL_CARD], ['R-FOREIGN', 80, TEXT.FOREIGN],
  ]);
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }], rules }), ACK);
  const F = (c5, c10, c15, c30, max30, max120, small) => ({
    'f.card_cnt_5m': c5, 'f.card_count_10m': c10, 'f.card_txn_15m': c15, 'f.card_30m': c30,
    'f.card_max_30m': max30, 'f.card_max_120m': max120, 'f.small_card_10m': small,
  });
  seq(ev.card(2, at(22, 0, 10), 'C-1', 50, { mode: 'POS' }), decided('APPROVE', ['NONE'], [], 99950, F(0, 0, 0, 0, null, 50, 0)),
    { note: 'card_max_120m counts the current payment; card_max_30m does not, and is missing with nothing earlier' });
  seq(ev.card(3, at(22, 2), 'C-1', 80, { mode: 'ONLINE' }), decided('APPROVE', ['NONE'], [], 99870, F(1, 1, 1, 1, 50, 80, 1)));
  seq(ev.card(4, at(22, 3), 'C-1', 5000, { card: 'K-2' }), decided('APPROVE', ['NONE'], [], 94870, F(0, 0, 0, 0, null, 5000, 0)),
    { note: 'another card of the same account: card features are per card' });
  seq(ev.card(5, at(22, 5, 10), 'C-1', 100, { mode: 'ONLINE' }), decided('APPROVE', ['NONE'], [], 94770, F(2, 2, 2, 2, 80, 100, 2)),
    { note: '5m [22:00:10, 22:05:10] includes the first payment at the edge' });
  seq(ev.card(6, at(22, 10, 10), 'C-1', 101, { mode: 'ONLINE' }), decided('DECLINE', ['CARD_TESTING'], ['R-SMALL'], 94770, F(1, 3, 3, 3, 100, 101, 3)),
    { note: 'three earlier payments of at most 100 (50, 80, 100) in [22:00:10, 22:10:10], online: R-SMALL declines, no freeze' });
  seq(ev.card(7, at(22, 15, 10), 'C-1', 20000, { mode: 'ONLINE', country: 'US' }), decided('DECLINE', ['CARD_TESTING'], ['R-FOREIGN'], 94770, F(1, 2, 4, 4, 101, 20000, 1)),
    { note: 'the declined payment at 22:10:10 still counts; 101 is not "at most 100"; foreign merchant declines' });
  seq(ev.card(8, at(22, 40, 10), 'C-1', 30, { mode: 'ONLINE' }), decided('APPROVE', ['NONE'], [], 94740, F(0, 0, 0, 2, 20000, 20000, 0)),
    { note: '30m [22:10:10, 22:40:10]: the two declined payments; max includes the declined 20000' });
  seq(ev.card(9, at(23, 55), 'C-1', 60, { mode: 'ONLINE' }), decided('APPROVE', ['NONE'], [], 94680, F(0, 0, 0, 0, null, 20000, 0)),
    { note: '120m [21:55, 23:55] still holds every payment of K-1' });
  seq(ev.bill(10, at(23, 56), 'C-1', 10), decided('APPROVE', ['NONE'], [], 94670, F(null, null, null, null, null, null, null)),
    { note: 'a bill has no card_id: every card feature is missing; merchant country is missing so not_in is false' });
  seq(ev.end(11, at(23, 57)), ACK);
}

// =============================================================================================
// 63 Payee features: distinct senders, beneficiaries, first_seen days, confirmed fraud.
{
  const { ev, seq } = night('63-features-payee.json', 'T-FEAT-PAYEE', 'S-FPAY', 'Features keyed by the payee account; beneficiary adds; first_seen days on a Dhaka calendar; a FRAUD verdict on an approved transfer still marks its payee as a confirmed fraudster.');
  const accounts = ['C-1', 'C-2', 'C-3', 'C-4'].map((c) => ({ account_id: ACCOUNT_OF[c], customer_id: c, balance: 100000 }));
  const rules = ruleset('FP-1', [
    ['R-PAY60', 10, TEXT.PAYERS_60], ['R-SCP60', 20, TEXT.SENDERS_CP_60], ['R-S15', 30, TEXT.SENDERS_15], ['R-CP30', 40, TEXT.CP_SENDERS_30],
    ['R-RECENT', 50, TEXT.RECENT_PAYEE], ['R-BENEF', 60, TEXT.NEW_BENEFICIARY], ['R-FRAUD', 70, TEXT.CONFIRMED_FRAUD],
  ]);
  seq(ev.start(1, at(22, 0), { accounts, rules }), ACK);
  const F = (pay60, scp60, s15, cp30, isNew, fsd, benef, fraud) => ({
    'f.payers_60m': pay60, 'f.senders_to_cp_60m': scp60, 'f.senders_15m': s15, 'f.cp_senders_30m': cp30,
    'counterparty.is_new': isNew, 'counterparty.first_seen_days': fsd, 'counterparty.mins_since_beneficiary_add': benef, 'counterparty.confirmed_fraud': fraud,
  });
  seq(ev.transfer(2, at(22, 1), 'C-1', 1000, { to: 'X-M' }), decided('APPROVE', ['NONE'], [], 99000, F(0, 1, 1, 1, true, null, null, false)),
    { note: 'the "this one also counts" features count the current sender' });
  seq(ev.transfer(3, at(22, 5), 'C-2', 1000, { to: 'X-M' }), decided('APPROVE', ['NONE'], [], 99000, F(1, 2, 2, 2, true, null, null, false)));
  seq(ev.transfer(4, at(22, 10), 'C-1', 1000, { to: 'X-M' }), decided('APPROVE', ['NONE'], [], 98000, F(2, 2, 2, 2, true, null, null, false)),
    { note: 'A-1 sends again: distinct accounts, still 2' });
  seq(ev.beneficiary(5, at(22, 12), 'C-3', 'X-M'), ACK);
  seq(ev.transfer(6, at(22, 20), 'C-3', 2000, { to: 'X-M' }), decided('HOLD', ['SOCIAL_ENGINEERING_SCAM'], ['R-BENEF'], 98000, F(2, 3, 3, 3, true, null, 8, false)),
    { note: '15m [22:05, 22:20] includes A-2 at the edge; C-3 added X-M 8 minutes ago' });
  seq(ev.verdict(7, at(22, 21), 2, 'FRAUD'), ACK, { note: 'seq 2 was approved, so no money moves, but X-M is now a confirmed fraudster' });
  seq(ev.transfer(8, at(22, 22), 'C-4', 500, { to: 'X-M' }), decided('DECLINE', ['MULE_ACTIVITY'], ['R-FRAUD'], 100000, F(3, 4, 3, 4, true, null, null, true)),
    { note: 'confirmed fraud payee: declined, no freeze; C-4 never added X-M as a beneficiary' });
  seq(ev.transfer(9, at(22, 30), 'C-4', 700, { to: 'X-K', firstSeen: '2026-12-09' }), decided('HOLD', ['MULE_ACTIVITY'], ['R-RECENT'], 99300, F(0, 1, 1, 1, false, 1, null, false)),
    { note: 'known payee first paid yesterday: 1 day' });
  seq(ev.transfer(10, at(23, 15), 'C-1', 100, { to: 'X-M' }), decided('DECLINE', ['MULE_ACTIVITY'], ['R-FRAUD'], 98000, F(2, 3, 1, 1, true, null, null, true)),
    { note: 'payers_60m [22:15, 23:15]: A-3 and A-4 (A-4 was declined; history counts every decision)' });
  seq(ev.transfer(11, at(23, 20), 'C-2', 300, { to: 'X-Z', firstSeen: '2025-12-10' }), decided('APPROVE', ['NONE'], [], 98700, F(0, 1, 1, 1, false, 365, null, false)),
    { note: 'first paid exactly one year ago: 365 days' });
  seq(ev.transfer(12, at(23, 30), 'C-3', 400, { to: 'X-T', firstSeen: '2026-12-10' }), decided('HOLD', ['MULE_ACTIVITY'], ['R-RECENT'], 97600, F(0, 1, 1, 1, false, 0, null, false)),
    { note: 'first paid today: 0 days' });
  seq(ev.end(13, at(23, 40)), ACK);
}

// =============================================================================================
// 64 Memo and cash-out features.
{
  const { ev, seq } = night('64-features-memo-cashout.json', 'T-FEAT-MEMO', 'S-FMEMO', '"Latest earlier" memo features (missing when that event has no memo, never falling back to an older one), case-insensitive Unicode contains_any, case-sensitive in, distinct agents with the current cash-out, two matched HOLD rules with different reasons.');
  const rules = ruleset('FM-1', [
    ['R-LOM', 10, TEXT.LAST_OUT_MEMO], ['R-LM', 20, TEXT.LAST_MEMO], ['R-AGENTS', 30, TEXT.AGENTS],
    ['R-CMAX', 40, TEXT.CASH_MAX_45], ['R-C10', 50, TEXT.CASHOUTS_10], ['R-C60', 60, TEXT.CASH_COUNT_60], ['R-MEMO', 70, TEXT.MEMO_SCAM],
  ]);
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 500000 }], rules, capacity: 5 }), ACK);
  const F = (lom, lm, agents, cmax, c10, c60) => ({
    'f.last_out_memo': lom, 'f.last_memo': lm, 'f.agents_90m': agents, 'f.cash_max_45m': cmax, 'f.cashouts_10m': c10, 'f.cash_count_60m': c60,
  });
  seq(ev.cashout(2, at(22, 0, 30), 'C-1', 1000, { agent: 'G-1', memo: 'home loan EMI' }), decided('APPROVE', ['NONE'], [], 499000, F(null, null, 1, null, 0, 0)),
    { note: 'agents_90m counts the current cash-out' });
  seq(ev.transfer(3, at(22, 5), 'C-1', 2000, { firstSeen: '2026-01-01', memo: 'URGENT' }), decided('HOLD', ['MULE_ACTIVITY'], ['R-LOM'], 497000, F('home loan EMI', null, 1, 1000, 1, 1)),
    { note: 'latest earlier outgoing memo "home loan EMI" contains "loan"' });
  seq(ev.cashout(4, at(22, 10), 'C-1', 1500, { agent: 'G-2' }), decided('HOLD', ['SOCIAL_ENGINEERING_SCAM'], ['R-LM'], 495500, F('URGENT', 'URGENT', 2, 1000, 1, 1)),
    { note: 'latest earlier transfer memo is exactly "URGENT"' });
  seq(ev.transfer(5, at(22, 12), 'C-1', 500, { firstSeen: '2026-01-01', memo: 'Urgent' }), decided('HOLD', ['SOCIAL_ENGINEERING_SCAM'], ['R-LM'], 495000, F(null, 'URGENT', 2, 1500, 1, 2)),
    { note: 'the latest earlier outgoing payment (cash-out at 22:10) has no memo: f.last_out_memo is missing, not the older "URGENT"' });
  seq(ev.cashout(6, at(22, 20), 'C-1', 3000, { agent: 'G-3', memo: 'ঋণ শোধ' }), decided('HOLD', ['MULE_ACTIVITY'], ['R-AGENTS'], 492000, F('Urgent', 'Urgent', 3, 1500, 1, 2)),
    { note: '"Urgent" is not in ["URGENT","urgent"] (in is case-sensitive); third distinct agent; 10m [22:10, 22:20] includes the 22:10 cash-out at the edge' });
  seq(ev.transfer(7, at(22, 25), 'C-1', 800, { firstSeen: '2026-01-01', memo: 'your BONUS is here' }), decided('HOLD', ['MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM'], ['R-LOM', 'R-MEMO'], 491200, F('ঋণ শোধ', 'Urgent', 3, 3000, 1, 3)),
    { note: 'two HOLD rules match: R-LOM (Bangla "ঋণ" in the earlier memo) and R-MEMO ("Bonus", ignoring case); reasons in evaluation order. Fifth hold of hour 22 (capacity 5).' });
  seq(ev.cashout(8, at(23, 35), 'C-1', 400, { agent: 'G-1' }), decided('HOLD', ['MULE_ACTIVITY'], ['R-AGENTS'], 490800, F('your BONUS is here', 'your BONUS is here', 3, null, 0, 0)),
    { note: '90m [22:05, 23:35]: agents G-2, G-3 and the current G-1; new clock hour, so capacity is available again' });
  seq(ev.transfer(9, at(23, 40), 'C-1', 600, { firstSeen: '2026-01-01' }), decided('APPROVE', ['NONE'], [], 490200, F(null, 'your BONUS is here', 3, 400, 1, 1)),
    { note: 'a transfer does not qualify for agents_90m itself, but the earlier cash-outs of three agents are in the window' });
  seq(ev.end(10, at(23, 50)), ACK);
}

// =============================================================================================
// 65 Time: Dhaka clock hour, midnight, calendar days.
{
  const { ev, seq } = night('65-time.json', 'T-TIME', 'S-TIME', 'txn.hour follows the Dhaka clock across midnight; counterparty.first_seen_days counts Dhaka calendar days; hold capacity resets every clock hour.');
  const rules = ruleset('TM-1', [['R-HOUR', 10, TEXT.HOUR], ['R-RECENT', 20, TEXT.RECENT_PAYEE]]);
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }], rules }), ACK);
  const F = (hour, isNew, fsd) => ({ 'txn.hour': hour, 'counterparty.is_new': isNew, 'counterparty.first_seen_days': fsd });
  seq(ev.transfer(2, at(23, 59, 59), 'C-1', 1000, { firstSeen: '2026-12-08' }), decided('HOLD', ['MULE_ACTIVITY'], ['R-RECENT'], 99000, F(23, false, 2)),
    { note: '10 Dec minus 8 Dec = 2 days; hour 23 is not 0-4' });
  seq(ev.transfer(3, at(0, 0, 1, 11), 'C-1', 1000, { firstSeen: '2026-12-08' }), decided('HOLD', ['NONE'], ['R-HOUR'], 98000, F(0, false, 3)),
    { note: 'two seconds later it is 11 Dec, hour 0: 3 days' });
  seq(ev.bill(4, at(4, 59, 59, 11), 'C-1', 1000), decided('HOLD', ['NONE'], ['R-HOUR'], 97000, F(4, null, null)),
    { note: 'hour 4; is_new and first_seen_days are missing on a bill' });
  seq(ev.transfer(5, at(5, 0, 0, 11), 'C-1', 1000, { firstSeen: '2026-12-09' }), decided('HOLD', ['MULE_ACTIVITY'], ['R-RECENT'], 96000, F(5, false, 2)));
  seq(ev.transfer(6, at(5, 1, 0, 11), 'C-1', 1000), decided('APPROVE', ['NONE'], [], 95000, F(5, true, null)), { note: 'new payee: first_seen_days missing' });
  seq(ev.end(7, at(5, 2, 0, 11)), ACK);
}

// =============================================================================================
// 70 Rule engine semantics.
{
  const { ev, seq } = night('70-rule-engine.json', 'T-ENGINE', 'S-ENG', 'Priority order, ties by id in code-point order (upper case before lower case), disabled rules skipped (and their facts not reported), stop rules, a non-APPROVE default, type-strict comparisons, undefined facts, numbers above 32 bits.');
  const r1 = ruleset('E-1', [
    ['R-a', 10, TEXT.HUGE_MULE],
    ['R-B', 10, TEXT.BIG_ATO],
    ['R-STOP', 8, TEXT.HUGE_STOP],
    ['R-OFF', 1, TEXT.ALWAYS_FREEZE, false],
    ['R-BOOL', -5, TEXT.BOOL_IS_NUMBER],
    ['R-RISK', 6, TEXT.RISK_SCORE],
    ['R-STR', 7, TEXT.AMOUNT_STRING],
    ['R-F50', 9, TEXT.FAILED_50],
  ], { decision: 'HOLD', reason: 'NONE' });
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 30000000000 }], rules: r1, capacity: 5 }), ACK);
  const F = (isNew) => ({ 'counterparty.is_new': isNew });
  seq(ev.transfer(2, at(22, 1), 'C-1', 7000, { firstSeen: '2026-01-01' }), decided('HOLD', ['NONE'], [], 29999993000, F(false)),
    { note: 'nothing matches ("7000" the string is not 7000; false is not the number 1; risk score and a 50-minute window are not defined; R-OFF is disabled): the default HOLD/NONE applies' });
  seq(ev.bill(3, at(22, 2), 'C-1', 300000), decided('HOLD', ['ACCOUNT_TAKEOVER'], ['R-B'], 29999693000, F(null)));
  seq(ev.bill(4, at(22, 3), 'C-1', 6000000000), decided('HOLD', ['ACCOUNT_TAKEOVER', 'MULE_ACTIVITY'], ['R-B', 'R-a'], 23999693000, F(null)),
    { note: 'same priority 10: "R-B" comes before "R-a" in code-point order' });
  seq(ev.bill(5, at(22, 4), 'C-1', 9000000000), decided('APPROVE', ['NONE'], ['R-STOP'], 14999693000, F(null)),
    { note: 'R-STOP (priority 8) matches and stops: R-a and R-B are never evaluated' });
  const r2 = ruleset('E-2', [
    ['R-STOP', 8, TEXT.HUGE_STOP, false],
    ['R-B', 30, TEXT.BIG_ATO],
    ['R-a', 20, TEXT.HUGE_MULE],
  ]);
  seq(ev.rules(6, at(22, 5), r2), ACK);
  seq(ev.bill(7, at(22, 6), 'C-1', 9000000000), decided('HOLD', ['MULE_ACTIVITY', 'ACCOUNT_TAKEOVER'], ['R-a', 'R-B'], 5999693000, {}),
    { note: 'R-STOP now disabled; R-a (20) before R-B (30). No rule of E-2 reads a non-event fact: facts is empty' });
  seq(ev.bill(8, at(22, 7), 'C-1', 1000), decided('APPROVE', ['NONE'], [], 5999692000, {}), { note: 'E-2 default APPROVE' });
  seq(ev.rules(9, at(22, 8), ruleset('E-3', [], { decision: 'DECLINE', reason: 'NONE' })), ACK);
  seq(ev.bill(10, at(22, 9), 'C-1', 1), decided('DECLINE', ['NONE'], [], 5999692000, {}), { note: 'default DECLINE: no money moves, no freeze' });
  seq(ev.salary(11, at(22, 10), 'C-1', 5), credited(5999692005), { note: 'money in skips the rules' });
  seq(ev.bill(12, at(22, 11), 'C-1', 1), decided('DECLINE', ['NONE'], [], 5999692005, {}), { note: 'not frozen' });
  seq(ev.end(13, at(22, 12)), ACK);
}

// =============================================================================================
// 71 Boolean structure: not, any, empty groups.
{
  const { ev, seq } = night('71-logic.json', 'T-LOGIC', 'S-LOGIC', '"it is not the case that either A or B" = not(any(A, B)); an empty all is true; an empty any and an empty in are false.');
  const always = ruleset('LG-1', [
    ['R-ALL0', 20, 'If all of an empty list of conditions are met, which is always true, approve it with no fraud reason, and keep checking the rest.'],
    ['R-ANY0', 30, "Decline it with no fraud reason and don't check any further rules if any one of an empty list of conditions is met, which is never true."],
    ['R-IN0', 40, 'If the transfer rail is one of an empty list of values, which is never true, approve it with no fraud reason, and keep checking the rest.'],
  ]);
  const accounts = [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }, { account_id: 'A-3', customer_id: 'C-3', balance: 100000 }];
  seq(ev.start(1, at(22, 0), { accounts, rules: always }), ACK);
  seq(ev.transfer(2, at(22, 1), 'C-1', 9000), decided('APPROVE', ['NONE'], ['R-ALL0'], 91000, {}), { note: 'an empty all is true; an empty any and an empty in are false' });
  seq(ev.rules(3, at(22, 2), ruleset('LG-2', [['R-NOT', 10, TEXT.NOT_ANY]])), ACK);
  seq(ev.transfer(4, at(22, 3), 'C-3', 4000), decided('APPROVE', ['NONE'], [], 96000, {}), { note: 'a student sending less than 5000: the inner any is true, so not(...) is false' });
  seq(ev.transfer(5, at(22, 4), 'C-3', 6000), decided('HOLD', ['MULE_ACTIVITY'], ['R-NOT'], 90000, {}), { note: 'a student sending 6000: both inner conditions false, not(...) true' });
  seq(ev.transfer(6, at(22, 5), 'C-3', 5000), decided('HOLD', ['MULE_ACTIVITY'], ['R-NOT'], 85000, {}), { note: '5000 is not less than 5000' });
  seq(ev.transfer(7, at(22, 6), 'C-1', 6000), decided('APPROVE', ['NONE'], [], 85000, {}), { note: 'not a student: the inner any is true' });
  seq(ev.end(8, at(22, 7)), ACK);
}

// =============================================================================================
// 80 Rush hour: 30 requests for one account at once, shuffled, with duplicates.
{
  const { ev, ooo, seq } = night('80-rush-hour.json', 'T-RUSH', 'S-RUSH', 'A burst of 32 requests for one account (30 events plus 2 duplicates), shuffled. Exactly the right ones are approved, in seq order; no Taka is spent twice.');
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 10000 }], rules: ruleset('RU-1', []) }), ACK);
  const items = [];
  let balance = 10000;
  for (let s = 2; s <= 31; s += 1) {
    const ts = at(22, 1, s);
    if (s === 12) {
      balance += 3000;
      items.push({ event: ev.salary(s, ts, 'C-1', 3000), body: credited(balance) });
    } else if (balance >= 1000) {
      balance -= 1000;
      items.push({ event: ev.bill(s, ts, 'C-1', 1000), body: decided('APPROVE', ['NONE'], [], balance) });
    } else {
      items.push({ event: ev.bill(s, ts, 'C-1', 1000), body: noFunds(balance) });
    }
  }
  // Deterministic shuffle, plus duplicates of seq 5 and seq 20.
  const order = Array.from({ length: 30 }, (_, i) => i + 2);
  let x = 7;
  for (let i = order.length - 1; i > 0; i -= 1) {
    x = (x * 1103515245 + 12345) % 2147483648;
    const j = x % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  order.splice(3, 0, 20);
  order.splice(17, 0, 5);
  ooo(items, order, { stagger: 3 });
  seq(ev.end(32, at(22, 2)), ACK);
}

// =============================================================================================
// 90/91 Isolation: two nights that reuse the same account, customer, card and payee ids run at
// the same time (the runner runs every night concurrently).
{
  const { ev, seq } = night('90-isolation-a.json', 'T-ISO-A', 'S-ISO', 'Same ids as night 91; marks payee X-SHARED as a confirmed fraudster and builds card history on K-1. Night 91 must not see any of it.');
  const rules = ruleset('ISO', [['R-FRAUD', 10, TEXT.CONFIRMED_FRAUD], ['R-SMALL', 20, TEXT.SMALL_CARD]]);
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 1000 }], rules }), ACK);
  const F = (fraud, small) => ({ 'counterparty.confirmed_fraud': fraud, 'f.small_card_10m': small });
  seq(ev.transfer(2, at(22, 1), 'C-1', 100, { to: 'X-SHARED' }), decided('APPROVE', ['NONE'], [], 900, F(false, null)));
  seq(ev.verdict(3, at(22, 2), 2, 'FRAUD'), ACK);
  for (let s = 4; s <= 6; s += 1) {
    seq(ev.card(s, at(22, s), 'C-1', 10, { mode: 'ONLINE' }), decided('APPROVE', ['NONE'], [], 900 - 10 * (s - 3), F(null, s - 4)), { sleep: 300 });
  }
  seq(ev.card(7, at(22, 7), 'C-1', 10, { mode: 'ONLINE' }), decided('DECLINE', ['CARD_TESTING'], ['R-SMALL'], 870, F(null, 3)), { sleep: 300 });
  seq(ev.transfer(8, at(22, 8), 'C-1', 100, { to: 'X-SHARED' }), decided('DECLINE', ['MULE_ACTIVITY'], ['R-FRAUD'], 870, F(true, null)), { sleep: 300 });
  seq(ev.end(9, at(22, 9)), ACK);
}
{
  const { ev, seq } = night('91-isolation-b.json', 'T-ISO-B', 'S-ISO-2', 'Same ids as night 90, different balance and history; nothing from night 90 may leak in.');
  const rules = ruleset('ISO', [['R-FRAUD', 10, TEXT.CONFIRMED_FRAUD], ['R-SMALL', 20, TEXT.SMALL_CARD]]);
  seq(ev.start(1, at(22, 0), { accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 50000 }], rules }), ACK);
  const F = (fraud, small) => ({ 'counterparty.confirmed_fraud': fraud, 'f.small_card_10m': small });
  for (let s = 2; s <= 7; s += 1) {
    seq(ev.transfer(s, at(22, s), 'C-1', 100, { to: 'X-SHARED' }), decided('APPROVE', ['NONE'], [], 50000 - 100 * (s - 1), F(false, null)),
      { sleep: 300, note: 'X-SHARED is a fraudster only in night 90' });
  }
  seq(ev.card(8, at(22, 8), 'C-1', 10, { mode: 'ONLINE' }), decided('APPROVE', ['NONE'], [], 49390, F(null, 0)), { note: 'no card history in this night' });
  seq(ev.bill(9, at(22, 9), 'C-1', 49390), decided('APPROVE', ['NONE'], [], 0, F(null, null)), { note: 'A-1 is not frozen here and has its own balance' });
  seq(ev.end(10, at(22, 10)), ACK);
}

// ---------------------------------------------------------------------------------------------

// Writes the files only when run directly, so the rule texts can be imported (e.g. by a check).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (f.endsWith('.json')) rmSync(OUT + f);
  for (const { file, ...n } of nights) {
    writeFileSync(OUT + file, `${JSON.stringify(n, null, 1)}\n`);
  }
  console.log(`wrote ${nights.length} nights, ${nights.reduce((a, n) => a + n.deliveries.length, 0)} deliveries to tests/json/`);
}
