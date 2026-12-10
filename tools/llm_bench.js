// Measures the rule compiler on the labelled corpus with a real LLM key from the environment:
//   ANTHROPIC_API_KEY=... node tools/llm_bench.js [parallel=8]
// Prints every text whose translation differs from its label, then accuracy and latency.
import { isDeepStrictEqual } from 'node:util';
import { createCompiler } from '../src/compiler/index.js';
import { CORPUS as OURS, canonical } from '../tests/rule_corpus.js';
import { BLIND } from '../tests/rule_corpus_blind.js';

const parallel = Number(process.argv[2]) || 8;
// Third argument: "blind" (written only from the PDFs), "ours", or "all" (default).
const which = process.argv[3] || 'all';
const CORPUS = which === 'blind' ? BLIND : which === 'ours' ? OURS : [...OURS, ...BLIND];
const logs = [];
const compiler = createCompiler({ env: process.env, log: (m) => logs.push(m) });
if (!compiler.llmEnabled) {
  console.log('No ANTHROPIC_API_KEY or OPENROUTER_API_KEY in the environment: measuring the built-in parser only.');
}

const results = [];
let next = 0;
async function worker() {
  while (next < CORPUS.length) {
    const item = CORPUS[next++];
    const started = performance.now();
    const job = compiler.compile(item.text);
    const got = await job.final;
    results.push({ item, got, quick: job.quick, ms: performance.now() - started });
  }
}
await Promise.all(Array.from({ length: parallel }, worker));

// canonical() ignores how an undefined fact is named, so labels and translations compare fairly.
const same = (a, b) => isDeepStrictEqual(canonical(a), canonical(b));
let exact = 0;
let quickExact = 0;
for (const { item, got, quick } of results) {
  if (quick && same(quick, item.expected)) quickExact += 1;
  if (got && same(got, item.expected)) { exact += 1; continue; }
  console.log(`\nMISMATCH #${CORPUS.indexOf(item)}: ${item.text}\n  expected ${JSON.stringify(item.expected)}\n  got      ${JSON.stringify(got)}`);
}
const times = results.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))]);
console.log(`\nexact: ${exact}/${CORPUS.length}   built-in parser alone: ${quickExact}/${CORPUS.length}`);
console.log(`latency ms: median ${pct(0.5)}, p90 ${pct(0.9)}, max ${pct(1)}`);
if (logs.length) console.log(`\ncompiler log (${logs.length} lines, first 10):\n${logs.slice(0, 10).join('\n')}`);
