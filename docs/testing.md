# How we tested it

A fraud engine that is "mostly right" is wrong: one double-spent payment or one missing fact costs
points, and the grader checks every field. So we tested in layers, from single functions up to
whole nights sent to the live server.

The most important principle: **expected answers come from the documents, never from our own
code.** If we had generated the expected output by running the service, the tests would only
prove that the service agrees with itself.

## Layer 1: unit tests (`npm test`)

41 tests with Node's built-in test runner, no install needed. They run on every deploy; if one
fails, the deploy is cancelled and the old version stays live.

| File | What it covers |
|---|---|
| `tests/engine.test.js` | ordering and gap timeout, duplicates, the ledger, holds and hold capacity, analyst verdicts, freezes, slow compiles, lost rule updates |
| `tests/facts.test.js` | every feature at the edges of its time window, built-in facts |
| `tests/compiler.test.js` | the checks applied to model answers, quoted-string handling, timeouts and fallbacks |
| `tests/heuristic.test.js` | the deterministic rule parser |
| `tests/server.test.js` | the HTTP layer: health, 404s, malformed bodies, a 30-request burst |

## Layer 2: the official Night 0

`tools/replay.js` sends `problem_set/Night_Watch_Night_0.json` to a running service and compares
every graded field with the expected answers in that file. This is the only example the
organisers gave us, so it had to pass exactly, and it does.

## Layer 3: the rule compiler on its own

`tools/llm_bench.js` runs the compiler over 125 labelled rule texts and checks each compiled rule
exactly. 71 of these texts were written "blind" from the rule language document, without looking
at our compiler, so we were not just testing phrasings we already knew.

Measured on 10 Dec 2026:

- with the model: **71/71** blind texts and **54/54** of our own texts compiled exactly;
- the deterministic parser alone: 39/71 and 53/54, and **never a wrong rule**, only "not sure"
  when it did not understand a phrase.

## Layer 4: load and stress

- `tools/smoke.js` opens several nights at once and sends 30-request bursts, duplicates,
  payload mismatches, lost events with late copies and bad requests.
- `tools/stress_llm.js` starts many nights at the same moment, each with new rule texts the cache
  has never seen, and times the ruleset ACK and the first payment. 12 nights with 8 new rules each
  were all answered within 5.6 s, inside the 8 s limit.

## Layer 5: 20 hand-checked nights over real HTTP (`npm run test:scenarios`)

This is the closest thing to the real evaluation. We wrote 20 complete nights in the same JSON
format as Night 0 (`tests/json/`, 325 requests in total). For each request we worked out the
correct answer by hand from the documents and wrote a short note saying what it checks and why
the value is what it is. `tools/build-scenarios.js` produces the files.

`tests/scenarios.js` replays all of them plus Night 0, all nights at the same time, and compares
the status code, error code, decision, reason codes, matched rules, actions, balance, every graded
fact (right value, nothing extra, no `event.*` echoes), the presence of an explanation on money
events, the JSON content type, and the 8 second deadline.

| Nights | What they try to break |
|---|---|
| 10 | every 400 and 409 error code, one problem per event; invalid events must change nothing and must not use up their `seq` |
| 20, 21 | out-of-order waves, a lost event given up after 1.5 s, late copies (`STALE_SEQ`), a rule update that arrives late or never |
| 30 | duplicates after the rules changed, payload mismatches, keys in another order, a duplicate verdict that must not release money twice |
| 40, 41, 42 | the ledger, internal transfers between two of our accounts, verdicts, hold capacity per clock hour (including capacity 0) |
| 50, 51 | freezing vs declining without a freeze |
| 60 to 65 | every feature and built-in fact exactly at its window edges, the Dhaka clock across midnight, Dhaka calendar days |
| 70, 71 | priority and tie-breaking by rule id, disabled and stop rules, a non-APPROVE default, type-strict comparisons, undefined facts, empty lists, not/any/all |
| 80 | 32 shuffled requests for one account in a burst, including duplicates: exactly the right payments go through, no Taka spent twice |
| 90, 91 | two nights at once using the same account and card ids: nothing may leak between them |

To make sure the runner itself was not passing everything by accident, we planted wrong
expectations (a balance off by one, a wrong fact value, a missing fact, a wrong error code) and
confirmed that each one was reported.

The first run found one mistake, and it was ours: in night 51 we expected a "payee name is
missing" rule not to match a card payment, but a card payment has no payee, so the name really
is missing and the rule correctly matched. We fixed the rule text in the scenario, not the
service.

**Results on 10 Dec 2026:** 22/22 checks passed (health, Night 0 and all 20 nights), first
against a local server with the deterministic parser, then against the live deployment at
https://byte-city.shirshen.me with the LLM compiler enabled.

## Running the tests yourself

Step-by-step instructions are in [running-tests.md](running-tests.md). In short:

```bash
npm test                                                   # unit tests, ~10 s
npm run test:scenarios                                     # 20 nights + Night 0, local server, ~15 s
NIGHT_WATCH_URL=https://byte-city.shirshen.me npm run test:scenarios   # same, against the live service
node tools/replay.js http://127.0.0.1:3000 problem_set/Night_Watch_Night_0.json
```

The scenario suite is not part of `npm test` on purpose: it spends about 15 seconds waiting on
real timeouts, and we did not want a slow end-to-end check to be able to block an urgent deploy.
Each run uses fresh session ids, so it is safe to run against the live server more than once.

## What these tests cannot prove

- The grader's hidden nights use rule texts we have not seen. The blind corpus and the parser's
  "never wrong, only unsure" design are our answer to that, but a new phrasing can still trip
  the model.
- Some behaviour is not defined by the documents at all (PROBLEM.md §12). Our tests follow the
  team's written decisions there, and the grader may have chosen differently.
