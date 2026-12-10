# 0005 Scenario nights: end-to-end oracle tests

Date: 2026-12-10

## Goal

Test the whole service the way the grader does: full nights in the Night 0 format, sent over
HTTP, every graded field compared. The expected answers are written by hand from PROBLEM.md and
the PDFs, never computed by our own code, so the nights are an independent oracle.

## What changed

- `tools/build-scenarios.js`: builds `tests/json/*.json` (20 nights, 325 deliveries). Each
  delivery has a `note` saying what it checks. Format extensions to Night 0 (all optional):
  top-level `description`, `waves[i].stagger_ms`, delivery `raw` (exact body text), `sleep_ms`
  (wait before sending), `note`.
- `tests/scenarios.js`: the runner. In-process server on a free port, or `NIGHT_WATCH_URL`.
  Nights run concurrently; out-of-order blocks are sent in `waves[block].order`; each session id
  gets a per-run suffix so the suite can be rerun against a live server. Compares status, error
  code, decision, reason_codes, matched_rules, actions, balance_after, every keyword-table fact
  (present, same value, no extra ones, no `event.*`), explanation on money events, JSON
  content type and the 8 s deadline.
- Not in `npm test`: it waits ~15 s on gap timeouts and late copies, and a failing oracle must
  not block a deploy. Run it with `npm run test:scenarios`.

## Coverage

10 every 400/409 code and that invalid events change nothing; 20/21 out-of-order waves, gap
timeout, STALE_SEQ, a lost or late RULES_UPDATE; 30 duplicates, PAYLOAD_MISMATCH, duplicate
verdicts and SESSION_START/END; 40-42 ledger, INTERNAL credits, verdicts, hold capacity (incl. 0);
50/51 freeze vs decline; 60-65 every feature and built-in fact at its window edges, Dhaka clock
and calendar; 70/71 priority and code-point ties, disabled and stop rules, defaults, type-strict
comparisons, undefined facts, empty lists, not/any/all; 80 a shuffled 32-request burst on one
account; 90/91 two concurrent nights with the same ids.

Expectations avoid what the documents leave open, except the team decisions in PROBLEM.md §12
(3: `received_at` ignored for duplicates; 9: `received_at` before `ts` is INVALID_FIELD), which
are labelled in the notes.

## Result

All 22 checks pass on `main` (a453a93) with the built-in parser. Not yet run with the LLM
compiler enabled, nor against the deployed service.
