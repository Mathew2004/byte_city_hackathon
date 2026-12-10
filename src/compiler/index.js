// Rule text -> compiled rule. `quick` is the synchronous heuristic parse; `final` is the validated
// LLM translation when an LLM is configured and answers, otherwise `quick`.
import { createLlm } from './llm.js';
import { check, maskQuotes } from './postcheck.js';

// heuristic.js is written in parallel; if it is missing or broken, `quick` is always null.
let parseRuleText = () => null;
try {
  const m = await import('./heuristic.js');
  if (typeof m.parseRuleText === 'function') parseRuleText = m.parseRuleText;
} catch { /* keep the stub */ }

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

// Desk texts are a few hundred characters. A huge text is never compiled: the heuristic's time
// grows faster than the text and runs on the only thread, and each text costs LLM calls.
export const MAX_TEXT_CHARS = 4000;
const SKIPPED = Object.freeze({ quick: null, final: Promise.resolve(null) });

export function createCompiler({ env = process.env, log = () => {}, fetchImpl = fetch } = {}) {
  const llm = createLlm({ env, log, fetchImpl });
  const softMs = Number(env.LLM_SOFT_DEADLINE_MS) > 0 ? Number(env.LLM_SOFT_DEADLINE_MS) : 3500;
  const cache = new Map(); // exact text -> { quick, final }

  // One model call, checked. Resolves to a compiled rule or null; never rejects.
  async function attempt(which, text, masked, placeholders) {
    try {
      const raw = await llm.call(which, masked);
      const { rule, error } = check(raw, text, placeholders);
      if (!rule) log(`compiler: ${llm.describe(which)} answer rejected: ${error}`);
      return rule;
    } catch (err) {
      log(`compiler: ${llm.describe(which)} failed: ${err?.message}`);
      return null;
    }
  }

  // Primary and backup run side by side. The primary's valid answer wins; the backup's is used
  // when the primary fails, or when the primary is still silent after the soft deadline.
  async function viaLlm(text) {
    const { masked, placeholders } = maskQuotes(text);
    const primary = attempt('primary', text, masked, placeholders);
    const backup = attempt('backup', text, masked, placeholders);
    const first = await Promise.race([
      primary.then((rule) => rule ?? backup),
      sleep(softMs).then(() => backup).then((rule) => rule ?? primary),
    ]);
    return first ?? attempt('primary', text, masked, placeholders);
  }

  function compile(text) {
    if (typeof text !== 'string' || text.length > MAX_TEXT_CHARS) {
      log(`compiler: rule text skipped, ${typeof text === 'string' ? text.length : typeof text} chars`);
      return SKIPPED;
    }
    const cached = cache.get(text);
    if (cached) return cached;
    let quick = null;
    try { quick = parseRuleText(text) ?? null; } catch (err) { log(`compiler: heuristic failed: ${err?.message}`); }
    const entry = { quick, final: null };
    entry.final = !llm.enabled
      ? Promise.resolve(quick)
      : viaLlm(text).catch(() => null).then((rule) => {
        if (rule) return rule;
        // No model answered: let a later request for this text try again.
        if (cache.get(text) === entry) cache.delete(text);
        return quick;
      });
    cache.set(text, entry);
    return entry;
  }

  return { compile, llmEnabled: llm.enabled };
}
