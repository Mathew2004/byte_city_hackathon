// Checks one parsed request body against the request schema (Problem Statement section 7) and
// returns the 400 error code, or null when the event is valid. It never changes any state.
import { EVENT_TYPES, MONEY_IN, MONEY_OUT } from './keywords.js';

const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function realDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(2000, m - 1, d));
  dt.setUTCFullYear(y);
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Timestamps are always Dhaka wall-clock time, so we keep them as "wall seconds": the number of
// seconds a Dhaka clock shows since 1970-01-01. Differences and day/hour boundaries are then
// plain integer arithmetic. Returns null for anything that is not a real timestamp.
export function parseTs(s) {
  if (typeof s !== 'string') return null;
  const m = TS_RE.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number);
  if (!realDate(y, mo, d) || h > 23 || mi > 59 || se > 59) return null;
  const day = new Date(Date.UTC(2000, mo - 1, d));
  day.setUTCFullYear(y);
  return day.getTime() / 1000 + h * 3600 + mi * 60 + se;
}

// A calendar date (YYYY-MM-DD) as a day number, or null if it is not a real date.
export function parseDay(s) {
  if (typeof s !== 'string') return null;
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  if (!realDate(y, mo, d)) return null;
  const day = new Date(Date.UTC(2000, mo - 1, d));
  day.setUTCFullYear(y);
  return day.getTime() / 86400000;
}

const SEGMENTS = ['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'];
const AGE_BANDS = ['18-25', '26-35', '36-45', '46-59', '60+'];
const RAILS = ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'];

const isStr = (v) => typeof v === 'string';
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const isNonNegInt = (v) => isInt(v) && v >= 0;
const isPosInt = (v) => isInt(v) && v >= 1;
const isBool = (v) => typeof v === 'boolean';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTs = (v) => parseTs(v) !== null;
const oneOf = (list) => (v) => isStr(v) && list.includes(v);

const MISSING = 'MISSING_FIELD';
const INVALID = 'INVALID_FIELD';

// Checks obj[key] with `ok`. Absent or null is MISSING_FIELD unless allowed by the options.
function field(obj, key, ok, { optional = false, nullable = false } = {}) {
  const v = Object.hasOwn(obj, key) ? obj[key] : undefined;
  if (v === undefined) return optional ? null : MISSING;
  if (v === null) return optional || nullable ? null : MISSING;
  return ok(v) ? null : INVALID;
}

// Runs the checks in order and returns the first error.
function first(...checks) {
  for (const c of checks) {
    const e = typeof c === 'function' ? c() : c;
    if (e) return e;
  }
  return null;
}

function block(obj, key, inner) {
  return first(field(obj, key, isObj), () => inner(obj[key]));
}

const customer = (ev) => block(ev, 'customer', (c) => first(
  field(c, 'id', isStr),
  field(c, 'segment', oneOf(SEGMENTS)),
  field(c, 'age_band', oneOf(AGE_BANDS)),
  field(c, 'account_age_days', isNonNegInt),
  field(c, 'last_active_days', isNonNegInt),
  field(c, 'avg_monthly_out', isNonNegInt),
  field(c, 'home_geo', isStr),
));

const money = (ev) => first(customer(ev), field(ev, 'account_id', isStr), field(ev, 'amount', isPosInt));
const memo = (ev) => field(ev, 'memo', isStr, { optional: true });

