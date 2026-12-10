// Outcome extraction and the heuristic condition parser, measured on the labelled corpus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOutcome } from '../src/compiler/outcome.js';
import { parseRuleText } from '../src/compiler/heuristic.js';
import { CORPUS, canonical } from './rule_corpus.js';

const NIGHT_0 = 3; // the first three corpus items are the published Night 0 texts
const same = (a, b) => {
  try { assert.deepStrictEqual(canonical(a), canonical(b)); return true; } catch { return false; }
};

test('corpus is large enough and well formed', async () => {
  assert.ok(CORPUS.length >= 40, `only ${CORPUS.length} items`);
  const { KNOWN_FACTS } = await import('../src/keywords.js').catch(() => ({}));
  const facts = (node) => (node.fact ? [node.fact] : (node.all || node.any || [node.not]).flatMap(facts));
  for (const { text, expected } of CORPUS) {
    assert.equal(typeof text, 'string');
    for (const fact of facts(expected.when)) {
      if (KNOWN_FACTS && !fact.startsWith('undefined.')) assert.ok(KNOWN_FACTS.has(fact), `unknown fact ${fact}`);
    }
  }
  assert.equal(new Set(CORPUS.map((c) => c.text)).size, CORPUS.length, 'duplicate text');
});

test('parseOutcome is right on every corpus text', () => {
  for (const { text, expected } of CORPUS) {
    assert.deepStrictEqual(parseOutcome(text), { ...expected.then, stop: expected.stop }, text);
  }
});

test('parseOutcome: forms, quotes and refusals', () => {
  const o = (decision, reason, freeze, stop) => ({ decision, reason, freeze, stop });
  assert.deepStrictEqual(parseOutcome('If x, it is held for the analysts as mule activity. Do not check any further rules.'), o('HOLD', 'MULE_ACTIVITY', false, true));
  assert.deepStrictEqual(parseOutcome('Declined as card testing, freezing the account, and no further rules are checked when x.'), o('DECLINE', 'CARD_TESTING', true, true));
  assert.deepStrictEqual(parseOutcome('If the memo is one of “decline it”, “freeze the account”, approve it with no fraud reason and keep checking the rest.'), o('APPROVE', 'NONE', false, false));
  assert.deepStrictEqual(parseOutcome('When all of these hold: a, b, then approve it with no fraud reason, and don’t check any further rules.'), o('APPROVE', 'NONE', false, true));
  // freeze is only ever true on a decline
  assert.deepStrictEqual(parseOutcome('Hold it for the analysts as mule activity, freeze the account, and keep checking the rest.'), o('HOLD', 'MULE_ACTIVITY', false, false));
  assert.equal(parseOutcome('If the amount is 5 or more, keep checking the rest.'), null); // no decision
  assert.equal(parseOutcome('If the amount is 5 or more, decline it as card testing.'), null); // no stop flag
  assert.equal(parseOutcome(undefined), null);
});

test('parseRuleText never returns a wrong rule on the corpus', () => {
  let exact = 0;
  const missed = [];
  CORPUS.forEach(({ text, expected }, i) => {
    const got = parseRuleText(text);
    if (got === null) { missed.push(i); return; }
    assert.ok(same(got, expected), `item ${i} compiled wrongly:\n${text}\n${JSON.stringify(got)}`);
    exact += 1;
  });
  console.log(`heuristic coverage: ${exact}/${CORPUS.length} compiled exactly, ${missed.length} left to the model (items ${missed.join(', ') || '-'})`);
  for (let i = 0; i < NIGHT_0; i += 1) assert.ok(!missed.includes(i), `Night 0 text ${i} must compile`);
});

test('parseRuleText refuses what it does not fully understand', () => {
  const tail = ', hold it for the analysts as mule activity, and keep checking the rest.';
  for (const cond of [
    'If the amount is over 5000 Taka', // vague boundary word
    'If the amount is 5 or more and the hour on a Dhaka clock is 3 or less or the transfer rail is equal to "RTGS"', // bare and/or mix
    'If the customer has failed to log in 2 or more times from a new phone in the 45 minutes before this event', // unknown qualifier
    'If the number of earlier card payments of 500 Taka or less on the same card in the 10 minutes before this one is 3 or more', // other filter
    'If the amount is 99999999999999999999 Taka or more', // not exact as a JSON number
    "If the number of earlier MFS cash-outs of the same account in the 10 minutes before this one is 2 or more and it's an MFS cash-out or the amount is 5 or more", // must not swallow a condition
    'If the customer made 3 or more card payments in the 10 minutes before this one', // key not said
    'If it is not the case that the amount is 5 or more, and the customer is elderly', // scope of "not" unclear
    "If the customer's latest login was 5 minutes ago or less", // any login or a successful one?
    'If the customer is not elderly',
  ]) assert.equal(parseRuleText(cond + tail), null, cond);
  assert.equal(parseRuleText(''), null);
  assert.equal(parseRuleText(null), null);
});
