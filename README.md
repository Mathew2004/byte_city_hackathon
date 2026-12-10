# Night Watch

Real-time fraud rule engine for the BYTE CITY AI Hackathon (RUET CSE Fest 2K27), Mission 01.
The problem is summarized in [PROBLEM.md](PROBLEM.md); the official documents are in `problem_set/`.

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
Deployment rules and environment variables are in [DEPLOY.md](DEPLOY.md).

## Tech stack

- Node.js 24, standard library only (`node:http`, `node:test`). No framework, no database.
- Docker (`node:24-alpine`) for deployment.
- An LLM API at runtime to translate rule texts: Anthropic Claude (Messages API) and/or OpenRouter,
  called with plain `fetch`.

## AI tools used

- **Claude Code** (Anthropic): reading the problem documents, planning, writing and testing the code.
- **ChatGPT** (OpenAI): first summary of the problem (`PROBLEM.md`) and the initial agent instructions.
- **Claude models through the Anthropic API / OpenRouter**: used by the running service to
  translate English rule texts into compiled rules.

## Credits

- [Node.js](https://nodejs.org/) (MIT) and the official `node:24-alpine` Docker image.
- [Anthropic API](https://docs.anthropic.com/) and [OpenRouter](https://openrouter.ai/) for model access.
- Problem statement, rule language and Night 0 data: Department of CSE, RUET (BYTE CITY AI Hackathon).

No third-party npm packages are used.
