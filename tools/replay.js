// Replays a night file (same format as problem_set/Night_Watch_Night_0.json) against a running
// service and reports every graded field that differs.
//   node tools/replay.js https://your-host problem_set/Night_Watch_Night_0.json [new-session-id]
// Pass a new session id when replaying against the deployed service, so the real grader's own
// run of that night is not answered from our test run's stored responses.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const [base = 'http://127.0.0.1:3000', file = 'problem_set/Night_Watch_Night_0.json', sessionId] = process.argv.slice(2);
const night = JSON.parse(readFileSync(file, 'utf8'));

async function post(event) {
  const body = sessionId ? { ...event, session_id: sessionId } : event;
  const started = performance.now();
  const res = await fetch(`${base}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, json, ms: Math.round(performance.now() - started) };
}

// Group consecutive deliveries of the same out-of-order block; those are sent at once.
const waves = [];
for (const d of night.deliveries) {
  const last = waves[waves.length - 1];
  if (d.wave === 'ooo' && last && last.ooo && last.block === d.block) last.items.push(d);
  else waves.push({ ooo: d.wave === 'ooo', block: d.block, items: [d] });
}

let checks = 0;
let failed = 0;
for (const wave of waves) {
  const items = wave.ooo ? [...wave.items].sort((a, b) => b.event.seq - a.event.seq) : wave.items;
  const answers = await Promise.all(items.map((d) => post(d.event)));
  items.forEach((d, i) => {
    const got = answers[i];
    const problems = [];
    checks += 1;
    if (got.status !== d.status) problems.push(`status ${got.status} != ${d.status}`);
    for (const key of ['error', 'decision', 'reason_codes', 'matched_rules', 'actions', 'balance_after']) {
      if (!(key in d.body)) continue;
      checks += 1;
      if (!isDeepStrictEqual(got.json?.[key], d.body[key])) problems.push(`${key}: ${JSON.stringify(got.json?.[key])} != ${JSON.stringify(d.body[key])}`);
    }
    for (const [name, value] of Object.entries(d.body.facts || {})) {
      checks += 1;
      if (!isDeepStrictEqual(got.json?.facts?.[name], value)) problems.push(`facts.${name}: ${JSON.stringify(got.json?.facts?.[name])} != ${JSON.stringify(value)}`);
    }
    failed += problems.length;
    console.log(`seq ${d.event.seq} ${d.event.type} ${got.ms}ms ${problems.length ? `FAIL\n   ${problems.join('\n   ')}` : 'ok'}`);
  });
}
console.log(`\n${checks - failed}/${checks} checks passed`);
process.exit(failed ? 1 : 0);
