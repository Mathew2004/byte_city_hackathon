// Best-effort deterministic parser: rule text -> compiled rule, without a model.
// Precision over recall: whenever a phrase is not fully understood the answer is null, because a
// wrong rule costs more than a missing one. Wording conventions: Rule Language section 1.7.
import { protectQuotes, findOutcomeSpans, parseOutcome } from './outcome.js';

class Unsure extends Error {}
const unsure = () => { throw new Unsure(); };
const attempt = (fn) => { try { return fn(); } catch (err) { if (err instanceof Unsure) return null; throw err; } };

// → { when, then: { decision, reason, freeze }, stop } or null. Synchronous, never throws.
export function parseRuleText(text) {
  try {
    if (typeof text !== 'string') return null;
    const outcome = parseOutcome(text);
    if (!outcome) return null;
    const { text: prot, strings } = protectQuotes(text);
    const ctx = { strings, ops: [], parens: [] };
    const when = parseGroup(tokenize(extractCondition(prot), ctx), ctx, 0, true);
    const { decision, reason, freeze, stop } = outcome;
    return { when, then: { decision, reason, freeze }, stop };
  } catch {
    return null;
  }
}

const wordsOf = (s) => s.toLowerCase().match(/[a-z%][a-z%'-]*|\d+|[⟦⟪⟨]\d+[⟧⟫⟩]/g) || [];
const toSet = (s) => new Set(s.split(/\s+/).filter(Boolean));

// ---------------------------------------------------------------------------------------------
// 1. The condition is what remains once the outcome phrases are taken out.

const GLUE = toSet(`and then it once that this matches match matched when if happens so also in case
  the rule fires applies too we you should must will do is true such a an event payment but always
  after afterwards to on`);
const isGlue = (s) => wordsOf(s).every((w) => GLUE.has(w));

function extractCondition(prot) {
  const gaps = [];
  let at = 0;
  for (const span of findOutcomeSpans(prot)) {
    gaps.push(prot.slice(at, span.start));
    at = span.end;
  }
  gaps.push(prot.slice(at));
  const real = gaps.filter((g) => !isGlue(g));
  if (real.length !== 1) unsure();
  // "... before this one. Once that matches," -> drop the sentence that only links to the outcome
  const sentences = real[0].split(/(?<=[.!?])\s+/).filter((s) => !isGlue(s));
  if (sentences.length !== 1) unsure();
  const cond = sentences[0]
    .replace(/^[\s,;:.]+/, '')
    .replace(/^(?:and\s+)?(?:if|when|whenever|in case|provided that|as soon as)\b\s*/i, '')
    .replace(/[\s,;:.]+$/, '')
    .replace(/,?\s*\bthen$/i, '')
    .replace(/[\s,;:.]+$/, '');
  if (!cond) unsure();
  return cond;
}

// ---------------------------------------------------------------------------------------------
// 2. Operators and values become ⟪n⟫ tokens, parentheses and kind lists ⟨n⟩ tokens, so that the
//    commas, "and" and "or" left in the text only ever separate conditions.

const V = '(?:the (?:number|string|value|word) )?(?:⟦\\d+⟧|-?\\d+|true|false|null)';
const LIST = `${V}(?:(?:\\s*,\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)${V})*`;
const N = '(-?\\d+)';
const UNIT = '(?:\\s*(?:Taka|BDT|minutes?|days?|times?|percent|%))?';
const KIND = '(?:an? )?(?:transfers?|(?:MFS )?cash-?outs?|card payments?|bill payments?|logins?)';
const AGE_BANDS = new Set(['18-25', '26-35', '36-45', '46-59']);

function toNumber(digits) {
  const n = Number(digits);
  if (!Number.isSafeInteger(n)) unsure(); // would lose digits as a JSON number
  return n;
}

function toValue(raw, ctx) {
  const m = raw.trim().match(/^(?:the (number|string|value|word) )?(?:⟦(\d+)⟧|(-?\d+)|(true|false|null))$/i);
  if (!m) unsure();
  const type = (m[1] || '').toLowerCase();
  const asString = type === 'string' || type === 'word';
  if (m[2] !== undefined) return type === 'number' ? unsure() : ctx.strings[Number(m[2])];
  if (m[3] !== undefined) return asString ? m[3] : toNumber(m[3]);
  const literal = m[4].toLowerCase();
  if (asString) return literal;
  return literal === 'null' ? null : literal === 'true';
}

const listValues = (raw, ctx) => (raw.match(new RegExp(V, 'gi')) || []).map((v) => toValue(v, ctx));

function tokenize(cond, ctx) {
  const op = (entry) => `⟪${ctx.ops.push(entry) - 1}⟫`;
  const re = (source) => new RegExp(source, 'gi');
  let s = cond;

  // empty groups and empty lists, said with what they give
  s = s.replace(/\ball of an empty list of conditions (?:are|is) met(?:,? which is always true)?/gi,
    () => op({ group: { all: [] } }));
  s = s.replace(/\b(?:any one|any|at least one|one) of an empty list of conditions (?:are|is) met(?:,? which is never true)?/gi,
    () => op({ group: { any: [] } }));
  s = s.replace(/\b(?:(?:is|are|was|equals) )?one of an empty list of values(?:,? which is never true)?/gi,
    () => op({ op: 'in', value: [] }));
  s = s.replace(/\b(?:(?:is|are|was) )?none of an empty list of values(?:,? which is always true)?/gi,
    () => op({ op: 'not_in', value: [] }));
  s = s.replace(/\bcontains any of an empty list of (?:values|words|strings)(?:,? ignoring case)?(?:,? which is never true)?/gi,
    () => op({ op: 'contains_any', value: [] }));

  // age bands in plain words ("aged 60 or more" is the band "60+", not a comparison)
  const band = (value) => op({ fact: 'event.customer.age_band', op: 'eq', value });
  s = s.replace(/\b(?:(?:is|are) )?aged?\s+60\s+(?:or\s+(?:more|older|over)|and\s+(?:over|older|above|more))/gi, () => band('60+'));
  s = s.replace(/\b(?:(?:is|are) )?aged?\s+(?:from\s+)?(\d+)\s*(?:to|-|–|through)\s*(\d+)\b/gi,
    (_, a, b) => (AGE_BANDS.has(`${a}-${b}`) ? band(`${a}-${b}`) : unsure()));

  // lists: every element, in order
  s = s.replace(re(`\\bcontains?,? (?:ignoring case,? )?any of (?:these|the following)(?: words| values)?(?:,? ignoring case| \\(ignoring case\\))?:?\\s*(${LIST})`),
    (_, list) => {
      const value = listValues(list, ctx);
      return value.every((v) => typeof v === 'string') ? op({ op: 'contains_any', value }) : unsure();
    });
  s = s.replace(re(`\\b(?:is|are|was)\\s+(?:none of|not one of)(?: these| the following)?:?\\s*(${LIST})`),
    (_, list) => op({ op: 'not_in', value: listValues(list, ctx) }));
  s = s.replace(re(`\\b(?:is|are|was|equals)\\s+(?:any )?one of(?: these| the following)?:?\\s*(${LIST})`),
    (_, list) => op({ op: 'in', value: listValues(list, ctx) }));

  // missing, not equal
  s = s.replace(/\b(?:is|are|was)\s+missing or null\b/gi, () => op({ op: 'is_missing', value: null }));
  s = s.replace(re(`\\b(?:(?:is|are|was) not equal to|(?:is|are|was) something other than|does not equal)\\s+(${V})`),
    (_, v) => op({ op: 'neq', value: toValue(v, ctx) }));

  // boundaries; the unit and "ago" stay in the text, they help to find the fact
  s = s.replace(re(`${N}(${UNIT})(\\s+ago)?\\s+or\\s+(more|less|fewer)\\b`),
    (_, n, unit, ago, word) => op({ op: word.toLowerCase() === 'more' ? 'gte' : 'lte', value: toNumber(n) }) + (unit || '') + (ago || ''));
  s = s.replace(re(`\\b(?:at least|no (?:less|fewer) than|not (?:less|fewer) than)\\s+${N}`), (_, n) => op({ op: 'gte', value: toNumber(n) }));
  s = s.replace(re(`\\b(?:no more than|at most|not more than)\\s+${N}`), (_, n) => op({ op: 'lte', value: toNumber(n) }));
  s = s.replace(re(`\\b(?:more|greater) than\\s+${N}`), (_, n) => op({ op: 'gt', value: toNumber(n) }));
  s = s.replace(re(`\\b(?:less|fewer|smaller) than\\s+${N}`), (_, n) => op({ op: 'lt', value: toNumber(n) }));

  // equality, said with a verb or with a plain "is <value>"
  const eq = (_, v) => op({ op: 'eq', value: toValue(v, ctx) });
  s = s.replace(re(`\\b(?:equals|(?:is|are|was) equal to|(?:is|are|was) exactly)\\s+(${V})(?![\\w⟧])`), eq);
  s = s.replace(re(`\\b(?:is|are|was)\\s+(${V})(?![\\w⟧])`), eq);

  // what is left in parentheses, and bare lists of event kinds, cannot split a condition
  const keep = (inner) => `⟨${ctx.parens.push(inner) - 1}⟩`;
  s = s.replace(/\(([^()]*)\)/g, (_, inner) => keep(inner));
  s = s.replace(re(`\\b${KIND}(?:, ${KIND})*,? (?:or|and) ${KIND}\\b`), (m) => keep(m));
  return s;
}

// ---------------------------------------------------------------------------------------------
// 3. Grouping: both/either, "all of these:", "any one of these:", spoken lists, "it is not the
//    case that", and a plain "A, and B, and C". `bare` says whether an unmarked list is allowed.

const COUNT_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6 };
const SPOKEN_TAIL = toSet('come comes together are is all true hold holds met happen at once the same time of them apply line up');

function parseGroup(input, ctx, depth, bare) {
  if (depth > 8) unsure();
  const s = input.replace(/^[\s,;:.]+|[\s,;:.]+$/g, '');
  if (!s) unsure();
  const sub = (text, allowBare = false) => parseGroup(text, ctx, depth + 1, allowBare);
  let m;

  if ((m = s.match(/^⟨(\d+)⟩$/))) return sub(ctx.parens[Number(m[1])], true);
  if ((m = s.match(/^(?:it is|it's) not the case that\s+(.+)$/i))) return { not: sub(m[1]) };
  if ((m = s.match(/^on top of (?:(?:both|all|each)(?: of)? )?(?:those|that|these|this|them),?\s+(.+)$/i))) return sub(m[1]);
  if ((m = s.match(/^(?:all|each|every one) of (?:these|the following)(?: conditions| things)?(?: (?:hold|holds|are true|is true|are met|apply|come together))?:\s*(.+)$/i))) {
    return list('all', m[1], ctx, depth);
  }
  if ((m = s.match(/^(?:any one|any|at least one|one or more) of (?:these|the following)(?: conditions| things)?(?: (?:hold|holds|are true|is true|is met|are met|apply|applies))?:\s*(.+)$/i))) {
    return list('any', m[1], ctx, depth);
  }
  // "three things come together: A, B, and C"
  if ((m = s.match(/^(?:(any one|any|at least one|one|all|each)(?: of)?\s+)?(?:these\s+|the following\s+)?(two|three|four|five|six|\d+)\s+(?:things|conditions)\b([^:⟪⟫⟨⟩]*):\s*(.+)$/i))) {
    if (!wordsOf(m[3]).every((w) => SPOKEN_TAIL.has(w))) unsure();
    const kind = /^(?:any|one|at least)/i.test(m[1] || '') ? 'any' : 'all';
    return list(kind, m[4], ctx, depth, COUNT_WORDS[m[2].toLowerCase()] ?? Number(m[2]));
  }
  if ((m = s.match(/^both\s+(.+)$/i))) return list('all', m[1], ctx, depth, 2);
  if ((m = s.match(/^either\s+(.+)$/i))) return list('any', m[1], ctx, depth);

  const { parts, connectors } = splitTop(s);
  if (parts.length > 1) {
    const kinds = new Set(connectors);
    if (!bare || kinds.size !== 1) unsure();
    return list(kinds.has('and') ? 'all' : 'any', s, ctx, depth);
  }
  const leaf = attempt(() => parseLeaf(s, ctx));
  if (leaf) return leaf;
  if (!bare) unsure();
  // a plain "A and B" or "A or B"; a bare mix of both never parses
  const options = ['all', 'any'].map((kind) => attempt(() => list(kind, s, ctx, depth))).filter(Boolean);
  if (options.length !== 1) unsure();
  return options[0];
}

// Split on the separators of a spoken list. Semicolons, when present, are the only separators.
function splitTop(s) {
  const separator = s.includes(';') ? /\s*;\s*(?:(and|or)\s+)?(?:also\s+)?/gi : /\s*,\s*(?:(and|or)\s+)?(?:also\s+)?/gi;
  const parts = [];
  const connectors = [];
  let last = 0;
  for (const m of s.matchAll(separator)) {
    parts.push(s.slice(last, m.index));
    if (m[1]) connectors.push(m[1].toLowerCase());
    last = m.index + m[0].length;
  }
  parts.push(s.slice(last));
  return { parts: parts.filter((p) => p.trim()), connectors };
}

function list(kind, content, ctx, depth, exactCount) {
  const word = kind === 'all' ? 'and' : 'or';
  const { parts, connectors } = splitTop(content);
  if (connectors.some((c) => c !== word)) unsure();
  const children = parts.flatMap((part) => elements(part, word, ctx, depth));
  if (exactCount != null ? children.length !== exactCount : children.length < 1) unsure();
  return { [kind]: children };
}

// One list item: a condition, or several joined by the list's own word ("B and C").
function elements(part, word, ctx, depth) {
  const sub = (text) => parseGroup(text, ctx, depth + 1, false);
  const whole = attempt(() => sub(part));
  if (whole) return [whole];
  const pieces = part.split(new RegExp(`\\s+${word}\\s+`, 'i'));
  if (pieces.length < 2) unsure();
  const each = attempt(() => pieces.map(sub));
  if (each) return each;
  // "A and both B and C": exactly one way to cut it in two
  const cuts = [];
  for (let i = 1; i < pieces.length; i += 1) {
    const pair = attempt(() => [sub(pieces.slice(0, i).join(` ${word} `)), sub(pieces.slice(i).join(` ${word} `))]);
    if (pair) cuts.push(pair);
  }
  if (cuts.length !== 1) unsure();
  return cuts[0];
}

// ---------------------------------------------------------------------------------------------
// 4. Leaves.

// No "and", "or" or "it's" here: a leaf must never swallow a second condition.
const STOP = toSet(`the a an of is are was were be been has have had it its this that these those
  to in on at for by with as there which who whose what their they them customer customer's customers
  event event's payment one`);

// Words of `text` that are neither stop words nor in `allow`.
const leftover = (text, allow) => wordsOf(text).filter((w) => !STOP.has(w) && !(allow && allow.has(w)));

function parseLeaf(raw, ctx) {
  let s = raw.replace(/⟨(\d+)⟩/g, (_, k) => ` ( ${ctx.parens[Number(k)]} ) `);
  const count = () => (s.match(/⟪\d+⟫/g) || []).length;
  if (count() > 1) {
    // "card payments of 100 Taka or less", "transfers ... of 10000 Taka or more": a feature's filter
    s = s.replace(/\b(of|worth|for|whose amount (?:is|was)|with an amount of)\s+⟪(\d+)⟫(?:\s+Taka)?(?:\s+each)?/gi, (m, _pre, k) => {
      const o = ctx.ops[Number(k)];
      if (o.op === 'gte' && o.value === 10000) return ' BIGFILTER ';
      if (o.op === 'lte' && o.value === 100) return ' SMALLFILTER ';
      return m;
    });
  }
  const tokens = [...s.matchAll(/⟪(\d+)⟫/g)].map((m) => ctx.ops[Number(m[1])]);
  const text = s.replace(/⟪\d+⟫/g, ' ').toLowerCase();
  if (tokens.length === 0) return implied(text);
  if (tokens.length !== 1) unsure();
  const [token] = tokens;
  if (token.group) return leftover(text, GLUE).length ? unsure() : structuredClone(token.group);
  if (token.fact) return leftover(text).length ? unsure() : { fact: token.fact, op: token.op, value: token.value };
  return { fact: simpleFact(text) ?? featureFact(text), op: token.op, value: token.value };
}

// Run every entry [.., need, allow]: all `need` patterns present and nothing unexplained left.
function matchEntries(entries, text) {
  const hits = [];
  for (const entry of entries) {
    const [need, allow] = entry.slice(-2);
    let rest = text;
    const found = [];
    for (const pattern of need) {
      const m = rest.match(pattern);
      if (!m) break;
      found.push(m);
      rest = rest.replace(pattern, ' ');
    }
    if (found.length === need.length && leftover(rest, allow).length === 0) hits.push({ entry, found });
  }
  return hits;
}

// Conditions said without an operator: enum values in plain words and things that are simply so.
const EVENT_KINDS = {
  transfer: 'TRANSFER', 'mfs cash-out': 'MFS_CASHOUT', 'mfs cashout': 'MFS_CASHOUT', 'cash-out': 'MFS_CASHOUT',
  'card payment': 'CARD_TXN', 'bill payment': 'BILL_PAY', login: 'LOGIN', 'salary credit': 'SALARY_CREDIT',
  'incoming remittance': 'REMITTANCE_IN',
};
const SEGMENTS = {
  student: 'STUDENT', students: 'STUDENT', salaried: 'SALARIED', business: 'BUSINESS', elderly: 'ELDERLY',
  'expat family': 'EXPAT_FAMILY', 'expat-family': 'EXPAT_FAMILY', general: 'GENERAL',
};
const IMPLIED = [
  [() => ['counterparty.is_new', true],
    [/\bpayee\b/, /\bnever (?:been )?paid(?: before)?\b|\bnew\b/], toSet("it's transfer goes going money sent sends being")],
  [(m) => ['event.type', EVENT_KINDS[m[0][1]]],
    [/^\s*(?:it's|it is|this is|this one is|the event is|this event is)\s+(?:an?\s+)?(transfer|mfs cash-?out|cash-out|card payment|bill payment|login|salary credit|incoming remittance)\s*$/], null],
  [(m) => ['event.rail', m[0][1].toUpperCase()],
    [/\b(?:by|over|via|through)\s+(?:the\s+)?(npsb|beftn|rtgs)\b(?:\s+rail)?/], toSet("it's sent goes going made transfer moved")],
  [(m) => ['event.customer.segment', SEGMENTS[m[0][1]]],
    [/\b(students?|salaried|business|elderly|expat[- ]family|general)\b/], toSet("it's segment belongs")],
  [(m) => ['event.entry_mode', m[0][1] === 'online' ? 'ONLINE' : 'POS'],
    [/\b(online|point of sale|pos)\b/], toSet("it's card used made")],
  [() => ['counterparty.confirmed_fraud', true],
    [/\bconfirmed\b/, /\bfraudster\b/, /\bpayee\b/], toSet("analysts bank's bank")],
];

function implied(text) {
  const hits = matchEntries(IMPLIED, text);
  if (hits.length !== 1) unsure();
  const [fact, value] = hits[0].entry[0](hits[0].found);
  if (value === undefined) unsure();
  return { fact, op: 'eq', value };
}

// Event fields and built-in facts, by the words of their meaning in the keyword table.
const SIMPLE = [
  ['event.type', [/\b(?:event )?type\b|\bkind of event\b/], null],
  ['event.amount', [/\bamount\b/], toSet('taka transfer transaction')],
  ['txn.amount_pct_of_monthly_avg', [/\bamount\b/, /\bpercent(?:age)?\b|%/, /\bmonthly\b/],
    toSet('taka amount average outgoing usual share transfer rounded down')],
  ['account.balance', [/\bbalance\b|\bcould still spend\b/], toSet('taka available account account\'s could still spend from just before')],
  ['txn.hour', [/\bhour\b/], toSet('dhaka clock showed shows when happened day')],
  ['event.customer.segment', [/\bsegment\b/], null],
  ['event.customer.age_band', [/\bage band\b/], null],
  ['event.customer.account_age_days', [/\baccount was opened\b|\baccount age\b|\bage of the account\b/], toSet('days day ago since number')],
  ['event.customer.last_active_days', [/\blast active\b/], toSet('days day ago since number before tonight')],
  ['event.customer.avg_monthly_out', [/\baverage monthly outgoing\b|\bmonthly average outgoing\b/], toSet('taka amount')],
  ['event.customer.home_geo', [/\b(?:home|usual) (?:city|district|place)(?: or district)?\b/], null],
  ['event.geo', [/\bwhere (?:this|the|it) (?:event |payment |transfer |login )?was made\b|\bplace (?:this|the) (?:event|payment|transfer|login) was made(?: from| in)?\b/], null],
  ['event.device_id', [/\bdevice(?: used)?\b/], null],
  ['event.rail', [/\brail\b/], toSet('transfer transfer\'s')],
  ['event.memo', [/\bmemo\b/], toSet('wrote transfer text written')],
  ['event.counterparty.bank', [/\bpayee's bank\b|\bbank of the payee\b/], null],
  ['event.counterparty.name', [/\bpayee's name\b|\bname of the payee\b/], null],
  ['event.counterparty.account_id', [/\bpayee's account\b|\baccount of the payee\b/], null],
  ['event.counterparty.first_seen', [/\bfirst paid\b/, /\bdate\b/], toSet('payee')],
  ['event.agent_id', [/\bagent\b/], toSet('mfs paid cash out cash-out')],
  ['event.merchant.category', [/\bmerchant(?:'s)? category\b|\bwhat the merchant sells\b|\bcategory of the merchant\b/], null],
  ['event.merchant.country', [/\bmerchant(?:'s)? country\b|\bcountry of the merchant\b/], null],
  ['event.entry_mode', [/\bentry mode\b|\bhow the card was used\b/], toSet('card card\'s')],
  ['event.biller_category', [/\bbiller(?:'s)? category\b|\bkind of bill\b|\bcategory of the bill\b/], null],
  ['event.source', [/\bwho paid the salary\b|\bsource of the salary\b/], null],
  ['event.source_country', [/\bwhere the remittance came from\b|\bcountry the remittance came from\b/], null],
  ['event.success', [/\bwhether the login worked\b/], null],
  ['event.method', [/\bhow the password was reset\b|\breset method\b/], toSet('password')],
  ['event.verdict', [/\bverdict\b/], toSet("analysts' analyst analysts")],
  ['txn.geo_is_home', [/\bwhether\b/, /\b(?:home|usual) (?:city|district|place|geo)(?: or district)?\b/],
    toSet('made from place exactly same where')],
  ['counterparty.is_new', [/\bwhether\b/, /\bpayee\b/, /\bnever (?:been )?paid(?: before)?\b|\bnew\b/], toSet('transfer goes')],
  ['counterparty.first_seen_days', [/\bfirst paid\b/, /\bdays?\b/], toSet('ago since payee number how many')],
  ['counterparty.confirmed_fraud', [/\bwhether\b/, /\bconfirmed\b/, /\bfraudster\b/], toSet("payee analysts bank's bank")],
  ['counterparty.mins_since_beneficiary_add', [/\bbeneficiary\b/, /\bminutes?\b/],
    toSet('full whole since ago last added payee saved passed number')],
  ['undefined.risk_score', [/\brisk score\b/], toSet('fraud')],
];

function simpleFact(text) {
  const facts = new Set(matchEntries(SIMPLE, text).map((hit) => hit.entry[0]));
  return facts.size === 1 ? [...facts][0] : null;
}

// Features, by component: what is measured, over which event kinds, shared key, filter, window,
// whether the current event counts. All components must fit one row; when the wording is fully
// understood but no row fits, the fact is not defined by the table.
const row = (name, agg, kinds, key, window = null, extra = {}) => ({ name, agg, kinds, key, window, incl: false, filter: null, field: null, ...extra });
const FEATURES = [
  row('f.agents_90m', 'distinct', 'cashout', 'account', 90, { field: 'agent', incl: true }),
  row('f.bills_20m', 'count', 'bill', 'account', 20),
  row('f.card_30m', 'count', 'card', 'card', 30),
  row('f.card_cnt_5m', 'count', 'card', 'card', 5),
  row('f.card_count_10m', 'count', 'card', 'card', 10),
  row('f.card_txn_15m', 'count', 'card', 'card', 15),
  row('f.card_max_120m', 'max', 'card', 'card', 120, { incl: true }),
  row('f.card_max_30m', 'max', 'card', 'card', 30),
  row('f.cash_count_60m', 'count', 'cashout', 'customer', 60),
  row('f.cash_max_45m', 'max', 'cashout', 'account', 45),
  row('f.cashouts_10m', 'count', 'cashout', 'account', 10),
  row('f.cp_senders_30m', 'distinct', 'transfer', 'payee', 30, { field: 'account', incl: true }),
  row('f.cust_amt_60m', 'sum', 'login+transfer', 'customer', 60),
  row('f.dev_big_60m', 'count', 'cashout+transfer', 'device', 60, { filter: 'big' }),
  row('f.dev_fail_30m', 'count', 'login', 'device', 30, { filter: 'failed' }),
  row('f.dev_people_60m', 'distinct', 'login+transfer', 'device', 60, { field: 'customer' }),
  row('f.devices_60m', 'distinct', 'login', 'customer', 60, { field: 'device' }),
  row('f.failed_25m', 'count', 'login', 'customer', 25, { filter: 'failed' }),
  ...[20, 30, 45, 60].map((n) => row(`f.failed_logins_${n}m`, 'count', 'login', 'customer', n, { filter: 'failed' })),
  row('f.last_memo', 'last', 'transfer', 'account', null, { field: 'memo' }),
  row('f.last_out_memo', 'last', 'cashout+transfer', 'account', null, { field: 'memo' }),
  row('f.last_reset_method', 'last', 'reset', 'customer', null, { field: 'method' }),
  row('f.new_device', 'last', 'devchange', 'customer', null, { field: 'new_device' }),
  row('f.mins_since_device_change', 'since', 'devchange', 'customer'),
  row('f.mins_since_fail', 'since', 'login', 'customer', null, { filter: 'failed' }),
  row('f.mins_since_login', 'since', 'login', 'customer', null, { filter: 'ok' }),
  row('f.mins_since_out', 'since', 'out', 'account'),
  row('f.mins_since_reset', 'since', 'reset', 'customer'),
  row('f.mins_since_sim_swap', 'since', 'sim', 'customer'),
  row('f.out_cnt_60m', 'count', 'out', 'account', 60),
  ...[10, 15, 20, 25, 30].map((n) => row(`f.out_count_${n}m`, 'count', 'out', 'account', n)),
  row('f.out_new_sum_90m', 'sum', 'transfer', 'account', 90, { filter: 'new' }),
  row('f.out_sum_30m_inc', 'sum', 'out', 'account', 30, { incl: true }),
  ...[15, 30, 60, 90].map((n) => row(`f.out_sum_${n}m`, 'sum', 'out', 'account', n)),
  row('f.payers_60m', 'distinct', 'transfer', 'payee', 60, { field: 'account' }),
  row('f.senders_15m', 'distinct', 'transfer', 'payee', 15, { field: 'account', incl: true }),
  row('f.senders_to_cp_60m', 'distinct', 'transfer', 'payee', 60, { field: 'account', incl: true }),
  row('f.small_card_10m', 'count', 'card', 'card', 10, { filter: 'small' }),
  row('f.tr_max_60m', 'max', 'transfer', 'account', 60),
];

const KIND_PATTERNS = [
  ['card', /\bcard (?:payments?|transactions?)\b/g],
  ['bill', /\bbill payments?\b/g],
  ['cashout', /\b(?:mfs )?cash-?outs?\b/g],
  ['transfer', /\btransfers?\b/g],
  ['login', /\blog(?:ged|s|ging)? in\b|\blog-?ins?\b|\blogin attempts?\b/g],
  ['reset', /\bpassword(?: was| has been| got)? resets?\b|\breset (?:their|the) password\b/g],
  ['sim', /\bsim(?: card)?(?: was| got| has been)? (?:swapped|swaps?|replaced)\b/g],
  ['devchange', /\bdevice changes?\b|\bchanged (?:their |the )?devices?\b/g],
];
const OUT_KINDS = 'bill+card+cashout+transfer';
const DISTINCT_FIELDS = { agent: 'agent', account: 'account', sender: 'account', payer: 'account', customer: 'customer', people: 'customer', device: 'device' };
const FEATURE_WORDS = toSet(`already made make makes sent send sends done number count how many times time
  events earlier far tonight latest last most recent from since before among across all paid took
  taken seen used out put through so`);
const EVENT_NOUN = '(?:one|event|payment|transfer|cash-out|transaction)';

function featureFact(source) {
  let t = ` ${source} `;
  const take = (pattern) => {
    const m = t.match(pattern);
    if (m) t = t.replace(pattern, ' ');
    return m;
  };
  let m;

  // window: "in the 10 minutes before this one", "in the last 10 minutes"
  let window = null;
  if ((m = take(new RegExp(`\\b(?:in|over|during|across)?\\s*the\\s+(\\d+)\\s+minutes?\\s+(?:before|leading up to|prior to)(?:\\s+(?:this|the current)\\s+${EVENT_NOUN}|\\s+it)?`)))
    || (m = take(new RegExp(`\\b(?:in|over|during|across)?\\s*the\\s+(?:last|past|previous)\\s+(\\d+)\\s+minutes?(?:\\s+before\\s+(?:this|the current)\\s+${EVENT_NOUN})?`)))) {
    window = Number(m[1]);
  }

  // does the current event count
  let incl = null; // null: not said
  if (take(new RegExp(`\\b(?:not counting|excluding|not including|without counting)\\s+(?:this|the current)\\s+${EVENT_NOUN}\\b`))
    || take(new RegExp(`\\b(?:this|the current)\\s+${EVENT_NOUN}\\s+(?:does not count|is not counted|not included|excluded)\\b`))) {
    incl = false;
  } else if (take(new RegExp(`\\b(?:(?:also )?counting|including)\\s+(?:this|the current)\\s+${EVENT_NOUN}(?:\\s+(?:too|as well))?(?:\\s+if it qualifies)?`))
    || take(new RegExp(`\\b(?:this|the current)\\s+${EVENT_NOUN}\\s+(?:included|also counts|counts too|counts as well|is counted too)(?:\\s+if it qualifies)?`))) {
    incl = true;
  }

  // filter
  const filters = [];
  if (take(/\bfailed\b|\bunsuccessful\b/)) filters.push('failed');
  if (take(/\bsuccessful(?:ly)?\b|\bsucceeded\b/)) filters.push('ok');
  if (take(/\bbigfilter\b/)) filters.push('big');
  if (take(/\bsmallfilter\b/)) filters.push('small');
  if (take(/\bto (?:new payees|payees? (?:(?:they|the customer|this customer) (?:has|have|had) )?never (?:been )?paid(?: before)?)/)) filters.push('new');
  if (filters.length > 1) unsure();
  const filter = filters[0] ?? null;

  // what is measured
  const aggs = [];
  let field = null;
  if (take(/\b(?:whole |full )?minutes? ago\b/) || take(/\b(?:whole |full )?minutes? (?:have |had )?(?:passed )?since\b/)) aggs.push('since');
  if ((m = take(/\b(?:different|distinct)\s+(agent|account|sender|payer|customer|people|device)s?\b/))) {
    aggs.push('distinct');
    field = DISTINCT_FIELDS[m[1]];
  }
  if (take(/\b(?:sum|total|combined)\b|\badds? up\b|\badded up\b/)) aggs.push('sum');
  if (take(/\b(?:largest|biggest|highest|maximum)\b/)) aggs.push('max');
  if ((m = take(/\bmemo\b|\bmethod\b|\bnew device\b/))) {
    aggs.push('last');
    field = m[0].replace(' ', '_');
    if (!take(/\b(?:latest|last|most recent)\b/)) unsure();
  }
  if (aggs.length > 1) unsure();
  const agg = aggs[0] ?? 'count';
  const windowed = agg !== 'since' && agg !== 'last';
  if (windowed !== (window !== null)) unsure();
  if (agg === 'sum' || agg === 'max') t = t.replace(/\bamounts?\b|\btaka\b/g, ' ');

  // event kinds; "outgoing payments" are always the four kinds
  const named = [];
  for (const [kind, pattern] of KIND_PATTERNS) {
    if (pattern.test(t)) named.push(kind);
    pattern.lastIndex = 0;
    t = t.replace(pattern, ' § ');
  }
  // "a transfer, MFS cash-out, card payment or bill payment": the list's own commas and "or" go too
  t = t.replace(/§(?:\s*,?\s*(?:(?:or|and)\s+)?(?:an?\s+)?§)*/g, ' ');
  let kinds = named.sort().join('+');
  if (take(/\boutgoing payments?\b/)) {
    if (kinds && kinds !== OUT_KINDS) unsure();
    kinds = OUT_KINDS;
  }
  if (!kinds) unsure();
  if (kinds === OUT_KINDS) kinds = 'out';

  // key: "the same X" is decisive, otherwise whatever account, customer, card ... is mentioned
  const same = new Set();
  while ((m = take(/\bthe same (account|customer|card|device|payee)(?: account)?\b/))) same.add(m[1]);
  const mentioned = new Set();
  if (take(/\b(?:this|the|that|their) account(?:'s)?\b/)) mentioned.add('account');
  if (take(/\b(?:this|the|that|their) card\b/)) mentioned.add('card');
  if (take(/\b(?:this|the|that) device\b/)) mentioned.add('device');
  if (take(/\b(?:this|the|that) payee(?:'s)?(?: account)?\b/)) mentioned.add('payee');
  if (/\bcustomer(?:'s)?\b|\btheir\b|\bthey\b/.test(t)) mentioned.add('customer');
  const keys = same.size ? same : mentioned;

  // everything must be explained: no other number, no unknown word
  if (/\d/.test(t) || leftover(t, FEATURE_WORDS).length) unsure();
  if (agg === 'since' && kinds === 'login' && !filter) unsure(); // any login, or a successful one?

  const undefinedName = `undefined.${[agg, field, kinds.replace(/\+/g, '_'), filter, [...keys].join('_'), window && `${window}m`, incl && 'inc'].filter(Boolean).join('_')}`;
  let rows = FEATURES.filter((f) => f.agg === agg && f.field === field && f.kinds === kinds && f.filter === filter);
  const anyKey = rows.length > 0;
  if (keys.size) rows = rows.filter((f) => keys.has(f.key));
  // a key that is only mentioned ("the customer made ...") is too weak to call the fact undefined
  if (anyKey && !rows.length && !same.size) unsure();
  rows = rows.filter((f) => f.window === window);
  // not said whether the current event counts: it does not; but if only a counting twin exists,
  // the desk may have meant that one, so do not decide
  if (incl === null && rows.length && rows.every((f) => f.incl)) unsure();
  rows = rows.filter((f) => f.incl === Boolean(incl));
  if (rows.length > 1) unsure();
  return rows.length ? rows[0].name : undefinedName;
}
