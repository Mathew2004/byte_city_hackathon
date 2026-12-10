# Onboarding: what you already know, and where it is here

Night Watch has no npm dependencies. That was a deliberate choice for a service that must not
break during a four-day evaluation: nothing to install, nothing to update, nothing to audit. The
price is that a few familiar libraries are missing. This page maps each one to the plain Node.js
code that replaces it, so you can find your way around quickly.

## If you know Express

| Express | Here |
|---|---|
| `app.get('/health', ...)` | `src/server.js`, a single `http.createServer` handler with two routes |
| `express.json()` | the engine reads the raw body itself (`decide(raw)` in `src/engine.js`), because a body that is not valid JSON must be answered `400 MALFORMED_JSON`, not rejected by middleware |
| error middleware | one `try/catch` in `src/server.js`: any unexpected error is logged and answered, the process never exits |
| `morgan` / `pino` | the `log()` function in `src/server.js`: one JSON line per event, level from `LOG_LEVEL` |

## If you know Jest or Vitest

`node:test` is built into Node and reads the same way.

| Jest / Vitest | `node:test` |
|---|---|
| `test('name', async () => {...})` | the same: `import test from 'node:test'` |
| `describe` / `it` | the same: `import { describe, it } from 'node:test'` |
| `expect(a).toBe(b)` | `assert.equal(a, b)` (`import assert from 'node:assert/strict'`) |
| `expect(a).toEqual(b)` | `assert.deepEqual(a, b)` |
| `npx jest` | `npm test` |
| `npx jest -t "rush hour"` | `node --test --test-name-pattern="rush hour" tests/` |
| one file | `node --test tests/engine.test.js` |

How to run everything: [running-tests.md](running-tests.md).

## If you know the OpenAI SDK or LangChain

`src/compiler/llm.js` is the whole model client, about 150 lines over plain `fetch`. It does what
an SDK call would do (`messages` in, text out) plus a few things that matter for our timing and
accuracy:

- one request shape for the Anthropic Messages API and one for OpenRouter's chat completions,
  picked by which API key is set;
- the system prompt is marked for prompt caching;
- low effort, thinking switched off for Haiku, a per-call timeout and a concurrency limit;
- if a provider rejects an optional field with a 400, the call is retried once without the
  optional fields.

There is no chain or agent: one rule text in, one JSON rule out. What happens around the call is
in `src/compiler/index.js` (cache, primary and backup models racing, fallback to the built-in
parser) and `src/compiler/postcheck.js` (every answer is checked against the keyword table before
it is used). The prompt is in `src/compiler/prompt.js`.

To change the model, set `LLM_MODEL_PRIMARY` / `LLM_MODEL_BACKUP`; no code change needed.

## If you know a database ORM

There is no database. Every night lives in memory in `src/engine.js` (one `Map` of sessions),
and is forgotten 12 hours after its last request. That is also why the service runs as exactly
one instance and must never restart during the evaluation.

## Where to start reading

1. [PROBLEM.md](../PROBLEM.md): what the service must do.
2. [approach.md](approach.md): why it looks the way it does.
3. `src/engine.js` `decide()`: the path every request takes.
4. `tests/engine.test.js`: each behaviour shown as a small, runnable example.
