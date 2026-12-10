// Evaluates compiled rules (Rule Language sections 1.2 to 1.4).
//
// A compiled rule is { when, then: { decision, reason, freeze }, stop }.
// A condition is { fact, op, value } | { all: [...] } | { any: [...] } | { not: cond }.
// `getFact(name)` returns the fact's value, or undefined / null when it is missing.

// JSON has strings, numbers and booleans, and they never equal each other.
function jsonType(v) {
  if (typeof v === 'string') return 'string';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  return 'other';
}

const fold = (s) => s.normalize('NFC').toLowerCase();

function evalLeaf(leaf, getFact) {
  const v = getFact(leaf.fact);
  const missing = v === undefined || v === null;
  if (leaf.op === 'is_missing') return missing;
  // Every other operator is false on a missing fact, including neq and not_in.
  if (missing) return false;

  const type = jsonType(v);
  const want = leaf.value;
  switch (leaf.op) {
    case 'eq': return type !== 'other' && jsonType(want) === type && v === want;
    case 'neq': return type !== 'other' && jsonType(want) === type && v !== want;
    case 'gt': return type === 'number' && typeof want === 'number' && v > want;
    case 'gte': return type === 'number' && typeof want === 'number' && v >= want;
    case 'lt': return type === 'number' && typeof want === 'number' && v < want;
    case 'lte': return type === 'number' && typeof want === 'number' && v <= want;
    case 'in': return Array.isArray(want) && want.some((x) => jsonType(x) === type && x === v);
    case 'not_in': return Array.isArray(want) && !want.some((x) => jsonType(x) === type && x === v);
    case 'contains_any': {
      if (type !== 'string' || !Array.isArray(want)) return false;
      const hay = fold(v);
      return want.some((x) => typeof x === 'string' && hay.includes(fold(x)));
    }
    default: return false; // unknown operator: never true, never an error
  }
}

export function evalCond(cond, getFact) {
  if (cond === null || typeof cond !== 'object') return false;
  if (Array.isArray(cond.all)) return cond.all.every((c) => evalCond(c, getFact)); // empty: true
  if (Array.isArray(cond.any)) return cond.any.some((c) => evalCond(c, getFact)); // empty: false
  if ('not' in cond) return !evalCond(cond.not, getFact);
  return evalLeaf(cond, getFact);
}

// Fact names a condition reads, in the order they are said.
export function factsOf(cond, out = []) {
  if (cond === null || typeof cond !== 'object') return out;
  if (Array.isArray(cond.all)) cond.all.forEach((c) => factsOf(c, out));
  else if (Array.isArray(cond.any)) cond.any.forEach((c) => factsOf(c, out));
  else if ('not' in cond) factsOf(cond.not, out);
  else if (typeof cond.fact === 'string') out.push(cond.fact);
  return out;
}

// Rule ids are ordered by Unicode code point, not by UTF-16 unit.
function byCodePoint(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < x.length && i < y.length; i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

// Lower priority first, ties by id.
export function sortRules(rules) {
  return rules.sort((a, b) => (a.priority - b.priority) || byCodePoint(a.id, b.id));
}

const SEVERITY = { APPROVE: 0, HOLD: 1, DECLINE: 2 };

// How several matched rules become one answer. The documents do not spell this out; this is the
// team's reading, kept in one place so it can be changed quickly:
//   - the strictest matched decision wins (DECLINE > HOLD > APPROVE);
//   - reason codes are the matched rules' reasons in evaluation order, without repeats, and
//     NONE is only reported when there is nothing else.
export function combine(matched, fallback) {
  if (matched.length === 0) {
    return { decision: fallback.decision, reasons: [fallback.reason || 'NONE'], freeze: false };
  }
  let decision = 'APPROVE';
  const reasons = [];
  let freeze = false;
  for (const r of matched) {
    const then = r.compiled.then;
    if (SEVERITY[then.decision] > SEVERITY[decision]) decision = then.decision;
    if (then.reason && then.reason !== 'NONE' && !reasons.includes(then.reason)) reasons.push(then.reason);
    if (then.decision === 'DECLINE' && then.freeze === true) freeze = true;
  }
  if (reasons.length === 0) reasons.push('NONE');
  return { decision, reasons, freeze };
}

// Runs the live ruleset on one event. Returns the matched rules (in evaluation order) and the
// combined outcome. Rules that are disabled or could not be compiled are skipped.
export function runRules(ruleset, getFact) {
  const matched = [];
  for (const rule of ruleset.rules) {
    if (!rule.enabled || !rule.compiled) continue;
    if (evalCond(rule.compiled.when, getFact)) {
      matched.push(rule);
      if (rule.compiled.stop === true) break;
    }
  }
  return { matched, ...combine(matched, ruleset.default) };
}
