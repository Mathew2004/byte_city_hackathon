# How we approached Night Watch

This is the story of how we built the service, in the order we actually did things, and why we
made the choices we made.

## 1. We read the problem before writing anything

The first thing we did was read the official documents in `problem_set/` (the problem statement,
the rule language, the rulebook and the Night 0 sample) and write them down in our own words in
[PROBLEM.md](../PROBLEM.md). We treated the PDFs as the authority and PROBLEM.md as our working
copy: whenever the two disagreed, we fixed PROBLEM.md.

Writing the summary forced us to notice the parts that are easy to get wrong:

- events of one night arrive out of order, duplicated, or not at all;
- every Taka has to be accounted for, so a duplicate must never move money twice;
- the rules come as plain English and change during the night;
- the response has to echo the exact facts each rule read, with `null` for missing ones.

Some things the documents simply do not say, for example how to combine two matched rules with
different decisions, or whether `received_at` is part of "the same payload". We did not guess
silently. Each of these got a written decision in PROBLEM.md §12, implemented in exactly one
place in the code, so anyone on the team can point to it and explain it.

We also agreed on one rule for ourselves: **apply the official rules exactly and never add fraud
logic of our own.** A "smart" extra check would only cost points.

## 2. We kept the service as small as we could

We started from a general API template (Express, Postgres, migrations), then threw most of it
away once we understood the problem. Night Watch keeps everything for a night in memory and
forgets it afterwards, so a database would only have added failure points.

What is left:

- **One Node.js 24 process, no npm dependencies, no build step.** Only the standard library
  (`node:http`, `node:test`, `fetch`).
- **One queue per night.** Events of a night are processed strictly in `seq` order. An event that
  arrives early keeps its HTTP request open until its turn comes. A missing `seq` is given up
  after the night's `gap_timeout_ms`, and a late copy of it is answered with `409 STALE_SEQ`.
  Processing one event at a time per night is what makes double-spending impossible.
- **Duplicates get the stored first answer**, even after the rules have changed. A different
  payload under a used `seq` is `409 PAYLOAD_MISMATCH`.
- **The money pipeline follows the documents step by step**: money in, frozen account, funds,
  rules, hold capacity per Dhaka clock hour, freeze, then apply the change.
- **The service never crashes and never answers 5xx.** An unexpected error is logged and the
  process keeps running, because a restart would lose every open night.

The code is split by responsibility so each part can be read on its own:

| File | Job |
|---|---|
| `src/server.js` | HTTP only |
| `src/validation.js` | the exact 400 error code for a bad event |
| `src/engine.js` | nights, ordering, duplicates, the money pipeline |
| `src/rules.js` | evaluating conditions and combining matched rules |
| `src/facts.js` | built-in facts and history features |
| `src/keywords.js` | the rule language's keyword table, as plain data |
| `src/compiler/` | English rule text to compiled rule |

## 3. Rules in English: an LLM, with guard rails

The rule texts are English sentences written by a "risk desk". Translating them is the one job
where a language model really helps, and also the one where it can hurt the most, because a
wrong rule silently gives wrong decisions all night. So the model is boxed in on every side:

1. **Quoted strings are hidden from the model.** Anything in double quotes (memo words, bank
   names) is replaced by a placeholder before the text is sent, and put back afterwards, so the
   model can never alter or "correct" those values.
2. **The outcome is read without the model.** The desk always states the outcome with fixed
   words (decision, reason, freeze, stop). `src/compiler/outcome.js` reads those words with plain
   code, and that result wins over whatever the model said.
3. **Every answer is checked.** `src/compiler/postcheck.js` rejects any answer that uses a fact
   or a feature window not in the keyword table, an unknown operator, a wrong value type, or a
   quoted string that was not in the text.
4. **Two models race.** A primary model (Claude Sonnet) and a faster backup (Claude Haiku) are
   called side by side. The primary's valid answer wins; the backup is used if the primary fails
   or is still silent after a soft deadline.
5. **A deterministic parser is always there.** `src/compiler/heuristic.js` understands the desk's
   wording without any model. It is used instantly while the model is still thinking, and as the
   fallback if no model answers. It is built for precision: when it is not sure, it returns
   nothing rather than a wrong rule.
6. **We never answer 422.** A rule that cannot be compiled is skipped, and the ruleset event still
   gets its normal ACK. The documents say 422 is never the expected answer, so a best-effort
   ruleset is always at least as good.

Compiling must also fit the 8 second limit per request, so a ruleset event is answered at most
5 s after it arrives, and a payment waits at most 5 s for a ruleset that is still compiling.

## 4. We tested against the documents, not against our own code

Most of our time after the first working version went into testing. The details are in
[testing.md](testing.md). The short version: unit tests for each part, a replay of the official
Night 0, a labelled corpus of rule texts for the compiler, load and stress tools, and finally 20
full nights whose expected answers we worked out by hand from the documents, replayed over real
HTTP against both a local server and the live deployment.

## 5. Deployment we can trust for four days

The service has to stay online and unchanged from the deadline until the finalists are announced,
and a restart would wipe every night in memory. So we run exactly one container on our own VPS,
behind nginx with a Let's Encrypt certificate, at https://byte-city.shirshen.me. The details are
in [tools-and-stack.md](tools-and-stack.md) and [DEPLOY.md](../DEPLOY.md).
