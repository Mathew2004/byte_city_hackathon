// Computes facts for the current event: event fields, built-in facts and features
// (Rule Language sections 1.5 and 1.6). A value of undefined means "missing".
import { BUILTIN_FACTS, EVENT_FIELDS, FEATURES } from './keywords.js';
import { parseDay } from './validation.js';

// Reads a dotted path such as "customer.id". Absent or null is undefined.
export function getPath(obj, path) {
  let cur = obj;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur) || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur === null ? undefined : cur;
}

const sameValue = (a, b) => typeof a === typeof b && a === b;

// One feature for the current event `ev` (happened at wall-second `t`).
// `history` holds every processed event of the night as { ev, t }, oldest first; because ts grows
// with seq, it is also sorted by time, so we can walk it backwards and stop at the window's edge.
export function computeFeature(f, history, ev, t) {
  const keyValue = getPath(ev, f.key);
  if (keyValue === undefined) return undefined; // the current event has no value at the key

  const counts = (e) => f.types.includes(e.type)
    && sameValue(getPath(e, f.key), keyValue)
    && (!f.filter || f.filter(e));

  // "Latest earlier event" features: no window, the current event never counts.
  if (f.agg === 'last' || f.agg === 'since') {
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      if (!counts(h.ev)) continue;
      return f.agg === 'since' ? Math.floor((t - h.t) / 60) : getPath(h.ev, f.of);
    }
    return undefined;
  }

  const from = f.win === null ? -Infinity : t - f.win * 60;
  const hits = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h.t < from) break;
    if (counts(h.ev)) hits.push(h.ev);
  }
  if (f.inc && counts(ev)) hits.push(ev);

  if (f.agg === 'count') return hits.length;
  if (f.agg === 'distinct') {
    const seen = new Set();
    for (const e of hits) {
      const v = getPath(e, f.of);
      if (v !== undefined) seen.add(`${typeof v}:${v}`); // values of different types differ
    }
    return seen.size;
  }
  // sum and max: events without a numeric value are skipped.
  const nums = hits.map((e) => getPath(e, f.of)).filter((v) => typeof v === 'number');
  if (f.agg === 'sum') return nums.reduce((a, b) => a + b, 0);
  if (f.agg === 'max') return nums.length ? Math.max(...nums) : undefined;
  return undefined;
}

// Built-in facts. `ctx` = { ev, t, hour, balance, history, fraudPayees }.
function builtin(name, ctx) {
  const { ev } = ctx;
  const isTransfer = ev.type === 'TRANSFER';
  switch (name) {
    case 'account.balance': return ctx.balance;
    case 'txn.hour': return ctx.hour;
    case 'txn.geo_is_home':
      return typeof ev.geo === 'string' ? ev.geo === ev.customer.home_geo : undefined;
    case 'txn.amount_pct_of_monthly_avg': {
      // BigInt keeps amount * 100 exact for very large amounts.
      const avg = BigInt(Math.max(1, ev.customer.avg_monthly_out));
      return Number((BigInt(ev.amount) * 100n) / avg);
    }
    case 'counterparty.is_new':
      return isTransfer ? ev.counterparty.first_seen === null : undefined;
    case 'counterparty.first_seen_days': {
      if (!isTransfer || ev.counterparty.first_seen === null) return undefined;
      return Math.floor(ctx.t / 86400) - parseDay(ev.counterparty.first_seen);
    }
    case 'counterparty.confirmed_fraud':
      return isTransfer ? ctx.fraudPayees.has(ev.counterparty.account_id) : undefined;
    case 'counterparty.mins_since_beneficiary_add': {
      if (!isTransfer) return undefined;
      for (let i = ctx.history.length - 1; i >= 0; i--) {
        const h = ctx.history[i];
        if (h.ev.type === 'BENEFICIARY_ADD'
          && h.ev.customer.id === ev.customer.id
          && h.ev.beneficiary.account_id === ev.counterparty.account_id) {
          return Math.floor((ctx.t - h.t) / 60);
        }
      }
      return undefined;
    }
    default: return undefined;
  }
}

// Returns getFact(name) for one event, with every value computed at most once.
export function factReader(ctx) {
  const cache = new Map();
  return (name) => {
    if (cache.has(name)) return cache.get(name);
    let value;
    if (EVENT_FIELDS.has(name)) value = getPath(ctx.ev, name.slice('event.'.length));
    else if (BUILTIN_FACTS.has(name)) value = builtin(name, ctx);
    else if (Object.hasOwn(FEATURES, name)) value = computeFeature(FEATURES[name], ctx.history, ctx.ev, ctx.t);
    // anything else is not in the keyword table: missing, never computed
    cache.set(name, value);
    return value;
  };
}

// Only built-in facts and features are echoed in the response, never event.* fields.
export const isEchoed = (name) => BUILTIN_FACTS.has(name) || Object.hasOwn(FEATURES, name);
