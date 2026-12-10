// Minimal LLM client over plain fetch: Anthropic Messages API and OpenRouter chat completions.
// One call = one rule text in, the model's raw text out. The API key is never logged.
import { SYSTEM_PROMPT, buildUserMessage } from './prompt.js';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const ROOMY_TOKENS = 2048; // output room when the model may think before answering

const system = [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }];

// How to switch thinking off differs per model; a model we do not know gets the plain body.
function anthropicTuning(model, effort) {
  if (/sonnet-5-5/.test(model)) return { thinking: { type: 'between_tools' }, output_config: { effort } };
  if (/haiku-5-5/.test(model)) return { thinking: { type: 'disabled' }, output_config: { effort } };
  return null;
}

const PROVIDERS = {
  anthropic: {
    request({ key, model, user, maxTokens, effort, plain, version }) {
      // No temperature: current models answer 400 to any non-default sampling parameter.
      const tuning = plain ? null : anthropicTuning(model, effort);
      return {
        url: ANTHROPIC_URL,
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': version },
        body: {
          model,
          max_tokens: tuning ? maxTokens : Math.max(maxTokens, ROOMY_TOKENS),
          system,
          messages: [{ role: 'user', content: user }],
          ...tuning,
        },
      };
    },
    text(json) {
      if (json?.stop_reason === 'refusal') throw new Error('model refused');
      return (json?.content || []).filter((b) => b?.type === 'text').map((b) => b.text).join('');
    },
  },
  openrouter: {
    request({ key, model, user, maxTokens, effort, plain }) {
      return {
        url: OPENROUTER_URL,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: {
          model,
          max_tokens: Math.max(maxTokens, ROOMY_TOKENS),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          ...(plain ? null : { temperature: 0, reasoning: { effort, exclude: true } }),
        },
      };
    },
    text(json) {
      if (json?.error) throw new Error(`provider error ${json.error.code ?? ''}`);
      const content = json?.choices?.[0]?.message?.content;
      if (Array.isArray(content)) return content.filter((p) => p?.type === 'text').map((p) => p.text).join('');
      return typeof content === 'string' ? content : '';
    },
  },
};

// Finds an API key under its standard name. An OpenRouter key stored under another name is
// recognised by its own prefix (sk-or-). Nothing else is guessed: a wrong guess would send an
// unrelated secret to a provider.
function findKey(env, name, prefix) {
  const clean = (v) => (typeof v === 'string' ? v.trim().replace(/^["']|["']$/g, '') : '');
  if (clean(env[name])) return clean(env[name]);
  if (!prefix) return undefined;
  const hit = Object.values(env).map(clean).find((v) => v.startsWith(prefix));
  return hit || undefined;
}

// Which provider and model serve the primary and the backup call. null = no key configured.
// Both default to Claude Haiku 5.5 at low effort: on the 125 labelled rule texts it was as exact
// as Sonnet and costs much less. The backup is a second, independent call that covers a slow or
// failed primary. Override with LLM_MODEL_PRIMARY / LLM_MODEL_BACKUP.
export function pickRoutes(env) {
  const anthropic = findKey(env, 'ANTHROPIC_API_KEY', null);
  const openrouter = findKey(env, 'OPENROUTER_API_KEY', 'sk-or-');
  if (!anthropic && !openrouter) return null;
  const route = (provider, key, envModel, fallbackModel) => ({ provider, key, model: envModel?.trim() || fallbackModel });
  const primary = anthropic
    ? route('anthropic', anthropic, env.LLM_MODEL_PRIMARY, 'claude-haiku-5-5')
    : route('openrouter', openrouter, env.LLM_MODEL_PRIMARY, 'anthropic/claude-haiku-5.5');
  const backup = openrouter
    ? route('openrouter', openrouter, env.LLM_MODEL_BACKUP, 'anthropic/claude-haiku-5.5')
    : route('anthropic', anthropic, env.LLM_MODEL_BACKUP, 'claude-haiku-5-5');
  return { primary, backup };
}

const positive = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);

export function createLlm({ env = process.env, log = () => {}, fetchImpl = fetch } = {}) {
  const routes = pickRoutes(env);
  const timeoutMs = positive(env.LLM_TIMEOUT_MS, 5000);
  const maxTokens = positive(env.LLM_MAX_TOKENS, 1024);
  const limit = positive(env.LLM_MAX_CONCURRENCY, 64);
  const effort = env.LLM_EFFORT?.trim() || 'low';
  const version = env.ANTHROPIC_VERSION?.trim() || '2026-10-21';
  const plainOnly = new Set(); // provider:model pairs that rejected the tuned body with a 400

  // Global limit on calls in flight; the rest wait in line.
  let active = 0;
  const waiting = [];
  const acquire = () => {
    if (active < limit) { active += 1; return Promise.resolve(); }
    return new Promise((resolve) => waiting.push(resolve));
  };
  const release = () => {
    const next = waiting.shift();
    if (next) next(); else active -= 1;
  };

  async function post(route, user, signal) {
    const provider = PROVIDERS[route.provider];
    const id = `${route.provider}:${route.model}`;
    for (;;) {
      const plain = plainOnly.has(id);
      const { url, headers, body } = provider.request({ ...route, user, maxTokens, effort, plain, version });
      const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
      if (res.status === 400 && !plain) {
        // An optional field this model does not accept: drop them all, remember, try once more.
        plainOnly.add(id);
        log(`compiler: ${id} answered 400, retrying with the plain request body`);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = provider.text(await res.json());
      if (!text) throw new Error('empty answer');
      return text;
    }
  }

  // which: 'primary' | 'backup'. Resolves to the model's raw text; rejects on any failure.
  async function call(which, maskedText) {
    const route = routes?.[which];
    if (!route) throw new Error('no LLM configured');
    await acquire();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await post(route, buildUserMessage(maskedText), controller.signal);
    } catch (err) {
      throw new Error(controller.signal.aborted ? `timeout after ${timeoutMs} ms` : String(err?.message || err));
    } finally {
      clearTimeout(timer);
      release();
    }
  }

  const describe = (which) => (routes ? `${routes[which].provider}:${routes[which].model}` : 'none');
  return { enabled: Boolean(routes), call, describe };
}
