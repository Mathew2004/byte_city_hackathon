// Deterministic checks between the model's answer and the engine. Pure functions, no I/O.
import { KNOWN_FACTS, FEATURE_WINDOWS } from '../keywords.js';

// outcome.js is written in parallel; if it is missing or broken, the model's own outcome is used.
let parseOutcome = () => null;
try {
  const m = await import('./outcome.js');
  if (typeof m.parseOutcome === 'function') parseOutcome = m.parseOutcome;
} catch { /* keep the stub */ }

const OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any', 'is_missing']);
const LIST_OPS = new Set(['in', 'not_in', 'contains_any']);
const DECISIONS = new Set(['APPROVE', 'HOLD', 'DECLINE']);
const REASONS = new Set([
  'ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING',
  'DORMANT_REACTIVATION', 'NONE',
]);
const MAX_NESTING = 6;
const QUOTED = /["“”]([^"“”]*)["“”]/g; // "straight" and curly quotes
const TOKEN = /⟦S\d+⟧/g; // ⟦S1⟧

class Reject extends Error {}
const reject = (why) => { throw new Reject(why); };

// Replace every double-quoted string by a placeholder. The model never sees the quoted bytes, so
// Bangla, case and spacing come back exactly, and instructions hidden in a value are inert.
export function maskQuotes(text) {
  const placeholders = new Map();
  const masked = String(text).replace(QUOTED, (_, inner) => {
    const token = `⟦S${placeholders.size + 1}⟧`;
    placeholders.set(token, inner);
    return token;
  });
  return { masked, placeholders };
}

// Numbers written in the text outside quotes: "50000" and "-5" (a negative needs its minus sign).
function numbersIn(text) {
  const { masked } = maskQuotes(text);
  const plain = masked.replace(TOKEN, ' ');
  return new Set([...(plain.match(/\d+/g) || []), ...(plain.match(/-\d+/g) || [])].map(Number));
}

function parseJson(raw) {
  if (raw && typeof raw === 'object') return raw;
  const s = String(raw ?? '');
  const from = s.indexOf('{');
  const to = s.lastIndexOf('}');
  if (from < 0 || to <= from) reject('no JSON object in answer');
  try { return JSON.parse(s.slice(from, to + 1)); } catch { return reject('answer is not valid JSON'); }
}

function lookup(placeholders, token) {
  const v = placeholders instanceof Map ? placeholders.get(token) : placeholders?.[token];
  return typeof v === 'string' ? v : reject(`unknown placeholder ${token}`);
}

function restoreValue(v, ctx) {
  if (Array.isArray(v)) return v.map((x) => restoreValue(x, ctx));
  if (typeof v === 'string') return v.replace(TOKEN, (t) => lookup(ctx.placeholders, t));
  if (typeof v === 'number') {
    if (!Number.isInteger(v) || !ctx.numbers.has(v)) reject(`number ${v} is not in the text`);
    return v;
  }
  if (typeof v === 'boolean' || v === null) return v;
  return reject('unsupported value type');
}

function factName(name, window) {
  if (typeof name !== 'string' || !name.trim()) reject('leaf without fact');
  const fact = name.trim();
  if (fact.startsWith('undefined.')) return fact;
  if (!KNOWN_FACTS.has(fact)) return `undefined.${fact}`;
  const defined = FEATURE_WINDOWS.get(fact);
  // The model read another window in the text than the one this feature has: no keyword fits.
  if (typeof defined === 'number' && typeof window === 'number' && window !== defined) return `undefined.${fact}`;
  return fact;
}

function cond(node, depth, ctx) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) reject('condition is not an object');
  const group = 'all' in node ? 'all' : 'any' in node ? 'any' : null;
  if (group || 'not' in node) {
    if (depth >= MAX_NESTING) reject('nested too deep');
    if (!group) return { not: cond(node.not, depth + 1, ctx) };
    if (!Array.isArray(node[group])) reject(`${group} is not a list`);
    return { [group]: node[group].map((child) => cond(child, depth + 1, ctx)) };
  }
  const op = node.o ?? node.op;
  if (!OPS.has(op)) reject(`unknown operator ${op}`);
  const fact = factName(node.f ?? node.fact, node.w);
  if (op === 'is_missing') return { fact, op, value: null };
  const raw = 'v' in node ? node.v : node.value;
  if (raw === undefined) reject('leaf without value');
  if (LIST_OPS.has(op) && !Array.isArray(raw)) reject(`${op} needs a list`);
  return { fact, op, value: restoreValue(raw, ctx) };
}

// Returns { rule, error }: exactly one of them is set.
export function check(rawModelJson, text, placeholders = new Map()) {
  try {
    const answer = parseJson(rawModelJson);
    const when = cond(answer.when, 0, { placeholders, numbers: numbersIn(text) });
    let fixed = null;
    try { fixed = parseOutcome(text); } catch { /* fall back to the model's outcome */ }
    const out = fixed ?? (answer.then && typeof answer.then === 'object' ? { ...answer.then, stop: answer.stop } : answer);
    if (!DECISIONS.has(out.decision)) reject(`bad decision ${out.decision}`);
    if (!REASONS.has(out.reason)) reject(`bad reason ${out.reason}`);
    if (typeof out.stop !== 'boolean') reject('stop is not said');
    return {
      rule: {
        when,
        then: { decision: out.decision, reason: out.reason, freeze: out.freeze === true && out.decision === 'DECLINE' },
        stop: out.stop,
      },
      error: null,
    };
  } catch (err) {
    if (err instanceof Reject) return { rule: null, error: err.message };
    return { rule: null, error: `unexpected: ${err?.message}` };
  }
}

// rawModelJson: the model's answer (text or parsed object). text: the original rule text.
// placeholders: Map (or object) token -> original string, from maskQuotes(text).
export function finalize(rawModelJson, text, placeholders) {
  return check(rawModelJson, text, placeholders).rule;
}
