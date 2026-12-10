# Running the tests yourself

Everything here runs from the repository root. You need **Node.js 24** and nothing else: the
project has no npm dependencies, so there is nothing to install.

```bash
git clone https://github.com/Mathew2004/byte_city_hackathon.git
cd byte_city_hackathon
node --version   # v24.x
```

The live service is at `https://byte-city.shirshen.me`. Every test that talks to a server takes
its URL, so you can point it at the live service or at one you start locally.

## 1. Unit tests (about 10 seconds, no server needed)

```bash
npm test
```

41 tests for validation, ordering, duplicates, the ledger, holds, verdicts, freezes, features,
operators, the HTTP layer and the rule compiler. These are the same tests the deploy runs; if any
of them fails, the deploy stops.

## 2. Scenario nights (about 15 seconds)

20 complete nights with hand-checked answers (`tests/json/`) plus the official Night 0, sent over
real HTTP, all nights at the same time.

Against a server the suite starts by itself on a free local port:

```bash
npm run test:scenarios
```

Against the live service (or any other URL):

```bash
NIGHT_WATCH_URL=https://byte-city.shirshen.me npm run test:scenarios
```

- Each run uses new session ids, so it is safe to run against the live service as often as you
  like. It never touches the grader's nights.
- If a `.env` file with an LLM key is present, the local server uses the model to compile rules;
  without one it uses the built-in parser. Both should pass.
- A failure lists every field that is wrong, with the request it came from, for example:
  `seq 4 TRANSFER (note): balance_after: want 8000, got 10000`.

If you change a night in `tools/build-scenarios.js`, rebuild the JSON files and review the diff:

```bash
npm run scenarios:build
```

## 3. The official Night 0 only

```bash
node tools/replay.js https://byte-city.shirshen.me problem_set/Night_Watch_Night_0.json
```

Prints each request with its timing and ends with `40/40 checks passed`.

## 4. Load tests

```bash
node tools/smoke.js https://byte-city.shirshen.me 10
```

Runs 10 nights at once (the number is up to you). Each night sends a 30-request burst on one
account, a duplicate, a changed duplicate, a lost event with a late copy, and bad requests. Ends
with the request count, the median and the slowest response.

```bash
node tools/stress_llm.js https://byte-city.shirshen.me 10 6
```

Starts 10 nights at the same moment, each with 6 rule texts the service has never seen, and
times how long the ruleset and the first payment take. Every answer must stay under 8 seconds.
This one calls the LLM for every new text (60 calls with these numbers), so it costs money: run
it when you need it, not in a loop.

## 5. Testing your own local server

Start the service in one terminal:

```bash
npm start                      # http://localhost:3000
```

and point any of the tools at it from another:

```bash
node tools/replay.js http://127.0.0.1:3000 problem_set/Night_Watch_Night_0.json
node tools/smoke.js http://127.0.0.1:3000 5
NIGHT_WATCH_URL=http://127.0.0.1:3000 npm run test:scenarios
```

To use the LLM locally, put the key in `.env` (`OPENROUTER_API_KEY=...` or
`ANTHROPIC_API_KEY=...`) and start with `node --env-file=.env src/server.js`. Never commit `.env`.

## 6. Checking the rule compiler alone

```bash
node --env-file=.env tools/llm_bench.js
```

Compiles 125 labelled rule texts and reports how many came out exactly right, and how long the
model took. Needs an LLM key and costs one model call per text.

## What a healthy result looks like

| Test | Expected |
|---|---|
| `npm test` | `pass 41`, `fail 0` |
| `npm run test:scenarios` | `pass 22`, `fail 0` |
| Night 0 replay | `40/40 checks passed` |
| `smoke.js` | every night `ok` |
| `stress_llm.js` | `all 200: true`, every time under 8000 ms |

A quick manual check of the live service:

```bash
curl https://byte-city.shirshen.me/health        # {"status":"ok"}
```

**After the deadline:** tests that only send requests are safe to run against the live
service. Do not push to `release` or redeploy in any way: a deploy restarts the service, wipes
every night in memory, and a change after the deadline scores zero.