const BY_TYPE = {
  SESSION_START: (ev) => block(ev, 'config', (c) => first(
    field(c, 'night_start', isTs),
    field(c, 'night_end', isTs),
    field(c, 'hold_capacity_per_hour', isNonNegInt),
    field(c, 'gap_timeout_ms', isNonNegInt),
    field(c, 'accounts', Array.isArray),
    () => {
      for (const a of c.accounts) {
        if (!isObj(a)) return INVALID;
        const e = first(field(a, 'account_id', isStr), field(a, 'customer_id', isStr), field(a, 'balance', isInt));
        if (e) return e;
      }
      return null;
    },
    field(c, 'rules', isObj),
  )),
  SESSION_END: () => null,
  RULES_UPDATE: (ev) => field(ev, 'rules', isObj),
  LOGIN: (ev) => first(customer(ev), field(ev, 'device_id', isStr), field(ev, 'geo', isStr), field(ev, 'success', isBool)),
  DEVICE_CHANGE: (ev) => first(customer(ev), field(ev, 'old_device_id', isStr), field(ev, 'new_device_id', isStr)),
  SIM_SWAP: (ev) => customer(ev),
  PASSWORD_RESET: (ev) => first(customer(ev), field(ev, 'device_id', isStr), field(ev, 'method', isStr)),
  BENEFICIARY_ADD: (ev) => first(customer(ev), block(ev, 'beneficiary', (b) => first(
    field(b, 'account_id', isStr), field(b, 'bank', isStr), field(b, 'name', isStr),
  ))),
  ANALYST_VERDICT: (ev) => first(field(ev, 'ref_seq', isPosInt), field(ev, 'verdict', oneOf(['FRAUD', 'LEGIT']))),
  SALARY_CREDIT: (ev) => first(money(ev), field(ev, 'source', isStr)),
  REMITTANCE_IN: (ev) => first(money(ev), field(ev, 'source_country', isStr)),
  TRANSFER: (ev) => first(
    money(ev),
    field(ev, 'rail', oneOf(RAILS)),
    field(ev, 'device_id', isStr),
    field(ev, 'geo', isStr),
    block(ev, 'counterparty', (c) => first(
      field(c, 'account_id', isStr),
      field(c, 'bank', isStr),
      field(c, 'name', isStr),
      // The key must be there, but null is a real value: "never paid before".
      field(c, 'first_seen', (v) => parseDay(v) !== null, { nullable: true }),
    )),
    memo(ev),
  ),
  MFS_CASHOUT: (ev) => first(money(ev), field(ev, 'agent_id', isStr), field(ev, 'geo', isStr), memo(ev)),
  CARD_TXN: (ev) => first(
    money(ev),
    field(ev, 'card_id', isStr),
    block(ev, 'merchant', (m) => first(field(m, 'id', isStr), field(m, 'category', isStr), field(m, 'country', isStr))),
    field(ev, 'entry_mode', oneOf(['ONLINE', 'POS'])),
  ),
  BILL_PAY: (ev) => first(money(ev), field(ev, 'biller_category', isStr)),
};

// `findSession(id)` returns the session (with an `accounts` Map) or undefined.
export function validate(ev, findSession) {
  // Presence of the envelope first, then the type, then values.
  let e = first(
    field(ev, 'session_id', () => true),
    field(ev, 'seq', () => true),
    field(ev, 'type', () => true),
    field(ev, 'ts', () => true),
    field(ev, 'received_at', () => true),
  );
  if (e) return e;
  if (!isStr(ev.type) || !EVENT_TYPES.includes(ev.type)) return 'UNKNOWN_TYPE';
  e = first(
    field(ev, 'session_id', isStr),
    field(ev, 'seq', isPosInt),
    field(ev, 'ts', isTs),
    field(ev, 'received_at', isTs),
    // "Never earlier than ts" (Problem Statement 7.2): an earlier one is an impossible value.
    () => (parseTs(ev.received_at) < parseTs(ev.ts) ? INVALID : null),
    () => BY_TYPE[ev.type](ev),
  );
  if (e) return e;

  const session = findSession(ev.session_id);
  if (ev.type === 'SESSION_START') return null;
  if (!session) return 'UNKNOWN_SESSION';

  if (MONEY_IN.includes(ev.type) || MONEY_OUT.includes(ev.type)) {
    if (!session.accounts.has(ev.account_id)) return 'UNKNOWN_ACCOUNT';
    if (ev.type === 'TRANSFER' && ev.rail === 'INTERNAL' && !session.accounts.has(ev.counterparty.account_id)) {
      return 'UNKNOWN_ACCOUNT';
    }
  }
  return null;
}
