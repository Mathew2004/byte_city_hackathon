// Outcome of a rule text: decision, reason, freeze and stop (Rule Language section 1.7).
// The desk always says the outcome completely, once, with fixed words; only the form varies.
// Pure functions, no I/O, never throws.

const QUOTED = /["“”„][^"“”„]*["“”]/g; // "straight" and curly double quotes

// Replace every double-quoted string by ⟦n⟧ so a memo word such as "hold" cannot interfere.
// Also folds curly apostrophes and whitespace. Returns the protected text and the quoted values.
export function protectQuotes(text) {
  const strings = [];
  const out = String(text).replace(QUOTED, (m) => {
    strings.push(m.slice(1, -1));
    return `⟦${strings.length - 1}⟧`;
  });
  return { text: out.replace(/[’‘ʼ]/g, "'").replace(/\s+/g, ' ').trim(), strings };
}

const SUBJECT = "(?:it|this one|the event|the payment|the transfer|the transaction)";
const PASSIVE = "(?:gets|is|should be|must be|will be|shall be|is to be|has to be|needs to be)";

const PATTERNS = [
  // "decline it", "it gets declined", "approved"
  ['decision', new RegExp(
    `\\b(?:${SUBJECT}\\s+${PASSIVE}\\s+)?(approv|declin)(?:e|es|ed|ing)\\b(?:\\s+${SUBJECT})?`, 'gi'),
    (m) => (m[1].toLowerCase() === 'approv' ? 'APPROVE' : 'DECLINE')],
  // "hold it (for the analysts)", "it is held for the analysts", "held". A bare "hold" is not an
  // outcome: "when all of these hold" is part of a condition.
  ['decision', new RegExp(
    `\\b(?:(?:${SUBJECT}\\s+${PASSIVE}\\s+)?held|hold(?:s|ing)?\\s+${SUBJECT}|hold(?:s|ing)?(?=\\s+for\\s+(?:the\\s+)?analysts?)|on\\s+hold)\\b` +
    `(?:\\s+for\\s+(?:the\\s+)?analysts?(?:\\s+to\\s+(?:review|look at))?)?`, 'gi'),
    () => 'HOLD'],
  ['reason', /\b(?:as\s+(?:an?\s+)?)?(account takeover|mule activity|social engineering scam|card testing|dormant reactivation)\b/gi,
    (m) => m[1].toUpperCase().replace(/ /g, '_')],
  ['reason', /\b(?:with\s+|giving\s+)?no fraud reason\b/gi, () => 'NONE'],
  ['freeze', /\b(?:the\s+account\s+(?:gets|is|should be|must be|will be)\s+frozen|(?:freez(?:e|es|ing)|frozen)(?:\s+the\s+account)?)\b/gi,
    () => true],
  // "don't check any further rules", "do not check any further rules", "no further rules are checked"
  ['stop', /\b(?:(?:do\s+not|don't|dont|never|without|not)\s+)?check(?:ing|s|ed)?\s+any\s+further\s+rules?\b/gi, () => true],
  ['stop', /\b(?:no|any)\s+further\s+rules?(?:\s+(?:are|is|get|gets|should be|will be|need be|need to be)\s+checked)?/gi, () => true],
  // "keep checking the rest"
  ['stop', /\b(?:keep|keeps|keeping|kept)\s+(?:on\s+)?checking\s+the\s+rest(?:\s+of\s+the\s+rules)?\b/gi, () => false],
];

// Every outcome phrase in a protected text: [{ kind, value, start, end }], in text order,
// without overlaps (the earlier pattern wins).
export function findOutcomeSpans(protectedText) {
  const spans = [];
  for (const [kind, re, valueOf] of PATTERNS) {
    re.lastIndex = 0;
    for (const m of protectedText.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (spans.some((s) => start < s.end && s.start < end)) continue;
      spans.push({ kind, value: valueOf(m), start, end });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

function outcomeFromSpans(spans) {
  const values = (kind) => [...new Set(spans.filter((s) => s.kind === kind).map((s) => s.value))];
  const decisions = values('decision');
  const stops = values('stop');
  if (decisions.length !== 1 || stops.length !== 1) return null;
  const reasons = values('reason');
  const decision = decisions[0];
  return {
    decision,
    reason: reasons.length ? reasons[0] : 'NONE',
    freeze: decision === 'DECLINE' && values('freeze').length > 0,
    stop: stops[0],
  };
}

// → { decision, reason, freeze, stop }, or null when the decision or the stop flag cannot be told.
export function parseOutcome(text) {
  try {
    if (typeof text !== 'string') return null;
    return outcomeFromSpans(findOutcomeSpans(protectQuotes(text).text));
  } catch {
    return null;
  }
}
