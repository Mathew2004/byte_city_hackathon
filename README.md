# Night Watch

Real-time fraud rule engine for the BYTE CITY AI Hackathon (RUET CSE Fest 2K27), Mission 01.
The problem is summarized in [PROBLEM.md](PROBLEM.md); the official documents are in `problem_set/`.
How we built and tested it: [docs/](docs/README.md).

```
GET  /health  ->  200 {"status":"ok"}
POST /decide  ->  one event in, one decision out
```

## How it works

| File | What it does |
|---|---|
| `src/server.js` | HTTP: reads the body, calls the engine, writes JSON. Never returns 5xx, never exits. |
| `src/validation.js` | Checks every field of an event and picks the exact 400 error code. |
| `src/engine.js` | One queue per night: puts events in `seq` order, waits up to the gap timeout for a missing one, replays duplicates, then runs the money pipeline (balances, holds, hold capacity, freezes, analyst verdicts). |
| `src/rules.js` | Evaluates compiled rules with the strict missing-value and type semantics, and combines matched rules into one decision. |
| `src/facts.js` | Built-in facts and all history features (counts, sums, distinct counts, "minutes since") from one generic function. |
| `src/keywords.js` | The keyword table of the rule language as data. |
| `src/compiler/` | Turns each English rule text into a compiled rule: an LLM translates the condition, deterministic code reads the fixed outcome words, checks the result against the keyword table, and a rule-based parser is the fallback. |

All state is in memory, per `session_id`. One process, one instance.

## Setup

Requires Node.js 24. There are no dependencies to install.

```bash
npm test          # unit tests and the Night 0 replay
npm start         # http://localhost:3000
node tools/replay.js http://127.0.0.1:3000 problem_set/Night_Watch_Night_0.json
```

Docker: `docker build -t night-watch . && docker run -p 3000:3000 night-watch`.

## Testing

| Command | What it checks |
|---|---|
| `npm test` | 39 tests: validation codes, ordering and gap timeout, duplicates, ledger, holds, verdicts, freezes, every feature at its window edges, operators, HTTP layer, compiler post-checks, built-in parser |
| `node tools/replay.js <url> problem_set/Night_Watch_Night_0.json [session-id]` | Replays a night file over HTTP and compares every graded field |
| `npm run test:scenarios` (`NIGHT_WATCH_URL=<url>` for a deployed service) | Replays the 20 hand-checked nights in `tests/json/` plus Night 0 over HTTP, concurrently, and reports every graded field that differs (build them with `npm run scenarios:build`) |
| `node tools/smoke.js <url> [nights]` | Several nights at once: 30-request bursts, duplicates, payload mismatch, lost event and late copy, bad requests |
| `node --env-file=.env tools/llm_bench.js [parallel] [blind\|ours\|all]` | Rule compiler accuracy and latency on 125 labelled rule texts (71 written blind from the PDFs) |
| `node tools/stress_llm.js <url> [nights] [rules]` | Many nights starting at once with uncached rule texts; times SESSION_START and the first payment |

Measured on 10 Dec 2026 with Claude Haiku 5.5: compiler 71/71 blind and 54/54 own texts exact; built-in
parser alone 39/71 and 53/54, never a wrong rule; 12 nights × 8 new rules at once answered in
5.6 s at most.

Deployment rules and environment variables are in [DEPLOY.md](DEPLOY.md).

## Tech stack

- Node.js 24, standard library only (`node:http`, `node:test`). No framework, no database.
- Docker (`node:24-alpine`) for deployment.
- An LLM API at runtime to translate rule texts: Claude Haiku 5.5 at low effort, through
  OpenRouter or the Anthropic Messages API, called with plain `fetch`.

## AI tools used

- **Claude Code** (Anthropic): reading the problem documents, planning, writing and testing the code.
- **ChatGPT** (OpenAI): first summary of the problem (`PROBLEM.md`) and the initial agent instructions.
- **Puku AI**: AI coding assistant used during development.
- **Claude Haiku 5.5 through OpenRouter** (or the Anthropic API): used by the running service to
  translate English rule texts into compiled rules.

## Credits

- [Node.js](https://nodejs.org/) (MIT) and the official `node:24-alpine` Docker image.
- [Anthropic API](https://docs.anthropic.com/) and [OpenRouter](https://openrouter.ai/) for model access.
- Problem statement, rule language and Night 0 data: Department of CSE, RUET (BYTE CITY AI Hackathon).

No third-party npm packages are used.
